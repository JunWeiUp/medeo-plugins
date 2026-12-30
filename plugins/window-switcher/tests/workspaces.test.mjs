import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STASH, put, takeOut } from '../src/containers.ts';
import * as ws from '../src/workspaces.ts';

const win = (id, app, title = id, more = {}) => ({ id, title, application: app, application_id: `id.${app}`, focused: false, minimized: false, hidden: false, fullscreen: false, ...more });
const box = (slot, name, ...apps) => ({ id: `c${slot}`, slot, name, rules: apps.map(app => ({ app, ids: [`id.${app}`] })) });
const space = (id, name, ...containers) => ({ id, name, containers, hotkey: { mac: null, windows: null } });
const all = (workspaces, extras = {}) => ({ version: 2, workspaces, extras });
const NONE = new Map();
let made = 0;
const newId = () => `new${++made}`;
const where = placed => Object.fromEntries([...placed].map(([id, p]) => [id, p.behind ? `${p.place}+` : p.place]));

test('saving what is on screen: every app gets a container, those that have one keep it', () => {
  const windows = [win('a', 'Code', 'x — medeo'), win('b', 'Chrome'), win('c', 'Code', 'other'), win('d', 'Mail', 'd', { minimized: true }), win('e', 'Notes', 'e', { hidden: true }), win('f', 'Chrome')];
  const state = { containers: [{ id: 'c2', slot: 2, name: 'medeo', rules: [{ app: 'Code', ids: ['id.Code'], title: 'medeo' }] }], pins: NONE };
  const shot = ws.snapshot(state, windows, undefined, newId);
  assert.deepEqual(shot.state.containers.map(c => [c.slot, c.name, c.rules.length]), [[1, 'Chrome', 1], [2, 'medeo', 1], [3, 'Code', 1]]);
  assert.deepEqual(shot.containers, ['c2', shot.state.containers[0].id, shot.state.containers[2].id], 'most recent first');
  assert.deepEqual([shot.fresh.length, shot.left], [2, []]);
  assert.equal(state.containers.length, 1, 'what was there is not touched');
});

test('saved, closed and opened again, the same apps are in it', () => {
  const windows = [win('a', 'Code'), win('b', 'Chrome'), win('c', 'Chrome'), win('d', 'Mail')];
  const { state, containers } = ws.snapshot({ containers: [], pins: NONE }, windows, undefined, newId);
  const again = windows.map(w => ({ ...w, id: `${w.id}2` })), saved = all([space('w', 'W', ...containers)]);
  const members = list => list.map(w => ws.places(list, state, saved).get(w.id).place);
  assert.deepEqual(members(again), members(windows));
  assert.ok(members(again).every(id => containers.includes(id)));
  // Nothing new is made the second time.
  assert.deepEqual(ws.snapshot(state, again, undefined, newId).fresh, []);
});

test('saving leaves alone what the user took out by hand, and says for which apps there was no number', () => {
  const state = { containers: [box(1, 'Web', 'Chrome')], pins: new Map([['a', { app: 'id.Chrome', container: null }], ['s', { app: 'id.Mail', container: STASH }]]) };
  const shot = ws.snapshot(state, [win('a', 'Chrome'), win('b', 'Chrome'), win('s', 'Mail')], undefined, newId);
  assert.deepEqual([shot.containers, shot.fresh], [['c1'], []]);
  const many = ws.snapshot({ containers: [], pins: NONE }, 'ABCDEFGHIJK'.split('').map(app => win(app, app)), undefined, newId);
  assert.deepEqual([many.containers.length, many.left], [9, ['J', 'K']]);
});

test('a container holds as many windows as it may: the ones used last, what was put there by hand first', () => {
  const state = { containers: [box(1, 'Web', 'Chrome'), box(2, 'Dev', 'Code')], pins: NONE };
  const windows = [win('a', 'Chrome'), win('b', 'Chrome'), win('x', 'Code'), win('c', 'Chrome'), win('n', 'Notes')];
  const of = (extras, s = state) => where(ws.places(windows, s, all([space('w', 'W')], extras)));
  assert.deepEqual(of({}), { a: 'c1', b: 'c1', x: 'c2', c: 'c1', n: '' });
  assert.deepEqual(of({ c1: { capacity: 2 } }), { a: 'c1', b: 'c1', x: 'c2', c: STASH, n: '' });
  assert.deepEqual(of({ c1: { capacity: 1, overflow: 'stack' } }), { a: 'c1', b: 'c1+', x: 'c2', c: 'c1+', n: '' });
  const pinned = put(put(state, windows[3], 1, undefined, newId), windows[1], 1, 'zzz', newId);
  assert.deepEqual(of({ c1: { capacity: 1 } }, pinned), { a: STASH, b: 'c1', x: 'c2', c: STASH, n: '' }, 'the last one put there');
});

test('without a workspace no limit counts and nothing is set aside: it is what containers alone do', () => {
  const windows = [win('a', 'Chrome'), win('b', 'Chrome')], state = { containers: [box(1, 'Web', 'Chrome')], pins: new Map([['b', { app: 'id.Chrome', container: STASH }]]) };
  assert.deepEqual(where(ws.places(windows, state, all([], { c1: { capacity: 1 } }))), { a: 'c1', b: '' });
});

test('a window set aside by hand stays there until it is put somewhere or let out', () => {
  const windows = [win('a', 'Chrome'), win('b', 'Chrome')], one = all([space('w', 'W')]);
  const aside = ws.stash({ containers: [box(1, 'Web', 'Chrome')], pins: NONE }, windows[0]);
  assert.deepEqual(where(ws.places(windows, aside, one)), { a: STASH, b: 'c1' });
  assert.deepEqual(where(ws.places([win('a', 'Notes')], aside, one)), { a: '' }, 'an id given out again');
  assert.deepEqual(where(ws.places(windows, takeOut(aside, windows[0], windows), one)), { a: 'c1', b: 'c1' });
  assert.deepEqual(where(ws.places(windows, put(aside, windows[0], 2, undefined, newId), one)).a === STASH, false);
});

test('to the front: back to front, the main container last, nothing woken up that has company', () => {
  const state = { containers: [box(1, 'Web', 'Chrome'), box(2, 'Dev', 'Code'), box(3, 'Chat', 'Mail')], pins: NONE };
  const w = space('w', 'W', 'c1', 'c2', 'gone');
  const go = (windows, extras = {}, workspace = w) => { const saved = all([workspace], extras); return ws.forward(windows, workspace, ws.places(windows, state, saved), saved); };
  const windows = [win('n', 'Notes', 'n', { focused: true }), win('a', 'Chrome'), win('x', 'Code'), win('b', 'Chrome'), win('m', 'Mail')];
  assert.deepEqual(go(windows), ['b', 'x', 'a'], 'the window used last ends in front');
  assert.deepEqual(go(windows, { c2: { role: 'main' } }), ['b', 'a', 'x']);
  assert.deepEqual(go(windows, { c1: { capacity: 1 } }), ['x', 'a'], 'what is set aside stays where it is');
  assert.deepEqual(go(windows, { c1: { capacity: 1, overflow: 'stack' } }), ['b', 'x', 'a'], 'what is stacked is behind the others');
  const asleep = [win('a', 'Chrome', 'a', { minimized: true }), win('b', 'Chrome', 'b', { focused: true }), win('x', 'Code', 'x', { hidden: true }), win('n', 'Notes')];
  assert.deepEqual(go(asleep), ['x', 'b'], 'minimized by the user, unless it is all the container has');
  const wide = [win('n', 'Notes'), win('a', 'Chrome'), win('f', 'Chrome', 'f', { fullscreen: true }), win('x', 'Code')];
  assert.deepEqual(go(wide), ['x', 'a'], 'a full screen of its own is not in the way of anything');
  assert.equal(go([win('n', 'Notes')]), undefined, 'none of its windows is open');
  assert.deepEqual(go([win('a', 'Chrome', 'a', { focused: true }), win('x', 'Code'), win('n', 'Notes')]), [], 'it is in front already');
});

test('workspaces are made, renamed, put in order and removed; their containers stay', () => {
  let state = ws.create(ws.NONE, '  Write  it ', ['c1'], newId);
  state = ws.create(state, 'Two', [], newId);
  const [one, two] = state.workspaces.map(w => w.id);
  assert.notEqual(one, two);
  assert.deepEqual(state.workspaces[0], { id: one, name: 'Write it', containers: ['c1'], hotkey: { mac: null, windows: null } });
  assert.equal(ws.rename(state, one, ' ').workspaces[0].name, 'Write it', 'a name is never empty');
  assert.equal(ws.rename(state, one, 'Plan').workspaces[0].name, 'Plan');
  assert.deepEqual(ws.move(state, two, -1).workspaces.map(w => w.id), [two, one]);
  assert.equal(ws.move(state, two, 1), state, 'it is the last one');
  assert.deepEqual(ws.toggle(ws.toggle(state, one, 'c2'), one, 'c1').workspaces[0].containers, ['c2']);
  assert.deepEqual(ws.setKeys(state, two, 'mac', 'Control+Alt+2').workspaces[1].hotkey, { mac: 'Control+Alt+2', windows: null }, 'each system has its own');
  assert.deepEqual(ws.remove(state, one).workspaces.map(w => w.id), [two]);
  let full = ws.NONE;
  for (let i = 0; i < 40; i++) full = ws.create(full, `W${i}`, [], newId);
  assert.equal(full.workspaces.length, ws.MAX_WORKSPACES);
});

test('limits of a container; removing it leaves nothing of it behind', () => {
  let state = all([space('w', 'W', 'c1', 'c2')], { c1: { role: 'main', urls: ['https://example.com'] } });
  state = ws.limit(state, 'c1', 2, 'stack');
  assert.deepEqual(state.extras.c1, { role: 'main', urls: ['https://example.com'], capacity: 2, overflow: 'stack' });
  assert.deepEqual(ws.limit(state, 'c1', null, 'stash').extras.c1, { role: 'main', urls: ['https://example.com'], overflow: 'stash' });
  assert.equal(ws.limit(state, 'c1', 0, 'stash'), state);
  const gone = ws.forget(state, 'c1');
  assert.deepEqual([gone.workspaces[0].containers, gone.extras], [['c2'], {}]);
  assert.equal(ws.forget(gone, 'c1'), gone);
});

test('what is stored comes back the same: fields of later work stay, a container that is not here yet too', () => {
  const state = { ...all([{ ...space('ws-1', '写方案', 'c-ai', 'c-write'), hotkey: { mac: 'Control+Alt+1', windows: null }, edited: 5 }],
    { 'c-write': { role: 'main', capacity: 2, overflow: 'stash', urls: ['https://example.com/doc'], more: 1 } }), stamp: 'x' };
  assert.deepEqual(ws.parse(JSON.parse(JSON.stringify(state))), state);
  assert.equal(ws.rename(ws.parse(state), 'ws-1', 'x').stamp, 'x');
  for (const broken of [{ version: 2 }, { version: 2, workspaces: 'x' }, { version: 2, workspaces: [], extras: [] }]) assert.equal(ws.parse(broken), undefined);
  const parsed = ws.parse({ version: 2, workspaces: [null, { id: 'a', name: '' }, { id: 'b', name: 'B', containers: ['c', 3, 'c'], hotkey: { mac: 'W', windows: 'Alt+1' } }, { id: 'b', name: 'again' }], extras: { c: { capacity: -1, overflow: 'burn' }, d: 7 } });
  assert.deepEqual(parsed, { version: 2, workspaces: [{ id: 'b', name: 'B', containers: ['c'], hotkey: { mac: null, windows: 'Alt+1' } }], extras: { c: {} } });
});
