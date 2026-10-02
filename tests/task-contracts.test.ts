import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initProject } from '../src/init.ts';
import { loadProject } from '../src/project.ts';
import { loadCatalog, taskDigest, approveTask } from '../src/catalog.ts';
import { connectionState, saveConnection, parseConnection, createAdapter } from '../src/connection.ts';
import { completeTaskContract, assertConnectionContract } from '../src/task-contracts.ts';

test('browser contract completion requires explicit inputs and outcomes and binds approval to verification rules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-contract-')), path = await initProject(join(root, 'project'));
  const project = await loadProject(path); await mkdir(join(project.artifacts, '.review'), { recursive: true });
  const t = (await loadCatalog(project.catalog)).tasks[0];
  const c = parseConnection({ version: 1, baseUrl: 'http://127.0.0.1:1', allowedOrigins: [], roles: { guest: {} }, isolation: 'read-only', setup: [], cleanup: [], checks: {} });
  await saveConnection(path, c, (await connectionState(path)).digest);
  assert.throws(() => assertConnectionContract(t, c), /map outcome/);
  const input = { id: t.id, digest: taskDigest(t), data: { query: 'boots' }, role: 'guest', startPath: '/search', resolution: 'Public search; no data changes.', outcomes: { outcome: { path: '/api/search', field: 'count', equals: 1 } } };
  await assert.rejects(completeTaskContract(path, { ...input, resolution: '' }), /prerequisites/);
  const { task } = await completeTaskContract(path, input);
  assert.equal(task.status, 'needs_review'); assert.equal(task.approval, undefined); assert.equal(task.setup.unresolvedAssumptions instanceof Array, true);
  const connection = parseConnection((await loadProject(path)).adapter.options.connection);
  assert.doesNotThrow(() => assertConnectionContract(task, connection));
  await assert.rejects(completeTaskContract(path, input), /changed/);
  connection.checks[`${t.id}/outcome`].equals = 99;
  assert.throws(() => assertConnectionContract(approveTask(task), connection), /changed|revision/);
  await assert.rejects(createAdapter({ connection, directory: root }).prepare({ task: approveTask(task), attemptId: 'test', signal: new AbortController().signal, deferCleanup() {} }), /changed|review/i);
});
