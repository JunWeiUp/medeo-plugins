// The worker against a scripted Medeo: what it shows, when it goes away, and what it switches to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFakeHost } from '@one2x/medeo-plugin-sdk/testing';

const win = (id, app, title, more = {}) => ({
  id, title, application: app, application_id: `id.${app}`, application_path: `/Applications/${app}.app`, bundle_id: `id.${app}`,
  frame: { x: 0, y: 0, width: 800, height: 600 }, display_id: '1', minimized: false, fullscreen: false, hidden: false, focused: false, ...more,
});
const SCREENS = [{ id: '1', uuid: 'u1', name: 'Built-in', primary: true, scale: 2, frame: { x: 0, y: 0, width: 1500, height: 980 }, visible_frame: { x: 0, y: 40, width: 1500, height: 940 } }];
const THREE = [win('a', 'Chrome', 'Docs', { focused: true }), win('b', 'Code', 'worker.ts'), win('c', 'Chrome', 'Mail')];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what) { for (let i = 0; i < 300; i++) { if (check()) return; await sleep(10); } assert.fail(`timed out: ${what}`); }

let copies = 0;
/** Runs the plugin with a desktop the test changes: `desk.windows`, `desk.pointer`, `desk.activate`. */
async function desktop(options, run) {
  const desk = { state: 'ready', windows: THREE, revision: 1, pointer: { x: 0, y: 500, modifiers: [] }, activate: () => ({ focused: true }), queue: { edges: [], shortcuts: [] }, calls: [], ...options };
  const done = result => ({ id: 'op', status: 'completed', result, released: true });
  const settle = make => async args => { try { return done(await make(args)); } catch (error) { return { id: 'op', status: 'failed', error: error.message, released: true }; } };
  const shortcuts = new Map();
  const handlers = {
    'window_management.list': async () => { if (desk.slow) await sleep(desk.slow); return { state: desk.state, revision: desk.revision, windows: desk.state === 'ready' ? desk.windows : [], next: null }; },
    'window_management.screens': settle(() => desk.screens ?? SCREENS),
    'window_management.pointer': settle(() => desk.pointer),
    'window_management.icons': settle(({ ids }) => ({ icons: Object.fromEntries(ids.map(id => [id, 'aWNvbg=='])) })),
    'window_management.edges': settle(({ edges }) => ({ watching: edges })),
    'window_management.activate': settle(({ id }) => desk.activate(id)),
    'window_management.edge_events': () => desk.queue.edges.splice(0),
    'shortcuts.events': () => desk.queue.shortcuts.splice(0),
    'shortcuts.list': () => [...shortcuts].map(([id, accelerator]) => ({ id, accelerator, open_ui: false })),
    'shortcuts.register': ({ id, accelerator }) => { shortcuts.set(id, accelerator); return null; },
    'shortcuts.unregister': ({ id }) => { shortcuts.delete(id); return null; },
    'windows.open': args => { desk.panel = { ...args, visible: true }; return { id: args.id }; },
    'windows.hide': () => { if (desk.panel) desk.panel.visible = false; return null; },
    'windows.setBounds': ({ bounds }) => { desk.panel.bounds = bounds; return null; },
    'i18n.t': ({ key }) => key,
  };
  for (const [name, handler] of Object.entries(handlers)) handlers[name] = args => { desk.calls.push([name, args]); return handler(args); };
  await withFakeHost({ handlers, storage: { welcomed: true }, config: { edge: true, side: 'left', shortcut: true, ...options.config } }, async host => {
    const { activate, deactivate } = await import(`../worker.ts?copy=${++copies}`);
    const seen = [];
    const off = host.api.onMessage(m => seen.push(m));
    Object.assign(desk, {
      host, seen,
      last: type => seen.filter(m => m.type === type).at(-1),
      count: name => desk.calls.filter(([n]) => n === name).length,
      say: message => host.emitMessage({ session: desk.last('show')?.session, ...message }),
      ring: (channel, ...items) => { desk.queue[channel]?.push(...items); host.emitEvent({ type: 'signal', channel }); },
      edge: (y = 500) => desk.ring('edges', { edge: 'left', display_id: '1', x: 0, y }),
      tab: (id = 'next') => desk.ring('shortcuts', { id }),
      changed: windows => { desk.windows = windows; desk.revision++; desk.ring('windows'); },
      activated: () => desk.calls.filter(([n]) => n === 'window_management.activate').map(([, a]) => a.id),
    });
    await activate(host.context);
    await until(() => desk.count('window_management.list') > 0 && (options.config?.edge === false || desk.count('window_management.edges') > 0), 'the plugin to start');
    await sleep(30);
    try { await run(desk); } finally { deactivate(); off(); }
  });
}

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
