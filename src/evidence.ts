import { appendFile, mkdir } from 'node:fs/promises';
import { writeJsonAtomic } from './storage.ts';
import { writeFile } from 'node:fs/promises';
import { maskScreenshot } from './media.ts';
import type { Mask } from './execution.ts';
import { join } from 'node:path';
import type { Page } from 'playwright';

export type Phase = 'setup' | 'agent' | 'verifier' | 'cleanup';
export type EvidenceEvent = {
  id: number; attemptId: string; timestamp: string; elapsedMs: number;
  phase: Phase; type: string; detail: Record<string, unknown>; screenshot?: string;
};

export class Evidence {
  readonly events: EvidenceEvent[] = [];
  readonly failures: string[] = [];
  phase: Phase = 'setup';
  readonly start = performance.now();
  #writes: Promise<unknown> = Promise.resolve();
  #captures = 0;
  readonly directory: string;
  readonly attemptId: string;
  masks: Mask[] = [];
  constructor(directory: string, attemptId: string) { this.directory = directory; this.attemptId = attemptId; }
  async init() { await mkdir(join(this.directory, 'screenshots'), { recursive: true }); }
  event(type: string, detail: Record<string, unknown> = {}, screenshot?: string) {
    const event: EvidenceEvent = { id: this.events.length + 1, attemptId: this.attemptId,
      timestamp: new Date().toISOString(), elapsedMs: Math.round(performance.now() - this.start),
      phase: this.phase, type, detail, ...(screenshot ? { screenshot } : {}) };
    this.events.push(event);
    this.#writes = this.#writes.then(() => appendFile(join(this.directory, 'events.jsonl'), `${JSON.stringify(event)}\n`))
      .catch(() => { this.failures.push('Could not persist event log.'); });
    return event;
  }
  async capture(page: Page, type: string, detail: Record<string, unknown> = {}) {
    const file = `screenshots/${String(++this.#captures).padStart(5, '0')}-${type}.png`;
    try {
      const bytes = await maskScreenshot(await page.screenshot({ timeout: 5000 }), this.masks);
      await writeFile(join(this.directory, file), bytes);
      this.event(type, detail, file);
      return bytes;
    } catch {
      this.failures.push(`Screenshot unavailable: ${type}.`);
      this.event('evidence-error', { operation: type });
      return null;
    }
  }
  async save(name: string, data: unknown) {
    await writeJsonAtomic(join(this.directory, name), data);
  }
  async flush() { await this.#writes; }
}

export function safeUrl(raw: string) {
  try { const url = new URL(raw); return `${url.origin}${url.pathname}`; }
  catch { return '[unavailable URL]'; }
}
