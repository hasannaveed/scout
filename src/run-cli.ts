import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { loadRunConfig } from './config.ts';
import { runFixture } from './run-fixture.ts';

try {
  const { values } = parseArgs({ options: { config: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) console.log('npm run task -- --config <configuration.json>');
  else {
    if (!values.config) throw new Error('Pass --config <configuration.json>. See fixture/codex.example.json.');
    const config = await loadRunConfig(values.config);
    const controller = new AbortController();
    const cancel = () => controller.abort(new Error('Cancelled by user.'));
    process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
    try {
      const { result, directory } = await runFixture({ ...config, signal: controller.signal });
      console.log(`INDEPENDENT AGENT: ${result.verdict ?? result.lifecycle}${result.category ? ` / ${result.category}` : ''}`);
      console.log(result.reason);
      console.log(`Report: ${join(directory, 'report.html')}`);
      process.exitCode = result.verdict === 'pass' && !result.cleanupError ? 0 : 1;
    } finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
  }
} catch (error) { console.error(error instanceof Error ? error.message : 'Runner failed.'); process.exitCode = 2; }
