import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AppAdapter } from './adapter.ts';
import { parseAgentConfig } from './agent.ts';
import type { CodexConfig } from './agent.ts';
import { nonempty, onlyKeys, record } from './catalog.ts';
import { parseExecution } from './execution.ts';
import type { ExecutionSettings } from './execution.ts';

export type Project = {
  version: 1; name: string; catalog: string; sourceRoot?: string; adapter: { module: string; options: Record<string, unknown>; parallelSafe?: boolean };
  execution: ExecutionSettings;
  agent: CodexConfig; maxActions: number; timeoutMs: number; retainVideo: 'all' | 'failures'; artifacts: string;
};
export async function loadProject(path: string): Promise<Project> {
  const value = record(JSON.parse(await readFile(path, 'utf8')), 'Project');
  onlyKeys(value, ['version', 'name', 'catalog', 'adapter', 'agent', 'maxActions', 'timeoutMs', 'retainVideo', 'artifacts', 'execution', 'sourceRoot'], 'Project');
  if (value.version !== 1) throw new Error('Project version must be 1.');
  const adapter = record(value.adapter, 'Project adapter'); onlyKeys(adapter, ['module', 'options', 'parallelSafe'], 'Project adapter');
  if (adapter.parallelSafe !== undefined && typeof adapter.parallelSafe !== 'boolean') throw new Error('parallelSafe must be boolean.');
  record(adapter.options, 'Adapter options');
  if (!Number.isInteger(value.maxActions) || Number(value.maxActions) < 1 || !Number.isInteger(value.timeoutMs) || Number(value.timeoutMs) < 1) throw new Error('Project needs positive integer maxActions and timeoutMs.');
  if (!['all', 'failures'].includes(String(value.retainVideo))) throw new Error('Project retainVideo must be all or failures.');
  const base = dirname(resolve(path));
  return { version: 1, name: nonempty(value.name, 'Project name'),
    catalog: resolve(base, nonempty(value.catalog, 'Catalog path')),
    ...(value.sourceRoot === undefined ? {} : { sourceRoot: resolve(base, nonempty(value.sourceRoot, 'Source root')) }),
    adapter: { module: resolve(base, nonempty(adapter.module, 'Adapter module')), options: adapter.options as Record<string, unknown>, parallelSafe: adapter.parallelSafe as boolean | undefined },
    execution: parseExecution(value.execution),
    agent: parseAgentConfig(value.agent), maxActions: Number(value.maxActions), timeoutMs: Number(value.timeoutMs),
    retainVideo: value.retainVideo as Project['retainVideo'], artifacts: resolve(base, nonempty(value.artifacts, 'Artifacts path')),
  };
}

export async function loadAdapter(project: Project): Promise<AppAdapter> {
  // The explicit project file names a trusted local module. Task catalog content
  // and future discovery suggestions cannot select or execute adapter modules.
  const source = await readFile(project.adapter.module);
  const module = await import(pathToFileURL(project.adapter.module).href);
  if (typeof module.createAdapter !== 'function') throw new Error('Adapter module must export createAdapter(options).');
  const adapter: unknown = await module.createAdapter(structuredClone(project.adapter.options));
  const value = record(adapter, 'Adapter');
  if (typeof value.id !== 'string' || !value.id || typeof value.prepare !== 'function') throw new Error('Adapter must provide id and prepare(context).');
  return { id: value.id, revision: createHash('sha256').update(source).digest('hex'),
    prepare: (adapter as AppAdapter).prepare.bind(adapter),
  };
}

// The coordinator never imports an adapter module; production attempts load it in a bounded worker.
export function workerAdapter(project: Project): AppAdapter {
  return { id: project.adapter.module, async prepare() { throw new Error('This adapter must execute in its worker process.'); } };
}
