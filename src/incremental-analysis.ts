import { dirname, posix } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AnalysisPlan, Recommendation } from './repository-analysis.ts';
import type { RepositorySnapshot } from './repository.ts';

export function sourceChanges(previous: RepositorySnapshot, next: RepositorySnapshot) {
  const before = new Map(previous.files.map(f => [f.id, f]));
  const added = next.files.filter(f => !before.has(f.id)).map(f => f.id);
  const changed = next.files.filter(f => before.has(f.id) && before.get(f.id)!.fingerprint !== f.fingerprint).map(f => f.id);
  const removed = previous.files.filter(f => !next.files.some(n => n.id === f.id)).map(f => f.id);
  const affected = new Set([...added, ...changed, ...removed]);
  // Conservative fallback for shared policy/schema/config changes and languages without a local import resolver.
  const changes = [...previous.files, ...next.files].filter(f => affected.has(f.id));
  const full = changes.some(f => f.categories.some(c => ['schema', 'authorization', 'configuration'].includes(c)) || !/\.[cm]?[jt]sx?$/.test(f.file));
  if (full) next.files.forEach(f => affected.add(f.id));
  else {
    let grew = true;
    while (grew) { grew = false; for (const f of next.files) {
      if (affected.has(f.id)) continue;
      const imports = f.signals.flatMap(s => [...s.text.matchAll(/(?:from\s*|import\s*|require\s*\()\s*['"](\.[^'"]+)['"]/g)].map(m => posix.normalize(posix.join(dirname(f.file), m[1]))));
      const dependencies = [...previous.files, ...next.files].filter(d => imports.some(i => d.file === i || d.file.replace(/\.[cm]?[jt]sx?$/, '') === i || d.file.replace(/\/index\.[cm]?[jt]sx?$/, '') === i));
      if (dependencies.some(d => affected.has(d.id))) { affected.add(f.id); grew = true; }
    } }
  }
  return { added, changed, removed, affected: [...affected], mode: full ? 'full' : 'incremental', note: full ? 'Shared configuration/policy/schema or unsupported imports require broad analysis.' : 'Changed files and known relative-import dependents. Dynamic imports and cross-language relationships may require full analysis.' };
}
const content = ({ disposition: _, ...r }: Recommendation) => JSON.stringify(r);
export function mergeAnalysis(previous: AnalysisPlan | undefined, next: AnalysisPlan, snapshot: RepositorySnapshot, affected?: string[]) {
  if (!previous || previous.root !== next.root) return { plan: next, changes: { added: next.recommendations.map(r => r.id), changed: [], removed: [], retained: [] } };
  const scope = affected && new Set(affected);
  const preserved = scope ? previous.recommendations.filter(r => r.references.every(ref => !scope.has(ref.sourceId)) && !next.recommendations.some(n => n.id === r.id)) : [];
  const recommendations = [...next.recommendations, ...preserved];
  const changed: string[] = [], retained: string[] = [], added: string[] = [];
  for (const r of recommendations) {
    const old = previous.recommendations.find(p => p.id === r.id);
    const sameEvidence = old?.references.every(ref => previous.excerpts.filter(e => e.sourceId === ref.sourceId).every(e => snapshot.files.find(f => f.id === ref.sourceId)?.fingerprint === e.fingerprint));
    if (old && content(old) === content(r) && sameEvidence) { r.disposition = old.disposition; retained.push(r.id); }
    else { r.disposition = 'pending'; (old ? changed : added).push(r.id); }
  }
  const excerpts = [...next.excerpts, ...(scope ? previous.excerpts.filter(e => !scope.has(e.sourceId) && snapshot.files.some(f => f.id === e.sourceId && f.fingerprint === e.fingerprint)) : [])];
  const analyzedFiles = [...new Set(excerpts.map(e => e.sourceId))];
  const plan = { ...next, id: randomUUID(), recommendations, excerpts, analyzedFiles, inventoryFiles: snapshot.files.length, omittedFiles: snapshot.files.filter(f => !analyzedFiles.includes(f.id)).map(f => f.file),
    components: [...next.components, ...(scope ? previous.components.filter(c => c.references.every(r => !scope.has(r.sourceId))) : [])],
    questions: [...next.questions, ...(scope ? previous.questions.filter(c => c.references.every(r => !scope.has(r.sourceId))) : [])],
    limitations: [...next.limitations, ...(scope ? ['Incremental analysis reused unchanged source evidence and recommendations. Dependency detection is conservative, not a complete semantic graph.'] : [])] };
  return { plan, changes: { added, changed, retained, removed: previous.recommendations.filter(r => !recommendations.some(n => n.id === r.id)).map(r => r.id) } };
}
