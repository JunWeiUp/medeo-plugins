// From the introduction to the sidebar in the whole plugin (features 8, 9 and 11): what is said first, and the permission.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';

const step = t => t.home()?.step, closed = t => !t.medeo.opened.has('home'), chords = t => t.medeo.watch?.chords.map(c => c.keys) ?? [];
/** Nothing of the user's windows was read, and nothing is watched. */
const quiet = t => ['window_management.list', 'window_management.apps', 'window_management.keys'].every(m => !t.medeo.count(m)) && !(t.medeo.edges?.edges ?? []).length;
const fresh = (more = {}) => ({ storage: {}, keepsRunning: false, startReason: 'command', ...more });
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
test('installed by hand and started by itself it asks first', () => plugin(fresh({ keepsRunning: true, startReason: 'startup', able: { arrange: true, apps: true, keys: true } }), async t => { await until(() => t.shows('home') && step(t) === 'intro', 'the introduction'); assert.ok(quiet(t)); assert.equal(t.home().keeps, false); }));

test('explicitly turned off never wakes or takes over keys on background start, launcher search, slow start, or recover (mac & windows)', async () => {
  for (const system of ['mac', 'windows']) {
    for (const extra of [
      { keepsRunning: false, startReason: 'launcher' },
      { keepsRunning: false, startReason: 'command' },
      { keepsRunning: true, startReason: 'recover' },
      { keepsRunning: false, able: { arrange: true, apps: true, keys: true, act: true, input: true, launch: true, catalog: true, keepRunning: true, platformState: false } },
    ]) {
      await plugin({ system, storage: { 'wm.here': { on: false, takeover: true, told: ['intro'] } }, ...extra }, async t => {
        await sleep(2300);
        assert.equal(t.kept('wm.here').on, false, `${system} ${JSON.stringify(extra)}: on stayed false`);
        assert.ok(quiet(t), `${system} ${JSON.stringify(extra)}: nothing read or watched`);
      });
    }
  }
  // Slow start on fresh builtin install never auto-opens or reads windows while waiting for a command.
  await plugin(fresh(), async t => {
    await sleep(2300);
    assert.ok(quiet(t));
    assert.ok(closed(t));
    await intro(t);
    assert.equal(step(t), 'intro');
  });
  // Disabled in Host while wm.here.on was true: stays off and opening settings offers turning it back on.
  await plugin({ keepsRunning: false, startReason: 'command', storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first'] } } }, async t => {
    await sleep(120);
    assert.ok(quiet(t));
    await intro(t);
    assert.equal(step(t), 'intro');
  });
  // Explicit re-enable from Host (`start_reason: 'enable'`) turns it back on cleanly.
  await plugin({ keepsRunning: true, startReason: 'enable', storage: { 'wm.here': { on: false, takeover: true, told: ['intro', 'first'] } } }, async t => {
    await until(() => t.kept('wm.here').on === true && chords(t)[0] === 'Command+Tab', 're-enabled by Host');
  });
});

test('permissions notification or platform.state stale_instance never wakes or takes over keys when Host is off (mac & windows)', async () => {
  for (const system of ['mac', 'windows']) {
    // Path A: Host off (`keep_running=false`, `turned_on=false`), stale local `wm.here.on=true`, intro opened via command, then `permissions` signal fires.
    await plugin({ system, keepsRunning: false, turnedOn: false, startReason: 'command', storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first'] } } }, async t => {
      await intro(t);
      assert.equal(step(t), 'intro');
      t.medeo.signal('permissions');
      await sleep(300);
      assert.ok(quiet(t), `${system} permissions signal while Host off must not read windows or register keys`);
    });
    // Path B: Host declares `platform.state` but it fails with `stale_instance` -> must stay off and retry rather than falling back to local `wm.here.on=true`.
    await plugin({ system, keepsRunning: false, turnedOn: false, startReason: 'command', fail: { 'platform.state': 'stale_instance' }, storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first'] } } }, async t => {
      await sleep(600);
      assert.ok(quiet(t), `${system} failing platform.state must not read windows or register keys`);
      t.medeo.signal('permissions');
      await sleep(250);
      assert.ok(quiet(t), `${system} permissions signal while platform.state failing stays quiet`);
      // Once Host recovers with `keep_running=false`, still quiet.
      delete t.medeo.fail['platform.state'];
      await sleep(200);
      assert.ok(quiet(t), `${system} stays quiet after platform.state recovers off`);
    });
  }
  // When `platform.state` recovers with `keep_running=true`, scheduled retry wakes normally.
  await plugin({ keepsRunning: true, turnedOn: true, startReason: 'startup', fail: { 'platform.state': 'stale_instance' }, storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first'] } } }, async t => {
    await sleep(500);
    assert.ok(quiet(t), 'quiet while platform.state is failing');
    delete t.medeo.fail['platform.state'];
    await until(() => chords(t)[0] === 'Command+Tab', 'wakes once platform.state recovers with keep_running=true', 5000);
  });
});
