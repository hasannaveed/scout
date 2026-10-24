import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, realpath, readdir } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';

test('both host manifests and marketplaces resolve the same self-contained portable Scout skill', async () => {
  const root = resolve('integrations/scout');
  const read = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
  const portable = await read(join(root, 'plugin.json')), codex = await read(join(root, '.codex-plugin/plugin.json')), claude = await read(join(root, '.claude-plugin/plugin.json'));
  for (const host of [codex, claude]) { assert.equal(host.name, portable.name); assert.equal(host.version, portable.version); }
  assert.equal(portable.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  const skillRoot = await realpath(resolve(root, codex.skills)); assert.ok(skillRoot.startsWith(root + sep));
  const skill = await readFile(join(skillRoot, 'scout', 'SKILL.md'), 'utf8');
  assert.match(skill, /^---\nname: scout\n/);
  for (const [, target] of skill.matchAll(/\]\((references\/[^)]+)\)/g)) {
    const path = await realpath(join(skillRoot, 'scout', target)); assert.ok(path.startsWith(root + sep)); assert.ok((await readFile(path, 'utf8')).length > 100);
  }
  // No hooks, agent overrides or tool servers are installed by this instruction-only package.
  assert.deepEqual((await readdir(root)).sort(), ['.claude-plugin', '.codex-plugin', 'plugin.json', 'skills']);
  const codexMarket = await read('integrations/.agents/plugins/marketplace.json'), claudeMarket = await read('integrations/.claude-plugin/marketplace.json');
  assert.equal(await realpath(resolve('integrations', codexMarket.plugins[0].source.path)), root);
  assert.equal(await realpath(resolve('integrations', claudeMarket.plugins[0].source)), root);
});
