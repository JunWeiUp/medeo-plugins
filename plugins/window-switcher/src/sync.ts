// The same containers on every device of an account. Plain functions over plain data; src/syncer.ts talks to Medeo.
//
// Medeo keeps records made of fields on the account (`storage.sync_*`) and merges them field by field. A container (with how
// much it holds and its addresses), a workspace and an app the user added are one record each. Areas, files, titles and what is
// hidden stay on this computer.
//
// `Base` is what both sides had when they last agreed. It tells a change made here from one made elsewhere, and something removed
// elsewhere from something the account never had. Only what is known to be on the account may be in it: whatever is in it and no
// longer there is removed here.
import { BUILT_IN, MAX_APPS, parse as parseApps, type App, type Book } from './apps.ts';
import { SLOTS, parse as parseContainers, sameRule, type Container } from './containers.ts';
import { MAX_WORKSPACES, parse as parseWorkspaces, type Extra, type Workspace, type Workspaces } from './workspaces.ts';
import { isObject } from './text.ts';

export type Fields = Record<string, unknown>;
export interface Entry { id: string; fields: Fields }
/** What Medeo takes: the fields that are set, `null` for one that is taken away, or a deletion. */
export type Item = Entry | { id: string; deleted: true };
/** Missing: it could not be read here. Nothing of it is changed then, neither here nor there. */
export interface Local { containers: Container[]; workspaces?: Workspaces; apps?: App[] }
/** `account`: which account it was, by a mark the first device leaves there. `records`: a print of each field; a value of its own
 * would be too much for one key. `order`: the workspaces. */
export interface Base { version: 2; account: string; records: Record<string, Record<string, string>>; order: string[]; [more: string]: unknown }
export const NONE: Base = { version: 2, account: '', records: {}, order: [] };
export interface Outcome {
  next: Local;
  /** To be handed to Medeo before `next` is stored. */
  items: Item[];
  /** What to remember once both are done. `refused`: records Medeo did not take; they are tried again the next time. */
  base(refused?: ReadonlySet<string>): Base;
  /** Containers that were here and have another number now. */
  moved: { name: string; slot: number }[];
  removed: { containers: string[]; workspaces: string[] };
  /** Containers made on two devices that are one: the id here, and the one it has now. */
  renamed: ReadonlyMap<string, string>;
  /** What the account has and there is no room for here. */
  left: number;
}

export function parse(value: Record<string, unknown>): Base | undefined {
  if (typeof value.account !== 'string' || !isObject(value.records)) return undefined;
  const texts = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => typeof e[1] === 'string'));
  return {
    ...value, version: 2, account: value.account, order: Array.isArray(value.order) ? value.order.filter(id => typeof id === 'string') : [],
    records: Object.fromEntries(Object.entries(value.records).flatMap(([id, fields]) => isObject(fields) ? [[id, texts(fields)]] : [])),
  };
}

const ACCOUNT = 'account', ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/;
type Kind = 'c-' | 'w-' | 'a-';
const kindOf = (key: string) => key.slice(0, 2) as Kind, idOf = (key: string) => key.slice(2);
/** Medeo would refuse another one. Nobody makes such ids; if there is one, it stays on this computer. */
const sendable = (key: string) => ID.test(idOf(key));
const EXTRA = ['role', 'capacity', 'overflow', 'urls'] as const;
const FIELDS: Record<Kind, readonly string[]> = { 'c-': ['slot', 'name', 'rules', ...EXTRA], 'w-': ['name', 'containers', 'mac', 'windows'], 'a-': ['names', 'mac', 'windows'] };

/** Key order says nothing: what comes back may be ordered otherwise. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);
/** 53 bits, to see that something is another. Not for secrets. */
function print(value: unknown): string {
  if (value === undefined || value === null) return '';
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of canonical(value)) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** What there is here, as records. */
function project({ containers, workspaces, apps }: Local): Map<string, Fields> {
  const out = new Map<string, Fields>();
  const set = (kind: Kind, id: string, fields: Fields) => { out.set(kind + id, fields); };
  for (const { id, slot, name, rules } of containers) {
    const extra = workspaces?.extras[id];
    set('c-', id, { slot, name, rules, ...(extra ? Object.fromEntries(EXTRA.map(k => [k, extra[k]])) : {}) });
  }
  for (const { id, name, containers, hotkey } of workspaces?.workspaces ?? []) set('w-', id, { name, containers, mac: hotkey.mac, windows: hotkey.windows });
  for (const { id, names, mac, windows } of apps ?? []) set('a-', id, { names, mac, windows });
  return out;
}
const without = (fields: Fields) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null));
const number = (value: unknown, otherwise: number) => typeof value === 'number' && Number.isFinite(value) ? value : otherwise;
/** As this version understands it; undefined where it cannot. */
const readContainer = (id: string, f: Fields): Container | undefined => parseContainers({ containers: [{ id, slot: f.slot, name: f.name, rules: f.rules }] })[0];
const readApp = (id: string, f: Fields, have?: App): App | undefined => parseApps({ apps: [{ ...have, id, names: f.names, mac: f.mac, windows: f.windows }] })?.[0];
const readWorkspace = (id: string, f: Fields, have?: Workspace): Workspace | undefined =>
  parseWorkspaces({ workspaces: [{ ...have, id, name: f.name, containers: f.containers, hotkey: { ...have?.hotkey, mac: f.mac, windows: f.windows } }] })?.workspaces[0];

/** Made on two devices before they knew of each other, with the same number and for the same windows: one container. */
function twins(local: Local, theirs: Map<string, Fields>, known: Base['records'], book: Book): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, fields] of theirs) {
    if (kindOf(key) !== 'c-' || known[key] || local.containers.some(c => c.id === idOf(key))) continue;
    const other = readContainer(idOf(key), fields);
    const mine = other && local.containers.find(c => c.slot === other.slot && !known[`c-${c.id}`] && !theirs.has(`c-${c.id}`));
    if (mine && mine.rules.length && mine.rules.length === other.rules.length && mine.rules.every(r => other.rules.some(o => sameRule(r, o, book)))) out.set(mine.id, other.id);
  }
  return out;
}
function rename(local: Local, ids: ReadonlyMap<string, string>): Local {
  if (!ids.size) return local;
  const of = (id: string) => ids.get(id) ?? id, { workspaces: w } = local;
  return {
    ...local, containers: local.containers.map(c => ({ ...c, id: of(c.id) })),
    ...(w ? { workspaces: { ...w, extras: Object.fromEntries(Object.entries(w.extras).map(([id, extra]) => [of(id), extra])), workspaces: w.workspaces.map(one => ({ ...one, containers: one.containers.map(of) })) } } : {}),
  };
}

export function reconcile(before: Local, base: Base, remote: readonly Entry[], { now, newId, book = BUILT_IN }: { now: number; newId: () => string; book?: Book }): Outcome {
  const there = new Map(remote.map(r => [r.id, r.fields])), mark = there.get(ACCOUNT)?.mark;
  const account = typeof mark === 'string' && mark ? mark : newId();
  // Another account: what it does not have was not removed, it was never there.
  const known = base.account === account ? base.records : {}, order = base.account === account ? base.order : [];
  const renamed = twins(before, there, known, book), local = rename(before, renamed), mine = project(local);
  const readable = (key: string) => kindOf(key) === 'c-' || (kindOf(key) === 'w-' ? !!local.workspaces : kindOf(key) === 'a-' && !!local.apps);
  const fieldsOf = (kind: Kind) => kind === 'c-' && !local.workspaces ? FIELDS[kind].filter(f => !(EXTRA as readonly string[]).includes(f)) : FIELDS[kind];

  const send = new Map<string, Fields>(), drop: string[] = [], merged = new Map<string, Fields>();
  const tell = (key: string, fields: Fields) => { if (sendable(key)) send.set(key, { ...send.get(key), ...fields }); merged.set(key, { ...merged.get(key), ...fields }); };
  if (!mark) send.set(ACCOUNT, { mark: account });
  for (const key of new Set([...mine.keys(), ...there.keys()])) {
    if (!readable(key)) continue;
    const own = mine.get(key), theirs = there.get(key), was = known[key], names = fieldsOf(kindOf(key));
    if (own && !sendable(key)) { merged.set(key, own); continue; }
    const edited = own && was ? names.filter(name => print(own[name]) !== (was[name] ?? '')) : [];
    if (!own) { if (was) drop.push(key); else merged.set(key, theirs!); }
    else if (theirs) {
      merged.set(key, theirs);
      const news = edited.filter(name => !same(own[name], theirs[name]));
      if (news.length) tell(key, Object.fromEntries(news.map(name => [name, own[name] ?? null])));
    }
    // New here. Or removed elsewhere, and changed here since: that is not to be lost.
    else if (!was || edited.length) tell(key, { ...without(own), ...(kindOf(key) === 'c-' ? { made: now } : {}) });
  }
  const of = (kind: Kind) => [...merged].filter(([key]) => kindOf(key) === kind);

  // -------------------------------------------------------------- containers, each with a number of its own
  const here = new Map(local.containers.map(c => [c.id, c])), boxes: { c: Container; made: number }[] = [];
  for (const [key, fields] of of('c-')) {
    const c = readContainer(idOf(key), fields) ?? here.get(idOf(key));
    if (c) boxes.push({ c, made: number(fields.made, 0) });
  }
  boxes.sort((a, b) => a.made - b.made || (a.c.id < b.c.id ? -1 : 1));
  let containers: Container[];
  if (boxes.length <= SLOTS.length) {
    // The one that was made first keeps its number. Every device comes to the same answer.
    const taken = new Set<number>(), late = boxes.filter(({ c }) => taken.has(c.slot) || !taken.add(c.slot)).map(({ c }) => c);
    const slots = new Map(late.map(c => { const slot = SLOTS.find(s => !taken.has(s))!; taken.add(slot); tell(`c-${c.id}`, { slot }); return [c.id, slot]; }));
    containers = boxes.map(({ c }) => ({ ...c, slot: slots.get(c.id) ?? c.slot }));
  } else {
    // More than there are numbers. Those that are here stay, others come where their number is free, and nothing is renumbered:
    // two devices would do it differently, over and over.
    const own = boxes.filter(({ c }) => here.has(c.id)).map(({ c }) => c), clash = new Set(own.map(c => c.slot)).size < own.length;
    containers = own.map(c => clash ? { ...c, slot: here.get(c.id)!.slot } : c);
    for (const { c } of boxes) if (!here.has(c.id) && !containers.some(o => o.slot === c.slot)) containers.push(c);
  }
  containers.sort((a, b) => a.slot - b.slot);
  let left = boxes.length - containers.length;

  // -------------------------------------------------------------- workspaces, in the order the user gave them
  let workspaces = local.workspaces;
  if (workspaces) {
    const all = workspaces, rank = new Map(of('w-').map(([key, f]) => [idOf(key), number(f.order, Infinity)])), own = all.workspaces.map(w => w.id).filter(id => rank.has(id));
    const byRank = (a: string, b: string) => { const [x, y] = [rank.get(a)!, rank.get(b)!]; return x === y ? (a < b ? -1 : 1) : x - y; };
    const were = order.filter(id => own.includes(id)), are = own.filter(id => order.includes(id)), others = [...rank.keys()].filter(id => !own.includes(id)).sort(byRank);
    let sorted: string[];
    if (!same(were, are)) { sorted = [...own, ...others]; sorted.forEach((id, i) => { if (rank.get(id) !== i) tell(`w-${id}`, { order: i }); }); }
    else {
      let last = Math.max(-1, ...[...rank.values()].filter(Number.isFinite));
      for (const id of own) if (rank.get(id) === Infinity) { rank.set(id, ++last); tell(`w-${id}`, { order: last }); }
      sorted = [...rank.keys()].sort(byRank);
    }
    const read = sorted.flatMap(id => readWorkspace(id, merged.get(`w-${id}`)!, all.workspaces.find(w => w.id === id)) ?? []);
    let room = MAX_WORKSPACES - read.filter(w => own.includes(w.id)).length;
    const list = read.filter(w => own.includes(w.id) || room-- > 0);
    left += read.length - list.length;
    const extras: Record<string, Extra> = Object.fromEntries(Object.entries(all.extras).filter(([id]) => !here.has(id) || containers.some(c => c.id === id)));
    for (const { id } of containers) {
      const f = merged.get(`c-${id}`), rest = Object.fromEntries(Object.entries(all.extras[id] ?? {}).filter(([k]) => !(EXTRA as readonly string[]).includes(k)));
      const extra = f ? { ...rest, ...without(Object.fromEntries(EXTRA.map(k => [k, f[k]]))) } : extras[id];
      if (extra && Object.keys(extra).length) extras[id] = extra as Extra; else delete extras[id];
    }
    const next = parseWorkspaces({ ...all, workspaces: list, extras })!;
    workspaces = same(next, before.workspaces) ? before.workspaces : next;
  }

  // -------------------------------------------------------------- the names of apps
  let apps = local.apps;
  if (apps) {
    const own = apps, ids = of('a-').map(([key]) => idOf(key)), mineFirst = [...own.map(a => a.id).filter(id => ids.includes(id)), ...ids.filter(id => !own.some(a => a.id === id)).sort()];
    const read = mineFirst.flatMap(id => readApp(id, merged.get(`a-${id}`)!, own.find(a => a.id === id)) ?? []);
    left += Math.max(0, read.length - MAX_APPS);
    const next = read.slice(0, MAX_APPS);
    apps = same(next, own) ? own : next;
  }

  const next: Local = { containers: same(containers, before.containers) ? before.containers : containers, ...(workspaces ? { workspaces } : {}), ...(apps ? { apps } : {}) };
  return {
    next, renamed, left,
    items: [...[...send].map(([id, fields]) => ({ id, fields })), ...drop.map(id => ({ id, deleted: true as const }))],
    moved: containers.filter(c => here.has(c.id) && here.get(c.id)!.slot !== c.slot).map(({ name, slot }) => ({ name, slot })),
    removed: {
      containers: local.containers.filter(c => !containers.some(o => o.id === c.id)).map(c => c.id),
      workspaces: (local.workspaces?.workspaces ?? []).filter(w => !workspaces!.workspaces.some(o => o.id === w.id)).map(w => w.id),
    },
    base(refused = new Set()) {
      const records: Base['records'] = {};
      // What could not be read here is as it was.
      for (const [key, was] of Object.entries(known)) if (!readable(key)) records[key] = was;
      for (const [key, fields] of project(next)) {
        if (!sendable(key)) continue;
        const kept = Object.entries(known[key] ?? {}).filter(([name]) => !fieldsOf(kindOf(key)).includes(name));
        records[key] = Object.fromEntries([...kept, ...Object.entries(fields).map(([name, v]) => [name, print(v)]).filter(([, p]) => p)]);
      }
      for (const key of refused) if (known[key]) records[key] = known[key]; else delete records[key];
      return { ...base, version: 2, account: refused.has(ACCOUNT) ? '' : account, records, order: workspaces?.workspaces.map(w => w.id) ?? order };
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
