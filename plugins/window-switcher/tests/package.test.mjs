import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const json = async p => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf8'));

test('every language has the same texts with the same blanks, and a title for every command', async () => {
  const { localization, commands } = await json('../manifest.json'), blanks = text => [...text.matchAll(/\{\w+\}/g)].map(m => m[0]).sort();
  const base = await json(`../${localization.catalogs[localization.default_locale]}`);
  for (const { id, title } of commands) assert.equal(base[`command.${id}`], title);
  for (const path of Object.values(localization.catalogs)) {
    const texts = await json(`../${path}`);
    assert.deepEqual(Object.keys(texts).sort(), Object.keys(base).sort(), path);
    for (const [key, text] of Object.entries(texts)) assert.deepEqual(blanks(text), blanks(base[key]), `${path} ${key}`);
  }
});

test('every text the code asks for is there', async () => {
  const base = await json('../locales/en.json');
  const code = (await Promise.all(['../worker.ts', '../src/panel-page.ts', '../src/targets-page.ts', '../src/sync-page.ts'].map(p => readFile(new URL(p, import.meta.url), 'utf8')))).join('\n');
  const asked = [...code.matchAll(/(?:\btr|i18n\.t)\('([\w.]+)'/g)].map(m => m[1]);
  assert.ok(asked.length > 40);
  assert.deepEqual(asked.filter(key => !(key in base)), []);
  const { PRESETS } = await import('../src/regions.ts');
  const made = [...PRESETS.map(p => `region.${p.id}`), ...['undo', 'show', 'restore', 'pause', 'resume'].flatMap(k => [`tool.${k}`, `tool.${k}.detail`]), ...['file', 'folder', 'address', 'add_file', 'add_folder'].map(k => `target.${k}`), ...['minimized', 'hidden', 'parked', 'unsure', 'screen'].map(k => `state.${k}`)];
  assert.deepEqual(made.filter(key => !(key in base)), []);
});
