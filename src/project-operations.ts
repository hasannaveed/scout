import { createHash } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { approveTask, loadCatalog, parseTask, saveCatalog, taskDigest } from './catalog.ts';
import { loadProject } from './project.ts';
import { assertConnectionContract } from './task-contracts.ts';

export const revisionDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export class RevisionConflict extends Error { status = 409; }

// Both interactive review and agent operations use this inside the coordinator's mutation queue.
export async function saveTaskRevision(projectPath: string, value: { task?: unknown; id?: string; digest?: string }, approve = false) {
  const project = await loadProject(projectPath), catalog = await loadCatalog(project.catalog);
  const proposed = approve ? undefined : parseTask(value.task);
  const previous = catalog.tasks.find(task => task.id === (approve ? value.id : proposed!.id));
  if (previous && value.digest !== taskDigest(previous)) throw new RevisionConflict('This task changed. Reload and review its latest version.');
  if (!previous && value.digest) throw new RevisionConflict('This task no longer exists.');
  if (approve && !previous) throw new Error('Task not found.');
  if (approve) assertConnectionContract(previous!, project.adapter.options.connection);
  const task = approve ? approveTask(previous!) : proposed!;
  if (!approve) { if (task.status === 'approved') task.status = 'needs_review'; delete task.approval; }
  if (previous) catalog.tasks[catalog.tasks.indexOf(previous)] = task; else catalog.tasks.push(task);
  const meta = join(project.artifacts, '.review'); await mkdir(meta, { recursive: true });
  await appendFile(join(meta, 'revisions.jsonl'), JSON.stringify({ at: new Date().toISOString(), action: approve ? 'approved' : 'saved', task, previous }) + '\n');
  await saveCatalog(project.catalog, catalog);
  return { task };
}
