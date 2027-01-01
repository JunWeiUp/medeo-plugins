// An app whose windows Medeo is not to move (B25, SM20): the computer is started again, and a display is unplugged. Launching is in
// tests/still-launch.app.test.mjs, so that both can run at the same time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN, plugin, until, win } from './host.mjs';
import { STAYS, TALK, USE, touched } from './launching.mjs';
import { VIDEO, saved } from './preview-scenes.mjs';

test('after the computer was started and with a display less its window is not moved, and it is in the sidebar all the time (SM20)', () => plugin({ storage: { ...saved(USE, [VIDEO], 'w2'), 'wm.apps': STAYS }, screens: [SCREEN('1'), SCREEN('2', 1500)], windows: [win('fd', '访达', '下载', { focused: true })], bare: [], opens: TALK }, async t => {
  const there = () => t.rows().some(r => r.name === '微信'), moves = () => t.medeo.count('window_management.set_frames');
  t.medeo.born('Medeo', TALK.Medeo[0]); t.medeo.born('微信', TALK.微信[0]); await until(() => moves() && there(), 'the other one to go back');
  const before = moves(); t.medeo.edit(t.medeo.windows.find(w => w.application === 'Medeo').id, { frame: { x: 30, y: 60, width: 700, height: 500 } }); t.medeo.screens = [SCREEN('1')]; t.medeo.signal('displays');
  await until(() => moves() > before, 'the other one to be moved'); assert.deepEqual([touched(t.medeo, '微信'), there()], [[], true]);
}));
