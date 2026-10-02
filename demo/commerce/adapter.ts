import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppAdapter } from '../../src/adapter.ts';
import { startCommerce } from './server.ts';

export function createAdapter(): AppAdapter {
  return { id: 'scout-commerce-pilot', async prepare({ task, signal, deferCleanup }) {
    signal.throwIfAborted();
    const directory = await mkdtemp(join(tmpdir(), 'scout-commerce-attempt-'));
    deferCleanup('isolated database files', () => rm(directory, { recursive: true, force: true }));
    const app = await startCommerce({ directory }); deferCleanup('commerce application', () => app.close());
    const role = task.setup.role;
    if (!['customer', 'admin', 'anonymous'].includes(String(role))) throw new Error('Choose a pilot account role.');
    let storageState;
    if (role !== 'anonymous') {
      const response = await fetch(app.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${role}@scout.local`, password: 'scout-demo' }), signal });
      if (!response.ok) throw new Error('Pilot session setup failed.');
      const value = /scout_session=([^;]+)/.exec(response.headers.get('set-cookie') ?? '')?.[1]; if (!value) throw new Error('No pilot session cookie.');
      storageState = { cookies: [{ name: 'scout_session', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Strict' as const }], origins: [] };
    }
    return { startUrl: app.url + '/' + (task.id === 'commerce.login' ? '#login' : task.id === 'commerce.admin-product' || task.id === 'commerce.customer-permissions' ? '#admin' : ''), storageState,
      async verify(page) {
        const db = new DatabaseSync(join(directory, 'default.sqlite'), { readOnly: true });
        try {
          let satisfied = false;
          if (task.id === 'commerce.checkout') {
            const orders = db.prepare('SELECT * FROM orders').all() as any[];
            const cart = db.prepare('SELECT * FROM cart').all();
            const product = db.prepare('SELECT stock FROM products WHERE id=1').get() as any;
            const items = db.prepare('SELECT * FROM order_items').all() as any[];
            satisfied = orders.length === 1 && orders[0].user_id === 1 && orders[0].total === 4800 * Number(task.data.quantity) && cart.length === 0 && product.stock === 8 - Number(task.data.quantity) && items.length === 1 && items[0].quantity === Number(task.data.quantity);
          } else if (task.id === 'commerce.admin-product') {
            const product = db.prepare('SELECT * FROM products WHERE name=?').get(String(task.data.name)) as any;
            satisfied = product?.cents === Number(task.data.cents) && product?.stock === Number(task.data.stock);
          } else if (task.id === 'commerce.customer-permissions') {
            satisfied = (db.prepare('SELECT count(*) AS n FROM products').get() as any).n === 3 && await page.getByRole('heading', { name: 'Administrator access required.' }).isVisible();
          } else if (task.id === 'commerce.login') {
            const token = (await page.context().cookies()).find(c => c.name === 'scout_session')?.value;
            satisfied = Boolean(token && db.prepare('SELECT * FROM sessions WHERE token=? AND user_id=1 AND expires>?').get(token, Date.now()));
          }
          return task.checks.map(c => ({ id: c.id, name: c.description, status: satisfied ? 'satisfied' : 'unsatisfied', reason: 'Compared isolated SQLite state and, where required, the authenticated browser session or visible permission result.' }));
        } finally { db.close(); }
      }, classify() { return []; } };
  } };
}
