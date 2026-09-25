import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/result.ts';
import type { Check } from '../src/result.ts';
import { validateAction } from '../src/browser.ts';

const satisfied: Check[] = [{ name: 'persisted', status: 'satisfied', reason: 'Stored and visible.' }];
const base = { lifecycle: 'completed' as const, checks: satisfied, findings: [], agentClaim: 'completed' as const };
test('pass requires independent checks; the completion claim is not authoritative', () => {
  assert.equal(evaluate(base).verdict, 'pass');
  assert.equal(evaluate({ ...base, checks: [] }).category, 'inconclusive');
  assert.equal(evaluate({ ...base, checks: [{ ...satisfied[0], status: 'unknown' }] }).verdict, 'fail');
  assert.equal(evaluate({ ...base, agentClaim: 'stuck' }).verdict, 'pass');
});
test('confirmed application error fails even when persistence passed', () => {
  assert.equal(evaluate({ ...base, findings: [{ kind: 'application', eventId: 1, reason: 'Save threw.' }] }).category, 'application');
});
test('stuck, infrastructure, uncertainty, and cancellation stay distinct', () => {
  assert.equal(evaluate({ ...base, agentClaim: 'stuck', checks: [{ ...satisfied[0], status: 'unsatisfied' }] }).category, 'agent_stuck');
  assert.equal(evaluate({ ...base, environmentError: 'Website offline.' }).category, 'environment_setup');
  assert.equal(evaluate({ ...base, evidenceError: 'Missing evidence.' }).category, 'inconclusive');
  assert.equal(evaluate({ ...base, findings: [{ kind: 'unresolved', eventId: 1, reason: 'Unexpected console error.' }] }).category, 'inconclusive');
  for (const lifecycle of ['cancelled', 'interrupted'] as const) assert.equal(evaluate({ ...base, lifecycle }).verdict, null);
});
test('gateway rejects API calls, selectors, scripts, forced clicks, and unsafe keys', () => {
  for (const action of [
    { type: 'fetch', url: '/api/products' }, { type: 'evaluate', script: 'alert(1)' },
    { type: 'click', x: 1, y: 1, force: true }, { type: 'click', selector: '#hidden' },
    { type: 'key', key: 'Control+l' }, { type: 'scroll', deltaY: Infinity },
    { type: 'constructor' }, { type: 'click', x: NaN, y: 3 },
  ]) assert.throws(() => validateAction(action));
});
