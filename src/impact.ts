import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Catalog } from './catalog.ts';
import { containedFile } from './history.ts';

export async function sourceImpact(catalog: Catalog, root: string) {
  const cache = new Map<string, string | null>();
  const tasks: Record<string, { file: string; status: 'changed' | 'missing'; reviewedFingerprint: string; currentFingerprint: string | null }[]> = {};
  for (const task of catalog.tasks) {
    const changes = [];
    for (const source of task.sources ?? []) {
      if (!cache.has(source.file)) {
        try { const path = await containedFile(root, source.file); cache.set(source.file, createHash('sha256').update(await readFile(path)).digest('hex')); }
        catch { cache.set(source.file, null); }
      }
      const current = cache.get(source.file)!;
      if (current !== source.fingerprint) changes.push({ file: source.file, status: current === null ? 'missing' as const : 'changed' as const, reviewedFingerprint: source.fingerprint, currentFingerprint: current });
    }
    if (changes.length) tasks[task.id] = changes;
  }
  return tasks;
}
