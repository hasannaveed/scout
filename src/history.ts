import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import type { RunResult } from './report.ts';
import type { ExplorationSummary } from './exploration.ts';
import type { SuiteSummary } from './suite.ts';

export async function readJson<T = any>(path: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(path, 'utf8')) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}
export async function containedFile(root: string, name: string) {
  const base = await realpath(root);
  const path = await realpath(resolve(base, name));
  if (!path.startsWith(base + sep) || !(await stat(path)).isFile()) throw new Error('Artifact not found.');
  return path;
}
export type AttemptEntry = { key: string; result: RunResult; updatedAt: string };
export async function history(root: string) {
  const explorations: ExplorationSummary[] = [];
  const runs: SuiteSummary[] = [], attempts: AttemptEntry[] = [], warnings: string[] = [];
  async function scan(directory: string, depth: number) {
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const path = join(directory, entry.name);
      try {
        const summary = await readJson<SuiteSummary>(join(path, 'summary.json'));
        if (summary) runs.push(summary);
        const exploration = await readJson<ExplorationSummary>(join(path, 'exploration.json'));
        if (exploration) explorations.push(exploration);
        const result = await readJson<RunResult>(join(path, 'result.json'));
        if (result) attempts.push({ key: relative(root, path), result, updatedAt: (await stat(join(path, 'result.json'))).mtime.toISOString() });
      } catch { warnings.push(`Could not read ${relative(root, path)}. Its evidence has been preserved.`); }
      if (depth < 2) await scan(path, depth + 1);
    }
  }
  await scan(root, 0);
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  attempts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  explorations.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { runs, attempts, explorations, warnings };
}
