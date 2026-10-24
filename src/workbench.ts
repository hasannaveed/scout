import { spawn } from 'node:child_process';
import { mkdir, open, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { loadProject } from './project.ts';
import { readJson } from './history.ts';
import { writeJsonAtomic } from './storage.ts';
import { startReview } from './review.ts';

export type Workbench = { url: string; projectPath: string; pid: number };
async function paths(projectPath: string) {
  const project = await loadProject(projectPath), meta = join(project.artifacts, '.review');
  await mkdir(meta, { recursive: true });
  return { meta, descriptor: join(meta, 'coordinator.json'), lock: join(meta, 'coordinator.lock') };
}
function alive(pid: number) {
  if (!Number.isInteger(pid) || pid < 1) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; }
}
function localURL(url: string) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('Invalid local coordinator URL.');
  return parsed.origin;
}
export async function requestWorkbench(workbench: Workbench, path: string, body?: unknown) {
  const url = localURL(workbench.url);
  const identityResponse = await fetch(url + '/api/identity', { signal: AbortSignal.timeout(5000) });
  const identity = await identityResponse.json();
  if (!identityResponse.ok || identity.projectPath !== workbench.projectPath || identity.pid !== workbench.pid) throw new Error('Workbench changed projects. Open the requested project in the workbench, or stop that coordinator before retrying.');
  const response = await fetch(url + '/api/' + path, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Review-Token': identity.token, 'X-Scout-Project': workbench.projectPath },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(120000) });
  const result = await response.json();
  if (!response.ok) { const error = new Error(result.error ?? `Scout returned HTTP ${response.status}.`); Object.assign(error, { status: response.status }); throw error; }
  return result;
}
async function claim(lock: string, projectPath: string) {
  try { await mkdir(lock); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const owner = await readJson<Workbench>(join(lock, 'owner.json'));
    if (!owner || alive(owner.pid)) throw new Error('Scout coordinator is already running or starting.');
    // Reclaim only a demonstrably dead owner. Rename to a unique tombstone before deletion.
    const abandoned = lock + '.dead-' + process.pid;
    await (await import('node:fs/promises')).rename(lock, abandoned);
    await mkdir(lock); await rm(abandoned, { recursive: true, force: true });
  }
  await writeJsonAtomic(join(lock, 'owner.json'), { pid: process.pid, projectPath });
}
export async function startWorkbench(options: Parameters<typeof startReview>[0]) {
  let projectPath = resolve(options.projectPath), p = await paths(projectPath);
  await claim(p.lock, projectPath);
  try {
    let close: () => Promise<void>, url = '';
    const server = await startReview({ ...options, projectPath, onShutdown: () => { void close(); },
      async onProjectChange(nextPath) {
        const next = await paths(nextPath);
        if (next.lock !== p.lock) await claim(next.lock, nextPath);
        await writeJsonAtomic(next.descriptor, { url, projectPath: nextPath, pid: process.pid });
        if (next.lock !== p.lock) { await rm(p.descriptor, { force: true }); await rm(p.lock, { recursive: true, force: true }); }
        p = next; projectPath = nextPath;
      },
    });
    url = server.url;
    await writeJsonAtomic(p.descriptor, { url, projectPath, pid: process.pid });
    let closing: Promise<void> | undefined;
    close = () => closing ??= (async () => { try { await server.close(); } finally { await rm(p.descriptor, { force: true }); await rm(p.lock, { recursive: true, force: true }); } })();
    return { ...server, close };
  } catch (e) { await rm(p.lock, { recursive: true, force: true }); throw e; }
}
export async function ensureWorkbench(input: string): Promise<Workbench> {
  const projectPath = resolve(input), p = await paths(projectPath);
  const current = await readJson<Workbench>(p.descriptor);
  if (current && alive(current.pid)) { await requestWorkbench({ ...current, projectPath }, 'identity'); return { ...current, projectPath }; }
  const owner = await readJson<Workbench>(join(p.lock, 'owner.json'));
  if (!owner || !alive(owner.pid)) {
    // The child owns the claim. Concurrent launches race at mkdir, not at project writes.
    const log = await open(join(p.meta, 'coordinator.log'), 'a', 0o600);
    try {
      const child = spawn(process.execPath, [fileURLToPath(new URL('./workbench-worker.ts', import.meta.url)), projectPath], { detached: true, stdio: ['ignore', log.fd, log.fd] });
      child.on('error', () => {}); child.unref();
    } finally { await log.close(); }
  }
  for (let attempt = 0; attempt < 150; attempt++) {
    await delay(100);
    const descriptor = await readJson<Workbench>(p.descriptor);
    if (descriptor && alive(descriptor.pid)) { await requestWorkbench({ ...descriptor, projectPath }, 'identity'); return { ...descriptor, projectPath }; }
  }
  const detail = (await readFile(join(p.meta, 'coordinator.log'), 'utf8').catch(() => '')).slice(-2000);
  const age = await stat(p.lock).then(s => Date.now() - s.mtimeMs).catch(() => 0);
  throw new Error(`Scout coordinator did not start. Inspect ${p.meta}/coordinator.log${age > 30000 ? ' and the stale coordinator.lock owner' : ''}. ${detail}`);
}
