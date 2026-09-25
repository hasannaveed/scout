import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Task = {
  id: string;
  title: string;
  status: 'draft' | 'approved' | 'needs_review' | 'disabled' | 'archived';
  goal: string;
  data: Record<string, Json>;
  checks: { id: string; description: string }[];
  setup: Record<string, Json>;
  effects: string[];
  sources?: { file: string; line: number; fingerprint: string }[];
  origin?: { attemptId: string; eventId?: number };
  approval?: { digest: string; reviewedAt: string };
};
export type Catalog = { version: 1; tasks: Task[]; suites: { id: string; title: string; taskIds: string[] }[] };

export function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`);
  return value as Record<string, unknown>;
}
export function onlyKeys(value: Record<string, unknown>, allowed: string[], name: string) {
  const unknown = Object.keys(value).filter(key => !allowed.includes(key));
  if (unknown.length) throw new Error(`${name} has unknown fields: ${unknown.join(', ')}.`);
}
export function nonempty(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be a nonempty string.`);
  return value;
}
function id(value: unknown, name: string): string {
  const result = nonempty(value, name);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(result)) throw new Error(`${name} must contain only letters, digits, dots, underscores, and hyphens.`);
  return result;
}
function unique(values: string[], name: string) {
  if (new Set(values).size !== values.length) throw new Error(`${name} contains duplicate IDs.`);
}
function json(value: unknown, name: string): Json {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((entry, index) => json(entry, `${name}[${index}]`));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, json(entry, `${name}.${key}`)]));
  throw new Error(`${name} must contain JSON values.`);
}

export function parseTask(value: unknown): Task {
  const task = record(value, 'Task');
  onlyKeys(task, ['id', 'title', 'status', 'goal', 'data', 'checks', 'setup', 'effects', 'approval', 'sources', 'origin'], 'Task');
  id(task.id, 'Task ID'); nonempty(task.title, 'Task title'); nonempty(task.goal, 'Task goal');
  if (!['draft', 'approved', 'needs_review', 'disabled', 'archived'].includes(String(task.status))) throw new Error('Invalid task status.');
  record(task.data, 'Task data'); json(task.data, 'Task data');
  resolveTaskData(task.data as Record<string, Json>, 'validation');
  record(task.setup, 'Task setup'); json(task.setup, 'Task setup');
  if (!Array.isArray(task.effects) || task.effects.some(effect => typeof effect !== 'string' || !effect.trim())) throw new Error('Task effects must be a list of nonempty strings.');
  if (!Array.isArray(task.checks) || !task.checks.length) throw new Error('Every task needs at least one independent completion check.');
  const checks = task.checks.map(value => {
    const check = record(value, 'Check'); onlyKeys(check, ['id', 'description'], 'Check');
    return { id: id(check.id, 'Check ID'), description: nonempty(check.description, 'Check description') };
  });
  unique(checks.map(check => check.id), 'Task checks');
  if (task.sources !== undefined) {
    if (!Array.isArray(task.sources)) throw new Error('Task sources must be a list.');
    for (const item of task.sources) {
      const source = record(item, 'Source'); onlyKeys(source, ['file', 'line', 'fingerprint'], 'Source');
      nonempty(source.file, 'Source file');
      if (!Number.isInteger(source.line) || Number(source.line) < 1 || typeof source.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(source.fingerprint)) throw new Error('Source needs a line number and SHA-256 fingerprint.');
    }
  }
  if (task.origin !== undefined) {
    const origin = record(task.origin, 'Task origin'); onlyKeys(origin, ['attemptId', 'eventId'], 'Task origin');
    nonempty(origin.attemptId, 'Origin attempt ID');
    if (origin.eventId !== undefined && (!Number.isInteger(origin.eventId) || Number(origin.eventId) < 1)) throw new Error('Origin event ID must be a positive integer.');
  }
  if (task.approval !== undefined) {
    const approval = record(task.approval, 'Approval'); onlyKeys(approval, ['digest', 'reviewedAt'], 'Approval');
    if (typeof approval.digest !== 'string' || !/^[a-f0-9]{64}$/.test(approval.digest)) throw new Error('Approval digest must be a SHA-256 hash.');
    if (typeof approval.reviewedAt !== 'string' || !Number.isFinite(Date.parse(approval.reviewedAt))) throw new Error('Approval needs a valid review timestamp.');
  }
  return structuredClone({ ...task, checks }) as Task;
}

export function parseCatalog(value: unknown): Catalog {
  const catalog = record(value, 'Catalog'); onlyKeys(catalog, ['version', 'tasks', 'suites'], 'Catalog');
  if (catalog.version !== 1 || !Array.isArray(catalog.tasks) || !Array.isArray(catalog.suites)) throw new Error('Catalog requires version: 1, tasks, and suites.');
  const tasks = catalog.tasks.map(parseTask); unique(tasks.map(task => task.id), 'Catalog tasks');
  const suites = catalog.suites.map(value => {
    const suite = record(value, 'Suite'); onlyKeys(suite, ['id', 'title', 'taskIds'], 'Suite');
    if (!Array.isArray(suite.taskIds) || !suite.taskIds.length) throw new Error('Suite taskIds must be a nonempty list.');
    const taskIds = suite.taskIds.map(value => id(value, 'Suite task ID')); unique(taskIds, 'Suite');
    for (const taskId of taskIds) if (!tasks.some(task => task.id === taskId)) throw new Error(`Suite references missing task: ${taskId}.`);
    return { id: id(suite.id, 'Suite ID'), title: nonempty(suite.title, 'Suite title'), taskIds };
  });
  unique(suites.map(suite => suite.id), 'Catalog suites');
  return { version: 1, tasks, suites };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => `${JSON.stringify(key)}:${canonical(value)}`).join(',')}}`;
  return JSON.stringify(value);
}
export function taskDigest(task: Task): string {
  const { status: _status, approval: _approval, ...content } = task;
  return createHash('sha256').update(canonical(content)).digest('hex');
}
export function approveTask(task: Task): Task {
  return { ...parseTask(task), status: 'approved', approval: { digest: taskDigest(task), reviewedAt: new Date().toISOString() } };
}
export function assertApproved(task: Task) {
  if (task.status !== 'approved') throw new Error(`Task ${task.id} is ${task.status}; review and approve it before execution.`);
  if (task.approval?.digest !== taskDigest(task)) throw new Error(`Task ${task.id} changed since approval; review and approve its current content.`);
}
export async function loadCatalog(path: string): Promise<Catalog> { return parseCatalog(JSON.parse(await readFile(path, 'utf8'))); }
export async function saveCatalog(path: string, catalog: Catalog) {
  parseCatalog(catalog);
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`, { flag: 'wx' });
  await rename(temporary, path);
}
export function selectTasks(catalog: Catalog, selection: { task?: string; suite?: string }): Task[] {
  if (Boolean(selection.task) === Boolean(selection.suite)) throw new Error('Select exactly one --task or --suite.');
  const suite = selection.suite ? catalog.suites.find(suite => suite.id === selection.suite) : undefined;
  if (selection.suite && !suite) throw new Error(`Unknown suite: ${selection.suite}.`);
  const ids = selection.task ? [selection.task] : suite!.taskIds;
  return ids.map(id => {
    const task = catalog.tasks.find(task => task.id === id);
    if (!task) throw new Error(`Unknown task: ${id}.`);
    assertApproved(task); return structuredClone(task);
  });
}
export function resolveTaskData(data: Record<string, Json>, attemptId: string): Record<string, Json> {
  const resolve = (value: Json): Json => {
    if (typeof value === 'string') {
      const result = value.replaceAll('{{attempt_id}}', attemptId);
      if (/\{\{[^}]*\}\}/.test(result)) throw new Error('Only {{attempt_id}} templates are supported in task data.');
      return result;
    }
    if (Array.isArray(value)) return value.map(resolve);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, value]) => [key, resolve(value)]));
    return value;
  };
  return resolve(data) as Record<string, Json>;
}
