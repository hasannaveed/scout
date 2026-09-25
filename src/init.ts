import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function initProject(directory: string) {
  const root = resolve(directory);
  // An existing directory is deliberately not overwritten.
  await mkdir(root, { recursive: false });
  await writeFile(join(root, 'project.json'), JSON.stringify({ version: 1, name: 'My application', catalog: './catalog.json',
    adapter: { module: './adapter.ts', options: { baseUrl: 'http://127.0.0.1:3000' } },
    agent: { provider: 'codex', reasoningEffort: 'low' }, maxActions: 20, timeoutMs: 180000, retainVideo: 'all', artifacts: './artifacts' }, null, 2) + '\n');
  await writeFile(join(root, 'catalog.json'), JSON.stringify({ version: 1, tasks: [{ id: 'example.goal', title: 'Define your first user goal', status: 'draft',
    goal: 'Replace this with a concrete user outcome.', data: {}, checks: [{ id: 'outcome', description: 'Replace this with an independently observable completion requirement.' }], setup: {}, effects: [] }], suites: [] }, null, 2) + '\n');
  await writeFile(join(root, 'adapter.ts'), `// Trusted app-specific adapter. Read docs/adapters.md before connecting an app.
// Do not expose private setup or verification information to the task agent.
export function createAdapter(options: { baseUrl: string }) {
  return {
    id: 'my-application',
    async prepare({ task, signal, deferCleanup }: any) {
      signal.throwIfAborted();
      if (!options.baseUrl) throw new Error('Set the test app URL in project.json before running tasks.');
      // Provision an isolated test account/namespace here. Register cleanup immediately:
      // deferCleanup('test namespace', async () => { ... });
      // Return storageState if this task should start authenticated.
      return {
        startUrl: options.baseUrl,
        async verify(page: any) {
          // Read state and/or inspect visible persisted results. Never create or repair the outcome.
          return task.checks.map((check: any) => ({ id: check.id, name: check.description,
            status: 'unknown', reason: 'Implement an independent app-specific verifier before running this task.' }));
        },
        classify() {
          // Attribute captured errors using app requirements, never timestamps alone.
          // Unclassified browser errors remain unresolved automatically.
          return [];
        },
      };
    },
  };
}
`);
  await writeFile(join(root, 'README.md'), `# Connect your application\n\n1. Set the test website baseUrl in project.json.\n2. Implement isolated setup, authentication, read-only verification, and cleanup in adapter.ts.\n3. Replace the draft catalog task with a real goal, data, effects, and completion checks.\n4. Run the project doctor, review and approve the task, then execute it.\n\nThe generated verifier returns unknown until implemented. It cannot create a false pass.\n`);
  return join(root, 'project.json');
}
