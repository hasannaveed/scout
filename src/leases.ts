import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { writeJsonAtomic } from './storage.ts';

export async function acquireLease(root: string, resource: string, owner: string) {
  await mkdir(root, { recursive: true });
  const path = join(root, createHash('sha256').update(resource).digest('hex'));
  try { await mkdir(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return undefined; throw error; }
  const token = randomUUID(), info = { resource, owner, token, pid: process.pid, status: 'leased', acquiredAt: new Date().toISOString() };
  try { await writeFile(join(path, 'lease.json'), JSON.stringify(info), { flag: 'wx' }); }
  catch (error) { await rm(path, { recursive: true, force: true }); throw error; }
  return { resource, async release(clean: boolean, reason?: string) {
    const current = JSON.parse(await readFile(join(path, 'lease.json'), 'utf8'));
    if (current.token !== token) throw new Error('Lease ownership changed.');
    if (clean) await rm(path, { recursive: true });
    else await writeJsonAtomic(join(path, 'lease.json'), { ...current, status: 'quarantined', reason, quarantinedAt: new Date().toISOString() });
  } };
}

export async function listLeases(root: string) {
  const { readdir } = await import('node:fs/promises');
  const result = [];
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
    try { result.push({ id: entry.name, ...JSON.parse(await readFile(join(root, entry.name, 'lease.json'), 'utf8')) }); }
    catch { result.push({ id: entry.name, status: 'unknown', resource: 'Incomplete lease; inspect files manually.' }); }
  }
  return result;
}
export async function releaseInspectedLease(root: string, id: string, token: string, acknowledged: boolean) {
  if (!/^[a-f0-9]{64}$/.test(id) || !acknowledged) throw new Error('Confirm cleanup inspection before releasing a lease.');
  const path = join(root, id), info = JSON.parse(await readFile(join(path, 'lease.json'), 'utf8'));
  if (info.token !== token) throw new Error('Lease ownership changed. Reload before releasing.');
  if (info.status !== 'quarantined') {
    try { process.kill(info.pid, 0); throw new Error('The lease owner is still running.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  }
  await rm(path, { recursive: true }); return info;
}
