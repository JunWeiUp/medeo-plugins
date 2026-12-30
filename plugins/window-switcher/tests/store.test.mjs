import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP, shelf } from '../src/store.ts';

const OLD = { version: 1, containers: [{ id: 'c1', slot: 1, name: 'x', rules: [], unknown: 'as it is' }] };
function memory(values = {}, failing = () => false) {
  const map = new Map(Object.entries(values)), sets = [];
  return { map, sets, get: async key => { if (failing('get', key)) throw new Error('storage_failed'); return map.get(key) ?? null; }, set: async (key, value) => { if (failing('set', key)) throw new Error('storage_quota'); sets.push(key); map.set(key, structuredClone(value)); } };
}
const read = v => Array.isArray(v.list) ? v.list : undefined;

test('nothing stored yet: it can be used, and is written with the containers of before kept aside first', async () => {
  const m = memory({ containers: OLD }), s = shelf(m);
  assert.deepEqual(await s.load('apps', read, []), { value: [], usable: true });
  await s.save('apps', { version: 2, list: [1] });
  await s.save('apps', { version: 2, list: [2] });
  assert.deepEqual(m.sets, [BACKUP, 'apps', 'apps']);
  assert.deepEqual([m.map.get(BACKUP), m.map.get('containers')], [OLD, OLD], 'exactly as they were');
});

test('the copy is made once and never again, also after a restart', async () => {
  const m = memory({ containers: OLD, [BACKUP]: { version: 1, containers: [] } });
  await shelf(m).save('apps', { version: 2, list: [] });
  assert.deepEqual(m.map.get(BACKUP).containers, []);
});

test('without a copy nothing new is written', async () => {
  const m = memory({ containers: OLD }, (what, key) => what === 'set' && key === BACKUP);
  await assert.rejects(shelf(m).save('apps', { version: 2, list: [] }));
  assert.deepEqual([...m.map.keys()], ['containers']);
});

test('of a later version, unreadable or not to be had: off, and left as it is', async () => {
  for (const value of [{ version: 3, list: [1] }, { list: [1] }, 'text', { version: 2, list: 'no' }, []]) {
    const m = memory({ apps: value }), s = shelf(m);
    assert.deepEqual(await s.load('apps', read, []), { value: [], usable: false }, JSON.stringify(value));
    await assert.rejects(s.save('apps', { version: 2, list: [] }), /storage_failed/);
    assert.deepEqual(m.map.get('apps'), value);
  }
  const s = shelf(memory({ apps: { version: 2, list: [1] } }, what => what === 'get'));
  assert.equal((await s.load('apps', read, [])).usable, false);
  await assert.rejects(s.save('apps', { version: 2, list: [] }));
});
