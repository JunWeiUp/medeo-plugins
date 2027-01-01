// From what 0.3.0 really stored to workspaces that have containers of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAP, WIDE, context, entries, memory, old } from './data.mjs';
import * as displays from '../src/data/displays.ts';
import * as legacy from '../src/data/legacy.ts';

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
