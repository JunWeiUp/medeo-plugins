// Displays that come and go, in the whole plugin (B24): the windows of the workspace that is shown go to the places they have there, once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN, plugin, sleep, until } from './host.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

/** Where the three groups are on the one display that stays: next to each other. */
const PLACES = { format: 1, device: { id: 'mac1', name: 'Mac', system: 'mac', seen: 1 }, configurations: [{ id: 'one', name: '只有一块屏', used: 1, displays: [], layouts: { w1: { ai: [0, 0, 0, 30, 100], write: [0, 30, 0, 40, 100], look: [0, 70, 0, 30, 100] } } }], screens: { one: ['u1'] } };
test('plugged and unplugged again and again only the last time counts, and one line says how many windows were moved, with an undo (B24, R12)', () => plugin({ screens: [SCREEN('1'), SCREEN('2', 1500)], storage: { ...saved({}, [WRITING, VIDEO]), 'wm.now': { workspace: 'w1' }, 'wm.device': PLACES } }, async t => {
  const moved = () => t.medeo.args('window_management.set_frames').length, plug = screens => { t.medeo.screens = screens; t.medeo.signal('displays'); };
  const before = moved(), was = Object.fromEntries(t.medeo.windows.map(w => [w.id, w.frame])); plug([SCREEN('1')]); await sleep(700); plug([SCREEN('1'), SCREEN('2', 1500)]); await sleep(700); plug([SCREEN('1')]); await until(() => !t.medeo.edges.line.includes('2'), 'the sidebar to follow at once');
  assert.equal(moved(), before, 'not yet'); await until(() => moved() > before, 'the windows'); await sleep(300); await until(() => /^已按「只有一块屏」排好，挪了 [1-9]\d* 个窗口$/.test(t.toastText() ?? ''), 'the line'); assert.deepEqual(t.toast().buttons.map(b => b.label), ['全部撤销', '暂停自动归位']); const once = moved();
  t.press('undo'); await until(() => t.medeo.windows.every(w => JSON.stringify(w.frame) === JSON.stringify(was[w.id])), 'all of them to go back'); await sleep(100); assert.ok(moved() > once);
}));
