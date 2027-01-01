// What goes to the account and what comes from it: records made of fields, merged field by field (`storage.sync_*`, in a collection of
// their own). Plain functions over plain data; src/data/syncer.ts talks to Medeo.
//
// Records are made from `Shared`, `Device` and `Displays`, and from nothing else. None of them has a field for the title of a window, so
// none can be in here (R5); tests/records.test.mjs looks for one all the same.
import { canonical, digest, isId, isObject, same } from '../text.ts';
import * as parse from './parse.ts';
import type { Device, DisplayConfiguration, Displays, LearnedAbbreviation, Shared, WindowContainer, Workspace } from './types.ts';

export type Fields = Record<string, unknown>;
export interface Entry { id: string; fields: Fields }
/** What Medeo takes: the fields that are set, `null` for one that is taken away, or a deletion. `create`: only when there never was one. */
export type Item = (Entry & { create?: true }) | { id: string; deleted: true };
/** The part of the account these records are in. Medeo's main program looks there for `w-` when somebody signs in on a new computer. */
export const COLLECTION = 'workspaces';
type Kind = 'w-' | 'c-' | 'a-' | 'g-' | 'k-' | 'd-' | 'y-';
const kindOf = (key: string) => key.slice(0, 2) as Kind;
const FIELDS: Record<Exclude<Kind, 'k-'>, readonly string[]> = {
  'w-': ['name', 'icon', 'order', 'open_missing', 'trashed'], 'c-': ['workspace', 'name', 'icon', 'order', 'priority', 'capacity', 'overflow', 'rules', 'windows', 'urls'],
  'a-': ['names', 'mac', 'windows', 'category', 'show', 'move', 'pause_keys', 'instead'], 'g-': ['app', 'title'], 'd-': ['name', 'system', 'seen'], 'y-': ['name', 'used', 'displays'],
};
/** A field this version knows. One of a later version stays as it is, here and there. */
const knows = (kind: Kind, name: string) => kind === 'k-' ? /^t_[0-9a-f]{2,48}$/.test(name) : FIELDS[kind]?.includes(name) || (kind === 'y-' && /^r_[a-z0-9]{1,24}$/.test(name));
const isKind = (key: string) => kindOf(key) === 'k-' || kindOf(key) in FIELDS;
/** Medeo would refuse another one; nobody makes such ids. */
const sendable = (key: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(key);
/** Nothing is as good as empty: it is not sent, and a list that became empty is taken away. */
const filled = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
const print = (value: unknown) => value === undefined || value === null ? '' : digest(canonical(value)).slice(-8);

// ---------------------------------------------------------------- from here
const hex = (text: string) => [...new TextEncoder().encode(text)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = (text: string) => new TextDecoder().decode(new Uint8Array((text.match(/../g) ?? []).map(b => parseInt(b, 16))));
/** One of sixteen, so that no record gets too large. */
const shelf = (text: string) => `k-${(parseInt(digest(text).slice(-3), 36) % 16).toString(16)}`;
/** This computer, as the others may see it. */
export interface Own { device: Device; displays: Displays }
export function toRecords(shared: Shared, own?: Own): Map<string, Fields> {
  const out = new Map<string, Fields>(), set = (key: string, fields: Fields) => { out.set(key, { ...out.get(key), ...filled(fields) }); };
  for (const w of shared.workspaces) {
    // Workspace hotkeys stay on this computer (sync.what / plan 5 #11); never upload `mac` or `windows` keys.
    set(`w-${w.id}`, { name: w.name, icon: w.icon, order: w.order, open_missing: w.openMissing, trashed: w.trashed });
    for (const c of w.containers) set(`c-${c.id}`, { workspace: w.id, name: c.name, icon: c.icon, order: c.order, priority: c.priority, capacity: c.capacity, overflow: c.overflow, rules: c.rules, windows: c.windows, urls: c.urls });
  }
  for (const a of shared.apps) set(`a-${a.id}`, { names: a.names, mac: a.mac, windows: a.windows, category: a.category, show: a.show, move: a.move, pause_keys: a.pauseKeys, instead: a.instead });
  for (const g of shared.ignore) set(`g-${g.id}`, { app: g.app, title: g.title });
  for (const { text, app, window, at } of shared.learned) set(shelf(text), { [`t_${hex(text)}`]: { app, ...(window ? { window } : {}), at } });
  if (own) {
    const { device, displays } = own;
    set(`d-${device.id}`, { name: device.name, system: device.system, seen: device.seen });
    for (const c of displays.configurations) if (c.displays.length) set(`y-${device.id}-${c.id}`, { name: c.name, used: c.used, displays: c.displays, ...Object.fromEntries(Object.entries(c.layouts).filter(([, l]) => Object.keys(l).length).map(([id, l]) => [`r_${id}`, l])) });
  }
  return out;
}

// ---------------------------------------------------------------- back again
/** As this version understands it. `have`: what is here already, which keeps its place in the lists. `left`: for what there is no room. */
export function fromRecords(records: ReadonlyMap<string, Fields>, have: Shared): { shared: Shared; left: number } {
  const of = (kind: Kind) => [...records].filter(([key]) => kindOf(key) === kind).map(([key, f]) => ({ id: key.slice(2), f }));
  const mineFirst = <T extends { id: string }>(all: T[], mine: readonly { id: string }[]) => { const at = new Map(mine.map((m, i) => [m.id, i])); return [...all].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || (a.id < b.id ? -1 : 1)); };
  const boxes = of('c-').map(({ id, f }) => ({ workspace: f.workspace, box: { ...f, id } }));
  const localHotkey = (id: string) => have.workspaces.find(h => h.id === id)?.hotkey ?? { mac: null, windows: null };
  const workspaces = mineFirst(of('w-').flatMap(({ id, f }) => parse.workspace({ id, name: f.name, icon: f.icon, order: f.order, hotkey: localHotkey(id), openMissing: f.open_missing, trashed: f.trashed }, boxes.filter(b => b.workspace === id).map(b => b.box)) ?? []), have.workspaces);
  let room = parse.LIMITS.workspaces - workspaces.filter(w => w.trashed === undefined && have.workspaces.some(h => h.id === w.id)).length;
  const kept = workspaces.filter(w => w.trashed !== undefined || have.workspaces.some(h => h.id === w.id) || room-- > 0);
  const apps = mineFirst(of('a-').flatMap(({ id, f }) => parse.app({ id, names: f.names, mac: f.mac, windows: f.windows, category: f.category, show: f.show, move: f.move, pauseKeys: f.pause_keys, instead: f.instead }) ?? []), have.apps);
  const ignore = mineFirst(of('g-').flatMap(({ id, f }) => parse.ignoreRule({ id, app: f.app, title: f.title }) ?? []), have.ignore);
  const learned = of('k-').flatMap(({ f }) => Object.entries(f).flatMap(([name, v]) => (knows('k-', name) && isObject(v) && parse.abbreviation({ text: unhex(name.slice(2)), ...v })) || [])).sort((a, b) => b.at - a.at || (a.text < b.text ? -1 : 1));
  const next: Shared = { workspaces: kept, apps: apps.slice(0, parse.LIMITS.apps), ignore: ignore.slice(0, parse.LIMITS.ignore), learned: learned.slice(0, parse.LIMITS.learned) };
  const unchanged = <T>(a: T, b: T) => same(a, b) ? b : a;
  return {
    left: workspaces.length - kept.length + Math.max(0, apps.length - parse.LIMITS.apps) + Math.max(0, ignore.length - parse.LIMITS.ignore),
    shared: { workspaces: unchanged(next.workspaces.map(w => unchanged(w, have.workspaces.find(h => h.id === w.id) ?? w)), have.workspaces), apps: unchanged(next.apps, have.apps), ignore: unchanged(next.ignore, have.ignore), learned: sameSet(next.learned, have.learned) ? have.learned : next.learned },
  };
}
const sameSet = (a: LearnedAbbreviation[], b: LearnedAbbreviation[]) => { const sorted = (l: LearnedAbbreviation[]) => [...l].sort((x, y) => x.text < y.text ? -1 : 1); return same(sorted(a), sorted(b)); };
/** The other computers of the account and their displays: to look at, and to copy a layout from. */
export function otherDevices(records: readonly Entry[], me: string): { device: Device; configurations: DisplayConfiguration[] }[] {
  return records.filter(r => kindOf(r.id) === 'd-' && r.id !== `d-${me}` && isId(r.id.slice(2))).map(({ id: key, fields: f }) => {
    const id = key.slice(2), ys = records.filter(r => r.id.startsWith(`y-${id}-`));
    return {
      device: { id, name: typeof f.name === 'string' ? f.name.slice(0, 80) : '', system: f.system === 'windows' ? 'windows' as const : 'mac' as const, seen: typeof f.seen === 'number' ? f.seen : 0 },
      configurations: ys.flatMap(({ id: y, fields }) => parse.configuration({ id: y.slice(id.length + 3), name: fields.name, used: fields.used, displays: fields.displays, layouts: Object.fromEntries(Object.entries(fields).filter(([n]) => n.startsWith('r_')).map(([n, l]) => [n.slice(2), l])) }) ?? []),
    };
  });
}

// ---------------------------------------------------------------- both sides
/** What both had when they last agreed, as a short digest of every field. It tells a change made here from one made elsewhere, and
 * something removed elsewhere from something the account never had. Only what is known to be there may be in it. `account`: a mark the
 * first device leaves on the account, by which another account is recognized. */
export interface Base { account: string; records: Record<string, Record<string, string>> }
export const NONE: Base = { account: '', records: {} };
const INFO = 'i';
export interface Outcome {
  /** What there is now, everything put together. */
  merged: Map<string, Fields>;
  /** To be handed to Medeo. */
  items: Item[];
  /** To be handed over after them, if anything: which records were brought over from 0.3.0. One that did not get there (`refused`) must
   * not be named, or another device would take it for deleted. */
  info(refused: ReadonlySet<string>): Item | undefined;
  /** What to remember once it is done. `after`: what is here then; `refused`: what Medeo did not take, to be tried again. */
  base(after: ReadonlyMap<string, Fields>, refused?: ReadonlySet<string>): Base;
}
/** `imported`: the records this device made out of the data of 0.3.0. Another one may have made the same ones before; what is on the account
 * counts then, and what was brought over once and deleted since does not come back. */
export function reconcile(mine: ReadonlyMap<string, Fields>, base: Base, remote: readonly Entry[], { device, imported, mark }: { device: string; imported: readonly string[]; mark: string }): Outcome {
  const there = new Map(remote.map(r => [r.id, r.fields])), info = there.get(INFO) ?? {}, account = typeof info.mark === 'string' && info.mark ? info.mark : mark, brought = new Set(Array.isArray(info.ids) ? info.ids.filter(id => typeof id === 'string') : []);
  const again = base.account === account, known = again ? base.records : {}, ours = new Set(imported), items: Item[] = [], merged = new Map<string, Fields>();
  const isMine = (key: string) => key === `d-${device}` || key.startsWith(`y-${device}-`), isOther = (key: string) => (kindOf(key) === 'd-' || kindOf(key) === 'y-') && !isMine(key);
  for (const key of new Set([...mine.keys(), ...there.keys()])) {
    if (key === INFO || !isKind(key) || !sendable(key) || isOther(key)) continue;
    const kind = kindOf(key), own = mine.get(key), theirs = there.get(key), was = known[key], names = new Set([...Object.keys(own ?? {}), ...Object.keys(theirs ?? {}), ...Object.keys(was ?? {})].filter(n => knows(kind, n)));
    const edited = (name: string) => print(own?.[name]) !== (was?.[name] ?? '');
    if (!own) {
      // It was removed here; or it is new for this device. A computer says itself what it has.
      if (was || isMine(key)) items.push({ id: key, deleted: true }); else merged.set(key, theirs!);
    } else if (!theirs) {
      // Removed elsewhere, unless it was changed here since: that is not to be lost. Letters go one by one.
      if (was && kind !== 'k-' && !isMine(key) && ![...names].some(edited)) continue;
      if (!was && ours.has(key) && brought.has(key)) continue;
      const fields = was && kind === 'k-' ? Object.fromEntries(Object.entries(own).filter(([n]) => edited(n))) : own;
      if (Object.keys(fields).length) { merged.set(key, fields); items.push({ id: key, fields, ...(!was && ours.has(key) ? { create: true as const } : {}) }); }
    } else {
      // Both have it and have not agreed yet: what is there counts. A set of letters is put together.
      const mineCounts = (n: string) => isMine(key) || (was ? edited(n) : kind === 'k-' && !(n in theirs));
      const next: Fields = Object.fromEntries(Object.entries(theirs).filter(([n]) => !knows(kind, n))), send: Fields = {};
      for (const n of names) {
        const value = mineCounts(n) ? own[n] : theirs[n];
        if (value !== undefined && value !== null) next[n] = value;
        if (mineCounts(n) && !same(own[n], theirs[n])) send[n] = own[n] ?? null;
      }
      merged.set(key, next);
      if (Object.keys(send).length) items.push({ id: key, fields: send });
    }
  }
  return {
    merged, items,
    info(refused) {
      const ids = [...new Set([...brought, ...imported.filter(id => !refused.has(id))])].sort();
      return info.mark === account && ids.length === brought.size ? undefined : { id: INFO, fields: { mark: account, ...(ids.length ? { ids } : {}) } };
    },
    base(after, refused = new Set()) {
      const records: Base['records'] = {};
      for (const [key, fields] of after) if (sendable(key)) records[key] = Object.fromEntries(Object.entries(fields).map(([n, v]) => [n, print(v)]).filter(([, p]) => p));
      for (const key of refused) if (known[key]) records[key] = known[key]; else delete records[key];
      return { account: refused.has(INFO) ? '' : account, records };
    },
  };
}

/** One call to Medeo takes 100 records and 64 KiB. */
export function parts(items: Item[], bytes = 40_000, most = 100): Item[][] {
  const out: Item[][] = [];
  let size = Infinity;
  for (const item of items) {
    const more = new TextEncoder().encode(JSON.stringify(item)).length + 1;
    if (size + more > bytes || out.at(-1)!.length >= most) { out.push([]); size = 0; }
    out.at(-1)!.push(item); size += more;
  }
  return out;
}
/** What a record is called for the user, to say which one did not get there. */
export function nameOf(key: string, shared: Shared): string {
  const id = key.slice(2), box = (w: Workspace): WindowContainer | undefined => w.containers.find(c => c.id === id);
  return shared.workspaces.find(w => w.id === id)?.name ?? shared.workspaces.map(box).find(Boolean)?.name ?? shared.apps.find(a => a.id === id)?.names?.[0] ?? shared.ignore.find(g => g.id === id)?.title ?? '';
}
