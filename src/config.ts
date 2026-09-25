import { readFile } from 'node:fs/promises';
import { isScenario } from '../fixture/server.ts';
import type { Scenario } from '../fixture/server.ts';
import { parseAgentConfig } from './agent.ts';
import type { CodexConfig } from './agent.ts';

export type RunConfig = { agent: CodexConfig; scenario: Scenario | 'unavailable'; maxActions: number; timeoutMs: number; retainVideo: 'all' | 'failures'; artifacts: string };
export async function loadRunConfig(path: string): Promise<RunConfig> {
  const value = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Run configuration must be an object.');
  if (Object.keys(value).some(key => !['agent', 'scenario', 'maxActions', 'timeoutMs', 'retainVideo', 'artifacts'].includes(key))) throw new Error('Unknown run configuration field.');
  if (typeof value.scenario !== 'string' || (!isScenario(value.scenario) && value.scenario !== 'unavailable')) throw new Error('Choose a supported fixture scenario.');
  if (!Number.isInteger(value.maxActions) || Number(value.maxActions) < 1 || !Number.isInteger(value.timeoutMs) || Number(value.timeoutMs) < 1) throw new Error('Provide positive integer maxActions and timeoutMs.');
  if (!['all', 'failures'].includes(value.retainVideo as string)) throw new Error('Choose retainVideo: all or failures.');
  if (typeof value.artifacts !== 'string' || !value.artifacts.trim()) throw new Error('Provide an artifacts directory.');
  return { ...value, agent: parseAgentConfig(value.agent) } as RunConfig;
}
