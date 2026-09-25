import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const ffmpeg: string | null = createRequire(import.meta.url)('ffmpeg-static');
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Mask } from './execution.ts';

function processMedia(args: string[], input?: Buffer, allowNonzero = false): Promise<{ bytes: Buffer; diagnostic: string }> {
  if (!ffmpeg) throw new Error('FFmpeg is unavailable for this platform.');
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-protocol_whitelist', 'file,pipe', ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = []; let size = 0, diagnostic = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 120000);
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 24_000_000) child.kill('SIGKILL'); else chunks.push(chunk); });
    child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-16000); });
    child.on('error', () => { clearTimeout(timer); reject(new Error('Could not start the installed FFmpeg binary.')); });
    child.on('close', code => { clearTimeout(timer); if (timedOut || size > 24_000_000 || (code !== 0 && !allowNonzero)) reject(new Error('Media processing failed or exceeded its limit.')); else resolve({ bytes: Buffer.concat(chunks), diagnostic }); });
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}
const filters = (masks: Mask[]) => masks.map(m => `drawbox=x=${m.x}:y=${m.y}:w=${m.width}:h=${m.height}:color=black:t=fill`).join(',');
export async function maskScreenshot(bytes: Buffer, masks: Mask[]) {
  if (!masks.length) return bytes;
  return (await processMedia(['-f', 'image2pipe', '-i', 'pipe:0', '-vf', filters(masks), '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], bytes)).bytes;
}
export async function maskRecording(source: string, destination: string, masks: Mask[]) {
  await mkdir(dirname(destination), { recursive: true }); const temporary = destination + '.pending.webm';
  try {
    await processMedia(['-y', '-i', source, '-vf', filters(masks), '-an', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '20', '-b:v', '1M', temporary]);
    await rename(temporary, destination);
  } finally { await rm(temporary, { force: true }); await rm(source, { force: true }); }
}
export async function videoDuration(source: string) {
  const { diagnostic } = await processMedia(['-i', source], undefined, true);
  const match = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(diagnostic);
  if (!match) throw new Error('The recording has no readable duration.');
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}
export async function createClip(source: string, destination: string, start: number, end: number) {
  const duration = await videoDuration(source);
  if (![start, end].every(Number.isFinite) || start < 0 || end <= start || start >= duration || end - start > 120) throw new Error('Select a valid interval of at most 120 seconds within the recording.');
  end = Math.min(end, duration); await mkdir(dirname(destination), { recursive: true });
  const temporary = destination + '.pending.webm';
  try {
    await processMedia(['-y', '-i', source, '-ss', String(start), '-t', String(end - start), '-an', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '20', '-b:v', '1M', temporary]);
    await rename(temporary, destination); return { start, end };
  } finally { await rm(temporary, { force: true }); }
}
