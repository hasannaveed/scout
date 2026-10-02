import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, workerAdapter } from './project.ts';
import { loadCatalog, selectTasks } from './catalog.ts';
import { runSuite } from './suite.ts';
import type { SuiteSummary } from './suite.ts';
import { writeJsonAtomic } from './storage.ts';
import { assertConnectionContract } from './task-contracts.ts';

export type GatePolicy = 'strict' | 'last-attempt';
export function gateSuite(summary: SuiteSummary, policy: GatePolicy = 'strict') {
  if (!['strict', 'last-attempt'].includes(policy)) throw new Error('Use strict or last-attempt failure policy.');
  const reasons: string[] = [];
  if (summary.status !== 'completed') reasons.push(`Run ${summary.status}: ${summary.stopReason ?? 'not completed'}`);
  if (!summary.plannedTaskIds.length) reasons.push('No tasks selected.');
  if (summary.remainingTaskIds.length) reasons.push(`${summary.remainingTaskIds.length} tasks were not finalized.`);
  if (summary.attempts.some(a => a.cleanupError || a.lifecycle !== 'completed')) reasons.push('Interrupted/cancelled attempts or uncertain cleanup require inspection.');
  for (const id of summary.plannedTaskIds) {
    const attempts = summary.attempts.filter(a => a.taskId === id), checked = policy === 'last-attempt' ? attempts.slice(-1) : attempts;
    if (!checked.length || checked.some(a => a.verdict !== 'pass')) reasons.push(`${id}: ${policy === 'strict' ? 'not every attempt passed' : 'last attempt did not pass'}.`);
  }
  return { passed: reasons.length === 0, policy, reasons, retriedTasks: summary.plannedTaskIds.filter(id => summary.attempts.filter(a => a.taskId === id).length > 1) };
}
const xml = (value: unknown) => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
export async function writeCIReport(directory: string, summary: SuiteSummary | undefined, policy: GatePolicy = 'strict', error?: string, sourceDirectory?: string) {
  await mkdir(directory, { recursive: true });
  const gate = summary ? gateSuite(summary, policy) : { passed: false, policy, reasons: [error ?? 'Run could not start.'], retriedTasks: [] };
  if (error) { gate.passed = false; if (!gate.reasons.includes(error)) gate.reasons.push(error); }
  const cases: { name: string; failure: boolean; reason: string; type: string; evidence: string }[] = summary?.attempts.map(a => ({ name: `${a.taskId} / ${a.attemptId}`, failure: Boolean(a.verdict !== 'pass' || a.cleanupError || a.lifecycle !== 'completed'), reason: a.cleanupError ?? a.reason, type: a.category ?? a.lifecycle, evidence: a.report })) ?? [];
  for (const id of summary?.plannedTaskIds ?? []) if (!summary!.attempts.some(a => a.taskId === id)) cases.push({ name: id, failure: true, reason: 'Task was not attempted.', type: 'unattempted', evidence: '' });
  if (!cases.length || error || (summary?.status !== 'completed' && cases.every(c => !c.failure))) cases.push({ name: 'Run completion', failure: true, reason: error ?? gate.reasons.join(' '), type: 'environment', evidence: '' });
  const report = { version: 1, createdAt: new Date().toISOString(), gate, summary, error, evidence: summary ? sourceDirectory ? relative(directory, join(sourceDirectory, 'report.html')) : `evidence/${summary.runId}/report.html` : null };
  await writeJsonAtomic(join(directory, 'report.json'), report);
  await writeFile(join(directory, 'junit.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites><testsuite name="${xml(summary?.project ?? 'Scout')}" tests="${cases.length}" failures="${cases.filter(c => c.failure).length}" errors="0">${cases.map(c => `<testcase classname="${xml(summary?.executionKind ?? 'setup')}" name="${xml(c.name)}">${c.failure ? `<failure type="${xml(c.type)}" message="${xml(c.reason)}">${xml(c.reason)}</failure>` : ''}<system-out>${xml(c.evidence)}</system-out></testcase>`).join('')}</testsuite></testsuites>\n`);
  await writeFile(join(directory, 'summary.md'), `# Scout: ${gate.passed ? 'passed' : 'failed'}\n\nExecution: ${summary?.executionKind ?? 'not started'} · Policy: ${policy}\n\n${gate.reasons.map(r => `- ${r.replace(/[\r\n]/g, ' ')}`).join('\n') || 'All required attempts passed.'}\n\n${gate.retriedTasks.length ? `Retried tasks: ${gate.retriedTasks.join(', ')}. Original attempts remain in JUnit and evidence.\n\n` : ''}${report.evidence ? `Evidence: ${report.evidence}\n` : ''}`);
  return report;
}
export async function runCI(options: { projectPath: string; task?: string; suite?: string; output: string; policy?: GatePolicy; harness?: boolean; signal?: AbortSignal }) {
  const output = resolve(options.output), policy = options.policy ?? 'strict';
  if (!['strict', 'last-attempt'].includes(policy)) throw new Error('Use strict or last-attempt failure policy.');
  try {
    const original = await loadProject(options.projectPath), project = { ...original, artifacts: join(output, 'evidence') };
    const tasks = selectTasks(await loadCatalog(project.catalog), { task: options.task, suite: options.suite });
    tasks.forEach(t => assertConnectionContract(t, project.adapter.options.connection));
    const fixture = project.adapter.module === fileURLToPath(new URL('../fixture/adapter.ts', import.meta.url));
    if (options.harness && !fixture) throw new Error('The harness is available only for the bundled product fixture.');
    const result = await runSuite({ project: project.name, selection: options.task ?? options.suite!, tasks, adapter: workerAdapter(project), workerProject: project,
      ...(options.harness ? { driverFactory: (await import('../fixture/harness.ts')).scriptedProductDriver } : { agent: project.agent }), artifacts: project.artifacts, maxActions: project.maxActions, timeoutMs: project.timeoutMs, retainVideo: project.retainVideo, execution: project.execution, signal: options.signal });
    return writeCIReport(output, result.summary, policy);
  } catch (e) { return writeCIReport(output, undefined, policy, e instanceof Error ? e.message : 'CI run failed.'); }
}
