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

test('late 0.3.0 backfill rebinds default workspace hotkeys and container order on both mac and windows', async () => {
  const a = await old('device-a'), b = await old('device-b-later');
  const writeW = 'w-acbfd592-6cf6-49dc-ad8f-48e808216b15', homeW = 'w-88d4d62b-5432-471e-88e1-328c18c1e392';
  const lookId = '88a94db9-5f90-4172-a3d5-02343ba98899', claudeId = 'e028fd8d-be1f-483c-b044-647835b8f1fe';
  const legacyRecords = structuredClone(b.account);
  legacyRecords[homeW].order = 0;
  legacyRecords[writeW].order = 1;
  legacyRecords[writeW].containers = [claudeId, lookId, 'b74f18d4-05ef-41d8-b11a-e8ad2be4bbad'];
  legacyRecords[`c-${claudeId}`].slot = 1;
  legacyRecords[`c-${lookId}`].slot = 3;

  for (const [system, key1, key2] of [['mac', 'Control+Alt+1', 'Control+Alt+2'], ['windows', 'Command+Control+1', 'Command+Control+2']]) {
    await plugin({
      system,
      storage: { ...structuredClone(a.storage), 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
      account: { records: new Map(), legacyState: { enabled: true, status: 'waiting', pending: false, last_synced_at: null }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 } },
    }, async t => {
      for (const [k, v] of Object.entries(legacyRecords)) t.medeo.account.records.set(k, v);
      t.medeo.account.legacyState = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 };
      t.medeo.signal('sync');
      const col = () => t.medeo.account.collections?.workspaces ?? new Map();
      await until(() => t.kept('wm.state')?.imported?.account?.status === 'done' && col().size > 0, `${system}: backfilled and synced`);
      const index = t.kept('wm.index').workspaces;
      const spaces = index.map(id => t.kept(`wm.workspace.${id}`));
      assert.deepEqual(spaces.map(w => w.name), ['回家', '写方案']);
      assert.deepEqual(spaces[1].containers.map(c => c.name), ['Claude', '写', '查']);
      await until(() => {
        const c1 = t.medeo.watch?.chords.find(c => c.keys === key1);
        const c2 = t.medeo.watch?.chords.find(c => c.keys === key2);
        return c1?.id === `space-${spaces[0].id}` && c2?.id === `space-${spaces[1].id}`;
      }, `${system}: default hotkeys target 回家 (#1) and 写方案 (#2)`);
      // Uploaded `w-*` records must match the exact target order.
      assert.equal(col().get(`w-${spaces[0].id}`)?.order, 1);
      assert.equal(col().get(`w-${spaces[1].id}`)?.order, 2);
    });
  }
});

test('forgetting a migrated learned abbreviation while 0.3.0 account is waiting does not resurrect or upload it on mac and windows', async () => {
  for (const system of ['mac', 'windows']) {
    const stored = await old('workspaces');
    const medeo = await plugin({
      system,
      storage: { ...stored, 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
      account: { records: new Map(), legacyState: { enabled: true, status: 'waiting', pending: false, last_synced_at: null }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 } },
    }, async t => {
      void t.command('settings');
      await until(() => t.view()?.learned?.some(l => l.text === 'me'), `${system}: settings loaded with me`);
      t.fromHome({ type: 'forget', text: 'me' });
      await until(() => !t.view().learned.some(l => l.text === 'me') && t.kept('wm.learned').length === 1, `${system}: me forgotten`);
      // Old account finishes with empty records and signals sync.
      t.medeo.account.legacyState = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 };
      t.medeo.signal('sync');
      const col = () => t.medeo.account.collections?.workspaces ?? new Map();
      await until(() => t.kept('wm.state')?.imported?.account?.status === 'done' && col().size > 0, `${system}: synced after empty backfill`);
      assert.deepEqual(t.kept('wm.learned').map(l => l.text), ['cl'], `${system}: me must not be resurrected on disk`);
      assert.deepEqual(t.view().learned.map(l => l.text), ['cl'], `${system}: me must not be resurrected in settings`);
      const uploadedFields = [...col().entries()].filter(([k]) => k.startsWith('k-')).flatMap(([, f]) => Object.keys(f));
      assert.ok(!uploadedFields.includes('t_6d65'), `${system}: forgotten me (t_6d65) must not upload to new account`);
    });
    // Restarting with the persisted storage must still keep `me` forgotten.
    await plugin({
      system,
      storage: medeo.storage,
      account: { records: new Map(), legacyState: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 } },
    }, async t => {
      await sleep(100);
      assert.deepEqual(t.kept('wm.learned').map(l => l.text), ['cl'], `${system}: me stays forgotten after restart`);
    });
  }
});

test('attaching a file or saving a layout on a container while 0.3.0 account is waiting protects it from remote deletion on mac and windows', async () => {
  const a = await old('device-a'), b = await old('device-b-later');
  const lookId = '88a94db9-5f90-4172-a3d5-02343ba98899';
  const deletedLook = structuredClone(b.account);
  delete deletedLook[`c-${lookId}`];

  for (const system of ['mac', 'windows']) {
    // 1. Attachment-only edit via editor `attach` action.
    await plugin({
      system,
      storage: { ...structuredClone(a.storage), 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
      account: { records: new Map(), legacyState: { enabled: true, status: 'waiting', pending: false, last_synced_at: null }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 } },
    }, async t => {
      void t.command('settings');
      await until(() => t.view()?.spaces?.at?.boxes?.some(box => box.name === '查'), `${system}: editor loaded`);
      const spaceId = t.view().spaces.at.id, boxId = t.view().spaces.at.boxes.find(box => box.name === '查').id;
      t.fromHome({ type: 'edit', id: spaceId, box: boxId, change: { what: 'attach', target: { id: 'f-review', kind: 'folder', name: 'review-test' } } });
      await until(() => t.kept('wm.files')?.[boxId]?.some(f => f.name === 'review-test'), `${system}: attachment saved`);
      for (const [k, v] of Object.entries(deletedLook)) t.medeo.account.records.set(k, v);
      t.medeo.account.legacyState = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 };
      t.medeo.signal('sync');
      await until(() => t.kept('wm.state')?.imported?.account?.status === 'done', `${system}: backfilled`);
      const savedSpace = t.kept(`wm.workspace.${spaceId}`);
      assert.ok(savedSpace.containers.some(c => c.id === boxId && c.name === '查'), `${system}: attachment-edited 查 stays`);
      assert.equal(t.kept('wm.files')[boxId]?.[0]?.name, 'review-test', `${system}: attachment stays linked`);
    });

    // 2. Layout-only edit via layout sheet `layout` confirmation.
    await plugin({
      system,
      storage: { ...structuredClone(a.storage), 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
      account: { records: new Map(), legacyState: { enabled: true, status: 'waiting', pending: false, last_synced_at: null }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 } },
    }, async t => {
      const spaceId = t.kept('wm.index').workspaces[0], boxId = t.kept(`wm.workspace.${spaceId}`).containers.find(c => c.name === '查').id;
      await t.slide();
      t.fromSide({ type: 'workspace', id: spaceId });
      await until(() => t.sheet()?.kind === 'layout' || t.kept('wm.now')?.workspace === spaceId, `${system}: workspace activated or layout sheet open`);
      if (t.sheet()?.kind !== 'layout') {
        t.fromSide({ type: 'layout' });
        await until(() => t.sheet()?.kind === 'layout', `${system}: layout sheet open`);
      }
      const displayKey = t.sheet().shapes[0].key;
      t.fromSheet({ type: 'layout', regions: { ...t.sheet().suggested, [boxId]: { display: displayKey, area: [0, 0, 0.25, 1] } } });
      await until(() => t.kept('wm.device')?.configurations?.some(c => c.layouts?.[spaceId]?.[boxId]?.[3] === 25), `${system}: left-25% layout saved`);
      for (const [k, v] of Object.entries(deletedLook)) t.medeo.account.records.set(k, v);
      t.medeo.account.legacyState = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 };
      t.medeo.signal('sync');
      await until(() => t.kept('wm.state')?.imported?.account?.status === 'done', `${system}: backfilled after layout edit`);
      const savedSpace = t.kept(`wm.workspace.${spaceId}`);
      assert.ok(savedSpace.containers.some(c => c.id === boxId && c.name === '查'), `${system}: layout-edited 查 stays`);
      assert.ok(t.kept('wm.device').configurations.some(c => c.layouts?.[spaceId]?.[boxId]?.[3] === 25), `${system}: layout stays saved`);
    });
  }
});

test('mid-backfill storage.set:wm.index failure blocks partial sync upload and recovers exact order & hotkeys on retry and restart (mac & windows)', async () => {
  const a = await old('device-a'), b = await old('device-b-later');
  const writeW = 'w-acbfd592-6cf6-49dc-ad8f-48e808216b15', homeW = 'w-88d4d62b-5432-471e-88e1-328c18c1e392';
  const legacyRecords = structuredClone(b.account);
  legacyRecords[homeW].order = 0;
  legacyRecords[writeW].order = 1;

  for (const [system, key1, key2] of [['mac', 'Control+Alt+1', 'Control+Alt+2'], ['windows', 'Command+Control+1', 'Command+Control+2']]) {
    for (const recovery of ['retry', 'restart']) {
      let persisted;
      const medeo = await plugin({
        system,
        storage: { ...structuredClone(a.storage), 'wm.here': { on: true, takeover: true, told: ['intro', 'first', 'letters'] } },
        account: { records: new Map(), legacyState: { enabled: true, status: 'waiting', pending: false, last_synced_at: null }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 } },
      }, async t => {
        const col = () => t.medeo.account.collections?.workspaces ?? new Map();
        // Inject failure on wm.index right before 0.3.0 account finishes syncing.
        t.medeo.fail['storage.set:wm.index'] = 'storage_failed';
        for (const [k, v] of Object.entries(legacyRecords)) t.medeo.account.records.set(k, v);
        t.medeo.account.legacyState = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 };
        t.medeo.signal('sync');
        await sleep(300);
        // Must NOT upload half-written records to new account while backfill failed.
        assert.equal(col().size, 0, `${system}/${recovery}: must not upload partial records after wm.index failure`);
        assert.equal(t.kept('wm.state')?.imported?.account?.status, 'waiting', `${system}/${recovery}: state remains pending`);

        if (recovery === 'retry') {
          delete t.medeo.fail['storage.set:wm.index'];
          t.medeo.signal('sync');
          await until(() => t.kept('wm.state')?.imported?.account?.status === 'done' && col().size > 0, `${system}/retry: recovered and synced`);
          const index = t.kept('wm.index').workspaces;
          const spaces = index.map(id => t.kept(`wm.workspace.${id}`));
          assert.deepEqual(spaces.map(w => [w.name, w.order]), [['回家', 1], ['写方案', 2], ['工作区 1', 3]], `${system}/retry: exact order`);
          await until(() => {
            const c1 = t.medeo.watch?.chords.find(c => c.keys === key1);
            const c2 = t.medeo.watch?.chords.find(c => c.keys === key2);
            return c1?.id === `space-${spaces[0].id}` && c2?.id === `space-${spaces[1].id}`;
          }, `${system}/retry: default hotkeys target 回家 (#1) and 写方案 (#2)`);
          assert.deepEqual(
            [col().get(`w-${spaces[0].id}`)?.order, col().get(`w-${spaces[1].id}`)?.order, col().get(`w-${spaces[2].id}`)?.order],
            [1, 2, 3],
            `${system}/retry: uploaded w-* orders match`,
          );
          assert.deepEqual([...t.medeo.storage.keys()].filter(k => k === 'wm.bf' || k.startsWith('wm.bf.')), [], `${system}/retry: no leftover journal keys`);
        }
      });
      persisted = medeo.storage;

      if (recovery === 'restart') {
        const legacyMap = new Map(Object.entries(structuredClone(legacyRecords)));
        await plugin({
          system,
          storage: persisted,
          account: { records: legacyMap, legacyState: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 }, state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 10 } },
        }, async t => {
          const col = () => t.medeo.account.collections?.workspaces ?? new Map();
          await until(() => t.kept('wm.state')?.imported?.account?.status === 'done' && col().size > 0, `${system}/restart: recovered and synced`);
          const index = t.kept('wm.index').workspaces;
          const spaces = index.map(id => t.kept(`wm.workspace.${id}`));
          assert.deepEqual(spaces.map(w => [w.name, w.order]), [['回家', 1], ['写方案', 2], ['工作区 1', 3]], `${system}/restart: exact order`);
          await until(() => {
            const c1 = t.medeo.watch?.chords.find(c => c.keys === key1);
            const c2 = t.medeo.watch?.chords.find(c => c.keys === key2);
            return c1?.id === `space-${spaces[0].id}` && c2?.id === `space-${spaces[1].id}`;
          }, `${system}/restart: default hotkeys target 回家 (#1) and 写方案 (#2)`);
          assert.deepEqual(
            [col().get(`w-${spaces[0].id}`)?.order, col().get(`w-${spaces[1].id}`)?.order, col().get(`w-${spaces[2].id}`)?.order],
            [1, 2, 3],
            `${system}/restart: uploaded w-* orders match`,
          );
          assert.deepEqual([...t.medeo.storage.keys()].filter(k => k === 'wm.bf' || k.startsWith('wm.bf.')), [], `${system}/restart: no leftover journal keys`);
        });
      }
    }
  }
});
