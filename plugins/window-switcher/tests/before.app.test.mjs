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

test('failed or waiting 0.3.0 account read shows visible retry in settings and backfills on restart or retry', async () => {
  const a = await old('device-a'), b = await old('device-b-later');
  const legacyMap = new Map(Object.entries(structuredClone(b.account)));
  // First start: reading legacy account fails -> local 写方案 imported, failure visible in settings & toast.
  const medeo = await plugin({
    storage: { ...a.storage, 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
    account: { records: legacyMap, state: { enabled: true, status: 'up_to_date', last_synced_at: 5 } },
    fail: { 'storage.sync_list:': 'storage_failed' },
  }, async t => {
    await until(() => t.toastText()?.includes('旧版本'), 'failure toast');
    assert.deepEqual(t.toast().buttons.map(b => b.id), ['migrate-retry']);
    void t.command('settings');
    await until(() => t.view()?.migration?.status === 'failed' && t.view()?.migration?.retry === true, 'migration failure in settings');
    assert.deepEqual(t.kept('wm.index').workspaces.length, 1);
  });
  // Second start: cloud read succeeds -> backfill automatically adds 回家 and 工作区 1, and clears the error notice.
  await plugin({
    storage: medeo.storage,
    account: { records: legacyMap, state: { enabled: true, status: 'up_to_date', last_synced_at: 5 } },
  }, async t => {
    await until(() => t.kept('wm.index').workspaces.length === 3, 'backfilled on restart');
    void t.command('settings');
    await until(() => t.view() && t.view().migration === undefined, 'migration notice cleared');
  });
});

test('waiting cache on first start and cloud-only 0.3.0 data are backfilled when sync becomes ready', async () => {
  const b = await old('device-b-later');
  const legacyMap = new Map(Object.entries(structuredClone(b.account)));
  await plugin({
    storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
    account: { records: new Map(), legacyState: { enabled: true, status: 'waiting', pending: false, last_synced_at: null }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 } },
  }, async t => {
    assert.equal(t.kept('wm.index').workspaces.length, 0);
    // Cloud finishes syncing 0.3.0 records and emits sync signal.
    for (const [k, v] of legacyMap) t.medeo.account.records.set(k, v);
    t.medeo.account.legacyState = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 };
    t.medeo.signal('sync');
    await until(() => t.kept('wm.index').workspaces.length === 3, 'cloud-only 0.3.0 records imported');
  });
});

test('skipped broken 0.3.0 entries surface a visible notice in settings', async () => {
  const stored = await old('workspaces');
  stored.containers.containers[1] = { id: 'broken' }; stored.layouts.version = 9;
  await plugin({ storage: { ...stored, 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } } }, async t => {
    await until(() => t.toastText()?.includes('没读出来'), 'skipped toast');
    void t.command('settings');
    await until(() => t.view()?.migration?.status === 'skipped' && t.view()?.migration?.skipped === 2, 'skipped notice in settings');
  });
});

test('late 0.3.0 cloud rename and deletion do not upload stale local names while waiting and reconcile cleanly on sync', async () => {
  const a = await old('device-a'), b = await old('device-b-later');
  const lookId = a.storage.containers.containers[0].id;
  for (const mode of ['rename', 'delete']) {
    const legacyRecords = structuredClone(b.account);
    if (mode === 'rename') legacyRecords[`c-${lookId}`].name = 'REMOTE_RENAME';
    else delete legacyRecords[`c-${lookId}`];
    await plugin({
      storage: { ...structuredClone(a.storage), 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
      account: { records: new Map(), legacyState: { enabled: true, status: 'waiting', pending: false, last_synced_at: null }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 } },
    }, async t => {
      await sleep(250);
      // While 0.3.0 legacy sync is waiting, stale local 「查」 must NOT be uploaded to the new `workspaces` collection.
      const col = () => t.medeo.account.collections?.workspaces ?? new Map();
      assert.equal(col().size, 0, `${mode}: stale local 0.3.0 records must not upload before backfill`);
      for (const [k, v] of Object.entries(legacyRecords)) t.medeo.account.records.set(k, v);
      t.medeo.account.legacyState = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 };
      t.medeo.signal('sync');
      await until(() => t.kept('wm.state')?.imported?.account?.status === 'done' && col().size > 0, `${mode}: backfilled and synced`);
      const uploadedBoxes = [...col().entries()].filter(([k]) => k.startsWith('c-')).map(([, v]) => v.name);
      if (mode === 'rename') {
        assert.ok(uploadedBoxes.includes('REMOTE_RENAME') && !uploadedBoxes.includes('查'), `rename synced: ${JSON.stringify(uploadedBoxes)}`);
      } else {
        assert.ok(!uploadedBoxes.includes('查'), `deletion synced without stale 查: ${JSON.stringify(uploadedBoxes)}`);
      }
    });
  }
});
