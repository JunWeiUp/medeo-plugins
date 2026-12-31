// Which window belongs where (R1 to R6), and what the user changes about workspaces and their containers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { book } from '../src/data/catalog.ts';
import { LIMITS, workspace as parsed } from '../src/data/parse.ts';
import { STASH } from '../src/data/types.ts';
import * as ws from '../src/data/workspaces.ts';

const known = book(), IDS = { chrome: ['Google Chrome', 'com.google.Chrome'], vscode: ['Code', 'com.microsoft.VSCode'], slack: ['Slack', 'com.tinyspeck.slackmacgap'], safari: ['Safari', 'com.apple.Safari'] };
const win = (id, app, title = id, more = {}) => ({ id, title, application: IDS[app][0], application_id: IDS[app][1], focused: false, minimized: false, hidden: false, fullscreen: false, ...more });
const box = (id, rules = [], more = {}) => ({ ...ws.newContainer(id, { id, rules }), ...more }), space = (...containers) => ({ id: 'w1', containers });
const bound = (id, app, places = {}) => ({ id, app, title: '', seen: 1, tells: '', places });
const at = (container, by = 'hand', when = 1) => ({ w1: { container, by, at: when } });
const sight = (bindings = {}, unsure = []) => ({ book: known, binding: id => bindings[id], unsure: new Set(unsure) });
const where = (windows, workspace, ...more) => Object.fromEntries([...ws.assign(windows, workspace, sight(...more))].map(([id, a]) => [id, a.container]));

test('by hand counts before what was learned, that before a rule, and no window is in two places (R2, R3)', () => {
  const s = space(box('look', [{ app: 'chrome' }]), box('write', [{ category: 'browse' }]), box('talk'));
  const windows = ['a', 'b', 'c', 'd'].map(id => win(id, 'chrome'));
  assert.deepEqual(where(windows, s, { a: bound('A', 'chrome', at('talk')), b: bound('B', 'chrome', at('write', 'learned')), c: bound('C', 'chrome', at(null)) }), { a: 'talk', b: 'write', c: null, d: 'look' });
  assert.equal(where([win('a', 'chrome')], s, { a: bound('A', 'chrome', at('gone')) }).a, 'look', 'its container is gone');
});
test('of two rules the one that says more: a longer title, then the app itself, then its kind', () => {
  const s = space(box('kind', [{ category: 'browse' }]), box('app', [{ app: 'chrome' }]), box('mail', [{ category: 'browse', title: 'mail' }]), box('work', [{ app: 'chrome', title: 'mail - work' }]));
  assert.deepEqual(where([win('1', 'chrome', 'Docs'), win('2', 'safari', 'Docs'), win('3', 'chrome', 'Mail'), win('4', 'chrome', 'Mail - Work'), win('5', 'slack')], s), { 1: 'app', 2: 'kind', 3: 'mail', 4: 'work', 5: null });
});
test('a window nobody can tell for certain is in none, whatever the rules say (R6)', () => {
  assert.deepEqual(where([win('a', 'chrome'), win('b', 'chrome')], space(box('look', [{ app: 'chrome' }])), {}, ['a']), { a: null, b: 'look' });
});
test('a window another device knows: here it is the only one of its app, or none', () => {
  const s = space(box('look', [{ app: 'chrome' }]), box('write', [], { windows: [{ id: 'far', app: 'chrome' }] }));
  assert.deepEqual(where([win('a', 'chrome')], s), { a: 'write' });
  assert.deepEqual(where([win('a', 'chrome'), win('b', 'chrome')], s), { a: 'look', b: 'look' });
  assert.deepEqual(where([win('a', 'chrome'), win('b', 'chrome')], s, { a: bound('far', 'chrome') }), { a: 'write', b: 'look' });
});
test('a container that is full keeps what was put there by hand, then what was used last', () => {
  const windows = ['a', 'b', 'c'].map(id => win(id, 'chrome')), hand = { c: bound('C', 'chrome', at('look')) };
  const full = overflow => Object.fromEntries(ws.assign(windows, space(box('look', [{ app: 'chrome' }], { capacity: 2, overflow })), sight(hand)));
  assert.deepEqual(full('stack').b, { container: 'look', by: 'rule', behind: true });
  assert.deepEqual([full('stash').b, full('unassigned').b, full('stash').a.container, full('stash').c.container], [{ container: STASH, full: true }, { container: null, full: true }, 'look', 'look']);
});

test('workspaces are made, renamed, put in order, thrown away and brought back', () => {
  let all = ws.create(ws.create(ws.create([], '一'), '二'), ' 三 ');
  const [one, two, three] = all.map(w => w.id), names = () => ws.active(all).map(w => w.name);
  assert.deepEqual([names(), ws.create(all, '  ')], [['一', '二', '三'], all]);
  const before = all; all = ws.move(all, three, one);
  assert.deepEqual([names(), before.filter((w, i) => w !== all[i]).length], [['三', '一', '二'], 1], 'only the one that moved has changed');
  all = ws.move(all, three, null); assert.deepEqual(names(), ['一', '二', '三']);
  all = ws.trash(all, two, 1000);
  assert.deepEqual([names(), ws.find(all, two)], [['一', '三'], undefined]);
  assert.deepEqual(ws.active(ws.restore(all, two)).map(w => w.name), ['一', '三', '二']);
  assert.equal(ws.sweep(all, 1000 + ws.TRASH_MS + 1).length, 2);
  assert.equal(ws.freeName(['工作区 1', '工作区 3'], n => `工作区 ${n}`), '工作区 2');
  assert.deepEqual(ws.setHotkey(all, one, 'mac', 'Alt+Control+1')[0].hotkey, { mac: 'Control+Alt+1', windows: null });
  assert.equal(ws.setHotkey(all, one, 'mac', 'nonsense'), all);
  let many = []; for (let i = 0; i < 30; i++) many = ws.create(many, `n${i}`);
  assert.equal(many.length, LIMITS.workspaces);
});
test('a rule another container has goes over to this one, and a certain window is in one container only', () => {
  let all = ws.create([], 'w', [box('a', [{ app: 'chrome' }, { app: 'slack' }]), box('b')]); const id = all[0].id, boxes = () => Object.fromEntries(all[0].containers.map(c => [c.name, c]));
  all = ws.addRule(all, id, 'b', { app: 'chrome' });
  assert.deepEqual([boxes().a.rules, boxes().b.rules], [[{ app: 'slack' }], [{ app: 'chrome' }]]);
  all = ws.putWindow(ws.putWindow(all, id, { id: 'x', app: 'vscode' }, 'a'), id, { id: 'x', app: 'vscode' }, 'b');
  assert.deepEqual([boxes().a.windows, boxes().b.windows], [[], [{ id: 'x', app: 'vscode' }]]);
  all = ws.dropRule(ws.putWindow(all, id, { id: 'x', app: 'vscode' }, null), id, 'b', 0);
  assert.deepEqual([boxes().b.windows, boxes().b.rules], [[], []]);
  all = ws.setLimit(ws.setPriority(ws.moveContainer(ws.renameContainer(all, id, 'b', '写'), id, 'b', 'a'), id, 'b', 'main'), id, 'b', 2, 'stash');
  assert.deepEqual([all[0].containers.map(c => c.name), boxes()['写'].priority, boxes()['写'].capacity, ws.setLimit(all, id, 'b', 0, 'stash')], [['写', 'a'], 'main', 2, all]);
  assert.deepEqual([ws.addContainer(all, id, box('c'))[0].containers.length, ws.removeContainer(all, id, 'a')[0].containers.length], [3, 1]);
});
test('what is stored comes back the same, and nonsense in it costs only itself', () => {
  const [w] = ws.create([], '写方案', [box('look', [{ app: 'chrome', title: 'Docs' }], { urls: ['https://a.b/'], windows: [{ id: 'x1', app: 'vscode', label: '主仓库' }] })]);
  assert.deepEqual(parsed(structuredClone(w)), w);
  assert.deepEqual(parsed({ ...w, containers: [{}, ...w.containers, { ...w.containers[0] }, 7] }).containers, w.containers);
  assert.deepEqual([parsed({ ...w, id: 'no-hyphen' }), parsed({ ...w, name: ' ' }), parsed({ ...w, containers: [{ ...w.containers[0], rules: [{ title: 'only a title' }, { app: 'NOT OK' }] }] }).containers[0].rules], [undefined, undefined, []]);
});

test('to the front: back to front, the main container last, nothing woken up that has company', () => {
  const list = [win('n', 'slack', 'n', { focused: true }), win('a1', 'chrome'), win('a2', 'chrome', 'a2', { minimized: true }), win('b1', 'vscode'), win('c1', 'safari', 'c1', { hidden: true })];
  const s = space(box('a', [{ app: 'chrome' }]), box('b', [{ app: 'vscode' }], { priority: 'main' }), box('c', [{ app: 'safari' }])), placed = ws.assign(list, s, sight());
  assert.deepEqual(ws.forward(list, s.containers, placed), ['c1', 'a1', 'b1'], 'c has only the hidden one, so it comes');
  assert.deepEqual(ws.forward(list, [s.containers[0]], placed), ['a1']);
  assert.equal(ws.forward(list, [box('d')], placed), undefined);
  const there = [win('b1', 'vscode', 'b1', { focused: true }), win('a1', 'chrome'), win('n', 'slack')];
  assert.deepEqual(ws.forward(there, s.containers, ws.assign(there, s, sight())), [], 'it is in front already');
});
