// Coming from Contexts, in the whole plugin (feature 22): both take the same keys, and only one of them can have them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';

const step = t => t.home()?.step, closed = t => !t.medeo.opened.has('home'), chords = t => t.medeo.watch?.chords.map(c => c.keys) ?? [];
/** Nothing of the user's windows was read, and nothing is watched. */
const quiet = t => ['window_management.list', 'window_management.apps', 'window_management.keys'].every(m => !t.medeo.count(m)) && !(t.medeo.edges?.edges ?? []).length;
const fresh = (more = {}) => ({ storage: {}, keepsRunning: false, startReason: 'command', ...more });
const intro = async t => { void t.command('settings'); await until(() => t.shows('home') && step(t) === 'intro', 'the introduction'); };

test('Contexts runs: whose shortcuts? With ours it is asked to quit first (SM3, J2, figure 7)', () => plugin(fresh({ running: ['Contexts'] }), async t => {
  await intro(t); t.fromHome({ type: 'on' }); await until(() => step(t) === 'contexts', 'the question'); assert.ok(quiet(t));
  t.fromHome({ type: 'contexts', ours: true }); await until(() => closed(t) && t.side()?.first, 'it to go on'); assert.deepEqual([t.medeo.running, t.medeo.args('window_management.act')], [[], [{ action: 'quit_application', application_ids: ['com.contextsformac.Contexts'] }]]);
  assert.equal(chords(t)[0], 'Command+Tab'); await until(() => t.toastText() === '快捷键已启用，用法和 Contexts 一样', 'the line');
}));
test('or leave them to Contexts: the sidebar works, says so, and once Contexts has quit it is asked again, once (add. 7.2)', async () => {
  const medeo = await plugin(fresh({ running: ['Contexts'] }), async t => {
    await intro(t); t.fromHome({ type: 'on' }); await until(() => step(t) === 'contexts', 'the question'); t.fromHome({ type: 'contexts', ours: false }); await until(() => closed(t) && t.side()?.groups.length, 'the sidebar');
    assert.deepEqual([chords(t), t.side().chip], [[], { kind: 'off', contexts: true }]); await until(() => t.kept('wm.here').told.includes('first'), 'it to be written');
    // From the sidebar: Contexts still runs, so it is the same question.
    t.fromSide({ type: 'chip', what: 'use' }); await until(() => step(t) === 'contexts' && t.shows('home'), 'the question again'); t.fromHome({ type: 'later' }); await until(() => closed(t), 'it to go');
  });
  const later = await plugin({ storage: medeo.storage, running: [] }, async t => { await until(() => t.toastText() === 'Contexts 已退出，现在启用快捷键？', 'the question'); assert.deepEqual(t.toast().buttons.map(b => b.label), ['启用', '先不用']); t.press('not-yet'); await sleep(50); assert.deepEqual(chords(t), []); await t.slide(); assert.deepEqual(t.side().chip, { kind: 'off', contexts: false }); });
  await plugin({ storage: later.storage, running: [] }, async t => { await sleep(150); assert.equal(t.toast(), undefined, 'only once'); await t.slide(); t.fromSide({ type: 'chip', what: 'use' }); await until(() => chords(t)[0] === 'Command+Tab' && !t.side().chip, 'them to be ours'); assert.equal(t.kept('wm.here').keysOff, undefined); });
});
test('Contexts does not quit: how to do it by hand, and both ways are still open', () => plugin(fresh({ running: ['Contexts'], fail: { 'act:com.contextsformac.Contexts': 'application_busy' } }), async t => {
  await intro(t); t.fromHome({ type: 'on' }); await until(() => step(t) === 'contexts', 'the question'); t.fromHome({ type: 'contexts', ours: true }); await until(() => t.home().contexts === 'quitting', 'it to wait'); await until(() => t.home().contexts === 'stuck', 'it to say so'); assert.ok(quiet(t));
  t.medeo.running = []; t.fromHome({ type: 'contexts', ours: true }); await until(() => closed(t) && chords(t).length, 'it to go on');
}));
