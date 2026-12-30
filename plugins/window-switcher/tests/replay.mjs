// Plays a recording of windows (scripts/record-windows.mjs) to the keeper and says what it did about them.
//
// `setup`: `containers` and `workspaces` as they are stored, `regions` by container, `pins`: windows put somewhere by hand at the
// start, and `do`: what the user does, `{ at, show: workspace }`. Without a setup every app gets a container and a place, and the
// workspace with all of them is shown at the start.
import { STASH, containerOf } from '../src/containers.ts';
import { keeper } from '../src/keeper.ts';
import { shelf } from '../src/store.ts';
import * as ws from '../src/workspaces.ts';

const LEFT = [0, 0, 0.5, 1], RIGHT = [0.5, 0, 0.5, 1];
export async function replay({ events, setup }) {
  let clock = 0, windows = [], screens = [], due, made = 0, pins = new Map();
  const rows = new Map(), ours = new Map(), disk = new Map(), acts = [], times = [];
  let config = setup;
  const tell = (what, ids) => { if (ids.length) acts.push([clock, what, ids.join(' ')]); };
  const now = id => ({ ...rows.get(id), parked: false, role: 'standard', document_key: '', ...rows.get(id), ...ours.get(id) });
  const change = (id, more) => ours.set(id, { ...ours.get(id), ...more });
  const ports = {
    now: () => clock, id: () => `m${++made}`, salt: () => 'salt', print: async text => `#${text}`, screens: async () => screens,
    place: async items => { tell('place', items.map(i => i.id)); return items.map(({ id, ...frame }) => { change(id, { frame }); return { id, frame, resized: true }; }); },
    hide: async ids => { tell('hide', ids); for (const id of ids) change(id, { parked: true, hidden: true }); return ids.map(id => ({ id, by: 'application' })); },
    show: async (ids = [...rows.keys()].filter(id => now(id).parked)) => { tell('show', ids); for (const id of ids) change(id, { parked: false, hidden: false }); return ids.map(id => ({ id, by: 'application', frame: now(id).frame })); },
    names: w => [w.application], where: list => ws.places(list, { containers: config.containers, pins }, config.workspaces, undefined, keep.unsure), rule: w => containerOf(w, config.containers, new Map())?.id ?? null,
    exists: id => id === STASH || config.containers.some(c => c.id === id), main: () => new Set(), pins: () => pins, pin: (w, container) => { pins = new Map(pins).set(w.id, { app: w.application_id, container }); },
    later: ms => { due = Math.min(due ?? Infinity, clock + ms); },
  };
  let keep = keeper(ports, shelf({ get: async key => structuredClone(disk.get(key) ?? null), set: async (key, value) => { disk.set(key, structuredClone(value)); } }));
  const shown = () => config.workspaces.workspaces.find(w => w.id === keep.current())?.containers ?? [];
  const look = async () => { windows = [...rows.keys()].map(now); if (keep.watching()) await keep.observe(windows, shown()); };
  /** What the keeper asked to look at again, up to this moment. */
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
  const steps = [...events.map(event => ({ at: event.at, event })), ...(setup?.do ?? []).map(act => ({ at: act.at, act }))].sort((a, b) => a.at - b.at);
  for (const [n, { at, event, act }] of steps.entries()) {
    await pass(at);
    if (event) {
      if (event.restart) { rows.clear(); ours.clear(); pins = new Map(); keep = keeper(ports, shelf({ get: async key => structuredClone(disk.get(key) ?? null), set: async (key, value) => { disk.set(key, structuredClone(value)); } })); }
      if (event.screens) screens = event.screens;
      take(event);
      if (n === 0 && !config) {
        const shot = ws.snapshot({ containers: [], pins }, [...rows.values()], undefined, () => `c${++made}`);
        config = { containers: shot.state.containers, workspaces: { version: 2, workspaces: [{ id: 'all', name: 'All', containers: shot.containers, hotkey: { mac: null, windows: null } }], extras: {} }, regions: Object.fromEntries(shot.containers.map((id, i) => [id, { display: screens[0].uuid, area: i % 2 ? RIGHT : LEFT }])), do: [] };
      }
      if (n === 0 || event.restart) await keep.load(true);
      if (n === 0) {
        for (const [id, container] of Object.entries(config.pins ?? {})) pins.set(id, { app: rows.get(id).application_id, container });
        for (const [container, region] of Object.entries(config.regions)) await keep.setRegion(container, region, []);
        if (!setup) { times.push(at); await keep.show(config.workspaces.workspaces[0], [...rows.keys()].map(now), 'auto'); }
      }
      if (event.screens && n) { times.push(at); await keep.displays([...rows.keys()].map(now)); }
      if (event.restart) times.push(at);
    } else { times.push(at); await keep.show(config.workspaces.workspaces.find(w => w.id === act.show), [...rows.keys()].map(now), 'auto'); }
    await look(); await keep.flush();
  }
  await pass(clock + 90_000);
  return { acts, times, unsure: [...keep.unsure], places: Object.fromEntries([...rows.keys()].map(now).map(({ id, frame: f }) => [id, `${f.x} ${f.y} ${f.width} ${f.height}`])) };
}
