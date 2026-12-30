// The keeper against a pretended desktop: windows that move, hide, refuse, quit and come back with other ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STASH, containerOf } from '../src/containers.ts';
import { keeper } from '../src/keeper.ts';
import { shelf } from '../src/store.ts';
import * as ws from '../src/workspaces.ts';

const F = (x, y = 40, width = 500, height = 400) => ({ x, y, width, height });
const screen = (uuid, x, width = 1500, height = 1000) => ({ id: `n-${uuid}`, uuid, name: uuid, primary: x === 0, scale: 2, frame: { x, y: 0, width, height }, visible_frame: { x, y: 40, width, height: height - 40 } });
const LAP = screen('lap', 0), WIDE = screen('wide', 1500, 3000, 1640);
const rule = (app, title) => ({ app, ids: [`id.${app}`], ...(title ? { title } : {}) });
const box = (id, slot, ...rules) => ({ id, slot, name: id, rules });
const space = (id, ...containers) => ({ id, name: id, containers, hotkey: { mac: null, windows: null } });

function world(options = {}) {
  const w = {
    clock: 1_000_000_000_000, run: 1, windows: [], screens: [LAP], disk: new Map(), said: [], calls: [], smallest: {}, refuse: {}, timers: [],
    containers: [box('web', 1, rule('Chrome')), box('dev', 2, rule('Code')), box('chat', 3, rule('Mail'))],
    spaces: { version: 2, workspaces: [space('w1', 'web'), space('w2', 'dev')], extras: {} }, pins: new Map(), ...options,
  };
  let next = 0;
  w.open = (app, title, more = {}) => { const one = { id: `r${w.run}-${++next}`, title, application: app, application_id: `id.${app}`, frame: F(0), minimized: false, hidden: false, fullscreen: false, focused: false, parked: false, role: 'standard', document_key: '', ...more }; w.windows.unshift(one); return one; };
  w.of = title => w.windows.find(o => o.title === title);
  const row = (id, make) => { const one = w.windows.find(o => o.id === id); if (!one) return { id, error: 'resource_missing' }; if (w.refuse[one.application]) return { id, error: w.refuse[one.application] }; return { id, ...make(one) }; };
  const ports = {
    now: () => w.clock, screens: async () => w.screens, print: async text => `print(${text.length}:${[...text].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7)})`, salt: () => 'salt', id: () => `m${++next}`,
    place: async items => { w.calls.push(['place', items.map(i => i.id)]); return items.map(({ id, ...frame }) => row(id, one => { if (w.lazy && one.parked) { one.frame = frame; return { frame, resized: true }; } const [mw, mh] = w.smallest[one.application] ?? [0, 0]; one.frame = { ...frame, width: Math.max(mw, frame.width), height: Math.max(mh, frame.height) }; return { frame: one.frame, resized: true }; })); },
    show: async ids => { ids ??= w.windows.filter(o => o.parked).map(o => o.id); w.calls.push(['show', ids]); return ids.map(id => row(id, one => { const by = one.parked ? 'application' : null, [mw, mh] = w.smallest[one.application] ?? [0, 0]; one.parked = one.hidden = false; if (w.lazy && by) one.frame = { ...one.frame, width: Math.max(mw, one.frame.width), height: Math.max(mh, one.frame.height) }; return { by, frame: one.frame }; })); },
    hide: async ids => { w.calls.push(['hide', ids]); return ids.map(id => row(id, one => { const by = one.parked ? null : 'application'; one.parked = one.hidden = true; return { by }; })); },
    names: one => [one.application], where: windows => ws.places(windows, w, w.spaces, undefined, w.keeper.unsure),
    rule: one => containerOf(one, w.containers, new Map())?.id ?? null, exists: id => id === STASH || w.containers.some(c => c.id === id),
    pins: () => w.pins, pin: (one, container) => { w.pins = new Map(w.pins).set(one.id, { app: one.application_id, container }); }, main: () => new Set(),
    later: ms => w.timers.push(ms),
  };
  const disk = { get: async key => structuredClone(w.disk.get(key) ?? null), set: async (key, value) => { if (w.full) throw new Error('storage_quota'); w.disk.set(key, structuredClone(value)); } };
  /** Medeo starts: what was in memory is gone, hidden windows are back. `ids`: the helper is new as well. */
  w.start = async (ids = true) => {
    if (ids) { w.run++; for (const o of w.windows) o.id = `r${w.run}-${++next}`; }
    for (const o of w.windows) if (o.parked) o.parked = o.hidden = false;
    w.pins = new Map(); w.keeper = keeper(ports, shelf(disk)); await w.keeper.load(w.old !== true); await w.look();
  };
  w.look = async () => { if (w.keeper.watching()) await w.keeper.observe(w.windows, w.spaces.workspaces.find(s => s.id === w.keeper.current())?.containers ?? []); };
  /** Time passes; what is due is looked at. */
  w.wait = async ms => { for (const end = w.clock + ms; w.clock < end;) { w.clock += 500; await w.look(); } await w.keeper.flush(); };
  w.go = async (id, how = 'auto') => { const done = await w.keeper.show(w.spaces.workspaces.find(s => s.id === id), w.windows, how); await w.look(); return done; };
  w.quit = async app => { w.closed = w.windows.filter(o => o.application === app); for (const o of w.closed) { w.windows = w.windows.filter(x => x !== o); await w.look(); w.clock += 200; } };
  w.hid = () => w.windows.filter(o => o.parked).map(o => o.title).sort();
  w.moved = () => w.calls.filter(([n]) => n === 'place').length;
  return w;
}
const at = (display, ...area) => ({ display, area }), LEFT = [0, 0, 0.5, 1], RIGHT = [0.5, 0, 0.5, 1];
/** Chrome on the left half, Code on the right one, Mail and Notes besides. */
async function two(options) {
  const w = world(options);
  w.open('Notes', 'todo', { frame: F(700) }); w.open('Mail', 'inbox', { frame: F(600) }); w.open('Code', 'x.ts', { frame: F(300) }); w.open('Chrome', 'Docs', { frame: F(100) }); w.windows[0].focused = true;
  await w.start();
  await w.keeper.setRegion('web', at('lap', ...LEFT), w.windows); await w.keeper.setRegion('dev', at('lap', ...RIGHT), w.windows);
  return w;
}
const regionsClose = (a, b) => Object.keys(b).every(k => Math.abs(a[k] - b[k]) <= 12);
const L = { x: 0, y: 40, width: 750, height: 960 }, R = { x: 750, y: 40, width: 750, height: 960 };

test('a workspace: its windows in their places, everything else hidden; the next one the other way round', async () => {
  const w = await two();
  w.calls.length = 0;
  assert.equal((await w.go('w1')).focus, w.of('Docs').id);
  assert.deepEqual([w.of('Docs').frame, w.hid()], [L, ['inbox', 'todo', 'x.ts']]);
  w.calls.length = 0;
  await w.go('w2');
  assert.deepEqual([w.of('x.ts').frame, w.hid()], [R, ['Docs', 'inbox', 'todo']]);
  assert.deepEqual(w.calls.map(([n]) => n), ['show', 'hide'], 'first what comes, then what goes');
  assert.equal(w.keeper.current(), 'w2');
});

test('a window opened after that is not hidden; none is hidden when no window of the workspace is open', async () => {
  const w = await two();
  await w.go('w1');
  w.open('Music', 'song');
  await w.wait(3000);
  assert.equal(w.of('song').parked, false);
  w.windows = w.windows.filter(o => o.application !== 'Code');
  w.calls.length = 0;
  assert.equal(await w.go('w2'), undefined);
  assert.deepEqual(w.calls, []);
});

test('a switch is undone as a whole: places, what was hidden, and the workspace before', async () => {
  const w = await two();
  await w.keeper.restore(w.windows);
  const before = structuredClone(w.windows.map(o => [o.title, o.frame, o.parked]));
  await w.go('w1'); await w.go('w2');
  const { focus } = await w.keeper.undo(w.windows);
  assert.deepEqual([w.hid(), w.keeper.current(), focus !== undefined], [['inbox', 'todo', 'x.ts'], 'w1', true]);
  await w.keeper.undo(w.windows);
  assert.deepEqual([w.windows.map(o => [o.title, o.frame, o.parked]), w.keeper.current()], [before, null]);
});

test('undoing does not touch a window the user has moved since', async () => {
  const w = await two();
  await w.keeper.restore(w.windows); await w.go('w1');
  w.of('Docs').frame = F(333, 200);
  await w.keeper.undo(w.windows);
  assert.deepEqual(w.of('Docs').frame, F(333, 200));
});

test('back to how it was before anything was arranged, also after Medeo was started again', async () => {
  const w = await two();
  await w.go('w1'); await w.go('w2'); await w.keeper.flush();
  await w.start(); await w.wait(3000);
  assert.ok(w.keeper.state(w.windows).restore);
  await w.keeper.restore(w.windows);
  assert.deepEqual(['Docs', 'x.ts', 'inbox', 'todo'].map(t => w.of(t).frame), [F(100), F(300), F(600), F(700)]);
  assert.deepEqual([w.hid(), w.keeper.current(), w.keeper.state(w.windows).restore], [[], null, false]);
  // Where the user puts a window afterwards is the place to come back to the next time.
  w.of('Docs').frame = F(50, 60);
  await w.go('w1'); await w.keeper.restore(w.windows);
  assert.deepEqual(w.of('Docs').frame, F(50, 60));
});

test('an app that is opened again: its windows go back to their places, those by hand too, and only then', async () => {
  const w = await two({ containers: [box('web', 1, rule('Chrome', 'Docs')), box('dev', 2, rule('Code'))], spaces: { version: 2, workspaces: [space('w1', 'web', 'dev')], extras: {} } });
  const mail = w.open('Chrome', 'Mail');
  w.pins = new Map([[mail.id, { app: mail.application_id, container: 'dev' }]]);
  await w.go('w1'); await w.wait(2000);
  assert.deepEqual([w.of('Docs').frame, w.of('Mail').frame], [L, R]);
  await w.quit('Chrome');
  w.open('Chrome', ''); w.open('Chrome', ''); // the titles come later
  await w.wait(2000);
  assert.deepEqual(w.windows.filter(o => o.application === 'Chrome').map(o => o.frame), [F(0), F(0)], 'nobody knows yet which is which');
  const [one, other] = w.windows; one.title = 'Mail'; other.title = 'Docs';
  await w.wait(3000);
  assert.deepEqual([w.of('Docs').frame, w.of('Mail').frame, w.pins.get(one.id)?.container], [L, R, 'dev']);
  // Moved away by the user, it stays there; a window of a running app is not moved.
  one.frame = F(10); await w.wait(15_000); const extra = w.open('Chrome', 'Docs 2');
  await w.wait(90_000);
  assert.deepEqual([one.frame, extra.frame], [F(10), F(0)]);
});

test('two windows nobody can tell apart are not moved, and listed until the user says which is which', async () => {
  const w = await two({ containers: [box('web', 1, rule('Chrome')), box('dev', 2, rule('Code'))], spaces: { version: 2, workspaces: [space('w1', 'web', 'dev')], extras: {} } });
  const a = w.open('Chrome', 'New Tab'); w.open('Chrome', 'New Tab');
  w.pins = new Map([[a.id, { app: a.application_id, container: 'dev' }]]);
  await w.go('w1'); await w.wait(2000);
  await w.quit('Chrome');
  const [x, y] = [w.open('Chrome', 'New Tab', { frame: F(20) }), w.open('Chrome', 'New Tab', { frame: F(30) })];
  await w.wait(100_000);
  assert.deepEqual([x.frame, y.frame, [...w.keeper.unsure].sort()], [F(20), F(30), [x.id, y.id].sort()]);
  w.pins = new Map([...w.pins, [x.id, { app: x.application_id, container: 'dev' }]]);
  await w.wait(1000);
  assert.deepEqual([...w.keeper.unsure], [y.id]);
  // A window that comes later is an ordinary one.
  const z = w.open('Chrome', 'News'); await w.wait(1000);
  assert.ok(!w.keeper.unsure.has(z.id));
});

test('of two that looked the same only one has come yet: it is not taken for the other', async () => {
  const w = await two({ spaces: { version: 2, workspaces: [space('w1', 'web', 'dev')], extras: {} } });
  const a = w.open('Chrome', 'New Tab'); w.open('Chrome', 'New Tab');
  w.pins = new Map([[a.id, { app: a.application_id, container: 'dev' }]]);
  await w.go('w1'); await w.wait(2000); await w.quit('Chrome');
  const x = w.open('Chrome', 'New Tab', { frame: F(20) });
  await w.wait(5000);
  assert.deepEqual([x.frame, w.pins.get(x.id)], [F(20), undefined]);
});

test('of many desktops with twins, late titles and slow quits, no window ends up in the place of another', async () => {
  let seed = 11, put = 0;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let round = 0; round < 400; round++) {
    const w = await two({ spaces: { version: 2, workspaces: [space('w1', 'web', 'dev')], extras: {} } });
    w.windows = w.windows.filter(o => o.application !== 'Chrome');
    const mine = Array.from({ length: 1 + random(4) }, (_, who) => w.open('Chrome', ['Docs', 'Mail', 'New Tab'][random(3)], { who, document_key: random(4) ? '' : `D${random(2)}` }));
    for (const o of mine) if (random(2)) w.pins = new Map([...w.pins, [o.id, { app: o.application_id, container: 'dev' }]]);
    await w.go('w1'); await w.wait(8000);
    const was = mine.map(o => ({ who: o.who, title: o.title, document_key: o.document_key, pinned: w.pins.has(o.id) }));
    if (random(2)) { await w.quit('Chrome'); await w.wait(1000 * random(20)); } else { w.windows = w.windows.filter(o => o.application !== 'Chrome'); await w.start(); }
    const back = [];
    for (const b of was.sort(() => random(3) - 1)) { const o = w.open('Chrome', random(3) ? b.title : '', { frame: F(1), document_key: b.document_key }); back.push([b, o]); await w.wait(500 * random(6)); }
    for (const [b, o] of back) { o.title = b.title; await w.wait(500 * random(4)); }
    await w.wait(5000);
    for (const [b, o] of back) {
      const place = regionsClose(o.frame, R) ? 'dev' : regionsClose(o.frame, L) ? 'web' : 'none', twins = was.filter(x => x.title === b.title && x.document_key === b.document_key);
      if (place === 'none') { assert.ok(w.keeper.unsure.has(o.id), JSON.stringify([was, b])); continue; }
      put++;
      assert.ok(twins.some(x => (x.pinned ? 'dev' : 'web') === place), `${JSON.stringify(was)}: ${JSON.stringify(b)} went to ${place}`);
    }
  }
  assert.ok(put > 400, String(put));
});

test('Medeo was started again: the workspace is still the one, its windows are put back, nothing is hidden by itself', async () => {
  const w = await two();
  await w.go('w1'); await w.keeper.flush();
  w.of('Docs').frame = F(5, 45); // as the app opened it
  await w.start(); await w.wait(3000);
  assert.deepEqual([w.keeper.current(), w.of('Docs').frame, w.hid()], ['w1', L, []]);
});

test('only the plugin was started again: a window the user has moved stays where it is', async () => {
  const w = await two();
  await w.go('w1'); await w.wait(1000);
  w.of('Docs').frame = F(5, 45);
  await w.start(false); await w.wait(3000);
  assert.deepEqual(w.of('Docs').frame, F(5, 45));
});

test('another set of displays: each has its own places; the same one again moves nothing', async () => {
  const w = await two({ screens: [LAP, WIDE] });
  await w.keeper.setRegion('web', at('wide', 0, 0, 1, 1), w.windows);
  await w.go('w1');
  const there = w.of('Docs').frame;
  assert.equal(there.x, 1500);
  w.calls.length = 0;
  assert.equal(await w.keeper.displays(w.windows), undefined);
  assert.deepEqual(w.calls, [], 'locked and unlocked');
  // The display is unplugged: macOS moves the window anywhere, and a place is suggested.
  w.screens = [LAP]; w.of('Docs').frame = F(400);
  assert.deepEqual((await w.keeper.displays(w.windows)).suggested, true);
  assert.deepEqual(w.of('Docs').frame, { x: 0, y: 40, width: 1500, height: 960 });
  await w.keeper.setRegion('web', at('lap', ...RIGHT), w.windows);
  w.screens = [WIDE, LAP];
  assert.deepEqual((await w.keeper.displays(w.windows)).suggested, false);
  assert.deepEqual(w.of('Docs').frame, there);
  w.screens = [LAP]; await w.keeper.displays(w.windows);
  assert.deepEqual(w.of('Docs').frame, R, 'what the user chose for the laptop alone');
  await w.keeper.undo(w.windows);
  assert.deepEqual(w.of('Docs').frame, there, 'moves that happen by themselves can be undone as well');
});

test('paused, nothing moves by itself; an app the user keeps for himself is neither moved nor hidden', async () => {
  const w = await two({ screens: [LAP, WIDE] });
  await w.keeper.leave('id.Notes', true);
  await w.go('w1');
  assert.deepEqual(w.hid(), ['inbox', 'x.ts']);
  await w.keeper.pause(true);
  w.calls.length = 0; w.screens = [LAP]; w.of('Docs').frame = F(9);
  assert.equal(await w.keeper.displays(w.windows), undefined);
  await w.quit('Chrome'); w.open('Chrome', 'Docs'); await w.wait(3000);
  assert.equal(w.moved(), 0);
  assert.ok(w.keeper.state(w.windows).paused);
});

test('an app that puts its window back to where it wants it is told once more, and not again', async () => {
  const w = await two();
  for (const o of w.windows) if (o.application === 'Chrome') o.application_id = 'com.google.Chrome';
  w.containers[0].rules = [{ app: 'Chrome', ids: ['com.google.Chrome'] }]; w.of('Docs').frame = F(100);
  await w.go('w1');
  w.of('Docs').frame = F(77); await w.wait(1500);
  assert.deepEqual(w.of('Docs').frame, L);
  w.of('Docs').frame = F(77); await w.wait(5000);
  assert.deepEqual(w.of('Docs').frame, F(77), 'now it is the user');
});

test('a small window over everything else is neither hidden nor moved, nor gone to', async () => {
  const w = await two();
  w.of('Docs').application_id = 'com.google.Chrome'; w.containers[0].rules = [{ app: 'Chrome', ids: ['com.google.Chrome'] }];
  const small = w.open('Chrome', 'Picture in Picture', { application_id: 'com.google.Chrome', frame: F(900) });
  assert.notEqual((await w.go('w1')).focus, small.id);
  await w.go('w2');
  assert.deepEqual([small.frame, small.parked, w.of('Docs').parked], [F(900), false, true]);
});

test('the window of an app that was opened for a container goes to its place, in whatever workspace', async () => {
  const w = await two();
  await w.go('w2');
  const late = w.open('Chrome', 'project', { frame: F(5) }); await w.wait(1000);
  assert.deepEqual(late.frame, F(5));
  await w.keeper.bring('web', [late.id], w.windows);
  assert.deepEqual(late.frame, L);
  await w.keeper.undo(w.windows);
  assert.deepEqual(late.frame, F(5));
});

test('removing the workspace that is shown brings back what it hid', async () => {
  const w = await two();
  await w.go('w1'); await w.keeper.ended('w2');
  assert.equal(w.hid().length, 3);
  await w.keeper.ended('w1');
  assert.deepEqual([w.hid(), w.keeper.current()], [[], null]);
});

test('a window that will not be smaller stays in view, and is named', async () => {
  const w = await two({ smallest: { Code: [1000, 500] } });
  const done = await w.go('w2');
  assert.deepEqual([w.of('x.ts').frame, done.stubborn], [{ x: 500, y: 40, width: 1000, height: 960 }, ['Code']]);
});

test('a hidden window that will not be smaller says so only when it is back: it is put into view then', async () => {
  const w = await two({ lazy: true, smallest: { Code: [1000, 500] } });
  await w.go('w1');
  // It was moved while it could not be seen, so it has a way to go.
  w.of('x.ts').frame = F(300);
  w.calls.length = 0;
  const done = await w.go('w2');
  assert.deepEqual([w.of('x.ts').frame, done.stubborn], [{ x: 500, y: 40, width: 1000, height: 960 }, ['Code']]);
  assert.deepEqual(w.calls.map(([n]) => n), ['place', 'show', 'place', 'place', 'hide'], 'asked, back, asked again, drawn into view');
  await w.keeper.undo(w.windows);
  assert.deepEqual([w.of('x.ts').frame.x, w.of('x.ts').parked], [300, true], 'undone as a whole');
  // One that fits is not moved twice.
  w.smallest = {}; w.calls.length = 0;
  await w.go('w2');
  assert.equal(w.moved(), 1);
});

test('an app that does not answer, a full screen, or a window another plugin hid does not stop the others', async () => {
  const w = await two({ refuse: { Mail: 'application_busy', Notes: 'resource_busy' } });
  await w.go('w1');
  assert.deepEqual([w.hid(), w.of('Docs').frame], [['x.ts'], L]);
  w.refuse = {}; await w.keeper.undo(w.windows);
  assert.deepEqual(w.hid(), []);
});

test('what cannot be written down is not moved', async () => {
  const w = await two();
  await w.keeper.restore(w.windows); await w.keeper.flush();
  w.full = true; w.calls.length = 0;
  await assert.rejects(w.go('w1'));
  assert.deepEqual([w.calls, w.hid()], [[], []]);
});

test('only a print of a title is stored', async () => {
  const w = await two();
  w.of('Docs').title = 'Salary of Ms Miller'; await w.go('w1'); await w.wait(5000);
  const text = JSON.stringify([...w.disk]);
  assert.ok(text.includes('windows.') && !/Salary|Miller|salary|miller|inbox|todo/.test(text), text);
});

test('an older Medeo, or a layout of a later version: the keeper is off and writes nothing', async () => {
  for (const options of [{ old: true }, { disk: new Map([['layouts', { version: 3 }]]) }, { disk: new Map([['windows.4', { version: 9 }]]) }]) {
    const w = world(options), before = structuredClone([...w.disk]);
    w.open('Chrome', 'Docs'); await w.start(); await w.wait(1000);
    assert.deepEqual([w.keeper.on(), w.keeper.watching(), w.calls, [...w.disk]], [false, false, [], before]);
  }
});

test('saving a workspace keeps where its windows are, unless they lie in several places or already have one', async () => {
  const w = world();
  w.open('Chrome', 'a', { frame: L }); w.open('Chrome', 'b', { frame: L }); w.open('Code', 'x', { frame: F(0) }); w.open('Code', 'y', { frame: F(800) }); w.open('Mail', 'm', { frame: R });
  await w.start();
  await w.keeper.setRegion('chat', at('lap', ...LEFT), []);
  await w.keeper.adopt(['web', 'dev', 'chat'], w.windows, 'w1');
  const { regions } = w.keeper.regions([LAP], ['web', 'dev', 'chat']);
  assert.deepEqual([regions.web.area.map(n => Math.round(n * 100)), regions.dev, regions.chat], [[0, 0, 50, 100], undefined, at('lap', ...LEFT)]);
  assert.deepEqual([w.keeper.current(), w.moved()], ['w1', 0]);
});
