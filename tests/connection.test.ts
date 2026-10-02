import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { parseConnection, createAdapter, validateConnection, connectionState, saveConnection } from '../src/connection.ts';
import { initProject } from '../src/init.ts';
import { parseTask } from '../src/catalog.ts';
import { startReview } from '../src/review.ts';

const task = parseTask({ id: 'save', title: 'Save', goal: 'Save a record', status: 'draft', data: { name: 'Example' }, setup: { role: 'customer' }, effects: ['Save isolated record'], checks: [{ id: 'saved', description: 'Record persisted' }] });
async function app() {
  const calls: string[] = []; let saved = false;
  const server = createServer((req, res) => { calls.push(`${req.method} ${req.url}`); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ saved })); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  const config = parseConnection({ version: 1, baseUrl: url, allowedOrigins: [], roles: { customer: {} }, isolation: 'per-attempt', setup: [{ path: '/setup/{{attemptId}}', method: 'POST' }], cleanup: [{ path: '/reset/{{attemptId}}', method: 'DELETE' }], checks: { 'save/saved': { path: '/state/{{attemptId}}', field: 'saved', equals: true } } });
  return { url, config, calls, save() { saved = true; }, close: () => new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); }) };
}
test('connection validates without writes, independently verifies outcomes and cleans isolated state', async () => {
  const fixture = await app();
  try {
    const preflight = await validateConnection(fixture.config, [task], tmpdir()); assert.equal(preflight.ready, true); assert.deepEqual(fixture.calls, ['GET /']);
    let cleanup: (() => Promise<void>) | undefined;
    const adapter = createAdapter({ connection: fixture.config, directory: tmpdir() });
    const prepared = await adapter.prepare({ task, attemptId: 'one', signal: new AbortController().signal, deferCleanup(_n, f) { cleanup = f; } });
    assert.equal((await prepared.verify({} as any))[0].status, 'unsatisfied'); fixture.save();
    assert.equal((await prepared.verify({} as any))[0].status, 'satisfied'); await cleanup!();
    assert.ok(fixture.calls.includes('DELETE /reset/one'));
    await assert.rejects(adapter.prepare({ task: { ...task, setup: {} }, attemptId: 'two', signal: new AbortController().signal, deferCleanup() {} }), /role/);
    assert.throws(() => parseConnection({ ...fixture.config, cleanup: [] }), /isolation/);
    assert.throws(() => parseConnection({ ...fixture.config, checks: { x: { path: '//evil.test', field: '', equals: true } } }), /relative/);
    assert.equal((await validateConnection({ ...fixture.config, checks: {} }, [task], tmpdir())).ready, false);
  } finally { await fixture.close(); }
});
test('connection save rejects stale edits and preserves the original adapter; UI reports missing mappings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-connect-')), projectPath = await initProject(join(root, 'project')), fixture = await app();
  const original = await readFile(join(root, 'project/adapter.ts'), 'utf8');
  const initial = await connectionState(projectPath);
  await saveConnection(projectPath, fixture.config, initial.digest);
  await assert.rejects(saveConnection(projectPath, fixture.config, initial.digest), /changed/);
  assert.equal(await readFile(join(root, 'project/adapter.ts'), 'utf8'), original);
  const server = await startReview({ projectPath, port: 0 }), browser = await chromium.launch();
  try {
    const page = await browser.newPage(); await page.goto(server.url + '/#connection');
    await page.getByRole('heading', { name: 'Connect application', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Validate connection', exact: true }).click();
    await page.getByRole('heading', { name: 'Connection readiness' }).waitFor();
    assert.match(await page.locator('main').innerText(), /map outcome/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  } finally { await browser.close(); await server.close(); await fixture.close(); }
});
