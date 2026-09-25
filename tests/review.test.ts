import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { fixtureTask } from '../fixture/adapter.ts';
import { scriptedProductDriver } from '../fixture/harness.ts';
import { startReview } from '../src/review.ts';
import { discover } from '../src/discovery.ts';
import { initProject } from '../src/init.ts';
import { loadProject } from '../src/project.ts';
import { recoverInterrupted } from '../src/recovery.ts';
import { containedFile } from '../src/history.ts';
import { gunzipSync } from 'node:zlib';

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'interface-review-'));
  const task = fixtureTask('success');
  await writeFile(join(root, 'catalog.json'), JSON.stringify({ version: 1, tasks: [task], suites: [{ id: 'success', title: 'Success suite', taskIds: [task.id] }] }));
  const projectPath = join(root, 'project.json');
  await writeFile(projectPath, JSON.stringify({ version: 1, name: 'Review test', catalog: './catalog.json', adapter: { module: resolve('fixture/adapter.ts'), options: {} }, agent: { provider: 'codex' }, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', artifacts: './artifacts' }));
  return { root, projectPath };
}

test('review API enforces origins, tokens, digest approval, and artifact confinement', async () => {
  const { root, projectPath } = await workspace();
  const server = await startReview({ projectPath, port: 0 });
  try {
    const state = await (await fetch(`${server.url}/api/state`)).json();
    const post = (path: string, body: unknown, token = state.token, origin = server.url) => fetch(`${server.url}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Review-Token': token, Origin: origin }, body: JSON.stringify(body) });
    assert.equal((await post('tasks/approve', {}, '', server.url)).status, 403);
    assert.equal((await post('tasks/approve', {}, state.token, 'https://untrusted.test')).status, 403);
    const task = state.catalog.tasks[0];
    assert.equal((await post('tasks/approve', { id: task.id, digest: 'stale' })).status, 409);
    const { digest, executable, ...editable } = task;
    const changed = { ...editable, goal: 'Create the supplied product and confirm it persists.' };
    assert.equal((await post('tasks/save', { task: changed, digest })).status, 200);
    const after = await (await fetch(`${server.url}/api/state`)).json();
    assert.equal(after.catalog.tasks[0].executable, false);
    assert.equal(after.catalog.tasks[0].status, 'needs_review');
    assert.equal((await post('run', { task: task.id, executionKind: 'independent-agent' })).status, 400);
    assert.equal((await post('tasks/approve', { id: task.id, digest: after.catalog.tasks[0].digest })).status, 200);
    assert.equal((await post('run', { task: task.id, executionKind: 'scripted-harness' })).status, 400);
    assert.equal((await fetch(`${server.url}/api/attempt?key=${encodeURIComponent('../')}`)).status, 404);
    await writeFile(join(root, 'outside.json'), '{"secret":true}');
    await symlink(join(root, 'outside.json'), join(root, 'artifacts', 'linked.json'));
    await assert.rejects(containedFile(join(root, 'artifacts'), 'linked.json'), /not found/);
    await writeFile(join(root, 'artifacts', 'media.webm'), '0123456789');
    const range = await fetch(`${server.url}/artifacts/media.webm`, { headers: { Range: 'bytes=2-5' } });
    assert.equal(range.status, 206); assert.equal(await range.text(), '2345');
    assert.equal((await fetch(`${server.url}/artifacts/media.webm`, { headers: { Range: 'bytes=20-30' } })).status, 416);
  } finally { await server.close(); }
});

test('review UI runs a harness, inspects evidence, appends UX notes, and works on mobile', async () => {
  const { root, projectPath } = await workspace();
  const server = await startReview({ projectPath, port: 0, driverFactory: scriptedProductDriver });
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(server.url);
    await page.getByRole('heading', { name: 'Workspace overview' }).waitFor();
    await page.getByRole('button', { name: 'New run', exact: false }).first().click();
    await page.getByLabel('Task or suite').selectOption('task:products.success');
    await page.getByRole('radio', { name: 'Fixture harness', exact: false }).check();
    await page.getByRole('button', { name: 'Start run →' }).click();
    await page.getByRole('heading', { name: 'Live progress' }).waitFor();
    await page.getByRole('link', { name: 'Create product (success)', exact: true }).first().waitFor({ timeout: 30000 });
    await page.getByRole('link', { name: 'Create product (success)', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Execution evidence' }).waitFor();
    assert.equal(await page.locator('.callout').first().getByText('pass', { exact: true }).count(), 1);
    await page.locator('#evidence-stage img').waitFor();
    await page.getByRole('button', { name: 'Recording', exact: true }).click();
    await page.locator('#recording').waitFor();
    const detachedRecording = await page.locator('#recording').elementHandle();
    await page.getByRole('button', { name: 'Screenshots', exact: true }).click();
    await detachedRecording!.evaluate(video => video.dispatchEvent(new Event('timeupdate')));
    await page.getByRole('button', { name: 'Add note', exact: false }).click();
    await page.getByLabel('Review type').selectOption('ux');
    await page.getByLabel('Observation and reasoning').fill('The save confirmation is visible and easy to identify.');
    await page.getByRole('button', { name: 'Save review note' }).click();
    await page.getByText('The save confirmation is visible and easy to identify.', { exact: true }).waitFor();
    const state = await (await fetch(`${server.url}/api/state`)).json();
    assert.equal(state.attempts[0].verdict, 'pass');
    assert.equal(state.attempts[0].executionKind, 'scripted-harness');
    assert.equal(state.annotations[0].kind, 'ux');
    const exported = await (await fetch(`${server.url}/api/export?key=${encodeURIComponent(state.attempts[0].key)}`)).json();
    assert.equal(exported.result.verdict, 'pass'); assert.ok(exported.artifacts.length > 0);
    const archiveResponse = await fetch(`${server.url}/api/bundle?key=${encodeURIComponent(state.attempts[0].key)}`);
    assert.equal(archiveResponse.status, 200);
    const archive = gunzipSync(Buffer.from(await archiveResponse.arrayBuffer()));
    const names: string[] = [];
    for (let offset = 0; offset < archive.length - 512 && archive[offset];) {
      const name = archive.subarray(offset, offset + 100).toString().replace(/\0.*$/s, ''); names.push(name);
      const size = parseInt(archive.subarray(offset + 124, offset + 136).toString().replace(/\0.*$/s, ''), 8);
      assert.ok(Number.isFinite(size)); offset += 512 + Math.ceil(size / 512) * 512;
    }
    assert.ok(names.includes('review.json')); assert.ok(names.includes('result.json'));
    assert.ok(names.some(name => name.startsWith('screenshots/'))); assert.ok(names.some(name => name.startsWith('video/')));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(root, 'evidence-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(root, 'evidence-mobile.png'), fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'mobile page should not overflow');
    await page.goto(`${server.url}/#catalog`);
    await page.getByRole('button', { name: 'New task', exact: false }).click();
    await page.getByLabel('Task ID', { exact: true }).fill('products.draft');
    await page.getByLabel('Title', { exact: true }).fill('Draft task');
    await page.getByLabel('User goal').fill('Create a product from the provided data.');
    await page.getByLabel('Data, checks, setup, and effects (JSON)').fill(JSON.stringify({ data: { name: 'Test {{attempt_id}}', price: '5.00' }, setup: { scenario: 'success' }, checks: [{ id: 'product-saved', description: 'Product exists.' }], effects: ['create_product'] }));
    await page.getByRole('button', { name: 'Save task', exact: true }).click();
    await page.getByRole('heading', { name: 'Draft task', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Review & approve' }).click();
    await page.getByRole('button', { name: 'Approve revision' }).click();
    await page.getByRole('button', { name: 'Run task →' }).waitFor();
    await page.goto(`${server.url}/#catalog`);
    await page.getByRole('button', { name: 'Create suite', exact: true }).first().click();
    await page.getByLabel('Suite ID').fill('custom'); await page.getByLabel('Title', { exact: true }).fill('Custom suite');
    await page.getByRole('checkbox', { name: 'Draft task', exact: false }).check();
    await page.getByRole('button', { name: 'Save suite', exact: true }).click();
    await page.getByText('Custom suite', { exact: true }).waitFor();
    await page.goto(`${server.url}/#settings`);
    await page.getByLabel('Project name').fill('Updated review workspace');
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await page.getByText('Updated review workspace', { exact: true }).waitFor({ state: 'attached' });
    assert.equal(await page.getByLabel('Project name').inputValue(), 'Updated review workspace');
    assert.deepEqual(errors, []);
    console.log(`Review UI screenshots: ${root}`);
  } catch (error) {
    console.log('Review UI failure state:', await page.locator('body').innerText(), errors);
    await page.screenshot({ path: join(root, 'failure.png'), fullPage: true });
    throw error;
  } finally { await browser.close(); await server.close(); }
});

test('onboarding is non-overwriting; discovery is read-only; recovery never invents a pass', async () => {
  const root = await mkdtemp(join(tmpdir(), 'interface-lifecycle-'));
  const path = await initProject(join(root, 'project')); const project = await loadProject(path);
  assert.equal(project.name, 'My application');
  await assert.rejects(initProject(join(root, 'project')));
  await writeFile(join(root, 'project', 'page.tsx'), '<button>Create workspace</button>\n<h1>Members</h1>');
  const candidates = await discover(join(root, 'project'));
  assert.equal(candidates.length, 2); assert.equal(candidates[0].line, 1); assert.equal(candidates[0].confidence, 'candidate');
  assert.equal((JSON.parse(await readFile(project.catalog, 'utf8'))).tasks[0].status, 'draft');
  const dead = join(project.artifacts, 'dead-attempt'), live = join(project.artifacts, 'live-attempt');
  await mkdir(dead, { recursive: true }); await mkdir(live);
  await writeFile(join(dead, 'attempt.json'), JSON.stringify({ attemptId: 'dead-attempt', taskId: 'example.goal', executionKind: 'scripted-harness', phase: 'executing', pid: 2147483647 }));
  await writeFile(join(live, 'attempt.json'), JSON.stringify({ attemptId: 'live-attempt', phase: 'executing', pid: process.pid }));
  const report = await recoverInterrupted(project.artifacts);
  assert.deepEqual(report.recovered, ['dead-attempt']); assert.deepEqual(report.skipped, ['live-attempt']);
  const result = JSON.parse(await readFile(join(dead, 'result.json'), 'utf8'));
  assert.equal(result.verdict, null); assert.equal(result.lifecycle, 'interrupted'); assert.match(result.cleanupError, /Inspect/);
  assert.deepEqual((await recoverInterrupted(project.artifacts)).recovered, []);
});

test('reviewed negative cases pass only after invalid submission is visibly exercised', async () => {
  const { validationTask, createAdapter } = await import('../fixture/adapter.ts');
  const { runTask } = await import('../src/runner.ts');
  const root = await mkdtemp(join(tmpdir(), 'interface-validation-'));
  for (const kind of ['blank-name', 'negative-price'] as const) {
    const { result } = await runTask({ task: validationTask(kind), adapter: createAdapter(), driver: scriptedProductDriver(), artifacts: root, maxActions: 12, timeoutMs: 30000, retainVideo: 'failures' });
    assert.equal(result.verdict, 'pass', JSON.stringify(result));
  }
  const { result } = await runTask({ task: validationTask('blank-name'), adapter: createAdapter(), driver: async () => ({ type: 'finish', claim: 'completed' }), artifacts: root, maxActions: 2, timeoutMs: 10000, retainVideo: 'failures' });
  assert.equal(result.verdict, 'fail');
  assert.equal(result.checks.find(check => check.id === 'validation-exercised')?.status, 'unsatisfied');
});
