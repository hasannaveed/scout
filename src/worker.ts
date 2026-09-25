import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { Project } from './project.ts';
import type { RunOptions } from './runner.ts';
import type { RunResult } from './report.ts';
import { writeReport } from './report.ts';
import { readJson } from './history.ts';
import { recoverInterrupted } from './recovery.ts';
import { writeJsonAtomic } from './storage.ts';
import { taskDigest } from './catalog.ts';

export async function runWorker(project: Project, options: Omit<RunOptions, 'adapter' | 'driver' | 'onPhase' | 'agentFactory'>, harness: boolean) {
  const child = fork(fileURLToPath(new URL('./attempt-worker.ts', import.meta.url)), [], { detached: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], execArgv: [] });
  // Drain diagnostics without persisting potentially sensitive adapter stderr.
  child.stderr?.resume();
  let directory: string | undefined, result: { result: RunResult; directory: string } | undefined;
  let failure: string | undefined, stopping = false, timer: ReturnType<typeof setTimeout>, kill: ReturnType<typeof setTimeout> | undefined;
  const signalGroup = (signal: NodeJS.Signals) => { try { process.kill(-child.pid!, signal); } catch {} };
  const stop = (reason: string) => {
    if (stopping) return; stopping = true; failure = reason; clearTimeout(timer);
    if (child.connected) child.send({ type: 'cancel' });
    // Cooperative cleanup gets a bounded grace period, including when the JS hook hangs.
    kill = setTimeout(() => signalGroup('SIGKILL'), project.execution.cleanupTimeoutMs);
  };
  const arm = (phase: string) => {
    if (stopping) return; clearTimeout(timer);
    const ms = phase === 'executing' ? options.timeoutMs + 5000 : phase === 'verifying' ? project.execution.verificationTimeoutMs : phase === 'cleanup' ? project.execution.cleanupTimeoutMs : project.execution.setupTimeoutMs;
    timer = setTimeout(() => stop(`${phase} exceeded its ${ms}ms worker deadline.`), ms);
  };
  arm('setup');
  const cancel = () => stop('Cancelled by user.'); options.signal?.addEventListener('abort', cancel, { once: true });
  await new Promise<void>(resolve => {
    child.on('message', (message: any) => {
      if (message.type === 'phase') { directory = message.directory; arm(message.phase); }
      if (message.type === 'result') { result = message.output; arm('cleanup'); }
      if (message.type === 'error') failure = message.message;
    });
    child.once('error', error => { failure = error.message; });
    child.once('close', () => { clearTimeout(timer); clearTimeout(kill); resolve(); });
    const { signal: _signal, ...serializable } = options;
    child.send({ type: 'start', project, options: serializable, harness });
    if (options.signal?.aborted) cancel();
  });
  options.signal?.removeEventListener('abort', cancel);
  // Adapters can leave grandchildren behind even after the worker exits.
  signalGroup('SIGKILL');
  if (result && !failure) return result;
  if (directory) {
    await recoverInterrupted(options.artifacts);
    const saved = await readJson<RunResult>(join(directory, 'result.json'));
    if (saved && !failure) return { result: saved, directory };
    // Preserve evidence, but a timed-out cleanup cannot turn into a clean pass.
    if (saved) {
      const interrupted: RunResult = { ...saved, lifecycle: options.signal?.aborted ? 'cancelled' : 'interrupted', verdict: null, category: null,
        reason: failure ?? 'Worker exited unexpectedly.', cleanupError: 'Worker deadline or exit requires resource inspection.' };
      await writeJsonAtomic(join(directory, 'result.json'), interrupted); await writeReport(directory, interrupted);
      return { result: interrupted, directory };
    }
  }
  const attemptId = randomUUID(); directory = join(options.artifacts, attemptId); await mkdir(directory, { recursive: true });
  const interrupted: RunResult = { attemptId, taskId: options.task.id, taskDigest: taskDigest(options.task), goal: options.task.goal,
    executionKind: harness ? 'scripted-harness' : 'independent-agent', lifecycle: options.signal?.aborted ? 'cancelled' : 'interrupted', verdict: null, category: null,
    reason: failure ?? 'Worker exited before producing evidence.', cleanupError: 'Setup did not finish; inspect adapter resources before reuse.',
    checks: [], findings: [], agentClaim: null, events: [], videoRetention: options.retainVideo, videoDiscarded: false };
  await writeJsonAtomic(join(directory, 'input.json'), { task: options.task, execution: options.execution, limits: { maxActions: options.maxActions, timeoutMs: options.timeoutMs }, adapter: project.adapter });
  await writeJsonAtomic(join(directory, 'result.json'), interrupted); await writeReport(directory, interrupted);
  await writeJsonAtomic(join(directory, 'attempt.json'), { attemptId, phase: 'finalized', status: interrupted.lifecycle, pid: child.pid });
  return { result: interrupted, directory };
}
