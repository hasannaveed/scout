import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, extname } from 'node:path';
import { readJson } from './history.ts';
import { assertApproved, loadCatalog, selectTasks, taskDigest } from './catalog.ts';
import type { Catalog } from './catalog.ts';
import { loadProject, workerAdapter } from './project.ts';
import { writeJsonAtomic } from './storage.ts';
import { runSuite } from './suite.ts';
import { acquireLease } from './leases.ts';

export type Schedule = { id: string; title: string; enabled: boolean; kind: 'interval' | 'repository'; intervalMs: number;
  selection: { task?: string; suite?: string }; approvedTasks: { id: string; digest: string }[]; executionKind: 'independent-agent' | 'scripted-harness';
  nextAt: string; fingerprint?: string; candidateFingerprint?: string; changedAt?: string; lastRunId?: string; lastAt?: string; lastStatus?: string; error?: string };
export async function repositoryFingerprint(root: string) {
  const files: string[] = []; let count = 0;
  async function scan(directory: string, depth: number) {
    if (depth > 8 || count >= 3000) return;
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || ['node_modules', 'artifacts', 'graphify-out', 'dist', 'build', 'coverage'].includes(entry.name) || entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await scan(path, depth + 1);
      else if (/^\.(?:[cm]?[jt]sx?|html|css|vue|svelte|sql)$/.test(extname(path)) && count++ < 3000 && (await stat(path)).size <= 5000000) {
        files.push(path.slice(root.length) + ':' + createHash('sha256').update(await readFile(path)).digest('hex'));
      }
    }
  }
  await scan(root, 0);
  return createHash('sha256').update(files.join('\n')).digest('hex');
}
export function scheduleTasks(schedule: Schedule, catalog: Catalog) {
  const tasks = selectTasks(catalog, schedule.selection); tasks.forEach(assertApproved);
  if (tasks.length !== schedule.approvedTasks.length || tasks.some(t => !schedule.approvedTasks.some(a => a.id === t.id && a.digest === taskDigest(t)))) throw new Error('Scheduled task contracts changed. Recreate the trigger after reviewing them.');
  return tasks;
}
export async function createSchedule(input: any, catalog: Catalog, root: string, harnessAvailable: boolean): Promise<Schedule> {
  if (typeof input.title !== 'string' || !input.title.trim() || !['interval', 'repository'].includes(input.kind) || !['independent-agent', 'scripted-harness'].includes(input.executionKind)) throw new Error('Choose a title, trigger type, and execution kind.');
  if (input.executionKind === 'scripted-harness' && !harnessAvailable) throw new Error('Harness is only available for the fixture.');
  if (!Number.isInteger(input.intervalMs) || input.intervalMs < 60000 || input.intervalMs > 604800000) throw new Error('Use an interval from 1 minute to 7 days.');
  const tasks = selectTasks(catalog, input.selection); tasks.forEach(assertApproved);
  return { id: randomUUID(), title: input.title.trim().slice(0, 200), enabled: true, kind: input.kind, intervalMs: input.intervalMs,
    selection: { ...(input.selection.task ? { task: input.selection.task } : { suite: input.selection.suite }) },
    approvedTasks: tasks.map(t => ({ id: t.id, digest: taskDigest(t) })), executionKind: input.executionKind,
    nextAt: new Date(Date.now() + input.intervalMs).toISOString(), ...(input.kind === 'repository' ? { fingerprint: await repositoryFingerprint(root) } : {}) };
}
// Persists the claim before execution: restarts do not replay a missed run.
export async function dueSchedule(schedule: Schedule, fingerprint: string | undefined, now = Date.now()): Promise<boolean> {
  if (!schedule.enabled) return false;
  if (schedule.kind === 'interval') return now >= Date.parse(schedule.nextAt);
  if (fingerprint === schedule.fingerprint) { delete schedule.candidateFingerprint; delete schedule.changedAt; return false; }
  if (fingerprint !== schedule.candidateFingerprint) { schedule.candidateFingerprint = fingerprint; schedule.changedAt = new Date(now).toISOString(); return false; }
  return now >= Date.parse(schedule.nextAt) && now - Date.parse(schedule.changedAt!) >= 5000;
}
export async function readSchedules(path: string): Promise<Schedule[]> { return (await readJson(path))?.schedules ?? []; }
export async function tickSchedules(options: { projectPath: string; harnessAvailable: boolean; signal?: AbortSignal; onStart?: (schedule: Schedule) => void }, path?: string) {
  const project = await loadProject(options.projectPath), root = dirname(options.projectPath);
  path ??= join(project.artifacts, '.review', 'schedules.json');
  const lease = await acquireLease(join(project.artifacts, '.leases'), 'scheduler', 'local-scheduler');
  if (!lease) return;
  try {
    const schedules = await readSchedules(path);
    const fingerprint = schedules.some(s => s.enabled && s.kind === 'repository') ? await repositoryFingerprint(root) : undefined;
    for (const schedule of schedules) {
      if (options.signal?.aborted) break;
      if (!await dueSchedule(schedule, fingerprint)) continue;
      try {
        const tasks = scheduleTasks(schedule, await loadCatalog(project.catalog));
        if (schedule.executionKind === 'scripted-harness' && !options.harnessAvailable) throw new Error('Fixture harness unavailable.');
        schedule.lastAt = new Date().toISOString(); schedule.nextAt = new Date(Date.now() + schedule.intervalMs).toISOString();
        schedule.lastStatus = 'running'; delete schedule.error;
        if (schedule.kind === 'repository') { schedule.fingerprint = fingerprint; delete schedule.candidateFingerprint; delete schedule.changedAt; }
        await writeJsonAtomic(path, { version: 1, schedules }); options.onStart?.(schedule);
        const run = await runSuite({ project: project.name, selection: `Trigger: ${schedule.title}`, tasks, adapter: workerAdapter(project),
          ...(schedule.executionKind === 'scripted-harness' ? { driverFactory: (await import('../fixture/harness.ts')).scriptedProductDriver } : { agent: project.agent }),
          workerProject: project, execution: project.execution, artifacts: project.artifacts, maxActions: project.maxActions, timeoutMs: project.timeoutMs, retainVideo: project.retainVideo, signal: options.signal });
        schedule.lastRunId = run.summary.runId; schedule.lastStatus = run.summary.status;
        if (run.summary.status === 'stopped') { schedule.enabled = false; schedule.error = run.summary.stopReason; }
      } catch (error) { schedule.enabled = false; schedule.lastStatus = 'blocked'; schedule.error = error instanceof Error ? error.message : 'Trigger failed.'; }
      await writeJsonAtomic(path, { version: 1, schedules });
      break; // At most one due run per tick; never overlap local scheduler jobs.
    }
    await writeJsonAtomic(path, { version: 1, schedules });
  } finally { await lease.release(true); }
}
