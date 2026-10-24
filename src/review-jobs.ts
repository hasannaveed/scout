import { join } from 'node:path';
import { readJson } from './history.ts';
import { writeJsonAtomic } from './storage.ts';

export type ReviewJob = { id: string; selection: string; startedAt: string; status: 'running' | 'completed' | 'cancelled' | 'stopped' | 'interrupted'; finishedAt?: string; runId?: string; allPassed?: boolean; error?: string };
export async function createReviewJobs(meta: string) {
  const path = join(meta, 'jobs.json'), jobs: ReviewJob[] = await readJson(path) ?? [];
  const persist = () => writeJsonAtomic(path, jobs);
  for (const job of jobs.filter(j => j.status === 'running')) { job.status = 'interrupted'; job.finishedAt = new Date().toISOString(); job.error = 'Coordinator restarted. Inspect persisted evidence and run recover before reusing uncertain resources.'; }
  await persist();
  return {
    list() { return structuredClone(jobs); },
    async start(id: string, selection: string) { jobs.push({ id, selection, startedAt: new Date().toISOString(), status: 'running' }); await persist(); },
    async finish(id: string, result: Partial<ReviewJob>) { const job = jobs.find(j => j.id === id); if (!job) throw new Error('Job not found.'); Object.assign(job, result, { finishedAt: new Date().toISOString() }); await persist(); },
  };
}
