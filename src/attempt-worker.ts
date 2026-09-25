import { loadAdapter } from './project.ts';
import { runTask } from './runner.ts';
const controller = new AbortController();
let closing = false, cleanupMs = 15000;
process.once('disconnect', () => {
  if (closing) return;
  controller.abort(new Error('Coordinator disconnected.'));
  setTimeout(() => { try { process.kill(-process.pid, 'SIGKILL'); } catch { process.exit(1); } }, cleanupMs).unref();
});
process.on('message', async (message: any) => {
  if (message.type === 'cancel') { controller.abort(new Error('Worker execution cancelled.')); return; }
  if (message.type !== 'start') return;
  cleanupMs = message.project.execution.cleanupTimeoutMs;
  try {
    const adapter = await loadAdapter(message.project);
    const driver = message.harness ? (await import('../fixture/harness.ts')).scriptedProductDriver() : undefined;
    const output = await runTask({ ...message.options, adapter, driver, signal: controller.signal,
      onPhase: (phase, directory) => { if (process.connected) process.send?.({ type: 'phase', phase, directory }); } });
    if (process.connected) process.send?.({ type: 'result', output }); closing = true; if (process.connected) process.disconnect?.();
  } catch (error) { if (process.connected) process.send?.({ type: 'error', message: error instanceof Error ? error.message : 'Worker failed.' }); closing = true; if (process.connected) process.disconnect?.(); process.exitCode = 1; }
});
