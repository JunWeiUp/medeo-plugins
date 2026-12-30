// Areas, displays, hidden windows and windows that come back, against a scripted Medeo that can do all of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, desktop, sleep, until, win } from './desktop.mjs';

const F = (x, y = 40, width = 500, height = 400) => ({ x, y, width, height });
const box = (slot, app) => ({ id: `c${slot}`, slot, name: app, rules: [{ app, ids: [`id.${app}`] }] });
const space = (id, name, ...containers) => ({ id, name, containers, hotkey: { mac: null, windows: null } });
const TWO = { explained: true, containers: { version: 1, containers: [box(1, 'Chrome'), box(2, 'Code')] }, workspaces: { version: 2, workspaces: [space('w1', 'Read', 'c1'), space('w2', 'Write', 'c2')], extras: {} } };
const LAYOUT = { version: 2, layouts: [{ displays: ['u1'], regions: { c1: { display: 'u1', area: [0, 0, 0.5, 1] } }, used: 1 }], current: null, paused: false, leave: [] };
const DESK = [win('n', 'Notes', 'n', { focused: true, frame: F(700) }), win('a', 'Chrome', 'Docs', { frame: F(100) }), win('x', 'Code', 'worker.ts', { frame: F(300) }), win('m', 'Mail', 'inbox', { frame: F(600) })];
const HALF = { x: 0, y: 40, width: 750, height: 940 };
const get = (desk, key) => desk.host.api.invoke('storage.get', { key });
const panel = async desk => { if (desk.panel?.visible) { desk.say({ type: 'cancel' }); await until(() => !desk.panel.visible, 'the way to be free'); } desk.edge(); await until(() => desk.panel?.visible && desk.last('show').mode === 'edge', 'the panel'); };
const of = (desk, id) => desk.windows.find(w => w.id === id);
const hid = desk => desk.windows.filter(w => w.parked).map(w => w.id).sort();
const asked = desk => desk.calls.map(([n]) => n.replace('window_management.', '')).filter(n => ['set_frames', 'show', 'hide', 'activate'].includes(n));
const able = (storage, more = {}) => ({ able: true, windows: DESK, storage: { ...TWO, layouts: LAYOUT, ...storage }, ...more });
const live = desk => { desk.activate = async id => { desk.windows = [{ ...of(desk, id), parked: false, hidden: false, focused: true }, ...desk.windows.filter(w => w.id !== id).map(w => ({ ...w, focused: false }))]; desk.revision++; setTimeout(() => desk.ring('windows'), 5); return { focused: true }; }; };
const go = async (desk, workspace) => { const n = desk.activated().length; await panel(desk); desk.say({ type: 'go', workspace }); await until(() => desk.activated().length > n, 'the switch'); await sleep(40); };

test('a workspace comes with its windows in place and everything else hidden, with one change of the keyboard', async () => {
  await desktop(able(), async desk => {
    live(desk);
    await go(desk, 'w1');
    assert.deepEqual([asked(desk), of(desk, 'a').frame, hid(desk)], [['set_frames', 'hide', 'activate'], HALF, ['m', 'n', 'x']]);
    desk.calls.length = 0;
    await go(desk, 'w2');
    assert.deepEqual([asked(desk), hid(desk)], [['show', 'hide', 'activate'], ['a', 'm', 'n']]);
    await panel(desk);
    const show = desk.last('show');
    assert.deepEqual(show.tabs.map(t => t.active), [false, true]);
    assert.deepEqual(show.rows.filter(r => !r.box).map(r => [r.id, r.state]).sort(), [['m', 'parked'], ['n', 'parked']], 'what is in no container is listed, and hidden');
    assert.deepEqual(show.tools, { undo: true, restore: true, hidden: 3, paused: false });
    desk.say({ type: 'pick', id: 'n' });
    await until(() => of(desk, 'n').focused, 'a click to bring it back');
    assert.deepEqual(hid(desk), ['a', 'm']);
  });
});

test('undo, everything back, and all windows shown', async () => {
  await desktop(able(), async desk => {
    live(desk);
    await go(desk, 'w1'); await go(desk, 'w2'); await panel(desk);
    desk.say({ type: 'tool', do: 'undo' });
    await until(() => hid(desk).join() === 'm,n,x', 'the workspace before');
    await until(() => desk.last('show').tabs[0].active, 'the panel to say so');
    desk.say({ type: 'tool', do: 'show' });
    await until(() => !hid(desk).length, 'all of them');
    await until(() => desk.last('show').tabs.every(t => !t.active) && desk.last('show').tools.hidden === 0, 'no workspace');
    assert.deepEqual(of(desk, 'a').frame, HALF, 'where they are');
    desk.say({ type: 'tool', do: 'restore' });
    await until(() => of(desk, 'a').frame.x === 100, 'the place before');
    await until(() => desk.last('show').tools.restore === false, 'nothing left to restore');
  });
});

test('a place is chosen on a picture of the display; the windows go there at once', async () => {
  await desktop(able({ layouts: null }), async desk => {
    await panel(desk);
    desk.say({ type: 'edit', container: 'c2' });
    await until(() => desk.last('show').edit?.container, 'the container');
    desk.say({ type: 'edit', region: 'c2' });
    await until(() => desk.last('show').edit?.region, 'the picture');
    assert.deepEqual(desk.last('show').edit.region, { container: 'c2', displays: [{ key: 'u1', n: 1, width: 1500, height: 940 }], now: null, suggested: false, others: [] });
    desk.say({ type: 'region', container: 'c2', display: 'u1', area: [0.5, 0, 0.5, 1] });
    await until(() => desk.last('show').edit?.region?.now, 'the place');
    assert.deepEqual([of(desk, 'x').frame, (await get(desk, 'layouts')).layouts[0].regions], [{ x: 750, y: 40, width: 750, height: 940 }, { c2: { display: 'u1', area: [0.5, 0, 0.5, 1] } }]);
    desk.windows = desk.windows.map(w => w.id === 'x' ? { ...w, frame: F(0, 40, 1500, 470) } : w); desk.ring('windows');
    desk.say({ type: 'region-here', container: 'c2' });
    await until(() => desk.last('show').edit.region.now.area[2] === 1, 'where its window is');
    desk.smallest = 900;
    desk.say({ type: 'region', container: 'c2', display: 'u1', area: [0.5, 0, 0.5, 1] });
    await until(() => desk.last('show').edit.region.stubborn === 'Code', 'the word that it does not fit');
    assert.equal(of(desk, 'x').frame.x, 600, 'and it stays in view');
    desk.say({ type: 'region', container: 'c2', display: 'u1', area: [0, 0, 7, 1] });
    desk.say({ type: 'region', container: 'c2', display: 'u1', area: null });
    await until(() => !desk.last('show').edit.region.now, 'no place');
    assert.equal(desk.panel.visible, true);
  });
});

test('saving what is on screen keeps the places, and showing it again moves nothing', async () => {
  await desktop(able({ containers: null, workspaces: null, layouts: null }), async desk => {
    live(desk);
    void desk.host.api.run('window-switcher.save-workspace');
    await until(() => desk.last('show')?.edit?.create, 'the form');
    desk.say({ type: 'create', name: 'Now', save: true });
    await until(async () => desk.last('show').notice, 'it to be saved');
    await sleep(30);
    const { layouts: [layout], current } = await get(desk, 'layouts'), { workspaces: [saved] } = await get(desk, 'workspaces');
    assert.deepEqual([Object.keys(layout.regions).length, current], [4, saved.id]);
    desk.calls.length = 0;
    await go(desk, saved.id);
    assert.deepEqual(asked(desk), ['activate']);
  });
});

test('other displays: the windows go to their places, and a place nobody chose is said to be a suggestion', async () => {
  const beside = { ...SCREENS[0], id: '2', uuid: 'u2', primary: false, frame: { x: 1500, y: 0, width: 1000, height: 800 }, visible_frame: { x: 1500, y: 0, width: 1000, height: 800 } };
  const layouts = { ...LAYOUT, layouts: [{ displays: ['u1', 'u2'], regions: { c1: { display: 'u2', area: [0, 0, 1, 1] } }, used: 1 }] };
  await desktop(able({ layouts }, { screens: [...SCREENS, beside] }), async desk => {
    live(desk);
    await go(desk, 'w1');
    assert.equal(of(desk, 'a').frame.x, 1500);
    desk.screens = SCREENS; desk.ring('displays');
    await until(() => of(desk, 'a').frame.x === 0, 'the window on the display that is left');
    await until(() => desk.last('show').notice === 'region.suggested', 'the word about it');
    desk.say({ type: 'cancel' });
    const n = desk.count('window_management.set_frames');
    desk.ring('displays'); await sleep(60);
    assert.equal(desk.count('window_management.set_frames'), n, 'unlocking moves nothing');
  });
});

test('an app that is opened again puts its window back though no panel is open; paused it does not', async () => {
  for (const paused of [false, true]) await desktop(able({ layouts: { ...LAYOUT, paused } }), async desk => {
    live(desk);
    await go(desk, 'w1');
    desk.changed(desk.windows.filter(w => w.id !== 'a')); await sleep(400);
    desk.changed([win('a2', 'Chrome', 'Docs', { frame: F(222) }), ...desk.windows]);
    if (!paused) return until(() => of(desk, 'a2').frame.x === 0, 'its place');
    await sleep(1800);
    assert.equal(of(desk, 'a2').frame.x, 222);
  });
});

test('the user keeps an app for himself, or hides nothing at all', async () => {
  await desktop(able(), async desk => {
    live(desk); await panel(desk);
    desk.say({ type: 'edit', window: 'm' });
    await until(() => desk.last('show').edit?.window, 'the form');
    assert.equal(desk.last('show').edit.leave, false);
    desk.say({ type: 'leave-app', window: 'm', on: true });
    await until(() => desk.last('show').edit?.leave, 'it to be left alone');
    await go(desk, 'w1');
    assert.deepEqual(hid(desk), ['n', 'x']);
  });
  await desktop({ ...able(), config: { hide: 'off' } }, async desk => {
    live(desk); await go(desk, 'w1');
    assert.deepEqual([hid(desk), asked(desk), of(desk, 'a').frame], [[], ['set_frames', 'activate'], HALF]);
  });
});

test('the first time something is hidden it is said where it went', async () => {
  await desktop(able({ explained: undefined }), async desk => {
    live(desk); await go(desk, 'w1');
    await until(() => desk.last('show').notice === 'workspace.hidden', 'the word about it');
    assert.equal(await get(desk, 'explained'), true);
  });
});

test('on a Medeo that cannot do it there is no sign of it, and a workspace only comes to the front', async () => {
  await desktop({ windows: DESK, storage: { ...TWO, layouts: LAYOUT } }, async desk => {
    live(desk);
    await panel(desk);
    assert.equal(desk.last('show').tools, undefined);
    desk.say({ type: 'edit', region: 'c1' }); desk.say({ type: 'region', container: 'c1', display: 'u1', area: [0, 0, 1, 1] }); desk.say({ type: 'tool', do: 'undo' });
    desk.say({ type: 'edit', window: 'm' });
    await until(() => desk.last('show').edit?.window, 'the form');
    assert.equal(desk.last('show').edit.leave, undefined);
    await go(desk, 'w1');
    desk.ring('displays'); await sleep(50);
    assert.deepEqual([asked(desk), hid(desk), of(desk, 'a').frame, await get(desk, 'layouts')], [['activate'], [], F(100), LAYOUT]);
  });
});

test('no workspace: a Medeo that can do all of it is not asked for anything', async () => {
  await desktop({ able: true, windows: DESK, storage: { containers: TWO.containers } }, async desk => {
    const reads = desk.count('window_management.list');
    for (let i = 0; i < 10; i++) desk.changed([...DESK]);
    await sleep(500);
    assert.deepEqual([desk.count('window_management.list'), asked(desk)], [reads, []]);
    await panel(desk);
    assert.equal(desk.last('show').tools, undefined);
    desk.say({ type: 'put', window: 'n', slot: 3 });
    await until(() => desk.last('show').boxes.length === 3, 'a window put somewhere by hand');
    await sleep(3400);
    assert.deepEqual(desk.calls.filter(([n]) => n === 'storage.set').map(([, a]) => a.key), ['containers'], 'nothing is remembered of windows');
  });
});
