import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureTask } from '../fixture/adapter.ts';
import { approveTask, assertApproved, parseCatalog, parseTask, resolveTaskData, selectTasks, taskDigest } from '../src/catalog.ts';
import { validateChecks, validateFindings } from '../src/adapter.ts';
import type { EvidenceEvent } from '../src/evidence.ts';
import { loadProject } from '../src/project.ts';

test('every executable task edit invalidates its prior approval', () => {
  const original = fixtureTask('success'); assert.doesNotThrow(() => assertApproved(original));
  for (const edit of [
    { goal: 'Different goal' }, { data: { name: 'Changed', price: '19.00' } }, { setup: { scenario: 'false-success' } },
    { checks: [{ id: 'different', description: 'Different outcome' }] }, { effects: ['delete_product'] },
  ]) {
    const changed = { ...original, ...edit };
    assert.throws(() => assertApproved(changed), /changed since approval/);
    assert.doesNotThrow(() => assertApproved(approveTask(changed)));
  }
  assert.throws(() => assertApproved({ ...original, status: 'draft' }), /draft/);
  assert.throws(() => assertApproved({ ...original, approval: undefined }), /changed since approval/);
});

test('approval digest is independent of object key order and review timestamp', () => {
  const original = fixtureTask('success');
  const reversed = Object.fromEntries(Object.entries(original).reverse());
  assert.equal(taskDigest(parseTask(reversed)), taskDigest(original));
  assert.equal(taskDigest(approveTask(original)), taskDigest(original));
});

test('catalog rejects missing outcome checks, duplicate task/check IDs and dangling suites', () => {
  const task = fixtureTask('success');
  for (const invalid of [
    { ...task, checks: [] }, { ...task, checks: [task.checks[0], task.checks[0]] }, { ...task, surprise: true },
  ]) assert.throws(() => parseTask(invalid));
  assert.throws(() => parseCatalog({ version: 1, tasks: [task, task], suites: [] }), /duplicate/);
  assert.throws(() => parseCatalog({ version: 1, tasks: [task], suites: [{ id: 'all', title: 'All', taskIds: ['missing'] }] }), /missing/);
});

test('suite selection validates all approvals before any task executes', () => {
  const first = fixtureTask('success'); const second = { ...fixtureTask('false-success'), status: 'draft' as const };
  const catalog = parseCatalog({ version: 1, tasks: [first, second], suites: [{ id: 'all', title: 'All', taskIds: [first.id, second.id] }] });
  assert.equal(selectTasks(catalog, { task: first.id }).length, 1);
  assert.throws(() => selectTasks(catalog, { suite: 'all' }), /draft/);
  assert.throws(() => selectTasks(catalog, { task: first.id, suite: 'all' }), /exactly one/);
});

test('task data supports nested user data and resolves unique IDs without private context', () => {
  const data = { title: 'Item {{attempt_id}}', invited: ['one@example.test'], count: 3, nested: { active: true } };
  const resolved = resolveTaskData(data, 'attempt-1');
  assert.equal(resolved.title, 'Item attempt-1');
  assert.equal(data.title, 'Item {{attempt_id}}');
  assert.deepEqual(resolved.nested, { active: true });
  assert.throws(() => resolveTaskData({ value: '{{secret}}' }, 'attempt-1'), /Only/);
  assert.throws(() => parseTask({ ...fixtureTask('success'), data: { value: '{{secret}}' } }), /Only/);
});

test('unclassified browser errors cannot be silently omitted from a verdict', () => {
  const events = ['page-error', 'console-error', 'request-failed', 'response', 'response'].map((type, index): EvidenceEvent => ({
    id: index + 1, attemptId: 'test', timestamp: new Date().toISOString(), elapsedMs: index,
    phase: 'agent', type, detail: { status: index === 3 ? 403 : 200 },
  }));
  assert.deepEqual(validateFindings(events, []).map(finding => finding.eventId), [1, 2, 3, 4]);
  const findings = validateFindings(events, [{ eventId: 1, kind: 'unrelated', reason: 'Known optional widget failure.' }]);
  assert.equal(findings[0].kind, 'unrelated'); assert.equal(findings.length, 4);
  assert.throws(() => validateFindings(events, [{ eventId: 99, kind: 'application', reason: 'Missing evidence.' }]), /Invalid/);
});

test('a missing verifier result cannot silently disappear from the required checks', () => {
  const task = fixtureTask('success');
  const complete = { id: 'product-saved', name: 'Saved', status: 'satisfied' as const, reason: 'Stored.' };
  const checks = validateChecks(task, [complete]);
  assert.equal(checks.length, 2); assert.equal(checks[1].status, 'unknown');
  assert.throws(() => validateChecks(task, [complete, complete]), /duplicate/);
  assert.throws(() => validateChecks(task, [{ ...complete, id: 'not-required' }]), /unexpected/);
});

test('project paths resolve relative to the project file, independently of cwd', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'interface-project-'));
  const path = join(directory, 'project.json');
  await writeFile(path, JSON.stringify({ version: 1, name: 'Project', catalog: './tasks.json', adapter: { module: './adapter.ts', options: {} },
    agent: { provider: 'codex' }, maxActions: 5, timeoutMs: 10000, retainVideo: 'all', artifacts: './output' }));
  const project = await loadProject(path);
  assert.equal(project.catalog, join(directory, 'tasks.json'));
  assert.equal(project.adapter.module, join(directory, 'adapter.ts'));
  assert.equal(project.artifacts, join(directory, 'output'));
});
