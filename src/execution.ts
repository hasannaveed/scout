import { onlyKeys, record } from './catalog.ts';
import type { AgentMetadata } from './agent.ts';

export type Mask = { x: number; y: number; width: number; height: number };
export type BrowserProfile = { width: number; height: number; locale: string; timezoneId: string; colorScheme: 'light' | 'dark'; masks: Mask[] };
export type ExecutionSettings = {
  browser: BrowserProfile; maxTokens?: number;
  pricing?: { inputPerMillion: number; cachedInputPerMillion: number; outputPerMillion: number; currency: string };
  concurrency: number; retries: number; setupTimeoutMs: number; verificationTimeoutMs: number; cleanupTimeoutMs: number;
  accounts: string[];
};
export const defaultExecution: ExecutionSettings = { browser: { width: 1100, height: 760, locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light', masks: [] }, concurrency: 1, retries: 0, setupTimeoutMs: 60000, verificationTimeoutMs: 30000, cleanupTimeoutMs: 15000, accounts: [] };
function integer(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || Number(value) < min || Number(value) > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return Number(value);
}
export function parseExecution(input: unknown = {}): ExecutionSettings {
  const value = record(input, 'Execution settings');
  onlyKeys(value, ['browser', 'maxTokens', 'pricing', 'concurrency', 'retries', 'setupTimeoutMs', 'verificationTimeoutMs', 'cleanupTimeoutMs', 'accounts'], 'Execution settings');
  const browser = record(value.browser ?? {}, 'Browser profile');
  onlyKeys(browser, ['width', 'height', 'locale', 'timezoneId', 'colorScheme', 'masks'], 'Browser profile');
  const profile = { ...defaultExecution.browser, ...browser } as BrowserProfile;
  profile.width = integer(profile.width, 'Viewport width', 320, 2560); profile.height = integer(profile.height, 'Viewport height', 320, 1600);
  if (typeof profile.locale !== 'string' || typeof profile.timezoneId !== 'string') throw new Error('Locale and timezone must be strings.');
  try { new Intl.DateTimeFormat(profile.locale, { timeZone: profile.timezoneId }).format(); } catch { throw new Error('Use a valid locale and IANA timezone.'); }
  if (!['light', 'dark'].includes(profile.colorScheme)) throw new Error('Color scheme must be light or dark.');
  if (!Array.isArray(profile.masks) || profile.masks.length > 20) throw new Error('Use at most 20 viewport masks.');
  profile.masks = profile.masks.map(item => { const m = record(item, 'Mask'); onlyKeys(m, ['x', 'y', 'width', 'height'], 'Mask');
    const result = { x: integer(m.x, 'Mask x', 0, profile.width - 1), y: integer(m.y, 'Mask y', 0, profile.height - 1), width: integer(m.width, 'Mask width', 1, profile.width), height: integer(m.height, 'Mask height', 1, profile.height) };
    if (result.x + result.width > profile.width || result.y + result.height > profile.height) throw new Error('A mask must fit inside the viewport.'); return result;
  });
  const result: ExecutionSettings = { browser: profile,
    concurrency: integer(value.concurrency ?? 1, 'Concurrency', 1, 8), retries: integer(value.retries ?? 0, 'Retries', 0, 3),
    setupTimeoutMs: integer(value.setupTimeoutMs ?? 60000, 'Setup timeout', 1000, 3600000),
    verificationTimeoutMs: integer(value.verificationTimeoutMs ?? 30000, 'Verification timeout', 1000, 3600000),
    cleanupTimeoutMs: integer(value.cleanupTimeoutMs ?? 15000, 'Cleanup timeout', 1000, 3600000), accounts: [] };
  if (value.maxTokens !== undefined) result.maxTokens = integer(value.maxTokens, 'Token limit', 1, 100000000);
  if (value.pricing !== undefined) {
    const p = record(value.pricing, 'Pricing'); onlyKeys(p, ['inputPerMillion', 'cachedInputPerMillion', 'outputPerMillion', 'currency'], 'Pricing');
    for (const key of ['inputPerMillion', 'cachedInputPerMillion', 'outputPerMillion']) if (typeof p[key] !== 'number' || !Number.isFinite(p[key]) || Number(p[key]) < 0) throw new Error('Prices must be finite nonnegative amounts per million tokens.');
    if (typeof p.currency !== 'string' || !/^[A-Z]{3}$/.test(p.currency)) throw new Error('Use a three-letter currency code.');
    result.pricing = p as ExecutionSettings['pricing'];
  }
  if (value.accounts !== undefined) {
    if (!Array.isArray(value.accounts) || value.accounts.some(a => typeof a !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(a)) || new Set(value.accounts).size !== value.accounts.length) throw new Error('Account references must be unique simple identifiers, not credentials.');
    result.accounts = value.accounts as string[];
  }
  return result;
}
export function usage(metadata: AgentMetadata | undefined, execution: ExecutionSettings) {
  if (!metadata || ![metadata.inputTokens, metadata.outputTokens, metadata.cachedInputTokens ?? 0].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return { available: false as const };
  if (metadata.inputTokens === undefined || metadata.outputTokens === undefined) return { available: false as const };
  const input = metadata.inputTokens, output = metadata.outputTokens, cached = Math.min(input, metadata.cachedInputTokens ?? 0);
  const p = execution.pricing;
  return { available: true as const, inputTokens: input, cachedInputTokens: cached, outputTokens: output, totalTokens: input + output,
    ...(p ? { estimatedCost: ((input - cached) * p.inputPerMillion + cached * p.cachedInputPerMillion + output * p.outputPerMillion) / 1000000, currency: p.currency, rates: p } : {}) };
}
