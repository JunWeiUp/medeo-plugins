// Numbers in the whole plugin (feature 16), which keys there are, and what becomes of them when somebody else has them (R11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, SCREEN, plugin, sleep, until, win } from './host.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const here = (more = {}, spaces = []) => ({ storage: saved(more, spaces) }), front = t => t.medeo.windows.find(w => w.focused)?.id;
/** ⌘Tab, held until the panel is there. */
const hold = async (t, id) => { t.medeo.keys.start(id, 'Tab'); await until(() => t.shows('panel-1') && t.panel(), 'the panel'); };

const THREE = () => [win('a1', 'VS Code', 'one', { focused: true }), win('a2', 'VS Code', 'two'), win('b1', 'Google Chrome', 'x'), win('b2', 'Google Chrome', 'y'), win('b3', 'Google Chrome', 'z')], numbers = t => t.rows().map(r => [r.id, r.number]), numbered = t => t.shows('side-1') && !!t.side()?.groups[0]?.rows[0]?.number;
test('⌥ held shows the numbers, and letting go after digits switches (B14, SM9)', () => plugin({ windows: THREE() }, async t => {
  assert.deepEqual(t.medeo.watch.holds.find(h => h.id === 'numbers'), { id: 'numbers', key: 'Alt', starts: 'digit', alone_ms: 300 });
  t.medeo.keys.alone('numbers', true); await until(() => numbered(t), 'the sidebar'); assert.deepEqual(numbers(t), [['a1', '1'], ['a2', '2'], ['b1', '10'], ['b2', '11'], ['b3', '12']]);
  t.medeo.keys.start('numbers', '2'); await until(() => t.row('a2').hit, 'the row to stand out'); t.medeo.keys.end(); t.medeo.keys.alone('numbers', false); await until(() => front(t) === 'a2' && !t.shows('side-1'), 'the window');
  t.medeo.keys.alone('numbers', true); await until(() => numbered(t), 'the sidebar'); t.medeo.keys.start('numbers', '1'); t.medeo.keys.key('2'); await until(() => t.row('b3').hit && !t.row('a1').hit, 'the other row to stand out'); t.medeo.keys.end();
  await until(() => front(t) === 'b3', 'the window'); assert.deepEqual(t.activated(), ['a2', 'b3']);
  await sleep(300); await t.slide(); assert.ok(t.rows().every(r => !r.number), 'without the key there are none');
}));
test('digits typed at once switch without the sidebar coming out (add. 2.2)', () => plugin({ windows: THREE() }, async t => {
  t.medeo.keys.start('numbers', '1'); t.medeo.keys.key('0'); t.medeo.keys.end(); await until(() => front(t) === 'b1', 'the window'); await sleep(400); assert.ok(!t.medeo.opened.has('side-1'));
}));
test('a number nobody has, a third digit, Esc: nothing happens; one can be taken back (B14, SM31)', async () => {
  await plugin({ windows: [...Array.from({ length: 11 }, (_, i) => win(`a${i + 1}`, 'VS Code', `${i}`, { focused: i === 0 })), win('b1', 'Google Chrome', 'x')] }, async t => {
    t.medeo.keys.alone('numbers', true); await until(() => numbered(t), 'the numbers'); assert.deepEqual(numbers(t).slice(8), [['a9', '9'], ['a10', '0'], ['a11', undefined], ['b1', '10']]);
    t.medeo.keys.start('numbers', '0'); t.medeo.keys.end(); await until(() => front(t) === 'a10', 'the tenth');
    for (const digits of ['99', '3x', '7']) { t.medeo.keys.start('numbers', digits[0]); if (digits[1]) t.medeo.keys.key(digits[1]); t.medeo.keys.end(digits === '7' ? 'escape' : 'release'); await sleep(20); if (digits === '3x') await until(() => front(t) === 'a3', 'a letter among them is no digit'); }
    assert.deepEqual(t.activated(), ['a10', 'a3']);
    t.medeo.keys.start('numbers', '4'); t.medeo.keys.key('Backspace'); t.medeo.keys.key('1'); t.medeo.keys.key('0'); t.medeo.keys.key('5'); t.medeo.keys.end(); await until(() => front(t) === 'b1', 'the window'); assert.equal(t.activated().length, 3);
  });
});
test('while ⌥ is held a number stays with its window, also when another one closes; a dragged row takes a new one (R9, B6)', () => plugin({ windows: THREE() }, async t => {
  t.medeo.keys.alone('numbers', true); await until(() => numbered(t), 'the numbers'); t.medeo.shut('b1'); await until(() => !t.row('b1'), 'the window to go'); assert.deepEqual(numbers(t), [['a1', '1'], ['a2', '2'], ['b2', '11'], ['b3', '12']]);
  t.fromSide({ type: 'move', id: 'b3', before: 'b2' }); await until(() => t.row('b3').number === '10', 'the new number'); assert.deepEqual(numbers(t).slice(2), [['b3', '10'], ['b2', '11']]);
  t.medeo.keys.start('numbers', '1'); t.medeo.keys.key('1'); t.medeo.keys.end(); await until(() => front(t) === 'b2', 'the window');
}));
test('the numbers are those of the display the pointer is on, and a sidebar that is pinned shows them at once (the user, 2026-12-31)', () => plugin({ screens: [SCREEN('1'), SCREEN('2', 1500)], windows: THREE().map(w => w.id.startsWith('b') ? { ...w, display_id: '2' } : w), ...here({ sides: { u1: { group: 'app', range: 'display', pinned: true }, u2: { group: 'app', range: 'display', pinned: true } } }) }, async t => {
  assert.equal(t.medeo.watch.holds.find(h => h.id === 'numbers').alone_ms, 0); await until(() => t.shows('side-1') && t.shows('side-2'), 'both sidebars');
  t.medeo.keys.alone('numbers', true); await until(() => t.row('a1').number === '1', 'the numbers'); assert.ok(t.rows(2).every(r => !r.number)); t.medeo.keys.alone('numbers', false); await until(() => !t.row('a1').number, 'them to go'); assert.ok(t.shows('side-1'));
  assert.equal(front(t), 'a1'); t.medeo.pointer = { ...t.medeo.pointer, x: 1800 };
  t.medeo.keys.alone('numbers', true); await until(() => t.row('b1', 2).number === '1', 'those of the other one'); assert.ok(t.rows(1).every(r => !r.number), 'the window in use is on this one'); t.medeo.keys.alone('numbers', false);
  await until(() => !t.row('b1', 2).number, 'them to go'); t.medeo.keys.start('numbers', '3'); t.medeo.keys.end(); await until(() => front(t) === 'b3', 'the third of the other display');
}));
test('holding ⌥ brings the sidebar out on the display the pointer is on, wherever the window in use is (the user, 2026-12-31)', () => plugin({ screens: [SCREEN('1'), SCREEN('2', 1500)], windows: THREE() }, async t => {
  t.medeo.pointer = { ...t.medeo.pointer, x: 1800 }; t.medeo.keys.alone('numbers', true); await until(() => t.shows('side-2'), 'the sidebar'); assert.ok(!t.shows('side-1')); await until(() => t.row('a1', 2).number === '1', 'its numbers');
  t.medeo.keys.alone('numbers', false); await until(() => !t.shows('side-2'), 'it to go'); t.medeo.pointer = { ...t.medeo.pointer, x: 700 };
  t.medeo.keys.alone('numbers', true); await until(() => t.shows('side-1'), 'the sidebar here'); assert.ok(!t.shows('side-2')); t.medeo.keys.alone('numbers', false); await until(() => !t.shows('side-1'), 'it to go');
  t.medeo.keys.alone('numbers', true); t.medeo.keys.alone('numbers', false); await sleep(500); assert.ok(!t.shows('side-1') && !t.shows('side-2'), 'only touched: nothing comes');
}));
test('Medeo does not say where the pointer is, or not in time: the numbers are those of the display with the window in use, and nobody waits', async () => {
  const two = { screens: [SCREEN('1'), SCREEN('2', 1500)], windows: THREE().map(w => ({ ...w, focused: w.id === 'b2', ...(w.id.startsWith('b') ? { display_id: '2' } : {}) })), ...here({ sides: { u1: { group: 'app', range: 'display', pinned: false }, u2: { group: 'app', range: 'display', pinned: false } } }) };
  for (const more of [{ fail: { pointer: 'failed' } }, { pointerMs: 3000 }]) await plugin({ ...two, ...more }, async t => { await until(() => t.medeo.watch, 'the keys'); assert.equal(front(t), 'b2'); t.medeo.keys.start('numbers', '3'); t.medeo.keys.end(); const from = performance.now(); await until(() => front(t) === 'b3', 'the third of that display'); assert.ok(performance.now() - from < 1500); });
});

test('which keys: ⌘Tab and ⌘` over the system, others once it was given back, none while Contexts has them (B17, SM4, R11)', async () => {
  const chords = t => Object.fromEntries(t.medeo.watch.chords.map(({ id, ...c }) => [id, c]));
  await plugin({}, async t => { assert.deepEqual(chords(t), { switch: { keys: 'Command+Tab', hold: true, over_system: true }, app: { keys: 'Command+`', hold: true, over_system: true }, find: { keys: 'Control+Space' } }); });
  await plugin(here({ takeover: false }), async t => { assert.deepEqual(chords(t), { switch: { keys: 'Alt+Tab', hold: true }, app: { keys: 'Alt+`', hold: true }, find: { keys: 'Control+Space' } }); });
  await plugin({ system: 'windows', ...here({ takeover: true }, [WRITING, VIDEO]) }, async t => { assert.deepEqual([chords(t).switch, chords(t).app, chords(t).find, chords(t)['space-w2']], [{ keys: 'Alt+Tab', hold: true, over_system: true }, { keys: 'Alt+`', hold: true }, { keys: 'Control+Shift+Space' }, { keys: 'Command+Control+2', over_system: true }]); });
  await plugin(here({ keysOff: { asked: false } }), async t => { assert.deepEqual([t.medeo.watch, t.medeo.count('window_management.keys')], [undefined, 0]); await t.slide(); assert.deepEqual([t.rows().length, t.side().chip.kind], [12, 'off']); t.fromSide({ type: 'chip', what: 'use' }); await until(() => t.medeo.watch?.chords[0].keys === 'Command+Tab' && !t.side().chip, 'them to be ours'); });
});
test('⌃⌥1 to 9 are the workspaces in their order, but for one with a key of its own', () => plugin(here({}, [{ ...WRITING, hotkey: { mac: 'Control+Alt+2', windows: null } }, VIDEO, { ...VIDEO, id: 'w3', name: '回消息', order: 3 }]), async t => {
  assert.deepEqual(t.medeo.watch.chords.filter(c => c.id.startsWith('space')), [{ id: 'space-w1', keys: 'Control+Alt+2' }, { id: 'space-w3', keys: 'Control+Alt+3' }]);
  t.medeo.keys.press('space-w1'); await until(() => t.kept('wm.now')?.workspace === 'w1' && t.medeo.windows.find(w => w.id === 'wx').parked, 'the workspace'); assert.ok(!t.medeo.windows.find(w => w.id === 'ob').parked);
}));
test('⌃Space changes the input source: the search has another key, and one line says so, once', async () => {
  const medeo = await plugin({ refused: { 'Control+Space': { error: 'shortcut_system', by: 'input_source' } } }, async t => {
    await until(() => t.medeo.watch.chords.find(c => c.id === 'find').keys === 'Control+Shift+Space', 'the other key'); await until(() => t.toastText(), 'the line'); assert.equal(t.toastText(), '⌃空格 正用来切换输入法，打开搜索改用 ⌃⇧空格'); await until(() => t.kept('wm.here').told.includes('find-else'), 'it to be written');
  });
  await plugin({ storage: medeo.storage, refused: medeo.refused }, async t => { await until(() => t.medeo.watch.chords.find(c => c.id === 'find').keys === 'Control+Shift+Space', 'the other key'); await sleep(50); assert.equal(t.toast(), undefined); });
});
test('somebody else has the keyboard: the sidebar says who, and still works (B31, CTX28, table 7-4)', () => plugin({ windows: [...DESK(), win('op', '1Password', '1Password — 锁定')] }, async t => {
  t.medeo.keys.state({ state: 'paused', reason: 'secure_input', application: '1Password', application_id: 'com.1password.1password' }); await t.slide(); await until(() => t.side().chip, 'the mark');
  assert.deepEqual(t.side().chip, { kind: 'paused', reason: 'secure_input', name: '1Password', window: true }); t.fromSide({ type: 'chip', what: 'go' }); await until(() => front(t) === 'op', 'its window');
  await t.slide(); t.fromSide({ type: 'pick', id: 'ob' }); await until(() => front(t) === 'ob', 'a click works');
  t.medeo.keys.state({ state: 'on' }); await t.slide(); await until(() => !t.side().chip, 'the mark to go');
}));
test('all keys belong to an app the user has named while it is in front (B16, CTX22)', () => plugin({ windows: [...DESK(), win('pd', 'Parallels Desktop', 'Windows 11')], storage: { ...saved({}, []), 'wm.apps': [{ id: 'vscode', show: true, move: true, pauseKeys: true, names: {}, builtin: true }] } }, async t => {
  assert.deepEqual(t.medeo.watch.pause_in, ['com.microsoft.VSCode']);
  t.medeo.keys.state({ state: 'paused', reason: 'application', application: 'VS Code', application_id: 'com.microsoft.VSCode' }); await t.slide(); await until(() => t.side().chip?.reason === 'application', 'the mark');
  t.fromSide({ type: 'chip', what: 'unpause' }); await until(() => !t.medeo.watch.pause_in.length, 'it to be forgotten'); assert.ok(!t.kept('wm.apps')?.some(a => a.pauseKeys));
}));
test('Medeo gave the keys back because we were slow: they are asked for again after a moment, but not for ever (R11)', () => plugin({}, async t => {
  const asked = () => t.medeo.count('window_management.keys'), first = asked(), off = () => t.medeo.keys.state({ state: 'off', reason: 'not_answering' });
  off(); await t.slide(); await until(() => t.side().chip?.reason === 'broken', 'the mark'); assert.equal(asked(), first);
  t.medeo.keyState = { state: 'on' }; await until(() => asked() === first + 1 && !t.side().chip, 'them to be ours');
  off(); off(); off(); await until(() => t.side().chip, 'the mark'); t.medeo.keyState = { state: 'on' }; t.fromSide({ type: 'chip', what: 'use' }); await until(() => asked() === first + 2 && !t.side().chip, 'them to be ours, as the user has asked');
}));
test('Medeo is told only what is new, and not while somebody is typing', () => plugin(here({}, [WRITING]), async t => {
  const asked = t.medeo.count('window_management.keys'); t.medeo.changed(DESK().slice(0, 5)); await sleep(80); assert.equal(t.medeo.count('window_management.keys'), asked);
  await hold(t, 'switch'); t.fromSide({ type: 'pin', on: true }, 1); t.medeo.edge(); await until(() => t.shows('side-1'), 'the sidebar'); t.fromSide({ type: 'pin', on: true }); await until(() => t.kept('wm.here').sides?.u1?.pinned, 'it to be pinned'); await sleep(50); assert.equal(t.medeo.count('window_management.keys'), asked);
  t.medeo.keys.end('escape'); await until(() => t.medeo.count('window_management.keys') === asked + 1, 'the news'); assert.equal(t.medeo.watch.holds.find(h => h.id === 'numbers').alone_ms, 0);
}));
test('a Medeo without these keys has the sidebar and the search all the same', () => plugin({ able: { arrange: true, apps: true } }, async t => { assert.equal(t.medeo.watch, undefined); await t.slide(); assert.deepEqual([t.rows().length, t.side().chip, t.side().deeds], [12, undefined, []]); }));
test('another Medeo has the keys: it is said by name, and they come over by themselves when it has quit (plan 7.3, 8)', () => plugin({ keyState: { state: 'off' }, refused: { 'Command+Tab': { error: 'shortcut_conflict', by: 'Medeo (STG)' }, 'Command+`': { error: 'shortcut_conflict', by: 'Medeo (STG)' } } }, async t => {
  await t.slide(); assert.deepEqual(t.side().chip, { kind: 'paused', reason: 'other', name: 'Medeo (STG)' });
  const asked = t.medeo.count('window_management.keys'); t.medeo.refused = {}; t.medeo.keys.state({ state: 'on' }); await until(() => t.medeo.count('window_management.keys') === asked + 1 && !t.side().chip, 'them to be ours'); t.medeo.keys.start('switch', 'Tab'); t.medeo.keys.end(); await until(() => front(t) === 'vs2', 'a switch');
}));
test('another plugin has them: nobody says which', () => plugin({ fail: { 'window_management.keys': 'resource_busy', keys: 'resource_busy' } }, async t => { await t.slide(); assert.deepEqual(t.side().chip, { kind: 'paused', reason: 'other' }); t.fromSide({ type: 'pick', id: 'ob' }); await until(() => front(t) === 'ob', 'a click works'); }));
test('taking them over failed for a moment: it is said, and tried again by itself', () => plugin({ fail: { keys: 'provider_restarting' } }, async t => { await t.slide(); assert.equal(t.side().chip?.reason, 'broken'); t.medeo.fail = {}; await until(() => !t.side().chip && t.medeo.watch, 'them to be ours'); }));
