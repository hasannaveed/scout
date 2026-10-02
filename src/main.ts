import { access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { approveTask, assertApproved, loadCatalog, saveCatalog, selectTasks, taskDigest } from './catalog.ts';
import { workerAdapter, loadProject } from './project.ts';
import { runSuite } from './suite.ts';
import { checkCodexSetup } from './codex.ts';
import { assertConnectionContract } from './task-contracts.ts';
import { startReview } from './review.ts';
import { discover } from './discovery.ts';
import { scanRepository } from './repository.ts';
import { analyzeRepository } from './repository-analysis.ts';
import { initProject } from './init.ts';
import { recoverInterrupted } from './recovery.ts';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadScopes, resolveScope, runExploration, scopeDigest } from './exploration.ts';
import { writeJsonAtomic } from './storage.ts';
import { tickSchedules } from './schedules.ts';

const usage = `Usage:
  npm run dev
  npm run cli -- review --project <project.json> [--port 4310]
  npm run cli -- init --directory <new-project-directory>
  npm run cli -- repository scan|analyze --project <project.json> --directory <repository> [--max-files 80] [--focus <text>] [--answers-file <file>] [--output <file>]
  npm run cli -- discover --project <project.json> [--directory <repository>]
  npm run cli -- explore --project <project.json> --scope <id> [--harness]
  npm run cli -- scope show|approve --project <project.json> --scope <id> [--digest <digest>]
  npm run cli -- schedule tick --project <project.json>
  npm run cli -- recover --project <project.json>
  npm run cli -- catalog validate --project <project.json>
  npm run cli -- catalog show --project <project.json> --task <id>
  npm run cli -- catalog approve --project <project.json> --task <id> --digest <reviewed-digest>
  npm run cli -- doctor --project <project.json>
  npm run cli -- run --project <project.json> (--task <id> | --suite <id>)
  npm run cli -- report --directory <run-directory>

Project paths are resolved relative to the project file. Adapter modules are trusted local code.
Catalog validation and review do not execute the adapter or start a model.`;

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    scope: { type: 'string' }, harness: { type: 'boolean' }, project: { type: 'string' }, task: { type: 'string' }, suite: { type: 'string' }, digest: { type: 'string' },
    'max-files': { type: 'string' }, focus: { type: 'string' }, 'answers-file': { type: 'string' }, output: { type: 'string' },
    directory: { type: 'string' }, port: { type: 'string' }, help: { type: 'boolean' },
  } });
  const [command, operation] = positionals;
  if (values.help || !command) console.log(usage);
  else if (command === 'init') {
    if (!values.directory) throw new Error('Provide --directory <new-project-directory>.');
    console.log(`Project created: ${await initProject(values.directory)}`);
    console.log('Configure the adapter and review the draft task before execution.');
  } else if (command === 'report') {
    if (!values.directory) throw new Error('Provide --directory <run-directory>.');
    const directory = resolve(values.directory);
    const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'));
    console.log(`${summary.project}: ${summary.status}; ${summary.attempts.length}/${summary.plannedTaskIds.length} attempts finalized.`);
    console.log(`Report: ${join(directory, 'report.html')}`);
  } else {
    if (!values.project) throw new Error('Provide --project <project.json>.');
    const project = await loadProject(values.project);
    const catalog = await loadCatalog(project.catalog);
    if (command === 'review') {
      const port = Number(values.port ?? 4310);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Use a valid port.');
      const fixtureModule = fileURLToPath(new URL('../fixture/adapter.ts', import.meta.url));
      const driverFactory = project.adapter.module === fixtureModule ? (await import('../fixture/harness.ts')).scriptedProductDriver : undefined;
      const server = await startReview({ projectPath: values.project, port, driverFactory });
      console.log(`Review workspace: ${server.url}`);
      let closing = false;
      const close = async () => { if (closing) return; closing = true; console.log('Finalizing active runs and closing review server…'); await server.close(); };
      process.once('SIGINT', () => { void close(); }); process.once('SIGTERM', () => { void close(); });
    } else if (command === 'scope' || command === 'explore') {
      const path = join(dirname(resolve(values.project)), 'scopes.json'), scopes = await loadScopes(path), scope = scopes.find(s => s.id === values.scope);
      if (!scope) throw new Error('Select an existing --scope.');
      if (command === 'scope') {
        if (operation === 'show') console.log(JSON.stringify({ scope, digest: scopeDigest(scope) }, null, 2));
        else if (operation === 'approve') {
          resolveScope(scope, catalog, false);
          if (values.digest !== scopeDigest(scope)) throw new Error('Provide the current reviewed --digest.');
          scope.approval = { digest: scopeDigest(scope), reviewedAt: new Date().toISOString() };
          await writeJsonAtomic(path, { version: 1, scopes }); console.log('Scope approved.');
        } else throw new Error(usage);
      } else {
        if (values.harness && project.adapter.module !== fileURLToPath(new URL('../fixture/adapter.ts', import.meta.url))) throw new Error('Harness is only available for the fixture.');
        const controller = new AbortController(), cancel = () => controller.abort();
        process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
        try { const { summary, directory } = await runExploration({ project, catalog, scope, harness: values.harness, signal: controller.signal });
          console.log(`${summary.cases.length} cases attempted; ${summary.omittedCases.length} omitted. ${summary.stopReason}`);
          console.log(`Report: ${join(directory, 'report.html')}`); process.exitCode = summary.status === 'completed' ? 0 : 1;
        } finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
      }
    } else if (command === 'schedule' && operation === 'tick') {
      const controller = new AbortController(), cancel = () => controller.abort(); process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
      try { await tickSchedules({ projectPath: resolve(values.project), harnessAvailable: project.adapter.module === fileURLToPath(new URL('../fixture/adapter.ts', import.meta.url)), signal: controller.signal }); console.log('Due local triggers processed.'); }
      finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
    } else if (command === 'repository') {
      if (!['scan', 'analyze'].includes(operation)) throw new Error('Use repository scan or repository analyze.');
      const controller = new AbortController(), cancel = () => controller.abort();
      process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(900000)]);
        const snapshot = await scanRepository(values.directory ?? project.sourceRoot ?? dirname(resolve(values.project)), signal);
        const result = operation === 'scan' ? snapshot : await analyzeRepository(snapshot, project.agent, { signal, maxFiles: Number(values['max-files'] ?? 80), focus: values.focus, answers: values['answers-file'] ? await readFile(values['answers-file'], 'utf8') : '', onProgress: p => console.error(`${p.phase}: ${p.detail}`) });
        if (values.output) { await writeJsonAtomic(resolve(values.output), result); console.log(`Saved ${operation}: ${resolve(values.output)}`); }
        else console.log(JSON.stringify(result, null, 2));
      } finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
    } else if (command === 'discover') {
      console.log(JSON.stringify({ candidates: await discover(resolve(values.directory ?? project.sourceRoot ?? dirname(values.project))), note: 'Read-only source candidates. Review and define independent checks before approval.' }, null, 2));
    } else if (command === 'recover') {
      console.log(JSON.stringify(await recoverInterrupted(project.artifacts), null, 2));
    } else if (command === 'catalog') {
      if (operation === 'validate') {
        for (const task of catalog.tasks) {
          let status = task.status as string;
          if (task.status === 'approved') { try { assertApproved(task); } catch { status = 'needs_review (content changed)'; process.exitCode = 1; } }
          console.log(`${task.id}: ${status}`);
        }
        console.log(`${catalog.tasks.length} tasks; ${catalog.suites.length} suites.`);
      } else if (operation === 'show' || operation === 'approve') {
        const task = catalog.tasks.find(task => task.id === values.task);
        if (!task) throw new Error('Select an existing --task.');
        if (operation === 'show') console.log(JSON.stringify({ task, currentDigest: taskDigest(task) }, null, 2));
        else {
          if (values.digest !== taskDigest(task)) throw new Error('Provide the current --digest shown by catalog show after reviewing the task.');
          assertConnectionContract(task, project.adapter.options.connection);
          catalog.tasks[catalog.tasks.indexOf(task)] = approveTask(task);
          await saveCatalog(project.catalog, catalog); console.log(`Approved ${task.id} at ${values.digest}.`);
        }
      } else throw new Error(usage);
    } else if (command === 'doctor') {
      await access(project.adapter.module); console.log('Adapter module exists (not executed).');
      await access(chromium.executablePath()); console.log('Playwright Chromium is installed.');
      const diagnostics = await checkCodexSetup(project.agent);
      console.log(`Codex binary: ${diagnostics.binary}`);
      for (const check of diagnostics.checks) console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}: ${check.detail}`);
      if (diagnostics.checks.some(check => !check.ok)) process.exitCode = 1;
      else console.log('Project, catalog, version, and isolated startup checks passed. Account access and app setup are checked during execution.');
    } else if (command === 'run') {
      const tasks = selectTasks(catalog, { task: values.task, suite: values.suite });
      const adapter = workerAdapter(project);
      const controller = new AbortController();
      const cancel = () => controller.abort(new Error('Cancelled by user.'));
      process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
      try {
        const { summary, directory } = await runSuite({ project: project.name, selection: values.task ?? values.suite!, tasks, adapter,
          agent: project.agent, artifacts: project.artifacts, maxActions: project.maxActions, timeoutMs: project.timeoutMs,
          retainVideo: project.retainVideo, execution: project.execution, workerProject: project, signal: controller.signal });
        console.log(`${summary.allPassed ? 'PASS' : 'NOT PASSED'}: ${summary.attempts.length}/${tasks.length} attempts finalized.`);
        console.log(`Report: ${join(directory, 'report.html')}`);
        process.exitCode = summary.allPassed ? 0 : 1;
      } finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
    } else throw new Error(usage);
  }
} catch (error) { console.error(error instanceof Error ? error.message : 'Command failed.'); process.exitCode = 2; }
