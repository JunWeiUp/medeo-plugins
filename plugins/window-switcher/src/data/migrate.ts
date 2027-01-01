// From 0.3.0 to workspaces that have containers of their own. Plain functions: src/data/store.ts writes what comes out.
//
// Every id is worked out from the old ones. So whoever is interrupted does it again and gets the same, and two devices that do it on
// their own end up with one of each.
import type { ManagedScreen } from '@one2x/medeo-plugin-sdk';
import { LEARN_LETTERS } from '../defaults.ts';
import { digest, fold } from '../text.ts';
import { PACKAGED, book as bookOf, identify, listed, ownId, settingOf, setApp, type Catalog } from './catalog.ts';
import { isChord, tidyChord } from './chords.ts';
import * as displays from './displays.ts';
import type { Old, OldContainer } from './legacy.ts';
import { type AppSetting, type Displays, type Files, type Here, type LearnedAbbreviation, type Now, type ScreenRegion, type Shared, type State, type System, type WindowBinding, type WindowContainer, type Workspace } from './types.ts';

export interface Context {
  now: number; system: System; screens: readonly ManagedScreen[]; catalog?: Catalog;
  /** `工作区 3`, and what a set of so many displays is called; `screens`: they are the ones that are there now. */
  name(n: number): string; displays(count: number, screens?: readonly ManagedScreen[]): string;
}
export interface Made { shared: Shared; displays: Displays; here: Pick<Here, 'reposition' | 'laid'>; now: Now; bindings: WindowBinding[]; files: Files; state: State }
const idOf = (...parts: string[]) => digest(parts.join('\0'));
/** The workspace of the containers no workspace had. */
export const REST = 'rest';
export const NOTHING = (now: number): State => ({ format: 1, imported: { at: now, containers: 0, workspaces: 0, skipped: { containers: 0, parts: [] }, ids: [] } });

export function convert(old: Old, { now, system, screens, catalog = PACKAGED, name, displays: named }: Context): Made {
  // -------------------------------------------------------------- apps: what the user said, and those only a rule knows
  let settings: AppSetting[] = [];
  const catalogOnly = bookOf([], catalog), other = system === 'mac' ? 'windows' : 'mac';
  for (const { names, mac, windows } of old.apps) {
    const keys = [...mac, ...windows], id = catalogOnly.of({ keys }), known = catalogOnly.app(id) ? id : names.map(n => catalogOnly.of({ name: n })).find(n => catalogOnly.app(n)) ?? ownId(names[0]);
    const app = catalogOnly.app(known), have = new Set((app ? catalogOnly.names(known) : []).map(fold)), was = settingOf(settings, known);
    const news = { names: names.filter(n => !have.has(fold(n))), mac: mac.filter(i => !app?.mac.some(k => listed(k) === listed(i))), windows: windows.filter(i => !app?.windows.some(k => listed(k) === listed(i))) };
    const joined = (a: string[] | undefined, b: string[]) => { const all = [...new Set([...a ?? [], ...b])]; return all.length ? { list: all } : undefined; };
    const [n, m, w] = [joined(was.names, news.names), joined(was.mac, news.mac), joined(was.windows, news.windows)];
    settings = setApp(settings, known, { ...(n ? { names: n.list } : {}), ...(m ? { mac: m.list } : {}), ...(w ? { windows: w.list } : {}) });
  }
  let book = bookOf(settings, catalog);
  const learnApp = (app: string, ids: string[]): string => {
    const id = book.of({ name: app, ids });
    if (book.app(id)) return id;
    const by = (s: System) => { const all = ids.filter(i => identify(i).system === s).map(i => s === 'mac' ? i : identify(i).key); return all.length ? { [s]: all } : {}; };
    settings = setApp(settings, id, { names: [app || ids[0]], ...by(system), ...by(other) }); book = bookOf(settings, catalog);
    return id;
  };
  for (const c of old.containers) for (const r of c.rules) learnApp(r.app, r.ids);
  for (const key of old.leave) {
    let id = book.of({ keys: [key] });
    if (!book.app(id)) { settings = setApp(settings, id, { names: [key], [/\.exe$|_[a-z0-9]{13}$/.test(key) ? 'windows' : 'mac']: [key] }); book = bookOf(settings, catalog); id = book.of({ keys: [key] }); }
    settings = setApp(settings, id, { move: false });
  }

  // -------------------------------------------------------------- workspaces, each with containers of its own
  const bySlot = [...old.containers].sort((a, b) => a.slot - b.slot), used = new Set(old.workspaces.flatMap(w => w.containers)), copies = new Map<string, { workspace: string; container: string }[]>();
  const copy = (workspace: string, from: string, list: OldContainer[]): WindowContainer[] => list.map((c, i) => {
    const id = idOf(from, c.id), main = list.some(o => o.role === 'main') ? c.role === 'main' : i === 0, capacity = c.capacity && c.capacity > 0 && c.capacity < 100 ? c.capacity : null;
    copies.set(c.id, [...copies.get(c.id) ?? [], { workspace, container: id }]);
    return {
      id, name: c.name, icon: '', order: i + 1, priority: main ? 'main' : 'side', capacity, overflow: capacity !== null && c.overflow !== 'stack' ? 'stash' : 'stack',
      rules: c.rules.map(r => ({ app: book.of({ name: r.app, ids: r.ids }), ...(r.title ? { title: r.title } : {}) })), windows: [], urls: c.urls.slice(0, 8),
    };
  });
  const keysOf = (keys: string | null) => keys && isChord(keys) ? tidyChord(keys) : null;
  const workspaces: Workspace[] = old.workspaces.map((w, i) => { const id = idOf('workspace', w.id); return { id, name: w.name, icon: '', order: i + 1, hotkey: { mac: keysOf(w.hotkey.mac), windows: keysOf(w.hotkey.windows) }, openMissing: true, containers: copy(id, w.id, bySlot.filter(c => w.containers.includes(c.id))) }; });
  const rest = bySlot.filter(c => !used.has(c.id));
  if (rest.length) {
    const taken = new Set(workspaces.map(w => fold(w.name)));
    let n = 1;
    while (taken.has(fold(name(n)))) n++;
    workspaces.push({ id: REST, name: name(n), icon: '', order: workspaces.length + 1, hotkey: { mac: null, windows: null }, openMissing: true, containers: copy(REST, REST, rest) });
  }

  // -------------------------------------------------------------- where they are on this computer
  let places: Displays = displays.NONE;
  for (const l of [...old.layouts].sort((a, b) => b.used - a.used).slice(0, 12)) {
    const id = idOf('displays', ...[...l.displays].sort()), layouts: Displays['configurations'][number]['layouts'] = {};
    for (const [container, r] of Object.entries(l.regions)) for (const to of copies.get(container) ?? []) {
      const at: ScreenRegion | null | undefined = r === null ? null : displays.packed(r, l.displays);
      if (at !== undefined) layouts[to.workspace] = { ...layouts[to.workspace], [to.container]: at };
    }
    // A container without a place had none: its windows stayed where they were, and still do.
    for (const w of workspaces) if (layouts[w.id]) layouts[w.id] = { ...Object.fromEntries(w.containers.map(c => [c.id, null])), ...layouts[w.id] };
    const there = displays.keysOf(screens).map(k => k.key), same = l.displays.length === there.length && l.displays.every(d => there.includes(d));
    places = { configurations: [...places.configurations, { id, name: named(l.displays.length, same ? screens : undefined), used: l.used, displays: [], layouts }], screens: { ...places.screens, [id]: l.displays } };
  }
  // Those that are there now learn where they are; the others do when they come back.
  if (screens.length && displays.current(places, screens)) places = displays.ensure(places, screens, now, s => named(s.length, s)).all;

  // -------------------------------------------------------------- windows: their titles come when they are seen again
  const bindings: WindowBinding[] = old.marks.map(m => {
    const known = book.of({ keys: [m.app] }), at = m.seen, placed: WindowBinding['places'] = {};
    if (m.pin === null) for (const w of workspaces) placed[w.id] = { container: null, by: 'hand', at };
    else if (m.pin !== undefined) for (const to of copies.get(m.pin) ?? []) placed[to.workspace] = { container: to.container, by: 'hand', at };
    return {
      id: idOf('window', m.id), app: book.app(known) ? known : '', title: '', ...(m.doc ? { documentKey: m.doc } : {}), seen: at, places: placed, ...(m.pin === 'stash' ? { stash: at } : {}), tells: `${m.doc ? 'd' : ''}${m.title ? 't' : ''}${m.only ? 'o' : ''}`,
      ...(m.open ? {} : { closed: m.closed ?? m.seen }), ...(m.before ? { before: m.before } : {}), ...(m.at ? { at: m.at } : {}), print: { app: m.app, salt: old.salt, title: m.title, only: m.only },
    };
  });
  const letters = old.choices.filter(c => [...c.text].length <= LEARN_LETTERS), learned: LearnedAbbreviation[] = letters.map((c, i) => ({ text: c.text, app: book.of({ keys: [c.app] }), at: now - i }));
  const shown = workspaces.find(w => w.id === idOf('workspace', old.current ?? ''));
  return {
    shared: { workspaces, apps: settings, ignore: [], learned }, displays: places, bindings, here: { reposition: !old.paused, laid: [...new Set(places.configurations.flatMap(c => Object.keys(c.layouts)))] },
    now: shown ? { workspace: shown.id, last: shown.id, definition: shown } : { workspace: null },
    files: Object.fromEntries(Object.entries(old.files).flatMap(([id, list]) => (copies.get(id) ?? []).map(to => [to.container, list]))),
    state: {
      format: 1, ...(letters.length && old.choiceSalt ? { prints: { salt: old.choiceSalt, titles: Object.fromEntries(letters.map(c => [c.text, c.print])) } } : {}),
      imported: { at: now, containers: old.containers.length, workspaces: old.workspaces.length, skipped: old.skipped, ids: [...workspaces.flatMap(w => [`w-${w.id}`, ...w.containers.map(c => `c-${c.id}`)]), ...settings.map(s => `a-${s.id}`)] },
    },
  };
}

/** Nothing got lost on the way: every container is somewhere with every rule, address and file it had. Says what is missing. */
export function missing(old: Old, { shared, files }: Made): string[] {
  const all = shared.workspaces.flatMap(w => w.containers.map(c => ({ w, c }))), out: string[] = [];
  for (const o of old.containers) {
    const homes = old.workspaces.filter(w => w.containers.includes(o.id)), ids = homes.length ? homes.map(w => idOf(w.id, o.id)) : [idOf(REST, o.id)];
    for (const id of ids) {
      const c = all.find(x => x.c.id === id)?.c;
      if (!c) out.push(`container ${o.id}`);
      else if (c.rules.length !== o.rules.length || c.rules.some((r, i) => !r.app || (r.title ?? '') !== (o.rules[i].title ?? ''))) out.push(`rules of ${o.id}`);
      else if (c.urls.length !== Math.min(8, o.urls.length) || (files[id]?.length ?? 0) !== (old.files[o.id]?.length ?? 0)) out.push(`files of ${o.id}`);
    }
  }
  return [...out, ...old.workspaces.filter(w => !shared.workspaces.some(o => o.name === w.name)).map(w => `workspace ${w.id}`)];
}
