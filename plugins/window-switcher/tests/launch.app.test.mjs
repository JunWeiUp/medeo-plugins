// A workspace is launched in the whole plugin (feature 26, WF-4): nothing is open, one click, and everything goes to its place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { boot, ends, front, group, launch, of, shown } from './launching.mjs';

test('everything is opened behind what the user is doing, one app after the other; each window goes to its place, and one line says that all of them are (B22, SM16)', () => plugin(boot(), async t => {
  await shown(t); await launch(t); const w = t.medeo.opened.get('launch'); assert.deepEqual([w.panel, w.focusable, w.hide_on_blur, w.bounds.x + w.bounds.width, t.launch().name, t.launch().total], [true, false, false, 1500 - 14 + 24, '写方案', 5]); assert.equal(t.side().workspace, 'w1', 'its groups are in the sidebar at once');
  await until(() => t.medeo.started.length === 5, 'the apps'); assert.deepEqual(t.medeo.started.map(([app, , activate]) => [app, activate]), [['VS Code', false], ['Obsidian', false], ['ChatGPT', false], ['Claude', false], ['Google Chrome', false]], 'the main group first, and none takes the keyboard');
  await ends(t); assert.deepEqual([of(t, 'VS Code').frame, of(t, 'ChatGPT').frame.x, of(t, 'Google Chrome').frame.width], [{ x: 280, y: 40, width: 813, height: 940 }, 1093, 813]); assert.deepEqual([front(t), of(t, '访达').parked, t.side().missing_here], [of(t, 'VS Code').id, true, 0]);
  const stages = t.seen.filter(m => m.to === 'launch').map(m => m.view.rows.find(r => r.name === 'ChatGPT')?.stage).filter((s, i, all) => s && s !== all[i - 1]); assert.deepEqual(stages.filter(s => s !== 'opening'), ['waiting', 'expecting', 'done']);
  // Once more nothing is opened again; undone everything is where it was, the other windows too.
  t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.toastText() === '窗口已排好', 'the line'); await sleep(60); assert.equal(t.medeo.started.length, 5); assert.ok(!t.shows('launch'));
}));
test('all of it is taken back at once (R12)', () => plugin(boot(), async t => { await shown(t); await launch(t); await ends(t); t.press('undo'); await until(() => !of(t, '访达').parked && of(t, 'VS Code').frame.x === 100, 'it to be undone'); await until(() => t.side().launch, 'no workspace to be shown'); }));
