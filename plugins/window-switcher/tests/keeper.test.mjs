// The keeper against a pretended desktop: windows that move, hide, refuse, quit and come back with other ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recognizer } from '../src/data/bindings.ts';
import { book, ownId } from '../src/data/catalog.ts';
import * as displays from '../src/data/displays.ts';
import * as ws from '../src/data/workspaces.ts';
import { keeper } from '../src/keeper.ts';
import { roleOf } from '../src/rows.ts';
import { digest } from '../src/text.ts';

const F = (x, y = 40, width = 500, height = 400) => ({ x, y, width, height }), known = book();
const screen = (uuid, x, width = 1500, height = 1000) => ({ id: `n-${uuid}`, uuid, name: uuid, primary: x === 0, scale: 2, frame: { x, y: 0, width, height }, visible_frame: { x, y: 40, width, height: height - 40 } });
const LAP = screen('lap', 0), WIDE = screen('wide', 1500, 3000, 1640);
const rule = (app, title) => ({ app: ownId(app), ...(title ? { title } : {}) });
const box = (id, ...rules) => ws.newContainer(id, { id, rules });
const space = (id, ...containers) => ({ id, name: id, icon: '', order: 1, hotkey: { mac: null, windows: null }, openMissing: true, containers: containers.map((c, i) => ({ ...c, order: i + 1 })) });
const WEB = box('web', rule('Webby')), DEV = box('dev', rule('Devy'));

function world(options = {}) {
  const w = { clock: 1_000_000_000_000, run: 1, windows: [], screens: [LAP], disk: { bindings: [], displays: displays.NONE, hidden: [] }, calls: [], smallest: {}, refuse: {}, timers: [], reposition: true, hiding: 'auto', dragging: false, laid: new Set(), left: new Set(), reserve: new Map(), spaces: [space('w1', WEB), space('w2', DEV)], ...options };
  let next = 0;
  w.open = (app, title, more = {}) => { const one = { id: `r${w.run}-${++next}`, title, application: app, application_id: `id.${app}`, frame: F(0), minimized: false, hidden: false, fullscreen: false, focused: false, parked: false, role: 'standard', document_key: '', ...more }; w.windows.unshift(one); return one; };
  w.of = title => w.windows.find(o => o.title === title);
  const save = (key, value) => { if (w.full) throw new Error('storage_quota'); w.disk[key] = structuredClone(value); };
  const row = (id, make) => { const one = w.windows.find(o => o.id === id); if (!one) return { id, error: 'resource_missing' }; if (w.refuse[one.application]) return { id, error: w.refuse[one.application] }; return { id, ...make(one) }; };
  const where = (windows, workspace) => ws.assign(windows, workspace, { book: known, binding: id => w.recog.of(id), unsure: w.recog.unsure });
  const ports = {
    now: () => w.clock, pause: async ms => { w.clock += ms; w.dragging = false; }, laid: id => w.laid.has(id), hidden: () => w.disk.hidden, setHidden: ids => save('hidden', ids), hiding: () => w.hiding, dragging: () => w.dragging, screens: async () => w.screens, workspace: () => w.disk.now, setWorkspace: async s => { save('now', s); }, assigned: where, nameOf: s => `${s.length}`, reserve: () => w.reserve, repositions: () => w.reposition, leave: o => w.left.has(o.application),
    displays: () => w.disk.displays, setDisplays: async next => save('displays', next), aside: o => roleOf(o, known) === 'ignore', traits: o => known.traits(o.application_id), later: ms => w.timers.push(ms), flush: async () => save('bindings', w.recog.stored()),
    place: async items => { w.calls.push(['place', items.map(i => i.id)]); return items.map(({ id, ...frame }) => row(id, one => { if (w.lazy && one.parked) { one.frame = frame; return { frame, resized: true }; } const [mw, mh] = w.smallest[one.application] ?? [0, 0]; one.frame = { ...frame, width: Math.max(mw, frame.width), height: Math.max(mh, frame.height) }; return { frame: one.frame, resized: true }; })); },
    show: async ids => { ids ??= w.windows.filter(o => o.parked).map(o => o.id); w.calls.push(['show', ids]); return ids.map(id => row(id, one => { const by = one.parked ? 'application' : null, [mw, mh] = w.smallest[one.application] ?? [0, 0]; one.parked = one.hidden = false; if (w.lazy && by) one.frame = { ...one.frame, width: Math.max(mw, one.frame.width), height: Math.max(mh, one.frame.height) }; return { by, frame: one.frame }; })); },
    hide: async ids => { w.calls.push(['hide', ids]); return ids.map(id => row(id, one => { const by = one.parked ? null : 'application'; one.parked = one.hidden = true; return { by }; })); },
  };
  /** Medeo starts: what was in memory is gone, hidden windows are back. `ids`: the helper is new as well. */
  w.start = async (ids = true) => {
    if (ids) { w.run++; for (const o of w.windows) o.id = `r${w.run}-${++next}`; }
    for (const o of w.windows) if (o.parked) o.parked = o.hidden = false;
    w.recog = recognizer({ now: () => w.clock, id: () => `m${++next}`, system: 'mac', book: () => known, print: async (text, salt) => digest(`${salt} ${text}`), workspace: () => w.disk.now?.id ?? w.spaces[0].id, rule: o => ws.byRule(o, w.disk.now ?? w.spaces[0], known)?.id ?? null, exists: id => w.spaces.some(s => s.containers.some(c => c.id === id)), later: ms => w.timers.push(ms), changed: () => {} }, structuredClone(w.disk.bindings));
    w.keeper = keeper({ ...ports, windows: w.recog }); await w.keeper.load(w.old !== true); await w.look();
  };
  w.moves = [];
  w.look = async () => { const done = await w.keeper.observe(w.windows); if (done) w.moves.push(done.moved); };
  /** Time passes; what is due is looked at. */
  w.wait = async ms => { for (const end = w.clock + ms; w.clock < end;) { w.clock += 500; await w.look(); } if (!w.full) await ports.flush(); };
  w.go = async (id, how = 'auto', more) => { const done = await w.keeper.show(w.spaces.find(s => s.id === id), w.windows, how, more); await w.look(); return done; };
  /** By hand, in every workspace that has this container. */
  w.put = (o, container) => { for (const s of w.spaces) if (s.containers.some(c => c.id === container)) w.recog.place(o, s.id, { container, by: 'hand', at: w.clock }); };
  w.region = (container, region) => w.keeper.setRegion(container, region, w.windows, w.spaces.find(s => s.containers.some(c => c.id === container)));
  w.quit = async app => { for (const o of w.windows.filter(o => o.application === app)) { w.windows = w.windows.filter(x => x !== o); await w.look(); w.clock += 200; } };
  w.hid = () => w.windows.filter(o => o.parked).map(o => o.title).sort(); w.current = () => w.disk.now?.id ?? null;
  w.moved = () => w.calls.filter(([n]) => n === 'place').length;
  return w;
}
const at = (display, ...area) => ({ display, area }), LEFT = [0, 0, 0.5, 1], RIGHT = [0.5, 0, 0.5, 1];
/** Webby on the left half, Devy on the right one, Maily and Notey besides. */
async function two(options) {
  const w = world(options);
  w.open('Notey', 'todo', { frame: F(700) }); w.open('Maily', 'inbox', { frame: F(600) }); w.open('Devy', 'x.ts', { frame: F(300) }); w.open('Webby', 'Docs', { frame: F(100) }); w.windows[0].focused = true;
  await w.start(); await w.wait(1500);
  for (const [id, area] of [['web', LEFT], ['dev', RIGHT]]) if (w.spaces.some(s => s.containers.some(c => c.id === id))) await w.region(id, at('lap', ...area));
  return w;
}
const near = (a, b) => Object.keys(b).every(k => Math.abs(a[k] - b[k]) <= 12);
const L = { x: 0, y: 40, width: 750, height: 960 }, R = { x: 750, y: 40, width: 750, height: 960 }, BOTH = [space('w1', WEB, DEV)];

test('a workspace: its windows in their places, everything else hidden; the next one the other way round', async () => {
  const w = await two();
  w.calls.length = 0;
  assert.equal((await w.go('w1')).focus, w.of('Docs').id);
  assert.deepEqual([w.of('Docs').frame, w.hid()], [L, ['inbox', 'todo', 'x.ts']]);
  w.calls.length = 0;
  await w.go('w2');
  assert.deepEqual([w.of('x.ts').frame, w.hid(), w.calls.map(([n]) => n), w.current()], [R, ['Docs', 'inbox', 'todo'], ['show', 'hide'], 'w2'], 'first what comes, then what goes');
});
test('to a workspace by one of its windows: that one gets the keyboard, not the main one (B21)', async () => {
  const w = await two({ spaces: [space('w1', { ...WEB, priority: 'main' }, DEV), space('w2', box('mail', rule('Maily')))] });
  await w.go('w2');
  assert.equal((await w.go('w1')).focus, w.of('Docs').id);
  await w.go('w2');
  assert.equal((await w.go('w1', 'auto', { focus: w.of('x.ts').id })).focus, w.of('x.ts').id);
});
test('a window opened after that is not hidden; none is hidden when no window of the workspace is open', async () => {
  const w = await two();
  await w.go('w1'); w.open('Music', 'song'); await w.wait(3000);
  assert.equal(w.of('song').parked, false);
  w.windows = w.windows.filter(o => o.application !== 'Devy'); w.calls.length = 0;
  assert.deepEqual([await w.go('w2'), w.calls], [undefined, []]);
});
test('a switch is undone as a whole: places, what was hidden, and the workspace before', async () => {
  const w = await two();
  await w.keeper.restore(w.windows);
  const before = structuredClone(w.windows.map(o => [o.title, o.frame, o.parked]));
  await w.go('w1'); await w.go('w2');
  const { focus } = await w.keeper.undo(w.windows);
  assert.deepEqual([w.hid(), w.current(), focus !== undefined], [['inbox', 'todo', 'x.ts'], 'w1', true]);
  await w.keeper.undo(w.windows);
  assert.deepEqual([w.windows.map(o => [o.title, o.frame, o.parked]), w.current()], [before, null]);
  // What the user has moved since is not touched.
  await w.go('w1'); w.of('Docs').frame = F(333, 200); await w.keeper.undo(w.windows);
  assert.deepEqual(w.of('Docs').frame, F(333, 200));
});
test('back to how it was before anything was arranged, also after Medeo was started again', async () => {
  const w = await two();
  await w.go('w1'); await w.go('w2'); await w.wait(500);
  await w.start(); await w.wait(3000);
  assert.ok(w.keeper.state(w.windows).restore);
  await w.keeper.restore(w.windows);
  assert.deepEqual(['Docs', 'x.ts', 'inbox', 'todo'].map(t => w.of(t).frame), [F(100), F(300), F(600), F(700)]);
  assert.deepEqual([w.hid(), w.current(), w.keeper.state(w.windows).restore], [[], null, false]);
  // Where the user puts a window afterwards is the place to come back to the next time.
  w.of('Docs').frame = F(50, 60); await w.go('w1'); await w.keeper.restore(w.windows);
  assert.deepEqual(w.of('Docs').frame, F(50, 60));
});
test('an app that is opened again: its windows go back to their places, those by hand too, and only then; it says how many', async () => {
  const w = await two({ spaces: [space('w1', box('web', rule('Webby', 'Docs')), DEV)] }), mail = w.open('Webby', 'Mail');
  await w.wait(1500); w.put(mail, 'dev'); await w.go('w1'); await w.wait(2000);
  assert.deepEqual([w.of('Docs').frame, w.of('Mail').frame], [L, R]);
  await w.quit('Webby'); w.moves.length = 0;
  w.open('Webby', ''); w.open('Webby', ''); // the titles come later
  await w.wait(2000);
  assert.deepEqual(w.windows.filter(o => o.application === 'Webby').map(o => o.frame), [F(0), F(0)], 'nobody knows yet which is which');
  const [one, other] = w.windows; one.title = 'Mail'; other.title = 'Docs';
  await w.wait(3000);
  assert.deepEqual([w.of('Docs').frame, w.of('Mail').frame, w.moves.reduce((a, b) => a + b, 0)], [L, R, 2]);
  // Moved away by the user, it stays there; a window of a running app is not moved.
  one.frame = F(10); await w.wait(15_000); const extra = w.open('Webby', 'Docs 2'); await w.wait(90_000);
  assert.deepEqual([one.frame, extra.frame], [F(10), F(0)]);
});
test('two windows nobody can tell apart are not moved, and listed until the user says which is which (SM17)', async () => {
  const w = await two({ spaces: BOTH }), a = w.open('Webby', 'New Tab'); w.open('Webby', 'New Tab');
  await w.wait(1500); w.put(a, 'dev'); await w.go('w1'); await w.wait(2000); await w.quit('Webby');
  const [x, y] = [w.open('Webby', 'New Tab', { frame: F(20) }), w.open('Webby', 'New Tab', { frame: F(30) })];
  await w.wait(100_000);
  assert.deepEqual([x.frame, y.frame, [...w.recog.unsure].sort()], [F(20), F(30), [x.id, y.id].sort()]);
  w.put(x, 'dev'); await w.wait(1000);
  assert.deepEqual([...w.recog.unsure], [y.id]);
  const z = w.open('Webby', 'News'); await w.wait(1000); // one that comes later is an ordinary one
  assert.ok(!w.recog.unsure.has(z.id));
});
test('of two that looked the same only one has come yet: it is not taken for the other', async () => {
  const w = await two({ spaces: BOTH }), a = w.open('Webby', 'New Tab'); w.open('Webby', 'New Tab');
  await w.wait(1500); w.put(a, 'dev'); await w.go('w1'); await w.wait(2000); await w.quit('Webby');
  const x = w.open('Webby', 'New Tab', { frame: F(20) }); await w.wait(5000);
  assert.deepEqual([x.frame, w.recog.of(x.id)], [F(20), undefined]);
});
test('of many desktops with twins, late titles and slow quits, no window ends up in the place of another', async () => {
  let seed = 11, put = 0;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let round = 0; round < 300; round++) {
    const w = await two({ spaces: BOTH });
    w.windows = w.windows.filter(o => o.application !== 'Webby');
    const mine = Array.from({ length: 1 + random(4) }, (_, who) => w.open('Webby', ['Docs', 'Mail', 'New Tab'][random(3)], { who, document_key: random(4) ? '' : `D${random(2)}` }));
    await w.wait(1500); const pinned = new Set(mine.filter(() => random(2)));
    for (const o of pinned) w.put(o, 'dev');
    await w.go('w1'); await w.wait(8000);
    const was = mine.map(o => ({ who: o.who, title: o.title, document_key: o.document_key, pinned: pinned.has(o) }));
    if (random(2)) { await w.quit('Webby'); await w.wait(1000 * random(20)); } else { w.windows = w.windows.filter(o => o.application !== 'Webby'); await w.start(); }
    const back = [];
    for (const b of was.sort(() => random(3) - 1)) { const o = w.open('Webby', random(3) ? b.title : '', { frame: F(1), document_key: b.document_key }); back.push([b, o]); await w.wait(500 * random(6)); }
    for (const [b, o] of back) { o.title = b.title; await w.wait(500 * random(4)); }
    await w.wait(5000);
    for (const [b, o] of back) {
      const place = near(o.frame, R) ? 'dev' : near(o.frame, L) ? 'web' : 'none', twins = was.filter(x => x.title === b.title && x.document_key === b.document_key);
      if (place === 'none') { assert.ok(w.recog.unsure.has(o.id), JSON.stringify([was, b])); continue; }
      put++;
      assert.ok(twins.some(x => (x.pinned ? 'dev' : 'web') === place), `${JSON.stringify(was)}: ${JSON.stringify(b)} went to ${place}`);
    }
  }
  assert.ok(put > 300, String(put));
});
test('Medeo was started again: the workspace is still the one, its windows are put back, and those that were hidden are hidden again, but not the one the user is in (B32)', async () => {
  const w = await two();
  await w.go('w1'); await w.wait(500); w.of('Docs').frame = F(5, 45); // as the app opened it
  await w.start(); await w.wait(3000);
  assert.deepEqual([w.current(), w.of('Docs').frame, w.hid()], ['w1', L, ['inbox', 'todo', 'x.ts']]);
  for (const o of w.windows) o.focused = o.title === 'inbox';
  await w.start(); await w.wait(3000);
  assert.deepEqual(w.hid(), ['todo', 'x.ts'], 'somebody is in this one'); await w.wait(6000); assert.equal(w.disk.hidden.length, 2);
  // Turned off, everything is there; on again it is as it was.
  await w.keeper.release(); assert.deepEqual(w.hid(), []); await w.look(); await w.wait(1500); assert.deepEqual(w.hid(), ['todo', 'x.ts']);
  // Without hiding nothing is.
  w.hiding = 'off'; await w.start(); await w.wait(3000); assert.deepEqual(w.hid(), []);
});
test('a hidden window that somebody else brings back is not hidden any more, after a restart either (add. 10.4)', async () => {
  const w = await two(); await w.go('w1'); Object.assign(w.of('todo'), { parked: false, hidden: false }); await w.wait(6000);
  assert.deepEqual(w.hid(), ['inbox', 'x.ts']); await w.start(); await w.wait(3000); assert.deepEqual(w.hid(), ['inbox', 'x.ts']);
});
test('what the user has set aside stays there, whatever comes back; from the Dock it comes back for good (B26)', async () => {
  const w = await two(); const mail = w.of('inbox'); await w.keeper.away([mail.id], w.windows); w.recog.edit(w.recog.ensure(mail), { stash: w.clock }, true);
  await w.go('w1'); await w.keeper.showAll(w.windows); assert.deepEqual(w.hid(), ['inbox']); await w.start(); await w.wait(3000); assert.deepEqual(w.hid(), ['inbox']);
  for (const o of w.windows) o.focused = o.title === 'inbox'; Object.assign(w.of('inbox'), { parked: false, hidden: false }); await w.wait(2000);
  assert.equal(w.recog.of(w.of('inbox').id).stash, undefined); await w.start(); await w.wait(3000); assert.deepEqual(w.hid(), []);
});
test('only the plugin was started again: a window the user has moved stays where it is', async () => {
  const w = await two();
  await w.go('w1'); await w.wait(1000); w.of('Docs').frame = F(5, 45);
  await w.start(false); await w.wait(3000);
  assert.deepEqual(w.of('Docs').frame, F(5, 45));
});
test('another set of displays: each has its own places; the same one again moves nothing', async () => {
  const w = await two({ screens: [LAP, WIDE] });
  await w.region('web', at('wide', 0, 0, 1, 1)); await w.go('w1');
  const there = w.of('Docs').frame;
  assert.equal(there.x, 1500);
  w.calls.length = 0;
  assert.equal(await w.keeper.displays(w.windows), undefined);
  assert.deepEqual(w.calls, [], 'locked and unlocked');
  // The display is unplugged: macOS moves the window anywhere, and a place is suggested.
  w.screens = [LAP]; w.of('Docs').frame = F(400);
  const { suggested, moved } = await w.keeper.displays(w.windows);
  assert.deepEqual([suggested, moved, w.of('Docs').frame], [true, 1, { x: 0, y: 40, width: 1500, height: 960 }]);
  await w.region('web', at('lap', ...RIGHT));
  w.screens = [WIDE, LAP];
  assert.deepEqual([(await w.keeper.displays(w.windows)).suggested, w.of('Docs').frame], [false, there]);
  w.screens = [LAP]; await w.keeper.displays(w.windows);
  assert.deepEqual(w.of('Docs').frame, R, 'what the user chose for the laptop alone');
  await w.keeper.undo(w.windows);
  assert.deepEqual(w.of('Docs').frame, there, 'moves that happen by themselves can be undone as well');
});
test('auto-reposition is off: nothing moves, also when a workspace is shown; an app the user keeps for himself is neither moved nor hidden (R16)', async () => {
  const w = await two({ screens: [LAP, WIDE] });
  w.left.add('Notey'); await w.go('w1');
  assert.deepEqual(w.hid(), ['inbox', 'x.ts']);
  w.reposition = false; w.calls.length = 0; w.screens = [LAP]; w.of('Docs').frame = F(9);
  assert.equal(await w.keeper.displays(w.windows), undefined);
  await w.quit('Webby'); w.open('Webby', 'Docs'); await w.wait(3000); await w.go('w2'); await w.go('w1');
  assert.deepEqual([w.moved(), w.hid()], [0, ['inbox', 'x.ts']]);
});
test('a pinned sidebar: the windows of the workspace make room the next time they are put into place, the others never (B5)', async () => {
  const w = await two(); await w.go('w1'); const mail = w.of('inbox').frame;
  w.reserve = new Map([['lap', 300]]);
  await w.wait(5000); assert.deepEqual(w.of('Docs').frame, L, 'not by itself');
  await w.go('w1');
  assert.deepEqual([w.of('Docs').frame, w.of('inbox').frame], [{ x: 300, y: 40, width: 600, height: 960 }, mail]);
});
test('an app that puts its window back to where it wants it is told once more, and not again', async () => {
  const w = await two({ spaces: [space('w1', box('web', { app: 'chrome' }), DEV)] });
  const docs = w.open('Google Chrome', 'Real', { application_id: 'com.google.Chrome', frame: F(100) }); await w.wait(1500);
  await w.go('w1'); docs.frame = F(77); await w.wait(1500);
  assert.deepEqual(docs.frame, L);
  docs.frame = F(77); await w.wait(5000);
  assert.deepEqual(docs.frame, F(77), 'now it is the user');
});
test('a small window over everything else is neither hidden nor moved, nor gone to', async () => {
  const w = await two({ spaces: [space('w1', box('web', { app: 'chrome' })), space('w2', DEV)] }), chrome = { application_id: 'com.google.Chrome' };
  w.open('Google Chrome', 'Real', chrome); const small = w.open('Google Chrome', 'Picture in Picture', { ...chrome, frame: F(900) }); await w.wait(1500);
  assert.notEqual((await w.go('w1')).focus, small.id);
  await w.go('w2');
  assert.deepEqual([small.frame, small.parked, w.of('Real').parked], [F(900), false, true]);
});
test('the window of an app that was opened for a container goes to its place', async () => {
  const w = await two(); await w.go('w2');
  const late = w.open('Webby', 'project', { frame: F(5) }); await w.wait(1000);
  assert.deepEqual(late.frame, F(5));
  await w.keeper.bring('web', [late.id], w.windows, w.spaces[0]);
  assert.deepEqual(late.frame, L);
  await w.keeper.undo(w.windows);
  assert.deepEqual(late.frame, F(5));
});
test('removing the workspace that is shown brings back what it hid; so does showing all of them', async () => {
  const w = await two(); await w.go('w1'); await w.keeper.ended('w2', w.windows);
  assert.equal(w.hid().length, 3);
  await w.keeper.ended('w1', w.windows);
  assert.deepEqual([w.hid(), w.current()], [[], null]);
  await w.go('w1'); await w.keeper.showAll(w.windows);
  assert.deepEqual([w.hid(), w.current()], [[], null]);
  await w.keeper.undo(w.windows); assert.deepEqual([w.hid().length, w.current()], [3, 'w1'], 'that can be undone as well');
});
test('a window that will not be smaller stays in view, and is named', async () => {
  const w = await two({ smallest: { Devy: [1000, 500] } }), done = await w.go('w2');
  assert.deepEqual([w.of('x.ts').frame, done.stubborn], [{ x: 500, y: 40, width: 1000, height: 960 }, ['Devy']]);
});
test('a hidden window that will not be smaller says so only when it is back: it is put into view then', async () => {
  const w = await two({ lazy: true, smallest: { Devy: [1000, 500] } });
  await w.go('w1'); w.of('x.ts').frame = F(300); w.calls.length = 0; // it was moved while it could not be seen, so it has a way to go
  const done = await w.go('w2');
  assert.deepEqual([w.of('x.ts').frame, done.stubborn], [{ x: 500, y: 40, width: 1000, height: 960 }, ['Devy']]);
  assert.deepEqual(w.calls.map(([n]) => n), ['place', 'show', 'place', 'place', 'hide'], 'asked, back, asked again, drawn into view');
  await w.keeper.undo(w.windows);
  assert.deepEqual([w.of('x.ts').frame.x, w.of('x.ts').parked], [300, true], 'undone as a whole');
  w.smallest = {}; w.calls.length = 0; await w.go('w2');
  assert.equal(w.moved(), 1, 'one that fits is not moved twice');
});
test('an app that does not answer, a full screen, or a window another plugin hid does not stop the others', async () => {
  const w = await two({ refuse: { Maily: 'application_busy', Notey: 'resource_busy' } }); await w.go('w1');
  assert.deepEqual([w.hid(), w.of('Docs').frame], [['x.ts'], L]);
  w.refuse = {}; await w.keeper.undo(w.windows);
  assert.deepEqual(w.hid(), []);
});
test('a window that cannot be moved or hidden is not asked to (R18)', async () => {
  const w = await two(); Object.assign(w.of('todo'), { limits: ['move', 'hide', 'close', 'minimize'], reason: 'elevated' }); Object.assign(w.of('Docs'), { limits: ['move'] }); w.of('Docs').frame = F(1);
  await w.go('w1');
  assert.deepEqual([w.hid(), w.of('Docs').frame], [['inbox', 'x.ts'], F(1)]);
});
test('what cannot be written down is not moved', async () => {
  const w = await two(); await w.keeper.restore(w.windows); w.full = true; w.calls.length = 0;
  await assert.rejects(w.go('w1'));
  assert.deepEqual([w.calls, w.hid()], [[], []]);
});
test('an older Medeo: nothing is moved or hidden, and the windows are known all the same', async () => {
  const w = world({ old: true }); w.open('Webby', 'Docs'); await w.start(); await w.wait(3000);
  assert.deepEqual([w.keeper.on(), w.calls, w.recog.all().length], [false, [], 1]);
});
test('a workspace that is saved is the one that is shown, and nothing moves; a window that has a part of the place of its group goes back to that part (WF-4)', async () => {
  const w = world({ spaces: [space('w1', WEB, DEV), space('w2', box('mail', rule('Maily')))] }), top = { ...L, height: 480 }, low = { ...L, y: 520, height: 480 };
  const a = w.open('Webby', 'a', { frame: top }), b = w.open('Webby', 'b', { frame: low }); w.open('Devy', 'x', { frame: R }); w.open('Maily', 'm', { frame: F(300) });
  await w.start(); await w.wait(1500);
  const { regions, parts } = await w.keeper.present(w.spaces[0], w.windows); assert.deepEqual([regions, ['a', 'b', 'x'].map(t => parts.get(w.of(t).id).area)], [{ web: at('lap', ...LEFT), dev: at('lap', ...RIGHT) }, [[0, 0, 100, 50], [0, 50, 100, 50], undefined]]);
  await w.keeper.adopt(w.spaces[0], regions); assert.deepEqual([w.current(), w.moved(), w.hid()], ['w1', 0, []]);
  for (const o of [a, b]) w.recog.place(o, 'w1', { container: 'web', by: 'rule', at: w.clock, area: parts.get(o.id).area });
  await w.go('w2'); a.frame = F(10); b.frame = F(20); await w.go('w1'); assert.deepEqual([a.frame, b.frame], [top, low]);
});
test('nobody has laid it out here yet: nothing moves; once the user has agreed to it, its windows go to the places that are suggested', async () => {
  const w = world({ spaces: [space('w1', { ...WEB, priority: 'main' }, DEV)] }); w.open('Devy', 'x', { frame: F(300) }); w.open('Webby', 'Docs', { frame: F(100) }); await w.start(); await w.wait(1500);
  await w.go('w1'); assert.deepEqual([w.moved(), w.of('Docs').frame], [0, F(100)]);
  w.laid.add('w1'); assert.ok((await w.go('w1')).suggested); assert.deepEqual([w.of('Docs').frame, w.of('x').frame], [{ x: 0, y: 40, width: 1000, height: 960 }, { x: 1000, y: 40, width: 500, height: 960 }]);
});
test('a workspace that is opened bit by bit is undone as a whole (R12, add. 14.7)', async () => {
  const w = await two({ spaces: BOTH }); await w.quit('Webby'); const before = w.windows.map(o => [o.title, o.frame, o.parked]);
  const job = w.keeper.join(); await w.go('w1'); const late = w.open('Webby', 'Docs', { frame: F(5) }); await w.wait(1500); await w.keeper.bring('web', [late.id], w.windows, w.spaces[0]); job.done();
  assert.deepEqual([w.of('x.ts').frame, late.frame, w.hid()], [R, L, ['inbox', 'todo']]);
  await w.keeper.undo(w.windows); assert.deepEqual([w.windows.filter(o => o !== late).map(o => [o.title, o.frame, o.parked]), near(late.frame, F(5)), w.current()], [before, true, null]);
});
test('while the user drags a window nothing else moves (R12)', async () => {
  const w = await two({ spaces: BOTH }); await w.go('w1'); await w.wait(1500); await w.quit('Webby'); w.dragging = true; const docs = w.open('Webby', 'Docs', { frame: F(5) }); await w.wait(3000); assert.deepEqual(docs.frame, F(5));
  w.dragging = false; await w.wait(1000); assert.deepEqual(docs.frame, L);
});
