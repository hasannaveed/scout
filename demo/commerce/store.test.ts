import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from './store.ts';

test('authentication uses expiring sessions and protects inventory by role', () => {
  const store = new Store(':memory:');
  try { assert.throws(() => store.login('customer@scout.local', 'wrong'), /Invalid/);
    const token = store.login('customer@scout.local', 'scout-demo'), user = store.user(token)!;
    assert.equal(user.role, 'customer'); assert.throws(() => store.createProduct(user, 'Desk', 100, 3), /Administrator/);
    const admin = store.user(store.login('admin@scout.local', 'scout-demo'))!;
    store.createProduct(admin, 'Desk', 100, 3); assert.equal(store.products().length, 4);
    store.db.prepare('UPDATE sessions SET expires=0 WHERE token=?').run(token); assert.equal(store.user(token), undefined);
  } finally { store.close(); }
});

test('checkout persists in SQLite, is idempotent, isolates ownership and clears only successful carts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-store-')), path = join(root, 'store.sqlite'); let store = new Store(path);
  try {
    const customer = store.user(store.login('customer@scout.local', 'scout-demo'))!, other = store.user(store.login('other@scout.local', 'scout-demo'))!;
    assert.throws(() => store.add(customer, 1, 99), /stock/);
    store.add(customer, 1, 2); const order = store.checkout(customer, 'checkout-key-1') as any;
    assert.equal(order.total, 9600); assert.equal((store.checkout(customer, 'checkout-key-1') as any).id, order.id); assert.equal(store.orders(customer).length, 1);
    assert.equal(store.cart(customer).length, 0); assert.equal((store.products()[0] as any).stock, 6); assert.equal(store.order(other, order.id), undefined);
    store.add(other, 1, 6); store.add(customer, 1, 1); store.checkout(customer, 'checkout-key-2');
    assert.throws(() => store.checkout(other, 'checkout-key-3'), /Stock changed/); assert.equal(store.cart(other).length, 1);
    store.close(); store = new Store(path); assert.equal(store.orders(customer).length, 2); assert.equal((store.products()[0] as any).stock, 5);
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
