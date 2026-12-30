// The worker against a scripted Medeo: what it shows, when it goes away, and what it switches to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, THREE, desktop, sleep, until, win } from './desktop.mjs';

test('the panel slides out at the edge without the keyboard, and a click switches to exactly that window', async () => {
  await desktop({}, async desk => {
    assert.deepEqual(desk.calls.find(([n]) => n === 'window_management.edges')[1], { edges: ['left'], delay_ms: 120 });
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    assert.deepEqual([desk.panel.focusable, desk.panel.panel, desk.panel.transparent, desk.panel.bounds.x], [false, true, true, 0]);
    const show = desk.last('show');
    assert.deepEqual([show.mode, show.selected, show.rows.map(r => r.id)], ['edge', null, ['a', 'b', 'c']]);
    desk.say({ type: 'pick', id: 'c' });
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual(desk.activated(), ['c']);
    assert.equal(desk.panel.visible, false);
  });
});

test('the panel goes when the pointer has left it, and stays while it only strays for a moment', async () => {
  await desktop({}, async desk => {
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    desk.say({ type: 'leave' }); // back on the panel before it is checked
    await sleep(330);
    assert.equal(desk.panel.visible, true);
    desk.pointer = { x: 900, y: 500, modifiers: [] };
    desk.say({ type: 'leave' });
    await until(() => !desk.panel.visible, 'the panel to go');
    assert.equal(desk.last('close').slide, true);
    assert.deepEqual(desk.activated(), []);
  });
});

test('a pointer that was gone before the panel came does not leave it behind', async () => {
  await desktop({ pointer: { x: 900, y: 500, modifiers: [] } }, async desk => {
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    await until(() => !desk.panel.visible, 'the panel to go by itself'); // the page never saw a pointer
  });
});

test('on Windows, which keeps Alt+Tab for itself, the key is the one above Tab', async t => {
  const chords = desk => desk.calls.filter(([n]) => n === 'shortcuts.register').map(([, a]) => a.accelerator);
  await desktop({}, desk => assert.deepEqual(chords(desk), ['Alt+Tab', 'Alt+Shift+Tab']));
  t.mock.getter(navigator, 'userAgent', () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0');
  await desktop({}, desk => assert.deepEqual(chords(desk), ['Alt+`', 'Alt+Shift+`']));
});

test('a tap of ⌥Tab goes to the previous window without showing a list', async () => {
  await desktop({}, async desk => {
    desk.tab();
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual(desk.activated(), ['b']);
    assert.equal(desk.panel, undefined);
  });
});

test('two quick taps go to the window before and back again', async () => {
  // The switch takes a moment, and only then is the order of the windows a new one.
  const order = id => { const [first] = THREE.filter(w => w.id === id); return [{ ...first, focused: true }, ...THREE.filter(w => w.id !== id).map(w => ({ ...w, focused: false }))]; };
  await desktop({ activate: undefined }, async desk => {
    desk.activate = async id => { await sleep(80); desk.windows = order(id); desk.revision++; return { focused: true }; };
    desk.tab();
    await until(() => desk.activated().length === 1, 'the first switch');
    desk.tab();
    await until(() => desk.activated().length === 2, 'the second switch');
    assert.deepEqual(desk.activated(), ['b', 'a']);
  });
});

test('a tap while the list is already being read waits for that list', async () => {
  await desktop({}, async desk => {
    desk.slow = 60;
    desk.changed([win('c', 'Chrome', 'Mail', { focused: true }), THREE[0], THREE[1]].map((w, i) => ({ ...w, focused: i === 0 })));
    void desk.host.launcherSearch('mail');
    await sleep(20);
    desk.tab();
    await until(() => desk.activated().length === 1, 'the switch');
    assert.deepEqual(desk.activated(), ['a'], 'by the new order, in which c is the window in use');
  });
});

test('the list opens on the display the pointer is on, not where the window in use is', async () => {
  const display = (id, x, width) => ({ ...SCREENS[0], id, uuid: id, primary: id === '1', frame: { x, y: 0, width, height: 900 }, visible_frame: { x, y: 30, width, height: 870 } });
  const screens = [display('1', 0, 1500), display('2', 1500, 1900), display('4', -2560, 2560)];
  // The window in use is on display 1 throughout.
  for (const [x, id] of [[700, '1'], [2400, '2'], [-900, '4'], [1500, '2'], [-0.5, '4']]) {
    const display = screens.find(s => s.id === id).frame;
    const inside = b => b.x >= display.x && b.x + b.width <= display.x + display.width;
    await desktop({ screens, pointer: { x, y: 400, modifiers: ['Alt'] } }, async desk => {
      for (const open of [() => desk.tab(), () => desk.host.api.run('window-switcher.open')]) {
        void open();
        await until(() => desk.panel?.visible, 'the list');
        assert.ok(inside(desk.panel.bounds), `${open}, pointer at ${x}: ${JSON.stringify(desk.panel.bounds)}`);
        // The rows say which windows are elsewhere, seen from this display.
        assert.equal(desk.last('show').rows.every(r => (r.screen === 0) === (id === '1')), true);
        desk.say({ type: 'cancel' });
        await until(() => !desk.panel.visible, 'Esc');
      }
    });
  }
});

test('a switch that another one overtakes is no failure', async () => {
  await desktop({ activate: () => { throw new Error('superseded'); } }, async desk => {
    desk.tab();
    await until(() => desk.activated().length === 1, 'the switch');
    await sleep(80);
    assert.equal(desk.panel, undefined);
    assert.deepEqual(await desk.host.launcherAct('b', 'switch'), { close: true });
  });
});

test('⌥Tab while a failure is still explained starts over', async () => {
  let fail = true;
  await desktop({ activate: () => { if (fail) throw new Error('application_busy'); return { focused: true }; } }, async desk => {
    desk.tab();
    await until(() => desk.last('show')?.notice, 'the reason');
    fail = false;
    desk.tab();
    await until(() => desk.activated().length === 2, 'the next switch');
    assert.equal(desk.panel.visible, false);
  });
});

test('⌥Tab held: each press moves on, letting go switches once', async () => {
  await desktop({ pointer: { x: 700, y: 400, modifiers: ['Alt'] } }, async desk => {
    desk.tab();
    await until(() => desk.panel?.visible, 'the list');
    assert.equal(desk.panel.focusable, true, 'arrows and Esc belong to the list while it is open');
    assert.deepEqual([desk.last('show').mode, desk.last('show').selected], ['switch', 'b']);
    desk.tab();
    await until(() => desk.last('select')?.selected === 'c', 'the next window');
    desk.tab();
    await until(() => desk.last('select')?.selected === 'a', 'around the end');
    desk.tab('previous');
    await until(() => desk.last('select')?.selected === 'c', 'back');
    desk.say({ type: 'move', by: -1 });
    await until(() => desk.last('select')?.selected === 'b', 'arrow up');
    // The page hears the key and the worker finds it released at the same time.
    desk.pointer = { ...desk.pointer, modifiers: [] };
    desk.say({ type: 'commit' });
    await sleep(300);
    assert.deepEqual(desk.activated(), ['b']);
    assert.equal(desk.panel.visible, false);
  });
});

test('presses that come while the list is still opening count', async () => {
  await desktop({ pointer: { x: 700, y: 400, modifiers: ['Alt'] } }, async desk => {
    desk.tab(); desk.tab();
    await until(() => desk.panel?.visible, 'the list');
    assert.equal(desk.last('select')?.selected ?? desk.last('show').selected, 'c');
  });
});

test('Esc leaves everything as it was', async () => {
  await desktop({ pointer: { x: 700, y: 400, modifiers: ['Alt'] } }, async desk => {
    desk.tab();
    await until(() => desk.panel?.visible, 'the list');
    desk.say({ type: 'cancel' });
    await until(() => !desk.panel.visible, 'the list to close');
    await sleep(200);
    assert.deepEqual(desk.activated(), []);
  });
});

test('windows that open and close while the list is up do not move the others', async () => {
  await desktop({}, async desk => {
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    const before = desk.panel.bounds;
    desk.changed([win('n', 'Notes', 'new', { focused: true }), win('c', 'Chrome', 'Mail'), win('a', 'Chrome', 'Docs')]);
    await until(() => desk.last('rows'), 'the update');
    assert.deepEqual(desk.last('rows').rows.map(r => r.id), ['a', 'c', 'n']);
    assert.equal(desk.panel.bounds.y, before.y);
    // A message about the window that is gone does nothing.
    desk.say({ type: 'pick', id: 'b' });
    await sleep(50);
    assert.deepEqual(desk.activated(), []);
  });
});

test('started before Medeo knows the windows, it still has the icons ready for the first panel', async () => {
  await desktop({ state: 'starting', windows: [] }, async desk => {
    assert.equal(desk.count('window_management.icons'), 0);
    desk.state = 'ready';
    desk.changed(THREE);
    await until(() => desk.count('window_management.icons') === 1, 'the icons');
    const reads = desk.count('window_management.list');
    desk.changed([...THREE].reverse());
    await sleep(80);
    assert.equal(desk.count('window_management.list'), reads, 'and that once');
  });
});

test('hidden, it reads nothing however much the windows change', async () => {
  await desktop({}, async desk => {
    const reads = desk.count('window_management.list');
    for (let i = 0; i < 20; i++) desk.changed([...THREE]);
    await sleep(60);
    assert.equal(desk.count('window_management.list'), reads);
  });
});

test('a switch that fails says why, and never tries another window', async () => {
  await desktop({ activate: () => { throw new Error('application_busy'); } }, async desk => {
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    desk.say({ type: 'pick', id: 'b' });
    await until(() => desk.last('show')?.notice, 'the reason');
    assert.equal(desk.last('show').notice, 'error.application_busy');
    assert.deepEqual([desk.activated(), desk.panel.visible, desk.panel.focusable], [['b'], true, false]);
    await until(() => !desk.panel.visible, 'the reason to go');
  });
});

test('without Accessibility the edge stays quiet, the shortcut explains, and allowing it fills the list', async () => {
  await desktop({ state: 'denied', pointer: { x: 700, y: 400, modifiers: ['Alt'] } }, async desk => {
    desk.edge();
    await sleep(80);
    assert.equal(desk.panel, undefined);
    desk.tab();
    await until(() => desk.panel?.visible, 'the explanation');
    assert.deepEqual([desk.last('show').state, desk.last('show').mode], ['denied', 'list']);
    desk.state = 'ready';
    desk.changed(THREE);
    await until(() => desk.last('show').state === 'ready', 'the windows');
    assert.equal(desk.last('show').rows.length, 3);
  });
});

test('the launcher finds a window by title and switches to it', async () => {
  await desktop({}, async desk => {
    assert.deepEqual(await desk.host.launcherSearch(''), []);
    const [found, ...rest] = await desk.host.launcherSearch('worker');
    assert.deepEqual([found.id, found.title, found.subtitle, found.icon, rest.length], ['b', 'worker.ts', 'Code', { file: '/Applications/Code.app' }, 0]);
    assert.deepEqual(await desk.host.launcherAct('b', 'switch'), { close: true });
    assert.deepEqual(desk.activated(), ['b']);
    desk.activate = () => { throw new Error('resource_missing'); };
    assert.deepEqual(await desk.host.launcherAct('b', 'switch'), { toast: 'error.resource_missing', refresh: true });
  });
});

test('the settings turn the edge and the shortcut off at once', async () => {
  await desktop({}, async desk => {
    assert.equal(desk.count('shortcuts.register'), 2);
    await desk.host.api.invoke('config.set', { key: 'shortcut', value: false });
    await desk.host.api.invoke('config.set', { key: 'edge', value: false });
    await until(() => desk.count('shortcuts.unregister') >= 2 && desk.calls.filter(([n]) => n === 'window_management.edges').at(-1)[1].edges.length === 0, 'both to stop');
    desk.edge();
    await sleep(60);
    assert.equal(desk.panel, undefined);
  });
});

// ---------------------------------------------------------------- containers
const box = (slot, name, app, title) => ({ id: `c${slot}`, slot, name, rules: app ? [{ app, ids: [`id.${app}`], ...(title ? { title } : {}) }] : [] });
const kept = (...containers) => ({ storage: { containers: { version: 1, containers } } });
const stored = async desk => (await desk.host.api.invoke('storage.get', { key: 'containers' }))?.containers;
const open = async desk => { desk.edge(); await until(() => desk.panel?.visible && desk.last('show'), 'the panel'); };
/** What the panel shows, as `number name: windows`. */
const drawn = show => show.boxes.map(b => `${b.slot} ${b.name}: ${show.rows.filter(r => r.box === b.id).map(r => r.id)}`);

test('without containers nothing is different: no number is taken', async () => {
  await desktop({}, async desk => {
    assert.deepEqual(desk.keys(), {});
    await open(desk);
    assert.deepEqual(desk.last('show').boxes, []);
  });
});

test('a number switches to its container, and pressed again goes through its windows', async () => {
  await desktop({ windows: [win('n', 'Notes', 'n', { focused: true }), win('a', 'Chrome', '1'), win('b', 'Chrome', '2'), win('d', 'Code', 'x')], ...kept(box(1, 'Web', 'Chrome'), box(3, 'Dev', 'Code')) }, async desk => {
    desk.activate = async id => { await sleep(20); desk.windows = [{ ...desk.windows.find(w => w.id === id), focused: true }, ...desk.windows.filter(w => w.id !== id).map(w => ({ ...w, focused: false }))]; return { focused: true }; };
    await until(() => Object.keys(desk.keys()).length === 2, 'the keys');
    assert.deepEqual(desk.keys(), { 'slot-1': 'Control+1', 'slot-3': 'Control+3' });
    desk.tab('slot-1'); desk.tab('slot-1');
    await until(() => desk.activated().length === 2, 'both presses');
    desk.tab('slot-1');
    await until(() => desk.activated().length === 3, 'the third press');
    desk.tab('slot-3');
    await until(() => desk.activated().length === 4, 'the other container');
    assert.deepEqual(desk.activated(), ['a', 'b', 'a', 'd']);
    assert.equal(desk.panel, undefined, 'no list flashes by');
    desk.tab('slot-3');
    await sleep(80);
    assert.deepEqual([desk.activated().length, desk.panel], [4, undefined], 'its only window has the focus already');
  });
});

test('a new window goes into its container without anybody doing anything', async () => {
  await desktop({ windows: [win('n', 'Notes', 'n', { focused: true })], ...kept(box(2, 'medeo', 'Code', 'medeo')) }, async desk => {
    desk.tab('slot-2');
    await until(() => desk.last('show')?.notice, 'the reason');
    assert.equal(desk.last('show').notice, 'container.empty');
    assert.equal(desk.panel.focusable, false);
    desk.changed([...desk.windows, win('x', 'Code', 'other'), win('y', 'Code', 'a.ts — medeo')]);
    desk.tab('slot-2');
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual(desk.activated(), ['y']);
  });
});

test('putting a window into a container: the panel takes the keyboard and stays, then shows it there', async () => {
  await desktop({}, async desk => {
    await open(desk);
    desk.say({ type: 'edit', window: 'b' });
    await until(() => desk.last('show').edit, 'the form');
    assert.deepEqual([desk.last('show').edit.title, desk.last('show').edit.slot, desk.panel.focusable], ['worker.ts', 0, true]);
    desk.pointer = { x: 900, y: 500, modifiers: [] };
    desk.say({ type: 'leave' });
    desk.changed([...THREE]);
    await sleep(800);
    assert.equal(desk.panel.visible, true, 'the pointer may leave while something is typed');
    assert.equal(desk.last('rows'), undefined, 'and nothing is drawn over it');
    desk.pointer = { x: 10, y: 500, modifiers: [] };
    desk.say({ type: 'put', window: 'b', slot: 2 });
    await until(() => !desk.last('show').edit, 'the list');
    assert.deepEqual([drawn(desk.last('show')), desk.panel.focusable], [['2 Code: b'], false]);
    assert.deepEqual(desk.last('show').boxes[0], { id: desk.last('show').boxes[0].id, slot: 2, name: 'Code', key: '⌃2', blocked: false, rules: [{ app: 'Code' }] });
    assert.deepEqual(desk.keys(), { 'slot-2': 'Control+2' });
    assert.deepEqual((await stored(desk)).map(({ slot, name, rules }) => ({ slot, name, rules })), [{ slot: 2, name: 'Code', rules: [{ app: 'Code', ids: ['id.Code'] }] }]);
    // Only one of an app's windows, by its title.
    desk.say({ type: 'put', window: 'c', slot: 5, title: 'Mail' });
    await until(() => desk.last('show').boxes.length === 2, 'the second one');
    assert.deepEqual(drawn(desk.last('show')), ['2 Code: b', '5 Mail: c']);
    assert.ok(!JSON.stringify(await stored(desk)).includes('worker.ts'), 'no title is stored that was not asked for');
    desk.say({ type: 'out', window: 'b' });
    await until(() => drawn(desk.last('show'))[0] === '2 Code: ', 'it to be out');
    assert.deepEqual((await stored(desk))[0].rules, []);
  });
});

test('a container is renamed, gets another number and goes, and its key with it', async () => {
  await desktop(kept(box(1, 'Web', 'Chrome'), box(2, 'Dev', 'Code')), async desk => {
    await open(desk);
    desk.say({ type: 'edit', container: 'c1' });
    await until(() => desk.last('show').edit?.container === 'c1', 'the form');
    const top = desk.panel.bounds.y;
    desk.say({ type: 'rename', container: 'c1', name: 'Browser' });
    desk.say({ type: 'renumber', container: 'c1', slot: 2 });
    await until(() => desk.last('show').boxes[0].name === 'Dev', 'the numbers to change places');
    assert.deepEqual(drawn(desk.last('show')), ['1 Dev: b', '2 Browser: a,c']);
    desk.say({ type: 'drop-rule', container: 'c1', index: 0 });
    await until(() => !desk.last('show').boxes[1].rules.length, 'the rule to go');
    assert.equal(desk.panel.bounds.y, top, 'the form stays where it is');
    desk.say({ type: 'renumber', container: 'c1', slot: 7 });
    await until(() => desk.keys()['slot-7'], 'the new key');
    assert.deepEqual(desk.keys(), { 'slot-1': 'Control+1', 'slot-7': 'Control+7' });
    // Back right after typing: the list has the new name.
    desk.say({ type: 'rename', container: 'c1', name: 'Sites' });
    desk.say({ type: 'edit' });
    await until(() => !desk.last('show').edit, 'the list');
    assert.deepEqual(desk.last('show').boxes.map(b => b.name), ['Dev', 'Sites']);
    desk.say({ type: 'remove', container: 'c1' });
    await until(() => desk.last('show').boxes.length === 1, 'it to go');
    assert.deepEqual([desk.keys(), (await stored(desk)).map(c => c.name)], [{ 'slot-1': 'Control+1' }, ['Dev']]);
  });
});

test('a click on the name of a container does what its key does', async () => {
  await desktop(kept(box(4, 'Dev', 'Code')), async desk => {
    await open(desk);
    desk.say({ type: 'jump', slot: 4 });
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([desk.activated(), desk.panel.visible], [['b'], false]);
  });
});

test('the keys follow the setting; one that somebody else has says so', async t => {
  await desktop({ ...kept(box(1, 'Web', 'Chrome'), box(2, 'Dev', 'Code')), taken: ['Control+2'] }, async desk => {
    await until(() => desk.keys()['slot-1'], 'the keys');
    await open(desk);
    assert.deepEqual(desk.last('show').boxes.map(b => [b.key, b.blocked]), [['⌃1', false], ['⌃2', true]]);
    await desk.host.api.invoke('config.set', { key: 'numbers', value: 'control_alt' });
    await until(() => desk.keys()['slot-2'], 'the other keys');
    assert.deepEqual(desk.keys(), { 'slot-1': 'Control+Alt+1', 'slot-2': 'Control+Alt+2' });
    await desk.host.api.invoke('config.set', { key: 'numbers', value: 'off' });
    await until(() => !desk.keys()['slot-2'] && !desk.keys()['slot-1'], 'no keys');
  });
  t.mock.getter(navigator, 'userAgent', () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0');
  await desktop(kept(box(1, 'Web', 'Chrome')), async desk => {
    await until(() => desk.keys()['slot-1'], 'the key');
    assert.deepEqual(desk.keys(), { 'slot-1': 'Alt+1' });
  });
});

test('a change that cannot be stored does not pretend to have worked', async () => {
  await desktop(kept(box(1, 'Web', 'Chrome')), async desk => {
    await open(desk);
    const invoke = desk.host.api.invoke;
    desk.host.api.invoke = (method, args) => method === 'storage.set' ? Promise.reject(new Error('storage_quota')) : invoke(method, args);
    try {
      desk.say({ type: 'put', window: 'b', slot: 2 });
      await until(() => desk.last('show').notice === 'container.failed', 'the reason');
    } finally { desk.host.api.invoke = invoke; }
    assert.deepEqual([(await stored(desk)).map(c => c.slot), desk.keys()], [[1], { 'slot-1': 'Control+1' }]);
  });
});

// ---------------------------------------------------------------- opening the app of an empty container
const CODE = { id: '7', title: 'Code', path: '/Applications/Code.app', bundle_id: 'id.Code' };
const NOTES = [win('n', 'Notes', 'n', { focused: true })];
const launches = desk => desk.calls.filter(([n]) => n === 'applications.launch').map(([, a]) => a.id);
const notices = desk => desk.seen.filter(m => m.type === 'show' && m.notice).map(m => m.notice);

test('the number of an empty container opens its app and goes to the window when it comes', async () => {
  await desktop({ windows: NOTES, apps: [CODE], ...kept(box(2, 'Dev', 'Code')) }, async desk => {
    desk.onLaunch = async () => { setTimeout(() => desk.changed([...NOTES, win('x', 'Code', 'new')]), 400); };
    desk.tab('slot-2');
    await until(() => desk.last('show')?.notice, 'the word that it is opening');
    desk.tab('slot-2'); desk.tab('slot-2'); // impatient
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([desk.activated(), launches(desk), notices(desk), desk.panel.visible], [['x'], ['7'], ['container.opening Code'], false]);
  });
});

test('an app that comes forward by itself is left as it is, and its number works at once again', async () => {
  await desktop({ windows: NOTES, apps: [CODE], ...kept(box(2, 'Dev', 'Code')) }, async desk => {
    desk.onLaunch = async () => { desk.changed([win('x', 'Code', 'new', { focused: true }), { ...NOTES[0], focused: false }]); };
    desk.tab('slot-2');
    await until(() => launches(desk).length, 'the launch');
    await sleep(400);
    assert.deepEqual([desk.activated(), !!desk.panel?.visible], [[], false], 'and no notice is left behind');
    desk.changed(NOTES);
    desk.tab('slot-2');
    await until(() => launches(desk).length === 2, 'opening it again');
  });
});

test('who has gone elsewhere meanwhile is not called back', async () => {
  await desktop({ windows: [...NOTES, win('c', 'Chrome', 'Mail')], apps: [CODE], ...kept(box(2, 'Dev', 'Code'), box(3, 'Web', 'Chrome')) }, async desk => {
    desk.tab('slot-2');
    await until(() => launches(desk).length, 'the launch');
    desk.tab('slot-3');
    await until(() => desk.activated().length, 'the other container');
    desk.changed([win('c', 'Chrome', 'Mail', { focused: true }), win('x', 'Code', 'new')]);
    await sleep(400);
    assert.deepEqual(desk.activated(), ['c']);
  });
  // The same with the mouse: another window has the focus when the app is ready.
  await desktop({ windows: [...NOTES, win('c', 'Chrome', 'Mail')], apps: [CODE], ...kept(box(2, 'Dev', 'Code')) }, async desk => {
    desk.tab('slot-2');
    await until(() => launches(desk).length, 'the launch');
    desk.changed([win('c', 'Chrome', 'Mail', { focused: true }), win('x', 'Code', 'new')]);
    await sleep(400);
    assert.deepEqual(desk.activated(), []);
  });
});

test('what went wrong with opening is said, and nothing is opened that would not help', async () => {
  const run = (options, check) => desktop({ windows: NOTES, ...kept(box(2, 'Dev', 'Code')), ...options }, async desk => { desk.tab('slot-2'); await check(desk); });
  await run({ apps: [] }, async desk => { await until(() => notices(desk).length, 'the reason'); assert.deepEqual([notices(desk), launches(desk)], [['container.not_installed Code'], []]); });
  await run({ apps: [CODE], onLaunch: async () => { throw new Error('application_launch_failed'); } }, async desk => { await until(() => notices(desk).at(-1) === 'container.open_failed Code', 'the reason'); assert.deepEqual(launches(desk), ['7']); });
  await run({ apps: undefined }, async desk => { await until(() => notices(desk).length, 'the reason'); assert.deepEqual(notices(desk), ['container.empty']); });
  await run({ apps: [CODE], windows: [...NOTES, win('o', 'Code', 'other')], ...kept(box(2, 'Dev', 'Code', 'medeo')) }, async desk => { await until(() => notices(desk).length, 'the reason'); assert.deepEqual([notices(desk), launches(desk)], [['container.empty'], []]); });
});

test('an app that was updated since the list was read is found with a new list', async () => {
  await desktop({ windows: NOTES, apps: [CODE], appsLater: [{ ...CODE, id: '8' }], ...kept(box(2, 'Dev', 'Code')) }, async desk => {
    desk.onLaunch = async id => { if (id === '7') throw new Error('application_changed'); desk.changed([...NOTES, win('x', 'Code', 'new')]); };
    desk.tab('slot-2');
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([launches(desk), desk.activated()], [['7', '8'], ['x']]);
  });
});

test('an app that was removed since the list was read is said to be missing, though it was about to be opened', async () => {
  await desktop({ windows: NOTES, apps: [CODE], appsLater: [], ...kept(box(2, 'Dev', 'Code')) }, async desk => {
    desk.onLaunch = async () => { await sleep(150); throw new Error('application_changed'); };
    desk.tab('slot-2');
    await until(() => notices(desk).at(-1) === 'container.not_installed Code', 'the reason');
    assert.deepEqual([notices(desk)[0], launches(desk)], ['container.opening Code', ['7']]);
    await sleep(100);
    assert.equal(desk.panel.visible, true, 'and it is there to be read');
  });
});

test('on Windows the window the user was in gets the keyboard back after a form, on macOS it never lost it', async t => {
  const edit = async desk => {
    await open(desk);
    desk.say({ type: 'edit', window: 'b' });
    await until(() => desk.last('show').edit, 'the form');
    assert.deepEqual(desk.activated(), []);
    desk.say({ type: 'put', window: 'b', slot: 2 });
    await until(() => !desk.last('show').edit, 'the list');
    await sleep(60);
    assert.equal(desk.panel.visible, true, 'the list is still there to be seen');
    return desk.activated();
  };
  await desktop({}, async desk => assert.deepEqual(await edit(desk), []));
  t.mock.getter(navigator, 'userAgent', () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0');
  await desktop({}, async desk => assert.deepEqual(await edit(desk), ['a']));
});

test('a command can ask for the side panel beside a window: it has the keyboard and stays when the pointer is elsewhere', async () => {
  const beside = { x: 100, y: 60, width: 900, height: 700 };
  await desktop({ pointer: { x: 20, y: 90, modifiers: [] }, ...kept({ id: 'box', slot: 1, name: 'Work', rules: [{ app: 'Chrome', ids: ['id.Chrome'] }] }) }, async desk => {
    const run = () => desk.host.api.run('window-switcher.open', { beside });
    assert.deepEqual(await run(), { ok: true });
    const show = desk.last('show');
    assert.deepEqual([show.mode, show.side, show.stays, show.selected, show.boxes.map(b => b.name)], ['edge', 'left', true, null, ['Work']]);
    assert.deepEqual([desk.panel.bounds.x, desk.panel.focusable, desk.panel.hide_on_blur], [1000, true, true]);
    desk.say({ type: 'leave' });
    await sleep(900);
    assert.equal(desk.panel.visible, true, 'the pointer was never on it');
    // The keys go through the lines as they are drawn: the container first, then the rest.
    const chosen = [];
    for (const by of [1, 1, 1, 1, -1]) { desk.say({ type: 'move', by }); await sleep(5); chosen.push(desk.last('select').selected); }
    assert.deepEqual(chosen, ['a', 'c', 'b', 'a', 'b']);
    desk.say({ type: 'commit' });
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([desk.activated(), desk.panel.visible], [['b'], false]);
    await run();
    desk.say({ type: 'move', by: -1 });
    await until(() => desk.last('select').session === desk.last('show').session, 'the choice');
    assert.equal(desk.last('select').selected, 'b', 'up from nowhere is the last line');
  });
});

test('the button that opened the side panel closes it, and a form in it leaves it open', async () => {
  const beside = { x: 100, y: 60, width: 900, height: 700 };
  await desktop({}, async desk => {
    const run = () => desk.host.api.run('window-switcher.open', { beside });
    await run();
    desk.say({ type: 'edit', window: 'b' });
    await until(() => desk.last('show').edit, 'the form');
    desk.say({ type: 'edit' });
    await until(() => !desk.last('show').edit, 'the list');
    assert.deepEqual([desk.panel.visible, desk.panel.focusable, desk.panel.bounds.x, desk.activated()], [true, true, 1000, []]);
    desk.say({ type: 'cancel' }); // the click took the keyboard first
    await until(() => !desk.panel.visible, 'the panel to go');
    await run();
    await sleep(200);
    assert.equal(desk.panel.visible, false, 'the same click does not open it again');
    await run();
    assert.equal(desk.panel.visible, true, 'the next one does');
    await run();
    await until(() => !desk.panel.visible, 'the panel to go, where the click did not take the keyboard');
  });
});

test('beside a window without the permission, and with a place that makes no sense, the list comes in the middle', async () => {
  await desktop({ state: 'denied' }, async desk => {
    await desk.host.api.run('window-switcher.open', { beside: { x: 0, y: 40, width: 800, height: 600 } });
    assert.deepEqual([desk.last('show').mode, desk.last('show').state, desk.panel.visible], ['list', 'denied', true]);
  });
  await desktop({}, async desk => {
    for (const args of [undefined, null, 'x', {}, { beside: 1 }, { beside: { x: 0, y: 0, width: 0, height: 9 } }, { beside: { x: 'a', y: 0, width: 9, height: 9 } }]) {
      await desk.host.api.run('window-switcher.open', args);
      assert.equal(desk.last('show').mode, 'list', JSON.stringify(args));
    }
  });
});

test('the field of the side panel: a click gives it the keyboard, the panel stays and finds what is typed', async () => {
  await desktop({ ...kept({ id: 'box', slot: 1, name: 'Work', rules: [{ app: 'Chrome', ids: ['id.Chrome'] }] }) }, async desk => {
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    const before = desk.panel.bounds, titles = Object.fromEntries(desk.last('show').rows.map(r => [r.id, r.title]));
    desk.say({ type: 'find', text: titles.b });
    await sleep(20);
    assert.equal(desk.last('rows'), undefined, 'without the click nothing is typed here');
    desk.say({ type: 'look' });
    await until(() => desk.panel.focusable, 'the keyboard');
    assert.deepEqual([desk.last('show').finding, desk.last('show').stays, desk.last('show').selected, desk.panel.bounds], [true, false, null, before]);
    desk.pointer = { x: 900, y: 500, modifiers: [] };
    desk.say({ type: 'leave' });
    await sleep(900);
    assert.equal(desk.panel.visible, true, 'it stays while something is typed');
    desk.say({ type: 'find', text: titles.b });
    await until(() => desk.last('rows')?.query, 'what it finds');
    assert.deepEqual([desk.last('rows').rows.map(r => r.id), desk.last('rows').selected], [['b'], 'b']);
    await until(() => desk.panel.bounds.height < before.height, 'the panel to be as long as what is found');
    assert.equal(desk.panel.bounds.y, before.y, 'the field stays where it is');
    desk.say({ type: 'find', text: '' });
    await until(() => desk.last('rows').query === '', 'everything again');
    assert.deepEqual([desk.last('rows').rows.length, desk.last('rows').selected], [3, null]);
    await until(() => desk.panel.bounds.height === before.height, 'the panel to be as long as before');
    desk.say({ type: 'find', text: titles.b });
    desk.say({ type: 'commit' });
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([desk.activated(), desk.panel.visible], [['b'], false]);
    // The next time it slides out as ever: without the keyboard, and gone with the pointer.
    desk.pointer = { x: 20, y: 90, modifiers: [] };
    desk.edge();
    await until(() => desk.panel.visible, 'the panel again');
    assert.deepEqual([desk.panel.focusable, desk.last('show').finding, desk.last('show').query], [false, false, '']);
  });
});

test('the side panel with its field has the keys of a list: arrows, Return on nothing, Esc, and a form in between', async () => {
  await desktop({}, async desk => {
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    desk.say({ type: 'look' });
    await until(() => desk.panel.focusable, 'the keyboard');
    const chosen = [];
    for (const by of [-1, 1, 1]) { desk.say({ type: 'move', by }); await sleep(5); chosen.push(desk.last('select').selected); }
    assert.deepEqual(chosen, ['b', 'a', 'c'], 'as the lines are drawn: up from the field is the last one');
    const title = desk.last('show').rows.find(r => r.id === 'c').title;
    desk.say({ type: 'find', text: title });
    await until(() => desk.last('rows')?.query, 'what it finds');
    desk.say({ type: 'edit', window: 'c' });
    await until(() => desk.last('show').edit, 'the form');
    desk.say({ type: 'edit' });
    await until(() => !desk.last('show').edit, 'the list');
    assert.deepEqual([desk.last('show').query, desk.last('show').finding, desk.last('show').rows.map(r => r.id), desk.panel.focusable], [title, true, ['c'], true]);
    desk.say({ type: 'cancel' });
    await until(() => !desk.panel.visible, 'the panel to go');
    assert.deepEqual(desk.activated(), []);
  });
});

test('on Windows, back from a form: the app in use gets the keyboard again, but not from a panel that keeps it for its field', async t => {
  t.mock.getter(navigator, 'userAgent', () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0');
  for (const finding of [false, true]) await desktop({}, async desk => {
    desk.edge();
    await until(() => desk.panel?.visible, 'the panel');
    if (finding) { desk.say({ type: 'look' }); await until(() => desk.panel.focusable, 'the keyboard'); }
    desk.say({ type: 'edit', window: 'c' });
    await until(() => desk.last('show').edit, 'the form');
    desk.say({ type: 'edit' });
    await until(() => !desk.last('show').edit, 'the list');
    await sleep(50);
    assert.deepEqual([desk.activated(), desk.panel.visible, desk.panel.focusable], [finding ? [] : ['a'], true, finding]);
  });
});

test('⌥Tab: a click on its field makes it a list that stays when ⌥ is let go', async () => {
  await desktop({}, async desk => {
    desk.pointer = { ...desk.pointer, modifiers: ['Alt'] };
    desk.tab();
    await until(() => desk.panel?.visible, 'the list');
    const { mode, selected, session } = desk.last('show'), before = desk.panel.bounds;
    assert.equal(mode, 'switch');
    desk.say({ type: 'look' });
    await until(() => desk.last('show').mode === 'list', 'the list that stays');
    desk.pointer = { ...desk.pointer, modifiers: [] };
    await sleep(400);
    assert.deepEqual([desk.panel.visible, desk.activated(), desk.last('show').session, desk.last('show').selected, desk.panel.bounds], [true, [], session, selected, before]);
    desk.say({ type: 'find', text: desk.last('show').rows.find(r => r.id === 'c').title });
    await until(() => desk.last('rows')?.query, 'what it finds');
    desk.say({ type: 'commit' });
    await until(() => desk.activated().length, 'the switch');
    assert.deepEqual([desk.activated(), desk.panel.visible], [['c'], false]);
  });
});
