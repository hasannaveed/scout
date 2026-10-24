import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { initProject } from './init.ts';
import { containedFile, readJson } from './history.ts';
import { ensureWorkbench, requestWorkbench } from './workbench.ts';
import { writeJsonAtomic } from './storage.ts';

export const agentUsage = `Scout — local browser testing (JSON protocol v1)
  scout init --directory <new-directory>
  scout project show|open --project <project.json>
  scout doctor --project <project.json> [--agent]
  scout repository scan --project <project.json> [--directory <repository>]
  scout repository analyze --project <project.json> [--focus <text>] [--max-files 80] [--answers-file <text-file>] [--wait]
  scout repository show|export|proposals --project <project.json>
  scout repository answers --project <project.json> --answers-file <text-file> --revision <current-revision>
  scout repository review|apply|workspace --project <project.json> --input <json-file>
  scout catalog list|validate|show --project <project.json> [--task <id>]
  scout catalog save --project <project.json> --input <json-file>
  scout catalog approve --project <project.json> --task <id> --digest <reviewed-digest>
  scout catalog suite --project <project.json> --input <json-file>
  scout connection show|validate --project <project.json> [--input <json-file>]
  scout connection save|complete|exercise --project <project.json> --input <json-file>
  scout run --project <project.json> (--task <id> | --suite <id>) [--wait] [--harness]
  scout status --project <project.json> [--id <job-id>] [--wait]
  scout cancel --project <project.json> --id <job-id>
  scout results|findings --project <project.json> [--run <run-id> | --key <attempt-key>]
  scout findings note --project <project.json> --input <json-file>
  scout workbench --project <project.json> [--task <id> | --run <run-id> | --key <attempt-key>] [--event <event-id>] [--open]
  scout workbench stop --project <project.json>
  scout recover --project <project.json>

All commands emit one {version,ok,data|error} JSON envelope on stdout.
Exit: 0 success/accepted, 1 completed work did not pass, 2 invalid request/configuration, 3 stale revision.
No browser window opens unless --open is supplied. Input schemas: docs/agent-cli.md.`;

function requireValue(value: string | undefined, flag: string): string { if (!value) throw new Error(`Provide --${flag}. Run scout --help for examples.`); return value; }
function find<T>(value: T | undefined, label: string): T { if (value === undefined) throw new Error(`${label} not found. Refresh project state.`); return value; }

export async function agentCommand(args: string[]): Promise<{ data: unknown; exitCode?: number }> {
  const { values: v, positionals: [command, operation, ...extra] } = parseArgs({ args, allowPositionals: true, options: {
    project: { type: 'string' }, directory: { type: 'string' }, input: { type: 'string' }, task: { type: 'string' }, suite: { type: 'string' },
    digest: { type: 'string' }, revision: { type: 'string' }, id: { type: 'string' }, run: { type: 'string' }, key: { type: 'string' }, event: { type: 'string' },
    focus: { type: 'string' }, 'max-files': { type: 'string' }, 'answers-file': { type: 'string' }, output: { type: 'string' },
    json: { type: 'boolean' }, help: { type: 'boolean' }, wait: { type: 'boolean' }, open: { type: 'boolean' }, harness: { type: 'boolean' }, agent: { type: 'boolean' },
  } });
  if (v.help || !command) return { data: { help: agentUsage } };
  if (extra.length) throw new Error('Unexpected positional arguments. Run scout --help.');
  if (command === 'init') { if (operation) throw new Error('Use scout init --directory.'); return { data: { projectPath: await initProject(requireValue(v.directory, 'directory')) } }; }
  const allowed: Record<string, string[]> = { project: ['show', 'open'], doctor: [''], repository: ['scan', 'analyze', 'show', 'export', 'answers', 'review', 'proposals', 'apply', 'workspace'], catalog: ['list', 'validate', 'show', 'save', 'approve', 'suite'], connection: ['show', 'validate', 'save', 'complete', 'exercise'], run: [''], status: [''], cancel: [''], results: [''], findings: ['', 'note'], workbench: ['', 'stop'], recover: [''] };
  if (!allowed[command]?.includes(operation ?? '')) throw new Error('Unknown Scout command. Run scout --help.');
  const projectPath = resolve(v.project ?? await locateProject());
  const workbench = await ensureWorkbench(projectPath), api = (path: string, body?: unknown) => requestWorkbench(workbench, path, body);
  const state = () => api('state');
  const input = async () => JSON.parse(await readFile(requireValue(v.input, 'input'), 'utf8'));
  const waitFor = async (id: string) => {
    // The coordinator, not this CLI process, owns execution and cleanup.
    for (;;) {
      const s = await state(), analysis = s.repository.job?.id === id ? s.repository.job : undefined;
      const job = analysis ?? s.jobs.find((j: any) => j.id === id);
      if (!job) throw new Error('Job not found. Inspect results and interrupted-run recovery; no success is assumed.');
      if (job.status !== 'running') return { data: job, exitCode: analysis ? (job.status === 'completed' ? 0 : 1) : (job.allPassed === true ? 0 : 1) };
      await delay(300);
    }
  };
  if (command === 'project') { const s = await state(); return { data: { projectPath, project: s.project, connection: s.connection, tasks: s.catalog.tasks.map((t: any) => ({ id: t.id, digest: t.digest, status: t.status, executable: t.executable })), url: workbench.url } }; }
  if (command === 'doctor') { const data = await api('preflight', { agent: v.agent === true }); return { data, exitCode: data.checks.every((c: any) => c.ok) ? 0 : 1 }; }
  if (command === 'repository') {
    if (operation === 'scan') return { data: await api('repository/scan', { directory: resolve(v.directory ?? (await state()).repository.defaultRoot) }) };
    if (operation === 'show') return { data: (await state()).repository };
    if (operation === 'export') return { data: await api('repository/export' + (v.id ? '?id=' + encodeURIComponent(v.id) : '')) };
    if (operation === 'answers') return { data: await api('repository/answers', { answers: await readFile(requireValue(v['answers-file'], 'answers-file'), 'utf8'), revision: requireValue(v.revision, 'revision') }) };
    if (operation === 'analyze') {
      if (v.directory) await api('repository/scan', { directory: resolve(v.directory) });
      const s = await state(), result = await api('repository/analyze', { revision: v.revision ?? s.repository.revision, focus: v.focus, maxFiles: v['max-files'] === undefined ? s.repository.maxFiles : Number(v['max-files']), ...(v['answers-file'] ? { answers: await readFile(v['answers-file'], 'utf8') } : {}) });
      return v.wait ? waitFor(result.job.id) : { data: result };
    }
    return { data: await api('repository/' + operation, operation === 'proposals' ? {} : await input()) };
  }
  if (command === 'catalog') {
    if (['list', 'validate', 'show'].includes(operation!)) {
      const catalog = (await state()).catalog;
      if (operation === 'show') { const task = find(catalog.tasks.find((t: any) => t.id === requireValue(v.task, 'task')), 'Task') as any; return { data: { task, currentDigest: task.digest } }; }
      return { data: catalog, exitCode: operation === 'validate' && catalog.tasks.some((t: any) => t.status === 'approved' && !t.executable) ? 1 : 0 };
    }
    return { data: await api(operation === 'suite' ? 'suites/save' : 'tasks/' + operation, operation === 'approve' ? { id: requireValue(v.task, 'task'), digest: requireValue(v.digest, 'digest') } : await input()) };
  }
  if (command === 'connection') {
    if (operation === 'show') return { data: (await state()).connection };
    if (operation === 'validate') { const value = v.input ? await input() : { config: (await state()).connection.config }; const data = await api('connection/validate', value); return { data, exitCode: data.ready ? 0 : 1 }; }
    const value = await input();
    if (operation === 'complete' && !value.projectDigest) throw new Error('Provide projectDigest from connection show in the completed contract.');
    const data = await api(operation === 'complete' ? 'contracts/save' : operation === 'exercise' ? 'contracts/exercise' : 'connection/save', value);
    return { data, exitCode: operation === 'exercise' && !data.ready ? 1 : 0 };
  }
  if (command === 'run') { const result = await api('run', { task: v.task, suite: v.suite, executionKind: v.harness ? 'scripted-harness' : 'independent-agent' }); return v.wait ? waitFor(result.id) : { data: result }; }
  if (command === 'status') {
    if (v.wait) return waitFor(requireValue(v.id, 'id'));
    const s = await state(); return { data: v.id ? find(s.jobs.find((j: any) => j.id === v.id) ?? (s.repository.job?.id === v.id ? s.repository.job : undefined), 'Job') : { active: s.active, jobs: s.jobs, repositoryJob: s.repository.job, runs: s.runs, progress: s.progress } };
  }
  if (command === 'cancel') { const id = requireValue(v.id, 'id'), s = await state(); return { data: await api(s.repository.job?.id === id ? 'repository/cancel' : 'cancel', { id }) }; }
  if (command === 'recover') return { data: await api('recover', {}) };
  if (command === 'findings' && operation === 'note') return { data: await api('annotations', await input()) };
  if (command === 'results' || command === 'findings') {
    const s = await state();
    if (v.run) find(s.runs.find((r: any) => r.runId === v.run), 'Run');
    const attempts = s.attempts.filter((a: any) => (!v.run || a.key.startsWith(v.run + '/')) && (!v.key || a.key === v.key));
    if (v.key && !attempts.length) throw new Error('Attempt not found. Use results to list saved attempt keys.');
    if (command === 'findings') return { data: { functional: attempts.flatMap((a: any) => a.findings.map((f: any) => ({ ...f, key: a.key, attemptId: a.attemptId }))), ux: s.automatedUX.filter((f: any) => attempts.some((a: any) => a.key === f.key)), annotations: s.annotations.filter((n: any) => attempts.some((a: any) => a.attemptId === n.attemptId)) } };
    const evidence = await Promise.all(attempts.map(async (a: any) => {
      const full = await api('attempt?key=' + encodeURIComponent(a.key)), directory = dirname(await containedFile(s.project.artifacts, join(a.key, 'result.json')));
      return { key: a.key, ...full, directory, report: join(directory, 'report.html'), screenshots: full.result.events.filter((e: any) => e.screenshot).map((e: any) => ({ eventId: e.id, path: join(directory, e.screenshot) })), video: full.result.video ? join(directory, full.result.video) : null, url: workbench.url + '/#attempt/' + encodeURIComponent(a.key) };
    }));
    return { data: { runs: s.runs.filter((r: any) => !v.run || r.runId === v.run), attempts: evidence, warnings: s.warnings } };
  }
  if (command === 'workbench') {
    if (operation === 'stop') return { data: await api('shutdown', {}) };
    if ([v.task, v.run, v.key].filter(Boolean).length > 1) throw new Error('Choose one --task, --run or --key.');
    const s = await state(); let route = '';
    if (v.task) { find(s.catalog.tasks.find((t: any) => t.id === v.task), 'Task'); route = '#task/' + encodeURIComponent(v.task); }
    if (v.run) { find(s.runs.find((r: any) => r.runId === v.run), 'Run'); route = '#run/' + encodeURIComponent(v.run); }
    if (v.key) { const attempt = await api('attempt?key=' + encodeURIComponent(v.key)); if (v.event) find(attempt.result.events.find((e: any) => e.id === Number(v.event)), 'Event'); route = '#attempt/' + encodeURIComponent(v.key) + (v.event ? '/' + Number(v.event) : ''); }
    if (v.event && !v.key) throw new Error('Use --key with --event to open finding/evidence context.');
    const url = workbench.url + '/' + route;
    if (v.open) await new Promise<void>((done, reject) => { const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' }); child.once('error', reject); child.once('exit', code => code === 0 ? done() : reject(new Error(`Browser opener exited ${code}. Open ${url} manually.`))); });
    return { data: { url, projectPath, pid: workbench.pid } };
  }
  throw new Error('Unknown command.');
}

async function locateProject() {
  for (let directory = process.cwd();; directory = dirname(directory)) {
    for (const file of ['.scout/project.json', 'project.json']) { const path = join(directory, file); if ((await readJson(path))?.version === 1) return path; }
    if (dirname(directory) === directory) break;
  }
  throw new Error('No Scout project found. Provide --project <project.json> or initialize a new .scout directory.');
}
export async function runAgentCLI(args: string[]) {
  try {
    const result = await agentCommand(args);
    const outputIndex = args.indexOf('--output');
    if (outputIndex >= 0) await writeJsonAtomic(resolve(requireValue(args[outputIndex + 1], 'output')), result.data);
    console.log(JSON.stringify({ version: 1, ok: true, data: result.data })); process.exitCode = result.exitCode ?? 0;
  } catch (e) {
    const error = e as Error & { status?: number; code?: string };
    const stale = error.status === 409 || /changed|stale|no longer exists/i.test(error.message);
    console.log(JSON.stringify({ version: 1, ok: false, error: { code: stale ? 'STALE_STATE' : error.status === 404 ? 'NOT_FOUND' : 'COMMAND_ERROR', message: error.message ?? 'Scout command failed.' } }));
    process.exitCode = stale ? 3 : 2;
  }
}
