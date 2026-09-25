import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';

function header(name: string, size: number) {
  const block = Buffer.alloc(512);
  const text = (value: string, offset: number, length: number) => block.write(value, offset, Math.min(Buffer.byteLength(value), length), 'utf8');
  text(name, 0, 100); text('0000644\0', 100, 8); text('0000000\0', 108, 8); text('0000000\0', 116, 8);
  text(size.toString(8).padStart(11, '0') + '\0', 124, 12); text('00000000000\0', 136, 12);
  block.fill(32, 148, 156); text('0', 156, 1); text('ustar\0', 257, 6); text('00', 263, 2);
  text(block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return block;
}
// Portable tar.gz: only ordinary evidence files, never symlinks or external paths.
export function evidenceBundle(directory: string, review: unknown) {
  async function* entries() {
    const note = Buffer.from(JSON.stringify(review, null, 2) + '\n');
    yield header('review.json', note.length); yield note;
    if (note.length % 512) yield Buffer.alloc(512 - note.length % 512);
    async function* files(folder: string, prefix = ''): AsyncGenerator<Buffer> {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name.endsWith('.tmp')) continue;
        const name = prefix + entry.name, path = join(folder, entry.name);
        if (entry.isDirectory() && ['screenshots', 'video', 'clips'].includes(entry.name) && !prefix) yield* files(path, name + '/');
        else if (entry.isFile() && !entry.name.endsWith('.pending.webm') && Buffer.byteLength(name) <= 100 && (prefix || ['input.json', 'brief.json', 'attempt.json', 'result.json', 'ux.json', 'events.jsonl', 'report.html'].includes(basename(path)))) {
          const info = await lstat(path); if (!info.isFile()) continue;
          yield header(name, info.size);
          for await (const chunk of createReadStream(path)) yield chunk as Buffer;
          if (info.size % 512) yield Buffer.alloc(512 - info.size % 512);
        }
      }
    }
    yield* files(directory); yield Buffer.alloc(1024);
  }
  const input = Readable.from(entries()), output = createGzip();
  input.on('error', error => output.destroy(error)); output.on('close', () => input.destroy());
  return input.pipe(output);
}
