// The same containers on every device, against the scripted Medeo: what the plugin sends, what it does with what comes, and that
// an older Medeo sees no difference.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THREE, desktop, sleep, until, win } from './desktop.mjs';

const box = (slot, name, app = name, id = `c${slot}`) => ({ id, slot, name, rules: [{ app, ids: [`id.${app}`] }] });
const v1 = (...containers) => ({ version: 1, containers });
const space = (id, name, ...containers) => ({ id, name, containers, hotkey: { mac: null, windows: null } });
const theirs = (slot, name, more = {}) => ({ slot, name, rules: [{ app: name, ids: [] }], made: slot, ...more });
const account = (records = {}, state = {}) => ({ records: new Map(Object.entries({ account: { mark: 'm' }, ...records })), state });
const get = (desk, key) => desk.host.api.invoke('storage.get', { key });
const names = async desk => (await get(desk, 'containers'))?.containers.map(c => `${c.slot} ${c.name}`) ?? [];
const panel = async desk => { if (desk.panel?.visible) { desk.say({ type: 'cancel' }); await until(() => !desk.panel.visible, 'the way to be free'); } desk.edge(); await until(() => desk.panel?.visible && desk.last('show').mode === 'edge', 'the panel'); };
const later = async (check, what) => { for (let i = 0; i < 200; i++) { if (await check()) return; await sleep(10); } assert.fail(`timed out: ${what}`); };
const synced = (desk, id) => until(() => desk.account.records.has(id), `${id} on the account`);

test('an older Medeo: nothing is asked, nothing is offered', async () => {
  await desktop({ storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await panel(desk);
    assert.equal('sync' in desk.last('show'), false);
    desk.say({ type: 'edit', container: 'c1' });
    await until(() => desk.last('show').edit, 'the form');
    assert.equal(desk.calls.some(([n]) => n.startsWith('storage.sync')), false);
    desk.say({ type: 'cancel' });
    void desk.host.api.run('window-switcher.sync');
    await until(() => desk.last('show').notice === 'sync.unavailable', 'why not');
    assert.equal(desk.other, undefined);
  });
});

test('off: the containers stay here, and a change is not sent', async () => {
  await desktop({ account: account({}, { enabled: false, status: 'off', last_synced_at: null }), storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await panel(desk);
    desk.say({ type: 'rename', container: 'c1', name: 'Web' });
    await later(async () => (await names(desk))[0] === '1 Web', 'the name');
    await sleep(400);
    assert.deepEqual([desk.count('storage.sync_put'), desk.count('storage.sync_list'), await get(desk, 'synced')], [0, 0, null]);
  });
});

test('nobody is signed in when the plugin starts: once somebody is, it goes on by itself, without a word from Medeo', async t => {
  const wait = globalThis.setTimeout, waits = [];
  t.mock.method(globalThis, 'setTimeout', (run, ms, ...more) => { if (ms === 30_000) waits.push(ms); return wait(run, ms === 30_000 ? 60 : ms, ...more); });
  await desktop({ account: account({ 'c-r': theirs(2, 'Code') }, { enabled: false, status: 'signed_out', last_synced_at: null }), storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await until(() => waits.length > 1, 'it to ask again');
    assert.equal(desk.count('storage.sync_list'), 0);
    Object.assign(desk.account.state, { enabled: true, status: 'up_to_date', last_synced_at: 5 });
    await synced(desk, 'c-c1');
    await later(async () => (await names(desk)).join() === '1 Chrome,2 Code', 'both here');
    await sleep(400);
    const asked = waits.length;
    await sleep(200);
    assert.equal(waits.length, asked, 'signed in, Medeo says when there is something');
  });
});

test('what is here goes to the account, what is there comes, with its key, and is stored as an older plugin reads it', async () => {
  await desktop({ account: account({ 'c-r': theirs(2, 'Code', { role: 'main', capacity: 2 }), 'w-w': { name: 'Work', containers: ['r', 'c1'], order: 0, mac: 'Control+Alt+1' } }), storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await synced(desk, 'c-c1');
    await later(async () => (await get(desk, 'synced'))?.records['c-r'], 'the end of it');
    assert.deepEqual(await get(desk, 'containers'), v1(box(1, 'Chrome'), { id: 'r', slot: 2, name: 'Code', rules: [{ app: 'Code', ids: [] }] }));
    assert.deepEqual((await get(desk, 'workspaces')).extras, { r: { role: 'main', capacity: 2 } });
    assert.deepEqual(await get(desk, 'containers.backup'), v1(box(1, 'Chrome')), 'a copy from before');
    await until(() => desk.registered()['ws-w'] === 'Control+Alt+1' && desk.registered()['slot-2'], 'the keys');
    await panel(desk);
    assert.deepEqual([desk.last('show').tabs.map(t => t.name), desk.last('show').rows.map(r => `${r.id} ${r.box}`)], [['Work'], ['a c1', 'b r', 'c c1']]);
    const text = JSON.stringify([...desk.account.records]);
    for (const secret of ['Docs', 'worker.ts', 'Mail', 'u1']) assert.equal(text.includes(secret), false, 'no title and no display leaves this computer');
  });
});

test('a change here is sent, a change there is taken over while the panel is open; no window moves', async () => {
  await desktop({ able: true, account: account(), storage: { containers: v1(box(1, 'Chrome'), box(2, 'Code')), workspaces: { version: 2, workspaces: [space('w', 'Work', 'c1')], extras: {} } } }, async desk => {
    await synced(desk, 'w-w');
    await panel(desk);
    desk.say({ type: 'rename', container: 'c1', name: 'Web' });
    await until(() => desk.account.records.get('c-c1').name === 'Web', 'the name there');
    desk.account.records.get('c-c2').name = 'Editor';
    desk.account.records.delete('w-w');
    desk.ring('sync');
    await until(() => desk.last('show').boxes.map(b => b.name).join() === 'Web,Editor' && !desk.last('show').tabs.length, 'the panel to show it');
    assert.deepEqual(['set_frames', 'hide', 'activate'].map(m => desk.count(`window_management.${m}`)), [0, 0, 0]);
  });
});

test('a workspace that is shown is removed elsewhere: what it hid comes back', async () => {
  const LIVE = [...THREE, win('n', 'Notes', 'n')];
  await desktop({ able: true, windows: LIVE, account: account(), storage: { containers: v1(box(1, 'Chrome')), workspaces: { version: 2, workspaces: [space('w', 'Work', 'c1')], extras: {} } } }, async desk => {
    await synced(desk, 'w-w');
    await panel(desk);
    desk.say({ type: 'go', workspace: 'w' });
    await until(() => desk.windows.some(w => w.parked), 'the others to be hidden');
    await sleep(50);
    desk.account.records.delete('w-w');
    desk.ring('sync');
    await until(() => !desk.windows.some(w => w.parked), 'all windows to be back');
  });
});

test('the same number on another device: the key follows, and it is said once', async () => {
  await desktop({ account: account({ 'c-r': theirs(1, 'Code', { made: 1 }) }), storage: { containers: v1(box(1, 'Chrome'), box(3, 'Notes')) } }, async desk => {
    await until(() => desk.last('show')?.notice === 'sync.moved', 'the word');
    assert.deepEqual(await names(desk), ['1 Code', '2 Chrome', '3 Notes']);
    assert.deepEqual(Object.keys(desk.keys()).sort(), ['slot-1', 'slot-2', 'slot-3']);
    const { length } = desk.seen.filter(m => m.notice === 'sync.moved');
    desk.ring('sync');
    await sleep(450);
    assert.equal(desk.seen.filter(m => m.notice === 'sync.moved').length, length);
  });
});

test('the container that is being edited was removed elsewhere: back to the list', async () => {
  await desktop({ account: account(), storage: { containers: v1(box(1, 'Chrome'), box(2, 'Code')) } }, async desk => {
    await synced(desk, 'c-c2');
    await later(async () => (await get(desk, 'synced'))?.records['c-c2'], 'both to agree');
    await panel(desk);
    desk.say({ type: 'edit', container: 'c2' });
    await until(() => desk.last('show').edit?.container === 'c2', 'the form');
    assert.equal(desk.last('show').sync, 'ready');
    desk.account.records.delete('c-c2');
    desk.ring('sync');
    await until(() => !desk.last('show').edit && desk.last('show').boxes.length === 1, 'the list');
    assert.deepEqual(await names(desk), ['1 Chrome']);
  });
});

test('one container made on two devices: files and place go along', async () => {
  const files = { version: 2, files: { c1: [{ id: 'f1', kind: 'file', name: 'a.txt' }] } }, region = { display: 'u1', area: [0, 0, 0.5, 1] };
  const layouts = { version: 2, layouts: [{ displays: ['u1'], regions: { c1: region }, used: 1 }], current: null, paused: false, leave: [] };
  await desktop({ able: true, account: account({ 'c-r': theirs(1, 'Chrome') }), storage: { containers: v1(box(1, 'Chrome')), workspaces: { version: 2, workspaces: [space('w', 'Work', 'c1')], extras: {} }, files, layouts } }, async desk => {
    await later(async () => (await get(desk, 'synced'))?.records['c-r'], 'both to agree');
    assert.deepEqual((await get(desk, 'containers')).containers.map(c => c.id), ['r']);
    assert.deepEqual((await get(desk, 'files')).files, { r: files.files.c1 });
    assert.deepEqual((await get(desk, 'layouts')).layouts[0].regions, { r: region });
    assert.deepEqual(desk.account.records.get('w-w').containers, ['r']);
    assert.equal(desk.account.records.has('c-c1'), false);
  });
});

test('a window that was put there by hand stays in the container that goes by another id now', async () => {
  const there = account({ 'c-r': theirs(1, 'Chrome', { rules: [{ app: 'Chrome', ids: [] }, { app: 'Code', ids: [], title: 'worker' }] }) }, { enabled: false, status: 'off', last_synced_at: null });
  await desktop({ account: there, storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await panel(desk);
    desk.say({ type: 'edit', window: 'b' });
    await until(() => desk.last('show').edit, 'the form');
    desk.say({ type: 'put', window: 'b', slot: 1, title: 'worker' });
    await until(() => desk.last('show').boxes[0]?.rules.length === 2, 'the rule');
    // Only being put there keeps it in from here on.
    desk.changed(THREE.map(w => w.id === 'b' ? { ...w, title: 'other' } : w));
    Object.assign(desk.account.state, { enabled: true, status: 'up_to_date', last_synced_at: 9 });
    desk.host.emitMessage({ type: 'sync-changed' });
    await later(async () => (await get(desk, 'containers')).containers[0].id === 'r', 'the other id');
    await until(() => desk.last('show').rows.every(r => r.box === 'r'), 'the window to be in it still');
  });
});

test('the window to turn it on: opened from a container or by the command, and it hears what became of it', async () => {
  await desktop({ account: account({}, { enabled: false, status: 'off', last_synced_at: null }), storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await panel(desk);
    desk.say({ type: 'edit', container: 'c1' });
    await until(() => desk.last('show').edit, 'the form');
    desk.say({ type: 'sync' });
    await until(() => desk.other?.id === 'sync', 'the window');
    assert.equal(desk.panel.visible, false);
    desk.host.emitMessage({ type: 'hello-sync' });
    await until(() => desk.last('sync')?.status === 'off', 'how it stands');
    assert.equal(desk.count('storage.sync_enable'), 0, 'only the window may ask, and only for the user');
    Object.assign(desk.account.state, { enabled: true, status: 'up_to_date', last_synced_at: 9 });
    desk.host.emitMessage({ type: 'sync-changed' });
    await synced(desk, 'c-c1');
    await until(() => desk.last('sync').enabled, 'the news');
    desk.other = undefined;
    await desk.host.api.run('window-switcher.sync');
    await until(() => desk.other?.id === 'sync', 'the window by the command');
  });
});

test('removals that wait for the user show in the panel', async () => {
  await desktop({ account: account({}, { status: 'needs_confirmation' }), storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await synced(desk, 'c-c1');
    await panel(desk);
    const { height } = desk.panel.bounds;
    assert.equal(desk.last('show').sync, 'asks');
    desk.account.state.status = 'up_to_date';
    desk.ring('sync');
    await until(() => desk.last('show').sync === 'ready' && desk.panel.bounds.height < height, 'the line to go');
  });
});

test('only containers come: there is a copy of them from before all the same', async () => {
  await desktop({ account: account({ 'c-r': theirs(2, 'Code') }), storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await later(async () => (await names(desk)).length === 2, 'the container');
    assert.deepEqual(await get(desk, 'containers.backup'), v1(box(1, 'Chrome')));
    assert.equal(await get(desk, 'workspaces'), null, 'nothing is written that did not change');
  });
});

test('workspaces of a later version: containers go along, the workspaces are left alone here and there', async () => {
  const mine = { version: 3, future: true };
  await desktop({ account: account({ 'c-r': theirs(2, 'Code'), 'w-w': { name: 'Work', containers: ['r'], order: 0 } }), storage: { containers: v1(box(1, 'Chrome')), workspaces: mine } }, async desk => {
    await later(async () => (await names(desk)).join() === '1 Chrome,2 Code', 'the container');
    await synced(desk, 'c-c1');
    assert.deepEqual(await get(desk, 'workspaces'), mine);
    assert.deepEqual(desk.account.records.get('w-w'), { name: 'Work', containers: ['r'], order: 0 });
  });
});

test('the disk refuses what came: this computer stays as it is, and nothing is removed there', async () => {
  await desktop({ refuse: 'containers', account: account({ 'c-r': theirs(2, 'Code') }), storage: { containers: v1(box(1, 'Chrome')) } }, async desk => {
    await synced(desk, 'c-c1');
    await sleep(100);
    assert.deepEqual([await names(desk), await get(desk, 'synced')], [['1 Chrome'], null]);
    desk.refuse = undefined;
    desk.ring('sync');
    await later(async () => (await names(desk)).join() === '1 Chrome,2 Code', 'the next time');
    assert.deepEqual([...desk.account.records.keys()].sort(), ['account', 'c-c1', 'c-r']);
  });
});
