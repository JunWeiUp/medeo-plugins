// Windows put into groups by hand, in the whole plugin (feature 25): a row that is dragged, the window itself, and a group among the others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, SCREEN, plugin, sleep, until } from './host.mjs';
import { saved } from './preview-scenes.mjs';

const TWO = { screens: [SCREEN('1'), SCREEN('2', 1500)], windows: DESK().map(w => ['ch1', 'ch2', 'wx'].includes(w.id) ? { ...w, display_id: '2' } : w) };
const shown = async (t, n = 1) => { await until(() => t.side(n)?.groups.length, `sidebar ${n}`); };
const USE = (more = {}) => ({ storage: { ...saved({ sides: { u1: { group: 'use', range: 'all', pinned: true } } }, undefined, 'w1'), ...more } }), group = (t, name) => t.side().groups.find(g => g.name === name)?.rows.map(r => r.id);
test('dragged into another container a window belongs there, before any rule, also when its app was started again; it says what it remembers, and that can be undone (WF-3, B20, SM14)', () => plugin(USE(), async t => {
  await shown(t); await sleep(1300); t.fromSide({ type: 'assign', id: 'zs', container: 'write' }); await until(() => group(t, '写').includes('zs'), 'the row to move'); await until(() => t.toastText(), 'the line'); assert.equal(t.toastText(), '记住了：开着 medeo 的「终端」以后分配到「写」'); assert.ok(t.row('zs').fresh && !t.row('vs1').fresh);
  t.press('undo'); await until(() => group(t, '未分配').includes('zs'), 'it to go back'); assert.ok(!t.row('zs').fresh);
  t.fromSide({ type: 'assign', id: 'gpt', container: 'write' }); await until(() => group(t, '写').includes('gpt'), 'the hand to win over the rule'); assert.deepEqual(group(t, '问 AI'), ['cl']); await sleep(80);
  const gpt = t.medeo.windows.find(w => w.id === 'gpt'); t.medeo.changed(t.medeo.windows.filter(w => w !== gpt)); await until(() => !t.rows().some(r => r.id === 'gpt'), 'the app to quit'); await sleep(450); t.medeo.changed([{ ...gpt, id: 'gpt-2' }, ...t.medeo.windows]); await until(() => group(t, '写').includes('gpt-2'), 'the window to be known again');
}));
test('out of its group: it belongs to none, and stays so though a rule says otherwise', () => plugin(USE(), async t => {
  await shown(t); t.fromSide({ type: 'assign', id: 'cl', container: null }); await until(() => group(t, '未分配').includes('cl'), 'it to leave'); await until(() => t.toastText(), 'the line'); assert.equal(t.toastText(), '「Claude 方案评审」不再属于哪一组'); await sleep(500); assert.deepEqual(group(t, '问 AI').filter(id => id === 'cl'), []);
  t.press('undo'); await until(() => group(t, '问 AI').includes('cl'), 'it to come back');
}));
test('dragging a row into a group on another display remembers its group without moving the window across screens (R12, user feedback)', () => plugin({
  screens: [SCREEN('1'), SCREEN('2', 1500)],
  windows: DESK().map(w => w.id === 'zs' ? { ...w, display_id: '2', frame: { x: 1620, y: 120, width: 900, height: 640 } } : w),
  storage: { ...USE().storage, 'wm.here': { ...USE().storage['wm.here'], laid: ['w1'] } },
}, async t => {
  await shown(t);
  const was = structuredClone(t.medeo.windows.find(w => w.id === 'zs').frame);
  t.fromSide({ type: 'assign', id: 'zs', container: 'write' });
  await until(() => group(t, '写').includes('zs'), 'the row to move into 写');
  await until(() => t.toastText(), 'the line');
  await sleep(150);
  assert.equal(t.medeo.count('window_management.set_frames'), 0, 'assigning via sidebar drag must not move or switch screens');
  assert.deepEqual(t.medeo.windows.find(w => w.id === 'zs').frame, was);
  t.press('undo');
  await until(() => group(t, '未分配').includes('zs'), 'it to belong to none again');
  assert.deepEqual(t.medeo.windows.find(w => w.id === 'zs').frame, was);
}));
test('a window itself is dragged onto a group of the sidebar: the group lights up, and the window belongs there (B20, plan 7.4)', () => plugin({ ...USE(), ...TWO, storage: saved({ sides: { u1: { group: 'use', range: 'all', pinned: true }, u2: { group: 'use', range: 'all', pinned: true } } }, undefined, 'w1') }, async t => {
  await shown(t, 2); assert.equal(t.medeo.edges.drops, undefined, 'nowhere to drop it yet'); t.fromSide({ type: 'zones', zones: [{ group: 'ai', top: 44, height: 90 }, { group: 'write', top: 134, height: 90 }, { group: 'rest', top: 224, height: 300 }] }, 2);
  await until(() => t.medeo.edges.drops, 'the areas'); assert.deepEqual(t.medeo.edges.drops[1], { id: '2:write', x: 1500, y: 174, width: 280, height: 90 }); assert.deepEqual(t.medeo.edges.edges, ['left']);
  const over = n => t.last(`side-${n}`, 'over')?.group; t.medeo.over('zs', '2:write'); await until(() => over(2) === 'write', 'the group to light up'); assert.equal(over(1), null); t.medeo.over('zs', null); await until(() => over(2) === null, 'it to go out');
  t.medeo.drop('zs', '2:write'); await until(() => group(t, '写').includes('zs'), 'the window to belong there'); await until(() => /终端.*「写」/.test(t.toastText() ?? ''), 'the line'); t.medeo.drop('zs', '2:rest'); await until(() => group(t, '未分配').includes('zs'), 'it to be let out');
  const calls = t.medeo.count('window_management.edges'); t.medeo.edit('zs', { title: 'x' }); await sleep(100); assert.equal(t.medeo.count('window_management.edges'), calls, 'the areas are said once');
}));
test('groups by use are dragged as well, and with them their numbers', () => plugin(USE(), async t => {
  await shown(t); t.fromSide({ type: 'move-group', id: 'look', before: 'ai' }); await until(() => t.side().groups[0].name === '查', 'the group to move'); assert.deepEqual(t.side().groups.slice(0, 3).map(g => [g.name, g.span]), [['查', '1–0'], ['问 AI', '10–19'], ['写', '20–29']]);
  await until(() => t.kept('wm.workspace.w1').containers.map(c => c.id).join() === 'look,ai,write', 'it to be written');
}));
