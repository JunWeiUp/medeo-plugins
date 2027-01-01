// What the devices of an account share: which side counts, what never goes there, and two devices of which one still has 0.3.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recognizer } from '../src/data/bindings.ts';
import { book } from '../src/data/catalog.ts';
import * as displays from '../src/data/displays.ts';
import * as records from '../src/data/records.ts';
import { syncer } from '../src/data/syncer.ts';
import { printed } from '../src/text.ts';
import * as ws from '../src/data/workspaces.ts';
import { DEVICE, LAP, entries, memory, old } from './data.mjs';

/** The account: records merged field by field, as Medeo's main program does it, a few to a page. `gone`: deleted ones, which `create` respects. */
export function account(start = {}) {
  const it = { records: new Map(Object.entries(structuredClone(start))), gone: new Set(), large: new Set(), log: [], state: { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5 }, fail: {} };
  it.call = async (method, args) => {
    it.log.push(method);
    if (it.fail[method]) throw new Error(it.fail[method]);
    if (method === 'sync_list') { const ids = [...it.records.keys()].sort().filter(id => id > (args.after ?? '')), page = ids.slice(0, 3); return { items: page.map(id => ({ id, fields: structuredClone(it.records.get(id)) })), next: ids.length > 3 ? page[2] : null }; }
    if (method === 'sync_put') {
      if (args.items.some(i => it.large.has(i.id))) throw new Error('sync_record_too_large');
      for (const i of args.items) {
        if (i.deleted) { it.records.delete(i.id); it.gone.add(i.id); continue; }
        if (i.create && (it.records.has(i.id) || it.gone.has(i.id))) continue;
        it.records.set(i.id, Object.fromEntries(Object.entries({ ...it.records.get(i.id), ...structuredClone(i.fields) }).filter(([, v]) => v !== null)));
      }
    }
    return { ...it.state };
  };
  return it;
}
/** A device with a storage of its own, brought over from 0.3.0 where there is something. */
export async function device(cloud, stored = {}, { id = 'mac1', name = 'Mac', oldRecords = [] } = {}) {
  const m = memory(stored), s = m.store(), me = { ...DEVICE, id, name }, it = { m, log: [] };
  Object.assign(it, await s.migrate({ now: 1_800_000_000_000, system: 'mac', screens: [LAP], name: n => `工作区 ${n}`, displays: n => `${n} 块屏` }, me, async () => oldRecords));
  it.sync = syncer({ id: () => `mark-${id}`, call: (method, args) => cloud.call(method, args), shared: () => it.shared, own: () => ({ device: it.device, displays: it.displays }), imported: () => it.state.imported.ids, apply: async next => { it.log.push('apply'); if (it.fail) throw new Error('storage_failed'); await s.saveShared(next); it.shared = next; } }, m.disk);
  await it.sync.load(true);
  it.change = make => { it.shared = { ...it.shared, ...make(it.shared) }; };
  it.names = () => Object.fromEntries(ws.active(it.shared.workspaces).map(w => [w.name, w.containers.map(c => c.name)]));
  it.space = name => it.shared.workspaces.find(w => w.name === name);
  return it;
}
const spaces = make => shared => ({ workspaces: make(shared.workspaces) });
const box = (name, ...rules) => ws.newContainer(name, { rules });

test('a workspace made here is on the other device, and what is changed there comes back, field by field', async () => {
  const cloud = account(), a = await device(cloud), b = await device(cloud, {}, { id: 'pc1', name: 'PC' });
  a.change(spaces(all => ws.create(all, '写方案', [box('写', { app: 'vscode' }), box('查', { category: 'browse' })])));
  await a.sync.round(); assert.equal(await b.sync.round(), true);
  assert.deepEqual(b.names(), { 写方案: ['写', '查'] });
  // Both change the same container at once, but not the same of it.
  const id = a.space('写方案').id, [write] = a.space('写方案').containers;
  a.change(spaces(all => ws.renameContainer(all, id, write.id, '写作'))); b.change(spaces(all => ws.addRule(all, id, write.id, { app: 'obsidian' })));
  await a.sync.round(); await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) assert.deepEqual([d.space('写方案').containers[0].name, d.space('写方案').containers[0].rules.map(r => r.app)], ['写作', ['vscode', 'obsidian']]);
  // Nothing to say: nothing is written, here or there.
  cloud.log.length = 0; const writes = a.m.writes;
  assert.equal(await a.sync.round(), false);
  assert.deepEqual([cloud.log.filter(l => l === 'sync_put'), a.m.writes], [[], writes]);
});

test('removed on one device it goes on the other, but not what was changed there since', async () => {
  const cloud = account(), a = await device(cloud), b = await device(cloud, {}, { id: 'pc1' });
  a.change(spaces(all => ws.create(ws.create(all, '一', [box('x')]), '二', [box('y')])));
  await a.sync.round(); await b.sync.round();
  const two = a.space('二').id;
  a.change(shared => ({ workspaces: shared.workspaces.filter(w => w.name !== '一') }));
  await a.sync.round(); await b.sync.round();
  assert.deepEqual(b.names(), { 二: ['y'] });
  a.change(() => ({ workspaces: [] })); b.change(spaces(all => ws.rename(all, two, '二号')));
  await a.sync.round(); await b.sync.round(); await a.sync.round();
  assert.ok(b.space('二号'), 'a change is not lost to a removal');
});

test('letters somebody learned are put together, and one that is removed goes on both', async () => {
  const cloud = account(), a = await device(cloud), b = await device(cloud, {}, { id: 'pc1' }), learn = (text, app, at) => shared => ({ learned: [...shared.learned.filter(l => l.text !== text), { text, app, window: 'w1', at }] });
  a.change(learn('me', 'medeo', 1)); a.change(learn('会', 'feishu', 2)); b.change(learn('cl', 'claude', 3));
  await a.sync.round(); await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) assert.deepEqual(d.shared.learned.map(l => l.text).sort(), ['cl', 'me', '会']);
  a.change(shared => ({ learned: shared.learned.filter(l => l.text !== 'me') }));
  await a.sync.round(); await b.sync.round();
  assert.deepEqual(b.shared.learned.map(l => l.text).sort(), ['cl', '会']);
});

test('the other devices are there to look at; nobody changes what is another one\'s', async () => {
  const cloud = account(), a = await device(cloud), b = await device(cloud, {}, { id: 'pc1', name: '家里的笔记本' });
  a.displays = displays.put(displays.NONE, [LAP], 'w1', { c1: { display: LAP.uuid, area: [0, 0, 0.6, 1] } }, 5, s => `${s.length} 块屏`);
  await a.sync.round(); await b.sync.round(); await b.sync.round();
  const [other] = b.sync.devices();
  assert.deepEqual([other.device.name, other.configurations.map(c => [c.name, c.layouts.w1.c1])], ['Mac', [['1 块屏', [0, 0, 0, 60, 100]]]]);
  assert.deepEqual([...cloud.records.keys()].filter(k => k.startsWith('y-mac1')).length, 1, 'b did not take it for removed');
  a.displays = displays.NONE;
  await a.sync.round();
  assert.deepEqual([...cloud.records.keys()].filter(k => k.startsWith('y-')), [], 'its own it says itself');
});

test('one device has the new version, the other goes on with 0.3.0 and comes later', async () => {
  const cloud = account(), a = await device(cloud, (await old('device-a')).storage);
  await a.sync.round();
  assert.deepEqual(a.names(), { 写方案: ['查', '写'] });
  // A renames one container and throws the other away. B has made a container and a workspace of its own meanwhile, with 0.3.0.
  const { id, containers: [look, write] } = a.space('写方案');
  a.change(spaces(all => ws.removeContainer(ws.renameContainer(all, id, look.id, '查资料'), id, write.id)));
  await a.sync.round();
  const later = await old('device-b-later'), b = await device(cloud, later.storage, { id: 'mac2', oldRecords: entries(later.account) });
  assert.deepEqual(Object.keys(b.names()), ['写方案', '回家', '工作区 1']);
  await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) assert.deepEqual(d.names(), { 写方案: ['查资料'], 回家: ['写', '记'], '工作区 1': ['Claude'] }, 'what A said counts, what it threw away stays away, and what B made is added');
});

test('a workspace deleted after it was brought over does not come back with the next device', async () => {
  const cloud = account(), a = await device(cloud, (await old('workspaces')));
  await a.sync.round();
  a.change(shared => ({ workspaces: shared.workspaces.filter(w => w.name !== '剪视频') }));
  await a.sync.round();
  const b = await device(cloud, await old('workspaces'), { id: 'mac2' });
  await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) assert.deepEqual(Object.keys(d.names()), ['写方案', '工作区 1']);
});

test('both are brought over at once: one of each, not two', async () => {
  const cloud = account(), stored = await old('workspaces'), a = await device(cloud, stored), b = await device(cloud, stored, { id: 'mac2' });
  await Promise.all([a.sync.round(), b.sync.round()]); await a.sync.round(); await b.sync.round();
  for (const d of [a, b]) assert.deepEqual(d.names(), { 写方案: ['查', '写', '问 AI'], 剪视频: ['写', '微信'], '工作区 1': ['Notion'] });
});

test('one record that is too large does not keep the others here, and no other device takes it for deleted', async () => {
  const cloud = account(), a = await device(cloud, await old('containers')), look = a.space('工作区 1').containers[0];
  cloud.large.add(`c-${look.id}`);
  await a.sync.round();
  assert.deepEqual([a.sync.state().refused, cloud.records.has(`c-${look.id}`), cloud.records.get('i').ids.includes(`c-${look.id}`)], [['查'], false, false]);
  const b = await device(cloud, await old('containers'), { id: 'mac2' });
  await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) assert.deepEqual(d.names(), { '工作区 1': ['查', 'medeo', '微信', 'Acme Notes'] });
});

test('broken off between Medeo and this computer, nothing is taken for removed', async () => {
  const cloud = account(), a = await device(cloud), b = await device(cloud, {}, { id: 'pc1' });
  a.change(spaces(all => ws.create(all, '一', [box('x')]))); await a.sync.round();
  b.fail = true; b.change(spaces(all => ws.create(all, '二', [box('y')])));
  await assert.rejects(b.sync.round(), /storage_failed/);
  b.fail = false; await b.sync.round(); await a.sync.round();
  for (const d of [a, b]) assert.deepEqual(Object.keys(d.names()).sort(), ['一', '二']);
});

test('turned off, or another account since: nothing is removed there, and both are put together again', async () => {
  const cloud = account(), a = await device(cloud);
  a.change(spaces(all => ws.create(all, '一', [box('x')]))); await a.sync.round();
  Object.assign(cloud.state, { enabled: false, status: 'off' }); await a.sync.round();
  a.change(() => ({ workspaces: [] })); Object.assign(cloud.state, { enabled: true, status: 'up_to_date' });
  await a.sync.round();
  assert.deepEqual(a.names(), { 一: ['x'] });
  // Not read yet: what is not known would look as if it were not there.
  cloud.state.last_synced_at = null; cloud.log.length = 0; await a.sync.round();
  assert.deepEqual(cloud.log, ['sync_state']);
});

test('a Medeo that does not know collections is asked once and never again', async () => {
  const cloud = account(); cloud.fail.sync_state = 'invalid_argument';
  const a = await device(cloud); cloud.log.length = 0;
  assert.equal(a.sync.on(), false); await a.sync.round();
  assert.deepEqual(cloud.log, []);
});

test('SM21: no title gets onto the account, whatever is done with a window', async () => {
  const cloud = account(), a = await device(cloud, await old('workspaces')), SECRET = 'zXq-geheim-会议纪要', known = book(a.shared.apps);
  let made = 0, clock = 0;
  const win = (id, app, title, more = {}) => ({ id, title, application: app, application_id: `id.${app}`, application_path: '', bundle_id: '', frame: { x: 0, y: 40, width: 700, height: 900 }, display_id: '1', minimized: false, hidden: false, fullscreen: false, focused: false, role: 'standard', document_key: `${SECRET}.key`, class_name: '', ...more });
  const windows = [win('1', 'Obsidian', `${SECRET} - Vault - Obsidian v1.8.4`, { application_id: 'md.obsidian' }), win('2', 'Acme Paint', `${SECRET} 2`), win('3', 'Slack', `x - ${SECRET} - Slack`, { application_id: 'com.tinyspeck.slackmacgap' })];
  const recog = recognizer({ now: () => clock, id: () => `b${++made}`, system: 'mac', book: () => known, print: (text, salt) => printed(salt, text), workspace: () => a.shared.workspaces[0].id, rule: () => null, exists: () => true, later: () => {}, changed: () => {} }, a.bindings);
  for (let i = 0; i < 6; i++) { clock += 20_000; await recog.look(windows); }
  assert.ok(recog.all().filter(b => JSON.stringify(b).includes(SECRET)).length >= 3, 'here they are known');
  const [{ id, containers }] = a.shared.workspaces;
  for (const w of windows) {
    const b = recog.ensure(w);
    recog.place(w, id, { container: containers[1].id, by: 'hand', at: clock });
    a.change(spaces(all => ws.putWindow(all, id, { id: b.id, app: b.app }, containers[1].id)));
    a.change(shared => ({ learned: [...shared.learned, { text: `l${w.id}`, app: b.app, window: b.id, at: clock }] }));
  }
  a.displays = displays.put(a.displays, [LAP], id, { [containers[1].id]: displays.regionOf(windows[0].frame, [LAP]) }, clock, n => `${n}`);
  await a.sync.round();
  assert.ok([...cloud.records.keys()].length > 15);
  assert.ok(!JSON.stringify([...cloud.records]).includes('geheim') && !JSON.stringify([...cloud.records]).includes('会议'));
});

test('sixteen shelves for letters, short prints, and never more than Medeo takes at once', () => {
  const learned = Array.from({ length: 200 }, (_, i) => ({ text: i.toString(36).padStart(3, 'a'), app: 'chrome', window: 'abcdefghijkl', at: i })), made = records.toRecords({ workspaces: [], apps: [], ignore: [], learned });
  assert.ok(made.size <= 16 && [...made.values()].every(f => JSON.stringify(f).length < 3000));
  assert.deepEqual(records.fromRecords(made, { workspaces: [], apps: [], ignore: [], learned: [] }).shared.learned.map(l => l.text).sort(), learned.map(l => l.text).sort());
  const items = Array.from({ length: 230 }, (_, i) => ({ id: `a-${i}`, fields: { names: ['x'.repeat(200)] } }));
  assert.ok(records.parts(items).every(p => p.length <= 100 && JSON.stringify(p).length < 64 * 1024));
});

test('workspace custom hotkeys stay local and migrated hotkeys survive remote sync', async () => {
  const cloud = account(), a = await device(cloud, await old('workspaces')), b = await device(cloud, {}, { id: 'pc1', name: 'PC' });
  assert.equal(a.space('写方案').hotkey.mac, 'Control+Alt+1');
  await a.sync.round();
  const uploaded = cloud.records.get(`w-${a.space('写方案').id}`);
  assert.equal(uploaded.mac, undefined, 'mac hotkey is not uploaded');
  assert.equal(uploaded.windows, undefined, 'windows hotkey is not uploaded');
  await b.sync.round();
  assert.deepEqual(b.space('写方案').hotkey, { mac: null, windows: null }, 'other device gets no hotkey from cloud');
  // B renames the workspace; A syncs the rename and keeps its migrated local hotkey.
  b.change(spaces(all => ws.rename(all, b.space('写方案').id, '方案')));
  await b.sync.round(); await a.sync.round();
  assert.equal(a.space('方案').hotkey.mac, 'Control+Alt+1');
});

test('switching account mid-sync round does not apply stale data or advance base', async () => {
  const cloud = account(), a = await device(cloud);
  a.change(spaces(all => ws.create(all, '一', [box('x')])));
  await a.sync.round();
  // Simulate account switch turning sync off between sync_list and the post-round sync_state check.
  const orig = cloud.call;
  let calls = 0;
  cloud.call = async (method, args) => {
    const res = await orig(method, args);
    if (method === 'sync_list' && ++calls === 1) Object.assign(cloud.state, { enabled: false, status: 'off' });
    return res;
  };
  cloud.records.set('w-other', { name: '别的账号', order: 2 });
  assert.equal(await a.sync.round(), false);
  assert.equal(a.space('别的账号'), undefined, 'stale remote workspace not applied after sync went off');
  assert.equal(a.sync.account(), '', 'base cleared when sync went off mid-round');
});
