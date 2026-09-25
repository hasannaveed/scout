import { basename, join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { readJson } from './history.ts';
import { writeJsonAtomic } from './storage.ts';
import { readExcerpt, scanRepository } from './repository.ts';
import type { RepositorySnapshot } from './repository.ts';
import { analyzeRepository } from './repository-analysis.ts';
import type { AnalysisPlan, AnalysisProgress } from './repository-analysis.ts';
import { createRepositoryWorkspace } from './repository-workspace.ts';
import type { CodexConfig } from './agent.ts';

type Job = { id: string; status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'; startedAt: string; finishedAt?: string; error?: string; progress: AnalysisProgress };
type Saved = { snapshot?: RepositorySnapshot; plan?: AnalysisPlan; job?: Job; workspace?: { projectPath: string; directory: string; browserTasks: number; recommendations: number }; focus?: string; answers?: string; maxFiles?: number };
export async function createRepositoryReview(meta: string, defaultRoot: string, analyze = analyzeRepository) {
  const path = join(meta, 'repository.json');
  let saved: Saved = await readJson(path) ?? {};
  let active: { controller: AbortController; done: Promise<void> } | undefined;
  if (saved.job?.status === 'running') { saved.job.status = 'interrupted'; saved.job.error = 'Scout restarted before analysis finished. The previous completed plan is preserved; start a new analysis to continue.'; await writeJsonAtomic(path, saved); }
  const persist = () => writeJsonAtomic(path, saved);
  const idle = () => { if (active) throw new Error('Cancel or finish the current repository analysis first.'); };
  return {
    state() { return { ...saved, defaultRoot, snapshot: saved.snapshot ? { ...saved.snapshot, files: saved.snapshot.files.map(({ signals: _, ...file }) => file) } : undefined,
      plan: saved.plan ? { ...saved.plan, excerpts: saved.plan.excerpts.map(({ text: _, ...excerpt }) => excerpt) } : undefined }; },
    async source(id: string, line: number) {
      if (!saved.snapshot) throw new Error('Scan a repository first.');
      const captured = saved.plan?.excerpts.find(e => e.sourceId === id && line >= e.startLine && line <= e.endLine);
      return captured ? { ...captured, captured: true } : { ...await readExcerpt(saved.snapshot, id, line, 100), captured: false };
    },
    async scan(directory: string) {
      idle(); const snapshot = await scanRepository(directory, AbortSignal.timeout(60000));
      if (!saved.snapshot || saved.snapshot.root !== snapshot.root || saved.snapshot.fingerprint !== snapshot.fingerprint) saved = { snapshot, focus: saved.focus, maxFiles: saved.maxFiles };
      else saved.snapshot = snapshot;
      await persist(); return this.state();
    },
    async start(value: { focus?: string; answers?: string; maxFiles?: number }, agent: CodexConfig) {
      idle(); if (!saved.snapshot) throw new Error('Scan a repository first.');
      if ((value.focus !== undefined && (typeof value.focus !== 'string' || value.focus.length > 4000)) || (value.answers !== undefined && (typeof value.answers !== 'string' || value.answers.length > 12000))) throw new Error('Use at most 4,000 characters for focus and 12,000 for answers.');
      const maxFiles = value.maxFiles ?? 80;
      if (!Number.isInteger(maxFiles) || maxFiles < 8 || maxFiles > 160) throw new Error('Choose an analysis budget between 8 and 160 files.');
      if (!saved.snapshot.files.length) throw new Error('No source files found. Choose another folder.');
      saved.focus = value.focus ?? ''; saved.answers = value.answers ?? ''; saved.maxFiles = maxFiles;
      const job: Job = { id: randomUUID(), status: 'running', startedAt: new Date().toISOString(), progress: { phase: 'starting', completed: 0, total: 1, detail: 'Preparing source analysis' } };
      saved.job = job; await persist();
      const controller = new AbortController(), signal = AbortSignal.any([controller.signal, AbortSignal.timeout(900000)]);
      const snapshot = saved.snapshot;
      const done = (async () => {
        try {
          const plan = await analyze(snapshot, agent, { focus: saved.focus, answers: saved.answers, maxFiles, signal, onProgress: progress => { job.progress = progress; } });
          signal.throwIfAborted(); saved.plan = plan; delete saved.workspace; job.status = 'completed';
        } catch (error) { job.status = controller.signal.aborted ? 'cancelled' : 'failed'; job.error = error instanceof Error ? error.message : 'Repository analysis failed.'; }
        finally { job.finishedAt = new Date().toISOString(); try { await persist(); } finally { active = undefined; } }
      })();
      active = { controller, done }; void done.catch(error => { job.status = 'failed'; job.error = `Could not save analysis: ${String(error)}`; });
      return { job };
    },
    cancel() { if (!active) throw new Error('No repository analysis is running.'); active.controller.abort(new Error('Cancelled by the reviewer.')); return { ok: true }; },
    async review(value: { planId: string; id: string; disposition: string }) {
      idle(); const plan = saved.plan;
      if (!plan || plan.id !== value.planId) throw new Error('Coverage plan changed. Refresh before reviewing.');
      const recommendation = plan.recommendations.find(r => r.id === value.id);
      if (!recommendation || !['accepted', 'deferred', 'rejected', 'pending'].includes(value.disposition)) throw new Error('Choose a recommendation and review disposition.');
      recommendation.disposition = value.disposition as typeof recommendation.disposition; await persist(); return { ok: true };
    },
    async workspace(value: { planId: string; name: string; baseUrl: string; recommendationIds: string[] }, agent: CodexConfig) {
      idle(); if (!saved.snapshot || !saved.plan || saved.plan.id !== value.planId) throw new Error('Analyze and review the current repository first.');
      const parent = join(meta, 'workspaces'); await mkdir(parent, { recursive: true });
      const result = await createRepositoryWorkspace(join(parent, randomUUID()), saved.snapshot, saved.plan, { ...value, agent });
      saved.workspace = result; await persist(); return result;
    },
    export() { if (!saved.plan) throw new Error('Generate a coverage plan first.'); return { ...saved.plan, projectName: basename(saved.plan.root), sources: saved.snapshot?.files }; },
    async close() { active?.controller.abort(new Error('Scout is shutting down.')); await active?.done; },
  };
}
