import { dirname, resolve } from 'node:path';
import { realpath } from 'node:fs/promises';
import { loadProject } from './project.ts';
import { loadCatalog } from './catalog.ts';
import { readJson } from './history.ts';
import { writeJsonAtomic } from './storage.ts';
import { initProject } from './init.ts';

type Entry = { path: string; name: string; sourceRoot: string; openedAt: string };
export async function createProjectLibrary(path: string, initial: string) {
  let entries: Entry[] = (await readJson(path))?.entries ?? [];
  const service = {
    async register(input: string) {
      if (typeof input !== 'string' || !input.trim()) throw new Error('Enter a project.json path.');
      const projectPath = await realpath(resolve(input)), project = await loadProject(projectPath); await loadCatalog(project.catalog);
      const entry = { path: projectPath, name: project.name, sourceRoot: project.sourceRoot ?? dirname(projectPath), openedAt: new Date().toISOString() };
      entries = [entry, ...entries.filter(e => e.path !== projectPath)]; await writeJsonAtomic(path, { version: 1, entries }); return entry;
    },
    async create(directory: string) { if (typeof directory !== 'string' || !directory.trim()) throw new Error('Choose a new project directory.'); return this.register(await initProject(directory)); },
    async remove(input: string, current: string) { if (resolve(input) === resolve(current)) throw new Error('Cannot remove the currently open project.'); entries = entries.filter(e => e.path !== input); await writeJsonAtomic(path, { version: 1, entries }); },
    list() { return entries; },
  };
  await service.register(initial); return service;
}
