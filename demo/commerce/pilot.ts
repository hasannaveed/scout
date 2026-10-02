// Explicit live acceptance run for the four checked-in synthetic demo contracts.
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { loadProject, workerAdapter } from '../../src/project.ts';
import { loadCatalog, approveTask } from '../../src/catalog.ts';
import { runSuite } from '../../src/suite.ts';
if (!process.argv.includes('--live')) throw new Error('Pass --live to run Codex against isolated demo databases. This uses the configured model account.');
const project = await loadProject(fileURLToPath(new URL('./project.json', import.meta.url)));
const tasks = (await loadCatalog(project.catalog)).tasks.map(approveTask);
const controller = new AbortController(); const cancel = () => controller.abort(); process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
try {
  const { summary, directory } = await runSuite({ project: project.name, selection: 'commerce-pilot', tasks, adapter: workerAdapter(project), workerProject: project, agent: project.agent, artifacts: project.artifacts, maxActions: project.maxActions, timeoutMs: project.timeoutMs, retainVideo: project.retainVideo, execution: project.execution, signal: controller.signal });
  console.log(JSON.stringify({ allPassed: summary.allPassed, report: join(directory, 'report.html'), attempts: summary.attempts }, null, 2)); process.exitCode = summary.allPassed ? 0 : 1;
} finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
