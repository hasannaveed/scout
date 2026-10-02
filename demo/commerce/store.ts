import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export type User = { id: number; email: string; role: string };
export class Store {
  db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('customer','admin')));
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, cents INTEGER NOT NULL CHECK(cents >= 0), stock INTEGER NOT NULL CHECK(stock >= 0));
      CREATE TABLE IF NOT EXISTS cart(user_id INTEGER REFERENCES users(id), product_id INTEGER REFERENCES products(id), quantity INTEGER NOT NULL CHECK(quantity > 0), PRIMARY KEY(user_id, product_id));
      CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), checkout_key TEXT NOT NULL, total INTEGER NOT NULL, created_at TEXT NOT NULL, UNIQUE(user_id, checkout_key));
      CREATE TABLE IF NOT EXISTS order_items(order_id INTEGER REFERENCES orders(id), product_id INTEGER REFERENCES products(id), quantity INTEGER NOT NULL, cents INTEGER NOT NULL);
    `);
    if (!(this.db.prepare('SELECT count(*) AS n FROM users').get() as any).n) {
      const password = scryptSync('scout-demo', 'scout-local-demo', 32).toString('hex');
      const insert = this.db.prepare('INSERT INTO users(email,password,role) VALUES(?,?,?)');
      insert.run('customer@scout.local', password, 'customer'); insert.run('other@scout.local', password, 'customer'); insert.run('admin@scout.local', password, 'admin');
      this.db.prepare('INSERT INTO products(name,cents,stock) VALUES(?,?,?)').run('Canvas day bag', 4800, 8);
      this.db.prepare('INSERT INTO products(name,cents,stock) VALUES(?,?,?)').run('Field notebook', 1200, 20);
      this.db.prepare('INSERT INTO products(name,cents,stock) VALUES(?,?,?)').run('Desk cup', 1800, 12);
    }
  }
  login(email: string, password: string) {
    if (typeof email !== 'string' || typeof password !== 'string' || password.length > 200) throw new Error('Invalid email or password.');
    const user = this.db.prepare('SELECT * FROM users WHERE email=?').get(email) as any;
    if (!user || !timingSafeEqual(scryptSync(password, 'scout-local-demo', 32), Buffer.from(user.password, 'hex'))) throw new Error('Invalid email or password.');
    const token = randomBytes(32).toString('hex'); this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token, user.id, Date.now() + 3600000); return token;
  }
  user(token: string): User | undefined { return this.db.prepare('SELECT u.id,u.email,u.role FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?').get(token, Date.now()) as User | undefined; }
  products() { return this.db.prepare('SELECT * FROM products ORDER BY id').all(); }
  cart(user: User) { return this.db.prepare('SELECT p.*,c.quantity FROM cart c JOIN products p ON p.id=c.product_id WHERE c.user_id=?').all(user.id); }
  add(user: User, productId: number, quantity: number) {
    if (user.role !== 'customer') throw new Error('Only customers can shop.');
    if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 1) throw new Error('Use a positive whole quantity.');
    const p = this.db.prepare('SELECT stock FROM products WHERE id=?').get(productId) as any;
    const current = this.db.prepare('SELECT quantity FROM cart WHERE user_id=? AND product_id=?').get(user.id, productId) as any;
    if (!p || quantity + (current?.quantity ?? 0) > p.stock) throw new Error('Not enough stock.');
    this.db.prepare('INSERT INTO cart VALUES(?,?,?) ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=quantity+excluded.quantity').run(user.id, productId, quantity);
  }
  checkout(user: User, key: string) {
    if (user.role !== 'customer') throw new Error('Only customers can checkout.');
    if (typeof key !== 'string' || !/^[\w-]{8,100}$/.test(key)) throw new Error('Checkout requires an idempotency key.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const old = this.db.prepare('SELECT * FROM orders WHERE user_id=? AND checkout_key=?').get(user.id, key);
      if (old) { this.db.exec('COMMIT'); return old; }
      const items = this.cart(user) as any[]; if (!items.length) throw new Error('Your cart is empty.');
      let total = 0;
      for (const item of items) {
        const updated = this.db.prepare('UPDATE products SET stock=stock-? WHERE id=? AND stock>=?').run(item.quantity, item.id, item.quantity);
        if (!updated.changes) throw new Error('Stock changed. Review your cart.'); total += item.cents * item.quantity;
      }
      const id = this.db.prepare('INSERT INTO orders(user_id,checkout_key,total,created_at) VALUES(?,?,?,?)').run(user.id, key, total, new Date().toISOString()).lastInsertRowid;
      for (const item of items) this.db.prepare('INSERT INTO order_items VALUES(?,?,?,?)').run(id, item.id, item.quantity, item.cents);
      this.db.prepare('DELETE FROM cart WHERE user_id=?').run(user.id); this.db.exec('COMMIT'); return this.db.prepare('SELECT * FROM orders WHERE id=?').get(id);
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  orders(user: User) { return this.db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(user.id); }
  order(user: User, id: number) { return this.db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(id, user.id); }
  createProduct(user: User, name: string, cents: number, stock: number) {
    if (user.role !== 'admin') throw new Error('Administrator access required.');
    if (typeof name !== 'string' || !name.trim() || name.length > 100 || !Number.isSafeInteger(cents) || cents < 0 || !Number.isSafeInteger(stock) || stock < 0) throw new Error('Provide a name and nonnegative whole price and stock.');
    return this.db.prepare('INSERT INTO products(name,cents,stock) VALUES(?,?,?)').run(name.trim(), cents, stock).lastInsertRowid;
  }
  state() { return { orders: (this.db.prepare('SELECT count(*) AS n FROM orders').get() as any).n, products: this.products(), carts: this.db.prepare('SELECT * FROM cart').all(), orderRows: this.db.prepare('SELECT * FROM orders').all() }; }
  close() { this.db.close(); }
}
