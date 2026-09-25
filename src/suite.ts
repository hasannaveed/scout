import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import type { AppAdapter } from './adapter.ts';
import { assertApproved, parseTask } from './catalog.ts';
import type { Task } from './catalog.ts';
import type { CodexConfig } from './agent.ts';
import type { RunResult } from './report.ts';
import { runTask } from './runner.ts';
import type { ScriptedDriver } from './runner.ts';
import { writeJsonAtomic } from './storage.ts';
import { reportStyle } from './report-style.ts';
import { parseExecution } from './execution.ts';
import type { ExecutionSettings } from './execution.ts';
import type { Project } from './project.ts';
import { runWorker } from './worker.ts';
import { acquireLease } from './leases.ts';

type AttemptSummary = Pick<RunResult, 'attemptId' | 'taskId' | 'taskDigest' | 'verdict' | 'category' | 'reason' | 'lifecycle' | 'cleanupError'> & { report: string; retryOf?: string };
export type SuiteSummary = {
  runId: string; project: string; selection: string;
  executionKind: 'scripted-harness' | 'independent-agent';
  status: 'running' | 'completed' | 'cancelled' | 'stopped';
  startedAt: string; finishedAt?: string; allPassed: boolean;
  pid?: number; concurrency?: number;
  plannedTaskIds: string[]; remainingTaskIds: string[]; attempts: AttemptSummary[]; stopReason?: string;
};
const escape = (value: unknown) => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
export async function writeSuiteReport(directory: string, summary: SuiteSummary) {
  await writeJsonAtomic(join(directory, 'summary.json'), summary);
  await writeFile(join(directory, 'report.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(summary.project)} — Task results</title><style>${reportStyle}</style></head><body><header><a href="report.html">interface</a><span>SUITE REPORT</span></header><main><p class="eyebrow">${escape(summary.project)} · ${escape(summary.executionKind)}</p><h1>${summary.allPassed ? 'All tasks passed' : summary.status === 'running' ? 'Run in progress' : 'Run did not fully pass'}</h1><p>${escape(summary.selection)} · ${escape(summary.status)} · ${escape(summary.startedAt)}</p>${summary.stopReason ? `<p class="warning">${escape(summary.stopReason)}</p>` : ''}<section class="panel"><div class="table-wrap"><table><thead><tr><th>Task</th><th>Result</th><th>Reason</th></tr></thead><tbody>${summary.attempts.map(attempt => `<tr><td><a href="${escape(attempt.report)}">${escape(attempt.taskId)}</a></td><td>${escape(attempt.verdict ?? attempt.lifecycle)}${attempt.category ? ` / ${escape(attempt.category)}` : ''}</td><td>${escape(attempt.reason)}${attempt.cleanupError ? `<p class="warning">${escape(attempt.cleanupError)}</p>` : ''}</td></tr>`).join('')}</tbody></table></div></section><p>Tasks without a finalized attempt: ${summary.remainingTaskIds.map(escape).join(', ') || 'none'}.</p><p>Every attempt keeps its own evidence. Interrupted, cancelled, and unattempted tasks never count as passes. A stuck agent does not by itself establish an application defect.</p><p><a href="summary.json">Structured summary</a></p></main><footer>Interface · Every attempt preserves its own evidence.</footer></body></html>`);
}

export async function runSuite(options: {
  project: string; selection: string; tasks: Task[]; adapter: AppAdapter; agent?: CodexConfig;
  driverFactory?: () => ScriptedDriver; artifacts: string; maxActions: number; timeoutMs: number;
  retainVideo: 'all' | 'failures'; signal?: AbortSignal; execution?: ExecutionSettings; workerProject?: Project;
}) {
  if (!options.tasks.length) throw new Error('A run must select at least one task.');
  const tasks = options.tasks.map(parseTask); tasks.forEach(assertApproved);
  if (Boolean(options.agent) === Boolean(options.driverFactory)) throw new Error('Select one agent or scripted driver factory.');
  const settings = parseExecution(options.execution);
  if (settings.concurrency > 1 && !options.workerProject?.adapter.parallelSafe) throw new Error('Parallel execution requires an explicitly parallel-safe adapter.');
  const concurrency = Math.min(settings.concurrency, settings.accounts.length || settings.concurrency, tasks.length);
  const runId = randomUUID();
  const directory = resolve(options.artifacts, runId);
  await mkdir(directory, { recursive: true });
  const summary: SuiteSummary = { runId, project: options.project, selection: options.selection,
    executionKind: options.agent ? 'independent-agent' : 'scripted-harness', status: 'running', allPassed: false,
    startedAt: new Date().toISOString(), pid: process.pid, plannedTaskIds: tasks.map(task => task.id), remainingTaskIds: tasks.map(task => task.id), attempts: [],
  };
  await writeFile(join(directory, 'catalog-snapshot.json'), JSON.stringify(tasks, null, 2));
  await writeSuiteReport(directory, summary);
  summary.concurrency = concurrency;
  let next = 0, halted = false, writes: Promise<unknown> = Promise.resolve();
  const persist = () => { const snapshot = structuredClone(summary); writes = writes.then(() => writeSuiteReport(directory, snapshot)); return writes; };
  const leaseRoot = join(resolve(options.artifacts), '.leases');
  async function worker(index: number) {
    const accountRef = settings.accounts[index];
    const resource = accountRef ? `account:${accountRef}` : options.workerProject?.adapter.parallelSafe ? `isolated:${runId}:${index}` : 'serial-project';
    const lease = await acquireLease(leaseRoot, resource, runId);
    if (!lease) { halted = true; summary.status = 'stopped'; summary.stopReason = `Resource ${resource} is leased or quarantined. Inspect its lease before reuse.`; return; }
    let clean = true;
    try {
      while (!halted && !options.signal?.aborted && next < tasks.length) {
        const task = tasks[next++]; let retryOf: string | undefined;
        for (let retry = 0; retry <= settings.retries; retry++) {
          if (halted || options.signal?.aborted) break;
          const input = { task, agent: options.agent, artifacts: join(directory, 'attempts'), maxActions: options.maxActions,
            timeoutMs: options.timeoutMs, retainVideo: options.retainVideo, signal: options.signal, execution: settings, accountRef, retryOf };
          const { result, directory: attemptDirectory } = options.workerProject
            ? await runWorker({ ...options.workerProject, execution: settings }, input, Boolean(options.driverFactory))
            : await runTask({ ...input, adapter: options.adapter, driver: options.driverFactory?.() });
          summary.attempts.push({ attemptId: result.attemptId, taskId: result.taskId, taskDigest: result.taskDigest,
            verdict: result.verdict, category: result.category, reason: result.reason, lifecycle: result.lifecycle,
            cleanupError: result.cleanupError, retryOf, report: relative(directory, join(attemptDirectory, 'report.html')) });
          summary.remainingTaskIds = summary.remainingTaskIds.filter(id => id !== task.id);
          if (result.cleanupError || result.lifecycle === 'interrupted') {
            clean = false; halted = true; summary.status = 'stopped'; summary.stopReason = 'Cleanup or worker termination requires inspection. Its account/resource has been quarantined.';
          } else if (result.lifecycle === 'cancelled') { halted = true; summary.status = 'cancelled'; summary.stopReason = 'Execution was cancelled; queued tasks were not started.'; }
          await persist();
          if (result.verdict !== 'fail' || !['agent_stuck', 'inconclusive'].includes(result.category ?? '') || halted) break;
          retryOf = result.attemptId;
        }
      }
    } catch (error) {
      clean = false; halted = true; summary.status = options.signal?.aborted ? 'cancelled' : 'stopped';
      summary.stopReason = error instanceof Error ? error.message : 'Run stopped unexpectedly.';
    } finally { await lease.release(clean, summary.stopReason); }
  }
  const workers = await Promise.allSettled(Array.from({ length: concurrency }, (_, index) => worker(index)));
  const rejected = workers.find(r => r.status === 'rejected');
  if (rejected?.status === 'rejected') { summary.status = 'stopped'; summary.stopReason = String(rejected.reason); }
  await writes;
  if (options.signal?.aborted) summary.status = 'cancelled';
  else if (summary.status === 'running') summary.status = 'completed';
  summary.finishedAt = new Date().toISOString();
  summary.allPassed = summary.status === 'completed' && summary.attempts.length === tasks.length
    && summary.attempts.every(attempt => attempt.verdict === 'pass' && !attempt.cleanupError);
  await writeSuiteReport(directory, summary);
  return { summary, directory };
}
