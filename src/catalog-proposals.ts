import type { AnalysisPlan } from './repository-analysis.ts';
import type { RepositorySnapshot } from './repository.ts';
import type { Catalog } from './catalog.ts';
import { parseTask, taskDigest } from './catalog.ts';

export function catalogProposals(plan: AnalysisPlan, snapshot: RepositorySnapshot, catalog: Catalog) {
  if (plan.repositoryFingerprint !== snapshot.fingerprint) throw new Error('Reanalyze changed source before proposing catalog updates.');
  return plan.recommendations.filter(r => r.kind === 'browser' && r.disposition === 'accepted').map(r => {
    const id = `scout.${r.id}`, old = catalog.tasks.find(t => t.id === id);
    const sources = r.references.map(ref => { const f = snapshot.files.find(f => f.id === ref.sourceId); if (!f) throw new Error('Missing source evidence.'); return { file: f.file, line: ref.line, fingerprint: f.fingerprint }; });
    // Existing reviewer-authored goals/data/checks/setup are preserved. Changed evidence requires review.
    const task = parseTask(old ? { ...old, status: 'needs_review', approval: undefined, sources } : { id, title: r.title, goal: r.goal, status: 'draft', data: {}, setup: { requirements: r.preconditions, roles: r.roles, unresolvedAssumptions: r.assumptions }, effects: r.effects, checks: r.checks.map((description, i) => ({ id: `check-${i + 1}`, description })), sources });
    return { id, recommendationId: r.id, kind: old ? 'review_existing' : 'add', previousDigest: old ? taskDigest(old) : null, task, proposalDigest: taskDigest(task), changed: !old || taskDigest(old) !== taskDigest(task) };
  }).filter(p => p.changed);
}
