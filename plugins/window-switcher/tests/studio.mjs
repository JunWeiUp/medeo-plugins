// The pretended desktop (tests/world.mjs) with apps that can be opened, and the launch engine on it, on a clock that only moves when a test says so.
import assert from 'node:assert/strict';
import { ownId } from '../src/data/catalog.ts';
import * as ws from '../src/data/workspaces.ts';
import { launching } from '../src/launch.ts';
import { wants } from '../src/wants.ts';
import { DEV, F, LEFT, RIGHT, WEB, at, box, known, rule, space, world } from './world.mjs';
export { DEV, F, L, R, WEB, near, space } from './world.mjs';
export { ownId } from '../src/data/catalog.ts';

/** The desktop of the keeper with apps that can be opened. `apps`: by name, the titles of the windows each opens (`titles`), after how long
 * (`ms`), what goes wrong the first times (`errors`), and whether it comes forward by itself (`forward`). */
export async function studio({ spaces = [space('w1', { ...WEB, priority: 'side' }, { ...DEV, priority: 'main' }), space('w2', box('mail', rule('Maily')))], apps = {}, start = w => { w.open('Findy', 'Downloads', { frame: F(900), focused: true }); }, areas = [['web', LEFT], ['dev', RIGHT]] } = {}) {
  const w = world({ spaces }); Object.assign(w, { course: 0, touched: w.clock - 60_000, pointer: { x: 1400, y: 900 }, opened: [], views: [], errors: [], tries: [], queue: [], over: undefined });
  start(w); await w.start(); await w.wait(1500); for (const [id, area] of areas) if (w.spaces.some(s => s.containers.some(c => c.id === id))) await w.region(id, at('lap', ...area)); await w.wait(500); w.touched = w.clock - 60_000;
  const settle = () => new Promise(done => setImmediate(done)), later = (ms, run) => { const one = { at: w.clock + ms, run }; w.queue.push(one); return () => { w.queue = w.queue.filter(o => o !== one); }; };
  w.front = id => { for (const o of w.windows) o.focused = o.id === id; const one = w.windows.find(o => o.id === id); if (one) w.windows = [one, ...w.windows.filter(o => o !== one)]; };
  /** The user clicks into it, or types. */
  w.click = o => { w.touched = w.clock; w.pointer = { x: o.frame.x + 20, y: o.frame.y + 20 }; w.front(o.id); }; w.type = () => { w.touched = w.clock; };
  const named = new Map([...Object.keys(apps), 'Webby', 'Devy', 'Maily', 'Notey'].map(name => [ownId(name), name])), pause = ms => new Promise(done => later(ms, done));
  w.engine = launching({
    now: () => w.clock, after: later, pause, read: async () => ({ state: 'ready', revision: 1, windows: w.windows }), changed: () => {}, keep: () => w.keeper, windows: () => w.recog, book: () => known, hiding: () => 'auto', shown: () => w.current(), course: () => w.course, repositions: () => w.reposition,
    mine: (o, list) => !!w.disk.now?.containers.some(c => c.id === ws.assign(list, w.disk.now, { book: known, binding: id => w.recog.of(id), unsure: w.recog.unsure }).get(o.id)?.container),
    async open(id, targets) {
      const name = named.get(id), app = apps[name] ?? {}; w.opened.push([name, ...targets.length ? [targets.join()] : []]); assert.equal(w.opening, undefined, 'one at a time'); w.opening = name; await pause(app.start ?? 200); w.opening = undefined;
      const error = app.errors?.shift(); if (error) return error;
      (app.titles ?? [`${name} 1`]).forEach((title, i) => later((app.ms ?? 300) + i * (app.between ?? 100), () => { const one = w.open(name, title, { frame: F(20 + 30 * w.opened.length), ...app.more }); if (app.forward) w.front(one.id); })); return undefined;
    },
    pointer: async () => ({ ...w.pointer, idle_ms: w.clock - w.touched }), activate: async id => { w.front(id); }, row: want => ({ icon: '', name: named.get(want.app) ?? want.app, title: want.title }), name: o => ({ icon: '', name: o.application, title: o.title }),
    draw: view => { w.view = view; if (view) w.views.push(structuredClone(view)); }, finished: what => { w.over = what; }, tried: want => w.tries.push(want.id), failed: what => error => { w.errors.push(`${what}: ${error.message ?? error}`); },
  });
  /** Time passes: what is due happens, and the windows are looked at. */
  w.pass = async ms => { for (const end = w.clock + ms; w.clock < end;) { w.clock += 100; for (const one of w.queue.filter(o => o.at <= w.clock).sort((a, b) => a.at - b.at)) { w.queue = w.queue.filter(o => o !== one); one.run(); await settle(); } if (w.clock % 200 === 0) { await w.keeper.observe(w.windows); void w.engine.tick(); } for (let i = 0; i < 6; i++) await settle(); } };
  w.items = (id = 'w1', more = {}) => { const s = w.spaces.find(o => o.id === id), placed = ws.assign(w.windows, s, { book: known, binding: i => w.recog.of(i), unsure: w.recog.unsure }); return wants(s, { windows: w.windows, placed, bindings: w.recog.all(), of: i => w.recog.of(i), book: known, forKind: () => undefined, ignored: () => false }).map(want => ({ want, stage: 'waiting', targets: [], tried: 0, maybe: [], ...more[want.title || want.app] })); };
  w.launch = async (id = 'w1', items = w.items(id), open = false) => { w.course++; const job = w.keeper.join(); if (open) { const done = await w.keeper.show(w.spaces.find(s => s.id === id), w.windows, 'auto'); w.front(done.focus); } void w.engine.start(w.spaces.find(s => s.id === id), items, w.windows, open, job); for (let i = 0; i < 6; i++) await settle(); };
  w.now = () => w.view && [w.view.over, `${w.view.done}/${w.view.total}`, ...w.view.rows.map(r => `${r.name} ${r.title}: ${r.stage}`)]; w.focus = () => w.windows.find(o => o.focused)?.title;
  return w;
}
export const stages = (w, name) => [...new Set(w.views.map(v => v.rows.find(r => r.name === name)?.stage).filter(Boolean))];
