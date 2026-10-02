import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceChanges, mergeAnalysis } from '../src/incremental-analysis.ts';
import { scanRepository, readExcerpt } from '../src/repository.ts';
import type { AnalysisPlan } from '../src/repository-analysis.ts';
import { catalogProposals } from '../src/catalog-proposals.ts';
import { approveTask } from '../src/catalog.ts';

test('incremental analysis traces reverse imports and preserves unchanged review decisions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-incremental-'));
  await writeFile(join(root, 'price.ts'), 'export const price = 1;');
  await writeFile(join(root, 'checkout.ts'), "import { price } from './price.ts'; export const total = price;");
  await writeFile(join(root, 'search.ts'), 'export const search = true;');
  const before = await scanRepository(root), price = before.files.find(f => f.file === 'price.ts')!, search = before.files.find(f => f.file === 'search.ts')!;
  const rec = (id: string, sourceId: string) => ({ id, title: id, goal: id, kind: 'browser', priority: 'high', category: 'flow', rationale: 'Evidence', roles: [], preconditions: [], steps: ['Do it'], checks: ['Persists'], effects: [], assumptions: [], references: [{ sourceId, line: 1 }], disposition: 'accepted' });
  const old = { id: 'old', root, repositoryFingerprint: before.fingerprint, recommendations: [rec('price', price.id), rec('search', search.id)], excerpts: [await readExcerpt(before, price.id, 1), await readExcerpt(before, search.id, 1)], components: [], questions: [], limitations: [] } as unknown as AnalysisPlan;
  await writeFile(join(root, 'price.ts'), 'export const price = 2;');
  const after = await scanRepository(root), changes = sourceChanges(before, after);
  assert.equal(changes.mode, 'incremental'); assert.equal(changes.affected.length, 2); assert.ok(!changes.affected.includes(search.id));
  const updated = { ...old, recommendations: [old.recommendations[0]], excerpts: [await readExcerpt(after, price.id, 1)], repositoryFingerprint: after.fingerprint };
  const merged = mergeAnalysis(old, updated, after, changes.affected);
  assert.equal(merged.plan.recommendations.find(r => r.id === 'search')?.disposition, 'accepted');
  assert.equal(merged.plan.recommendations.find(r => r.id === 'price')?.disposition, 'pending');
  assert.deepEqual(merged.changes.changed, ['price']);
  await writeFile(join(root, 'schema.sql'), 'CREATE TABLE orders(id integer);');
  assert.equal(sourceChanges(after, await scanRepository(root)).mode, 'full');
});
test('catalog proposals preserve reviewer-authored contracts and invalidate changed evidence approvals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-proposals-')); await writeFile(join(root, 'form.ts'), 'export const form = true;');
  const snapshot = await scanRepository(root), f = snapshot.files[0];
  const plan = { root, repositoryFingerprint: snapshot.fingerprint, recommendations: [{ id: 'flow', title: 'New wording', goal: 'Proposed goal', kind: 'browser', disposition: 'accepted', preconditions: [], assumptions: [], roles: [], effects: [], checks: ['Saved'], references: [{ sourceId: f.id, line: 1 }] }] } as unknown as AnalysisPlan;
  const draft = catalogProposals(plan, snapshot, { version: 1, tasks: [], suites: [] })[0].task;
  const approved = approveTask({ ...draft, goal: 'Reviewer customized goal', data: { quantity: 2 }, sources: [{ file: f.file, line: 1, fingerprint: 'a'.repeat(64) }] });
  const proposal = catalogProposals(plan, snapshot, { version: 1, tasks: [approved], suites: [] })[0];
  assert.equal(proposal.task.goal, approved.goal); assert.deepEqual(proposal.task.data, approved.data); assert.equal(proposal.task.approval, undefined); assert.equal(approved.status, 'approved');
});
