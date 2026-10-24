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
