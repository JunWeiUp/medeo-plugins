// From what 0.3.0 really stored to workspaces that have containers of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAP, WIDE, context, entries, memory, old } from './data.mjs';
import * as displays from '../src/data/displays.ts';
import * as legacy from '../src/data/legacy.ts';
import { toRecords } from '../src/data/records.ts';
import * as ws from '../src/data/workspaces.ts';
import { spaceKeys } from '../src/keyboard.ts';
import { here as freshHere } from '../src/defaults.ts';

const names = kept => Object.fromEntries(kept.shared.workspaces.map(w => [w.name, w.containers.map(c => c.name)]));
const boxOf = (kept, workspace, name) => kept.shared.workspaces.find(w => w.name === workspace).containers.find(c => c.name === name);

test('only containers: they become one workspace, in the order of their numbers, each with its rule', async () => {
  const kept = await memory(await old('containers')).migrate();
  assert.deepEqual(names(kept), { '工作区 1': ['查', 'medeo', '微信', 'Acme Notes'] });
  const [first, second, , acme] = kept.shared.workspaces[0].containers;
  assert.deepEqual([first.rules, second.rules], [[{ app: 'chrome' }], [{ app: 'vscode', title: 'medeo' }]]);
  assert.deepEqual([first.priority, second.priority, first.capacity, first.overflow], ['main', 'side', null, 'stack']);
  // An app the catalog does not have is one of the user's own, with the id it has here.
  assert.deepEqual(kept.shared.apps.map(a => [a.id, a.names, a.mac]), [[acme.rules[0].app, ['Acme Notes'], ['com.acme.notes']]]);
  assert.equal(kept.now.workspace, null);
});

test('letters are taken over up to three; what was typed beyond that is nobody\'s business', async () => {
  const m = memory(await old('containers')), kept = await m.migrate();
  assert.deepEqual(kept.shared.learned.map(l => [l.text, l.app]), [['me', 'vscode']]);
  assert.ok(![...m.map].filter(([key]) => key.startsWith('wm.')).some(([, v]) => /secret|工资/i.test(JSON.stringify(v))));
});

test('a container that several workspaces share: each gets one of its own, with everything it had', async () => {
  const kept = await memory(await old('workspaces')).migrate();
  assert.deepEqual(names(kept), { 写方案: ['查', '写', '问 AI'], 剪视频: ['写', '微信'], '工作区 1': ['Notion'] });
  const [one, other] = [boxOf(kept, '写方案', '写'), boxOf(kept, '剪视频', '写')];
  assert.notEqual(one.id, other.id);
  for (const c of [one, other]) assert.deepEqual([c.priority, c.rules, c.urls, kept.files[c.id].map(f => f.name)], ['main', [{ app: 'vscode' }], ['https://example.com/spec'], ['medeo']]);
  const look = boxOf(kept, '写方案', '查'), chat = boxOf(kept, '剪视频', '微信');
  assert.deepEqual([[look.capacity, look.overflow, look.priority], [chat.capacity, chat.overflow]], [[1, 'stack', 'side'], [2, 'stash']]);
  assert.deepEqual(kept.shared.workspaces.map(w => w.hotkey.mac), ['Control+Alt+1', 'Control+Alt+2', null]);
  // The rule with a title went along, and so did the switch for an app that is not to be moved.
  assert.deepEqual(boxOf(kept, '工作区 1', 'Notion').rules, [{ app: 'notion' }, { app: 'vscode', title: 'README.md — medeo-docs' }]);
  assert.deepEqual(kept.shared.apps.map(a => [a.names?.join('/') ?? a.id, a.move]), [['Acme Notes/Acme 笔记', true], ['wechat', false]]);
  assert.deepEqual([kept.here.reposition, kept.now.workspace], [false, kept.shared.workspaces[0].id], 'paused, and the workspace that was shown');
});

test('places on the displays: every workspace has its own; the same windows end up where they were', async () => {
  const kept = await memory(await old('workspaces')).migrate(), [write, cut] = kept.shared.workspaces, at = (w, screens) => Object.fromEntries(Object.entries(displays.regionsFor(kept.displays, screens, w).regions).map(([id, r]) => [w.containers.find(c => c.id === id).name, displays.frameOf(r, screens)]));
  assert.deepEqual(at(write, [LAP]), { '问 AI': { x: 0, y: 40, width: 750, height: 470 }, 查: { x: 0, y: 510, width: 750, height: 470 }, 写: { x: 750, y: 40, width: 750, height: 940 } });
  assert.deepEqual(at(cut, [LAP]), { 写: { x: 750, y: 40, width: 750, height: 940 } });
  assert.deepEqual(at(write, [WIDE, LAP]), { '问 AI': { x: 0, y: 40, width: 1500, height: 940 }, 写: { x: 1500, y: 40, width: 2560, height: 1400 } }, 'the place that was taken away stays away');
  // The set that is not there now learns where its displays are once it is, and nothing changes by that.
  const later = displays.ensure(kept.displays, [WIDE, LAP], 5, () => 'x').all;
  assert.ok(later.configurations.every(c => c.displays.length));
  assert.deepEqual(displays.regionsFor(later, [WIDE, LAP], write), displays.regionsFor(kept.displays, [WIDE, LAP], write));
});

test('windows put somewhere by hand: in every workspace that has the container, set aside and left out in all of them', async () => {
  const kept = await memory(await old('workspaces')).migrate(), [write, cut, rest] = kept.shared.workspaces, of = app => kept.bindings.filter(b => b.print.app === app).map(b => b.places);
  assert.equal(kept.bindings.length, 8);
  assert.deepEqual(of('com.anthropic.claudefordesktop').map(p => Object.keys(p)), [[write.id]]);
  assert.deepEqual([of('com.acme.notes'), kept.bindings.filter(b => b.stash !== undefined).map(b => b.print.app)], [[{}], ['com.acme.notes']], 'there is one stash, whatever is shown');
  assert.ok(of('com.google.chrome').some(p => [write, cut, rest].every(w => p[w.id]?.container === null)), 'the one that was taken out');
  assert.ok(of('com.microsoft.vscode').some(p => p[write.id]?.container === boxOf(kept, '写方案', '写').id && p[cut.id]?.container === boxOf(kept, '剪视频', '写').id));
  assert.ok(kept.bindings.every(b => b.title === ''), '0.3.0 had no titles');
});

test('all nine numbers: those of a workspace stay in it, the others get the next name that is free', async () => {
  const kept = await memory(await old('nine')).migrate();
  assert.deepEqual(names(kept), { '工作区 1': ['Code', 'Chrome', 'Claude', '微信'], '工作区 2': ['Notion', 'Obsidian', 'Slack', 'Figma', 'Zed'] });
});

test('broken off at whichever write, the next start does it again and gets the same; 0.3.0 keeps everything', async () => {
  for (const name of ['containers', 'workspaces', 'nine']) {
    const before = await old(name), whole = memory(before), want = await whole.migrate();
    assert.deepEqual(whole.keys.slice(-2), ['wm.index', 'wm.state'], 'the index is last but one, and the note that all is there last');
    for (let at = 1; at <= whole.writes; at++) {
      const m = memory(before);
      m.failAt = at;
      await assert.rejects(m.migrate(), /storage_failed/);
      const between = await m.store().load();
      assert.deepEqual([between.state, between.shared.workspaces], [undefined, []], 'half of it does not count');
      m.failAt = Infinity;
      assert.deepEqual(await m.migrate(), want, `${name}, broken off at ${at}`);
      for (const [key, value] of Object.entries(before)) assert.deepEqual(m.map.get(key), value, key);
    }
  }
});

test('once is enough: a second start changes nothing, and nothing of 0.3.0 at all is no error', async () => {
  const m = memory(await old('workspaces')), first = await m.migrate(), writes = m.writes;
  assert.deepEqual(await m.migrate({ now: 9e12 }), first);
  assert.equal(m.writes, writes);
  const none = await memory({ welcomed: true }).migrate();
  assert.deepEqual([none.shared.workspaces, none.state.imported.containers, none.state.format], [[], 0, 1]);
});

test('what cannot be read is left out and counted; the rest comes along', async () => {
  const stored = await old('workspaces');
  stored.containers.containers[1] = { id: 'broken' }; stored.layouts.version = 9;
  const kept = await memory(stored).migrate();
  assert.deepEqual(kept.state.imported.skipped, { containers: 1, parts: ['layouts'] });
  assert.deepEqual(names(kept), { 写方案: ['查', '问 AI'], 剪视频: ['微信'], '工作区 1': ['Notion'] });
  assert.equal(kept.here.reposition, true);
});

test('a later version wrote here: nothing is shown and nothing written over', async () => {
  const m = memory({ 'wm.state': { format: 2, x: 1 }, 'wm.index': { format: 2, workspaces: ['a'] }, 'wm.workspace.a': { id: 'a', name: 'A' } }), s = m.store();
  assert.deepEqual((await s.load()).shared.workspaces, []);
  assert.ok(s.locked());
  await assert.rejects(s.saveShared({ workspaces: [], apps: [{ id: 'x', show: false, move: true, pauseKeys: false }], ignore: [], learned: [] }), /storage_failed/);
  await assert.rejects(m.migrate(), /storage_failed/);
  assert.equal(m.writes, 0);
});

test('what another device with 0.3.0 did, and this one had not heard of, comes along', async () => {
  const { storage } = await old('device-a'), later = await old('device-b-later');
  const kept = await memory(storage).migrate({}, entries(later.account));
  assert.deepEqual(names(kept), { 写方案: ['查', '写'], 回家: ['写', '记'], '工作区 1': ['Claude'] });
  // Something changed here since both agreed is not taken from there, and something removed there does not come back.
  const mine = structuredClone(storage), records = structuredClone(later.account), look = mine.containers.containers[0], write = mine.containers.containers[1];
  look.name = '查资料'; records[`c-${look.id}`].name = '别处改的'; records[`c-${look.id}`].slot = 7; delete records[`c-${write.id}`];
  const merged = legacy.withAccount(mine, entries(records));
  assert.deepEqual(merged.containers.containers.map(c => [c.slot, c.name]), [[7, '查资料'], [3, 'Claude'], [4, '记']]);
  assert.ok(legacy.withAccount(mine, entries({ ...records, account: { mark: 'somebody else' } })).containers.containers.some(c => c.name === '写'), 'of another account nothing is known to be removed');
  assert.equal(legacy.withAccount(mine, []), mine);
});

test('the name in another language is a parameter, not a string in here', async () => {
  const kept = await memory(await old('containers')).migrate(context({ name: n => `Workspace ${n}` }));
  assert.equal(kept.shared.workspaces[0].name, 'Workspace 1');
});

test('0.3.0 cloud records unavailable on first run are backfilled later without clobbering new edits or deletions', async () => {
  const { storage } = await old('device-a'), later = await old('device-b-later'), m = memory(storage), s = m.store(), ctx = context();
  // First run: cloud read fails (or cache is waiting) -> local data migrates and account stays pending.
  const first = await s.migrate(ctx, { id: 'mac1', name: 'Mac', system: 'mac', seen: 1 }, async () => ({ status: 'failed' }));
  assert.deepEqual(names(first), { 写方案: ['查', '写'] });
  assert.equal(first.state.imported.account.status, 'failed');
  // User edits the migrated workspace, deletes container 写, and creates a brand-new workspace in the new version.
  const [writeSpace] = first.shared.workspaces;
  const edited = {
    ...first.shared,
    workspaces: [
      { ...writeSpace, name: '写新方案', containers: writeSpace.containers.filter(c => c.name !== '写') },
      { id: 'own1', name: '自己建的', icon: '', order: 2, hotkey: { mac: null, windows: null }, openMissing: true, containers: [] },
    ],
  };
  await s.saveShared(edited);
  // Later, cloud read succeeds with device-b-later records: missing 0.3.0 workspaces come in, new edits/deletions stay protected.
  const filled = await s.backfill(ctx, { id: 'mac1', name: 'Mac', system: 'mac', seen: 2 }, { status: 'ready', records: entries(later.account), account: later.account.account.mark }, 'acct-1');
  assert.equal(filled.status, 'done');
  assert.ok(filled.added >= 2);
  assert.deepEqual(names(filled.kept), { 写新方案: ['查'], 自己建的: [], 回家: ['写', '记'], '工作区 1': ['Claude'] });
  // Running backfill a second time is a no-op and never resurrects deleted items.
  const again = await s.backfill(ctx, { id: 'mac1', name: 'Mac', system: 'mac', seen: 3 }, { status: 'ready', records: entries(later.account), account: later.account.account.mark }, 'acct-1');
  assert.equal(again.added, 0);
  assert.deepEqual(names(again.kept), { 写新方案: ['查'], 自己建的: [], 回家: ['写', '记'], '工作区 1': ['Claude'] });
});

test('cloud-only 0.3.0 records with empty local storage are imported on first run or after signing in', async () => {
  const later = await old('device-b-later'), ctx = context(), dev = { id: 'mac2', name: 'Mac', system: 'mac', seen: 1 };
  // Immediate import when signed in and ready.
  const m1 = memory({}), direct = await m1.store().migrate(ctx, dev, async () => ({ status: 'ready', records: entries(later.account), account: later.account.account.mark }));
  assert.deepEqual(names(direct), { 写方案: ['查', '写'], 回家: ['写', '记'], '工作区 1': ['Claude'] });
  assert.equal(direct.state.imported.account.status, 'done');
  // Signed out on first start, then signed in later: backfill brings all cloud-only 0.3.0 records.
  const m2 = memory({}), s2 = m2.store(), empty = await s2.migrate(ctx, dev, async () => ({ status: 'signed_out' }));
  assert.deepEqual([names(empty), empty.state.imported.account.status], [{}, 'signed_out']);
  const laterDone = await s2.backfill(ctx, dev, { status: 'ready', records: entries(later.account), account: later.account.account.mark }, 'acct-2');
  assert.deepEqual(names(laterDone.kept), { 写方案: ['查', '写'], 回家: ['写', '记'], '工作区 1': ['Claude'] });
});

test('late 0.3.0 cloud rename and deletion match direct migration when unedited, while preserving new-version edits', async () => {
  const { storage } = await old('device-a'), later = await old('device-b-later'), ctx = context(), dev = { id: 'mac3', name: 'Mac', system: 'mac', seen: 1 };
  const lookId = storage.containers.containers[0].id;
  // Variant 1: remote 0.3.0 renamed 「查」 -> REMOTE_RENAME.
  const renamedAccount = structuredClone(later.account);
  renamedAccount[`c-${lookId}`].name = 'REMOTE_RENAME';
  const directRename = await memory(storage).migrate({}, entries(renamedAccount));
  const m1 = memory(storage), s1 = m1.store();
  await s1.migrate(ctx, dev, async () => ({ status: 'waiting' }));
  const lateRename = await s1.backfill(ctx, dev, { status: 'ready', records: entries(renamedAccount), account: renamedAccount.account.mark }, 'acct-r');
  assert.deepEqual(names(lateRename.kept), names(directRename));
  assert.equal(boxOf(lateRename.kept, '写方案', 'REMOTE_RENAME')?.name, 'REMOTE_RENAME');

  // Variant 2: remote 0.3.0 deleted 「查」.
  const deletedAccount = structuredClone(later.account);
  delete deletedAccount[`c-${lookId}`];
  const directDelete = await memory(storage).migrate({}, entries(deletedAccount));
  const m2 = memory(storage), s2 = m2.store();
  await s2.migrate(ctx, dev, async () => ({ status: 'waiting' }));
  const lateDelete = await s2.backfill(ctx, dev, { status: 'ready', records: entries(deletedAccount), account: deletedAccount.account.mark }, 'acct-d');
  assert.deepEqual(names(lateDelete.kept), names(directDelete));
  assert.equal(boxOf(lateDelete.kept, '写方案', '查'), undefined);

  // Variant 3: user edited 「查」 -> 「我的查」 in the new version before remote rename/delete arrived -> new-version edit wins.
  const m3 = memory(storage), s3 = m3.store();
  const first3 = await s3.migrate(ctx, dev, async () => ({ status: 'waiting' }));
  const editedShared = {
    ...first3.shared,
    workspaces: first3.shared.workspaces.map(w => ({ ...w, containers: w.containers.map(c => c.name === '查' ? { ...c, name: '我的查' } : c) })),
  };
  await s3.saveShared(editedShared);
  const latePreserved = await s3.backfill(ctx, dev, { status: 'ready', records: entries(deletedAccount), account: deletedAccount.account.mark }, 'acct-p');
  assert.deepEqual(names(latePreserved.kept), { 写方案: ['我的查', '写'], 回家: ['写', '记'], '工作区 1': ['Claude'] });
});

test('late 0.3.0 backfill preserves target workspace & container order (front/middle/end) and default hotkeys unless user reordered', async () => {
  const { storage } = await old('device-a'), later = await old('device-b-later'), ctx = context(), dev = { id: 'mac4', name: 'Mac', system: 'mac', seen: 1 };
  const writeW = 'w-acbfd592-6cf6-49dc-ad8f-48e808216b15', homeW = 'w-88d4d62b-5432-471e-88e1-328c18c1e392';
  const lookId = '88a94db9-5f90-4172-a3d5-02343ba98899', claudeId = 'e028fd8d-be1f-483c-b044-647835b8f1fe';

  // Case 1: Remote puts 回家 ahead of 写方案 (order 0 vs 1), adds Claude to 写方案 at slot 1 and moves 查 to slot 3.
  const reorderedAccount = structuredClone(later.account);
  reorderedAccount[homeW].order = 0;
  reorderedAccount[writeW].order = 1;
  reorderedAccount[writeW].containers = [claudeId, lookId, 'b74f18d4-05ef-41d8-b11a-e8ad2be4bbad'];
  reorderedAccount[`c-${claudeId}`].slot = 1;
  reorderedAccount[`c-${lookId}`].slot = 3;

  const direct = await memory(storage).migrate({}, entries(reorderedAccount));
  const m = memory(storage), s = m.store();
  await s.migrate(ctx, dev, async () => ({ status: 'waiting' }));
  const filled = await s.backfill(ctx, dev, { status: 'ready', records: entries(reorderedAccount), account: reorderedAccount.account.mark }, 'acct-ord');

  const orderedNames = kept => ws.active(kept.shared.workspaces).map(w => [w.name, w.order, w.containers.map(c => [c.name, c.order])]);
  assert.deepEqual(orderedNames(filled.kept), orderedNames(direct));
  assert.deepEqual(filled.kept.shared.workspaces.map(w => w.id), direct.shared.workspaces.map(w => w.id));
  assert.deepEqual(m.map.get('wm.index').workspaces, direct.shared.workspaces.map(w => w.id));
  for (const sys of ['mac', 'windows']) {
    assert.deepEqual([...spaceKeys(freshHere(), sys, filled.kept.shared.workspaces)], [...spaceKeys(freshHere(), sys, direct.shared.workspaces)]);
  }
  assert.equal(ws.active(filled.kept.shared.workspaces)[0].name, '回家');
  assert.deepEqual(ws.active(filled.kept.shared.workspaces)[1].containers.map(c => c.name), ['Claude', '写', '查']);

  // Case 2: Remote inserts a new workspace in the middle between two existing workspaces.
  const midStorage = structuredClone(later.storage);
  const midAccount = structuredClone(later.account);
  midAccount['w-middle-ws'] = { name: '中间工作区', containers: [claudeId], order: 0.5 };
  const directMid = await memory(midStorage).migrate({}, entries(midAccount));
  const mMid = memory(midStorage), sMid = mMid.store();
  await sMid.migrate(ctx, dev, async () => ({ status: 'waiting' }));
  const filledMid = await sMid.backfill(ctx, dev, { status: 'ready', records: entries(midAccount), account: midAccount.account.mark }, 'acct-mid');
  assert.deepEqual(orderedNames(filledMid.kept), orderedNames(directMid));
  assert.deepEqual(ws.active(filledMid.kept.shared.workspaces).map(w => w.name), ['写方案', '中间工作区', '回家']);

  // Case 3: User reordered workspaces & containers in the new version -> user's order is preserved.
  const mUser = memory(midStorage), sUser = mUser.store();
  const firstUser = await sUser.migrate(ctx, dev, async () => ({ status: 'waiting' }));
  const writeId = firstUser.shared.workspaces.find(w => w.name === '写方案').id;
  const homeId = firstUser.shared.workspaces.find(w => w.name === '回家').id;
  const lookBox = boxOf(firstUser, '写方案', '查').id, writeBox = boxOf(firstUser, '写方案', '写').id;
  let editedSpaces = ws.move(firstUser.shared.workspaces, homeId, writeId);
  editedSpaces = ws.moveContainer(editedSpaces, writeId, writeBox, lookBox);
  await sUser.saveShared({ ...firstUser.shared, workspaces: editedSpaces });
  const filledUser = await sUser.backfill(ctx, dev, { status: 'ready', records: entries(reorderedAccount), account: reorderedAccount.account.mark }, 'acct-user');
  const activeUser = ws.active(filledUser.kept.shared.workspaces);
  assert.equal(activeUser[0].name, '回家');
  assert.equal(activeUser[1].name, '写方案');
  // User put 写 before 查 -> stays before 查, newly added Claude appends after.
  assert.deepEqual(activeUser[1].containers.map(c => c.name), ['写', '查', 'Claude']);
});

test('late 0.3.0 backfill never resurrects forgotten learned abbreviations across sync, retry, restart, or re-teaching', async () => {
  const stored = await old('workspaces'), ctx = context(), dev = { id: 'mac5', name: 'Mac', system: 'mac', seen: 1 };
  const m = memory(stored), s = m.store();
  const first = await s.migrate(ctx, dev, async () => ({ status: 'waiting' }));
  assert.deepEqual(first.shared.learned.map(l => l.text).sort(), ['cl', 'me']);

  // User forgets `me` while waiting for 0.3.0 account.
  await s.saveShared({ ...first.shared, learned: first.shared.learned.filter(l => l.text !== 'me') });

  // Account becomes ready with empty records -> `me` must NOT come back.
  const done = await s.backfill(ctx, dev, { status: 'ready', records: [] }, 'acct-empty');
  assert.deepEqual(done.kept.shared.learned.map(l => l.text), ['cl']);
  assert.equal(done.changed, 0);

  // Manual retry / second account backfill / restart -> `me` still never returns.
  const retry = await s.backfill(ctx, dev, { status: 'ready', records: [] }, 'acct-empty-2');
  assert.deepEqual(retry.kept.shared.learned.map(l => l.text), ['cl']);
  const reloaded = await m.store().load();
  assert.deepEqual(reloaded.shared.learned.map(l => l.text), ['cl']);

  // User later re-teaches `me` for a different app -> preserved cleanly across another backfill.
  await s.saveShared({ ...reloaded.shared, learned: [...reloaded.shared.learned, { text: 'me', app: 'chrome', at: 999 }] });
  const afterReteach = await s.backfill(ctx, dev, { status: 'ready', records: [] }, 'acct-empty-3');
  assert.deepEqual(afterReteach.kept.shared.learned.find(l => l.text === 'me')?.app, 'chrome');
});

test('late 0.3.0 backfill protects containers & workspaces edited only via attachments, layouts, or order from remote deletion', async () => {
  const { storage } = await old('device-a'), later = await old('device-b-later'), ctx = context(), dev = { id: 'mac6', name: 'Mac', system: 'mac', seen: 1 };
  const lookId = '88a94db9-5f90-4172-a3d5-02343ba98899', writeW = 'w-acbfd592-6cf6-49dc-ad8f-48e808216b15';
  const deletedLook = structuredClone(later.account);
  delete deletedLook[`c-${lookId}`];
  const deletedSpace = structuredClone(later.account);
  delete deletedSpace[writeW];

  // 1. Attachment-only edit on 查 -> container & wm.files stay protected when remote deletes 查 or whole 写方案.
  for (const [label, remote] of [['delete-box', deletedLook], ['delete-space', deletedSpace]]) {
    const m = memory(storage), s = m.store();
    const first = await s.migrate(ctx, dev, async () => ({ status: 'waiting' }));
    const box = boxOf(first, '写方案', '查');
    const attached = [{ id: 'f-review', kind: 'folder', name: 'review-test' }];
    await s.saveFiles({ ...first.files, [box.id]: attached });
    const res = await s.backfill(ctx, dev, { status: 'ready', records: entries(remote), account: remote.account.mark }, `acct-f-${label}`);
    assert.ok(boxOf(res.kept, '写方案', '查'), `${label}: attachment-edited 查 must remain`);
    assert.deepEqual(res.kept.files[box.id], attached, `${label}: wm.files entry must remain attached`);
  }

  // 2. Layout-only edit on 查 -> container & saved layout stay protected when remote deletes 查 or whole 写方案.
  for (const [label, remote] of [['delete-box', deletedLook], ['delete-space', deletedSpace]]) {
    const m = memory(storage), s = m.store();
    const first = await s.migrate(ctx, dev, async () => ({ status: 'waiting' }));
    const space = first.shared.workspaces.find(w => w.name === '写方案'), box = boxOf(first, '写方案', '查');
    const left25 = { display: displays.keysOf([LAP])[0].key, area: [0, 0, 0.25, 1] };
    const nextDisplays = displays.put(first.displays, [LAP], space.id, { [box.id]: left25 }, 500, () => 'Lap');
    await s.saveDevice(dev, nextDisplays);
    const res = await s.backfill(ctx, dev, { status: 'ready', records: entries(remote), account: remote.account.mark }, `acct-l-${label}`);
    assert.ok(boxOf(res.kept, '写方案', '查'), `${label}: layout-edited 查 must remain`);
    const reg = displays.regionsFor(res.kept.displays, [LAP], res.kept.shared.workspaces.find(w => w.id === space.id)).regions[box.id];
    assert.deepEqual(reg?.area, [0, 0, 0.25, 1], `${label}: saved left-25% layout must remain`);
  }

  // 3. Order-only edit on 查 (moving 写 before 查) -> protected when remote deletes 查.
  {
    const m = memory(storage), s = m.store();
    const first = await s.migrate(ctx, dev, async () => ({ status: 'waiting' }));
    const space = first.shared.workspaces.find(w => w.name === '写方案');
    const reordered = ws.moveContainer(first.shared.workspaces, space.id, boxOf(first, '写方案', '写').id, boxOf(first, '写方案', '查').id);
    await s.saveShared({ ...first.shared, workspaces: reordered });
    const res = await s.backfill(ctx, dev, { status: 'ready', records: entries(deletedLook), account: deletedLook.account.mark }, 'acct-o');
    assert.ok(boxOf(res.kept, '写方案', '查'), 'order-edited 查 must remain');
  }

  // 4. Unedited 查 is still cleanly deleted (along with untouched files/layouts).
  {
    const m = memory(storage), s = m.store();
    await s.migrate(ctx, dev, async () => ({ status: 'waiting' }));
    const res = await s.backfill(ctx, dev, { status: 'ready', records: entries(deletedLook), account: deletedLook.account.mark }, 'acct-clean');
    assert.equal(boxOf(res.kept, '写方案', '查'), undefined, 'unedited 查 is deleted cleanly');
  }
});

test('backfill broken off at any write point recovers identically on same-process retry and restart across all scenarios', async () => {
  const { storage } = await old('device-a'), later = await old('device-b-later'), ctx = context(), dev = { id: 'mac7', name: 'Mac', system: 'mac', seen: 1 };
  const writeW = 'w-acbfd592-6cf6-49dc-ad8f-48e808216b15', homeW = 'w-88d4d62b-5432-471e-88e1-328c18c1e392';
  const lookId = '88a94db9-5f90-4172-a3d5-02343ba98899', claudeId = 'e028fd8d-be1f-483c-b044-647835b8f1fe';

  const reordered = structuredClone(later.account);
  reordered[homeW].order = 0;
  reordered[writeW].order = 1;

  const reorderedWithClaude = structuredClone(reordered);
  reorderedWithClaude[writeW].containers = [claudeId, lookId, 'b74f18d4-05ef-41d8-b11a-e8ad2be4bbad'];
  reorderedWithClaude[`c-${claudeId}`].slot = 1;
  reorderedWithClaude[`c-${lookId}`].slot = 3;

  const renamed = structuredClone(later.account);
  renamed[`c-${lookId}`].name = 'REMOTE_RENAME';

  const deleted = structuredClone(later.account);
  delete deleted[`c-${lookId}`];

  const cases = [
    { name: 'base', account: later.account },
    { name: 'reordered-workspaces', account: reordered },
    { name: 'reordered-with-claude', account: reorderedWithClaude },
    { name: 'remote-rename', account: renamed },
    { name: 'remote-delete-unedited', account: deleted },
    {
      name: 'remote-delete-with-local-edits',
      account: deleted,
      mutate: async (s, first) => {
        const space = first.shared.workspaces.find(w => w.name === '写方案'), box = boxOf(first, '写方案', '查');
        await s.saveFiles({ ...first.files, [box.id]: [{ id: 'f-1', kind: 'folder', name: 'review-test' }] });
        const left25 = { display: displays.keysOf([LAP])[0].key, area: [0, 0, 0.25, 1] };
        await s.saveDevice(dev, displays.put(first.displays, [LAP], space.id, { [box.id]: left25 }, 500, () => 'Lap'));
      },
    },
  ];

  const snapshotOf = (m, kept) => ({
    index: m.map.get('wm.index'),
    shared: kept.shared,
    bindings: kept.bindings,
    files: kept.files,
    displays: kept.displays,
    now: kept.now,
    records: Object.fromEntries([...toRecords(kept.shared, { device: dev, displays: kept.displays }).entries()].sort(([a], [b]) => a.localeCompare(b))),
    journalKeys: [...m.map.keys()].filter(k => k === 'wm.bf' || k.startsWith('wm.bf.')),
  });

  for (const tc of cases) {
    const read = { status: 'ready', records: entries(tc.account), account: tc.account.account.mark };
    // Clean baseline run to measure exact write count of `backfill()`.
    const clean = memory(storage), cleanStore = clean.store();
    const firstClean = await cleanStore.migrate(ctx, dev, async () => ({ status: 'waiting' }));
    if (tc.mutate) await tc.mutate(cleanStore, firstClean);
    const writesBefore = clean.writes;
    const expectedRes = await cleanStore.backfill(ctx, dev, read, 'acct-tx');
    const backfillWrites = clean.writes - writesBefore;
    assert.ok(backfillWrites >= 2, `${tc.name}: expected multiple backfill writes`);
    const expected = snapshotOf(clean, expectedRes.kept);
    assert.deepEqual(expected.journalKeys, [], `${tc.name}: clean run leaves no journal keys`);

    // Compare against direct migration when there were no post-migration local edits.
    if (!tc.mutate) {
      const direct = await memory(storage).migrate({}, entries(tc.account));
      assert.deepEqual(expected.shared.workspaces, direct.shared.workspaces, `${tc.name}: matches direct migration`);
    }

    for (let offset = 1; offset <= backfillWrites; offset++) {
      for (const mode of ['same-process', 'restart']) {
        const m = memory(storage), s = m.store();
        const first = await s.migrate(ctx, dev, async () => ({ status: 'waiting' }));
        if (tc.mutate) await tc.mutate(s, first);
        const preSnapshot = snapshotOf(m, await s.load());
        m.failAt = m.writes + offset;
        await assert.rejects(s.backfill(ctx, dev, read, 'acct-tx'), /storage_failed/, `${tc.name} ${mode} fail@${offset}`);
        // Even while storage is still failing, load() must never expose half-written order or mutated state.
        const duringFailure = await m.store().load();
        assert.deepEqual(duringFailure.shared, preSnapshot.shared, `${tc.name} ${mode} fail@${offset}: load hides partial writes`);

        // Clear failure and recover via same-process retry or fresh restart.
        m.failAt = Infinity;
        const runner = mode === 'same-process' ? s : m.store();
        const recovered = await runner.backfill(ctx, dev, read, 'acct-tx');
        assert.deepEqual(snapshotOf(m, recovered.kept), expected, `${tc.name} ${mode} fail@${offset}: matches clean backfill`);
        for (const sys of ['mac', 'windows']) {
          assert.deepEqual(
            [...spaceKeys(freshHere(), sys, recovered.kept.shared.workspaces)],
            [...spaceKeys(freshHere(), sys, expected.shared.workspaces)],
            `${tc.name} ${mode} fail@${offset}: ${sys} hotkeys match`,
          );
        }
      }
    }
  }
});
