import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const scenarios = ['success', 'hidden-control', 'obstructed-control', 'false-success', 'save-error'] as const;
export type Scenario = typeof scenarios[number];
export type Product = { id: string; name: string; price: string };

export function isScenario(value: string): value is Scenario {
  return scenarios.includes(value as Scenario);
}

// One server per attempt keeps fault selection and fixture state outside the browser.
export async function startFixture(options: { scenario: Scenario; port?: number }) {
  const products: Product[] = [];
  const template = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('./app.js', import.meta.url), 'utf8');
  const style = await readFile(new URL('./style.css', import.meta.url), 'utf8');
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/') {
        const control = options.scenario === 'hidden-control'
          ? '' : '<button id="create" type="button">Add product</button>';
        const overlay = options.scenario === 'obstructed-control'
          ? '<div class="sync-shield" role="status">Updating catalog…</div>' : '';
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(template.replace('<!-- CREATE -->', control).replace('<!-- OVERLAY -->', overlay));
      } else if (request.method === 'GET' && url.pathname === '/app.js') {
        response.writeHead(200, { 'Content-Type': 'text/javascript' });
        response.end(script);
      } else if (request.method === 'GET' && url.pathname === '/style.css') {
        response.writeHead(200, { 'Content-Type': 'text/css' });
        response.end(style);
      } else if (request.method === 'GET' && url.pathname === '/favicon.ico') {
        response.writeHead(204).end();
      } else if (request.method === 'GET' && url.pathname === '/api/products') {
        send(200, products);
      } else if (request.method === 'POST' && url.pathname === '/api/products') {
        // Reject cross-origin submissions; fixture endpoints are ordinary app APIs,
        // not tools available to the task agent.
        if (request.headers.origin !== `http://${request.headers.host}`) {
          send(403, { error: 'Request origin is not allowed.' });
          return;
        }
        let body = '';
        for await (const chunk of request) {
          body += chunk;
          if (body.length > 8192) { send(413, { error: 'Request too large.' }); return; }
        }
        let data: unknown;
        try { data = JSON.parse(body); } catch { send(400, { error: 'Invalid JSON.' }); return; }
        const input = data as Record<string, unknown> | null;
        if (!input || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120
          || typeof input.price !== 'string' || !/^\d{1,6}(\.\d{1,2})?$/.test(input.price)) {
          send(422, { error: 'Enter a product name and a valid price.' });
          return;
        }
        if (options.scenario === 'save-error') {
          send(500, { error: 'The product could not be saved. Try again.' });
          return;
        }
        const product = { id: randomUUID(), name: input.name.trim(), price: Number(input.price).toFixed(2) };
        if (options.scenario !== 'false-success') products.push(product);
        send(201, product);
      } else {
        send(404, { error: 'Not found.' });
      }
    } catch {
      if (!response.headersSent) send(500, { error: 'Unexpected server error.' });
      else response.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No fixture port assigned.');
  return {
    url: `http://127.0.0.1:${address.port}`,
    // Private, in-process access for the verifier. There is no debug/state endpoint.
    inspectProducts: () => structuredClone(products),
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scenario = process.env.FIXTURE_SCENARIO ?? 'success';
  const port = Number(process.env.PORT ?? '4173');
  if (!isScenario(scenario) || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Use FIXTURE_SCENARIO=${scenarios.join('|')} and a valid PORT.`);
  }
  const fixture = await startFixture({ scenario, port });
  console.log(`Fixture: ${fixture.url} (${scenario})`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void fixture.close(); });
}
