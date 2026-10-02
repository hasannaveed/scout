import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scanRepository } from '../src/repository.ts';
import type { AnalysisPlan } from '../src/repository-analysis.ts';
import { generateNativeTests, approveNativeDraft, runNativeTests, detectFramework } from '../src/native-tests.ts';

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'scout-node-source-')), meta = await mkdtemp(join(tmpdir(), 'scout-node-tests-'));
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }));
  await writeFile(join(root, 'price.mjs'), 'export const total = (price, quantity) => price * quantity;');
  const snapshot = await scanRepository(root);
  const plan = { id: 'plan', root, repositoryFingerprint: snapshot.fingerprint, recommendations: [{ id: 'total', kind: 'unit', disposition: 'accepted', title: 'Calculate total' }], excerpts: [], answers: '' } as unknown as AnalysisPlan;
  const factory = (source: string, requirements: string[] = []) => async (_config: any, policy: any) => ({ metadata: { provider: 'fake' }, async close() {}, async request() { return policy.parse(JSON.stringify({ requirements, files: [{ name: 'total.test.mjs', source }] })); } });
  const code = `import test from 'node:test'; import assert from 'node:assert/strict'; import {total} from ${JSON.stringify(pathToFileURL(join(root, 'price.mjs')).href)}; test('total', () => assert.equal(total(9, 3), 27));`;
  return { root, meta, plan, factory, code };
}
test('Node generation requires exact code approval, runs genuine assertions, and rejects changed sources', async () => {
  const s = await setup();
  const draft = await generateNativeTests(s.meta, s.plan, ['total'], { provider: 'codex' }, { modelFactory: s.factory(s.code) });
  await assert.rejects(runNativeTests(s.meta, draft.id), /approve/);
  await assert.rejects(approveNativeDraft(s.meta, draft.id, 'stale'), /changed/);
  await approveNativeDraft(s.meta, draft.id, draft.digest);
  const result = await runNativeTests(s.meta, draft.id); assert.equal(result.status, 'passed'); assert.equal(result.counts.tests, 1);
  await writeFile(join(s.root, 'price.mjs'), 'export const total = () => 0;');
  await assert.rejects(runNativeTests(s.meta, draft.id), /source changed/);
});
test('native execution preserves assertion failures, stops runaway tests, and blocks missing prerequisites', async () => {
  const s = await setup();
  const failed = await generateNativeTests(s.meta, s.plan, ['total'], { provider: 'codex' }, { modelFactory: s.factory(s.code.replace('27)', '99)')) });
  await approveNativeDraft(s.meta, failed.id, failed.digest);
  assert.equal((await runNativeTests(s.meta, failed.id)).status, 'failed');
  const hung = await generateNativeTests(s.meta, s.plan, ['total'], { provider: 'codex' }, { modelFactory: s.factory(s.code + '\nsetInterval(() => {}, 1000);') });
  await approveNativeDraft(s.meta, hung.id, hung.digest);
  const timed = await runNativeTests(s.meta, hung.id, { timeoutMs: 100 }); assert.equal(timed.status, 'timed_out');
  assert.match(await readFile(join(s.meta, 'native-runs', timed.runId, 'junit.xml'), 'utf8'), /failures="1"/);
  const blocked = await generateNativeTests(s.meta, s.plan, ['total'], { provider: 'codex' }, { modelFactory: s.factory(s.code, ['Need reset endpoint']) });
  await assert.rejects(approveNativeDraft(s.meta, blocked.id, blocked.digest), /requirements/);
  await writeFile(join(s.root, 'package.json'), JSON.stringify({ devDependencies: { vitest: '*' } }));
  assert.deepEqual((await detectFramework(s.root)).supported, false);
});
