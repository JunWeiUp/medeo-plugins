// Where the groups of a workspace are, in the whole plugin (feature 30): looked at, changed, taken back, and kept for each set of displays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN, plugin, sleep, until, win } from './host.mjs';
import { ARRANGED, saved } from './preview-scenes.mjs';

const LAPTOP = SCREEN('1', 0, 1500, 980, { name: '内建视网膜显示器' }), at = (display, ...area) => ({ display, area }), frame = (t, id) => t.medeo.windows.find(w => w.id === id).frame;
const desk = (more = {}) => ({ screens: [LAPTOP], windows: ARRANGED({ win, W: 1500, H: 980 }), storage: saved({ sides: { u1: { group: 'use', range: 'all', pinned: false } }, laid: ['w1'] }, undefined, 'w1'), ...more });
const open = async t => { await t.slide(); await until(() => t.side().workspace, 'the workspace'); t.fromSide({ type: 'layout' }); await until(() => t.sheet()?.kind === 'layout', 'the layout'); };
const stored = t => t.kept('wm.device')?.configurations ?? [], own = t => stored(t).flatMap(c => Object.keys(c.layouts).length ? [[c.name, c.layouts]] : []);
const HALVES = { ai: at('u1', 0.5, 0, 0.5, 1), write: at('u1', 0, 0, 0.5, 1), look: at('u1', 0, 0, 0.5, 1) };

test('it shows what is suggested; what the user changes is where the windows go, and it is written down for these displays only (B28, R4, SM22)', () => plugin(desk(), async t => {
  await open(t); const v = t.sheet(); assert.deepEqual([v.name, v.first, v.set, v.boxes.map(b => b.name), v.shapes], ['写方案', undefined, '只有笔记本', ['问 AI', '写', '查'], [{ key: 'u1', width: 1500, height: 940, primary: true }]]); assert.deepEqual(v.regions, v.suggested); assert.deepEqual(v.regions.write, at('u1', 0, 0, 2 / 3, 1)); assert.ok(v.now.look.area[0] > 0.7, 'where its windows are now');
  t.fromSheet({ type: 'layout', regions: HALVES }); await until(() => t.toastText() === '挪了 6 个窗口', 'the line'); assert.deepEqual([frame(t, 'vs1'), frame(t, 'gpt').x, frame(t, 'ch1').x], [{ x: 0, y: 40, width: 750, height: 940 }, 750, 0]); assert.deepEqual(own(t), [['只有笔记本', { w1: { ai: [0, 50, 0, 50, 100], write: [0, 0, 0, 50, 100], look: [0, 0, 0, 50, 100] } }]]);
  assert.ok(!t.shows('sheet')); t.press('undo'); await until(() => frame(t, 'vs1').x !== 0, 'them to go back'); await until(() => !own(t).length, 'the layout as well');
}));
test('three displays are drawn larger, in a wider window, which is as high as the page says, up to what the display has (the user, 2026-12-31)', async () => {
  const bounds = t => t.medeo.opened.get('sheet').bounds;
  await plugin(desk(), async t => { await open(t); assert.equal(bounds(t).width, 700 + 64); });
  await plugin(desk({ screens: [LAPTOP, SCREEN('2', 1500), SCREEN('3', 3000)] }), async t => {
    await open(t); assert.equal(bounds(t).width, 900 + 64); t.fromSheet({ type: 'size', height: 500 }); await until(() => bounds(t).height === 500 + 64, 'its height');
    t.fromSheet({ type: 'size', height: 5000 }); await until(() => bounds(t).height === 940 - 24 + 64, 'all there is');
  });
});
test('displays go while it is open: it is about those that are left, as wide as they need, and on one of them; what was typed into another dialog stays (B24)', async () => {
  const bounds = t => t.medeo.opened.get('sheet').bounds, three = more => desk({ screens: [LAPTOP, SCREEN('2', 1500), SCREEN('3', 3000)], ...more }), unplug = t => { t.medeo.screens = [LAPTOP]; t.medeo.signal('displays'); }, inside = t => bounds(t).x >= 0 && bounds(t).x + bounds(t).width <= 1500;
  await plugin(three(), async t => { await open(t); assert.equal(bounds(t).width, 900 + 64); unplug(t); await until(() => t.sheet().shapes.length === 1 && bounds(t).width === 700 + 64, 'the other width'); assert.ok(inside(t)); });
  await plugin(three({ pointer: { x: 3200, y: 300, modifiers: [] }, storage: saved({}, []) }), async t => {
    await t.command('save-workspace'); await until(() => t.sheet()?.kind === 'save', 'the dialog'); const there = structuredClone(bounds(t)); assert.ok(there.x >= 3000); const drawn = t.seen.filter(m => m.to === 'sheet').length;
    t.medeo.pointer = { ...t.medeo.pointer, x: 5 }; t.medeo.signal('displays'); await sleep(100); assert.deepEqual(bounds(t), there, 'its display is still there, wherever the pointer is');
    unplug(t); await until(() => inside(t), 'it to come along'); assert.equal(t.seen.filter(m => m.to === 'sheet').length, drawn, 'not drawn again, which would take back what was typed');
  });
});
test('agreed to as it is suggested: its windows go there, and nothing is written down; cancelled nothing happens', () => plugin(desk(), async t => {
  await open(t); const before = structuredClone(t.medeo.windows.map(w => w.frame)); t.fromSheet({ type: 'cancel' }); await until(() => !t.shows('sheet'), 'it to go'); await sleep(50); assert.deepEqual(t.medeo.windows.map(w => w.frame), before);
  await open(t); t.fromSheet({ type: 'layout', regions: t.sheet().suggested }); await until(() => frame(t, 'vs1').width === 1000, 'its windows'); assert.deepEqual(own(t), []);
}));
test('from where the windows are now: nothing moves then, and each keeps its own part of its group (add. 13.3)', () => plugin(desk(), async t => {
  await sleep(1300); await open(t); const gpt = frame(t, 'gpt'), cl = frame(t, 'cl'), { now } = t.sheet(); t.fromSheet({ type: 'layout', regions: now }); await until(() => own(t).length, 'it to be written'); await sleep(60); assert.equal(t.medeo.count('window_management.set_frames'), 0);
  t.medeo.edit('gpt', { frame: { x: 5, y: 60, width: 400, height: 300 } }); t.medeo.edit('cl', { frame: { x: 9, y: 60, width: 400, height: 300 } }); t.fromSide({ type: 'workspace', id: 'w1' }); const near = (a, b) => Object.keys(b).every(k => Math.abs(a[k] - b[k]) <= 2); await until(() => near(frame(t, 'gpt'), gpt) && near(frame(t, 'cl'), cl), 'each to go to its own part');
}));
test('another set of displays has a layout and a name of its own; the first one is as it was when it is back (R4)', () => plugin(desk(), async t => {
  await open(t); t.fromSheet({ type: 'layout', regions: HALVES }); await until(() => frame(t, 'vs1').width === 750, 'the first layout');
  t.medeo.screens = [LAPTOP, SCREEN('2', 1500, 2560, 1440)]; t.medeo.signal('displays'); await until(() => t.medeo.edges.line.length === 2, 'the other display'); await open(t); const v = t.sheet(); assert.deepEqual([v.set, v.shapes.length, v.suggested.write.display], ['两块屏', 2, 'u1'], 'what was arranged stays where it is');
  t.fromSheet({ type: 'set-name', name: ' 办公室 ' }); await until(() => t.sheet().set === '办公室', 'the new name'); t.fromSheet({ type: 'layout', regions: { ...v.suggested, write: at('u2', 0, 0, 1, 1) } }); await until(() => frame(t, 'vs1').x === 1500, 'the window on the large one');
  assert.deepEqual(own(t).map(([name]) => name).sort(), ['办公室', '只有笔记本'].sort()); t.medeo.screens = [LAPTOP]; t.medeo.signal('displays'); await until(() => t.medeo.edges.line.length === 1, 'it to be unplugged'); await open(t); assert.deepEqual(t.sheet().regions.write, at('u1', 0, 0, 0.5, 1));
}));
test('while it is open a display is plugged in: it is about those there are now; nonsense from the page is not written down', () => plugin(desk(), async t => {
  await open(t); t.medeo.screens = [LAPTOP, SCREEN('2', 1500)]; t.medeo.signal('displays'); await until(() => t.sheet().shapes.length === 2, 'both'); t.fromSheet({ type: 'layout', regions: { ...t.sheet().suggested, ai: at('gone', 0, 0, 1, 1), look: at('u2', 0, 0, 7, 1) } }); await until(() => !t.shows('sheet'), 'it to go'); await until(() => own(t).length, 'the rest'); assert.deepEqual(Object.keys(own(t)[0][1].w1), ['write']);
}));
