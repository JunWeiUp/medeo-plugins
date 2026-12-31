import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
const read = p => readFile(new URL(p, import.meta.url), 'utf8'), json = async p => JSON.parse(await read(p));

test('every language has the same texts with the same blanks, and a title for every command', async () => {
  const { localization, commands } = await json('../manifest.json'), blanks = text => [...text.matchAll(/\{\w+\}/g)].map(m => m[0]).sort();
  const base = await json(`../${localization.catalogs[localization.default_locale]}`);
  for (const { id, title } of commands) assert.equal(base[`command.${id}`], title);
  for (const path of Object.values(localization.catalogs)) {
    const texts = await json(`../${path}`);
    assert.deepEqual(Object.keys(texts).sort(), Object.keys(base).sort(), path);
    for (const [key, text] of Object.entries(texts)) { assert.ok(text, `${path} ${key}`); assert.deepEqual(blanks(text), blanks(base[key]), `${path} ${key}`); }
  }
});
const sources = async (folder = '../src/') => (await Promise.all((await readdir(new URL(folder, import.meta.url), { withFileTypes: true })).map(e => e.isDirectory() ? sources(`${folder}${e.name}/`) : read(folder + e.name)))).join('\n');
test('every text the code asks for is there, and none that nobody asks for', async () => {
  const base = await json('../locales/en.json'), code = await sources(), asked = [...code.matchAll(/(?:\btr\(|'|`)([a-z][\w]*(?:\.[\w]+)+)['`]/g)].map(m => m[1]);
  const direct = [...code.matchAll(/\btr\('([\w.]+)'/g)].map(m => m[1]);
  assert.ok(direct.length > 40);
  assert.deepEqual([...new Set(direct)].filter(key => !(key in base)), []);
  // Those put together: `state.${row.state}`.
  const heads = [...code.matchAll(/`([a-z][\w]*(?:\.[\w]+)*\.)\$\{/g)].map(m => m[1]), used = key => asked.includes(key) || heads.some(h => key.startsWith(h)) || /^(command|config|launcher|plugin)\./.test(key) || (key.endsWith('.one') && used(key.slice(0, -4)));
  assert.deepEqual(Object.keys(base).filter(key => !used(key)), []);
});
test('the pages of the eight displays are the same but for their number', async () => {
  for (const page of ['side', 'panel']) {
    const first = await read(`../ui/${page}-1.html`);
    for (let n = 2; n <= 8; n++) assert.equal(await read(`../ui/${page}-${n}.html`), first.replace('data-n="1"', `data-n="${n}"`));
  }
});
test('PRD, table 2-5: no window of ours says "container", and the old names are gone', async () => {
  for (const lang of ['zh-CN', 'zh-TW', 'en']) for (const [key, text] of Object.entries(await json(`../locales/${lang}.json`))) assert.ok(!/容器|工作界面|工作介面|未归位|未歸位|^窗口切换$|「窗口切换」|container|In no |[Ss]et aside/.test(text), `${lang} ${key}: ${text}`);
});
