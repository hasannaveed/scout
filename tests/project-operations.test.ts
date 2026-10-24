import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fixtureTask } from '../fixture/adapter.ts';
import { loadCatalog, taskDigest } from '../src/catalog.ts';
import { saveTaskRevision } from '../src/project-operations.ts';

test('shared edits reject stale revisions and invalidate approval without losing other tasks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-operations-')), projectPath = join(root, 'project.json');
  await mkdir(join(root, 'artifacts', '.review'), { recursive: true });
  const first = fixtureTask('success'), second = fixtureTask('false-success');
  await writeFile(join(root, 'catalog.json'), JSON.stringify({ version: 1, tasks: [first, second], suites: [] }));
  await writeFile(projectPath, JSON.stringify({ version: 1, name: 'Shared operations', catalog: './catalog.json', adapter: { module: resolve('fixture/adapter.ts'), options: {} }, agent: { provider: 'codex' }, maxActions: 12, timeoutMs: 30000, retainVideo: 'all', artifacts: './artifacts' }));
  await assert.rejects(saveTaskRevision(projectPath, { task: { ...first, goal: 'Changed goal' }, digest: 'stale' }), /changed/i);
  const { task } = await saveTaskRevision(projectPath, { task: { ...first, goal: 'Changed goal' }, digest: taskDigest(first) });
  assert.equal(task.status, 'needs_review'); assert.equal(task.approval, undefined);
  await assert.rejects(saveTaskRevision(projectPath, { id: first.id, digest: taskDigest(first) }, true), /changed/i);
  const approved = await saveTaskRevision(projectPath, { id: task.id, digest: taskDigest(task) }, true);
  assert.equal(approved.task.approval?.digest, taskDigest(task));
  assert.deepEqual((await loadCatalog(join(root, 'catalog.json'))).tasks[1], second);
});
