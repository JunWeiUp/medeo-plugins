// The same containers on several devices: src/sync.ts alone, with a small stand-in for what Medeo keeps on the account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as sync from '../src/sync.ts';
import * as workspaces from '../src/workspaces.ts';
import { stored } from '../src/containers.ts';

const box = (slot, app, id = `c${slot}`, more = {}) => ({ id, slot, name: app, rules: [{ app, ids: [`id.${app}`] }], ...more });
const wechat = (id, name, app) => ({ id, slot: 1, name, rules: [{ app: name, ids: [app] }] });
const space = (id, name, ...containers) => ({ id, name, containers, hotkey: { mac: null, windows: null } });
const spaces = (list, extras = {}) => ({ version: 2, workspaces: list, extras });
const app = (id, ...names) => ({ id, names, mac: [], windows: [] });
/** The account as Medeo hands it out: the last word on every field, and nothing of what was deleted. */
class Account {
  records = new Map();
  list() { return [...this.records].map(([id, fields]) => ({ id, fields: structuredClone(fields) })); }
  put(items) {
    for (const item of items) {
      if (item.deleted) { this.records.delete(item.id); continue; }
      const fields = { ...this.records.get(item.id), ...structuredClone(item.fields) };
      for (const [k, v] of Object.entries(fields)) if (v === null) delete fields[k];
      this.records.set(item.id, fields);
    }
  }
  names(kind = 'c-') { return this.list().filter(r => r.id.startsWith(kind)).map(r => r.fields.name ?? r.fields.names).sort(); }
}
let clock = 1000, made = 0;
class Device {
  base = sync.NONE;
  constructor(account, containers = [], all = spaces([]), apps = []) { this.account = account; this.local = { containers, workspaces: all, apps }; }
  get slots() { return this.local.containers.map(c => `${c.slot} ${c.name}`); }
  round(refuse = []) {
    const out = sync.reconcile(this.local, this.base, this.account.list(), { now: ++clock, newId: () => `n${++made}` });
    this.account.put(out.items.filter(i => !refuse.includes(i.id)));
    this.local = out.next;
    // Through storage and back, as in the plugin.
    this.base = sync.parse(JSON.parse(JSON.stringify(out.base(new Set(refuse)))));
    return out;
  }
  quiet(why) { const out = this.round(); assert.deepEqual([out.items, out.moved, out.removed], [[], [], { containers: [], workspaces: [] }], why); return this; }
}
const pair = (one, two) => { const account = new Account(); return [new Device(account, ...one), new Device(account, ...two), account]; };

test('what one device has comes to another that has nothing, and then all is quiet', () => {
  const [a, b, account] = pair([[box(1, 'WeChat'), box(2, 'Code')], spaces([space('w1', 'Writing', 'c1', 'c2')], { c1: { role: 'main', capacity: 2, overflow: 'stack', urls: ['https://example.com/'] } }), [app('a1', '微信', 'WeChat')]], [[]]);
  a.round(); b.round();
  assert.deepEqual(b.local, a.local);
  assert.deepEqual(stored(b.local.containers), stored([box(1, 'WeChat'), box(2, 'Code')]), 'as an older plugin reads it');
  a.quiet(); b.quiet();
  assert.equal(account.records.size, 5);
});

test('a device with nothing takes nothing away from the account', () => {
  const [a, b, account] = pair([[box(1, 'WeChat'), box(2, 'Code')]], [[]]);
  a.round();
  assert.deepEqual(b.round().items, []);
  assert.deepEqual(account.names(), ['Code', 'WeChat']);
});

test('two devices change different containers, and different things of one: both stay', () => {
  const [a, b] = pair([[box(1, 'WeChat'), box(2, 'Code')]], [[]]);
  a.round(); b.round();
  a.local = { ...a.local, containers: [box(1, 'WeChat', 'c1', { name: 'Chat' }), box(2, 'Code')] };
  b.local = { ...b.local, containers: [{ ...box(1, 'WeChat'), rules: [...box(1, 'WeChat').rules, { app: 'Mail', ids: [] }] }, box(2, 'Code', 'c2', { name: 'Work' })] };
  a.round(); b.round(); a.round();
  assert.deepEqual(a.slots, ['1 Chat', '2 Work']);
  assert.deepEqual(a.local.containers[0].rules.map(r => r.app), ['WeChat', 'Mail']);
  assert.deepEqual(b.local, a.local);
  a.quiet(); b.quiet();
});

test('removed here, removed there; what was changed meanwhile elsewhere comes back whole', () => {
  const [a, b, account] = pair([[box(1, 'WeChat'), box(2, 'Code')]], [[]]);
  a.round(); b.round();
  a.local = { ...a.local, containers: [box(2, 'Code')] };
  assert.deepEqual(a.round().items, [{ id: 'c-c1', deleted: true }]);
  assert.deepEqual(b.round().removed.containers, ['c1']);
  assert.deepEqual(b.slots, ['2 Code']);
  // Both at once: the change counts.
  a.local = { ...a.local, containers: [] };
  b.local = { ...b.local, containers: [box(2, 'Code', 'c2', { name: 'Work' })] };
  a.round(); b.round(); a.round();
  assert.deepEqual([a.slots, b.slots], [['2 Work'], ['2 Work']]);
  assert.equal(account.records.get('c-c2').rules.length, 1);
});

test('the same number on two devices: the older container keeps it, the other says once where it went', () => {
  const [a, b] = pair([[box(1, 'WeChat', 'x'), box(2, 'Code', 'y')]], [[box(1, 'Chrome', 'p'), box(3, 'Notes', 'q')]]);
  a.round();
  const { moved } = b.round();
  assert.deepEqual(moved, [{ name: 'Chrome', slot: 4 }]);
  assert.deepEqual(b.slots, ['1 WeChat', '2 Code', '3 Notes', '4 Chrome']);
  assert.deepEqual(a.round().moved, []);
  assert.deepEqual(a.slots, b.slots);
  a.quiet(); b.quiet();
});

test('both made a container for the same app under the same number: it is one, under either name of the app', () => {
  const [a, b, account] = pair([[wechat('x', '微信', 'com.tencent.xinWeChat')]], [[wechat('p', 'WeChat', 'weixin-0a1b2c3d')], spaces([space('w1', 'Talk', 'p')], { p: { capacity: 3 } })]);
  a.round();
  const { renamed, moved } = b.round();
  assert.deepEqual([[...renamed], moved, b.slots], [[['p', 'x']], [], ['1 微信']]);
  assert.deepEqual(b.local.workspaces.workspaces[0].containers, ['x']);
  a.round();
  assert.deepEqual(a.local, b.local);
  assert.deepEqual([...account.records.keys()].filter(k => k.startsWith('c-')), ['c-x']);
  a.quiet(); b.quiet();
});

test('more containers than numbers: every device keeps its own, nothing is renumbered, and one that is free is used', () => {
  const [a, b, account] = pair([[1, 2, 3, 4, 5, 6].map(n => box(n, `A${n}`, `a${n}`))], [[1, 2, 3, 4, 7].map(n => box(n, `B${n}`, `b${n}`))]);
  a.round();
  const first = b.round();
  assert.deepEqual([b.slots, first.left, first.moved], [['1 B1', '2 B2', '3 B3', '4 B4', '5 A5', '6 A6', '7 B7'], 4, []]);
  assert.equal(a.round().left, 4);
  assert.deepEqual(a.slots, ['1 A1', '2 A2', '3 A3', '4 A4', '5 A5', '6 A6', '7 B7']);
  a.quiet(); b.quiet();
  assert.equal(account.names().length, 11, 'what has no room here is not removed there');
  b.local = { ...b.local, containers: b.local.containers.filter(c => c.id !== 'b1') };
  b.round();
  assert.equal(b.slots[0], '1 A1');
});

test('a number that was given stays, also when the older container is removed', () => {
  const [a, b, account] = pair([[box(1, 'WeChat', 'x')]], [[box(1, 'Chrome', 'p')]]);
  a.round(); b.round(); a.round();
  assert.equal(account.records.get('c-p').slot, 2);
  a.local = { ...a.local, containers: a.local.containers.filter(c => c.id !== 'x') };
  a.round(); b.round();
  assert.deepEqual([a.slots, b.slots], [['2 Chrome'], ['2 Chrome']]);
});

test('more containers than numbers, and two change places elsewhere: no number is given twice here', () => {
  const [a, b] = pair([[1, 2, 3, 4, 5, 6].map(n => box(n, `A${n}`, `a${n}`))], [[1, 2, 3, 4, 7].map(n => box(n, `B${n}`, `b${n}`))]);
  a.round(); b.round();
  // The number is free on the one device, and taken by a container of its own on the other.
  a.local = { ...a.local, containers: a.local.containers.map(c => c.id === 'a5' ? { ...c, slot: 1 } : c.id === 'a1' ? { ...c, slot: 5 } : c) };
  a.round();
  assert.deepEqual(b.round().moved, []);
  assert.deepEqual(b.slots, ['1 B1', '2 B2', '3 B3', '4 B4', '5 A5', '6 A6', '7 B7']);
  a.quiet(); b.quiet();
});

// Only after the user agreed to it: with another account signed in, Medeo turns this off and asks again (src/syncer.ts does nothing
// while it is off), and its question says that what is on this computer is added to that account.
test('agreed to for another account: it does not empty this computer, nor does this computer empty it', () => {
  const [a, , account] = pair([[box(1, 'WeChat'), box(2, 'Code')]], [[]]);
  a.round();
  const other = new Account(), c = new Device(other, [box(3, 'Notes', 'z')]);
  c.round();
  a.account = other;
  const out = a.round();
  assert.deepEqual(a.slots, ['1 WeChat', '2 Code', '3 Notes']);
  assert.deepEqual(out.removed.containers, []);
  assert.deepEqual([other.names(), account.names()], [['Code', 'Notes', 'WeChat'], ['Code', 'WeChat']]);
});

test('what Medeo did not take is not taken for removed, and is sent again', () => {
  const [a, b, account] = pair([[box(1, 'WeChat'), box(2, 'Code')]], [[]]);
  a.round(['c-c2']);
  assert.deepEqual(account.names(), ['WeChat']);
  a.round(['c-c2']);
  assert.deepEqual(a.slots, ['1 WeChat', '2 Code']);
  a.round(); b.round();
  assert.deepEqual(b.slots, a.slots);
  // A change that was refused, and a removal.
  a.local = { ...a.local, containers: [box(1, 'WeChat', 'c1', { name: 'Chat' })] };
  a.round(['c-c1', 'c-c2']);
  assert.deepEqual(a.slots, ['1 Chat']);
  a.round(); b.round();
  assert.deepEqual(b.slots, ['1 Chat']);
});

test('interrupted after Medeo took it and before it was stored here: the next round comes to the same', () => {
  const [a, b, account] = pair([[box(1, 'WeChat')]], [[box(1, 'Code', 'p')]]);
  a.round();
  const out = sync.reconcile(b.local, b.base, account.list(), { now: ++clock, newId: () => 'n' });
  account.put(out.items); // and Medeo was ended
  b.round(); a.round();
  assert.deepEqual([a.slots, b.slots], [['1 WeChat', '2 Code'], ['1 WeChat', '2 Code']]);
  a.quiet(); b.quiet();
});

test('the order of workspaces', () => {
  const [a, b] = pair([[], spaces([space('w1', 'One'), space('w2', 'Two'), space('w3', 'Three')])], [[]]);
  const names = d => d.local.workspaces.workspaces.map(w => w.name).join();
  a.round(); b.round();
  assert.equal(names(b), 'One,Two,Three');
  b.local = { ...b.local, workspaces: workspaces.move(b.local.workspaces, 'w3', -1) };
  a.local = { ...a.local, workspaces: workspaces.create(a.local.workspaces, 'Four', [], () => 'w4') };
  b.round(); a.round(); b.round();
  assert.deepEqual([names(a), names(b)], ['One,Three,Two,Four', 'One,Three,Two,Four']);
  a.local = { ...a.local, workspaces: workspaces.remove(a.local.workspaces, 'w1') };
  assert.equal(a.round().items.length, 1, 'removing one does not touch the others');
  assert.deepEqual(b.round().removed.workspaces, ['w1']);
  assert.equal(names(b), 'Three,Two,Four');
  a.quiet(); b.quiet();
});

test('keys, limits and names are taken away as well as set', () => {
  const [a, b] = pair([[box(1, 'WeChat')], spaces([{ ...space('w1', 'One', 'c1'), hotkey: { mac: 'Control+Alt+1', windows: null } }], { c1: { role: 'main', capacity: 2, overflow: 'stash' } })], [[]]);
  a.round(); b.round();
  let all = workspaces.setKeys(b.local.workspaces, 'w1', 'mac', null);
  all = workspaces.setKeys(all, 'w1', 'windows', 'Alt+Q'); all = workspaces.setMain(workspaces.limit(all, 'c1', null, 'stash'), 'c1', false);
  b.local = { ...b.local, workspaces: all };
  b.round(); a.round();
  assert.deepEqual(a.local.workspaces, b.local.workspaces);
  assert.deepEqual([a.local.workspaces.workspaces[0].hotkey, a.local.workspaces.extras.c1], [{ mac: null, windows: 'Alt+Q' }, { overflow: 'stash' }]);
});

test('what cannot be read here is left alone, here and there', () => {
  const [a, b, account] = pair([[box(1, 'WeChat')], spaces([space('w1', 'One', 'c1')], { c1: { capacity: 2 } }), [app('a1', '微信')]], [[]]);
  a.round(); b.round();
  b.local = { containers: [box(1, 'WeChat', 'c1', { name: 'Chat' })] }; // workspaces and apps of a later version
  const out = b.round();
  assert.deepEqual(out.items, [{ id: 'c-c1', fields: { name: 'Chat' } }]);
  assert.deepEqual(Object.keys(out.next), ['containers']);
  assert.equal(account.records.size, 4);
  // Readable again: nothing happened to it in between.
  b.local = { ...b.local, workspaces: a.local.workspaces, apps: a.local.apps };
  b.quiet();
  // Nor was it forgotten what both had: something removed here right after that is removed, and does not come back.
  b.local = { containers: b.local.containers };
  b.round();
  b.local = { ...b.local, workspaces: spaces([]), apps: a.local.apps };
  assert.deepEqual(b.round().items, [{ id: 'w-w1', deleted: true }, { id: 'c-c1', fields: { capacity: null } }].sort((x, y) => (x.id === 'c-c1' ? -1 : 1)));
});

test('fields of a later version stay, and a record that makes no sense harms no other', () => {
  const [a, b, account] = pair([[box(1, 'WeChat')]], [[]]);
  a.round();
  account.records.get('c-c1').colour = 'red';
  account.put([{ id: 'c-bad', fields: { slot: 77, name: 'x' } }, { id: 'c-worse', fields: { rules: 7 } }, { id: 'w-bad', fields: { name: 5 } }, { id: 'z-new', fields: { a: 1 } }, { id: 'a-bad', fields: {} }]);
  b.round();
  assert.deepEqual(b.slots, ['1 WeChat']);
  b.local = { ...b.local, containers: [box(1, 'WeChat', 'c1', { name: 'Chat' })] };
  b.round();
  assert.equal(account.records.get('c-c1').colour, 'red');
  assert.equal(account.records.size, 7, 'nothing that was not understood is removed');
  b.quiet();
  // Our own container is not lost to a value that makes no sense either.
  account.records.get('c-c1').slot = 'one';
  b.round();
  assert.deepEqual(b.slots, ['1 Chat']);
});

test('nothing here changes when nothing did: the very same objects', () => {
  const [a] = pair([[box(1, 'WeChat')], spaces([space('w1', 'One', 'c1')]), [app('a1', '微信')]], [[]]);
  a.round();
  const { next } = a.round();
  assert.ok(next.containers === a.local.containers && next.workspaces === a.local.workspaces && next.apps === a.local.apps);
  const before = a.local;
  assert.ok(sync.reconcile(before, a.base, a.account.list(), { now: 1, newId: () => 'n' }).next.workspaces === before.workspaces);
});

test('calls stay within what Medeo takes at once', () => {
  const items = Array.from({ length: 230 }, (_, i) => ({ id: `c-${i}`, fields: { name: '字'.repeat(i % 7 === 0 ? 1200 : 3) } }));
  const parts = sync.parts(items);
  assert.deepEqual(parts.flat(), items);
  for (const part of parts) assert.ok(part.length <= 100 && Buffer.byteLength(JSON.stringify(part)) <= 40_002);
  assert.deepEqual(sync.parts([]), []);
  assert.equal(sync.parts([{ id: 'c-1', fields: { name: 'x'.repeat(50_000) } }]).length, 1);
});

test('what was stored by a later version, or is broken', () => {
  assert.equal(sync.parse({ version: 2 }), undefined);
  assert.deepEqual(sync.parse({ version: 2, account: 'x', records: { a: { b: 'c', d: 4 }, e: 5 }, order: ['w', 7], more: 1 }), { version: 2, account: 'x', records: { a: { b: 'c' } }, order: ['w'], more: 1 });
});
