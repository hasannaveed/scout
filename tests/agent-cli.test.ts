import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { fixtureTask } from '../fixture/adapter.ts';
import { scriptedProductDriver } from '../fixture/harness.ts';
import { startWorkbench } from '../src/workbench.ts';
import { agentCommand } from '../src/agent-cli.ts';
import { analyzeRepository } from '../src/repository-analysis.ts';
import type { createStructuredCodex } from '../src/codex.ts';

const exec = promisify(execFile);
async function workspace(scenario: Parameters<typeof fixtureTask>[0] = 'success') {
  const root = await mkdtemp(join(tmpdir(), 'scout-agent-cli-')), projectPath = join(root, 'project.json');
  await mkdir(join(root, 'source')); await writeFile(join(root, 'source', 'page.html'), '<form><button>Save product</button></form>');
  await writeFile(join(root, 'catalog.json'), JSON.stringify({ version: 1, tasks: [fixtureTask(scenario)], suites: [] }));
  await writeFile(projectPath, JSON.stringify({ version: 1, name: 'Agent CLI', sourceRoot: './source', catalog: './catalog.json', adapter: { module: resolve('fixture/adapter.ts'), options: {} }, agent: { provider: 'codex' }, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', artifacts: './artifacts' }));
  return { root, projectPath };
}
const mockModel = (async (_config, policy) => ({ metadata: { provider: 'codex' }, async close() {}, async request(raw: string) {
  const data = JSON.parse(raw);
  if (!data.phase) return policy.parse(JSON.stringify({ rationale: 'Read UI', requests: data.inventory.slice(0, 1).map((f: any) => ({ sourceId: f.sourceId, line: 1 })) }));
  const refs = data.phase === 'synthesize' ? data.analyses[0].recommendations[0].references : [{ sourceId: data.sources[0].sourceId, line: data.sources[0].startLine }];
  return policy.parse(JSON.stringify({ summary: 'Product UI', components: [], recommendations: [{ title: 'Save product', goal: fixtureTask('success').goal, kind: 'browser', priority: 'high', category: 'persistence', rationale: 'User-facing save', roles: [], preconditions: [], steps: [], checks: ['Product persists'], effects: ['create_product'], assumptions: [], references: refs }], questions: [{ question: 'Which test environment?', why: 'Source does not specify deployment.', references: refs }], gaps: ['Other workflows omitted'], requests: [] }));
} })) as typeof createStructuredCodex;

test('dashboard-closed CLI analyzes, clarifies, drafts, reviews, runs and exposes the same persisted evidence', { timeout: 60000 }, async () => {
  const { root, projectPath } = await workspace();
  const server = await startWorkbench({ projectPath, port: 0, driverFactory: scriptedProductDriver, repositoryAnalyzer: (snapshot, config, options) => analyzeRepository(snapshot, config, { ...options, modelFactory: mockModel }) });
  const cli = async (...args: string[]) => (await agentCommand([...args, '--project', projectPath])).data as any;
  const input = async (name: string, value: unknown) => { const path = join(root, name + '.json'); await writeFile(path, JSON.stringify(value)); return path; };
  let browser;
  try {
    const project = await cli('project', 'show'); assert.equal(project.url, server.url);
    await cli('repository', 'scan');
    const analysis: any = await agentCommand(['repository', 'analyze', '--project', projectPath, '--max-files', '8', '--wait']); assert.equal(analysis.exitCode, 0);
    let repo = await cli('repository', 'show'); assert.equal(repo.plan.questions.length, 1);
    const answers = join(root, 'answers.txt'); await writeFile(answers, 'Use the isolated fixture.');
    await cli('repository', 'answers', '--answers-file', answers, '--revision', repo.revision);
    await assert.rejects(cli('repository', 'answers', '--answers-file', answers, '--revision', repo.revision), /changed/i);
    await cli('repository', 'analyze', '--wait'); repo = await cli('repository', 'show'); assert.equal(repo.plan.answers, 'Use the isolated fixture.');
    await cli('repository', 'review', '--input', await input('review', { planId: repo.plan.id, id: repo.plan.recommendations[0].id, disposition: 'accepted' }));
    const proposals = await cli('repository', 'proposals');
    await cli('repository', 'apply', '--input', await input('apply', { planId: proposals.planId, selected: proposals.proposals }));
    const draft = proposals.proposals[0].task;
    const shown = await cli('catalog', 'show', '--task', draft.id); assert.equal(shown.task.status, 'draft');
    const reference = fixtureTask('success');
    const task = { ...reference, id: draft.id, sources: draft.sources, status: 'draft' }; delete task.approval;
    await cli('catalog', 'save', '--input', await input('save', { task, digest: shown.currentDigest }));
    const ready = await cli('catalog', 'show', '--task', task.id);
    await cli('catalog', 'approve', '--task', task.id, '--digest', ready.currentDigest);
    await assert.rejects(cli('catalog', 'save', '--input', await input('stale', { task, digest: shown.currentDigest })), /changed/i);
    const job = await cli('run', '--task', task.id, '--harness');
    const waited = await agentCommand(['status', '--project', projectPath, '--id', job.id, '--wait']); assert.equal(waited.exitCode, 0);
    const results = await cli('results'); assert.equal(results.attempts.length, 1);
    const attempt = results.attempts[0]; assert.equal(attempt.result.verdict, 'pass'); assert.ok(attempt.screenshots.length); assert.ok(attempt.video);
    assert.doesNotMatch(JSON.stringify(attempt.input.brief ?? {}), /sources|checks|scenario/);
    assert.equal(JSON.parse(await readFile(join(attempt.directory, 'result.json'), 'utf8')).verdict, 'pass');
    const note = await cli('findings', 'note', '--input', await input('note', { attemptId: attempt.result.attemptId, eventId: attempt.result.events[0].id, kind: 'ux', disposition: 'open', note: 'Review this screen.' })); assert.ok(note.id);
    const link = await cli('workbench', '--key', attempt.key, '--event', String(attempt.screenshots[0].eventId));
    browser = await chromium.launch(); const page = await browser.newPage(); await page.goto(link.url);
    await page.getByRole('heading', { name: 'Execution evidence', exact: true }).waitFor(); await page.locator('#evidence-stage img').waitFor();
    const selected = await page.locator('.event.selected').getAttribute('data-event'); assert.equal(Number(selected), attempt.screenshots[0].eventId);
    await page.goto((await cli('workbench', '--run', results.runs[0].runId)).url);
    await page.getByRole('heading', { name: 'Run details', exact: true }).waitFor();
    const state = await (await fetch(server.url + '/api/state')).json(); assert.equal(state.annotations[0].id, note.id); assert.ok(state.catalog.tasks.some((t: any) => t.id === task.id && t.executable));
  } finally { await browser?.close(); await server.close(); }
  const restarted = await startWorkbench({ projectPath, port: 0 });
  try { assert.equal((await cli('status')).jobs[0].allPassed, true); } finally { await restarted.close(); }
});

test('JSON CLI errors are parseable, stale approval has its own exit code, and workers start without a dashboard', { timeout: 30000 }, async () => {
  const { projectPath } = await workspace();
  const invoke = async (...args: string[]) => { try { const r = await exec(process.execPath, ['src/scout.ts', ...args]); return { code: 0, output: JSON.parse(r.stdout) }; } catch (e: any) { return { code: e.code, output: JSON.parse(e.stdout) }; } };
  const invalid = await invoke('wat'); assert.equal(invalid.code, 2); assert.equal(invalid.output.ok, false);
  try {
    const shown = await invoke('catalog', 'show', '--project', projectPath, '--task', 'products.success'); assert.equal(shown.output.ok, true);
    const stale = await invoke('catalog', 'approve', '--project', projectPath, '--task', 'products.success', '--digest', 'old'); assert.equal(stale.code, 3); assert.equal(stale.output.error.code, 'STALE_STATE');
    const oldEntry = await exec(process.execPath, ['src/main.ts', 'project', 'show', '--project', projectPath, '--json']); assert.equal(JSON.parse(oldEntry.stdout).ok, true);
  } finally { await invoke('workbench', 'stop', '--project', projectPath); }
});

test('failed and cancelled CLI jobs preserve evidence and never report pass', { timeout: 45000 }, async () => {
  const { projectPath } = await workspace('false-success');
  const server = await startWorkbench({ projectPath, port: 0, driverFactory: scriptedProductDriver });
  const cli = async (...args: string[]) => agentCommand([...args, '--project', projectPath]);
  try {
    assert.equal((await cli('run', '--task', 'products.false-success', '--harness', '--wait')).exitCode, 1);
    const job = (await cli('run', '--task', 'products.false-success', '--harness')).data as any;
    for (let i = 0; i < 500; i++) { const s: any = (await cli('status')).data; if (s.progress.some((p: any) => p.events.some((e: any) => e.screenshot))) break; await delay(20); }
    await assert.rejects(cli('cancel', '--id', randomUUID()), /changed/);
    await cli('cancel', '--id', job.id); assert.equal((await cli('status', '--id', job.id, '--wait')).exitCode, 1);
    const results: any = (await cli('results')).data; assert.equal(results.attempts.length, 2); assert.ok(results.attempts.every((a: any) => a.result.verdict !== 'pass' && a.result.events.length && a.video));
    assert.ok(results.attempts.some((a: any) => a.result.lifecycle === 'cancelled'));
  } finally { await server.close(); }
});

test('ecommerce pilot drafts and approves a role-boundary goal, runs the shared engine and opens persisted evidence', { timeout: 45000 }, async () => {
  const { loadCatalog } = await import('../src/catalog.ts');
  const { loadProject, loadAdapter } = await import('../src/project.ts');
  const { runSuite } = await import('../src/suite.ts');
  const root = await mkdtemp(join(tmpdir(), 'scout-cli-commerce-')), projectPath = join(root, 'project.json');
  const pilot = (await loadCatalog(resolve('demo/commerce/catalog.json'))).tasks.find(t => t.id === 'commerce.customer-permissions')!;
  await writeFile(join(root, 'catalog.json'), JSON.stringify({ version: 1, tasks: [], suites: [] }));
  await writeFile(projectPath, JSON.stringify({ version: 1, name: 'Commerce agent workflow', sourceRoot: resolve('demo/commerce'), catalog: './catalog.json', adapter: { module: resolve('demo/commerce/adapter.ts'), options: {} }, agent: { provider: 'codex' }, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', artifacts: './artifacts' }));
  const server = await startWorkbench({ projectPath, port: 0, driverFactory: scriptedProductDriver,
    repositoryAnalyzer: (snapshot, config, options) => analyzeRepository(snapshot, config, { ...options, modelFactory: mockModel }),
    // Trusted deterministic test seam; no CLI flag, provider, or browser-agent tool is added.
    suiteRunner: async options => runSuite({ ...options, workerProject: undefined, adapter: await loadAdapter(await loadProject(projectPath)), driverFactory: () => async () => ({ type: 'finish', claim: 'completed' }) }),
  });
  const cli = async (...args: string[]) => (await agentCommand([...args, '--project', projectPath])).data as any;
  const input = async (name: string, value: unknown) => { const path = join(root, name + '.json'); await writeFile(path, JSON.stringify(value)); return path; };
  let browser;
  try {
    await cli('repository', 'scan'); await cli('repository', 'analyze', '--max-files', '8', '--wait');
    const repo = await cli('repository', 'show');
    const source = repo.snapshot.files.find((f: any) => f.id === repo.plan.recommendations[0].references[0].sourceId);
    const task = { ...pilot, status: 'draft', approval: undefined, sources: [{ file: source.file, line: 1, fingerprint: source.fingerprint }] };
    await cli('catalog', 'save', '--input', await input('task', { task }));
    assert.equal((await cli('connection', 'show')).managed, false, 'Keep the reviewed pilot adapter and its private session/database checks.');
    const current = await cli('catalog', 'show', '--task', pilot.id);
    await cli('catalog', 'approve', '--task', pilot.id, '--digest', current.currentDigest);
    const job = await cli('run', '--task', pilot.id, '--harness');
    const finished = await agentCommand(['status', '--project', projectPath, '--id', job.id, '--wait']); assert.equal(finished.exitCode, 0);
    const result = (await cli('results')).attempts[0]; assert.equal(result.result.executionKind, 'scripted-harness'); assert.equal(result.result.verdict, 'pass');
    assert.ok(result.result.checks.every((c: any) => c.status === 'satisfied')); assert.ok(result.screenshots.length && result.video);
    const brief = JSON.parse(await readFile(join(result.directory, 'brief.json'), 'utf8'));
    assert.deepEqual(Object.keys(brief).sort(), ['data', 'goal', 'startUrl']); assert.ok(!JSON.stringify(brief).includes('fingerprint'));
    browser = await chromium.launch(); const page = await browser.newPage(); await page.goto((await cli('workbench', '--key', result.key)).url);
    await page.getByRole('heading', { name: 'Execution evidence', exact: true }).waitFor(); await page.locator('#evidence-stage img').waitFor();
  } finally { await browser?.close(); await server.close(); }
});

test('CLI configures and exercises ecommerce HTTP connections and rejects changed project/task revisions', { timeout: 30000 }, async () => {
  const { startCommerce } = await import('../demo/commerce/server.ts');
  const { initProject } = await import('../src/init.ts');
  const root = await mkdtemp(join(tmpdir(), 'scout-cli-connection-')), projectPath = await initProject(join(root, 'project'));
  const app = await startCommerce({ directory: join(root, 'app'), testMode: true });
  const server = await startWorkbench({ projectPath, port: 0 });
  const cli = async (...args: string[]) => (await agentCommand([...args, '--project', projectPath])).data as any;
  const input = async (name: string, value: unknown) => { const path = join(root, name + '.json'); await writeFile(path, JSON.stringify(value)); return path; };
  try {
    const initial = await cli('connection', 'show');
    const config = { version: 1, baseUrl: app.url, allowedOrigins: [], roles: { guest: {} }, isolation: 'per-attempt', setup: [{ path: '/test/namespaces', method: 'POST', body: { id: '{{attemptId}}' } }], cleanup: [{ path: '/test/namespaces/{{attemptId}}', method: 'DELETE' }], checks: {} };
    await cli('connection', 'save', '--input', await input('config', { config, digest: initial.digest }));
    const task = (await cli('catalog', 'show', '--task', 'example.goal')).task;
    const connection = await cli('connection', 'show');
    const completed = await cli('connection', 'complete', '--input', await input('complete', { id: task.id, digest: task.digest, projectDigest: connection.digest, data: {}, role: 'guest', startPath: '/t/{{attemptId}}/', outcomes: { outcome: { path: '/test/state/{{attemptId}}', field: 'orders', equals: 0 } }, resolution: 'The pilot supplies an isolated namespace and read-only order count; this exercises baseline readiness only.' }));
    await assert.rejects(cli('connection', 'save', '--input', await input('stale', { config, digest: initial.digest })), /changed/);
    await assert.rejects(cli('connection', 'complete', '--input', await input('stale-complete', { id: task.id, digest: (await cli('catalog', 'show', '--task', task.id)).currentDigest, projectDigest: connection.digest, data: {}, role: 'guest', startPath: '/', outcomes: {}, resolution: 'Old project settings' })), /changed/);
    const show = await cli('catalog', 'show', '--task', task.id);
    await cli('catalog', 'approve', '--task', task.id, '--digest', show.currentDigest);
    const exercise = await cli('connection', 'exercise', '--input', await input('exercise', { id: completed.task.id }));
    assert.equal(exercise.ready, true); assert.equal(exercise.cleanup, 'completed'); assert.match(exercise.note, /No browser task ran/);
    const now = await cli('connection', 'show'); const changed = { ...now.config, allowedOrigins: [...now.config.allowedOrigins, 'http://localhost:3000'] };
    await cli('connection', 'save', '--input', await input('changed', { config: changed, digest: now.digest }));
    await assert.rejects(cli('catalog', 'approve', '--task', task.id, '--digest', show.currentDigest), /changed|connection/i);
    await assert.rejects(cli('run', '--task', task.id), /changed|connection/i);
  } finally { await server.close(); await app.close(); }
});

test('clarification saves cannot clear stale source evidence and re-scans cannot clear unanswered context changes', { timeout: 15000 }, async () => {
  const { root, projectPath } = await workspace();
  const server = await startWorkbench({ projectPath, port: 0, repositoryAnalyzer: (snapshot, config, options) => analyzeRepository(snapshot, config, { ...options, modelFactory: mockModel }) });
  const cli = async (...args: string[]) => (await agentCommand([...args, '--project', projectPath])).data as any;
  try {
    await cli('repository', 'scan'); await cli('repository', 'analyze', '--wait');
    await writeFile(join(root, 'source', 'page.html'), '<form><button>Changed save</button></form>'); await cli('repository', 'scan');
    const repo = await cli('repository', 'show'); assert.equal(repo.stale, true);
    const answers = join(root, 'answers.txt'); await writeFile(answers, repo.answers);
    const unchanged = await cli('repository', 'answers', '--revision', repo.revision, '--answers-file', answers); assert.equal(unchanged.stale, true);
    await cli('repository', 'analyze', '--wait'); const fresh = await cli('repository', 'show'); assert.equal(fresh.stale, false);
    await writeFile(answers, 'Changed owner context'); await cli('repository', 'answers', '--revision', fresh.revision, '--answers-file', answers);
    await cli('repository', 'scan'); assert.equal((await cli('repository', 'show')).stale, true);
    await assert.rejects(cli('repository', 'proposals'), /changed/i);
  } finally { await server.close(); }
});
