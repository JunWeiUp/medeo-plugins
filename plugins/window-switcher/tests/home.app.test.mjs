// From the introduction to the sidebar in the whole plugin (features 8, 9 and 11): what is said first, the permission, and how it is
// for whoever had 0.3.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { old } from './data.mjs';
import { plugin, sleep, until } from './host.mjs';

const step = t => t.home()?.step, closed = t => !t.medeo.opened.has('home'), chords = t => t.medeo.watch?.chords.map(c => c.keys) ?? [];
/** Nothing of the user's windows was read, and nothing is watched. */
const quiet = t => ['window_management.list', 'window_management.apps', 'window_management.keys'].every(m => !t.medeo.count(m)) && !(t.medeo.edges?.edges ?? []).length;
const fresh = (more = {}) => ({ storage: {}, ...more });
const intro = async t => { void t.command('settings'); await until(() => t.shows('home') && step(t) === 'intro', 'the introduction'); };

test('it says what it does before anything is read; one click and one permission later the sidebar comes by itself (SM1, WF-1, R1, R15)', () => plugin(fresh({ trusted: false }), async t => {
  await intro(t); assert.ok(quiet(t)); assert.deepEqual([t.home().quiet, t.home().keeps], [undefined, true]);
  t.fromHome({ type: 'on' }); await until(() => step(t) === 'grant', 'the next step'); assert.ok(quiet(t)); assert.equal(t.medeo.opened.get('side-1'), undefined);
  t.medeo.trusted = true; t.medeo.signal('permissions'); await until(() => closed(t) && t.shows('side-1') && t.side()?.groups.length, 'the sidebar');
  assert.deepEqual([t.side().first, t.side().group, t.rows().length, chords(t)], [true, 'app', 12, ['Command+Tab', 'Command+`', 'Control+Space']]); assert.equal(t.medeo.windows[0].id, 'vs1', 'nobody lost the keyboard');
  assert.deepEqual([t.kept('wm.here').on, t.kept('wm.here').takeover, t.kept('wm.here').told], [true, true, ['intro', 'first']]);
}));
test('not now: the window goes, and nothing has happened', () => plugin(fresh(), async t => {
  await intro(t); t.fromHome({ type: 'later' }); await until(() => closed(t), 'the window to go'); await sleep(2200); assert.ok(quiet(t)); assert.equal(t.kept('wm.here'), undefined);
  void t.command('open'); await until(() => t.shows('home') && step(t) === 'intro', 'the introduction, for whoever wants to see the windows');
}));
test('without the permission it stays at that step, also after a restart, and goes on when it is given with no window of ours open (table 7-4)', async () => {
  const medeo = await plugin(fresh({ trusted: false }), async t => { await intro(t); t.fromHome({ type: 'on' }); await until(() => step(t) === 'grant', 'the next step'); t.fromHome({ type: 'later' }); await until(() => closed(t), 'the window to go'); });
  await plugin({ storage: medeo.storage, trusted: false }, async t => {
    assert.ok(quiet(t)); void t.command('settings'); await until(() => step(t) === 'grant', 'the step it is at'); t.fromHome({ type: 'later' }); await until(() => closed(t), 'the window to go');
    t.medeo.trusted = true; t.medeo.signal('permissions'); await until(() => t.shows('side-1') && t.side().first, 'the sidebar');
  });
});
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
test('installed by hand and started by itself it asks first', () => plugin(fresh({ able: { arrange: true, apps: true, keys: true } }), async t => { await until(() => t.shows('home') && step(t) === 'intro', 'the introduction'); assert.ok(quiet(t)); assert.equal(t.home().keeps, false); }));
