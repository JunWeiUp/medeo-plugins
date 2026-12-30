import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chord, containerOf, dropRule, lasting, parse, put, remove, rename, renumber, stored, takeOut, target, toOpen } from '../src/containers.ts';

const win = (id, app, title, more = {}) => ({ id, title, application: app, application_id: `id.${app}`, focused: false, ...more });
const box = (slot, name, ...rules) => ({ id: `c${slot}`, slot, name, rules });
const app = (name, title) => ({ app: name, ids: [`id.${name}`], ...(title ? { title } : {}) });
const NONE = new Map();
let made = 0;
const newId = () => `new${++made}`;
const where = (windows, containers, pins = NONE) => Object.fromEntries(windows.map(w => [w.id, containerOf(w, containers, pins)?.slot ?? 0]));

test('a window goes to the container that asks for its app, a rule with a title before one without', () => {
  const containers = [box(1, 'Web', app('Chrome')), box(2, 'medeo', app('Code', 'medeo'), app('Chrome', 'Figma')), box(3, 'plugins', app('Code', 'medeo-plugins'))];
  assert.deepEqual(where([
    win('a', 'Chrome', 'News'), win('b', 'Chrome', 'Draft – FIGMA'), win('c', 'Code', 'x.ts — medeo'),
    win('d', 'Code', 'worker.ts — medeo-plugins'), win('e', 'Code', 'other'), win('f', 'Mail', 'medeo'),
  ], containers), { a: 1, b: 2, c: 2, d: 3, e: 0, f: 0 });
});

test('the same app is known by its name where it has another id', () => {
  const containers = [box(1, 'Editor', { app: 'Cursor', ids: ['com.todesktop.230313mzl4w4u92'] })];
  assert.equal(containerOf(win('a', 'Cursor', 'x', { application_id: 'cursor-1a2b3c4d' }), containers, NONE)?.slot, 1);
  assert.equal(containerOf(win('b', 'Renamed', 'x', { application_id: 'com.todesktop.230313mzl4w4u92' }), containers, NONE)?.slot, 1);
  assert.equal(containerOf(win('c', 'Cursor Helper', 'x', { application_id: 'other' }), containers, NONE), undefined);
  assert.equal(containerOf(win('d', '', 'x', { application_id: 'other' }), [box(1, 'x', { app: '', ids: ['id'] })], NONE), undefined, 'no name matches no name');
});

test('the number goes to the latest window of the container, then through all of them', () => {
  const containers = [box(1, 'Web', app('Chrome')), box(2, 'Empty', app('Mail'))], [web, empty] = containers;
  let windows = [win('n', 'Notes', 'n', { focused: true }), win('a', 'Chrome', '1'), win('b', 'Chrome', '2'), win('c', 'Chrome', '3')];
  const visited = [];
  for (let i = 0; i < 5; i++) {
    const next = target(windows, web, containers, NONE);
    visited.push(next.id);
    windows = [{ ...next, focused: true }, ...windows.filter(w => w.id !== next.id).map(w => ({ ...w, focused: false }))];
  }
  assert.deepEqual(visited, ['a', 'c', 'b', 'a', 'c']);
  assert.equal(target(windows, empty, containers, NONE), undefined);
  assert.equal(target([win('a', 'Chrome', '1', { focused: true })], web, containers, NONE), undefined, 'already there');
});

test('for an empty container the app to open is the first one without any window', () => {
  const installed = [{ id: '1', title: 'WeChat', bundle_id: 'id.微信' }, { id: '2', title: 'Code', bundle_id: 'other.id' }, { id: '3', title: 'Paint', bundle_id: '', application_id: 'id.画图' }];
  const open = (container, windows = []) => { const found = toOpen(container, windows, installed); return found && [found.name, found.app?.id]; };
  assert.deepEqual(open(box(1, 'x', app('微信'))), ['微信', '1'], 'by its id where the list has another name');
  assert.deepEqual(open(box(1, 'x', app('Code', 'medeo'))), ['Code', '2'], 'by its name where it has another id');
  assert.deepEqual(open(box(1, 'x', app('画图'))), ['画图', '3'], 'by the id its windows have');
  // Code has a window, only not the one the rule wants: opening it again would not bring that.
  assert.deepEqual(open(box(1, 'x', app('Code', 'medeo'), app('微信')), [win('a', 'Code', 'other')]), ['微信', '1']);
  assert.equal(open(box(1, 'x', app('Code', 'medeo')), [win('a', 'Code', 'other')]), undefined);
  assert.deepEqual(open(box(1, 'x', app('Gone'), app('微信'))), ['微信', '1'], 'one that is not installed does not stop the next');
  assert.deepEqual(open(box(1, 'x', app('Gone'))), ['Gone', undefined]);
  assert.equal(open(box(1, 'x')), undefined);
});

test('putting a window somewhere takes its like along, and out of where they were', () => {
  const windows = [win('a', 'Chrome', 'News'), win('b', 'Chrome', 'Mail')];
  let state = put({ containers: [], pins: NONE }, windows[0], 4, undefined, newId);
  assert.deepEqual(state.containers.map(c => [c.slot, c.name, c.rules]), [[4, 'Chrome', [app('Chrome')]]]);
  assert.deepEqual(where(windows, state.containers, state.pins), { a: 4, b: 4 });
  state = put(state, windows[1], 2, '  Mail ', newId);
  assert.deepEqual(state.containers.map(c => [c.slot, c.name]), [[2, 'Mail'], [4, 'Chrome']]);
  assert.deepEqual(where(windows, state.containers, state.pins), { a: 4, b: 2 });
  // The whole app moves: the container it left keeps its place, empty.
  state = put(state, windows[0], 2, undefined, newId);
  assert.deepEqual(where(windows, state.containers, state.pins), { a: 2, b: 2 });
  assert.deepEqual(state.containers.map(c => [c.slot, c.rules.length]), [[2, 2], [4, 0]]);
  // One let out before is back when the whole app is asked for.
  const out = takeOut(state, windows[1], windows);
  assert.deepEqual(where(windows, out.containers, out.pins), { a: 2, b: 0 });
  assert.deepEqual(where(windows, ...Object.values(put(out, windows[0], 2, undefined, newId))), { a: 2, b: 2 });
  // Again changes nothing, and a second id of the app joins the rule instead of making another.
  state = put(state, { ...windows[0], application_id: 'id.chrome.beta' }, 2, undefined, newId);
  assert.deepEqual(state.containers[0].rules.find(r => !r.title).ids, ['id.Chrome', 'id.chrome.beta']);
  assert.equal(state.containers[0].rules.length, 2);
});

test('a window put in by its title stays when the title changes, until it closes', () => {
  const state = put({ containers: [], pins: NONE }, win('a', 'Chrome', 'Inbox – Gmail'), 1, 'Gmail', newId);
  assert.equal(containerOf(win('a', 'Chrome', 'News'), state.containers, state.pins)?.slot, 1);
  assert.equal(containerOf(win('b', 'Chrome', 'News'), state.containers, state.pins), undefined);
  assert.equal(containerOf(win('a', 'Notes', 'News'), state.containers, state.pins), undefined, 'an id given out again to another app');
});

test('taking a window out: for good when it was there alone, only itself when others are there by the same rule', () => {
  const windows = [win('a', 'Chrome', '1'), win('b', 'Chrome', '2'), win('w', 'WeChat', 'chat')];
  const start = { containers: [box(1, 'Mixed', app('Chrome'), app('WeChat'))], pins: NONE };
  const one = takeOut(start, windows[0], windows);
  assert.deepEqual(where(windows, one.containers, one.pins), { a: 0, b: 1, w: 1 });
  assert.equal(one.containers[0].rules.length, 2);
  const chat = takeOut(start, windows[2], windows);
  assert.deepEqual(chat.containers[0].rules.map(r => r.app), ['Chrome']);
  assert.equal(containerOf(win('w2', 'WeChat', 'chat'), chat.containers, chat.pins), undefined, 'and it does not come back');
  assert.equal(takeOut(start, win('x', 'Mail', 'x'), windows), start, 'in none');
});

test('names, numbers, rules, and removing', () => {
  const start = { containers: [box(1, 'One', app('A'), app('B')), box(3, 'Three', app('C'))], pins: new Map([['w', { app: 'id.X', container: 'c3' }]]) };
  assert.equal(rename(start, 'c1', '  Write   it ').containers[0].name, 'Write it');
  assert.equal(rename(start, 'c1', '   '), start, 'a name is never empty');
  assert.deepEqual(renumber(start, 'c1', 3).containers.map(c => [c.id, c.slot]), [['c3', 1], ['c1', 3]], 'they change places');
  assert.deepEqual(renumber(start, 'c1', 7).containers.map(c => [c.id, c.slot]), [['c3', 3], ['c1', 7]]);
  assert.equal(renumber(start, 'c1', 10), start);
  assert.deepEqual(dropRule(start, 'c1', 0).containers[0].rules.map(r => r.app), ['B']);
  const gone = remove(start, 'c3');
  assert.deepEqual([gone.containers.map(c => c.slot), gone.pins.size], [[1], 0], 'the others keep their numbers');
});

test('what is stored comes back the same, and nonsense in it does no harm', () => {
  const containers = [box(1, 'One', app('A', 'title')), box(9, 'Nine')];
  assert.deepEqual(parse(JSON.parse(JSON.stringify(stored(containers)))), containers);
  for (const nothing of [null, undefined, 7, [], {}, { version: 1 }, { containers: 'x' }]) assert.deepEqual(parse(nothing), []);
  assert.deepEqual(parse({ version: 1, containers: [
    null, { id: '', slot: 1, name: 'no id' }, { id: 'a', slot: 0, name: 'no number' }, { id: 'b', slot: 2, name: ' ' },
    { id: 'c', slot: 5, name: 'Good', rules: [null, { app: '', ids: [] }, { app: 'Mail', ids: ['m', 3, ''], title: ' ' }] },
    { id: 'd', slot: 5, name: 'number taken' }, { id: 'c', slot: 6, name: 'id taken' }, { id: 'e', slot: 3, name: 'x'.repeat(99) },
  ] }), [{ id: 'e', slot: 3, name: 'x'.repeat(40), rules: [] }, { id: 'c', slot: 5, name: 'Good', rules: [{ app: 'Mail', ids: ['m'] }] }]);
});

test('the suggested title is the part that stays', () => {
  const of = (application, title) => lasting({ id: 'x', application, application_id: 'x', title });
  assert.equal(of('Visual Studio Code', 'worker.ts — medeo-plugins'), 'medeo-plugins');
  assert.equal(of('Visual Studio Code', 'worker.ts - medeo-plugins - Visual Studio Code'), 'medeo-plugins');
  assert.equal(of('Word', 'Report.docx - Word'), 'Report.docx');
  assert.equal(of('微信', '产品群'), '产品群');
  assert.equal(of('Terminal', 'medeo — 80×24'), 'medeo');
  assert.equal(of('Notes', 'Notes'), 'Notes');
  assert.equal(of('Notes', ''), '');
});

test('the keys: Control on macOS, Alt on Windows unless told otherwise', () => {
  assert.deepEqual(chord('auto', false, 1), { keys: 'Control+1', label: '⌃1' });
  assert.deepEqual(chord('auto', true, 1), { keys: 'Alt+1', label: 'Alt+1' });
  assert.deepEqual(chord('control', true, 2), { keys: 'Control+2', label: 'Ctrl+2' });
  assert.deepEqual(chord('control_alt', false, 9), { keys: 'Control+Alt+9', label: '⌃⌥9' });
  assert.equal(chord('off', false, 1), undefined);
});
