// How src/syncer.ts talks to Medeo and in which order it stores, with a Medeo that refuses, pages and breaks off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN } from '../src/apps.ts';
import { syncer } from '../src/syncer.ts';
import { shelf } from '../src/store.ts';
import { NONE } from '../src/workspaces.ts';

const box = (slot, app, id = `c${slot}`) => ({ id, slot, name: app, rules: [{ app, ids: [] }] });
/** Records as `storage.sync_*` keeps them, a few to a page. */
export function setup({ containers = [], disk: stored = {}, records = {}, state = {} } = {}) {
  const log = [], disk = new Map(Object.entries(stored)), it = { log, disk, records: new Map(Object.entries(records)), local: { containers, workspaces: NONE, apps: [] }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5, ...state }, large: new Set(), fail: {} };
  const ports = {
    now: () => 1000, id: () => 'mark', local: () => it.local, book: () => BUILT_IN,
    async call(method, args) {
      log.push(method);
      if (it.fail[method]) throw new Error(it.fail[method]);
      if (method === 'sync_state') return { ...it.state };
      if (method === 'sync_list') { const ids = [...it.records.keys()].sort().filter(id => id > (args.after ?? '')), page = ids.slice(0, 2); return { items: page.map(id => ({ id, fields: structuredClone(it.records.get(id)) })), next: ids.length > 2 ? page[1] : null }; }
      if (args.items.some(i => it.large.has(i.id))) throw new Error('sync_record_too_large');
      for (const i of args.items) if (i.deleted) it.records.delete(i.id); else it.records.set(i.id, { ...it.records.get(i.id), ...i.fields });
      return { ...it.state };
    },
    async apply(done) { log.push('apply'); if (it.fail.apply) throw new Error('storage_failed'); it.local = done.next; },
  };
  const start = async (able = true) => { const s = syncer(ports, shelf({ get: async key => structuredClone(disk.get(key) ?? null), set: async (key, value) => { log.push(`set ${key}`); disk.set(key, structuredClone(value)); } })); await s.load(able); return s; };
  return Object.assign(it, { start });
}
const slots = it => it.local.containers.map(c => `${c.slot} ${c.name}`);

test('an older Medeo is asked nothing', async () => {
  const it = setup({ containers: [box(1, 'Code')] }), s = await it.start(false);
  assert.deepEqual([await s.round(), s.on(), it.log], [undefined, false, []]);
});

test('off, or not read yet: nothing goes and nothing comes', async () => {
  for (const state of [{ enabled: false, status: 'off' }, { status: 'waiting', last_synced_at: null }, { enabled: false, status: 'signed_out', last_synced_at: null }]) {
    const it = setup({ containers: [box(1, 'Code')], state }), s = await it.start();
    await s.round();
    assert.deepEqual([it.log, s.state().status], [['sync_state'], state.status]);
  }
});

test('Medeo first, then this computer, then the note that both agree; page after page', async () => {
  const it = setup({ containers: [box(1, 'Code')], records: Object.fromEntries([2, 3, 4, 5, 6].map(n => [`c-r${n}`, { slot: n, name: `R${n}`, rules: [], made: n }])) }), s = await it.start();
  await s.round();
  assert.deepEqual(it.log, ['sync_state', 'sync_list', 'sync_list', 'sync_list', 'sync_put', 'apply', 'set synced', 'sync_state']);
  assert.deepEqual(slots(it), ['1 Code', '2 R2', '3 R3', '4 R4', '5 R5', '6 R6']);
  it.log.length = 0;
  await s.round();
  assert.deepEqual(it.log.filter(l => /put|set/.test(l)), [], 'nothing is written when nothing changed');
});

test('one record that is too large does not keep the others here, and is not taken for removed', async () => {
  const it = setup({ containers: [box(1, 'Code'), box(2, 'Chat'), box(3, 'Mail')] }), s = await it.start();
  it.large.add('c-c2');
  await s.round();
  assert.deepEqual([[...it.records.keys()].sort(), s.state().refused], [['account', 'c-c1', 'c-c3'], 1]);
  await (await it.start()).round();
  assert.deepEqual(slots(it), ['1 Code', '2 Chat', '3 Mail']);
  it.large.clear();
  await s.round();
  assert.deepEqual([it.records.has('c-c2'), s.state().refused], [true, 0]);
});

test('signed out in the middle, or the disk fails: nothing is noted, and the next round makes it good', async () => {
  for (const fail of [{ sync_put: 'sync_signed_out' }, { sync_list: 'sync_unavailable' }, { apply: true }]) {
    const it = setup({ containers: [box(1, 'Code')], records: { 'c-r2': { slot: 2, name: 'R2', rules: [], made: 2 } } }), s = await it.start();
    it.fail = fail;
    await assert.rejects(s.round());
    assert.deepEqual([it.disk.has('synced'), slots(it)], [false, ['1 Code']]);
    it.fail = {};
    await s.round();
    assert.deepEqual([slots(it), it.records.has('c-c1')], [['1 Code', '2 R2'], true]);
  }
});

test('off for a while, or somebody else was signed in: on again, both sides are put together and nothing is removed there', async () => {
  const it = setup({ containers: [box(1, 'Code'), box(2, 'Chat')] }), s = await it.start(), on = it.state;
  await s.round();
  it.state = { enabled: false, status: 'off', pending: false, last_synced_at: null };
  it.local = { ...it.local, containers: [box(1, 'Code'), box(3, 'Mail')] };
  it.log.length = 0;
  await s.round(); await s.round();
  assert.deepEqual(it.log, ['sync_state', 'set synced', 'sync_state'], 'noted once');
  // Medeo is started again, and the user agrees.
  it.state = on;
  const again = await it.start();
  await again.round();
  assert.deepEqual([slots(it), [...it.records.keys()].sort()], [['1 Code', '2 Chat', '3 Mail'], ['account', 'c-c1', 'c-c2', 'c-c3']]);
  // Signed out is not off: what is removed then is removed there afterwards.
  it.state = { ...on, enabled: false, status: 'signed_out', last_synced_at: null };
  it.local = { ...it.local, containers: it.local.containers.filter(c => c.id !== 'c2') };
  await again.round();
  it.state = on;
  await again.round();
  assert.deepEqual([slots(it), it.records.has('c-c2')], [['1 Code', '3 Mail'], false]);
});

test('what a later version noted is left alone, and with it all of this', async () => {
  const it = setup({ containers: [box(1, 'Code')], disk: { synced: { version: 3 } } }), s = await it.start();
  await s.round();
  assert.deepEqual([s.on(), it.log], [false, []]);
});
