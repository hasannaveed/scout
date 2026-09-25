import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright';
import { Evidence, safeUrl } from './evidence.ts';
import { defaultExecution } from './execution.ts';
import type { BrowserProfile } from './execution.ts';

export type Action =
  | { type: 'click' | 'doubleClick'; x: number; y: number }
  | { type: 'type'; text: string }
  | { type: 'key'; key: string }
  | { type: 'scroll'; deltaY: number }
  | { type: 'back' | 'forward' | 'reload' | 'observe' };
export type Observation = { screenshot: string; url: string; error?: string; viewport?: { width: number; height: number } };
const allowedKeys = ['Tab', 'Shift+Tab', 'Enter', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Space'];

export function validateAction(value: unknown): Action {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Action must be an object.');
  const action = value as Record<string, unknown>;
  const keys: Record<string, string[]> = {
    click: ['type', 'x', 'y'], doubleClick: ['type', 'x', 'y'], type: ['type', 'text'], key: ['type', 'key'], scroll: ['type', 'deltaY'],
    back: ['type'], forward: ['type'], reload: ['type'], observe: ['type'],
  };
  if (typeof action.type !== 'string' || !Object.hasOwn(keys, action.type)
    || Object.keys(action).some(key => !keys[action.type as string].includes(key))) throw new Error('Unsupported browser action or fields.');
  if (['click', 'doubleClick'].includes(String(action.type)) && (![action.x, action.y].every(n => typeof n === 'number' && Number.isFinite(n)))) throw new Error('Click requires finite coordinates.');
  if (action.type === 'type' && (typeof action.text !== 'string' || action.text.length > 4000)) throw new Error('Text must contain at most 4000 characters.');
  if (action.type === 'key' && !allowedKeys.includes(action.key as string)) throw new Error('Key is not allowed.');
  if (action.type === 'scroll' && (typeof action.deltaY !== 'number' || !Number.isFinite(action.deltaY) || Math.abs(action.deltaY) > 1000)) throw new Error('Scroll must be within 1000 pixels.');
  return action as Action;
}

// This object stays in the trusted coordinator. A provider receives only serialized
// observations and the action schema, never this object, Playwright, or the filesystem.
export class BrowserSession {
  #context: BrowserContext;
  #page: Page;
  #evidence: Evidence;
  #closed = false;
  #actions = 0;
  #deadline: number;
  #maxActions: number;
  #errorScreenshots: Promise<unknown> = Promise.resolve();
  videoStartMs: number;
  private constructor(context: BrowserContext, page: Page, evidence: Evidence, options: { maxActions: number; timeoutMs: number }, videoStartMs: number) {
    this.#context = context; this.#page = page; this.#evidence = evidence;
    this.#maxActions = options.maxActions; this.#deadline = performance.now() + options.timeoutMs;
    this.videoStartMs = videoStartMs;
  }
  static async create(browser: Browser, url: string, evidence: Evidence, options: {
    maxActions: number; timeoutMs: number; allowedOrigins?: string[]; storageState?: BrowserContextOptions['storageState'];
    profile?: BrowserProfile;
  }) {
    const origins = new Set([new URL(url).origin, ...(options.allowedOrigins ?? [])]);
    for (const origin of origins) {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) throw new Error('Allowed origins must be exact HTTP(S) origins without paths or credentials.');
    }
    const profile = options.profile ?? defaultExecution.browser;
    const viewport = { width: profile.width, height: profile.height };
    const context = await browser.newContext({ viewport, locale: profile.locale, timezoneId: profile.timezoneId, colorScheme: profile.colorScheme,
      storageState: options.storageState,
      recordVideo: { dir: `${evidence.directory}/${profile.masks.length ? '.private-video' : 'video'}`, size: viewport },
      serviceWorkers: 'block', acceptDownloads: false });
    await context.route('**/*', async route => {
      if (!origins.has(new URL(route.request().url()).origin)) {
        evidence.event('policy-block', { reason: 'Origin outside configured website.', url: safeUrl(route.request().url()) });
        await route.abort('blockedbyclient');
      } else await route.continue();
    });
    await context.routeWebSocket('**/*', socket => {
      const origin = new URL(socket.url());
      origin.protocol = origin.protocol === 'wss:' ? 'https:' : 'http:';
      if (origins.has(origin.origin)) socket.connectToServer();
      else { evidence.event('policy-block', { reason: 'WebSocket origin outside configured website.', url: safeUrl(socket.url()) }); socket.close(); }
    });
    const videoStartMs = performance.now() - evidence.start;
    const page = await context.newPage();
    page.setDefaultTimeout(2500);
    const session = new BrowserSession(context, page, evidence, options, videoStartMs);
    const recordError = (type: string, detail: Record<string, unknown>) => {
      const event = evidence.event(type, detail);
      session.#errorScreenshots = session.#errorScreenshots.then(() => evidence.capture(page, 'browser-error', { eventId: event.id }));
    };
    context.on('page', popup => { evidence.event('policy-block', { reason: 'Additional pages are not supported in Stage 1.' }); void popup.close(); });
    page.on('dialog', dialog => { evidence.event('dialog', { kind: dialog.type() }); void dialog.dismiss(); });
    page.on('console', message => {
      if (message.type() === 'error') recordError('console-error', { message: message.text().slice(0, 1000) });
    });
    page.on('pageerror', error => recordError('page-error', { message: error.message.slice(0, 1000) }));
    page.on('requestfailed', request => recordError('request-failed', { url: safeUrl(request.url()), method: request.method(), failure: request.failure()?.errorText }));
    page.on('response', response => {
      const request = response.request();
      // Record response metadata, not payloads, for task-specific error attribution.
      evidence.event('response', { url: safeUrl(response.url()), method: request.method(), status: response.status() });
    });
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10000 });
      await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
    }
    catch (error) { await session.close(); throw error; }
    return session;
  }
  async observe(): Promise<Observation> {
    if (this.#closed) throw new Error('Browser session is closed.');
    const bytes = await this.#evidence.capture(this.#page, 'observation');
    if (!bytes) throw new Error('Screenshot observation unavailable.');
    return { screenshot: bytes.toString('base64'), url: safeUrl(this.#page.url()), ...this.#viewportInfo() };
  }
  #viewportInfo() { const viewport = this.#page.viewportSize()!; return viewport.width === 1100 && viewport.height === 760 ? {} : { viewport }; }
  beginTask(timeoutMs: number) {
    this.#deadline = performance.now() + timeoutMs;
  }
  async act(input: unknown): Promise<Observation> {
    if (this.#closed) throw new Error('Browser session is closed.');
    if (performance.now() >= this.#deadline || this.#actions >= this.#maxActions) throw new Error('Task action/time budget exhausted.');
    this.#actions++;
    let action: Action;
    try { action = validateAction(input); }
    catch {
      const error = 'Unsupported browser action or invalid action fields.';
      this.#evidence.event('policy-block', { reason: error });
      const observation = await this.observe();
      return { ...observation, error };
    }
    const targetDescription = await this.#page.evaluate(action => {
      const element = action.type === 'click' || action.type === 'doubleClick' ? document.elementFromPoint(action.x, action.y) : document.activeElement;
      if (!(element instanceof HTMLElement) || !element.checkVisibility()) return '';
      const label = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.labels?.[0]?.textContent : element.closest('button,a')?.textContent;
      return (label ?? element.getAttribute('aria-label') ?? '').trim().slice(0, 80);
    }, action);
    const detail = action.type === 'type' ? { type: action.type, characters: action.text.length, targetDescription } : { ...action, targetDescription };
    await this.#evidence.capture(this.#page, 'before-action', detail);
    let error: string | undefined;
    try {
      switch (action.type) {
        case 'click': case 'doubleClick': {
          const viewport = this.#page.viewportSize()!;
          if (action.x < 0 || action.y < 0 || action.x >= viewport.width || action.y >= viewport.height) throw new Error('Click lies outside the viewport.');
          const actionable = await this.#page.evaluate(({ x, y }) => {
            const node = document.elementFromPoint(x, y);
            if (!node || node.closest('[inert], [disabled], [aria-disabled="true"]')) return false;
            return true;
          }, { x: action.x, y: action.y });
          if (!actionable) throw new Error('Target is disabled or unavailable.');
          if (action.type === 'doubleClick') await this.#page.mouse.dblclick(action.x, action.y);
          else await this.#page.mouse.click(action.x, action.y);
          break;
        }
        case 'type': {
          const editable = await this.#page.evaluate(() => {
            const element = document.activeElement;
            if (!(element instanceof HTMLElement) || !element.checkVisibility() || element.closest('[inert], [disabled]')) return false;
            return (element instanceof HTMLInputElement && !element.readOnly && !['hidden', 'file', 'button', 'submit', 'checkbox', 'radio'].includes(element.type))
              || (element instanceof HTMLTextAreaElement && !element.readOnly) || element.isContentEditable;
          });
          if (!editable) throw new Error('Focus a visible editable control before typing.');
          await this.#page.keyboard.insertText(action.text); break;
        }
        case 'key': await this.#page.keyboard.press(action.key); break;
        case 'scroll': { const size = this.#page.viewportSize()!; await this.#page.mouse.move(Math.max(1, size.width - 30), Math.max(1, size.height - 50)); await this.#page.mouse.wheel(0, action.deltaY); break; }
        case 'back': await this.#page.goBack({ waitUntil: 'domcontentloaded' }); break;
        case 'forward': await this.#page.goForward({ waitUntil: 'domcontentloaded' }); break;
        case 'reload': await this.#page.reload({ waitUntil: 'domcontentloaded' }); break;
        case 'observe': break;
      }
      // Give rendered UI a bounded opportunity to settle, without making this a completion check.
      await this.#page.waitForLoadState('networkidle', { timeout: 1000 }).catch(() => {});
      this.#evidence.event('action', { ...detail, status: 'performed' });
    } catch (failure) {
      error = failure instanceof Error ? failure.message.split('\n')[0] : 'Browser action failed.';
      this.#evidence.event('action', { ...detail, status: 'rejected', error });
    }
    const bytes = await this.#evidence.capture(this.#page, error ? 'action-error' : 'after-action', detail);
    if (!bytes) throw new Error('Screenshot observation unavailable.');
    return { screenshot: bytes.toString('base64'), url: safeUrl(this.#page.url()), ...this.#viewportInfo(), ...(error ? { error } : {}) };
  }
  // Only the independent verifier can receive the Playwright page.
  async verify<T>(check: (page: Page) => Promise<T>): Promise<T> {
    await this.#errorScreenshots;
    this.#evidence.phase = 'verifier';
    await this.#evidence.capture(this.#page, 'verification-start');
    try { return await check(this.#page); }
    finally { await this.#evidence.capture(this.#page, 'verification-final'); }
  }
  async close() {
    if (this.#closed) return;
    this.#closed = true;
    await this.#errorScreenshots;
    await this.#context.close();
    return this.#page.video()?.path();
  }
}
