import type { Scenario } from '../fixture/server.ts';
import { createAdapter, fixtureTask } from '../fixture/adapter.ts';
import type { CodexConfig } from './agent.ts';
import { runTask } from './runner.ts';
import type { ScriptedDriver } from './runner.ts';

export type { Decision } from './agent.ts';
export type { ScriptedDriver } from './runner.ts';

// Compatibility entrypoint for the fixture commands and infrastructure tests.
export function runFixture(options: {
  scenario: Scenario | 'unavailable'; driver?: ScriptedDriver; agent?: CodexConfig; artifacts: string;
  maxActions: number; timeoutMs: number; retainVideo: 'all' | 'failures'; signal?: AbortSignal;
}) {
  return runTask({ ...options, task: fixtureTask(options.scenario), adapter: createAdapter() });
}
