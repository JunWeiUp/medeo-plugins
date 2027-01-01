// What of a workspace is not open (src/wants.ts), and which installed app is meant (src/apps.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apps } from '../src/apps.ts';
import { book, setApp } from '../src/data/catalog.ts';
import * as ws from '../src/data/workspaces.ts';
import { wants } from '../src/wants.ts';
import { win } from './fake.mjs';

const known = book(), box = (id, rules, more = {}) => ws.newContainer(id, { id, rules, ...more });
const binding = (id, app, title, places, more = {}) => ({ id, app, title, seen: 1, places, tells: 't', ...more }), at = (container, by = 'rule') => ({ w1: { container, by, at: 1 } });
/** `live`: which binding each open window has. */
function look(containers, { windows = [], bindings = [], live = {}, using = known, kinds = {}, ignored = () => false } = {}) {
  const workspace = { id: 'w1', containers }, of = id => bindings.find(b => b.id === live[id]), placed = ws.assign(windows, workspace, { book: using, binding: of });
  return wants(workspace, { windows, placed, bindings, of, book: using, forKind: kind => kinds[kind], ignored }).map(w => [w.container, w.app || `any ${w.kind}`, w.title]);
}
const WRITE = box('write', [{ app: 'vscode' }, { app: 'obsidian' }]), LOOK = box('look', [{ category: 'browse' }]);

test('the windows that were there the last time, by their titles; for a rule nobody has a window of, the app', () => {
  const bindings = [binding('a', 'vscode', 'app.tsx — medeo', at('write')), binding('b', 'chrome', '对象状态 SSOT', at('look')), binding('c', 'chrome', '竞品价格', at('look'))];
  assert.deepEqual(look([WRITE, LOOK], { bindings }), [['write', 'vscode', 'app.tsx — medeo'], ['write', 'obsidian', ''], ['look', 'chrome', '对象状态 SSOT'], ['look', 'chrome', '竞品价格']]);
  const windows = [win('1', 'VS Code', 'app.tsx — medeo'), win('2', 'Google Chrome', '竞品价格')];
  assert.deepEqual(look([WRITE, LOOK], { bindings, windows, live: { 1: 'a', 2: 'c' } }), [['write', 'obsidian', ''], ['look', 'chrome', '对象状态 SSOT']]);
});
test('what the user has closed, set aside, or put elsewhere is not wanted; neither is an app he does not want to see', () => {
  const bindings = [binding('a', 'vscode', 'x', at('write'), { closed: 5 }), binding('b', 'chrome', 'y', at('look'), { stash: 5 }), binding('c', 'slack', 'z', at(null)), binding('d', 'terminal', 'zsh', { w2: { container: 'cut', by: 'hand', at: 1 } })], windows = [win('1', 'VS Code', 'other'), win('2', 'Google Chrome', 'other'), win('3', 'Obsidian', 'n')];
  assert.deepEqual(look([WRITE, LOOK], { bindings, windows }), []);
  assert.deepEqual(look([WRITE], { ignored: app => app === 'obsidian' }), [['write', 'vscode', '']]);
});
test('a window that has come and is not known yet may be the one that is missing: nobody says that it is not there', () => {
  const bindings = [binding('a', 'vscode', 'x — one', at('write')), binding('b', 'vscode', 'y — two', at('write'))], windows = [win('1', 'VS Code', ''), win('2', 'Obsidian', 'n')];
  assert.deepEqual(look([WRITE], { bindings, windows }).length, 1); assert.deepEqual(look([WRITE], { bindings, windows: [...windows, win('3', 'VS Code', '')] }), []);
});
test('windows another computer knows are some window of their app here, once; one that is open anywhere is enough', () => {
  const mine = box('write', [], { windows: [{ id: 'm1', app: 'vscode' }, { id: 'm2', app: 'vscode' }, { id: 'm3', app: 'figma', label: '首页' }] });
  assert.deepEqual(look([mine]), [['write', 'vscode', ''], ['write', 'figma', '首页']]); assert.deepEqual(look([mine], { windows: [win('1', 'VS Code', 'else')] }), [['write', 'figma', '首页']]);
});
test('of a kind one app will do: the one that is used here, and none where a window of that kind is open (WF-6)', () => {
  assert.deepEqual(look([LOOK], { kinds: { browse: 'edge' } }), [['look', 'edge', '']]); assert.deepEqual(look([LOOK]), [['look', 'any browse', '']]);
  assert.deepEqual(look([LOOK], { kinds: { browse: 'edge' }, windows: [win('1', 'Safari', 'x', { application_id: 'com.apple.Safari' })] }), []);
  assert.deepEqual(look([box('a', [{ app: 'chrome' }]), LOOK], { kinds: { browse: 'edge' } }), [['a', 'chrome', '']], 'one browser is on its way already');
});
test('another app is used in its place on this system, or nothing is (B30)', () => {
  const using = book([...setApp([], 'obsidian', { instead: { windows: 'typora' } }), { ...setApp([], 'vscode', { instead: { windows: '' } })[0] }], undefined, 'windows');
  assert.deepEqual(look([WRITE], { using }), [['write', 'typora', '']]);
});
test('no more than a group has room for', () => { assert.deepEqual(look([box('a', [{ app: 'vscode' }, { app: 'obsidian' }, { app: 'slack' }], { capacity: 2 })], { windows: [win('1', 'Slack', 'x')] }), [['a', 'vscode', '']]); });

const entry = (title, bundle_id) => ({ id: `a-${title}`, title, path: '', bundle_id });
function installed(entries, more = {}) {
  const asked = [], world = { entries, status: ['ready'], jobs: [], clock: 0, ...more };
  const a = apps({ list: async again => { asked.push(again); return { status: world.status.length > 1 ? world.status.shift() : world.status[0], error: null, entries: world.entries }; }, launch: async (id, activate) => { if (world.busy-- > 0) throw new Error('application_busy'); world.jobs.push([id, activate]); return { id: 'j1' }; }, open: async (id, targets, activate) => { world.jobs.push([id, targets, activate]); return { id: 'j1' }; }, state: async () => ({ launch: { id: 'j1', status: world.ends ?? 'completed', error: world.error ?? null } }), book: () => world.book ?? known, system: () => world.system ?? 'mac', used: app => world.used?.[app] ?? 0, now: () => world.clock, pause: async ms => { world.clock += ms; }, failed: () => {}, changed: () => {} });
  return { ...a, world, asked };
}
test('an app is found by its id or its name; one that is not there is not installed, or there is none for this system', async () => {
  const a = installed([entry('Code', 'com.microsoft.VSCode'), entry('Notes', 'com.apple.Notes')]); assert.equal(a.find('vscode').state, 'unknown'); await a.load();
  assert.deepEqual(['vscode', 'obsidian', 'jianying', 'x-abc'].map(id => a.find(id).state), ['here', 'absent', 'absent', 'strange']);
  a.world.system = 'windows'; a.world.book = book([], undefined, 'windows'); assert.equal(a.find('iterm').state, 'strange'); a.world.book = book([{ id: 'iterm', show: true, move: true, pauseKeys: false, instead: { windows: 'vscode' } }, { id: 'xcode', show: true, move: true, pauseKeys: false, instead: { windows: '' } }], undefined, 'windows'); assert.deepEqual([a.find('iterm').app, a.find('xcode').state], ['vscode', 'none']);
});
test('for a kind the one used last, else the better known one', async () => { const a = installed([entry('Safari', 'com.apple.Safari'), entry('Chrome', 'com.google.Chrome')], { used: {} }); await a.load(); assert.equal(a.forKind('browse'), 'chrome'); a.world.used = { safari: 5 }; assert.equal(a.forKind('browse'), 'safari'); assert.equal(a.forKind('design'), undefined); });
test('one app after the other: Medeo is busy as long as the one before starts; one that was installed meanwhile is found', async () => {
  const a = installed([entry('Code', 'com.microsoft.VSCode')], { busy: 3 }); assert.deepEqual([await a.run('vscode', [], false), a.world.jobs], [undefined, [['a-Code', false]]]);
  assert.equal(await a.run('obsidian'), 'application_missing'); assert.deepEqual(a.asked, [false, true]); a.world.entries = [...a.world.entries, entry('Obsidian', 'md.obsidian')]; assert.equal(await a.run('obsidian', ['t1']), undefined); assert.deepEqual(a.world.jobs.at(-1), ['a-Obsidian', ['t1'], true]);
  a.world.ends = 'failed'; a.world.error = 'application_launch_failed'; assert.equal(await a.run('vscode'), 'application_launch_failed');
});
