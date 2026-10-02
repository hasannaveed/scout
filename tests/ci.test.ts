import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gateSuite, writeCIReport, runCI } from '../src/ci.ts';
import type { SuiteSummary } from '../src/suite.ts';

const summary = (): SuiteSummary => ({ runId: 'run', project: 'Shop & <store>', selection: 'flow', executionKind: 'independent-agent', status: 'completed', startedAt: new Date().toISOString(), allPassed: false, plannedTaskIds: ['flow'], remainingTaskIds: [], attempts: [{ attemptId: 'one', taskId: 'flow', taskDigest: 'digest', verdict: 'fail', category: 'inconclusive', lifecycle: 'completed', reason: 'Missing <evidence>', report: 'attempts/one/report.html' }, { attemptId: 'two', taskId: 'flow', taskDigest: 'digest', verdict: 'pass', category: null, lifecycle: 'completed', reason: 'Verified', report: 'attempts/two/report.html', retryOf: 'one' }] });
test('CI policies preserve retry evidence and never excuse missing attempts or cleanup failures', async () => {
  const run = summary(); assert.equal(gateSuite(run).passed, false); assert.equal(gateSuite(run, 'last-attempt').passed, true);
  run.attempts[0].cleanupError = 'Uncertain reset'; assert.equal(gateSuite(run, 'last-attempt').passed, false); delete run.attempts[0].cleanupError;
  run.plannedTaskIds.push('missing'); assert.equal(gateSuite(run, 'last-attempt').passed, false);
  const output = await mkdtemp(join(tmpdir(), 'scout-ci-')); await writeCIReport(output, run);
  const xml = await readFile(join(output, 'junit.xml'), 'utf8'); assert.match(xml, /tests="3" failures="2"/); assert.match(xml, /Shop &amp; &lt;store&gt;/); assert.match(xml, /Missing &lt;evidence&gt;/);
  assert.match(await readFile(join(output, 'summary.md'), 'utf8'), /Retried tasks: flow/);
});
test('CI executes the fixture with evidence and writes reports even when setup cannot start', async () => {
  const output = await mkdtemp(join(tmpdir(), 'scout-ci-run-'));
  const result = await runCI({ projectPath: resolve('fixture/project.json'), task: 'products.success', harness: true, output });
  assert.equal(result.gate.passed, true); assert.ok(await readFile(join(output, result.evidence!), 'utf8'));
  const failed = await runCI({ projectPath: join(output, 'missing.json'), task: 'unknown', output: join(output, 'failed') }); assert.equal(failed.gate.passed, false); assert.match(await readFile(join(output, 'failed/junit.xml'), 'utf8'), /failure/);
});
test('CI CLI returns a failing exit code and machine-readable report for invalid projects', async () => {
  const output = await mkdtemp(join(tmpdir(), 'scout-ci-cli-'));
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, ['src/main.ts', 'ci', 'run', '--project', join(output, 'missing.json'), '--task', 'missing', '--output', join(output, 'report')], { encoding: 'utf8', env });
  assert.equal(child.status, 1); assert.equal(JSON.parse(child.stdout).gate.passed, false); assert.equal(JSON.parse(await readFile(join(output, 'report/report.json'), 'utf8')).gate.passed, false);
});
