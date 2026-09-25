import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startFixture } from '../fixture/server.ts';
import { scriptedProductDriver } from '../fixture/harness.ts';
import { runFixture } from '../src/run-fixture.ts';
import { Evidence } from '../src/evidence.ts';
import { BrowserSession } from '../src/browser.ts';

test('fixture: persistence, escaping, validation, no browser-visible fault switch, and isolated state', async () => {
  const first = await startFixture({ scenario: 'success' });
  const second = await startFixture({ scenario: 'success' });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(first.url);
    assert.doesNotMatch(await page.locator('body').innerText(), /scenario|fixture|false-success|hidden-control/);
    await page.getByRole('button', { name: 'Add product', exact: true }).click();
    await page.getByLabel('Product name').fill('<img src=x onerror=alert(1)>');
    await page.getByLabel('Price (USD)').fill('19.00');
    await page.getByRole('button', { name: 'Save product' }).click();
    await page.getByText('Product added.', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('<img src=x onerror=alert(1)>', { exact: true }).waitFor();
    assert.equal(await page.locator('#products img').count(), 0);
    assert.equal(first.inspectProducts().length, 1);
    assert.equal(second.inspectProducts().length, 0);
    const response = await fetch(`${first.url}/api/products`, { method: 'POST', headers: { Origin: first.url }, body: JSON.stringify({ name: '', price: '-1' }) });
    assert.equal(response.status, 422);
    assert.equal(first.inspectProducts().length, 1);
  } finally { await browser.close(); await first.close(); await second.close(); }
});

for (const [scenario, verdict, category] of [
  ['success', 'pass', null], ['false-success', 'fail', 'application'], ['save-error', 'fail', 'application'],
  ['hidden-control', 'fail', 'agent_stuck'], ['obstructed-control', 'fail', 'agent_stuck'], ['unavailable', 'fail', 'environment_setup'],
] as const) {
  test(`scripted harness classifies ${scenario} and preserves evidence`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'interface-task-'));
    const { result, directory: attemptDir } = await runFixture({ scenario, driver: scriptedProductDriver(), artifacts: directory,
      maxActions: 12, timeoutMs: 30000, retainVideo: 'all' });
    assert.equal(result.verdict, verdict, JSON.stringify(result));
    assert.equal(result.category, category, JSON.stringify(result));
    assert.equal(result.executionKind, 'scripted-harness');
    assert.equal(result.cleanupError, undefined);
    assert.match(await readFile(join(attemptDir, 'report.html'), 'utf8'), /not an independent-agent usability result/);
    if (scenario !== 'unavailable') {
      assert.ok(result.video);
      assert.ok((await stat(join(attemptDir, result.video))).size > 1000);
      assert.ok(result.events.some(event => event.screenshot && event.phase === 'agent'));
      assert.ok(result.events.some(event => event.screenshot && event.phase === 'verifier'));
      assert.ok(result.events.every((event, index) => event.id === index + 1));
    }
  });
}

test('task brief and observations do not expose fixture faults, private checks, or source', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'interface-brief-'));
  const { result } = await runFixture({ scenario: 'hidden-control', artifacts: directory, maxActions: 2, timeoutMs: 10000, retainVideo: 'all',
    driver: async input => {
      assert.deepEqual(Object.keys(input).sort(), ['brief', 'observation']);
      assert.deepEqual(Object.keys(input.brief).sort(), ['data', 'goal', 'startUrl']);
      assert.deepEqual(Object.keys(input.observation).sort(), ['screenshot', 'url']);
      assert.doesNotMatch(JSON.stringify(input.brief), /hidden-control|verification|fixture|source/);
      return { type: 'finish', claim: 'stuck' };
    } });
  assert.equal(result.category, 'agent_stuck');
});

test('passing video retention is explicit and failed recordings are kept', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'interface-retain-'));
  const { result } = await runFixture({ scenario: 'success', artifacts: directory, maxActions: 12, timeoutMs: 30000, retainVideo: 'failures', driver: scriptedProductDriver() });
  assert.equal(result.verdict, 'pass');
  assert.equal(result.video, undefined);
  assert.equal(result.videoDiscarded, true);
});

test('cancelled runs never pass', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'interface-cancel-'));
  const controller = new AbortController();
  controller.abort();
  const { result } = await runFixture({ scenario: 'success', artifacts: directory, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', driver: scriptedProductDriver(), signal: controller.signal });
  assert.equal(result.lifecycle, 'cancelled');
  assert.equal(result.verdict, null);
});

test('browser boundary rejects hidden-field typing and offscreen clicks', async () => {
  const fixture = await startFixture({ scenario: 'success' });
  const browser = await chromium.launch();
  const directory = await mkdtemp(join(tmpdir(), 'interface-gateway-'));
  const evidence = new Evidence(directory, 'gateway-test');
  await evidence.init();
  const session = await BrowserSession.create(browser, fixture.url, evidence, { maxActions: 10, timeoutMs: 15000 });
  try {
    assert.match((await session.act({ type: 'type', text: 'hidden form' })).error ?? '', /visible editable/);
    assert.match((await session.act({ type: 'click', x: -1, y: 1 })).error ?? '', /outside the viewport/);
    assert.match((await session.act({ type: 'click', x: 1, y: 1, force: true })).error ?? '', /Unsupported/);
    assert.equal(fixture.inspectProducts().length, 0);
  } finally { await session.close(); await browser.close(); await fixture.close(); await evidence.flush(); }
});

test('cancellation interrupts a waiting driver and finalizes its video', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'interface-active-cancel-'));
  const controller = new AbortController();
  const started = performance.now();
  const { result } = await runFixture({ scenario: 'success', artifacts: directory, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', signal: controller.signal,
    driver: async () => {
      setTimeout(() => controller.abort(), 30);
      return new Promise(() => {});
    } });
  assert.equal(result.lifecycle, 'cancelled');
  assert.equal(result.verdict, null);
  assert.ok(result.video);
  assert.ok(performance.now() - started < 10000);
});

test('driver exhaustion is stuck, not infrastructure failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'interface-budget-'));
  const { result } = await runFixture({ scenario: 'success', artifacts: directory, maxActions: 12, timeoutMs: 100, retainVideo: 'all',
    driver: async () => new Promise(() => {}) });
  assert.equal(result.category, 'agent_stuck');
  assert.equal(result.verdict, 'fail');
  assert.ok(result.checks.length);
});
