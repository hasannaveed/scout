import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';

export type Candidate = { id: string; title: string; file: string; line: number; excerpt: string; fingerprint: string; confidence: 'candidate'; assumptions: string[] };
// Read-only, bounded source discovery. Never evaluates or imports repository code.
export async function discover(repository: string): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  let files = 0;
  const ignored = new Set(['node_modules', '.git', '.codex', '.agents', 'artifacts', 'dist', 'build', 'graphify-out', 'coverage', 'review']);
  async function scan(directory: string, depth: number) {
    if (depth > 8 || files >= 1500 || candidates.length >= 150) return;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ignored.has(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await scan(path, depth + 1);
      else if (entry.isFile() && ['.html', '.tsx', '.jsx', '.vue', '.svelte'].includes(extname(path))) {
        if (++files > 1500 || (await stat(path)).size > 200_000) continue;
        const source = await readFile(path, 'utf8');
        const fingerprint = createHash('sha256').update(source).digest('hex');
        source.split('\n').forEach((line, index) => {
          for (const match of line.matchAll(/<(?:button|h1|h2|label)\b[^>]*>([^<{}]{3,100})</gi)) {
            const title = match[1].trim();
            if (!title || candidates.length >= 150) continue;
            candidates.push({ id: createHash('sha256').update(`${relative(repository, path)}:${index}:${title}`).digest('hex').slice(0, 16),
              title, file: relative(repository, path), line: index + 1, excerpt: match[0].slice(0, -1), fingerprint, confidence: 'candidate',
              assumptions: ['UI text is source evidence, not a verified capability.', 'Define the role, starting state, side effects, and independent checks before approval.'] });
          }
        });
      }
    }
  }
  await scan(repository, 0);
  return candidates;
}
