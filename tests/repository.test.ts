import { test } from 'node:test';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { scanRepository, readExcerpt, selectSources, redactSource } from '../src/repository.ts';
import type { RepositorySnapshot, SourceExcerpt } from '../src/repository.ts';
import { analyzeRepository, parseAnalysis } from '../src/repository-analysis.ts';
import type { AnalysisPlan } from '../src/repository-analysis.ts';
import { createRepositoryWorkspace } from '../src/repository-workspace.ts';
import { createRepositoryReview } from '../src/repository-review.ts';
import { loadProject } from '../src/project.ts';
import { assertApproved, loadCatalog } from '../src/catalog.ts';
import { sourceImpact } from '../src/impact.ts';
import { startReview } from '../src/review.ts';
import type { createStructuredCodex } from '../src/codex.ts';
const exec = promisify(execFile);
async function sample() {
  const root = await mkdtemp(join(tmpdir(), 'scout-repository-'));
  for (const dir of ['backend', 'db', 'frontend', 'tests', 'node_modules', 'ignored']) await mkdir(join(root, dir));
  await writeFile(join(root, 'backend/orders.py'), 'from models import Order\n@app.post("/orders")\ndef create_order(user, amount):\n    authorize(user, "buyer")\n    if amount <= 0: raise ValueError("Positive amount required")\n    return Order.create(owner=user.id, amount=amount)\n');
  await writeFile(join(root, 'db/schema.sql'), 'CREATE TABLE orders (id INT PRIMARY KEY, owner INT NOT NULL, amount DECIMAL CHECK (amount > 0));\n');
  await writeFile(join(root, 'frontend/Checkout.tsx'), 'export function Checkout() { return <form><button>Place order</button></form> }\n');
  await writeFile(join(root, 'backend/authorization.rb'), 'def authorize(user, role)\n  raise Forbidden unless user.role == role\nend\n');
  await writeFile(join(root, 'tests/orders.test.ts'), 'test("reject zero amount", () => expect(createOrder(0)).toThrow());\n');
  await writeFile(join(root, 'package.json'), '{"scripts":{"start":"echo NEVER_EXECUTE"},"dependencies":{"express":"*"}}');
  await writeFile(join(root, '.env'), 'SECRET=must-not-read');
  await writeFile(join(root, 'credentials.json'), '{"password":"must-not-read"}');
  await writeFile(join(root, 'node_modules/hidden.ts'), 'neverReadThis();');
  await writeFile(join(root, 'ignored/private.ts'), 'ignored=true;');
  await writeFile(join(root, '.gitignore'), 'ignored/\n');
  await exec('git', ['init', '--quiet', root]);
  return root;
}
function content(excerpts: SourceExcerpt[], request: { sourceId: string; line: number }[] = []) {
  const refs = excerpts.slice(0, 2).map(e => ({ sourceId: e.sourceId, line: e.startLine }));
  return { summary: 'Checkout calls an order endpoint whose validation and schema require a positive amount.', components: [{ name: 'Order creation', description: 'Order handler and stored amount constraints.', confidence: 'observed', references: refs }],
    recommendations: ['browser', 'api', 'unit'].map((kind, i) => ({ title: `${kind}: reject zero order amount`, goal: 'A zero-amount order is rejected without creating a record.', kind, priority: 'high', category: 'validation', rationale: 'Exercise both endpoint validation and the database constraint.', roles: ['buyer'], preconditions: ['An isolated buyer and empty order namespace'], steps: ['Submit an order with amount zero'], checks: ['No order was created', 'A validation failure is observable'], effects: ['attempt_order_creation'], assumptions: ['Confirm the visible validation message'], references: [refs[i % refs.length]] })),
    questions: [{ question: 'Can administrators place orders?', why: 'Only the buyer role was observed.', references: refs }], gaps: ['Payment provider behavior is not shown.'], requests: request };
}
function fakeFactory(snapshot: RepositorySnapshot, seen: string[] = []) {
  return (async (_config: unknown, policy: { parse: (value: string) => unknown }) => ({ metadata: { provider: 'codex', inputTokens: 100, outputTokens: 40 },
    async request(input: string) {
      const data = JSON.parse(input); seen.push(data.phase ?? 'planning');
      if (!data.phase) return policy.parse(JSON.stringify({ rationale: 'Read backend and schema alongside the UI.', requests: snapshot.files.slice(0, 3).map(f => ({ sourceId: f.id, line: 1 })) }));
      if (data.phase === 'synthesize') return policy.parse(JSON.stringify({ ...data.analyses[0], requests: [] }));
      if (data.phase === 'analyze') return policy.parse(JSON.stringify(content(data.sources, [{ sourceId: snapshot.files.at(-1)!.id, line: 1 }])));
      return policy.parse(JSON.stringify(content(data.sources)));
    }, async close() {} })) as typeof createStructuredCodex;
}
async function analyzed(root: string) {
  const snapshot = await scanRepository(root), phases: string[] = [];
  const plan = await analyzeRepository(snapshot, { provider: 'codex' }, { maxFiles: 8, focus: 'Checkout and permissions', answers: 'Only buyers can place orders.', modelFactory: fakeFactory(snapshot, phases) });
  return { snapshot, plan, phases };
}

test('repository inventory covers backend, schema, authorization and UI while enforcing exclusions and source snapshots', async () => {
  const root = await sample(), outside = join(await mkdtemp(join(tmpdir(), 'scout-outside-')), 'outside.ts'); await writeFile(outside, 'outside-secret');
  await symlink(outside, join(root, 'linked.ts'));
  const snapshot = await scanRepository(root);
  assert.equal(snapshot.gitIgnore, true);
  assert.ok(snapshot.files.some(f => f.file.endsWith('.py') && f.categories.includes('backend')));
  assert.ok(snapshot.files.some(f => f.file.endsWith('.sql') && f.categories.includes('schema')));
  assert.ok(snapshot.files.some(f => f.file.endsWith('.rb') && f.categories.includes('authorization')));
  assert.ok(snapshot.files.some(f => f.categories.includes('tests')));
  assert.ok(!snapshot.files.some(f => /ignored|credentials|node_modules|\.env|linked/.test(f.file)));
  const py = snapshot.files.find(f => f.file.endsWith('.py'))!;
  assert.match((await readExcerpt(snapshot, py.id)).text, /Positive amount/);
  await assert.rejects(readExcerpt(snapshot, '../outside'), /Unknown source/);
  await assert.rejects(readExcerpt(snapshot, py.id, -1), /line range/);
  await writeFile(join(root, py.file), 'changed'); await assert.rejects(readExcerpt(snapshot, py.id), /Source changed/);
  assert.ok(selectSources(snapshot, 5).some(f => f.categories.includes('schema')));
  const redacted = redactSource('const password = "private123";\nconst key = "ghp_abcdefghijklmnopqrstuvwxyz";\nurl="postgres://user:secret@localhost/app"');
  assert.doesNotMatch(redacted, /private123|ghp_|user:secret/); assert.match(redacted, /REDACTED/);
});

test('multi-pass analysis follows related source and synthesizes grounded recommendations without approving or executing', async () => {
  const { snapshot, plan, phases } = await analyzed(await sample());
  assert.deepEqual(phases, ['planning', 'analyze', 'finish-group', 'synthesize']);
  assert.equal(plan.calls, 4); assert.equal(plan.recommendations.length, 3); assert.equal(plan.questions.length, 1);
  assert.equal(plan.analyzedFiles.length, snapshot.files.length); assert.equal(plan.omittedFiles.length, 0);
  assert.equal(plan.answers, 'Only buyers can place orders.'); assert.ok(plan.recommendations.every(r => r.disposition === 'pending'));
  assert.ok(plan.excerpts.length); assert.equal(plan.usage.length, 3);
  const invalid = content(plan.excerpts); invalid.recommendations[0].references[0] = { sourceId: 'invented-file', line: 1 };
  assert.throws(() => parseAnalysis(JSON.stringify(invalid), snapshot, plan.excerpts), /not read/);
  const outOfRange = content(plan.excerpts); outOfRange.components[0].references[0].line = 999999;
  assert.throws(() => parseAnalysis(JSON.stringify(outOfRange), snapshot, plan.excerpts), /not read/);
  await assert.rejects(analyzeRepository(snapshot, { provider: 'codex' }, { maxFiles: 500 }), /8–160/);
  const signal = AbortSignal.abort(); await assert.rejects(analyzeRepository(snapshot, { provider: 'codex' }, { signal }), /abort/i);
});

test('draft workspaces keep nonbrowser recommendations separate and preserve private source provenance', async () => {
  const { snapshot, plan } = await analyzed(await sample());
  const parent = await mkdtemp(join(tmpdir(), 'scout-export-')), directory = join(parent, 'draft');
  const result = await createRepositoryWorkspace(directory, snapshot, plan, { name: 'Order app', baseUrl: '', recommendationIds: plan.recommendations.map(r => r.id), agent: { provider: 'codex' } });
  assert.equal(result.browserTasks, 1); assert.equal(result.recommendations, 3);
  const project = await loadProject(result.projectPath), catalog = await loadCatalog(project.catalog);
  assert.equal(project.sourceRoot, snapshot.root); assert.equal(project.adapter.options.baseUrl, '');
  assert.throws(() => assertApproved(catalog.tasks[0]), /draft/);
  assert.deepEqual(await sourceImpact(catalog, project.sourceRoot!), {});
  assert.equal(catalog.tasks[0].sources?.length, 1);
  assert.match(await readFile(project.adapter.module, 'utf8'), /status: 'unknown'/);
  assert.equal(JSON.parse(await readFile(join(directory, 'coverage-plan.json'), 'utf8')).recommendations.length, 3);
  await assert.rejects(createRepositoryWorkspace(directory, snapshot, plan, { name: 'Again', baseUrl: '', recommendationIds: plan.recommendations.map(r => r.id), agent: { provider: 'codex' } }), /EEXIST/);
});

test('repository jobs preserve results, reject stale reviews, cancel, and recover interrupted analysis', async () => {
  const root = await sample(), meta = await mkdtemp(join(tmpdir(), 'scout-jobs-'));
  let hold = false;
  const service = await createRepositoryReview(meta, root, async (snapshot, config, options) => {
    if (hold) { await new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true })); }
    return analyzeRepository(snapshot, config, { ...options, modelFactory: fakeFactory(snapshot) });
  });
  await service.scan(root); await service.start({ maxFiles: 8 }, { provider: 'codex' });
  while (service.state().job?.status === 'running') await new Promise(r => setTimeout(r, 10));
  const plan = service.export(); assert.equal(service.state().job?.status, 'completed');
  assert.ok(service.state().plan?.excerpts.every(e => !('text' in e)));
  await assert.rejects(service.review({ planId: 'stale', id: plan.recommendations[0].id, disposition: 'accepted' }), /changed/);
  await service.review({ planId: plan.id, id: plan.recommendations[0].id, disposition: 'accepted' });
  assert.equal(service.export().recommendations[0].disposition, 'accepted');
  hold = true; await service.start({ maxFiles: 8 }, { provider: 'codex' });
  await assert.rejects(service.scan(root), /Cancel or finish/); service.cancel(); await service.close();
  assert.equal(service.state().job?.status, 'cancelled'); assert.equal(service.export().id, plan.id);
  const path = join(meta, 'repository.json'), saved = JSON.parse(await readFile(path, 'utf8')); saved.job.status = 'running'; await writeFile(path, JSON.stringify(saved));
  const restored = await createRepositoryReview(meta, root);
  assert.equal(restored.state().job?.status, 'interrupted'); assert.equal(restored.export().id, plan.id);
  await writeFile(join(root, 'new.go'), 'package main\nfunc main() {}'); await restored.scan(root);
  assert.equal(restored.state().plan?.id, plan.id); assert.equal(restored.state().stale, true); await restored.close();
});

test('repository API requires token, validates roots and source references, and exposes scan without executing code', async () => {
  const root = await sample(), workspace = await mkdtemp(join(tmpdir(), 'scout-api-'));
  const config = { version: 1, name: 'Scan test', catalog: './catalog.json', adapter: { module: resolve('fixture/adapter.ts'), options: {} }, agent: { provider: 'codex' }, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', artifacts: './artifacts' };
  await writeFile(join(workspace, 'catalog.json'), '{"version":1,"tasks":[],"suites":[]}'); await writeFile(join(workspace, 'project.json'), JSON.stringify(config));
  const server = await startReview({ projectPath: join(workspace, 'project.json'), port: 0 });
  try {
    const initial = await (await fetch(server.url + '/api/state')).json();
    const post = (body: unknown, token = initial.token) => fetch(server.url + '/api/repository/scan', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Review-Token': token }, body: JSON.stringify(body) });
    assert.equal((await post({ directory: root }, '')).status, 403);
    assert.equal((await post({ directory: join(root, 'package.json') })).status, 400);
    const scanned = await (await post({ directory: root })).json(); assert.ok(scanned.snapshot.files.length);
    const file = scanned.snapshot.files[0];
    assert.equal((await fetch(server.url + `/api/repository/source?id=${file.id}&line=1`)).status, 200);
    assert.equal((await fetch(server.url + '/api/repository/source?id=../../etc/passwd&line=1')).status, 400);
    assert.equal((await fetch(server.url + '/api/repository/export')).status, 400);
    assert.equal((await (await fetch(server.url + '/api/state')).json()).repository.snapshot.root, root);
  } finally { await server.close(); }
});

test('repository UI scans, analyzes, reviews evidence, and exports an isolated draft workspace on desktop and mobile', async () => {
  const root = await sample(), workspace = await mkdtemp(join(tmpdir(), 'scout-ui-'));
  await writeFile(join(workspace, 'catalog.json'), '{"version":1,"tasks":[],"suites":[]}');
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ version: 1, name: 'Repository UI test', catalog: './catalog.json', adapter: { module: resolve('fixture/adapter.ts'), options: {} }, agent: { provider: 'codex' }, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', artifacts: './artifacts' }));
  const server = await startReview({ projectPath: join(workspace, 'project.json'), port: 0, repositoryAnalyzer: (snapshot, config, options) => analyzeRepository(snapshot, config, { ...options, modelFactory: fakeFactory(snapshot) }) });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(server.url + '/#discovery');
    await page.getByRole('heading', { name: 'Repository analysis', exact: true }).waitFor();
    await page.getByLabel('Local repository folder').fill(root);
    await page.getByRole('button', { name: 'Scan folder', exact: true }).click();
    await page.getByRole('heading', { name: 'Source inventory', exact: true }).waitFor();
    await page.getByLabel('What should Scout focus on?').fill('Checkout, backend validation and permissions');
    await page.getByLabel('Source coverage budget').selectOption('24');
    await page.getByRole('button', { name: 'Analyze with Codex', exact: true }).click();
    await page.getByRole('heading', { name: 'Recommended coverage', exact: true }).waitFor();
    assert.equal(await page.locator('.repository-case').count(), 3);
    await page.locator('.repository-case').first().getByRole('button', { name: 'Accept recommendation' }).click();
    await page.locator('.repository-case .badge.accepted').waitFor();
    await page.locator('.repository-case .source-link').first().click();
    await page.locator('dialog pre').waitFor(); assert.ok((await page.locator('dialog pre').innerText()).length > 10);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Open questions', exact: false }).click();
    await page.getByRole('heading', { name: 'Can administrators place orders?', exact: true }).waitFor();
    await page.getByLabel('Clarifications and missing business rules').fill('Only buyers place orders.');
    await page.getByRole('button', { name: 'Reanalyze with Codex', exact: true }).click();
    await page.getByRole('heading', { name: 'Recommended coverage', exact: true }).waitFor();
    await page.getByLabel('Test type').selectOption('api'); assert.equal(await page.locator('.repository-case').count(), 1);
    await page.getByLabel('Test type').selectOption('all');
    await page.locator('.repository-case summary').first().click();
    await mkdir('artifacts/design-review', { recursive: true });
    await page.locator('#repository-directory').focus();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: 'artifacts/design-review/repository-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'mobile overflow');
    await page.screenshot({ path: 'artifacts/design-review/repository-mobile.png', fullPage: true });
    await page.getByRole('button', { name: 'Create draft workspace', exact: true }).click();
    await page.getByLabel('Project name', { exact: true }).fill('Orders coverage');
    await page.getByRole('button', { name: 'Create workspace', exact: true }).click();
    await page.getByText('Draft workspace created', { exact: true }).waitFor();
    const state = await (await fetch(server.url + '/api/state')).json();
    assert.equal(state.catalog.tasks.length, 0, 'source recommendations must not pollute the current project catalog');
    const catalog = await loadCatalog(join(state.repository.workspace.directory, 'catalog.json'));
    assert.equal(catalog.tasks.length, 1); assert.equal(catalog.tasks[0].status, 'draft');
    assert.equal(state.repository.plan.answers, 'Only buyers place orders.');
    assert.equal((await fetch(server.url + '/api/repository/export')).status, 200);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await server.close(); }
});

test('bounded analysis discloses omitted files and works without UI source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-backend-'));
  await mkdir(join(root, 'services'));
  for (let i = 0; i < 18; i++) await writeFile(join(root, 'services', `service-${i}.go`), `package service\nfunc Validate${i}(amount int) bool { return amount > 0 }\n`);
  await writeFile(join(root, 'schema.sql'), 'CREATE TABLE invoices (amount INT CHECK (amount > 0));\n');
  await writeFile(join(root, 'too-big.ts'), 'x'.repeat(512001));
  const snapshot = await scanRepository(root);
  assert.equal(snapshot.files.length, 19); assert.equal(snapshot.skipped['unreadable, binary or oversized'], 1);
  const plan = await analyzeRepository(snapshot, { provider: 'codex' }, { maxFiles: 8, modelFactory: fakeFactory(snapshot) });
  assert.ok(plan.analyzedFiles.length <= 9); assert.ok(plan.omittedFiles.length >= 10);
  assert.equal(plan.analyzedFiles.length + plan.omittedFiles.length, snapshot.files.length);
  assert.ok(plan.limitations.some(s => s.includes('outside the selected analysis scope')));
  assert.ok(plan.excerpts.some(e => e.file === 'schema.sql'));
});

test('independent source groups run with bounded concurrency and all model sessions close', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-parallel-analysis-'));
  for (let i = 0; i < 24; i++) await writeFile(join(root, `handler-${i}.ts`), `export function handle${i}() { return true; }`);
  const snapshot = await scanRepository(root), base = fakeFactory(snapshot);
  let active = 0, peak = 0, opened = 0, closed = 0;
  const factory: typeof createStructuredCodex = async (config, policy) => {
    const model = await base(config, policy); opened++;
    return { ...model, async request(input, images, signal) {
      const data = JSON.parse(input), group = ['analyze', 'finish-group'].includes(data.phase);
      if (group) { active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 20)); }
      try { return await model.request(input, images, signal); } finally { if (group) active--; }
    }, async close() { closed++; await model.close(); } };
  };
  const plan = await analyzeRepository(snapshot, { provider: 'codex' }, { maxFiles: 24, modelFactory: factory });
  assert.equal(peak, 2); assert.equal(active, 0); assert.equal(opened, closed); assert.equal(plan.calls, 8);
  assert.equal(plan.analyzedFiles.length, 24);
});
