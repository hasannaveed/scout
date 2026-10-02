import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AppAdapter } from './adapter.ts';
import type { Task } from './catalog.ts';
import { loadCatalog, record } from './catalog.ts';
import { loadProject } from './project.ts';
import { writeJsonAtomic } from './storage.ts';

export type RequestRecipe = { path: string; method: 'GET' | 'POST' | 'DELETE' | 'PUT'; body?: unknown; status?: number };
export type Outcome = { path: string; field: string; equals: unknown };
export type Connection = {
  version: 1; baseUrl: string; allowedOrigins: string[];
  roles: Record<string, { storageState?: string }>;
  isolation: 'read-only' | 'per-attempt';
  setup: RequestRecipe[]; cleanup: RequestRecipe[];
  checks: Record<string, Outcome>;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function httpUrl(value: string) { const u = new URL(value); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('Use an HTTP(S) URL without embedded credentials.'); return u; }
export function parseConnection(input: unknown): Connection {
  const v = record(input, 'Connection');
  if (v.version !== 1 || typeof v.baseUrl !== 'string') throw new Error('Connection requires version 1 and a test URL.');
  const base = httpUrl(v.baseUrl);
  if (!Array.isArray(v.allowedOrigins) || v.allowedOrigins.some(o => typeof o !== 'string' || httpUrl(o).origin !== o)) throw new Error('Allowed origins must be exact HTTP(S) origins.');
  const roles = record(v.roles, 'Roles');
  for (const [name, role] of Object.entries(roles)) { if (!name.trim()) throw new Error('Roles need names.'); const r = record(role, 'Role'); if (r.storageState !== undefined && (typeof r.storageState !== 'string' || !r.storageState.trim())) throw new Error('Authentication must reference a local storage-state file.'); }
  if (!['read-only', 'per-attempt'].includes(String(v.isolation))) throw new Error('Choose read-only or per-attempt isolation.');
  const checkPath = (path: unknown) => { if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error('Use a relative request path beginning with /.'); };
  for (const key of ['setup', 'cleanup']) {
    if (!Array.isArray(v[key]) || v[key].length > 20) throw new Error('Setup and cleanup must be lists of at most 20 requests.');
    for (const item of v[key]) { const r = record(item, 'Request'); checkPath(r.path); if (!['GET', 'POST', 'DELETE', 'PUT'].includes(String(r.method))) throw new Error('Invalid request method.'); if (r.status !== undefined && (!Number.isInteger(r.status) || Number(r.status) < 200 || Number(r.status) > 499)) throw new Error('Invalid expected request status.'); }
  }
  const checks = record(v.checks, 'Outcome checks');
  for (const c of Object.values(checks)) { const rule = record(c, 'Outcome'); checkPath(rule.path); if (typeof rule.field !== 'string' || !Object.hasOwn(rule, 'equals')) throw new Error('Outcome needs a JSON field and explicit expected value.'); }
  if (v.isolation === 'read-only' && ([...v.setup as RequestRecipe[], ...v.cleanup as RequestRecipe[]].some(r => r.method !== 'GET'))) throw new Error('Read-only connections cannot configure write requests.');
  if (v.isolation === 'per-attempt' && (!(v.setup as RequestRecipe[]).length || !(v.cleanup as RequestRecipe[]).length || !(v.setup as RequestRecipe[]).some(r => JSON.stringify(r).includes('{{attemptId}}')) || !(v.cleanup as RequestRecipe[]).some(r => JSON.stringify(r).includes('{{attemptId}}')))) throw new Error('Per-attempt isolation needs setup and cleanup requests using {{attemptId}}.');
  return { version: 1, baseUrl: base.href, allowedOrigins: [...new Set([base.origin, ...v.allowedOrigins as string[]])], roles: structuredClone(roles) as Connection['roles'], isolation: v.isolation as Connection['isolation'], setup: v.setup as RequestRecipe[], cleanup: v.cleanup as RequestRecipe[], checks: checks as Connection['checks'] };
}
export function interpolate(value: unknown, variables: Record<string, unknown>, url = false): any {
  if (typeof value === 'string') {
    const full = /^{{([\w.]+)}}$/.exec(value);
    const get = (key: string) => { if (!Object.hasOwn(variables, key)) throw new Error(`Missing template value: ${key}`); return variables[key]; };
    if (full && !url) return get(full[1]);
    return value.replace(/{{([\w.]+)}}/g, (_, key) => url ? encodeURIComponent(String(get(key))) : String(get(key)));
  }
  if (Array.isArray(value)) return value.map(v => interpolate(v, variables));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v, variables)]));
  return value;
}
export function connectionTaskDigest(c: Connection, t: Task) { return digest({ ...c, checks: Object.fromEntries(t.checks.map(check => [`${t.id}/${check.id}`, c.checks[`${t.id}/${check.id}`]])) }); }
export function connectionIssues(connection: Connection, tasks: Task[]) {
  const issues: string[] = [];
  for (const task of tasks.filter(t => !['archived', 'disabled'].includes(t.status))) {
    if (task.setup.connectionDigest && task.setup.connectionDigest !== connectionTaskDigest(connection, task)) issues.push(`${task.id}: connection changed; review the task contract again.`);
    const role = task.setup.role;
    if (typeof role !== 'string' || !Object.hasOwn(connection.roles, role)) issues.push(`${task.id}: select a configured setup.role.`);
    if (connection.isolation === 'read-only' && task.effects.length) issues.push(`${task.id}: writes require per-attempt isolation.`);
    for (const check of task.checks) if (!connection.checks[`${task.id}/${check.id}`]) issues.push(`${task.id}: map outcome ${check.id}.`);
    if (Array.isArray(task.setup.unresolvedAssumptions) && task.setup.unresolvedAssumptions.length) issues.push(`${task.id}: resolve assumptions before execution.`);
  }
  return issues;
}
export async function validateConnection(connection: Connection, tasks: Task[], directory: string) {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  try { const response = await fetch(connection.baseUrl, { redirect: 'error', signal: AbortSignal.timeout(5000) }); await response.body?.cancel(); checks.push({ name: 'Application URL', ok: response.ok, detail: `HTTP ${response.status}` }); }
  catch (e) { checks.push({ name: 'Application URL', ok: false, detail: String(e) }); }
  for (const [name, role] of Object.entries(connection.roles)) {
    try { if (role.storageState) { const state = JSON.parse(await readFile(resolve(directory, role.storageState), 'utf8')); if (!Array.isArray(state.cookies) || !Array.isArray(state.origins)) throw new Error('Invalid Playwright storage state.'); }
      checks.push({ name: `Role: ${name}`, ok: true, detail: role.storageState ? 'Storage-state file readable; session validity is checked during execution.' : 'Unauthenticated session.' });
    } catch (e) { checks.push({ name: `Role: ${name}`, ok: false, detail: String(e) }); }
  }
  const issues = connectionIssues(connection, tasks);
  checks.push({ name: 'Task contracts', ok: issues.length === 0, detail: issues.join('\n') || 'All task roles and outcome mappings are configured.' });
  return { checkedAt: new Date().toISOString(), ready: checks.every(c => c.ok), checks, note: 'Read-only preflight. Setup, cleanup and business outcomes have not been exercised.' };
}
export function createAdapter(options: { connection: Connection; directory: string }): AppAdapter {
  const connection = parseConnection(options.connection);
  return { id: 'scout-http-connection', async prepare({ task, attemptId, signal, deferCleanup }) {
    const issues = connectionIssues(connection, [task]); if (task.status === 'approved' && task.setup.connectionDigest !== connectionTaskDigest(connection, task)) issues.push('Review the connection contract before execution.'); if (issues.length) throw new Error(issues.join('\n'));
    const variables = { attemptId, ...Object.fromEntries(Object.entries(task.data).map(([k, v]) => [`data.${k}`, v])) };
    const request = async (recipe: RequestRecipe, requestSignal = signal) => {
      const url = new URL(interpolate(recipe.path, variables, true), connection.baseUrl);
      if (url.origin !== new URL(connection.baseUrl).origin) throw new Error('Request escaped application origin.');
      const response = await fetch(url, { method: recipe.method, redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: recipe.body === undefined ? undefined : JSON.stringify(interpolate(recipe.body, variables)), signal: AbortSignal.any([requestSignal, AbortSignal.timeout(10000)]) });
      if (response.status !== (recipe.status ?? 200)) { await response.body?.cancel(); throw new Error(`Connection request returned ${response.status}; expected ${recipe.status ?? 200}.`); }
      return response;
    };
    if (connection.cleanup.length) deferCleanup('connection namespace', async () => { for (const recipe of connection.cleanup) { const response = await request(recipe, AbortSignal.timeout(10000)); await response.body?.cancel(); } });
    for (const recipe of connection.setup) { const response = await request(recipe); await response.body?.cancel(); }
    const role = connection.roles[String(task.setup.role)];
    const start = new URL(typeof task.setup.startPath === 'string' ? interpolate(task.setup.startPath, variables, true) : connection.baseUrl, connection.baseUrl);
    if (!connection.allowedOrigins.includes(start.origin)) throw new Error('Start URL is outside allowed origins.');
    return { startUrl: start.href, allowedOrigins: connection.allowedOrigins,
      ...(role.storageState ? { storageState: JSON.parse(await readFile(resolve(options.directory, role.storageState), 'utf8')) } : {}),
      async verify() { return Promise.all(task.checks.map(async check => {
        try { const rule = connection.checks[`${task.id}/${check.id}`], response = await request({ path: rule.path, method: 'GET' });
          const body = await response.json(), value = rule.field ? rule.field.split('.').reduce((v, k) => v?.[k], body) : body;
          return { id: check.id, name: check.description, status: isDeepStrictEqual(value, interpolate(rule.equals, variables)) ? 'satisfied' as const : 'unsatisfied' as const, reason: 'Compared read-only application state with the reviewed expected value.' };
        } catch { return { id: check.id, name: check.description, status: 'unknown' as const, reason: 'Could not read the configured outcome. Check application availability and connection settings.' }; }
      })); }, classify() { return []; } };
  } };
}
export async function connectionState(projectPath: string) {
  const project = await loadProject(projectPath), raw = project.adapter.options.connection;
  return { config: raw ?? null, managed: project.adapter.module === join(dirname(resolve(projectPath)), 'scout-connection.ts'), digest: digest(JSON.parse(await readFile(projectPath, 'utf8'))) };
}
export async function saveConnection(projectPath: string, input: unknown, expectedDigest: string) {
  const state = await connectionState(projectPath); if (state.digest !== expectedDigest) throw new Error('Project changed. Reload the connection before saving.');
  const connection = parseConnection(input), directory = dirname(resolve(projectPath));
  const project = JSON.parse(await readFile(projectPath, 'utf8'));
  const modulePath = join(directory, 'scout-connection.ts');
  const source = `// Generated by Scout. Original adapter is preserved.\nexport { createAdapter } from ${JSON.stringify(pathToFileURL(fileURLToPath(import.meta.url)).href)};\n`;
  try { await writeFile(modulePath, source, { flag: 'wx' }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || await readFile(modulePath, 'utf8') !== source) throw e; }
  project.adapter = { module: './scout-connection.ts', options: { connection, directory }, parallelSafe: false };
  await writeJsonAtomic(projectPath, project);
  return validateConnection(connection, (await loadCatalog((await loadProject(projectPath)).catalog)).tasks, directory);
}
