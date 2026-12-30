// Finding by typing, apps on two systems, and workspaces, against the scripted Medeo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THREE, desktop, sleep, until, win } from './desktop.mjs';

const HELD = { x: 700, y: 400, modifiers: ['Alt'] };
const box = (slot, name, app, id = `id.${app}`) => ({ id: `c${slot}`, slot, name, rules: [{ app, ids: [id] }] });
const v1 = (...containers) => ({ version: 1, containers });
const space = (id, name, ...containers) => ({ id, name, containers, hotkey: { mac: null, windows: null } });
const v2 = (workspaces, extras = {}) => ({ version: 2, workspaces, extras });
const get = (desk, key) => desk.host.api.invoke('storage.get', { key });
const writes = desk => desk.calls.filter(([n]) => n === 'storage.set').map(([, a]) => a.key);
/** Whatever is open is closed first: the edge does nothing while something else is shown. */
const panel = async desk => { if (desk.panel?.visible) { desk.say({ type: 'cancel' }); await until(() => !desk.panel.visible, 'the way to be free'); } desk.edge(); await until(() => desk.panel?.visible && desk.last('show').mode === 'edge', 'the panel'); };
const drawn = show => show.boxes.map(b => `${b.slot} ${b.name}: ${show.rows.filter(r => r.box === b.id).map(r => r.id)}`);
const DESK = [win('n', 'Notes', 'n', { focused: true }), win('a', 'Chrome', 'Docs'), win('x', 'Code', 'worker.ts'), win('b', 'Chrome', 'Mail')];
/** Coming to the front changes the order, as on a real desktop. */
const live = desk => { desk.activate = async id => { await sleep(5); desk.windows = [{ ...desk.windows.find(w => w.id === id), focused: true }, ...desk.windows.filter(w => w.id !== id).map(w => ({ ...w, focused: false }))]; return { focused: true }; }; };

// ---------------------------------------------------------------- finding by typing
test('⌥Tab and a few letters: letting go leaves the list open, Return switches to what they find', async () => {
  await desktop({ pointer: HELD }, async desk => {
    desk.tab();
    await until(() => desk.panel?.visible, 'the list');
    const { y, height } = desk.panel.bounds;
    desk.say({ type: 'find', text: 'chr' });
    await until(() => desk.last('rows')?.rows.length === 2, 'the windows found');
    assert.deepEqual([desk.last('rows').rows.map(r => r.id), desk.last('rows').selected], [['a', 'c'], 'a']);
    assert.equal(desk.panel.bounds.y, y, 'the list does not jump while something is typed');
    desk.say({ type: 'move', by: 1 });
    await until(() => desk.last('select')?.selected === 'c', 'the next of them');
    desk.say({ type: 'find', text: '' });
    await until(() => desk.last('rows').rows.length === 3, 'all of them again');
    assert.deepEqual([desk.last('rows').selected, desk.panel.bounds.height], ['b', height]);
    desk.say({ type: 'find', text: 'chr' });
    desk.pointer = { ...HELD, modifiers: [] };
    await sleep(400);
    assert.deepEqual([desk.panel.visible, desk.activated()], [true, []], 'there is more to type');
    // The shortcut goes on through what was found, instead of opening anew.
    const { session } = desk.last('show');
    desk.tab();
    await until(() => desk.last('select')?.selected === 'c' && desk.last('rows').selected === 'a', 'the next of them');
    assert.equal(desk.last('show').session, session);
    desk.say({ type: 'find', text: 'mail' });
    desk.say({ type: 'commit' });
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual(desk.activated(), ['c']);
  });
});

test('nothing found: nothing is switched to', async () => {
  await desktop({}, async desk => {
    void desk.host.api.run('window-switcher.open');
    await until(() => desk.panel?.visible, 'the list');
    desk.say({ type: 'find', text: 'zzz' });
    await until(() => desk.last('rows')?.rows.length === 0, 'no window');
    desk.say({ type: 'commit' });
    await until(() => !desk.panel.visible, 'the list to close');
    assert.deepEqual([desk.activated(), writes(desk)], [[], []]);
  });
});

test('windows that change while something is typed are found or not by the same letters', async () => {
  await desktop({}, async desk => {
    void desk.host.api.run('window-switcher.open');
    await until(() => desk.panel?.visible, 'the list');
    desk.say({ type: 'find', text: 'chrome' });
    await until(() => desk.last('rows')?.rows.length === 2, 'the windows found');
    desk.changed([...THREE, win('d', 'Chrome', 'new'), win('e', 'Notes', 'new')]);
    await until(() => desk.last('rows').rows.length === 3, 'the new one');
    assert.deepEqual(desk.last('rows').rows.map(r => r.id), ['a', 'c', 'd']);
  });
});

test('the same letters lead to the same window the next time, also after a restart', async () => {
  let kept;
  const find = async (desk, choose) => {
    void desk.host.api.run('window-switcher.open');
    await until(() => desk.panel?.visible, 'the list');
    await sleep(30);
    const seen = desk.count('window_management.activate');
    desk.say({ type: 'find', text: 'ch' });
    await until(() => desk.last('rows')?.session === desk.last('show').session, 'the windows found');
    const { rows } = desk.last('rows');
    desk.say(choose ? { type: 'pick', id: choose } : { type: 'commit' });
    await until(() => desk.count('window_management.activate') > seen, 'the switch');
    await until(() => !desk.panel.visible, 'the list to close');
    return rows.map(r => r.id);
  };
  await desktop({ storage: { containers: v1(box(1, 'Web', 'Chrome')) } }, async desk => {
    assert.deepEqual(await find(desk, 'c'), ['a', 'c']);
    assert.deepEqual(await find(desk), ['c', 'a']);
    await until(async () => writes(desk).includes('choices'), 'it to be stored');
    await sleep(30);
    kept = { choices: await get(desk, 'choices'), containers: await get(desk, 'containers') };
    assert.deepEqual(await get(desk, 'containers.backup'), v1(box(1, 'Web', 'Chrome')));
    assert.ok(!/Mail|Docs/.test(JSON.stringify(kept.choices)), 'no title is stored');
  });
  await desktop({ storage: kept, windows: [win('1', 'Chrome', 'Docs', { focused: true }), win('2', 'Code', 'x'), win('3', 'Chrome', 'Mail')] }, async desk => assert.deepEqual(await find(desk), ['3', '1']));
  // What a later version wrote is not touched, and finding works without it.
  const later = { version: 3, anything: true };
  await desktop({ storage: { choices: later } }, async desk => { assert.deepEqual(await find(desk, 'c'), ['a', 'c']); await sleep(50); assert.deepEqual(await get(desk, 'choices'), later); });
});

// ---------------------------------------------------------------- apps on two systems
const WINDOWS_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0';
test('on Windows a container made on a Mac has WeChat in it, and opens it', async t => {
  t.mock.getter(navigator, 'userAgent', () => WINDOWS_AGENT);
  const wechat = win('w', 'WeChat', '产品群', { application_id: 'weixin-1a2b3c4d' });
  const storage = { containers: v1(box(1, '聊天', '微信', 'com.tencent.xinWeChat')) };
  await desktop({ windows: [win('n', 'Notes', 'n', { focused: true }), wechat], storage }, async desk => {
    desk.tab('slot-1');
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual(desk.activated(), ['w']);
  });
  await desktop({ windows: [win('n', 'Notes', 'n', { focused: true })], apps: [{ id: '3', title: 'Weixin', path: '', bundle_id: 'x', application_id: 'weixin-1a2b3c4d' }], storage }, async desk => {
    desk.onLaunch = async () => { desk.changed([...desk.windows, wechat]); };
    desk.tab('slot-1');
    await until(() => desk.activated().length, 'its window');
    assert.deepEqual(desk.activated(), ['w']);
  });
});

test('the user says that two names are one app', async () => {
  await desktop({ windows: [win('n', 'Notes', 'n', { focused: true }), win('s', 'My Shell', 'zsh')], storage: { containers: v1(box(1, 'Shell', 'Werkzeug', 'werkzeug-1a2b3c4d')) } }, async desk => {
    await panel(desk);
    assert.deepEqual(drawn(desk.last('show')), ['1 Shell: ']);
    desk.say({ type: 'edit', window: 's', names: true });
    await until(() => desk.last('show').edit?.app, 'the form');
    desk.say({ type: 'add-name', window: 's', name: 'Werkzeug' });
    await until(() => desk.last('show').edit?.own?.length === 1, 'it to be there');
    const [own] = desk.last('show').edit.own;
    assert.deepEqual(own.names, ['My Shell', 'Werkzeug']);
    assert.deepEqual((await get(desk, 'apps')).apps, [{ id: own.id, names: ['My Shell', 'Werkzeug'], mac: ['id.My Shell'], windows: [] }]);
    desk.say({ type: 'edit' });
    await until(() => !desk.last('show').edit, 'the list');
    assert.deepEqual(drawn(desk.last('show')), ['1 Shell: s']);
    desk.say({ type: 'edit', window: 's', names: true });
    await until(() => desk.last('show').edit?.app, 'the form again');
    desk.say({ type: 'drop-app', app: own.id });
    await until(() => desk.last('show').edit?.own?.length === 0, 'it to go');
  });
});

// ---------------------------------------------------------------- workspaces
test('without a workspace everything is as it was: nothing shown, no key taken, nothing new stored', async () => {
  const storage = { containers: v1(box(1, 'Web', 'Chrome')) };
  await desktop({ storage }, async desk => {
    await panel(desk);
    assert.deepEqual([desk.last('show').tabs, Object.keys(desk.last('show').boxes[0])], [[], ['id', 'slot', 'name', 'key', 'blocked', 'rules']]);
    desk.say({ type: 'edit', container: 'c1' });
    await until(() => desk.last('show').edit, 'the form');
    desk.say({ type: 'rename', container: 'c1', name: 'Browser' });
    desk.say({ type: 'edit' });
    await until(() => !desk.last('show').edit, 'the list');
    desk.say({ type: 'jump', slot: 1 });
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([desk.keys(), [...new Set(writes(desk))]], [{ 'slot-1': 'Control+1' }, ['containers']]);
    assert.deepEqual(await get(desk, 'containers'), v1({ ...box(1, 'Web', 'Chrome'), name: 'Browser' }), 'the form of version 1');
  });
});

test('saving what is there, going elsewhere, and coming back: the same windows', async () => {
  const before = v1({ ...box(2, 'Web', 'Chrome'), later: 'kept in the copy' });
  await desktop({ windows: DESK, storage: { containers: before } }, async desk => {
    live(desk);
    void desk.host.api.run('window-switcher.save-workspace');
    await until(() => desk.last('show')?.edit?.create, 'the form');
    const { create } = desk.last('show').edit;
    assert.deepEqual([create.name, create.boxes.map(b => `${b.slot} ${b.name}${b.fresh ? ' new' : ''}`), create.left], ['workspace.default', ['1 Notes new', '2 Web', '3 Code new'], []]);
    assert.deepEqual(writes(desk), [], 'nothing is stored before the user says so');
    desk.say({ type: 'create', name: 'Work', save: true });
    await until(() => desk.last('show').notice, 'the word that it is saved');
    assert.equal(desk.last('show').notice, 'workspace.saved');
    assert.deepEqual(writes(desk), ['containers.backup', 'containers', 'workspaces']);
    assert.deepEqual(await get(desk, 'containers.backup'), before);
    const { containers, version } = await get(desk, 'containers'), saved = await get(desk, 'workspaces');
    assert.deepEqual([version, containers.map(c => [c.slot, c.name])], [1, [[1, 'Notes'], [2, 'Web'], [3, 'Code']]]);
    assert.deepEqual([saved.version, saved.workspaces.length, saved.workspaces[0].name, saved.workspaces[0].hotkey], [2, 1, 'Work', { mac: null, windows: null }]);
    assert.deepEqual([...saved.workspaces[0].containers].sort(), containers.map(c => c.id).sort());
    // Another app comes to the front; back to the workspace.
    desk.changed([win('z', 'Mail', 'z', { focused: true }), ...desk.windows.map(w => ({ ...w, focused: false }))]);
    await panel(desk);
    assert.deepEqual(desk.last('show').tabs.map(t => [t.name, t.active]), [['Work', true]]);
    desk.say({ type: 'go', workspace: saved.workspaces[0].id });
    await until(() => desk.activated().length === 4 && desk.windows[0].id === 'n', 'all its windows');
    assert.deepEqual(desk.activated(), ['b', 'x', 'a', 'n'], 'back to front');
    assert.deepEqual(desk.windows.map(w => w.id), ['n', 'a', 'x', 'b', 'z']);
    assert.ok(!desk.calls.some(([n]) => /^window_management\.(hide|set_frame)/.test(n)), 'nothing is hidden or moved');
  });
});

const TWO = { containers: v1(box(1, 'Web', 'Chrome'), box(2, 'Dev', 'Code')), workspaces: v2([space('w1', 'Read', 'c1'), space('w2', 'Write', 'c2', 'gone')]) };
test('a workspace is chosen in the panel; its containers come first, and what is in none has a place', async () => {
  await desktop({ windows: DESK, storage: TWO }, async desk => {
    live(desk);
    await panel(desk);
    assert.deepEqual(desk.last('show').tabs.map(t => [t.id, t.name, t.active, t.key]), [['w1', 'Read', false, ''], ['w2', 'Write', false, '']]);
    desk.say({ type: 'go', workspace: 'w2' });
    await until(() => desk.activated().length === 1, 'the switch');
    assert.deepEqual(desk.activated(), ['x']);
    await panel(desk);
    assert.deepEqual(desk.last('show').tabs.map(t => t.active), [false, true]);
    desk.say({ type: 'go', workspace: 'w1' });
    await until(() => desk.activated().length === 3, 'the other one');
    assert.deepEqual(desk.activated().slice(1), ['b', 'a']);
  });
});

test('a workspace none of whose windows is open says so; one window that does not come does not stop the others', async () => {
  await desktop({ windows: [DESK[0]], storage: TWO }, async desk => {
    await panel(desk);
    desk.say({ type: 'go', workspace: 'w1' });
    await until(() => desk.last('show').notice, 'the reason');
    assert.deepEqual([desk.last('show').notice, desk.activated()], ['workspace.empty', []]);
  });
  await desktop({ windows: DESK, storage: TWO, activate: id => { if (id === 'b') throw new Error('application_busy'); return { focused: true }; } }, async desk => {
    await panel(desk);
    desk.say({ type: 'go', workspace: 'w1' });
    await until(() => desk.activated().length === 2, 'both');
    await sleep(60);
    assert.deepEqual([desk.activated(), desk.last('show').notice], [['b', 'a'], undefined]);
  });
});

test('who goes on to a window while a workspace is still coming forward is not called back', async () => {
  await desktop({ windows: DESK, storage: TWO, activate: async () => { await sleep(120); return { focused: true }; } }, async desk => {
    await panel(desk);
    desk.say({ type: 'go', workspace: 'w1' });
    await until(() => desk.activated().length === 1, 'the first of two');
    await desk.host.launcherAct('n', 'switch');
    await sleep(300);
    assert.deepEqual(desk.activated(), ['b', 'n']);
  });
});

test('a workspace is made empty, renamed, moved, filled, given a key and removed', async () => {
  await desktop({ windows: DESK, storage: TWO }, async desk => {
    live(desk);
    await panel(desk);
    desk.say({ type: 'edit', create: true });
    await until(() => desk.last('show').edit?.create, 'the form');
    desk.say({ type: 'create', name: 'Third', save: false });
    await until(() => desk.last('show').tabs.length === 3 && !desk.last('show').edit, 'the list');
    const { id } = desk.last('show').tabs[2];
    desk.say({ type: 'edit', workspace: id });
    await until(() => desk.last('show').edit?.workspace === id, 'the form');
    desk.say({ type: 'rename-workspace', workspace: id, name: 'Chat' });
    desk.say({ type: 'move-workspace', workspace: id, by: -1 });
    desk.say({ type: 'member', workspace: id, container: 'c1' });
    desk.say({ type: 'keys', workspace: id, keys: 'Control+Alt+3' });
    await until(() => desk.last('show').tabs[1].key, 'the key');
    assert.deepEqual(desk.last('show').tabs.map(t => [t.name, t.key, t.containers]), [['Read', '', ['c1']], ['Chat', '⌃⌥3', ['c1']], ['Write', '', ['c2', 'gone']]]);
    assert.deepEqual((await get(desk, 'workspaces')).workspaces[1], { id, name: 'Chat', containers: ['c1'], hotkey: { mac: 'Control+Alt+3', windows: null } });
    desk.tab(`ws-${id}`);
    await until(() => desk.activated().length === 2, 'its key');
    await panel(desk);
    desk.say({ type: 'remove-workspace', workspace: id });
    await until(() => desk.last('show').tabs.length === 2, 'it to go');
    assert.deepEqual([(await get(desk, 'containers')).containers.length, desk.registered()[`ws-${id}`]], [2, undefined], 'its container stays, its key goes');
  });
});

test('a container that holds one window: the others are set aside, or stand behind; its number stays in it', async () => {
  await desktop({ windows: DESK, storage: TWO }, async desk => {
    live(desk);
    await panel(desk);
    desk.say({ type: 'limit', container: 'c1', capacity: 1, overflow: 'stash' });
    await until(() => desk.last('show').boxes[0].capacity === 1, 'the limit');
    assert.deepEqual(desk.last('show').rows.map(r => [r.id, r.box]), [['n', undefined], ['a', 'c1'], ['x', 'c2'], ['b', 'stash']]);
    desk.say({ type: 'limit', container: 'c1', capacity: 1, overflow: 'stack' });
    await until(() => desk.last('show').boxes[0].overflow === 'stack', 'the other way');
    assert.deepEqual(desk.last('show').rows.filter(r => r.box === 'c1').map(r => [r.id, !!r.behind]), [['a', false], ['b', true]]);
    desk.say({ type: 'limit', container: 'c1', capacity: 1, overflow: 'stash' });
    desk.say({ type: 'stash', window: 'x' });
    await until(() => desk.last('show').rows.find(r => r.id === 'x').box === 'stash', 'one set aside by hand');
    desk.say({ type: 'out', window: 'x' });
    await until(() => desk.last('show').rows.find(r => r.id === 'x').box === 'c2', 'and back');
    desk.say({ type: 'remove', container: 'c1' });
    await until(() => desk.last('show').boxes.length === 1, 'the container to go');
    assert.deepEqual(await get(desk, 'workspaces'), v2([space('w1', 'Read'), space('w2', 'Write', 'c2', 'gone')]));
  });
});

test('written by a later version, or unreadable: containers alone, and not a byte of it is changed', async () => {
  for (const workspaces of [{ version: 3, workspaces: [{ id: 'w', name: 'Future' }] }, 'nonsense']) {
    await desktop({ windows: DESK, storage: { ...TWO, workspaces } }, async desk => {
      await panel(desk);
      assert.deepEqual([desk.last('show').tabs, drawn(desk.last('show'))], [[], ['1 Web: a,b', '2 Dev: x']]);
      desk.say({ type: 'create', name: 'X', save: true });
      desk.say({ type: 'limit', container: 'c1', capacity: 1, overflow: 'stash' });
      desk.say({ type: 'remove', container: 'c1' });
      await until(() => desk.last('show').boxes.length === 1, 'containers to work as ever');
      desk.say({ type: 'cancel' });
      void desk.host.api.run('window-switcher.save-workspace');
      await until(() => desk.last('show').notice, 'the reason');
      assert.equal(desk.last('show').notice, 'workspace.locked');
      assert.deepEqual([await get(desk, 'workspaces'), writes(desk)], [workspaces, ['containers']]);
    });
  }
});

test('a workspace that cannot be stored leaves the containers as they were', async () => {
  await desktop({ windows: DESK, storage: { containers: TWO.containers } }, async desk => {
    void desk.host.api.run('window-switcher.save-workspace');
    await until(() => desk.last('show')?.edit?.create, 'the form');
    desk.refuse = 'workspaces';
    desk.say({ type: 'create', name: 'X', save: true });
    await until(() => desk.last('show').notice === 'workspace.failed', 'the reason');
    assert.deepEqual([await get(desk, 'containers'), await get(desk, 'workspaces')], [TWO.containers, null]);
    desk.refuse = undefined;
    desk.tab('slot-3');
    await sleep(60);
    assert.deepEqual([desk.keys(), desk.activated()], [{ 'slot-1': 'Control+1', 'slot-2': 'Control+2' }, []]);
  });
});

test('all of it asks Medeo for nothing it could not do before', async () => {
  const known = ['app', 'capabilities.list', 'applications.launch', 'applications.list', 'applications.state', 'config.get', 'config.set', 'i18n.t', 'shortcuts.events', 'shortcuts.list', 'shortcuts.register', 'shortcuts.unregister', 'storage.get', 'storage.set',
    'window_management.activate', 'window_management.edge_events', 'window_management.edges', 'window_management.icons', 'window_management.list', 'window_management.pointer', 'window_management.screens', 'windows.hide', 'windows.open', 'windows.setBounds'];
  await desktop({ windows: DESK, storage: TWO }, async desk => {
    const invoke = desk.host.api.invoke, asked = new Set();
    desk.host.api.invoke = (method, args) => { asked.add(method); return invoke(method, args); };
    try {
      void desk.host.api.run('window-switcher.save-workspace');
      await until(() => desk.last('show')?.edit?.create, 'the form');
      desk.say({ type: 'create', name: 'X', save: true });
      await until(() => desk.last('show').notice, 'it to be saved');
      await panel(desk);
      desk.say({ type: 'limit', container: 'c1', capacity: 1, overflow: 'stash' });
      desk.say({ type: 'go', workspace: 'w1' });
      await until(() => desk.activated().length, 'the switch');
      void desk.host.api.run('window-switcher.open');
      await until(() => desk.last('show').mode === 'list' && !desk.last('show').notice && desk.panel.visible, 'the list');
      desk.say({ type: 'find', text: 'code' });
      desk.say({ type: 'commit' });
      await until(() => desk.activated().includes('x'), 'the window found');
      await sleep(60);
    } finally { desk.host.api.invoke = invoke; }
    assert.deepEqual([...asked].filter(m => !known.includes(m)), []);
  });
});
