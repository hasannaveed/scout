import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { startCommerce } from '../demo/commerce/server.ts';
import { createAdapter } from '../demo/commerce/adapter.ts';
import { loadCatalog, approveTask } from '../src/catalog.ts';
import { parseConnection, createAdapter as guidedAdapter, connectionTaskDigest } from '../src/connection.ts';

test('commerce pilot verifies login, persistent checkout, roles, and admin creation through the real UI', async () => {
  const browser = await chromium.launch(); const tasks = (await loadCatalog(resolve('demo/commerce/catalog.json'))).tasks;
  try {
    for (const task of tasks) {
      const cleanup: (() => Promise<void>)[] = []; const prepared = await createAdapter().prepare({ task: approveTask(task), attemptId: task.id, signal: AbortSignal.timeout(30000), deferCleanup(_n, fn) { cleanup.push(fn); } });
      const context = await browser.newContext({ storageState: prepared.storageState }); const page = await context.newPage(); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
      try { await page.goto(prepared.startUrl);
        if (task.id === 'commerce.login') { await page.getByLabel('Email').fill(String(task.data.email)); await page.getByLabel('Password').fill(String(task.data.password)); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.getByText(String(task.data.email), { exact: true }).waitFor(); }
        if (task.id === 'commerce.checkout') { const product = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Canvas day bag' }) }); await product.getByLabel('Quantity').fill('2'); await product.getByRole('button', { name: 'Add to cart' }).click(); await page.getByText('Added to your cart.').waitFor(); await page.getByRole('link', { name: 'Cart', exact: true }).click(); await page.getByRole('button', { name: 'Place demo order' }).click(); await page.getByText('Order #1', { exact: true }).waitFor(); await page.reload(); await page.getByText('Order #1', { exact: true }).waitFor(); }
        if (task.id === 'commerce.admin-product') { await page.getByLabel('Product name').fill(String(task.data.name)); await page.getByLabel('Price in cents (USD)').fill(String(task.data.cents)); await page.getByLabel('Available stock').fill(String(task.data.stock)); await page.getByRole('button', { name: 'Create product' }).click(); await page.getByText('Product created.').waitFor(); }
        if (task.id === 'commerce.customer-permissions') await page.getByRole('heading', { name: 'Administrator access required.' }).waitFor();
        assert.ok((await prepared.verify(page)).every(c => c.status === 'satisfied'), task.id);
        if (task.id === 'commerce.checkout') { await page.context().request.post(new URL('/api/cart', prepared.startUrl).href, { data: { productId: 2, quantity: 1 } }); assert.ok((await prepared.verify(page)).every(c => c.status === 'unsatisfied'), 'A claimed checkout must not pass with incorrect final state.'); } assert.deepEqual(errors, []);
        await page.setViewportSize({ width: 390, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await mkdir('artifacts/design-review', { recursive: true }); await page.screenshot({ path: `artifacts/design-review/${task.id}.png`, fullPage: true });
      } finally { await context.close(); for (const fn of cleanup.reverse()) await fn(); }
    }
  } finally { await browser.close(); }
});
test('guided connection exercises namespace setup and reset against the ecommerce application', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'scout-guided-commerce-')), app = await startCommerce({ directory, testMode: true });
  try {
    const config = parseConnection({ version: 1, baseUrl: app.url, allowedOrigins: [], roles: { guest: {} }, isolation: 'per-attempt', setup: [{ path: '/test/namespaces', method: 'POST', body: { id: '{{attemptId}}' } }], cleanup: [{ path: '/test/namespaces/{{attemptId}}', method: 'DELETE' }], checks: { 'cart/empty': { path: '/test/state/{{attemptId}}', field: 'orders', equals: 0 } } });
    const task: any = { id: 'cart', title: 'Empty cart', goal: 'Check empty cart', status: 'draft', data: {}, setup: { role: 'guest', startPath: '/t/{{attemptId}}/' }, effects: [], checks: [{ id: 'empty', description: 'No orders yet' }] }; task.setup.connectionDigest = connectionTaskDigest(config, task);
    const cleanups: (() => Promise<void>)[] = []; const prepared = await guidedAdapter({ connection: config, directory }).prepare({ task, attemptId: 'isolated-test', signal: AbortSignal.timeout(30000), deferCleanup(_n, fn) { cleanups.push(fn); } });
    assert.equal((await fetch(prepared.startUrl)).status, 200); assert.equal((await prepared.verify({} as any))[0].status, 'satisfied');
    for (const cleanup of cleanups.reverse()) await cleanup(); assert.equal((await fetch(app.url + '/test/state/isolated-test')).status, 404);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});
test('commerce API rejects anonymous writes and cross-account order reads', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'scout-commerce-api-')), app = await startCommerce({ directory });
  const login = async (email: string) => (await fetch(app.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'scout-demo' }) })).headers.get('set-cookie')!.split(';')[0];
  try {
    assert.equal((await fetch(app.url + '/api/products', { method: 'POST', body: '{}' })).status, 401);
    const cookie = await login('customer@scout.local');
    assert.equal((await fetch(app.url + '/api/products', { method: 'POST', headers: { cookie }, body: '{}' })).status, 403);
    await fetch(app.url + '/api/cart', { method: 'POST', headers: { cookie }, body: JSON.stringify({ productId: 1, quantity: 1 }) });
    const response = await fetch(app.url + '/api/checkout', { method: 'POST', headers: { cookie }, body: JSON.stringify({ key: 'checkout-api-1' }) }); const order = await response.json();
    assert.equal(response.status, 200); const other = await login('other@scout.local');
    assert.equal((await fetch(app.url + '/api/orders/' + order.id, { headers: { cookie: other } })).status, 404);
    assert.equal((await fetch(app.url + '/test/state/default')).status, 404);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});
