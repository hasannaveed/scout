import type { Action, Observation } from './browser.ts';
import type { Json } from './catalog.ts';

export type AgentInput = {
  brief: { goal: string; startUrl: string; data: Record<string, Json> };
  observation: Observation;
};
export type Decision = Action | { type: 'finish'; claim: 'completed' | 'stuck' };
export type AgentMetadata = { provider: string; model?: string; reasoningEffort?: string; version?: string; inputTokens?: number; cachedInputTokens?: number; outputTokens?: number };
export type Agent = {
  metadata: AgentMetadata;
  decide(input: AgentInput, signal?: AbortSignal): Promise<Decision>;
  close(): Promise<void>;
};
export type CodexConfig = {
  provider: 'codex';
  executable?: string;
  model?: string;
  reasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
};

export function parseAgentConfig(value: unknown): CodexConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('agent must be a configuration object.');
  const config = value as Record<string, unknown>;
  if (config.provider !== 'codex') throw new Error('Supported agent provider: codex. Other providers are not implemented yet.');
  if (Object.keys(config).some(key => !['provider', 'executable', 'model', 'reasoningEffort'].includes(key))) throw new Error('Unknown agent configuration field.');
  for (const key of ['executable', 'model', 'reasoningEffort']) {
    if (config[key] !== undefined && (typeof config[key] !== 'string' || !config[key].trim() || /[\r\n\0]/.test(config[key]))) throw new Error(`agent.${key} must be a nonempty single-line string.`);
  }
  if (config.reasoningEffort && !['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(config.reasoningEffort as string)) throw new Error('Unsupported reasoning effort.');
  return config as CodexConfig;
}
