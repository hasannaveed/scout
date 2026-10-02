import { createServer } from 'node:http';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.ts';

export async function startCommerce(options: { directory: string; port?: number; testMode?: boolean }) {
  await mkdir(options.directory, { recursive: true });
  const stores = new Map<string, Store>();
  const open = (id: string) => { if (!stores.has(id)) stores.set(id, new Store(join(options.directory, id + '.sqlite'))); return stores.get(id)!; };
  let origin = '';
  const server = createServer(async (req, res) => {
    const json = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin)) return json(403, { error: 'Use the local application origin.' });
      const url = new URL(req.url ?? '/', origin);
      let data: any = {}; if (!['GET', 'HEAD'].includes(req.method ?? '')) { let text = ''; for await (const chunk of req) { text += chunk; if (text.length > 20000) throw new Error('Request is too large.'); } data = JSON.parse(text || '{}'); }
      const testMatch = /^\/test\/(?:namespaces|state)(?:\/([\w-]{1,100}))?$/.exec(url.pathname);
      if (testMatch) {
        if (!options.testMode) return json(404, { error: 'Not found.' });
        if (req.method === 'POST' && url.pathname === '/test/namespaces') { if (typeof data.id !== 'string' || !/^[\w-]{1,100}$/.test(data.id) || data.id === 'default' || stores.has(data.id)) throw new Error('Use a new isolated namespace.'); open(data.id); return json(200, { created: true }); }
        const id = testMatch[1]; if (!id || id === 'default') throw new Error('Choose an isolated namespace.');
        if (req.method === 'GET' && url.pathname.startsWith('/test/state/')) { if (!stores.has(id)) return json(404, { error: 'Namespace missing.' }); return json(200, open(id).state()); }
        if (req.method === 'DELETE' && url.pathname.startsWith('/test/namespaces/')) { stores.get(id)?.close(); stores.delete(id); for (const suffix of ['', '-wal', '-shm']) await rm(join(options.directory, id + '.sqlite' + suffix), { force: true }); return json(200, { deleted: true }); }
        return json(405, { error: 'Method not allowed.' });
      }
      const scoped = /^\/t\/([\w-]{1,100})(\/.*)?$/.exec(url.pathname), namespace = scoped?.[1] ?? 'default', path = scoped?.[2] ?? url.pathname;
      if (namespace !== 'default' && !stores.has(namespace)) return json(404, { error: 'Namespace missing.' });
      const store = open(namespace);
      const token = /(?:^|;\s*)scout_session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '', user = store.user(token);
      if (path === '/api/login' && req.method === 'POST') {
        const session = store.login(data.email, data.password); res.setHeader('Set-Cookie', `scout_session=${session}; HttpOnly; SameSite=Strict; Path=${scoped ? '/t/' + namespace : '/'}; Max-Age=3600`); return json(200, { user: store.user(session) });
      }
      if (path.startsWith('/api/')) {
        if (req.method === 'GET' && path === '/api/products') return json(200, store.products());
        if (req.method === 'GET' && path === '/api/me') return json(200, { user: user ?? null });
        if (!user) return json(401, { error: 'Sign in to continue.' });
        if (path === '/api/cart' && req.method === 'GET') return json(200, store.cart(user));
        if (path === '/api/cart' && req.method === 'POST') { store.add(user, data.productId, data.quantity); return json(200, { added: true }); }
        if (path === '/api/cart' && req.method === 'DELETE') { store.db.prepare('DELETE FROM cart WHERE user_id=?').run(user.id); return json(200, { cleared: true }); }
        if (path === '/api/checkout' && req.method === 'POST') return json(200, store.checkout(user, data.key));
        if (path === '/api/orders' && req.method === 'GET') return json(200, store.orders(user));
        if (/^\/api\/orders\/\d+$/.test(path) && req.method === 'GET') { const order = store.order(user, Number(path.split('/').at(-1))); return json(order ? 200 : 404, order ?? { error: 'Order not found.' }); }
        if (path === '/api/products' && req.method === 'POST') { if (user.role !== 'admin') return json(403, { error: 'Administrator access required.' }); return json(200, { id: Number(store.createProduct(user, data.name, data.cents, data.stock)) }); }
        return json(404, { error: 'Not found.' });
      }
      if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' });
      const asset = path === '/app.js' ? 'app.js' : path === '/style.css' ? 'style.css' : 'index.html';
      res.setHeader('Content-Type', asset.endsWith('.js') ? 'text/javascript' : asset.endsWith('.css') ? 'text/css' : 'text/html');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'self'");
      res.end(await readFile(new URL(asset, import.meta.url)));
    } catch (e) { json(400, { error: e instanceof Error ? e.message : 'Request failed.' }); }
  });
  await new Promise<void>((done, reject) => { server.once('error', reject); server.listen(options.port ?? 0, '127.0.0.1', done); });
  origin = `http://127.0.0.1:${(server.address() as any).port}`;
  return { url: origin, store: () => open('default'), async close() { await new Promise<void>(done => { server.close(() => done()); server.closeAllConnections(); }); for (const store of stores.values()) store.close(); stores.clear(); } };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await startCommerce({ directory: process.env.SCOUT_DEMO_DATA ?? 'artifacts/commerce-data', port: Number(process.env.PORT ?? 4320), testMode: process.env.SCOUT_TEST_MODE === '1' });
  console.log(`Scout commerce demo: ${app.url}`); const close = () => void app.close(); process.once('SIGINT', close); process.once('SIGTERM', close);
}
