import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';

export const repositoryLimits = { entries: 20000, files: 2500, depth: 20, fileBytes: 512000, totalBytes: 24000000 };
export type SourceFile = { id: string; file: string; fingerprint: string; bytes: number; lines: number; categories: string[]; signals: { line: number; text: string }[] };
export type RepositorySnapshot = { root: string; fingerprint: string; scannedAt: string; files: SourceFile[]; skipped: Record<string, number>; limitations: string[]; gitIgnore: boolean; totalBytes: number };
export type SourceExcerpt = { sourceId: string; file: string; fingerprint: string; startLine: number; endLine: number; text: string };
const ignored = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'coverage', 'artifacts', 'graphify-out', '__pycache__', 'venv', 'env', 'bin', 'obj', 'Pods', 'DerivedData', 'logs']);
const binaryExtensions = new Set('.log .csv .png .jpg .jpeg .gif .webp .svg .ico .pdf .zip .gz .tar .mp4 .webm .mp3 .wav .woff .woff2 .ttf .eot .lock .sum .map .snap .sqlite .db .jar .class .pyc .exe .dll .so'.split(' '));
const sourceExtensions = new Set('.ts .tsx .js .jsx .mjs .cjs .mts .cts .html .vue .svelte .astro .py .rb .go .rs .java .kt .kts .cs .fs .php .swift .m .h .c .cpp .cc .ex .exs .erl .scala .clj .cljs .dart .lua .pl .r .sql .prisma .graphql .gql .proto .json .yaml .yml .toml .xml .md .mdx .txt .sh .bash .tf .hcl .conf .ini .css .scss'.split(' '));
export const sourceId = (file: string) => createHash('sha256').update(file).digest('hex').slice(0, 16);
export const fingerprint = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
function secretPath(file: string) { return /(^|[/._-])(secrets?|credentials?|tokens?|id_rsa|id_ed25519)([./_-]|$)/i.test(file) || /\.(pem|key|p12|pfx|keystore)$/i.test(file) || /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Gemfile\.lock|Cargo\.lock)$/i.test(basename(file)); }
// Defense in depth; source review is still necessary before sharing proprietary code.
export function redactSource(text: string) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, match => match.replace(/[^\n]/g, '•'))
    .replace(/((?:["']?)(?:[\w-]*(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)[\w-]*)(?:["']?)\s*[:=]\s*)(["'`])[^\n]*?\2/gi, '$1$2[REDACTED]$2')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/g, '[REDACTED]')
    .replace(/(\w+:\/\/)[^\s/:]+:[^\s/@]+@/g, '$1[REDACTED]@');
}
function classify(file: string, text: string) {
  const categories = new Set<string>();
  if (/\.(tsx|jsx|html|vue|svelte|astro|css|scss)$/.test(file) || /<(?:form|button|input)\b/.test(text)) categories.add('frontend');
  if (/(?:schema|migration|model|entities|database|\.sql$|\.prisma$|\.proto$|\.graphql$)/i.test(file) || /CREATE TABLE|@Entity|models\.Model/.test(text)) categories.add('schema');
  if (/(?:auth|permission|policy|policies|middleware|guard|role)/i.test(file) || /authorize\(|requireRole|@PreAuthorize|permission_classes/.test(text)) categories.add('authorization');
  if (/(?:route|controller|handler|service|server|api|worker|job)/i.test(file) || /app\.(get|post)|@(Get|Post|Request)Mapping|router\.|@app\./.test(text)) categories.add('backend');
  if (/(?:test|spec|__tests__|fixtures)[/._-]/i.test(file) || /\b(?:describe|it|test)\s*\(|def test_/.test(text)) categories.add('tests');
  if (/\.(md|mdx|txt)$/.test(file)) categories.add('documentation');
  if (/package\.json|pyproject|requirements|go\.mod|Cargo\.toml|Gemfile|pom\.xml|Dockerfile|compose|openapi|swagger|\.ya?ml$|\.tf$/.test(file)) categories.add('configuration');
  return categories.size ? [...categories] : ['source'];
}
const signalPattern = /\b(import|from|require|export|class|function|def|func|fn|interface|type|model|enum|CREATE|ALTER|UNIQUE|REFERENCES|CHECK|route|router|app|authorize|permission|validate|transaction|describe|test|it|throw|raise|return|fetch)\b|@(Get|Post|Put|Delete|Request|Entity|Table)|\b(required|minimum|maximum|nullable|foreignKey)\b/i;
async function gitFiles(root: string): Promise<Set<string> | undefined> {
  return new Promise(done => execFile('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'], { timeout: 5000, maxBuffer: 8000000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }, (error, stdout) => done(error ? undefined : new Set(stdout.split('\0').filter(Boolean)))));
}
async function readSafe(root: string, name: string) {
  const path = resolve(root, name), rel = relative(root, path);
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) throw new Error('Source must remain inside the selected repository.');
  let ancestor = root;
  for (const part of rel.split(sep)) { ancestor = join(ancestor, part); if ((await lstat(ancestor)).isSymbolicLink()) throw new Error('Symbolic links are excluded from source analysis.'); }
  if (await realpath(path) !== path) throw new Error('Source path changed during analysis.');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > repositoryLimits.fileBytes) throw new Error('Source is not a supported bounded regular file.');
    const buffer = Buffer.alloc(repositoryLimits.fileBytes + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > repositoryLimits.fileBytes) throw new Error('Source grew beyond the file limit.');
    const data = buffer.subarray(0, bytesRead);
    if (data.includes(0)) throw new Error('Binary file excluded.');
    return data.toString('utf8');
  } finally { await handle.close(); }
}
export async function scanRepository(directory: string, signal?: AbortSignal): Promise<RepositorySnapshot> {
  if (typeof directory !== 'string' || !directory.trim() || directory.length > 4096) throw new Error('Enter a local repository folder.');
  const root = await realpath(resolve(directory));
  if (!(await lstat(root)).isDirectory()) throw new Error('Choose a directory, not a file.');
  const allowed = await gitFiles(root), skipped: Record<string, number> = {}, files: SourceFile[] = [], limitations: string[] = [];
  let entries = 0, totalBytes = 0;
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  async function walk(folder: string, depth: number) {
    signal?.throwIfAborted();
    if (depth > repositoryLimits.depth) { skip('depth limit'); return; }
    const dirents = await readdir(folder, { withFileTypes: true });
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of dirents) {
      signal?.throwIfAborted();
      if (++entries > repositoryLimits.entries || files.length >= repositoryLimits.files || totalBytes >= repositoryLimits.totalBytes) { skip('scan budget'); return; }
      const path = join(folder, entry.name), name = relative(root, path).split(sep).join('/');
      if (entry.isSymbolicLink()) { skip('symbolic links'); continue; }
      if (entry.name.startsWith('.') || ignored.has(entry.name) || secretPath(name)) { skip('dependencies, generated or sensitive paths'); continue; }
      if (entry.isDirectory()) { await walk(path, depth + 1); continue; }
      if (!entry.isFile() || (allowed && !allowed.has(name))) { skip('Git ignored or nonregular'); continue; }
      if (binaryExtensions.has(extname(name).toLowerCase())) { skip('binary or generated'); continue; }
      const known = sourceExtensions.has(extname(name).toLowerCase()) || /^(Dockerfile|Makefile|Gemfile|Procfile|go\.mod|requirements.*\.txt)$/i.test(entry.name);
      try {
        const text = await readSafe(root, name);
        if (!known && (!text.trim() || /[\u0001-\u0008\u000e-\u001f\ufffd]/.test(text))) { skip('unsupported encoding'); continue; }
        const bytes = Buffer.byteLength(text);
        if (totalBytes + bytes > repositoryLimits.totalBytes) { skip('scan budget'); continue; }
        totalBytes += bytes;
        const lines = redactSource(text).split('\n');
        const matches = lines.flatMap((line, index) => signalPattern.test(line) ? [{ line: index + 1, text: line.trim().slice(0, 180) }] : []);
        const signals = matches.length <= 32 ? matches : Array.from({ length: 32 }, (_, index) => matches[Math.floor(index * (matches.length - 1) / 31)]);
        files.push({ id: sourceId(name), file: name, fingerprint: fingerprint(text), bytes, lines: lines.length, categories: classify(name, text), signals });
      } catch (error) { if (signal?.aborted) throw error; skip('unreadable, binary or oversized'); }
    }
  }
  await walk(root, 0);
  if (!allowed) limitations.push('Git ignore rules were unavailable. Hidden, dependency, generated and sensitive paths were excluded by built-in rules.');
  if (skipped['scan budget'] || skipped['depth limit']) limitations.push('The scan reached a size or depth limit. Analyze a narrower folder to cover omitted files.');
  if (skipped['unreadable, binary or oversized']) limitations.push('Some files could not be read or exceeded the 512 KB file limit.');
  limitations.push('Static source evidence is not proof of deployed behavior. Secret redaction is best-effort; review the source scope before model analysis.');
  return { root, scannedAt: new Date().toISOString(), files, skipped, limitations, gitIgnore: Boolean(allowed), totalBytes, fingerprint: fingerprint(JSON.stringify(files.map(f => [f.file, f.fingerprint]))) };
}
export async function readExcerpt(snapshot: RepositorySnapshot, id: string, startLine = 1, lineCount = 100): Promise<SourceExcerpt> {
  const source = snapshot.files.find(f => f.id === id);
  if (!source) throw new Error('Unknown source reference.');
  if (!Number.isInteger(startLine) || startLine < 1 || startLine > source.lines || !Number.isInteger(lineCount) || lineCount < 1 || lineCount > 160) throw new Error('Invalid source line range.');
  const text = await readSafe(snapshot.root, source.file);
  if (fingerprint(text) !== source.fingerprint) throw new Error(`Source changed: ${source.file}. Scan again before analyzing.`);
  const lines = redactSource(text).split('\n');
  const selected: string[] = []; let length = 0;
  for (const line of lines.slice(startLine - 1, startLine - 1 + lineCount)) { const part = line.slice(0, 1800); if (length + part.length > 10000) break; selected.push(part); length += part.length + 1; }
  return { sourceId: id, file: source.file, fingerprint: source.fingerprint, startLine, endLine: startLine + selected.length - 1, text: selected.map((line, i) => `${startLine + i}: ${line}`).join('\n') };
}
export function selectSources(snapshot: RepositorySnapshot, maximum: number) {
  const categories = ['configuration', 'backend', 'schema', 'authorization', 'frontend', 'tests', 'source', 'documentation'];
  const selected: SourceFile[] = [], used = new Set<string>();
  const groups = categories.map(category => snapshot.files.filter(f => f.categories.includes(category)));
  for (let i = 0; selected.length < maximum && groups.some(g => i < g.length); i++) for (const group of groups) {
    const file = group[i]; if (file && !used.has(file.id) && selected.length < maximum) { selected.push(file); used.add(file.id); }
  }
  return selected;
}
