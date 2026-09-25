import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { approveTask } from '../src/catalog.ts';
import { createAdapter, fixtureTask } from '../fixture/adapter.ts';
import { scriptedProductDriver } from '../fixture/harness.ts';
import { runTask } from '../src/runner.ts';
import { runSuite } from '../src/suite.ts';
import type { AppAdapter } from '../src/adapter.ts';

const limits = { maxActions: 12, timeoutMs: 30000, retainVideo: 'all' as const };
test('partial setup failures run all registered cleanup in reverse order', async () => {
  const artifacts = await mkdtemp(join(tmpdir(), 'interface-partial-'));
  const cleaned: string[] = [];
  const adapter: AppAdapter = { id: 'partial', async prepare({ deferCleanup }) {
    deferCleanup('account', async () => { cleaned.push('account'); });
    deferCleanup('fixture', async () => { cleaned.push('fixture'); throw new Error('Cleanup failed'); });
    throw new Error('Setup failed');
  } };
  const { result, directory } = await runTask({ ...limits, task: fixtureTask('success'), adapter, driver: scriptedProductDriver(), artifacts });
  assert.equal(result.category, 'environment_setup'); assert.match(result.cleanupError ?? '', /fixture/);
  assert.deepEqual(cleaned, ['fixture', 'account']);
  assert.equal(JSON.parse(await readFile(join(directory, 'attempt.json'), 'utf8')).phase, 'finalized');
});

test('generic runner supports a non-product task and a prepared authenticated session', async () => {
  const artifacts = await mkdtemp(join(tmpdir(), 'interface-generic-'));
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(request.headers.cookie?.includes('session=synthetic-session')
      ? '<h1>Team dashboard</h1><p>Your membership is active.</p>' : '<h1>Sign in</h1>');
  });
  let cleaned = false;
  const adapter: AppAdapter = { id: 'team-test', async prepare({ deferCleanup, task }) {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    deferCleanup('team-server', async () => {
      server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); cleaned = true;
    });
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const startUrl = `http://127.0.0.1:${address.port}`;
    assert.equal(task.setup.role, 'member');
    return { startUrl,
      storageState: { cookies: [{ name: 'session', value: 'synthetic-session', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] },
      verify: async page => {
        await page.reload();
        const visible = await page.getByRole('heading', { name: 'Team dashboard' }).isVisible();
        return [{ id: 'dashboard-visible', name: 'Membership visible', status: visible ? 'satisfied' : 'unsatisfied', reason: 'Membership checked after reload.' }];
      },
      classify: () => [],
    };
  } };
  const task = approveTask({ id: 'team.view', title: 'View membership', status: 'draft', goal: 'Check your team membership.',
    data: { team: 'Example', preferences: { compact: true }, members: ['Alex'] }, setup: { role: 'member', privateHint: 'DO_NOT_SEND' },
    effects: [], checks: [{ id: 'dashboard-visible', description: 'Membership visible after refresh.' }] });
  const { result, directory } = await runTask({ ...limits, task, adapter, artifacts, driver: async ({ brief }) => {
    assert.deepEqual(Object.keys(brief).sort(), ['data', 'goal', 'startUrl']);
    assert.doesNotMatch(JSON.stringify(brief), /DO_NOT_SEND|synthetic-session|dashboard-visible/);
    assert.deepEqual(brief.data.members, ['Alex']);
    return { type: 'finish', claim: 'completed' };
  } });
  assert.equal(result.verdict, 'pass', result.reason); assert.ok(cleaned);
  assert.equal(result.taskId, task.id);
  assert.doesNotMatch(await readFile(join(directory, 'input.json'), 'utf8'), /synthetic-session/);
  assert.ok(result.events.some(event => event.type === 'setup' && event.detail.authenticatedSession === true));
});

test('suite preserves a failed attempt even when a later task passes, using fresh drivers', async () => {
  const artifacts = await mkdtemp(join(tmpdir(), 'interface-suite-'));
  let drivers = 0;
  const { summary } = await runSuite({ ...limits, artifacts, project: 'Fixture', selection: 'Calibration',
    tasks: [fixtureTask('false-success'), fixtureTask('success')], adapter: createAdapter(),
    driverFactory: () => { drivers++; return scriptedProductDriver(); } });
  assert.equal(drivers, 2); assert.equal(summary.status, 'completed'); assert.equal(summary.allPassed, false);
  assert.deepEqual(summary.attempts.map(attempt => attempt.verdict), ['fail', 'pass']);
  assert.notEqual(summary.attempts[0].attemptId, summary.attempts[1].attemptId);
  assert.deepEqual(summary.remainingTaskIds, []);
});

test('suite stops on cleanup failure and leaves later tasks explicitly unattempted', async () => {
  const artifacts = await mkdtemp(join(tmpdir(), 'interface-suite-cleanup-'));
  const fixture = createAdapter();
  const adapter: AppAdapter = { id: 'cleanup-failure', async prepare(context) {
    const prepared = await fixture.prepare(context);
    context.deferCleanup('failing-resource', async () => { throw new Error('Cannot release resource.'); });
    return prepared;
  } };
  const { summary } = await runSuite({ ...limits, artifacts, project: 'Fixture', selection: 'Cleanup',
    tasks: [fixtureTask('success'), fixtureTask('false-success')], adapter, driverFactory: scriptedProductDriver });
  assert.equal(summary.status, 'stopped'); assert.equal(summary.allPassed, false);
  assert.equal(summary.attempts.length, 1); assert.equal(summary.attempts[0].verdict, 'pass');
  assert.deepEqual(summary.remainingTaskIds, ['products.false-success']);
});
