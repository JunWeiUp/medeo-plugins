// What a launch leaves to the user, in the whole plugin (feature 27, WF-4): an app that did not open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, until } from './host.mjs';
import { boot, group, launch, left, of, row, shown } from './launching.mjs';

test('one does not open: it was tried twice, the others are in place, and only that is listed; skipped, its row says that it did not open (WF-4, B23)', () => plugin(boot({ fail: { 'launch:Obsidian': 'application_launch_failed' } }), async t => {
  await shown(t); await launch(t); await left(t); assert.deepEqual([t.launch().name, t.launch().left, t.launch().rows.map(r => [r.name, r.stage, r.actions])], ['写方案', 1, [['Obsidian', 'failed', ['again', 'skip']]]]); assert.equal(t.medeo.started.filter(([a]) => a === 'Obsidian').length, 2); assert.equal(of(t, 'VS Code').frame.x, 280);
  t.fromLaunch({ type: 'press', id: t.launch().rows[0].id, what: 'skip' }); await until(() => !t.shows('launch') && t.toastText() === '窗口已排好', 'the end'); await until(() => group(t, '写').some(r => r.state === 'tried'), 'the grey row'); assert.deepEqual(group(t, '写').map(r => r.name), ['VS Code', 'Obsidian']);
  t.medeo.fail = {}; t.fromSide({ type: 'pick', id: group(t, '写')[1].id }); await until(() => of(t, 'Obsidian'), 'it to be opened'); await until(() => !group(t, '写').some(r => r.state), 'the grey row to go');
}));
test('once more, and it opens: the list goes by itself', () => plugin(boot({ fail: { 'launch:Obsidian': 'application_launch_failed' } }), async t => { await shown(t); await launch(t); await left(t); t.medeo.fail = {}; t.fromLaunch({ type: 'press', id: t.launch().rows[0].id, what: 'again' }); await until(() => !t.shows('launch') && t.toastText() === '窗口已排好', 'the end'); assert.equal(of(t, 'Obsidian').frame.x, 280); }));
