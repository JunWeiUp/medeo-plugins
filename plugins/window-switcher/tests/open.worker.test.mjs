// Opening the app of a container with files and addresses, and all of a workspace, against the scripted Medeo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desktop, sleep, until, win } from './desktop.mjs';

const F = (x, y = 40, width = 500, height = 400) => ({ x, y, width, height });
const box = (slot, app, title) => ({ id: `c${slot}`, slot, name: app, rules: [{ app, ids: [`id.${app}`], ...(title ? { title } : {}) }] });
const space = (id, name, ...containers) => ({ id, name, containers, hotkey: { mac: null, windows: null } });
const NOTES = win('n', 'Notes', 'n', { focused: true }), CODE = { id: '7', title: 'Code', path: '', bundle_id: 'id.Code' }, CHROME = { id: '8', title: 'Chrome', path: '', bundle_id: 'id.Chrome' };
const FOLDER = { id: 'f1', kind: 'folder', name: 'medeo' };
const STORE = {
  explained: true, containers: { version: 1, containers: [box(1, 'Chrome'), box(2, 'Code', 'medeo')] },
  workspaces: { version: 2, workspaces: [space('w1', 'Work', 'c1', 'c2')], extras: { c1: { urls: ['https://example.com/doc'] } } },
  files: { version: 2, files: { c2: [FOLDER] } },
  layouts: { version: 2, layouts: [{ displays: ['u1'], regions: { c2: { display: 'u1', area: [0, 0, 0.5, 1] } }, used: 1 }], current: null, paused: false, leave: [] },
};
const with_ = (more = {}) => ({ able: true, opens: true, apps: [CODE, CHROME], windows: [NOTES], storage: STORE, ...more });
const notices = desk => desk.seen.filter(m => m.type === 'show' && m.notice).map(m => m.notice);
const get = (desk, key) => desk.host.api.invoke('storage.get', { key });
const of = (desk, id) => desk.windows.find(w => w.id === id);
const panel = async desk => { desk.edge(); await until(() => desk.panel?.visible && desk.last('show')?.mode === 'edge', 'the panel'); };

test('the number of an empty container opens its app with what is attached, also when the app has other windows', async () => {
  await desktop(with_({ windows: [NOTES, win('o', 'Code', 'other')] }), async desk => {
    desk.onLaunch = async () => { desk.changed([win('x', 'Code', 'medeo', { frame: F(300) }), ...desk.windows]); };
    desk.tab('slot-2');
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([desk.opened, desk.activated(), of(desk, 'x').frame], [[{ id: '7', targets: ['f1'], activate: true }], ['x'], { x: 0, y: 40, width: 750, height: 940 }], 'and its window goes to its place');
  });
});

test('nothing attached: opened as ever', async () => {
  await desktop(with_({ storage: { ...STORE, files: null } }), async desk => {
    desk.onLaunch = async () => { desk.changed([win('x', 'Code', 'medeo'), NOTES]); };
    desk.tab('slot-2');
    await until(() => desk.activated().length, 'the switch');
    assert.equal(desk.opened, undefined);
  });
});

test('each thing that can go wrong has its own words', async t => {
  const said = async (options, expected, during = async () => {}) => desktop(with_(options), async desk => {
    desk.tab('slot-2');
    await during(desk);
    await until(() => notices(desk).at(-1)?.startsWith(expected), expected);
  });
  await said({ apps: [CHROME] }, 'container.not_installed Code');
  await said({ onLaunch: async () => { throw new Error('application_launch_failed'); } }, 'container.open_failed Code');
  await said({ openError: 'target_missing' }, 'container.target_missing');
  await said({ openError: 'target_refused' }, 'container.target_refused');
  await said({ openError: 'application_busy' }, 'container.busy Code');
  // The rest takes time: the clock is put forward once the app was asked for.
  let ahead = 0; const now = Date.now.bind(Date); t.mock.method(Date, 'now', () => now() + ahead);
  const later = async desk => { await until(() => desk.opened, 'the app to be asked'); await sleep(200); ahead += 61_000; };
  await said({}, 'container.no_window Code', later);
  await said({ onLaunch: async () => {} }, 'container.other_window Code', async desk => { await until(() => desk.opened, 'the app to be asked'); desk.changed([win('z', 'Code', 'something else'), NOTES]); await later(desk); });
});

test('a dialog that comes first is not the window that is waited for', async () => {
  await desktop(with_(), async desk => {
    desk.onLaunch = async () => { desk.changed([win('d', 'Code', 'medeo login', { role: 'dialog' }), NOTES]); };
    desk.tab('slot-2');
    await until(() => desk.opened, 'the app to be asked'); await sleep(400);
    assert.deepEqual(desk.activated(), []);
    desk.changed([win('x', 'Code', 'medeo'), ...desk.windows]);
    await until(() => desk.activated().length, 'the window');
    assert.deepEqual(desk.activated(), ['x']);
  });
});

test('files and addresses are chosen in a window of its own, which the system dialog does not close', async () => {
  await desktop(with_({ storage: { ...STORE, files: null } }), async desk => {
    await panel(desk);
    desk.say({ type: 'edit', container: 'c2' });
    await until(() => desk.last('show').edit?.container, 'the form');
    assert.deepEqual(desk.last('show').boxes.map(b => b.opens), [1, 0]);
    desk.say({ type: 'attach', container: 'c2' });
    await until(() => desk.other, 'the window');
    assert.deepEqual([desk.other.entry, !!desk.other.panel, !!desk.other.hide_on_blur], ['ui/targets.html', false, false]);
    desk.host.emitMessage({ type: 'hello-targets' });
    await until(() => desk.last('targets'), 'what is attached');
    assert.deepEqual(desk.last('targets').items, []);
    desk.host.emitMessage({ type: 'target-add', container: 'c2', target: { ...FOLDER, path: '/Users/me/medeo' } });
    desk.host.emitMessage({ type: 'target-add', container: 'c2', address: 'example.com/a' });
    await until(() => desk.last('targets').items.length === 2, 'both');
    assert.deepEqual(desk.last('targets').items, [{ kind: 'folder', name: 'medeo', target: 'f1' }, { kind: 'address', name: 'example.com/a', target: 'https://example.com/a' }]);
    desk.host.emitMessage({ type: 'target-add', container: 'c2', address: 'file:///etc/hosts' });
    await until(() => desk.last('targets').note === 'target.bad_address', 'the reason');
    assert.deepEqual([(await get(desk, 'files')).files, (await get(desk, 'workspaces')).extras.c2], [{ c2: [FOLDER] }, { urls: ['https://example.com/a'] }]);
    desk.host.emitMessage({ type: 'target-open', container: 'c2' });
    await until(() => desk.opened, 'a try');
    assert.deepEqual(desk.opened[0].targets, ['f1', 'https://example.com/a']);
    desk.host.emitMessage({ type: 'target-drop', container: 'c2', target: 'f1' });
    desk.host.emitMessage({ type: 'target-drop', container: 'c2', target: 'https://example.com/a' });
    await until(() => desk.last('targets').items.length === 0, 'both to go');
  });
});

test('a container that is removed takes along what was attached to it', async () => {
  await desktop(with_(), async desk => {
    await panel(desk);
    desk.say({ type: 'remove', container: 'c2' });
    await until(() => desk.last('show').boxes.length === 1, 'it to go');
    assert.deepEqual((await get(desk, 'files')).files, {});
  });
});

test('all of a workspace is opened without a change of the keyboard, put in place, and shown at the end', async () => {
  await desktop(with_(), async desk => {
    desk.onLaunch = async id => { await sleep(30); desk.changed([...desk.windows, id === '7' ? win('x', 'Code', 'medeo', { frame: F(300) }) : win('c', 'Chrome', 'doc')]); };
    await panel(desk);
    desk.say({ type: 'open-all', workspace: 'w1' });
    await until(() => desk.activated().length, 'the workspace');
    await sleep(50);
    assert.deepEqual(desk.opened, [{ id: '8', targets: ['https://example.com/doc'], activate: false }, { id: '7', targets: ['f1'], activate: false }]);
    assert.deepEqual([desk.activated().length, of(desk, 'x').frame.width, of(desk, 'n').parked], [1, 750, true]);
  });
  // One app is missing: the others come, and it is said which one.
  await desktop(with_({ apps: [CODE] }), async desk => {
    desk.onLaunch = async () => { desk.changed([...desk.windows, win('x', 'Code', 'medeo')]); };
    await panel(desk);
    desk.say({ type: 'open-all', workspace: 'w1' });
    await until(() => notices(desk).at(-1) === 'container.not_installed Chrome', 'the reason');
    assert.deepEqual(desk.activated(), ['x']);
  });
});

test('who goes elsewhere while a workspace opens is left there', async () => {
  await desktop(with_(), async desk => {
    await panel(desk);
    desk.say({ type: 'open-all', workspace: 'w1' });
    await until(() => desk.opened?.length === 2, 'both to be asked');
    await desk.host.launcherAct('n', 'switch');
    desk.changed([win('x', 'Code', 'medeo'), win('c', 'Chrome', 'doc'), NOTES]);
    await sleep(500);
    assert.deepEqual([desk.activated(), !!of(desk, 'n').parked], [['n'], false]);
  });
});

test('on a Medeo that cannot do it nothing can be attached, and what is stored is neither used nor touched', async () => {
  await desktop(with_({ opens: false, able: false }), async desk => {
    desk.onLaunch = async () => { desk.changed([win('x', 'Code', 'medeo'), NOTES]); };
    desk.tab('slot-2');
    await until(() => desk.activated().length, 'the switch');
    await panel(desk);
    assert.deepEqual(desk.last('show').boxes.map(b => b.opens), [undefined, undefined]);
    desk.say({ type: 'attach', container: 'c2' }); await sleep(50);
    assert.deepEqual([desk.other, await get(desk, 'files')], [undefined, STORE.files]);
  });
});
