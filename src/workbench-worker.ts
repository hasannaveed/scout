import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from './project.ts';
import { startWorkbench } from './workbench.ts';

try {
  const projectPath = resolve(process.argv[2]), project = await loadProject(projectPath);
  const driverFactory = project.adapter.module === fileURLToPath(new URL('../fixture/adapter.ts', import.meta.url)) ? (await import('../fixture/harness.ts')).scriptedProductDriver : undefined;
  const server = await startWorkbench({ projectPath, port: 0, driverFactory });
  let closing = false;
  const close = async () => { if (closing) return; closing = true; await server.close(); };
  process.once('SIGINT', () => { void close(); }); process.once('SIGTERM', () => { void close(); });
} catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 2; }
