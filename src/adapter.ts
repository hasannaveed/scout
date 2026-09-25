import type { BrowserContextOptions, Page } from 'playwright';
import type { Task } from './catalog.ts';
import type { EvidenceEvent } from './evidence.ts';
import type { Check, Finding } from './result.ts';

export type PreparedTask = {
  startUrl: string;
  allowedOrigins?: string[];
  storageState?: BrowserContextOptions['storageState'];
  verify(page: Page, events?: EvidenceEvent[]): Promise<Check[]>;
  classify(events: EvidenceEvent[], checks: Check[]): Finding[];
};
export type SetupContext = {
  attemptId: string;
  task: Task;
  signal: AbortSignal;
  accountRef?: string;
  // Register as resources are acquired, so partial setup can be cleaned up too.
  deferCleanup(name: string, cleanup: () => Promise<void>): void;
};
export type AppAdapter = {
  id: string;
  revision?: string;
  prepare(context: SetupContext): Promise<PreparedTask>;
};

export function validateFindings(events: EvidenceEvent[], findings: Finding[]): Finding[] {
  if (!Array.isArray(findings) || findings.some(finding => !finding
    || !['application', 'unresolved', 'unrelated'].includes(finding.kind)
    || typeof finding.reason !== 'string' || !finding.reason.trim()
    || !events.some(event => event.id === finding.eventId))) throw new Error('Invalid error findings.');
  const classified = new Set(findings.map(finding => finding.eventId));
  const omitted = events.filter(event => !classified.has(event.id) && (
    ['console-error', 'page-error', 'request-failed'].includes(event.type)
    || (event.type === 'response' && Number(event.detail.status) >= 400)));
  return [...findings, ...omitted.map(event => ({ kind: 'unresolved' as const, eventId: event.id,
    reason: `The adapter did not classify this ${event.type}; review its relevance to the task.` }))];
}

export function validateChecks(task: Task, checks: Check[]): Check[] {
  if (!Array.isArray(checks)) throw new Error('Adapter verification did not return a list of checks.');
  const ids = new Set<string>();
  for (const check of checks) {
    if (!check || typeof check.id !== 'string' || ids.has(check.id)
      || !task.checks.some(expected => expected.id === check.id)
      || !['satisfied', 'unsatisfied', 'unknown'].includes(check.status)
      || typeof check.reason !== 'string' || typeof check.name !== 'string') throw new Error('Adapter returned an invalid, duplicate, or unexpected verification check.');
    ids.add(check.id);
  }
  return task.checks.map(expected => checks.find(check => check.id === expected.id)
    ?? { id: expected.id, name: expected.description, status: 'unknown', reason: 'The adapter did not produce this required check.' });
}
