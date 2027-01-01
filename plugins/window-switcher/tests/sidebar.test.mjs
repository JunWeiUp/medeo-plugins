// Which rows there are, in which groups and order, and their numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { book, setApp } from '../src/data/catalog.ts';
import { STASH } from '../src/data/types.ts';
import { bareOf, rowsOf } from '../src/rows.ts';
import { follow, followApps, groupsOf, inRange, lasting, moved, numbersOf, spanOf, unreadOf } from '../src/sidebar.ts';

const IDS = { 'VS Code': 'com.microsoft.VSCode', Obsidian: 'md.obsidian', Chrome: 'com.google.Chrome', 微信: 'com.tencent.xinWeChat', Slack: 'com.tinyspeck.slackmacgap', Excel: 'com.microsoft.Excel' }, known = book();
const win = (id, application, title, more = {}) => ({ id, title, application, application_id: IDS[application] ?? `id.${application}`, application_path: '', bundle_id: '', frame: { x: 0, y: 0, width: 9, height: 9 }, display_id: '1', minimized: false, hidden: false, fullscreen: false, focused: false, role: 'standard', ...more });
const app = (application, more = {}) => ({ application, application_id: IDS[application] ?? `id.${application}`, bundle_id: '', application_path: '', windows: 1, active: false, hidden: false, ...more });
const sources = (windows, more = {}) => ({ windows, apps: [], book: known, settings: [], ignore: [], locale: 'zh-CN', binding: id => `b${id}`, aside: () => false, stuck: new Set(), place: () => undefined, ...more });
const rows = (windows, more) => rowsOf(sources(windows, more));
const NONE = { apps: [], app: [], use: [], none: [] };
/** As the worker does it: the order learns of what is there, then the rows are put into it. */
function arrange(list, group, order = NONE, use) { const next = { ...order, apps: followApps(order.apps, list), [group]: follow(order[group], list) }; return { order: next, groups: groupsOf(list, group, next, '暂存', use) }; }
const said = groups => groups.map(g => [g.name, ...g.rows.map(r => r.title || r.name)]);
const DESK = [win('1', 'VS Code', 'app.tsx — medeo', { focused: true }), win('2', 'Obsidian', '方案笔记 - Obsidian'), win('3', 'Chrome', '对象状态 SSOT - Google Chrome'), win('4', 'VS Code', 'README — medeo-docs'), win('5', 'Chrome', '(3) 竞品价格对比 - Google Chrome')];

test('a row says the app and the title, each once; the window in use is marked', () => {
  assert.deepEqual(rows(DESK).map(r => [r.name, r.title, r.current, r.unread]), [['VS Code', 'app.tsx — medeo', true, undefined], ['Obsidian', '方案笔记', false, undefined], ['Chrome', '对象状态 SSOT', false, undefined], ['VS Code', 'README — medeo-docs', false, undefined], ['Chrome', '竞品价格对比', false, '3']]);
  assert.equal(rows([win('1', 'Slack', 'Slack')])[0].title, '');
});
test('a dialog is no row, unless its app has nothing else; a small window over everything is none either', () => {
  const windows = [win('1', 'Chrome', 'Docs'), win('2', 'Chrome', '存储', { role: 'dialog' }), win('3', '1Password', '解锁', { role: 'dialog' }), win('4', 'Chrome', '画中画')];
  assert.deepEqual(rows(windows).map(r => r.id), ['1', '3']);
});
test('what the user does not want to see is in no list: a whole app, or some of its windows by their title (B15, SM5)', () => {
  const off = setApp([], 'wechat', { show: false }), windows = [win('1', '微信', '产品群'), win('2', 'Chrome', '竞品价格'), win('3', 'VS Code', '竞品.md')];
  assert.deepEqual(rows(windows, { settings: off }).map(r => r.id), ['2', '3']);
  assert.deepEqual(rows(windows, { ignore: [{ id: 'a', app: 'chrome', title: '竞品' }] }).map(r => r.id), ['1', '3']);
  assert.deepEqual(rows(windows, { ignore: [{ id: 'a', title: '竞品' }] }).map(r => r.id), ['1']);
  assert.deepEqual(bareOf(sources([], { settings: off, apps: [app('微信', { windows: 0 }), app('日历', { windows: 0 }), app('Chrome')] })).map(r => [r.id, r.name, r.state]), [['app:id.日历', '日历', 'bare']]);
});
test('what is unusual about a window, the most important first', () => {
  const state = more => rows([win('1', 'Chrome', 'x', more)], { stuck: new Set(more.busy ? ['1'] : []), place: () => ({ id: 'w2', name: '剪视频' }) })[0];
  assert.deepEqual([{}, { minimized: true }, { hidden: true, minimized: true }, { parked: true, hidden: true }, { reason: 'not_answering', minimized: true }, { busy: true }, { reason: 'elevated' }].map(m => state(m).state), [undefined, 'minimized', 'hidden', 'away', 'stuck', 'stuck', 'unmanaged']);
  assert.deepEqual([state({ parked: true }).place.name, state({ minimized: true }).place], ['剪视频', undefined]);
});

test('by app: groups in the order the apps came, a new window last in its group, a new app last of all; using a window changes nothing (R10)', () => {
  const first = arrange(rows(DESK), 'app');
  assert.deepEqual(said(first.groups), [['VS Code', 'app.tsx — medeo', 'README — medeo-docs'], ['Obsidian', '方案笔记'], ['Chrome', '对象状态 SSOT', '竞品价格对比']]);
  const used = [...DESK].reverse(), again = arrange(rows(used), 'app', first.order);
  assert.deepEqual([said(again.groups), again.order.app === first.order.app, again.order.apps === first.order.apps], [said(first.groups), true, true]);
  const more = arrange(rows([win('7', 'Slack', '设计组'), win('6', 'VS Code', 'new.ts'), ...used]), 'app', first.order);
  assert.deepEqual(said(more.groups), [['VS Code', 'app.tsx — medeo', 'README — medeo-docs', 'new.ts'], ['Obsidian', '方案笔记'], ['Chrome', '对象状态 SSOT', '竞品价格对比'], ['Slack', '设计组']]);
});
test('a window that has no lasting key yet keeps its place when it gets one, and one that is known again goes back to its own', () => {
  const fresh = [{ id: '1' }, { id: '2', binding: 'b2' }], first = follow(['b9'], fresh);
  assert.deepEqual(first, ['b9', 'win:1', 'b2']);
  assert.deepEqual(follow(first, [{ id: '1', binding: 'b1' }, fresh[1]]), ['b9', 'b1', 'b2']);
  assert.deepEqual(follow(first, [{ id: '1', binding: 'b9' }, fresh[1]]), ['b9', 'b2']);
  assert.deepEqual(follow(first, [fresh[1]]), ['b9', 'b2'], 'closed before it had one');
  assert.deepEqual(lasting(first, k => k !== 'b9', 10), ['b2']);
  const same = ['b1', 'b2']; assert.equal(lasting(same, () => true, 10), same);
});
test('dragged up and down, and whole groups; to where it is already changes nothing', () => {
  const order = ['a', 'b', 'c'];
  assert.deepEqual([moved(order, 'c', { before: 'a' }), moved(order, 'a', { after: 'b' }), moved(order, 'a', { after: 'c' })], [['c', 'a', 'b'], ['b', 'a', 'c'], ['b', 'c', 'a']]);
  assert.deepEqual([moved(order, 'a', { before: 'b' }), moved(order, 'x', { before: 'a' }), moved(order, 'a', { before: 'x' }), moved(order, 'a', {})].map(o => o === order), [true, true, true, true]);
});
test('only this display, or only this Space; where the system does not tell, a window is here', () => {
  const list = rows([win('1', 'Chrome', 'a'), win('2', 'Chrome', 'b', { display_id: '2', space: 'elsewhere' }), win('3', 'Chrome', 'c', { space: 'here' })]);
  assert.deepEqual(['all', 'display', 'space'].map(range => list.filter(r => inRange(r, range, '1')).map(r => r.id)), [['1', '2', '3'], ['1', '3'], ['1', '3']]);
});
test('by use: containers in their order, also empty ones; then what is unassigned, set aside, and of other workspaces', () => {
  const box = (id, name) => ({ id, name }), list = rows([...DESK, win('6', 'Slack', '设计组', { parked: true })], { place: () => ({ id: 'w2', name: '剪视频' }) });
  const placed = new Map([['1', 'write'], ['2', 'write'], ['3', 'look'], ['4', null], ['5', STASH], ['6', null]].map(([id, container]) => [id, { container }]));
  const { groups } = arrange(list, 'use', NONE, { containers: [box('ai', '问 AI'), box('write', '写'), box('look', '查')], placed, rest: '未分配' });
  assert.deepEqual(groups.map(g => [g.kind, g.name, g.rows.map(r => r.id).join()]), [['use', '问 AI', ''], ['use', '写', '1,2'], ['use', '查', '3'], ['rest', '未分配', '4'], ['stash', '暂存', '5'], ['away', '剪视频', '6']]);
  assert.deepEqual([...numbersOf(groups)], [['1', '10'], ['2', '11'], ['3', '20'], ['4', '30'], ['5', '40'], ['6', '50']], 'an empty group keeps its numbers');
});
test('without groups: one list, every ten rows are a group of numbers', () => {
  const { groups } = arrange(rows(Array.from({ length: 12 }, (_, i) => win(String(i), 'Chrome', `w${i}`))), 'none'), numbers = [...numbersOf(groups).values()];
  assert.deepEqual([groups.length, groups[0].kind, numbers], [1, 'flat', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '10', '11']]);
});
test('numbers (B14, SM9, SM31): 1 to 9 and 0, then 10 to 99; more rows and groups have none', () => {
  const group = (n, count) => ({ kind: 'app', rows: Array.from({ length: count }, (_, i) => ({ id: `${n}.${i}` })) }), numbers = numbersOf([group(0, 2), group(1, 3)]);
  assert.deepEqual([...numbers.values()], ['1', '2', '10', '11', '12']);
  const many = numbersOf(Array.from({ length: 12 }, (_, g) => group(g, 11)));
  assert.deepEqual([many.get('0.9'), many.get('0.10'), many.get('9.9'), many.get('9.10'), many.get('10.0'), many.size], ['0', undefined, '99', undefined, undefined, 100]);
  assert.deepEqual([spanOf(0), spanOf(1), spanOf(9), spanOf(10)], ['1–0', '10–19', '90–99', '']);
});
test('the unread of an app are at its first row, those a title tells at their own', () => {
  const list = rows([win('1', '微信', 'a'), win('2', '微信', 'b'), win('3', 'Chrome', '(3) x'), win('4', 'Chrome', 'y')], { apps: [app('微信', { badge: '5' }), app('Chrome', { badge: '9' })] });
  assert.deepEqual([...unreadOf(arrange(list, 'app').groups)], [['1', '5'], ['3', '3']]);
});
test('what the user has put aside is the last group, however the others are grouped, and has numbers of its own (add. 10.2)', () => {
  const list = rows(Array.from({ length: 14 }, (_, i) => win(String(i), i % 2 ? 'Chrome' : 'Slack', `t${i}`)), { aside: id => id === '3' || id === '4' });
  const app = arrange(list, 'app').groups, none = arrange(list, 'none').groups; assert.deepEqual(app.map(g => [g.kind, g.rows.length]), [['app', 6], ['app', 6], ['stash', 2]]); assert.deepEqual(none.map(g => [g.kind, g.name, g.rows.length]), [['flat', '', 12], ['stash', '暂存', 2]]);
  const numbers = numbersOf(none); assert.deepEqual([numbers.get('0'), numbers.get(none[0].rows[11].id), numbers.get('3'), numbers.get('4'), new Set(numbers.values()).size], ['1', '11', '20', '21', 14]);
});
