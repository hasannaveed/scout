import { test } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAgentConfig } from '../src/agent.ts';
import { loadRunConfig } from '../src/config.ts';
import { assertCodexVersion, codexStartupError, CodexRpc, decisionSchema, isolatedConfig, isolationArgs, parseDecision, prepareCatalog, resolveCodexBinary, restrictCatalog } from '../src/codex.ts';

test('agent configuration permits model selection but no arbitrary tool or execution overrides', () => {
  assert.deepEqual(parseAgentConfig({ provider: 'codex', model: 'chosen-model', reasoningEffort: 'low' }), { provider: 'codex', model: 'chosen-model', reasoningEffort: 'low' });
  for (const config of [null, { provider: 'other' }, { provider: 'codex', args: ['--dangerously-bypass-approvals-and-sandbox'] },
    { provider: 'codex', model: '' }, { provider: 'codex', reasoningEffort: 'unknown' }]) assert.throws(() => parseAgentConfig(config));
});

test('Codex output is validated before browser execution', () => {
  assert.deepEqual(parseDecision('{"action":{"type":"click","x":20,"y":30}}'), { type: 'click', x: 20, y: 30 });
  assert.deepEqual(parseDecision('{"action":{"type":"finish","claim":"stuck"}}'), { type: 'finish', claim: 'stuck' });
  for (const text of ['null', '{}', '{"action":{"type":"evaluate","script":"fetch(1)"}}',
    '{"action":{"type":"click","x":1,"y":2,"force":true}}', '{"action":{"type":"finish","claim":"pass"}}']) assert.throws(() => parseDecision(text));
});

test('catalog restrictions preserve model identity without changing the installed catalog', () => {
  const original = { models: [{ slug: 'chosen-model', context_window: 123, tool_mode: 'code_mode_only', multi_agent_version: 'v2', apply_patch_tool_type: 'freeform' }] };
  const restricted = restrictCatalog(original);
  assert.equal(restricted.models[0].slug, 'chosen-model');
  assert.equal(restricted.models[0].context_window, 123);
  assert.equal(restricted.models[0].tool_mode, null);
  assert.equal(restricted.models[0].multi_agent_version, null);
  assert.equal(restricted.models[0].apply_patch_tool_type, null);
  assert.equal(original.models[0].tool_mode, 'code_mode_only');
});

test('run config requires explicit limits and rejects unknown keys', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'interface-config-test-'));
  const file = join(directory, 'run.json');
  try {
    const valid = { agent: { provider: 'codex' }, scenario: 'success', maxActions: 12, timeoutMs: 1000, retainVideo: 'all', artifacts: 'artifacts' };
    await writeFile(file, JSON.stringify(valid));
    assert.deepEqual(await loadRunConfig(file), valid);
    await writeFile(file, JSON.stringify({ ...valid, timeoutMs: undefined }));
    await assert.rejects(() => loadRunConfig(file));
    await writeFile(file, JSON.stringify({ ...valid, shell: true }));
    await assert.rejects(() => loadRunConfig(file));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Codex RPC rejects unsolicited execution requests and closes its process', { timeout: 3000 }, async t => {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(JSON.stringify({id:9,method:"item/commandExecution/requestApproval",params:{}})+"\\n");setInterval(()=>{},1000)'], { stdio: 'pipe' });
  const rpc = new CodexRpc(child);
  t.after(() => rpc.close());
  const failure = new Promise<string>(resolve => rpc.notifications(message => {
    if (message.method === 'runner/fatal') resolve(message.params.error.message);
  }));
  assert.match(await failure, /unsupported server operation/);
  await rpc.close();
});

test('late notification subscribers receive an already-recorded process failure', { timeout: 3000 }, async t => {
  const child = spawn(process.execPath, ['-e', 'process.exit(3)'], { stdio: 'pipe' });
  const rpc = new CodexRpc(child);
  t.after(() => rpc.close());
  await once(child, 'exit');
  const failure = await new Promise<string>(resolve => rpc.notifications(message => {
    if (message.method === 'runner/fatal') resolve(message.params.error.message);
  }));
  assert.match(failure, /exited/);
  await assert.rejects(rpc.request('initialize', {}), /exited/);
});

test('startup diagnostics identify namespace denial without leaking raw command details', () => {
  const failure = Object.assign(new Error('SECRET command arguments'), {
    stderr: 'SECRET stderr prefix\nbwrap: setting up uid map: Permission denied\nSECRET suffix',
  });
  assert.match(codexStartupError(failure).message, /AppArmor/);
  assert.doesNotMatch(codexStartupError(failure).message, /SECRET/);
  assert.match(codexStartupError({ code: 'ENOENT' }).message, /not found/);
  assert.doesNotMatch(codexStartupError(new Error('SECRET arbitrary error')).message, /SECRET/);
  assert.doesNotThrow(() => assertCodexVersion('0.153.4'));
  assert.doesNotThrow(() => assertCodexVersion('0.154.0'));
  assert.doesNotThrow(() => assertCodexVersion('0.156.1'));
  assert.doesNotThrow(() => assertCodexVersion('0.160.0'));
  assert.doesNotThrow(() => assertCodexVersion('0.164.0'));
  assert.throws(() => assertCodexVersion('99.0.0'), /not validated/);
});

test('installed Codex is isolated and offers no source/network/execution tools to the model', { timeout: 25000 }, async t => {
  if (process.platform !== 'linux') { t.skip('Linux-specific Codex adapter.'); return; }
  let binary: string;
  try { binary = await resolveCodexBinary(); await promisify(execFile)('bwrap', ['--version']); }
  catch { t.skip('Install Codex and bubblewrap to check the real adapter.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'interface-codex-test-'));
  const config = join(directory, 'config.toml');
  const auth = join(directory, 'auth.json');
  const sentinel = join(directory, 'source-secret.txt');
  await writeFile(auth, '{}', { mode: 0o600 });
  await writeFile(sentinel, 'PRIVATE_SOURCE_SENTINEL');
  const requests: any[] = [];
  const server = createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    if (request.method !== 'POST') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end('{"models":[]}'); return; }
    requests.push(JSON.parse(raw));
    const item = { id: 'msg_test', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '{"action":{"type":"finish","claim":"stuck"}}', annotations: [] }] };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const event of [
      { type: 'response.created', response: { id: 'resp_test', object: 'response', status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: item.content[0].text },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id: 'resp_test', object: 'response', status: 'completed', output: [item], usage: { input_tokens: 5, output_tokens: 5, total_tokens: 10 } } },
    ]) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    response.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  await writeFile(config, `model_provider = "fixture"\nmodel = "gpt-6-astra"\n${isolatedConfig}\n[model_providers.fixture]\nname="Fixture"\nbase_url="http://127.0.0.1:${address.port}/v1"\nwire_api="responses"\nrequires_openai_auth=false\n`);
  const environment = { HOME: homedir(), PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' };
  let rpc: CodexRpc | undefined;
  const cleanup = async () => {
    await rpc?.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  };
  t.after(cleanup);
  try {
    const args = await prepareCatalog(isolationArgs(binary, config, auth, homedir(), join(homedir(), '.codex')), config, directory, environment);
    rpc = new CodexRpc(spawn('bwrap', args, { stdio: 'pipe', env: environment }));
    const namespace = args.slice(0, -4);
    const probe = await promisify(execFile)('bwrap', [...namespace, '/bin/sh', '-c', 'test ! -e "$1" && test ! -e "$2" && test ! -d /home/skylab/.agents && printf isolated', 'probe', sentinel, process.cwd()], { env: { PATH: '/usr/bin:/bin' } });
    assert.equal(probe.stdout, 'isolated');
    const initialized = await rpc.request('initialize', { clientInfo: { name: 'interface_task_test', version: '0.0.0' } });
    assert.match(initialized.userAgent, /^interface_task_test\/\d+\.\d+\.\d+ /);
    console.log(`Validated offline isolation: ${initialized.userAgent.split(' ')[0]}`);
    rpc.notify('initialized');
    const started = await rpc.request('thread/start', { cwd: '/tmp/task', ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', baseInstructions: 'Return a JSON action. No tools.', developerInstructions: '' });
    assert.deepEqual(started.instructionSources, []);
    const completed = new Promise<void>((resolve, reject) => rpc!.notifications(message => {
      if (message.method === 'turn/completed') resolve();
      if (message.method === 'runner/fatal') reject(message.params.error);
    }));
    await rpc.request('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: 'Return finish/stuck.', text_elements: [] }], outputSchema: decisionSchema });
    await completed;
    assert.equal(requests.length, 1);
    const tools = [...(requests[0].tools ?? []), ...requests[0].input.filter((item: any) => item.type === 'additional_tools').flatMap((item: any) => item.tools)];
    assert.equal(tools.length, 0, `Unexpected tool surfaces: ${tools.map((tool: any) => tool.name).join(', ')}`);
    assert.ok(!/PRIVATE_SOURCE_SENTINEL|graphify/.test(JSON.stringify(requests[0])), 'Private context leaked into model request.');
    assert.ok(!JSON.stringify(requests[0]).includes('<skills_instructions>'), 'Automatic skill catalog must be absent.');
  } finally { await cleanup(); }
});
