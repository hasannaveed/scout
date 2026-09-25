import { createHash } from 'node:crypto';
import { appendFile, lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson } from './history.ts';

export type RetentionEntry = { id: string; kind: string; outcome: string; recordedAt: string; fingerprint: string };
export async function retentionPreview(root: string, olderThanDays: number, passingOnly: boolean): Promise<RetentionEntry[]> {
  if (!Number.isInteger(olderThanDays) || olderThanDays < 0 || olderThanDays > 36500) throw new Error('Choose a retention age from 0 to 36500 days.');
  const result: RetentionEntry[] = [], cutoff = Date.now() - olderThanDays * 86400000;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
    const folder = join(root, entry.name);
    const [run, exploration, attempt, lifecycle] = await Promise.all([readJson(join(folder, 'summary.json')), readJson(join(folder, 'exploration.json')), readJson(join(folder, 'result.json')), readJson(join(folder, 'attempt.json'))]);
    let unfinished = false;
    for (const child of await readdir(join(folder, 'attempts'), { withFileTypes: true }).catch(() => [])) {
      if (!child.isDirectory()) continue;
      const state = await readJson(join(folder, 'attempts', child.name, 'attempt.json'));
      if (!state || state.phase !== 'finalized') unfinished = true;
    }
    if (unfinished) continue;
    const record = run ?? exploration ?? attempt;
    if (!record || record.status === 'running' || lifecycle && lifecycle.phase !== 'finalized') continue;
    const modified = (await lstat(folder)).mtimeMs;
    if (modified > cutoff) continue;
    const passing = run?.allPassed === true || attempt?.verdict === 'pass' && !attempt.cleanupError;
    // Exploration has no blanket pass; remove it only when all-outcome retention is explicitly selected.
    if (passingOnly && !passing) continue;
    const fingerprint = createHash('sha256').update(JSON.stringify([run, exploration, attempt, lifecycle, modified])).digest('hex');
    result.push({ id: entry.name, kind: run ? 'suite' : exploration ? 'exploration' : 'attempt', outcome: passing ? 'passed' : record.status ?? record.verdict ?? record.lifecycle, recordedAt: new Date(modified).toISOString(), fingerprint });
  }
  return result;
}
export async function deleteReviewedEvidence(root: string, entries: RetentionEntry[]) {
  const current = await retentionPreview(root, 0, false);
  if (entries.some(e => !current.some(c => c.id === e.id && c.fingerprint === e.fingerprint))) throw new Error('Evidence changed after preview. Review a fresh preview before deletion.');
  const trash = join(root, '.trash'), meta = join(root, '.review'); await mkdir(trash, { recursive: true }); await mkdir(meta, { recursive: true });
  const deleted = [];
  for (const entry of entries) {
    // A rename removes the complete reviewed run atomically from the visible history.
    await appendFile(join(meta, 'deletions.jsonl'), JSON.stringify({ ...entry, action: 'delete-requested', at: new Date().toISOString() }) + '\n');
    const destination = join(trash, entry.id); await rename(join(root, entry.id), destination);
    await rm(destination, { recursive: true }); deleted.push(entry.id);
    await appendFile(join(meta, 'deletions.jsonl'), JSON.stringify({ id: entry.id, action: 'deleted', at: new Date().toISOString() }) + '\n');
  }
  return { deleted };
}
