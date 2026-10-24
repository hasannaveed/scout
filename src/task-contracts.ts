import { readFile, appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadCatalog, parseTask, saveCatalog, taskDigest } from './catalog.ts';
import type { Task } from './catalog.ts';
import { loadProject } from './project.ts';
import { connectionState, connectionIssues, connectionTaskDigest, createAdapter, parseConnection } from './connection.ts';
import { writeJsonAtomic } from './storage.ts';
import type { Connection } from './connection.ts';

export function assertConnectionContract(task: Task, raw: unknown) {
  if (!raw) return;
  const config = parseConnection(raw), issues = connectionIssues(config, [task]);
  if (task.setup.connectionDigest !== connectionTaskDigest(config, task)) issues.push('Complete and review the task connection at its current revision.');
  if (issues.length) throw new Error(issues.join('\n'));
}
export async function completeTaskContract(projectPath: string, value: { id: string; digest: string; data: unknown; role: string; startPath: string; outcomes: Connection['checks']; resolution: string; projectDigest?: string }) {
  const project = await loadProject(projectPath), catalog = await loadCatalog(project.catalog), previous = catalog.tasks.find(t => t.id === value.id);
  if (!previous || taskDigest(previous) !== value.digest) throw new Error('Task changed. Reload its current contract.');
  if (typeof value.resolution !== 'string' || !value.resolution.trim()) throw new Error('Describe how prerequisites and assumptions are satisfied.');
  if (typeof value.startPath !== 'string' || !value.startPath.startsWith('/') || value.startPath.startsWith('//') || value.startPath.includes('\\')) throw new Error('Provide the application start path.');
  if (value.projectDigest !== undefined && value.projectDigest !== (await connectionState(projectPath)).digest) throw new Error('Project changed. Reload the connection before completing the task.');
  const raw = JSON.parse(await readFile(projectPath, 'utf8'));
  const config = parseConnection(raw.adapter.options.connection);
  for (const check of previous.checks) { const rule = value.outcomes[check.id]; if (!rule) throw new Error(`Configure outcome ${check.id}.`); config.checks[`${previous.id}/${check.id}`] = rule; }
  const validated = parseConnection(config);
  const task = parseTask({ ...previous, approval: undefined, status: 'needs_review', data: value.data, setup: { ...previous.setup, role: value.role, startPath: value.startPath, unresolvedAssumptions: [], prerequisiteResolution: value.resolution.trim() } });
  task.setup.connectionDigest = connectionTaskDigest(validated, task);
  assertConnectionContract(task, validated);
  // All validation precedes writes. A config change invalidates older connection digests.
  raw.adapter.options.connection = validated; await writeJsonAtomic(projectPath, raw);
  catalog.tasks[catalog.tasks.indexOf(previous)] = task; await saveCatalog(project.catalog, catalog);
  await appendFile(join(project.artifacts, '.review', 'revisions.jsonl'), JSON.stringify({ at: new Date().toISOString(), action: 'complete-connection', task, previous }) + '\n');
  return { task };
}
export async function exerciseTaskConnection(projectPath: string, id: string) {
  const project = await loadProject(projectPath), task = (await loadCatalog(project.catalog)).tasks.find(t => t.id === id);
  if (!task) throw new Error('Task not found.');
  assertConnectionContract(task, project.adapter.options.connection);
  const cleanups: (() => Promise<void>)[] = [];
  const adapter = createAdapter({ connection: parseConnection(project.adapter.options.connection), directory: dirname(projectPath) });
  let report: Record<string, unknown> = {};
  try {
    const prepared = await adapter.prepare({ task, attemptId: `preflight-${randomUUID()}`, signal: AbortSignal.timeout(30000), deferCleanup(_name, cleanup) { cleanups.push(cleanup); } });
    const checks = await prepared.verify({} as any);
    report = { ready: checks.every(c => c.status !== 'unknown'), checks, note: 'Setup and baseline reads exercised. No browser task ran; a satisfied baseline is not a task pass.' };
  } catch (e) { report = { ready: false, error: String(e) }; }
  finally { const errors: string[] = []; for (const cleanup of cleanups.reverse()) try { await cleanup(); } catch (e) { errors.push(String(e)); } report.cleanup = errors.length ? errors : 'completed'; if (errors.length) report.ready = false; }
  return report;
}
