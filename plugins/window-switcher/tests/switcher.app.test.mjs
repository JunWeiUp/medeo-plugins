// The panel in the middle in the whole plugin: ⌘Tab, ⌘` and switchers of one's own (feature 12), and typing while a key is held (14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, SCREEN, plugin, sleep, until, win } from './host.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const here = (more = {}, spaces = []) => ({ storage: saved(more, spaces) });
/** Tapped and let go at once. */
const tap = async (t, id, key = 'Tab', shift = false) => { t.medeo.keys.start(id, key, shift); t.medeo.keys.end(); await sleep(0); };
/** Held until the panel is there. */
const hold = async (t, id, key = 'Tab', shift = false) => { t.medeo.keys.start(id, key, shift); await until(() => t.shows('panel-1') && t.panel() && t.last('panel-1', 'draw').view.kind === (id.startsWith('custom') ? 'custom' : id), 'the panel'); };
const chosen = t => { const { view } = t.last('panel-1'), at = t.seen.filter(m => m.to === 'panel-1' && m.type === 'at' && m.n === view.n).at(-1), drawn = t.seen.lastIndexOf(t.last('panel-1')); return view.rows[at && t.seen.lastIndexOf(at) > drawn ? at.at : view.at]?.id; };
const front = t => t.medeo.windows.find(w => w.focused)?.id;
const calls = (t, name) => t.medeo.args(`window_management.${name}`);

test('⌘Tab tapped goes to the window before, tapped again back, and no panel flashes by (B7, SM7)', () => plugin({}, async t => {
  await tap(t, 'switch'); await until(() => front(t) === 'vs2', 'the window before');
  await tap(t, 'switch'); await until(() => front(t) === 'vs1', 'the first one again');
  await sleep(200); assert.deepEqual([t.activated(), [...t.medeo.opened.keys()].filter(id => id.startsWith('panel'))], [['vs2', 'vs1'], []]);
  assert.deepEqual(t.medeo.acks, [1, 2], 'Medeo knows that we are there');
}));
test('two taps faster than an app can follow go there and back', () => plugin({ switchMs: 120 }, async t => {
  await tap(t, 'switch'); await sleep(30); await tap(t, 'switch');
  await until(() => t.activated().length === 2, 'both'); await sleep(200); assert.deepEqual([t.activated(), front(t)], [['vs2', 'vs1'], 'vs1']);
}));
test('held, Tab goes down, with ⇧ up, around the ends; letting go switches to what is chosen (B8, CTX1)', () => plugin({ bare: ['日历'], screens: [SCREEN('1'), SCREEN('2', 1500)] }, async t => {
  await hold(t, 'switch'); assert.ok(!t.medeo.opened.has('panel-2'), 'nothing on the display the pointer is not on');
  assert.deepEqual([t.results(), chosen(t), t.panel().field, t.medeo.opened.get('panel-1').focusable, t.medeo.input], [['vs1', 'vs2', 'ob', 'ch1', 'ch2', 'gpt', 'cl', 'wx', 'fs', 'fd', 'zs', 'md', 'app:com.apple.iCal'], 'vs2', false, false, 'user']);
  for (const [key, shift, id] of [['Tab', false, 'ob'], ['Tab', true, 'vs2'], ['Down', false, 'ob'], ['Up', false, 'vs2'], ['Tab', true, 'vs1'], ['Tab', true, 'app:com.apple.iCal'], ['Tab', false, 'vs1'], ['End', false, 'app:com.apple.iCal'], ['Home', false, 'vs1'], ['Tab', false, 'vs2'], ['Tab', false, 'ob']]) { t.medeo.keys.key(key, { shift }); await until(() => chosen(t) === id, `${key} to ${id}`); }
  t.medeo.keys.end(); await until(() => front(t) === 'ob' && !t.shows('panel-1'), 'the window');
  assert.deepEqual(t.activated(), ['ob']);
}));
test('holding Tab or ` does not keep stepping; only another tap moves on, while arrows still repeat (the user, 2026-12-31)', () => plugin({}, async t => {
  await hold(t, 'switch'); assert.equal(chosen(t), 'vs2');
  for (let i = 0; i < 4; i++) t.medeo.keys.key('Tab', { repeat: true });
  await sleep(40); assert.equal(chosen(t), 'vs2', 'holding Tab stays on the second row');
  t.medeo.keys.key('Tab', { repeat: false }); await until(() => chosen(t) === 'ob', 'next tap moves down');
  t.medeo.keys.key('Tab', { shift: true, repeat: true }); await sleep(40); assert.equal(chosen(t), 'ob', 'holding ⇧Tab stays too');
  t.medeo.keys.key('Down', { repeat: true }); await until(() => chosen(t) === 'ch1', 'holding Down still steps');
  t.medeo.keys.end('escape'); await until(() => !t.shows('panel-1'), 'panel closes');
  await hold(t, 'app', '`'); assert.equal(chosen(t), 'vs2');
  for (let i = 0; i < 3; i++) t.medeo.keys.key('`', { repeat: true });
  await sleep(40); assert.equal(chosen(t), 'vs2', 'holding ` stays too');
  t.medeo.keys.key('`', { repeat: false }); await until(() => chosen(t) === 'vs1', 'next ` tap moves on');
  t.medeo.keys.end('escape');
}));
test('it comes on the display the pointer is on now, each time (the user, 2026-12-31)', () => plugin({ screens: [SCREEN('1'), SCREEN('2', 1500)] }, async t => {
  await hold(t, 'switch'); t.medeo.keys.end('escape'); await until(() => !t.shows('panel-1'), 'the panel to go');
  t.medeo.pointer = { ...t.medeo.pointer, x: 1800 }; t.medeo.keys.start('switch', 'Tab'); await until(() => t.shows('panel-2'), 'the panel on the other display');
  assert.ok(!t.shows('panel-1')); t.medeo.keys.end('escape'); await until(() => !t.shows('panel-2'), 'the panel to go');
}));
test('let go before the panel was there, and held again: the first one does not take the second away', () => plugin({ opening: { 'panel-1': [500, 50] } }, async t => {
  t.medeo.keys.start('switch', 'Tab'); await sleep(200); t.medeo.keys.end('escape'); await sleep(20); t.medeo.keys.start('switch', 'Tab'); await sleep(700);
  assert.ok(t.shows('panel-1')); t.medeo.keys.end('escape'); await until(() => !t.shows('panel-1'), 'the panel to go'); await sleep(100); assert.ok(!t.shows('panel-1'));
}));
test('⇧ from the beginning starts at the end; Esc and somebody who takes the keyboard change nothing', () => plugin({}, async t => {
  await hold(t, 'switch', 'Tab', true); assert.equal(chosen(t), 'md'); t.medeo.keys.end('escape'); await until(() => !t.shows('panel-1'), 'the panel to go');
  await hold(t, 'switch'); t.medeo.keys.end('blocked'); await until(() => !t.shows('panel-1'), 'the panel to go'); assert.deepEqual([t.activated(), front(t)], [[], 'vs1']);
}));
test('with a single window there is nothing to switch to (B7)', () => plugin({ windows: [win('a', 'VS Code', 'x', { focused: true })] }, async t => {
  await tap(t, 'switch'); t.medeo.keys.start('switch', 'Tab'); await sleep(200); assert.deepEqual([t.activated(), t.shows('panel-1')], [[], false]); t.medeo.keys.end();
}));
test('with none of them in front the first one is the one to go to', () => plugin({ windows: DESK().map(w => ({ ...w, focused: false })) }, async t => { await tap(t, 'switch'); await until(() => front(t) === 'vs1', 'the window'); }));
test('an app without a window is last; choosing it is a click on its icon in the Dock (SM26)', () => plugin({ windows: DESK().filter(w => w.id !== 'fd'), bare: ['访达'], opens: { 访达: '下载' } }, async t => {
  await hold(t, 'switch'); assert.deepEqual([t.results().at(-1), t.panel().rows.at(-1).state], ['app:com.apple.finder', 'bare']);
  t.medeo.keys.key('Tab', { shift: true }); t.medeo.keys.key('Tab', { shift: true }); t.medeo.keys.end();
  await until(() => t.medeo.windows[0].application === '访达', 'the Finder'); assert.deepEqual(t.activated(), ['com.apple.finder']);
}));
test('the chosen window closes: the next one is chosen (B8)', () => plugin({}, async t => {
  await hold(t, 'switch'); t.medeo.keys.key('Tab'); t.medeo.keys.key('Tab'); await until(() => chosen(t) === 'ch1', 'the fourth one');
  t.medeo.shut('ch1'); await until(() => !t.results().includes('ch1'), 'the row to go'); assert.equal(chosen(t), 'ch2');
  t.medeo.keys.end(); await until(() => front(t) === 'ch2', 'the window');
}));
test('typed while ⌘ is held it searches; let go it stays, with a field, and Return switches (CTX2, the user 2026-12-30)', () => plugin({}, async t => {
  await hold(t, 'switch'); t.medeo.keys.type('hyjy'); await until(() => t.panel().query === 'hyjy', 'what was found'); assert.deepEqual([t.results(), t.panel().field], [['fs'], false]);
  t.medeo.keys.end(); await until(() => t.medeo.opened.get('panel-1').focusable && t.medeo.input === 'latin', 'the field');
  assert.deepEqual([t.panel().field, t.panel().query, t.shows('panel-1'), t.activated()], [true, 'hyjy', true, []]);
  await t.type('hyj'); t.fromPanel({ type: 'commit' }); await until(() => front(t) === 'fs' && !t.shows('panel-1') && t.medeo.input === 'user', 'the window');
}));
test('Return while ⌘ is still held switches at once; what was typed can be taken back', () => plugin({}, async t => {
  await hold(t, 'switch'); t.medeo.keys.type('hy'); await until(() => t.results().join() === 'fs', 'what was found');
  t.medeo.keys.key('Backspace'); t.medeo.keys.key('Backspace'); await until(() => t.panel().query === '' && t.results().length === 12, 'all again'); assert.equal(chosen(t), 'vs2');
  t.medeo.keys.type('hy'); t.medeo.keys.end('enter'); await until(() => front(t) === 'fs', 'the window'); assert.ok(!t.shows('panel-1'));
}));
test('typed and let go before the panel was there: it comes then', () => plugin({}, async t => {
  t.medeo.keys.start('switch', 'Tab'); t.medeo.keys.type('wx'); t.medeo.keys.end(); await until(() => t.shows('panel-1') && t.panel()?.field, 'the panel');
  assert.deepEqual([t.panel().query, t.results()[0], t.activated()], ['wx', 'wx', []]); t.fromPanel({ type: 'cancel' }); await until(() => !t.shows('panel-1'), 'the panel to go');
}));
test('W, Q, M and H act on the chosen row when they are held, and are letters when they are tapped (B9, add. 3.1)', () => plugin({}, async t => {
  const held = async key => { t.medeo.keys.key(key); await until(() => t.last('panel-1', 'at')?.holding, 'it to be shown'); t.medeo.keys.held(key); };
  await hold(t, 'switch'); await held('w'); await until(() => !t.results().includes('vs2'), 'the window to close'); t.medeo.keys.up('w', 700); assert.deepEqual([chosen(t), t.panel().query, t.shows('panel-1')], ['ob', '', true]);
  await held('m'); await until(() => t.panel().rows.find(r => r.id === 'ob').state === 'minimized', 'it to be minimized'); t.medeo.keys.up('m', 700);
  t.medeo.keys.key('Tab'); await until(() => chosen(t) === 'ch1', 'the next'); await held('h'); await until(() => t.panel().rows.find(r => r.id === 'ch2').state === 'hidden', 'the app to be hidden'); t.medeo.keys.up('h', 700);
  await held('q'); await until(() => !t.results().includes('ch1') && !t.results().includes('ch2'), 'the app to quit'); t.medeo.keys.up('q', 700);
  assert.deepEqual(calls(t, 'act').map(({ action, ids, application_ids }) => [action, ...(ids ?? application_ids)]), [['close', 'vs2'], ['minimize', 'ob'], ['hide_application', 'com.google.Chrome'], ['quit_application', 'com.google.Chrome']]);
  t.medeo.keys.type('wx'); await until(() => t.panel().query === 'wx', 'letters'); assert.deepEqual([t.results()[0], calls(t, 'act').length], ['wx', 4]);
  t.medeo.keys.end('escape');
}));
test('typed fast, one letter goes down before the last is up: both are letters', () => plugin({}, async t => {
  await hold(t, 'switch'); t.medeo.keys.key('w'); t.medeo.keys.key('x'); t.medeo.keys.up('w'); t.medeo.keys.up('x'); await until(() => t.panel().query === 'wx', 'both letters');
  t.medeo.keys.key('m'); t.medeo.keys.end('enter'); await sleep(50); assert.deepEqual([calls(t, 'act'), t.activated()], [[], []], 'the last one counts too: nothing is called wxm');
}));
test('an app that wants to save first comes forward with its question, and the panel makes room (add. 3.2)', () => plugin({ asks: new Set(['vs2']) }, async t => {
  await hold(t, 'switch'); t.medeo.keys.key('w'); t.medeo.keys.held('w'); await until(() => front(t) === 'vs2' && !t.shows('panel-1'), 'the question'); assert.ok(t.medeo.windows.some(w => w.id === 'vs2'));
  t.medeo.keys.end(); await sleep(50); assert.deepEqual([front(t), t.activated()], ['vs2', []], 'letting go switches to nothing else');
}));
test('a whole container by its name: only when it is asked for twice (B9, CTX3)', () => plugin({ storage: { ...saved(), 'wm.now': { workspace: 'w1' } } }, async t => {
  await t.find(); await t.type('查'); assert.deepEqual(t.results(), ['box:look']);
  t.fromPanel({ type: 'do', deed: 'close' }); await until(() => t.panel().sure, 'the question'); assert.deepEqual([t.panel().sure, calls(t, 'act')], [{ deed: 'close', name: '查', count: 2 }, []]);
  t.fromPanel({ type: 'do', deed: 'close' }); await until(() => calls(t, 'act').length, 'both to close'); assert.deepEqual(calls(t, 'act')[0], { action: 'close', ids: ['ch1', 'ch2'] });
}));
test('⌘` has the windows of the app in use, and does nothing where there is only one (B10, CTX4)', () => plugin({}, async t => {
  await tap(t, 'app', '`'); await until(() => front(t) === 'vs2', 'the other window'); await tap(t, 'app', '`'); await until(() => front(t) === 'vs1', 'the first one again'); assert.ok(!t.medeo.opened.has('panel-1'));
  await hold(t, 'app', '`'); assert.deepEqual([t.results(), t.panel().name], [['vs1', 'vs2'], 'VS Code']); t.medeo.keys.key('`'); await until(() => chosen(t) === 'vs1', 'around the end'); t.medeo.keys.key('`', { shift: true }); await until(() => chosen(t) === 'vs2', 'and back'); t.medeo.keys.end(); await until(() => front(t) === 'vs2', 'the window');
  t.medeo.front('ob'); const before = t.activated().length; await sleep(30); await tap(t, 'app', '`'); await sleep(50); assert.equal(t.activated().length, before);
}));
test('a switcher of one\'s own has the windows of a workspace, or of one container (CTX5)', () => plugin(here({ switchers: [{ id: 's1', name: '切换器 1', keys: 'Control+Alt+Tab', workspace: 'w1', container: 'look' }, { id: 's2', name: '写', keys: 'Control+Alt+`', workspace: 'w1' }, { id: 's3', name: '旧的', keys: 'Control+Alt+J', workspace: 'gone' }] }, [WRITING, VIDEO]), async t => {
  assert.deepEqual(t.medeo.watch.chords.filter(c => c.id.startsWith('custom')), [{ id: 'custom-s1', keys: 'Control+Alt+Tab', hold: true }, { id: 'custom-s2', keys: 'Control+Alt+`', hold: true }], 'not for a workspace that is gone');
  await hold(t, 'custom-s1'); assert.deepEqual([t.results(), chosen(t), t.panel().name, t.panel().only], [['ch1', 'ch2'], 'ch1', '切换器 1', '查']); t.medeo.keys.key('Tab'); t.medeo.keys.end(); await until(() => front(t) === 'ch2', 'the window');
  await tap(t, 'custom-s1'); await until(() => front(t) === 'ch1', 'the other one');
  await hold(t, 'custom-s2', '`'); assert.deepEqual([t.results().toSorted(), t.panel().only], [['ch1', 'ch2', 'cl', 'gpt', 'ob', 'vs1'], '写方案']); t.medeo.keys.end('escape');
}));

test('Fn held, letters typed, let go: there (B12, SM6); without a letter that fits nothing happens, and Esc ends it', () => plugin({}, async t => {
  assert.deepEqual(t.medeo.watch.holds.find(h => h.id === 'hold'), { id: 'hold', key: 'Fn', starts: 'letter' });
  t.medeo.keys.start('hold', 'h'); t.medeo.keys.up('h'); t.medeo.keys.type('yjy'); await until(() => t.shows('panel-1') && t.panel()?.query === 'hyjy', 'the panel'); assert.deepEqual([t.results(), t.panel().field, t.medeo.opened.get('panel-1').focusable], [['fs'], false, false]);
  t.medeo.keys.end(); await until(() => front(t) === 'fs' && !t.shows('panel-1'), 'the window');
  t.medeo.keys.start('hold', 'w'); t.medeo.keys.type('mqh'); await until(() => t.panel().query === 'wmqh', 'letters like any others'); t.medeo.keys.end(); await until(() => !t.shows('panel-1'), 'the panel to go'); assert.deepEqual([t.activated(), calls(t, 'act')], [['fs'], []]);
  t.medeo.keys.start('hold', 'c'); await sleep(150); t.medeo.keys.end('escape'); await until(() => !t.shows('panel-1'), 'the panel to go'); assert.deepEqual(t.activated(), ['fs']);
}));
test('faster than the panel: it switches without one', () => plugin({}, async t => { t.medeo.keys.start('hold', 'w'); t.medeo.keys.key('x'); t.medeo.keys.end(); await until(() => front(t) === 'wx', 'the window'); await sleep(150); assert.ok(!t.medeo.opened.has('panel-1')); }));
