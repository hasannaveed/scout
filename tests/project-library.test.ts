import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { initProject } from '../src/init.ts';
import { startReview } from '../src/review.ts';

test('project library creates, switches and reopens isolated workspaces without executing adapters', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-library-')), first = await initProject(join(root, 'first')), second = await initProject(join(root, 'second'));
  const server = await startReview({ projectPath: first, port: 0 }), browser = await chromium.launch();
  try {
    const initial = await (await fetch(server.url + '/api/state')).json();
    const page = await browser.newPage(); await page.goto(server.url + '/#projects');
    await page.getByLabel('Project file or new folder').fill(second);
    await page.locator('form').getByRole('button', { name: 'Open project', exact: true }).click();
    await page.getByRole('heading', { name: 'Connect application', exact: true }).waitFor();
    const next = await (await fetch(server.url + '/api/state')).json();
    assert.equal(next.library.current, second); assert.notEqual(next.token, initial.token); assert.equal(next.library.entries.length, 2);
    assert.equal((await fetch(server.url + '/api/projects/open', { method: 'POST', headers: { 'X-Review-Token': initial.token }, body: JSON.stringify({ path: first }) })).status, 403);
    await page.goto(server.url + '/#projects');
    await page.locator('[data-action="project-open"]').click();
    await page.getByRole('heading', { name: 'Workspace overview', exact: false }).waitFor().catch(async () => { await page.waitForURL('**/#overview'); });
    assert.equal((await (await fetch(server.url + '/api/state')).json()).library.current, first);
    await page.goto(server.url + '/#projects'); await page.locator('[data-action="project-remove"]').click();
    await page.getByText(second, { exact: true }).waitFor({ state: 'detached' });
    assert.ok(await readFile(second, 'utf8'));
    await page.getByLabel('Project file or new folder').fill(join(root, 'third')); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await page.getByRole('heading', { name: 'Connect application', exact: true }).waitFor();
    assert.equal((await (await fetch(server.url + '/api/state')).json()).library.entries.length, 2);
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(server.url + '/#projects');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  } finally { await browser.close(); await server.close(); }
});
