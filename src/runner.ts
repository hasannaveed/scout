import { randomUUID } from 'node:crypto';
import { basename, join, relative, resolve } from 'node:path';
import { rm } from 'node:fs/promises';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import type { AppAdapter, PreparedTask } from './adapter.ts';
import { validateChecks, validateFindings } from './adapter.ts';
import { assertApproved, parseTask, resolveTaskData, taskDigest } from './catalog.ts';
import type { Task } from './catalog.ts';
import { BrowserSession } from './browser.ts';
import type { Agent, AgentInput, CodexConfig, Decision } from './agent.ts';
import { createCodexAgent } from './codex.ts';
import { Evidence } from './evidence.ts';
import { evaluate } from './result.ts';
import type { Check, Finding } from './result.ts';
import { writeReport } from './report.ts';
import type { RunResult } from './report.ts';
import { parseExecution, usage } from './execution.ts';
import type { ExecutionSettings } from './execution.ts';
import { analyzeUX } from './ux.ts';
import { maskRecording } from './media.ts';

export type { Decision } from './agent.ts';
export type ScriptedDriver = (input: AgentInput) => Promise<Decision>;

export type RunOptions = {
  task: Task; adapter: AppAdapter; driver?: ScriptedDriver; agent?: CodexConfig; artifacts: string;
  maxActions: number; timeoutMs: number; retainVideo: 'all' | 'failures'; signal?: AbortSignal;
  execution?: ExecutionSettings; accountRef?: string; retryOf?: string;
  onPhase?: (phase: string, directory: string) => void;
  agentFactory?: () => Promise<Agent>;
};
export async function runTask(options: RunOptions): Promise<{ result: RunResult; directory: string }> {
  const definition = parseTask(options.task);
  assertApproved(definition);
  if (!Number.isInteger(options.maxActions) || options.maxActions < 1 || !Number.isFinite(options.timeoutMs) || options.timeoutMs < 1) throw new Error('Provide positive action and time budgets.');
  if (!['all', 'failures'].includes(options.retainVideo)) throw new Error('Choose video retention: all or failures.');
  if (Boolean(options.driver) === Boolean(options.agent)) throw new Error('Select exactly one live agent or scripted harness driver.');
  const executionKind = options.agent ? 'independent-agent' : 'scripted-harness';
  const execution = parseExecution(options.execution);
  const attemptId = randomUUID();
  const directory = resolve(options.artifacts, attemptId);
  const evidence = new Evidence(directory, attemptId);
  evidence.masks = execution.browser.masks;
  await evidence.init();
  let prepared: PreparedTask | undefined;
  const cleanups: { name: string; cleanup: () => Promise<void> }[] = [];
  let browser: Browser | undefined;
  let session: BrowserSession | undefined;
  let agent: Agent | undefined;
  let lifecycle: RunResult['lifecycle'] = 'completed';
  let agentClaim: RunResult['agentClaim'] = null;
  let environmentError: string | undefined;
  let cleanupError: string | undefined;
  let video: string | undefined;
  let videoStartMs: number | undefined;
  let stopReason: string | undefined;
  let checks: Check[] = [];
  let findings: Finding[] = [];
  const task = { ...definition, data: resolveTaskData(definition.data, attemptId) };
  let brief: AgentInput['brief'] = { goal: task.goal, data: task.data, startUrl: '' };
  const state = async (phase: string, status = 'running') => { await evidence.save('attempt.json', {
    attemptId, taskId: task.id, taskDigest: taskDigest(definition), executionKind,
    phase, status, pid: process.pid, updatedAt: new Date().toISOString(),
  }); options.onPhase?.(phase, directory); };
  try {
    await state('setup');
    await evidence.save('input.json', { executionKind, task: definition, resolvedData: task.data,
      adapter: { id: options.adapter.id, revision: options.adapter.revision }, agent: options.agent,
      limits: { maxActions: options.maxActions, timeoutMs: options.timeoutMs, maxTokens: execution.maxTokens }, retainVideo: options.retainVideo,
      execution, accountRef: options.accountRef, retryOf: options.retryOf,
      node: process.version, observationMode: 'screenshot', viewport: { width: execution.browser.width, height: execution.browser.height } });
    options.signal?.throwIfAborted();
    prepared = await options.adapter.prepare({ task: structuredClone(task), attemptId,
      signal: options.signal ?? new AbortController().signal, accountRef: options.accountRef,
      deferCleanup(name, cleanup) { cleanups.push({ name, cleanup }); } });
    if (!prepared || typeof prepared.verify !== 'function' || typeof prepared.classify !== 'function') throw new Error('Adapter did not provide verification and error classification.');
    const url = new URL(prepared.startUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Adapter startUrl must be HTTP(S) without embedded credentials.');
    // Construct by allowlist. No private task/check/setup fields are spread here.
    brief = { goal: task.goal, data: structuredClone(task.data), startUrl: prepared.startUrl };
    await evidence.save('brief.json', brief);
    evidence.event('setup', { adapter: options.adapter.id, authenticatedSession: Boolean(prepared.storageState) });
    // Availability failure should not require a browser to be installed.
    const response = await fetch(brief.startUrl, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
    if (response.status >= 500) throw new Error('Website did not pass availability check.');
    browser = await chromium.launch({ headless: true });
    evidence.event('browser', { version: browser.version() });
    session = await BrowserSession.create(browser, brief.startUrl, evidence, {
      ...options, profile: execution.browser, allowedOrigins: prepared.allowedOrigins, storageState: prepared.storageState,
    });
    videoStartMs = session.videoStartMs;
    if (options.agent) { agent = await (options.agentFactory ? options.agentFactory() : createCodexAgent(options.agent)); evidence.event('agent-start', { ...agent.metadata }); }
    evidence.phase = 'agent';
    await state('executing');
    session.beginTask(options.timeoutMs);
    let observation = await session.observe();
    const deadline = performance.now() + options.timeoutMs;
    const taskBudget = AbortSignal.timeout(options.timeoutMs);
    const decisionSignal = options.signal ? AbortSignal.any([options.signal, taskBudget]) : taskBudget;
    for (let step = 0; step < options.maxActions; step++) {
      options.signal?.throwIfAborted();
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;
      let decision: Decision;
      try {
        decision = await Promise.race([
          agent ? agent.decide({ brief: structuredClone(brief), observation }, decisionSignal) : options.driver!({ brief: structuredClone(brief), observation }),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Driver time budget exhausted.')), remaining); }),
          new Promise<never>((_, reject) => {
            onAbort = () => reject(options.signal?.reason ?? new Error('Cancelled by user.'));
            if (options.signal?.aborted) onAbort();
            else options.signal?.addEventListener('abort', onAbort, { once: true });
          }),
        ]);
      } finally { clearTimeout(timer); if (onAbort) options.signal?.removeEventListener('abort', onAbort); }
      options.signal?.throwIfAborted();
      if (agent) {
        const current = usage(agent.metadata, execution);
        evidence.event('model-usage', current);
        if (execution.maxTokens && !current.available) { environmentError = 'Token usage was not reported; the configured token limit cannot be enforced.'; stopReason = 'usage_unavailable'; break; }
        if (execution.maxTokens && current.available && current.totalTokens >= execution.maxTokens) { stopReason = 'token_budget'; evidence.event('budget-exhausted', { limit: execution.maxTokens, observed: current.totalTokens, boundary: 'between decisions' }); break; }
      }
      if (decision.type === 'finish') {
        if (!['completed', 'stuck'].includes(decision.claim)) throw new Error('Invalid driver completion claim.');
        agentClaim = decision.claim; break;
      }
      observation = await session.act(decision);
    }
    agentClaim ??= 'stuck';
    stopReason ??= agentClaim === 'completed' ? 'completion_claim' : performance.now() >= deadline ? 'time_budget' : 'stuck_or_action_budget';
    evidence.event('driver-stop', { claim: agentClaim, stopReason });
    options.signal?.throwIfAborted();
    await state('verifying');
    checks = validateChecks(task, await session.verify(page => prepared!.verify(page, evidence.events)));
    checks.forEach(check => evidence.event('verification-check', { ...check }));
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : 'Unexpected runner failure.';
    if (options.signal?.aborted) lifecycle = 'cancelled';
    else if (evidence.phase === 'agent' && /budget exhausted|Codex decision cancelled/.test(message) && session && prepared) {
      agentClaim = 'stuck';
      try {
        await state('verifying');
        checks = validateChecks(task, await session.verify(page => prepared!.verify(page, evidence.events)));
        checks.forEach(check => evidence.event('verification-check', { ...check }));
      }
      catch { environmentError = 'Verification could not run after budget exhaustion.'; }
    } else environmentError = message;
    evidence.event('runner-stop', { message, lifecycle });
  } finally {
    if (options.signal?.aborted) lifecycle = 'cancelled';
    evidence.phase = 'cleanup';
    await state('cleanup').catch(() => evidence.failures.push('Could not persist attempt lifecycle.'));
    try { await agent?.close(); } catch { cleanupError = 'Agent process did not close cleanly.'; }
    try {
      if (session) {
        const path = await session.close();
        if (path) {
          if (execution.browser.masks.length) {
            const masked = join(directory, 'video', basename(path));
            await maskRecording(path, masked, execution.browser.masks); video = relative(directory, masked);
          } else video = relative(directory, path);
        }
      }
    } catch { evidence.failures.push('Browser recording could not be finalized.'); }
    try { await browser?.close(); } catch { cleanupError = 'Browser did not close cleanly.'; }
    for (const resource of cleanups.reverse()) {
      try { await resource.cleanup(); evidence.event('resource-cleanup', { resource: resource.name, status: 'completed' }); }
      catch { cleanupError = [cleanupError, `Cleanup failed: ${resource.name}.`].filter(Boolean).join(' ');
        evidence.event('resource-cleanup', { resource: resource.name, status: 'failed' }); }
    }
    evidence.event('cleanup', { status: cleanupError ? 'failed' : 'completed' });
    await evidence.flush();
  }
  if (prepared) {
    try {
      findings = validateFindings(evidence.events, prepared.classify(evidence.events, checks));
    } catch { environmentError ??= 'Adapter error classification failed.'; findings = []; }
  }
  const verdict = evaluate({ lifecycle, checks, findings, agentClaim, environmentError,
    evidenceError: evidence.failures.length ? evidence.failures.join(' ') : undefined });
  let videoDiscarded = false;
  if (video && verdict.verdict === 'pass' && !cleanupError && options.retainVideo === 'failures') {
    await rm(join(directory, video)); video = undefined; videoDiscarded = true;
  }
  const result: RunResult = { ...verdict, attemptId, taskId: task.id, taskDigest: taskDigest(definition), executionKind, agent: agent?.metadata, lifecycle, goal: task.goal,
    agentClaim, checks, findings, cleanupError, video, videoStartMs, videoRetention: options.retainVideo,
    videoDiscarded, events: evidence.events, stopReason, usage: usage(agent?.metadata, execution), retryOf: options.retryOf };
  await evidence.save('result.json', result);
  await evidence.save('ux.json', { observations: analyzeUX(result), note: 'Rule-based observations are separate from functional evaluation and require review.' });
  await writeReport(directory, result);
  await state('finalized', lifecycle);
  return { result, directory };
}
