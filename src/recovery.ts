import { readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson } from './history.ts';
import { writeReport } from './report.ts';
import type { RunResult } from './report.ts';
import type { SuiteSummary } from './suite.ts';
import { writeExploration } from './exploration.ts';
import { writeSuiteReport } from './suite.ts';

function processAlive(pid: unknown) {
  if (!Number.isInteger(pid) || Number(pid) < 1) return true; // Unknown ownership requires manual inspection.
  try { process.kill(Number(pid), 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}
// Recover only owners demonstrably absent. Never kill processes or infer cleanup.
export async function recoverInterrupted(root: string) {
  const recovered: string[] = [], skipped: string[] = [];
  async function scan(directory: string, depth: number) {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const path = join(directory, entry.name);
      const state = await readJson(join(path, 'attempt.json'));
      if (state && state.phase !== 'finalized') {
        if (processAlive(state.pid)) skipped.push(state.attemptId);
        else {
          await rm(join(path, '.private-video'), { recursive: true, force: true });
          const existing = await readJson<RunResult>(join(path, 'result.json'));
          // Result persistence occurs after cleanup; preserve any already-finalized functional result.
          if (!existing) {
            const input = await readJson(join(path, 'input.json'));
            const events = (await readFile(join(path, 'events.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
            const result: RunResult = { attemptId: state.attemptId, taskId: state.taskId, taskDigest: state.taskDigest, executionKind: state.executionKind,
              lifecycle: 'interrupted', verdict: null, category: null, reason: 'Runner process exited before finalization. Cleanup and recording completeness are unconfirmed.',
              goal: input?.task?.goal ?? 'Interrupted task', checks: [], findings: [], agentClaim: null, cleanupError: 'Inspect adapter-owned resources before reusing accounts or fixtures.',
              videoRetention: input?.retainVideo ?? 'all', videoDiscarded: false, events };
            await writeFile(join(path, 'result.json'), JSON.stringify(result, null, 2)); await writeReport(path, result);
          } else await writeReport(path, existing);
          await writeFile(join(path, 'attempt.json'), JSON.stringify({ ...state, phase: 'finalized', status: existing?.lifecycle ?? 'interrupted', recoveredAt: new Date().toISOString() }, null, 2));
          recovered.push(state.attemptId);
        }
      }
      if (depth < 2) await scan(path, depth + 1);
      const exploration = await readJson(join(path, 'exploration.json'));
      if (exploration?.status === 'running' && !processAlive(exploration.pid)) {
        const current = await readJson(join(path, 'current-case.json'));
        if (current && !exploration.cases.some((c: any) => c.caseId === current.caseId)) {
          const root = join(path, 'attempts');
          for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
            if (!entry.isDirectory()) continue;
            const result = await readJson<RunResult>(join(root, entry.name, 'result.json'));
            if (!result || exploration.cases.some((c: any) => c.attemptId === result.attemptId)) continue;
            exploration.cases.push({ caseId: current.caseId, reason: current.reason, taskId: result.taskId, attemptId: result.attemptId,
              verdict: result.verdict, category: result.category, lifecycle: result.lifecycle, report: `attempts/${entry.name}/report.html` });
            exploration.omittedCases = exploration.omittedCases.filter((id: string) => id !== current.caseId); break;
          }
        }
        exploration.status = 'stopped'; exploration.stopReason = 'Coordinator exited. Inspect resources before continuing; unfinished cases have no result.'; exploration.finishedAt = new Date().toISOString();
        await writeExploration(path, exploration); recovered.push(exploration.sessionId);
      }
      const summary = await readJson<SuiteSummary & { pid?: number }>(join(path, 'summary.json'));
      if (summary?.status === 'running' && !processAlive(summary.pid)) {
        const attemptsRoot = join(path, 'attempts');
        for (const attempt of await readdir(attemptsRoot, { withFileTypes: true }).catch(() => [])) {
          if (!attempt.isDirectory()) continue;
          const result = await readJson<RunResult>(join(attemptsRoot, attempt.name, 'result.json'));
          if (!result || summary.attempts.some(item => item.attemptId === result.attemptId)) continue;
          summary.attempts.push({ attemptId: result.attemptId, taskId: result.taskId, taskDigest: result.taskDigest,
            verdict: result.verdict, category: result.category, reason: result.reason, lifecycle: result.lifecycle,
            cleanupError: result.cleanupError, report: `attempts/${attempt.name}/report.html` });
        }
        summary.remainingTaskIds = summary.plannedTaskIds.filter(id => !summary.attempts.some(attempt => attempt.taskId === id));
        summary.status = 'stopped'; summary.allPassed = false; summary.finishedAt = new Date().toISOString();
        summary.stopReason = 'Runner process exited. Recovered evidence is preserved; inspect resources before starting another run.';
        await writeSuiteReport(path, summary); recovered.push(summary.runId);
      }
    }
  }
  await scan(root, 0); return { recovered, skipped };
}
