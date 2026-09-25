import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { isScenario, scenarios } from '../fixture/server.ts';
import { scriptedProductDriver } from '../fixture/harness.ts';
import { runFixture } from './run-fixture.ts';

const usage = `Run a scripted fixture check (NOT an independent-agent test):
  npm run check:fixture -- --scenario <${scenarios.join('|')}|unavailable> --retain-video <all|failures> --max-actions <number> --timeout-ms <number> [--artifacts <directory>]

For live Codex attempts: npm run task -- --config fixture/codex.example.json`;
try {
  const { values } = parseArgs({ options: {
    scenario: { type: 'string' }, 'retain-video': { type: 'string' },
    'max-actions': { type: 'string' }, 'timeout-ms': { type: 'string' },
    artifacts: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) console.log(usage);
  else {
    const scenario = values.scenario;
    const retainVideo = values['retain-video'];
    if (!scenario || (!isScenario(scenario) && scenario !== 'unavailable') || !['all', 'failures'].includes(retainVideo ?? '')) throw new Error(usage);
    const controller = new AbortController();
    const cancel = () => controller.abort(new Error('Cancelled by user.'));
    process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
    try {
      const { result, directory } = await runFixture({ scenario, driver: scriptedProductDriver(), artifacts: values.artifacts ?? 'artifacts',
        maxActions: Number(values['max-actions']), timeoutMs: Number(values['timeout-ms']),
        retainVideo: retainVideo as 'all' | 'failures', signal: controller.signal });
      console.log(`SCRIPTED HARNESS: ${result.verdict ?? result.lifecycle}${result.category ? ` / ${result.category}` : ''}`);
      console.log(result.reason);
      console.log(`Report: ${join(directory, 'report.html')}`);
      process.exitCode = result.verdict === 'pass' && !result.cleanupError ? 0 : 1;
    } finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unexpected CLI error.'); process.exitCode = 2;
}
