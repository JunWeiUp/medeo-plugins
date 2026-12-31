// Whoever had 0.3.0, in the whole plugin (features 4 and 8): it is on, the workspaces are there, and the keys change only when they say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { old } from './data.mjs';
import { plugin, sleep, until } from './host.mjs';

const step = t => t.home()?.step, closed = t => !t.medeo.opened.has('home'), chords = t => t.medeo.watch?.chords.map(c => c.keys) ?? [];
test('whoever had 0.3.0 finds it on: the new sidebar at once, but ⌘Tab only once they say so; it is said once, over the windows and without the keyboard (R8, R11)', async () => {
  const medeo = await plugin({ storage: await old('workspaces') }, async t => {
    await until(() => t.shows('home') && step(t) === 'intro', 'the introduction'); const w = t.medeo.opened.get('home'); assert.deepEqual([w.panel, w.focusable, t.home().quiet], [true, false, true]);
    assert.deepEqual([chords(t).slice(0, 2), t.kept('wm.here').takeover], [['Alt+Tab', 'Alt+`'], undefined]); await t.slide(); assert.equal(t.rows().length, 12);
    t.fromHome({ type: 'later' }); await until(() => closed(t), 'it to go');
  });
  await plugin({ storage: medeo.storage }, async t => {
    await sleep(2200); assert.ok(closed(t), 'not a second time'); assert.equal(chords(t)[0], 'Alt+Tab');
    void t.command('settings'); await until(() => t.view()?.keys, 'the settings'); assert.equal(t.view().keys.takeover, false); t.fromHome({ type: 'set', what: 'takeover', on: true }); await until(() => chords(t)[0] === 'Command+Tab', 'it to be ours');
  });
});
test('and says yes there: ⌘Tab is ours', async () => plugin({ storage: await old('workspaces') }, async t => {
  await until(() => step(t) === 'intro', 'the introduction'); t.fromHome({ type: 'on' }); await until(() => closed(t) && chords(t)[0] === 'Command+Tab' && t.side()?.first, 'it to be ours'); assert.ok(t.kept('wm.index').workspaces.length, 'the workspaces are there');
}));
