import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initProject } from '../src/init.ts';
import { ensureWorkbench, startWorkbench, requestWorkbench } from '../src/workbench.ts';

test('CLI locates the same coordinator, rejects stale project requests and releases its claim', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-workbench-')), projectPath = await initProject(join(root, 'project'));
  const server = await startWorkbench({ projectPath, port: 0 });
  try {
    const found = await ensureWorkbench(projectPath);
    assert.equal(found.url, server.url);
    await assert.rejects(startWorkbench({ projectPath, port: 0 }), /already|starting/i);
    const state = await requestWorkbench(found, 'state');
    assert.equal(state.library.current, projectPath);
    const response = await fetch(found.url + '/api/tasks/save', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Review-Token': state.token, 'X-Scout-Project': '/wrong/project.json' }, body: '{}' });
    assert.equal(response.status, 409);
  } finally { await server.close(); }
  const again = await startWorkbench({ projectPath, port: 0 }); await again.close();
});

test('workbench project switching moves the coordinator registration and protects old clients', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout-workbench-switch-'));
  const first = await initProject(join(root, 'first')), second = await initProject(join(root, 'second'));
  const server = await startWorkbench({ projectPath: first, port: 0 });
  try {
    const original = await ensureWorkbench(first);
    await requestWorkbench(original, 'projects/open', { path: second });
    const switched = await ensureWorkbench(second); assert.equal(switched.url, server.url);
    await assert.rejects(requestWorkbench(original, 'tasks/save', {}), /changed projects/);
    const state = await requestWorkbench(switched, 'state'); assert.equal(state.library.current, second);
  } finally { await server.close(); }
});
