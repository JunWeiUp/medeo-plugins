// A pretended desktop for the parts that decide about windows: windows that move, hide, refuse, quit and come back with other ids, on a clock
// that only moves when a test says so.
import { recognizer } from '../src/data/bindings.ts';
import { book, ownId } from '../src/data/catalog.ts';
import * as displays from '../src/data/displays.ts';
import * as ws from '../src/data/workspaces.ts';
import { keeper } from '../src/keeper.ts';
import { roleOf } from '../src/rows.ts';
import { digest } from '../src/text.ts';

export const F = (x, y = 40, width = 500, height = 400) => ({ x, y, width, height }), known = book();
export const screen = (uuid, x, width = 1500, height = 1000) => ({ id: `n-${uuid}`, uuid, name: uuid, primary: x === 0, scale: 2, frame: { x, y: 0, width, height }, visible_frame: { x, y: 40, width, height: height - 40 } });
export const LAP = screen('lap', 0), WIDE = screen('wide', 1500, 3000, 1640);
export const rule = (app, title) => ({ app: ownId(app), ...(title ? { title } : {}) });
export const box = (id, ...rules) => ws.newContainer(id, { id, rules });
export const space = (id, ...containers) => ({ id, name: id, icon: '', order: 1, hotkey: { mac: null, windows: null }, openMissing: true, containers: containers.map((c, i) => ({ ...c, order: i + 1 })) });
export const WEB = box('web', rule('Webby')), DEV = box('dev', rule('Devy'));

export function world(options = {}) {
  const w = { clock: 1_000_000_000_000, run: 1, windows: [], screens: [LAP], disk: { bindings: [], displays: displays.NONE, hidden: [] }, calls: [], smallest: {}, refuse: {}, timers: [], reposition: true, hiding: 'auto', dragging: false, laid: new Set(), left: new Set(), ignored: new Set(), reserve: new Map(), spaces: [space('w1', WEB), space('w2', DEV)], ...options };
  let next = 0;
  w.open = (app, title, more = {}) => { const one = { id: `r${w.run}-${++next}`, title, application: app, application_id: `id.${app}`, frame: F(0), minimized: false, hidden: false, fullscreen: false, focused: false, parked: false, role: 'standard', document_key: '', ...more }; w.windows.unshift(one); return one; };
  w.of = title => w.windows.find(o => o.title === title);
  const save = (key, value) => { if (w.full) throw new Error('storage_quota'); w.disk[key] = structuredClone(value); };
  const row = (id, make) => { const one = w.windows.find(o => o.id === id); if (!one) return { id, error: 'resource_missing' }; if (w.refuse[one.application]) return { id, error: w.refuse[one.application] }; return { id, ...make(one) }; };
  const where = (windows, workspace) => ws.assign(windows, workspace, { book: known, binding: id => w.recog.of(id), unsure: w.recog.unsure });
  const ports = {
    now: () => w.clock, pause: async ms => { w.clock += ms; w.dragging = false; }, laid: id => w.laid.has(id), hidden: () => w.disk.hidden, setHidden: ids => save('hidden', ids), hiding: () => w.hiding, dragging: () => w.dragging, screens: async () => w.screens, workspace: () => w.disk.now, setWorkspace: async s => { save('now', s); }, renew: async () => w.disk.now && (w.renewed?.(w.disk.now) ?? w.disk.now), assigned: where, nameOf: s => `${s.length}`, reserve: () => w.reserve, repositions: () => w.reposition, leave: o => w.left.has(o.application),
    displays: () => w.disk.displays, setDisplays: async next => save('displays', next), aside: o => roleOf(o, known) === 'ignore' || w.ignored.has(o.application), traits: o => known.traits(o.application_id), later: ms => w.timers.push(ms), flush: async () => save('bindings', w.recog.stored()),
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
export const at = (display, ...area) => ({ display, area }), LEFT = [0, 0, 0.5, 1], RIGHT = [0.5, 0, 0.5, 1];
/** Webby on the left half, Devy on the right one, Maily and Notey besides. */
export async function two(options) {
  const w = world(options);
  w.open('Notey', 'todo', { frame: F(700) }); w.open('Maily', 'inbox', { frame: F(600) }); w.open('Devy', 'x.ts', { frame: F(300) }); w.open('Webby', 'Docs', { frame: F(100) }); w.windows[0].focused = true;
  await w.start(); await w.wait(1500);
  for (const [id, area] of [['web', LEFT], ['dev', RIGHT]]) if (w.spaces.some(s => s.containers.some(c => c.id === id))) await w.region(id, at('lap', ...area));
  return w;
}
export const near = (a, b) => Object.keys(b).every(k => Math.abs(a[k] - b[k]) <= 12);
export const L = { x: 0, y: 40, width: 750, height: 960 }, R = { x: 750, y: 40, width: 750, height: 960 }, BOTH = [space('w1', WEB, DEV)];
