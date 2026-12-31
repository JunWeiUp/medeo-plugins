// Plays a recording of windows (scripts/record-windows.mjs) to the recognizer and the keeper and says what they did about them.
//
// `setup`, as 0.3.0 stored it: `containers` and `workspaces`, `regions` by container, `pins`: windows put somewhere by hand at the
// start, and `do`: what the user does, `{ at, show: workspace }`. Without a setup every app gets a container and a place, and the
// workspace with all of them is shown at the start.
import { recognizer } from '../src/data/bindings.ts';
import { BUILT_IN as book } from '../src/data/catalog.ts';
import * as displays from '../src/data/displays.ts';
import * as ws from '../src/data/workspaces.ts';
import { keeper } from '../src/keeper.ts';
import { roleOf } from '../src/rows.ts';

const LEFT = [0, 0, 0.5, 1], RIGHT = [0.5, 0, 0.5, 1];
export const isAside = w => roleOf(w, book) === 'ignore';
export async function replay({ events, setup }) {
  let clock = 0, windows = [], screens = [], due, made = 0, config, known, keep;
  const rows = new Map(), ours = new Map(), disk = { bindings: [], displays: displays.NONE, hidden: [] }, acts = [], times = [];
  const tell = (what, ids) => { if (ids.length) acts.push([clock, what, ids.join(' ')]); };
  const now = id => ({ ...rows.get(id), parked: false, role: 'standard', document_key: '', ...rows.get(id), ...ours.get(id) });
  const change = (id, more) => ours.set(id, { ...ours.get(id), ...more }), later = ms => { due = Math.min(due ?? Infinity, clock + ms); };
  const containers = () => config?.spaces.flatMap(s => s.containers) ?? [];
  function start() {
    known = recognizer({ now: () => clock, id: () => `m${++made}`, system: 'mac', book: () => book, print: async text => text, workspace: () => disk.now?.id ?? config.spaces[0].id, rule: w => ws.byRule(w, disk.now ?? config.spaces[0], book)?.id ?? null, exists: id => containers().some(c => c.id === id), later, changed: () => {} }, structuredClone(disk.bindings));
    keep = keeper({
      now: () => clock, pause: async () => {}, laid: () => false, hidden: () => disk.hidden, setHidden: ids => { disk.hidden = ids; }, hiding: () => 'auto', dragging: () => false, screens: async () => screens, windows: known, workspace: () => disk.now, renew: async () => (() => disk.now)(), setWorkspace: async s => { disk.now = structuredClone(s); }, assigned: (list, s) => ws.assign(list, s, { book, binding: id => known.of(id), unsure: known.unsure }),
      displays: () => disk.displays, setDisplays: async next => { disk.displays = structuredClone(next); }, nameOf: s => String(s.length), reserve: () => new Map(), repositions: () => true, leave: w => !!book.traits(w.application_id).leave, aside: isAside, traits: w => book.traits(w.application_id), later, flush: async () => { disk.bindings = known.stored(); },
      place: async items => { tell('place', items.map(i => i.id)); return items.map(({ id, ...frame }) => { change(id, { frame }); return { id, frame, resized: true }; }); },
      hide: async ids => { tell('hide', ids); for (const id of ids) change(id, { parked: true, hidden: true }); return ids.map(id => ({ id, by: 'application' })); },
      show: async (ids = [...rows.keys()].filter(id => now(id).parked)) => { tell('show', ids); for (const id of ids) change(id, { parked: false, hidden: false }); return ids.map(id => ({ id, by: 'application', frame: now(id).frame })); },
    });
    return keep.load(true);
  }
  const look = async () => { windows = [...rows.keys()].map(now); await keep.observe(windows); };
  /** What was asked to be looked at again, up to this moment. */
  const pass = async until => { while (due !== undefined && due <= until) { clock = Math.max(clock, due); due = undefined; await look(); } clock = until; };
  function take({ windows: changed = [], gone = [], order }) {
    for (const id of gone) { rows.delete(id); ours.delete(id); }
    for (const w of changed) {
      const before = rows.get(w.id), mine = ours.get(w.id);
      // What the recording says of a place counts again once somebody else has changed it.
      if (before && mine?.frame && JSON.stringify(before.frame) !== JSON.stringify(w.frame)) { const { frame: _, ...rest } = mine; ours.set(w.id, rest); }
      rows.set(w.id, w);
    }
    if (order) { const all = new Map(rows); rows.clear(); for (const id of order) if (all.has(id)) rows.set(id, all.get(id)); }
  }
  /** A workspace with a container for each of these, by app. */
  const space = (id, boxes) => ({ id, name: id, icon: '', order: 1, hotkey: { mac: null, windows: null }, openMissing: true, containers: boxes.map((c, i) => ({ ...ws.newContainer(c.name, { id: c.id, rules: c.rules }), order: i + 1 })) });
  const steps = [...events.map(event => ({ at: event.at, event })), ...(setup?.do ?? []).map(act => ({ at: act.at, act }))].sort((a, b) => a.at - b.at);
  for (const [n, { at, event, act }] of steps.entries()) {
    await pass(at);
    if (event) {
      if (event.restart) { rows.clear(); ours.clear(); }
      if (event.screens) screens = event.screens;
      take(event);
      if (n === 0) {
        if (setup) config = { ...setup, spaces: setup.workspaces.workspaces.map(s => space(s.id, s.containers.map(id => { const c = setup.containers.find(c => c.id === id); return { ...c, rules: c.rules.map(({ app, ids, title }) => ({ app: book.of({ name: app, ids }), ...(title ? { title } : {}) })) }; }))) };
        else { const apps = [...new Set([...rows.values()].map(w => book.ofWindow(w)))].map((app, i) => ({ id: `c${i}`, name: app, rules: [{ app }] })); config = { spaces: [space('all', apps)], regions: Object.fromEntries(apps.map((c, i) => [c.id, { display: screens[0].uuid, area: i % 2 ? RIGHT : LEFT }])), pins: {}, do: [] }; }
      }
      if (n === 0 || event.restart) await start();
      if (n === 0) {
        await look(); await pass(clock + 1);
        for (const [id, container] of Object.entries(config.pins ?? {})) known.place(now(id), config.spaces[0].id, { container, by: 'hand', at: clock });
        for (const [container, region] of Object.entries(config.regions)) await keep.setRegion(container, region, [], config.spaces[0]);
        if (!setup) { times.push(at); await keep.show(config.spaces[0], [...rows.keys()].map(now), 'auto'); }
      }
      if (event.screens && n) { times.push(at); await keep.displays([...rows.keys()].map(now)); }
      if (event.restart) times.push(at);
    } else { times.push(at); await keep.show(config.spaces.find(w => w.id === act.show), [...rows.keys()].map(now), 'auto'); }
    await look(); disk.bindings = known.stored();
  }
  await pass(clock + 90_000);
  return { acts, times, unsure: [...known.unsure], places: Object.fromEntries([...rows.keys()].map(now).map(({ id, frame: f }) => [id, `${f.x} ${f.y} ${f.width} ${f.height}`])) };
}
