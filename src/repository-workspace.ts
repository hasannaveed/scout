import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initProject } from './init.ts';
import { parseCatalog, saveCatalog } from './catalog.ts';
import { loadProject } from './project.ts';
import type { AnalysisPlan } from './repository-analysis.ts';
import type { RepositorySnapshot } from './repository.ts';
import type { CodexConfig } from './agent.ts';

export async function createRepositoryWorkspace(directory: string, snapshot: RepositorySnapshot, plan: AnalysisPlan, options: { name: string; baseUrl: string; recommendationIds: string[]; agent: CodexConfig }) {
  if (snapshot.fingerprint !== plan.repositoryFingerprint || snapshot.root !== plan.root) throw new Error('Scan and coverage plan do not match. Analyze this repository again.');
  if (typeof options.name !== 'string' || !options.name.trim() || options.name.length > 200) throw new Error('Enter a project name.');
  if (!Array.isArray(options.recommendationIds) || !options.recommendationIds.length || new Set(options.recommendationIds).size !== options.recommendationIds.length) throw new Error('Select recommendations to export.');
  const selected = options.recommendationIds.map(id => { const item = plan.recommendations.find(r => r.id === id); if (!item || item.disposition === 'rejected') throw new Error('Choose recommendations from the current plan.'); return item; });
  let baseUrl = '';
  if (options.baseUrl) { const url = new URL(options.baseUrl); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) test URL without embedded credentials.'); baseUrl = url.href; }
  const tasks = selected.filter(r => r.kind === 'browser').map(r => ({ id: `scout.${r.id}`, title: r.title, status: 'draft', goal: r.goal, data: {},
    checks: r.checks.map((description, i) => ({ id: `check-${i + 1}`, description })), setup: { requirements: r.preconditions, roles: r.roles, unresolvedAssumptions: r.assumptions }, effects: r.effects,
    sources: r.references.map(ref => { const file = snapshot.files.find(f => f.id === ref.sourceId); if (!file) throw new Error('Missing source evidence.'); return { file: file.file, line: ref.line, fingerprint: file.fingerprint }; }) }));
  const catalog = parseCatalog({ version: 1, tasks, suites: tasks.length ? [{ id: 'repository-review', title: 'Repository browser tasks', taskIds: tasks.map(t => t.id) }] : [] });
  const projectPath = await initProject(directory);
  const project = JSON.parse(await readFile(projectPath, 'utf8'));
  // Keep connection code as a reviewable scaffold; never execute generated repository code.
  project.name = options.name.trim(); project.sourceRoot = snapshot.root; project.agent = options.agent; project.adapter.options.baseUrl = baseUrl;
  await writeFile(projectPath, JSON.stringify(project, null, 2) + '\n');
  await saveCatalog(join(directory, 'catalog.json'), catalog);
  await writeFile(join(directory, 'coverage-plan.json'), JSON.stringify({ ...plan, recommendations: selected }, null, 2) + '\n');
  const obligations = selected.map(r => `${r.title} (${r.kind})\nPrerequisites: ${r.preconditions.join('; ') || 'Review starting state.'}\nChecks: ${r.checks.join('; ')}\nEffects: ${r.effects.join('; ') || 'Confirm allowed effects.'}`).join('\n\n');
  await writeFile(join(directory, 'integration-requirements.txt'), obligations + '\n');
  await writeFile(join(directory, 'README.md'), `# ${options.name.trim()} — Scout draft workspace\n\nGenerated from ${snapshot.root}. No tests have run and no tasks are approved.\n\n${tasks.length} browser task drafts are in catalog.json. All ${selected.length} selected recommendations, including API/unit/integration/manual cases, are in coverage-plan.json. Those other test types are recommendations for your application's test runner, not Scout browser tasks.\n\n## Finish the connection\n\n1. Set the test app URL in project.json (${baseUrl || 'not provided'}).\n2. Implement isolated setup, authentication, reset/cleanup, and read-only verification in adapter.ts, using integration-requirements.txt. The generated verifier returns unknown until implemented.\n3. Resolve the questions and assumptions in coverage-plan.json. Supply synthetic task data; none was invented.\n4. Review each browser task's goal, checks and permitted effects before approving it.\n5. Open this project with Scout: npm run cli -- review --project <absolute path to this project.json>\n\nThe source repository was not modified. sourceRoot keeps task evidence linked to the original repository.\n`);
  await loadProject(projectPath);
  return { projectPath, directory, browserTasks: tasks.length, recommendations: selected.length };
}
