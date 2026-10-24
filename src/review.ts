import { createReviewJobs } from './review-jobs.ts';
import { createServer } from 'node:http';
import { RevisionConflict, revisionDigest, saveTaskRevision } from './project-operations.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { access, appendFile, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { approveTask, assertApproved, loadCatalog, parseCatalog, parseTask, saveCatalog, selectTasks, taskDigest } from './catalog.ts';
import { workerAdapter, loadProject } from './project.ts';
import { runSuite } from './suite.ts';
import { checkCodexSetup } from './codex.ts';
import { containedFile, history, readJson } from './history.ts';
import { discover } from './discovery.ts';
import { recoverInterrupted } from './recovery.ts';
import { writeJsonAtomic } from './storage.ts';
import { evidenceBundle } from './bundle.ts';
import { sourceImpact } from './impact.ts';
import { analyzeUX } from './ux.ts';
import { parseExecution } from './execution.ts';
import { modelDiscovery } from './model-discovery.ts';
import { loadScopes, parseScope, resolveScope, runExploration, scopeDigest } from './exploration.ts';
import { createSchedule, readSchedules, tickSchedules, scheduleTasks } from './schedules.ts';
import { listLeases, releaseInspectedLease } from './leases.ts';
import { retentionPreview, deleteReviewedEvidence } from './retention.ts';
import type { RetentionEntry } from './retention.ts';
import { createClip } from './media.ts';
import { createProjectLibrary } from './project-library.ts';
import { catalogProposals } from './catalog-proposals.ts';
import { assertConnectionContract, completeTaskContract, exerciseTaskConnection } from './task-contracts.ts';
import { detectFramework, generateNativeTests, approveNativeDraft, nativeState, runNativeTests } from './native-tests.ts';
import { connectionState, parseConnection, saveConnection, validateConnection } from './connection.ts';
import { createRepositoryReview } from './repository-review.ts';
import type { analyzeRepository } from './repository-analysis.ts';
import type { ScriptedDriver } from './runner.ts';

const webRoot = fileURLToPath(new URL('../review/', import.meta.url));
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.png': 'image/png', '.webm': 'video/webm', '.json': 'application/json', '.jsonl': 'text/plain' };
class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
async function body(request: IncomingMessage) {
  let data = '';
  for await (const chunk of request) { data += chunk; if (data.length > 200_000) throw new HttpError(413, 'Request is too large.'); }
  try { return JSON.parse(data || '{}'); } catch { throw new HttpError(400, 'Provide valid JSON.'); }
}
function send(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(data));
}
async function file(request: IncomingMessage, response: ServerResponse, path: string) {
  const { size } = await stat(path);
  const type = mime[extname(path)] ?? 'application/octet-stream';
  response.setHeader('Content-Type', type); response.setHeader('Accept-Ranges', 'bytes');
  const range = request.headers.range;
  let start = 0, end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end || start >= size) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
    response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  } else response.writeHead(200, { 'Content-Length': size });
  if (!size) { response.end(); return; }
  const stream = createReadStream(path, { start, end });
  stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response);
}

export async function startReview(options: { projectPath: string; port?: number; driverFactory?: () => ScriptedDriver; repositoryAnalyzer?: typeof analyzeRepository; suiteRunner?: typeof runSuite; onShutdown?: () => void; onProjectChange?: (path: string) => Promise<void> }) {
  let projectPath = resolve(options.projectPath);
  let driverFactory = options.driverFactory;
  const initial = await loadProject(projectPath);
  await mkdir(initial.artifacts, { recursive: true });
  let meta = join(initial.artifacts, '.review'); await mkdir(meta, { recursive: true });
  let jobs = await createReviewJobs(meta);
  let repository = await createRepositoryReview(meta, initial.sourceRoot ?? dirname(projectPath), options.repositoryAnalyzer);
  const library = await createProjectLibrary(join(meta, 'projects.json'), projectPath);
  let scopesPath = join(dirname(projectPath), 'scopes.json'), schedulesPath = join(meta, 'schedules.json');
  let schedulerBusy = false, shuttingDown = false, schedulerController: AbortController | undefined;
  let token = randomBytes(32).toString('hex');
  let origin = '';
  let active: { id: string; startedAt: string; selection: string; controller: AbortController; done: Promise<unknown> } | undefined;
  let lastJob: unknown;
  let deletionPreview: { token: string; entries: RetentionEntry[]; at: number } | undefined;
  let mutations: Promise<unknown> = Promise.resolve(); let mutationCount = 0;
  const exclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    mutationCount++; const next = mutations.then(operation, operation).finally(() => { mutationCount--; }); mutations = next.catch(() => {}); return next;
  };
  const annotations = async () => {
    try { return (await readFile(join(meta, 'annotations.jsonl'), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  };
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if (request.headers.host !== new URL(origin).host) throw new HttpError(403, 'Invalid host. Open the printed loopback URL.');
      const url = new URL(request.url ?? '/', origin);
      if (request.headers.origin && request.headers.origin !== origin) throw new HttpError(403, 'Cross-origin access is not allowed.');
      if (!['GET', 'HEAD'].includes(request.method ?? '') && request.headers['x-review-token'] !== token) throw new HttpError(403, 'Refresh the review application before making changes.');
      if (request.method === 'GET' && ['/', '/app.js', '/connection.js', '/native.js', '/projects.js', '/style.css', '/fonts/plex-sans-400.ttf', '/fonts/plex-sans-500.ttf', '/fonts/plex-sans-600.ttf', '/fonts/plex-sans-700.ttf', '/fonts/plex-mono-400.ttf'].includes(url.pathname)) {
        await file(request, response, join(webRoot, url.pathname === '/' ? 'index.html' : url.pathname.slice(1))); return;
      }
      if (request.method === 'GET' && url.pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
      if (request.headers['x-scout-project'] && request.headers['x-scout-project'] !== projectPath) throw new HttpError(409, 'Project changed. Reload before making changes.');
      if (request.method === 'GET' && url.pathname === '/api/identity') { send(response, 200, { version: 1, projectPath, pid: process.pid, token }); return; }
      const requestProjectPath = projectPath;
      const project = await loadProject(projectPath);
      if (request.method === 'GET' && url.pathname.startsWith('/artifacts/')) {
        const name = decodeURIComponent(url.pathname.slice('/artifacts/'.length));
        if (name.split('/').some(part => part.startsWith('.'))) throw new HttpError(404, 'Artifact not found.');
        const path = await containedFile(project.artifacts, name);
        // Static reports contain their own inline styling and seek controls.
        if (extname(path) === '.html') response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
        await file(request, response, path); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/jobs') { send(response, 200, { jobs: jobs.list() }); return; }
      if (request.method === 'GET' && url.pathname === '/api/state') {
        const catalog = await loadCatalog(project.catalog);
        const data = await history(project.artifacts);
        const impact = await sourceImpact(catalog, project.sourceRoot ?? dirname(projectPath));
        const tasks = catalog.tasks.map(task => { let executable = true; try { assertApproved(task); assertConnectionContract(task, project.adapter.options.connection); } catch { executable = false; }
          return { ...task, digest: taskDigest(task), executable }; });
        const progress: unknown[] = [];
        if (active) {
          for (const run of [...data.runs, ...data.explorations.map(s => ({ ...s, runId: s.sessionId }))].filter(run => run.status === 'running')) {
            const attemptRoot = join(project.artifacts, run.runId, 'attempts');
            for (const entry of await readdir(attemptRoot, { withFileTypes: true }).catch(() => [])) {
              if (!entry.isDirectory()) continue;
              const state = await readJson(join(attemptRoot, entry.name, 'attempt.json'));
              let events: any[] = [];
              try { events = (await readFile(join(attemptRoot, entry.name, 'events.jsonl'), 'utf8')).trim().split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }); } catch {}
              progress.push({ ...state, key: `${run.runId}/attempts/${entry.name}`, events: events.slice(-12) });
            }
          }
        }
        const attempts = data.attempts.map(({ key, updatedAt, result }) => { const { events, ...summary } = result;
          return { key, updatedAt, ...summary, eventCount: events.length, durationMs: events.at(-1)?.elapsedMs ?? 0, thumbnail: events.findLast(event => event.screenshot)?.screenshot }; });
        const scopes = (await loadScopes(scopesPath)).map(scope => { let error; try { resolveScope(scope, catalog); } catch (e) { error = (e as Error).message; } return { ...scope, digest: scopeDigest(scope), executable: !error, error }; });
        send(response, 200, { token, project, scopes, schedules: await readSchedules(schedulesPath), leases: await listLeases(join(project.artifacts, '.leases')), sourceImpact: impact, catalog: { ...catalog, tasks, suites: catalog.suites.map(suite => ({ ...suite, digest: revisionDigest(suite) })) }, ...data, attempts, annotations: await annotations(), automatedUX: data.attempts.flatMap(a => analyzeUX(a.result).map(f => ({ ...f, attemptId: a.result.attemptId, key: a.key }))),
          active: active ? { id: active.id, startedAt: active.startedAt, selection: active.selection, cancelling: active.controller.signal.aborted } : null,
          progress, lastJob, jobs: jobs.list(), library: { current: projectPath, entries: library.list() }, native: { ...await nativeState(meta), framework: await detectFramework(repository.state().plan?.root ?? project.sourceRoot ?? dirname(projectPath)), recommendations: (repository.state().plan ?? await readJson(join(dirname(projectPath), 'coverage-plan.json')))?.recommendations ?? [] }, connection: await connectionState(projectPath), repository: repository.state(), discovery: (await readJson(join(meta, 'discovery.json')))?.candidates ?? [], harnessAvailable: Boolean(driverFactory), warnings: data.warnings }); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/repository/source') {
        send(response, 200, await repository.source(url.searchParams.get('id') ?? '', Number(url.searchParams.get('line') ?? 1))); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/repository/export') {
        response.setHeader('Content-Disposition', 'attachment; filename="scout-coverage-plan.json"');
        send(response, 200, url.searchParams.has('id') ? await repository.historical(url.searchParams.get('id')!) : repository.export()); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/attempt') {
        const key = url.searchParams.get('key') ?? '';
        const result = await readJson(await containedFile(project.artifacts, join(key, 'result.json')));
        const input = await readJson(await containedFile(project.artifacts, join(key, 'input.json')));
        send(response, 200, { result, input }); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/revisions') {
        const records = await readFile(join(meta, 'revisions.jsonl'), 'utf8').catch(() => '');
        send(response, 200, records.split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.task.id === url.searchParams.get('task'))); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/export') {
        const key = url.searchParams.get('key') ?? '';
        const result = await readJson(await containedFile(project.artifacts, join(key, 'result.json')));
        const input = await readJson(await containedFile(project.artifacts, join(key, 'input.json')));
        response.setHeader('Content-Disposition', 'attachment; filename="reproduction.json"');
        send(response, 200, { version: 1, exportedAt: new Date().toISOString(), note: 'Contains task data and private setup; review before sharing. Linked media remain in the local artifact directory.',
          input, result, annotations: (await annotations()).filter(row => row.attemptId === result.attemptId),
          artifacts: [...new Set([...result.events.filter((event: any) => event.screenshot).map((event: any) => `${key}/${event.screenshot}`), ...(result.video ? [`${key}/${result.video}`] : [])])] }); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/bundle') {
        const key = url.searchParams.get('key') ?? '';
        const resultPath = await containedFile(project.artifacts, join(key, 'result.json'));
        const result = await readJson(resultPath);
        const archive = evidenceBundle(dirname(resultPath), { version: 1, exportedAt: new Date().toISOString(),
          note: 'Contains task data, private setup, and visual evidence. Only configured viewport rectangles are masked. Review before sharing.',
          annotations: (await annotations()).filter(row => row.attemptId === result.attemptId) });
        response.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': 'attachment; filename="evidence.tar.gz"' });
        archive.on('error', () => response.destroy()); response.on('close', () => archive.destroy()); archive.pipe(response); return;
      }
      if (request.method !== 'POST') throw new HttpError(404, 'Page not found.');
      const value = await body(request);
      if (url.pathname === '/api/shutdown') {
        if (!options.onShutdown) throw new Error('Stop this foreground server with Ctrl+C.');
        send(response, 202, { stopping: true }); setImmediate(options.onShutdown); return;
      }
      if (url.pathname === '/api/cancel') {
        if (!active) throw new HttpError(409, 'No active run.');
        if (value.id && value.id !== active.id) throw new HttpError(409, 'Active job changed. Read status before cancelling.');
        active.controller.abort(new Error('Cancelled from review application.')); send(response, 200, { ok: true }); return;
      }
      await exclusive(async () => {
        if (requestProjectPath !== projectPath || (request.headers['x-scout-project'] && request.headers['x-scout-project'] !== projectPath)) throw new HttpError(409, 'Project changed. Reload before making changes.');
        if (url.pathname === '/api/projects/create' || url.pathname === '/api/projects/register' || url.pathname === '/api/projects/open' || url.pathname === '/api/projects/remove') {
          if (active || schedulerBusy || repository.state().job?.status === 'running') throw new HttpError(409, 'Finish active runs and analysis before changing projects.');
          if (url.pathname.endsWith('/remove')) { await library.remove(value.path, projectPath); send(response, 200, { ok: true }); }
          else {
            const entry = url.pathname.endsWith('/create') ? await library.create(value.directory) : await library.register(value.path);
            if (!url.pathname.endsWith('/register')) {
              const next = await loadProject(entry.path), nextMeta = join(next.artifacts, '.review'); await mkdir(nextMeta, { recursive: true });
              await options.onProjectChange?.(entry.path);
              const nextRepository = await createRepositoryReview(nextMeta, next.sourceRoot ?? dirname(entry.path), options.repositoryAnalyzer);
              await repository.close(); repository = nextRepository; jobs = await createReviewJobs(nextMeta); projectPath = entry.path; meta = nextMeta;
              scopesPath = join(dirname(projectPath), 'scopes.json'); schedulesPath = join(meta, 'schedules.json');
              driverFactory = projectPath === resolve(options.projectPath) ? options.driverFactory : next.adapter.module === fileURLToPath(new URL('../fixture/adapter.ts', import.meta.url)) ? (await import('../fixture/harness.ts')).scriptedProductDriver : undefined;
              lastJob = undefined; deletionPreview = undefined; token = randomBytes(32).toString('hex');
            }
            send(response, 200, { entry });
          }
        } else if (url.pathname === '/api/repository/proposals' || url.pathname === '/api/repository/apply') {
          if (repository.state().stale || repository.state().job?.status === 'running') throw new HttpError(409, 'Coverage plan changed. Finish reanalysis before applying proposals.');
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for active work to finish.');
          const catalog = await loadCatalog(project.catalog), plan = repository.export();
          const proposals = catalogProposals(plan, repository.snapshot(), catalog);
          if (url.pathname.endsWith('/apply')) {
            if (value.planId !== plan.id || !Array.isArray(value.selected) || !value.selected.length) throw new Error('Review the current proposals before applying.');
            const selected = value.selected.map((v: any) => { const p = proposals.find(p => p.id === v.id && p.proposalDigest === v.proposalDigest && p.previousDigest === v.previousDigest); if (!p) throw new Error('Proposal or task changed. Preview again.'); return p; });
            if (project.sourceRoot !== plan.root) throw new Error('Open a workspace connected to this repository before applying catalog proposals.');
            for (const p of selected) { const previous = catalog.tasks.find(t => t.id === p.id); if (previous) catalog.tasks[catalog.tasks.indexOf(previous)] = p.task; else catalog.tasks.push(p.task); await appendFile(join(meta, 'revisions.jsonl'), JSON.stringify({ at: new Date().toISOString(), action: p.kind, task: p.task, previous }) + '\n'); }
            await saveCatalog(project.catalog, catalog); send(response, 200, { applied: selected.length });
          } else send(response, 200, { planId: plan.id, proposals });
        } else if (url.pathname === '/api/contracts/save' || url.pathname === '/api/contracts/exercise') {
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for active work to finish.');
          send(response, 200, url.pathname.endsWith('/save') ? await completeTaskContract(projectPath, value) : await exerciseTaskConnection(projectPath, value.id));
        } else if (url.pathname === '/api/native/approve') {
          send(response, 200, await approveNativeDraft(meta, value.id, value.digest));
        } else if (url.pathname === '/api/native/generate' || url.pathname === '/api/native/run') {
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for active work to finish.');
          const plan = url.pathname.endsWith('/generate') ? (repository.state().plan ? repository.export() : await readJson(join(dirname(projectPath), 'coverage-plan.json'))) : undefined;
          if (url.pathname.endsWith('/generate') && !plan) throw new Error('Generate or open a coverage plan first.');
          const id = randomUUID(), controller = new AbortController();
          const work = url.pathname.endsWith('/generate') ? generateNativeTests(meta, plan!, value.ids, project.agent, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(900000)]) }) : runNativeTests(meta, value.id, { signal: controller.signal });
          const done = work.then(result => { lastJob = { status: 'completed', result }; }).catch(error => { lastJob = { status: 'failed', error: String(error) }; }).finally(() => { active = undefined; });
          active = { id, selection: url.pathname.endsWith('/generate') ? 'Generate Node tests' : 'Run Node tests', startedAt: new Date().toISOString(), controller, done };
          send(response, 202, { id });
        } else if (url.pathname === '/api/connection/validate' || url.pathname === '/api/connection/save') {
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for active work to finish.');
          send(response, 200, url.pathname.endsWith('/save') ? await saveConnection(projectPath, value.config, value.digest) : await validateConnection(parseConnection(value.config), (await loadCatalog(project.catalog)).tasks, dirname(projectPath)));
        } else if (url.pathname === '/api/repository/scan') {
          send(response, 200, await repository.scan(value.directory));
        } else if (url.pathname === '/api/repository/answers') {
          send(response, 200, await repository.answers(value));
        } else if (url.pathname === '/api/repository/analyze') {
          send(response, 202, await repository.start(value, project.agent));
        } else if (url.pathname === '/api/repository/cancel') {
          if (value.id && value.id !== repository.state().job?.id) throw new HttpError(409, 'Repository job changed. Read status before cancelling.');
          send(response, 200, repository.cancel());
        } else if (url.pathname === '/api/repository/review') {
          send(response, 200, await repository.review(value));
        } else if (url.pathname === '/api/repository/workspace') {
          const workspace = await repository.workspace(value, project.agent); await library.register(workspace.projectPath); send(response, 201, workspace);
        } else if (url.pathname === '/api/retention/preview') {
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for active work to finish.');
          const entries = await retentionPreview(project.artifacts, Number(value.days), value.passingOnly !== false);
          deletionPreview = { token: randomUUID(), entries, at: Date.now() }; send(response, 200, deletionPreview);
        } else if (url.pathname === '/api/retention/delete') {
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for active work to finish.');
          if (!deletionPreview || value.token !== deletionPreview.token || value.confirmation !== 'DELETE' || Date.now() - deletionPreview.at > 300000) throw new Error('Review a current preview and type DELETE to confirm evidence removal.');
          const entries = deletionPreview.entries; deletionPreview = undefined;
          send(response, 200, await deleteReviewedEvidence(project.artifacts, entries));
        } else if (url.pathname === '/api/scopes/save' || url.pathname === '/api/scopes/approve') {
          const scopes = await loadScopes(scopesPath), previous = scopes.find(s => s.id === (value.scope?.id ?? value.id));
          if (previous && value.digest !== scopeDigest(previous)) throw new HttpError(409, 'Scope changed. Reload its latest revision.');
          const scope = url.pathname.endsWith('approve') ? previous : parseScope(value.scope);
          if (!scope) throw new Error('Scope not found.');
          resolveScope(scope, await loadCatalog(project.catalog), false);
          if (url.pathname.endsWith('approve')) scope.approval = { digest: scopeDigest(scope), reviewedAt: new Date().toISOString() };
          else delete scope.approval;
          if (previous) scopes[scopes.indexOf(previous)] = scope; else scopes.push(scope);
          await writeJsonAtomic(scopesPath, { version: 1, scopes }); send(response, 200, { scope });
        } else if (url.pathname === '/api/explore') {
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for the active run and cleanup.');
          const catalog = await loadCatalog(project.catalog), scope = (await loadScopes(scopesPath)).find(s => s.id === value.scope);
          if (!scope) throw new Error('Choose a reviewed scope.'); resolveScope(scope, catalog);
          if (!['independent-agent', 'scripted-harness'].includes(value.executionKind)) throw new Error('Choose an execution kind.');
          const harness = value.executionKind === 'scripted-harness';
          if (harness && !driverFactory) throw new Error('Harness unavailable.');
          const id = randomUUID(), controller = new AbortController();
          const done = runExploration({ project, catalog, scope, harness, signal: controller.signal })
            .then(({ summary }) => { lastJob = { id, sessionId: summary.sessionId, status: summary.status }; })
            .catch(error => { lastJob = { id, status: 'stopped', error: String(error) }; }).finally(() => { active = undefined; });
          active = { id, controller, done, selection: `Explore: ${scope.title}`, startedAt: new Date().toISOString() };
          send(response, 202, { id });
        } else if (url.pathname === '/api/schedules/create' || url.pathname === '/api/schedules/toggle') {
          if (schedulerBusy) throw new HttpError(409, 'Wait for the scheduled run to finish.');
          const schedules = await readSchedules(schedulesPath), catalog = await loadCatalog(project.catalog);
          if (url.pathname.endsWith('create')) schedules.push(await createSchedule(value, catalog, dirname(projectPath), Boolean(driverFactory)));
          else { const schedule = schedules.find(s => s.id === value.id); if (!schedule || typeof value.enabled !== 'boolean') throw new Error('Choose a trigger and enabled state.');
            if (value.enabled) { scheduleTasks(schedule, catalog); schedule.nextAt = new Date(Date.now() + schedule.intervalMs).toISOString(); }
            schedule.enabled = value.enabled; }
          await writeJsonAtomic(schedulesPath, { version: 1, schedules }); send(response, 200, { schedules });
        } else if (url.pathname === '/api/leases/release') {
          if (active || schedulerBusy) throw new HttpError(409, 'Wait for active work to finish.');
          const info = await releaseInspectedLease(join(project.artifacts, '.leases'), value.id, value.token, value.acknowledged === true);
          await appendFile(join(meta, 'lease-reviews.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...info }) + '\n'); send(response, 200, { ok: true });
        } else if (url.pathname === '/api/clips') {
          const key = typeof value.key === 'string' ? value.key : '';
          const resultPath = await containedFile(project.artifacts, join(key, 'result.json'));
          const result = await readJson(resultPath);
          if (!result.video) throw new Error('No finalized recording is available.');
          const source = await containedFile(project.artifacts, join(key, result.video));
          const name = `clips/${randomUUID()}.webm`;
          const interval = await createClip(source, join(dirname(resultPath), name), Number(value.start), Number(value.end));
          await appendFile(join(meta, 'clips.jsonl'), JSON.stringify({ at: new Date().toISOString(), attemptId: result.attemptId, file: name, ...interval }) + '\n');
          send(response, 201, { path: `/artifacts/${key}/${name}`, ...interval });
        } else if (url.pathname === '/api/tasks/save' || url.pathname === '/api/tasks/approve') {
          send(response, 200, await saveTaskRevision(projectPath, value, url.pathname.endsWith('approve')));
        } else if (url.pathname === '/api/suites/save') {
          const catalog = await loadCatalog(project.catalog);
          const existing = catalog.suites.findIndex(suite => suite.id === value.suite?.id);
          if (existing >= 0 && value.digest !== revisionDigest(catalog.suites[existing])) throw new HttpError(409, 'Suite changed. Reload its current revision.');
          if (existing < 0 && value.digest) throw new HttpError(409, 'Suite no longer exists.');
          if (existing < 0) catalog.suites.push(value.suite); else catalog.suites[existing] = value.suite;
          await saveCatalog(project.catalog, parseCatalog(catalog)); send(response, 200, { ok: true });
        } else if (url.pathname === '/api/run') {
          if (active || schedulerBusy) throw new HttpError(409, 'A run is already in progress. Wait for cleanup before starting another.');
          const catalog = await loadCatalog(project.catalog);
          const tasks = selectTasks(catalog, { task: value.task, suite: value.suite });
          tasks.forEach(task => assertConnectionContract(task, project.adapter.options.connection));
          if (!['independent-agent', 'scripted-harness'].includes(value.executionKind)) throw new Error('Choose an execution kind.');
          const harness = value.executionKind === 'scripted-harness';
          if (harness && !driverFactory) throw new Error('The scripted harness is only available for the bundled fixture.');
          const maxActions = Number(value.maxActions ?? project.maxActions), timeoutMs = Number(value.timeoutMs ?? project.timeoutMs);
          if (!Number.isInteger(maxActions) || maxActions < 1 || maxActions > 1000 || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 3600000) throw new Error('Use 1–1000 actions and a time limit between 1 second and 1 hour.');
          const retainVideo = value.retainVideo ?? project.retainVideo;
          if (!['all', 'failures'].includes(retainVideo)) throw new Error('Choose all or failures for recording retention.');
          const adapter = workerAdapter(project);
          const id = randomUUID(), controller = new AbortController();
          await jobs.start(id, value.task ?? value.suite);
          const done = (options.suiteRunner ?? runSuite)({ project: project.name, selection: value.task ?? value.suite, tasks, adapter,
            ...(harness ? { driverFactory } : { agent: project.agent }), artifacts: project.artifacts, maxActions, timeoutMs, retainVideo, execution: project.execution, workerProject: project, signal: controller.signal })
            .then(async ({ summary }) => { lastJob = { id, runId: summary.runId, status: summary.status }; await jobs.finish(id, { runId: summary.runId, status: summary.status, allPassed: summary.allPassed }); })
            .catch(async error => { const message = error instanceof Error ? error.message : 'Run failed.'; lastJob = { id, status: 'stopped', error: message }; await jobs.finish(id, { status: 'stopped', allPassed: false, error: message }); })
            .finally(() => { active = undefined; });
          active = { id, controller, done, selection: value.task ?? value.suite, startedAt: new Date().toISOString() };
          send(response, 202, { id });
        } else if (url.pathname === '/api/cancel') {
          if (!active) throw new HttpError(409, 'No active run.');
          active.controller.abort(new Error('Cancelled from review application.')); send(response, 200, { ok: true });
        } else if (url.pathname === '/api/annotations') {
          if (!['functional', 'ux'].includes(value.kind) || !['open', 'confirmed', 'dismissed', 'resolved'].includes(value.disposition) || typeof value.note !== 'string' || !value.note.trim() || value.note.length > 5000) throw new Error('Provide a review type, disposition, and note (up to 5000 characters).');
          const data = await history(project.artifacts);
          const attempt = data.attempts.find(entry => entry.result.attemptId === value.attemptId);
          if (!attempt) throw new Error('Attempt not found.');
          if (value.eventId !== undefined && !attempt.result.events.some(event => event.id === value.eventId)) throw new Error('Choose an event from this attempt.');
          const annotation = { id: randomUUID(), at: new Date().toISOString(), attemptId: value.attemptId, eventId: value.eventId, kind: value.kind, disposition: value.disposition, note: value.note.trim() };
          await appendFile(join(meta, 'annotations.jsonl'), JSON.stringify(annotation) + '\n'); send(response, 201, annotation);
        } else if (url.pathname === '/api/preflight') {
          const checks = [];
          for (const [name, path] of [['Adapter module', project.adapter.module], ['Chromium', chromium.executablePath()]]) {
            try { await access(path); checks.push({ name, ok: true, detail: 'Available' }); } catch { checks.push({ name, ok: false, detail: `Not found: ${path}` }); }
          }
          if (value.agent === true) {
            try { checks.push(...(await checkCodexSetup(project.agent)).checks); }
            catch (error) { checks.push({ name: 'Codex', ok: false, detail: error instanceof Error ? error.message : 'Preflight failed' }); }
          }
          send(response, 200, { checks, note: 'App availability, account access, and fixture setup are checked when a task starts.' });
        } else if (url.pathname === '/api/discover') {
          const previous = (await readJson(join(meta, 'discovery.json')))?.candidates ?? [];
          const proposed = value.mode === 'model' ? await modelDiscovery(project.sourceRoot ?? dirname(projectPath), project.agent, AbortSignal.timeout(project.timeoutMs)) : { candidates: await discover(project.sourceRoot ?? dirname(projectPath)) };
          const candidates = proposed.candidates.map(candidate => {
            const old = previous.find((item: any) => item.id === candidate.id && item.fingerprint === candidate.fingerprint);
            return { ...candidate, disposition: old?.disposition ?? 'pending', taskId: old?.taskId };
          });
          await writeJsonAtomic(join(meta, 'discovery.json'), { at: new Date().toISOString(), candidates, usage: 'usage' in proposed ? proposed.usage : undefined });
          send(response, 200, { candidates });
        } else if (url.pathname === '/api/discovery/review') {
          if (!['drafted', 'deferred', 'rejected', 'pending'].includes(value.disposition)) throw new Error('Choose a valid proposal disposition.');
          const data = await readJson(join(meta, 'discovery.json'));
          const candidate = data?.candidates.find((item: any) => item.id === value.id);
          if (!candidate) throw new Error('Source candidate not found. Scan the project again.');
          if (value.disposition === 'drafted' && !(await loadCatalog(project.catalog)).tasks.some(task => task.id === value.taskId)) throw new Error('Create the draft task before linking it.');
          candidate.disposition = value.disposition; candidate.taskId = value.taskId;
          await writeJsonAtomic(join(meta, 'discovery.json'), data); send(response, 200, { candidates: data.candidates });
        } else if (url.pathname === '/api/recover') {
          if (active) throw new HttpError(409, 'Wait for the active run to finish before recovering evidence.');
          send(response, 200, await recoverInterrupted(project.artifacts));
        } else if (url.pathname === '/api/settings') {
          if (active) throw new HttpError(409, 'Wait for the active run to finish before changing settings.');
          const raw = JSON.parse(await readFile(projectPath, 'utf8'));
          if (typeof value.name !== 'string' || !value.name.trim()) throw new Error('Enter a project name.');
          if (!Number.isInteger(value.maxActions) || value.maxActions < 1 || value.maxActions > 1000 || !Number.isInteger(value.timeoutMs) || value.timeoutMs < 1000 || value.timeoutMs > 3600000 || !['all', 'failures'].includes(value.retainVideo)) throw new Error('Check the action budget, time limit, and recording retention.');
          const execution = parseExecution(value.execution ?? raw.execution);
          if (execution.concurrency > 1 && !project.adapter.parallelSafe) throw new Error('Declare adapter.parallelSafe in the project file after verifying fixture/account isolation.');
          const updated = { ...raw, name: value.name.trim(), maxActions: value.maxActions, timeoutMs: value.timeoutMs, retainVideo: value.retainVideo, execution };
          await writeJsonAtomic(projectPath, updated); send(response, 200, { ok: true });
        } else throw new HttpError(404, 'Action not found.');
      });
    } catch (error) {
      if (!response.headersSent) send(response, error instanceof HttpError || error instanceof RevisionConflict ? error.status : (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 400,
        { error: error instanceof Error ? error.message : 'Request failed.' });
      else response.end();
    }
  });
  await new Promise<void>((done, reject) => { server.once('error', reject); server.listen(options.port ?? 4310, '127.0.0.1', () => { server.off('error', reject); done(); }); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No review port assigned.');
  origin = `http://127.0.0.1:${address.port}`;
  const timer = setInterval(() => {
    if (active || schedulerBusy || shuttingDown || mutationCount) return;
    schedulerBusy = true;
    const controller = new AbortController(); schedulerController = controller;
    const done = tickSchedules({ projectPath, harnessAvailable: Boolean(driverFactory), signal: controller.signal,
      onStart(schedule) { active = { id: schedule.id, selection: `Trigger: ${schedule.title}`, startedAt: new Date().toISOString(), controller, done }; } }, schedulesPath)
      .catch(error => { lastJob = { status: 'stopped', error: String(error) }; })
      .finally(() => { active = undefined; schedulerBusy = false; });
    schedulerDone = done;
  }, 5000);
  let schedulerDone: Promise<unknown> | undefined;
  return { url: origin, close: async () => {
    shuttingDown = true; clearInterval(timer); schedulerController?.abort();
    await repository.close();
    if (active) { active.controller.abort(new Error('Review server shutting down.')); await active.done; }
    await schedulerDone;
    await new Promise<void>((done, reject) => { server.close(error => error ? reject(error) : done()); server.closeAllConnections(); });
  } };
}
