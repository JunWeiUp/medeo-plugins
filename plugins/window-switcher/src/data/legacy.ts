// What 0.3.0 stored, as far as it can be read. Its keys are only ever read: whoever goes back to it finds everything as it was.
//
// There a container was one of nine numbered places shared by all workspaces; `tests/fixtures/0.3.0` has what that version really wrote.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';
import { canonical, digest, isObject, tidy } from '../text.ts';
import * as targets from './targets.ts';
import type { Target } from './types.ts';

export interface OldRule { app: string; ids: string[]; title?: string }
export interface OldContainer { id: string; slot: number; name: string; rules: OldRule[]; role?: string; capacity?: number; overflow?: string; urls: string[] }
export interface OldWorkspace { id: string; name: string; containers: string[]; hotkey: { mac: string | null; windows: string | null } }
export interface OldLayout { displays: string[]; regions: Record<string, { display: string; area: [number, number, number, number] } | null>; used: number }
export interface OldMark { id: string; app: string; doc: string; title: string; only: boolean; open: boolean; seen: number; closed?: number; pin?: string | null; before?: WindowFrame; at?: WindowFrame }
export interface OldApp { id: string; names: string[]; mac: string[]; windows: string[] }
export interface Old {
  containers: OldContainer[]; workspaces: OldWorkspace[]; layouts: OldLayout[]; current: string | null; paused: boolean; leave: string[];
  marks: OldMark[]; salt: string; choices: { text: string; app: string; print: string }[]; choiceSalt: string; apps: OldApp[]; files: Record<string, Target[]>;
  /** What could not be read: how many containers, and which keys. */
  skipped: { containers: number; parts: string[] };
}
export const PARTS = 8;
export const KEYS = ['containers', 'workspaces', 'layouts', 'choices', 'apps', 'files', 'synced', ...Array.from({ length: PARTS }, (_, n) => `windows.${n}`)] as const;
type Values = Partial<Record<string, unknown>>;
/** Every key of 0.3.0. Fails when the storage does: half of it must not be taken for all of it. */
export async function values(get: (key: string) => Promise<unknown>): Promise<Values> {
  return Object.fromEntries((await Promise.all(KEYS.map(async key => [key, await get(key) ?? undefined] as const))).filter(([, v]) => v !== undefined));
}
/** Somebody used it. */
export const isThere = (stored: Values): boolean => KEYS.some(key => stored[key] !== undefined);

const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const texts = (value: unknown): string[] => list(value).filter((v): v is string => typeof v === 'string' && !!v);
const isFrame = (f: unknown): f is WindowFrame => isObject(f) && [f.x, f.y, f.width, f.height].every(Number.isFinite);
const text = (value: unknown) => typeof value === 'string' ? value : null;
function container(value: unknown, extra: unknown): OldContainer | undefined {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id) return undefined;
  const name = tidy(value.name, 40), slot = value.slot as number, more = isObject(extra) ? extra : {};
  if (!name || !Number.isInteger(slot) || slot < 1 || slot > 9) return undefined;
  const rules = list(value.rules).flatMap((r): OldRule[] => {
    if (!isObject(r)) return [];
    const app = tidy(r.app, 120), title = tidy(r.title, 120), ids = texts(r.ids).slice(0, 16);
    return app || ids.length ? [{ app, ids, ...(title ? { title } : {}) }] : [];
  });
  return {
    id: value.id, slot, name, rules, urls: texts(more.urls).flatMap(url => targets.address(url) ?? []), ...(typeof more.role === 'string' ? { role: more.role } : {}),
    ...(Number.isInteger(more.capacity) ? { capacity: more.capacity as number } : {}), ...(typeof more.overflow === 'string' ? { overflow: more.overflow } : {}),
  };
}
function workspace(value: unknown): OldWorkspace | undefined {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id) return undefined;
  const name = tidy(value.name, 40), keys = isObject(value.hotkey) ? value.hotkey : {};
  return name ? { id: value.id, name, containers: [...new Set(texts(value.containers))], hotkey: { mac: text(keys.mac), windows: text(keys.windows) } } : undefined;
}
const app = (value: unknown): OldApp | undefined => isObject(value) && typeof value.id === 'string' && texts(value.names).length ? { id: value.id, names: texts(value.names), mac: texts(value.mac), windows: texts(value.windows) } : undefined;

export function parse(stored: Values): Old {
  const skipped: Old['skipped'] = { containers: 0, parts: [] };
  /** A later version, or something else altogether, is left alone. */
  const part = (key: string, version = 2): Record<string, unknown> => {
    const value = stored[key];
    if (value === undefined) return {};
    if (isObject(value) && value.version === version) return value;
    skipped.parts.push(key);
    return {};
  };
  const spaces = part('workspaces'), extras = isObject(spaces.extras) ? spaces.extras : {}, entries = list(part('containers', 1).containers), containers: OldContainer[] = [];
  for (const entry of entries) {
    const one = container(entry, isObject(entry) ? extras[String(entry.id)] : undefined);
    if (one && !containers.some(c => c.id === one.id)) containers.push(one); else skipped.containers++;
  }
  const { layouts, current, paused, leave } = part('layouts'), marks: OldMark[] = [];
  let salt = '';
  for (let n = 0; n < PARTS; n++) {
    const { salt: own, windows } = part(`windows.${n}`), good = list(windows).filter(m => isObject(m) && ['id', 'app', 'doc', 'title'].every(k => typeof m[k] === 'string') && m.id && m.app && typeof m.seen === 'number') as Record<string, unknown>[];
    if (!good.length || typeof own !== 'string') continue;
    // A part with another salt says nothing.
    salt ||= own;
    if (own === salt) for (const m of good) marks.push({
      id: m.id as string, app: m.app as string, doc: m.doc as string, title: m.title as string, only: m.only === true, open: m.open === true, seen: m.seen as number, ...(typeof m.closed === 'number' ? { closed: m.closed } : {}),
      ...(typeof m.pin === 'string' || m.pin === null ? { pin: m.pin as string | null } : {}), ...(isFrame(m.before) ? { before: m.before } : {}), ...(isFrame(m.at) ? { at: m.at } : {}),
    });
  }
  const picked = part('choices'), files = part('files').files;
  return {
    containers, workspaces: list(spaces.workspaces).flatMap(w => workspace(w) ?? []),
    layouts: list(layouts).flatMap((l): OldLayout[] => {
      if (!isObject(l) || !texts(l.displays).length) return [];
      const regions: OldLayout['regions'] = {};
      for (const [id, r] of Object.entries(isObject(l.regions) ? l.regions : {})) {
        if (r === null) regions[id] = null;
        else if (isObject(r) && typeof r.display === 'string' && Array.isArray(r.area) && r.area.length === 4 && r.area.every(Number.isFinite)) regions[id] = { display: r.display, area: r.area as [number, number, number, number] };
      }
      return [{ displays: texts(l.displays), regions, used: typeof l.used === 'number' ? l.used : 0 }];
    }),
    current: text(current), paused: paused === true, leave: texts(leave), marks, salt, choiceSalt: text(picked.salt) ?? '',
    choices: list(picked.choices).filter((c): c is Old['choices'][number] => isObject(c) && [c.text, c.app, c.print].every(v => typeof v === 'string' && v)),
    apps: list(part('apps').apps).flatMap(a => app(a) ?? []),
    files: Object.fromEntries(Object.entries(isObject(files) ? files : {}).flatMap(([id, all]) => { const good = list(all).flatMap(t => targets.target(t) ?? []); return good.length ? [[id, good]] : []; })),
    skipped,
  };
}

/** The records of 0.3.0 on the account: another device may have changed something this one has not heard of yet. What was not
 * touched here since both agreed (`synced`) is taken from there; what is no longer there was removed. */
export function withAccount(stored: Values, records: readonly { id: string; fields: Record<string, unknown> }[]): Values {
  const there = new Map(records.map(r => [r.id, r.fields])), base = isObject(stored.synced) ? stored.synced : {}, known = isObject(base.records) ? base.records : {}, mark = there.get('account')?.mark;
  // Without a mark nobody has put anything there; with another one it is another account than the last time.
  if (typeof mark !== 'string' || (stored.containers !== undefined && !isObject(stored.containers))) return stored;
  const mine = base.account === mark ? known as Record<string, Record<string, string>> : {};
  const spaces = isObject(stored.workspaces) ? stored.workspaces : { version: 2, workspaces: [], extras: {} }, names = isObject(stored.apps) ? stored.apps : { version: 2, apps: [] };
  if (spaces.version !== 2 || names.version !== 2 || (isObject(stored.containers) && stored.containers.version !== 1)) return stored;
  const extras: Record<string, unknown> = { ...isObject(spaces.extras) ? spaces.extras : {} };
  /** One field after the other, as 0.3.0 did it: its print of a value is this very digest. */
  function merge(key: string, own: Record<string, unknown> | undefined, fields: readonly string[]): Record<string, unknown> | undefined {
    const theirs = there.get(key), was = mine[key], touched = (f: string) => (own?.[f] === undefined || own[f] === null ? '' : digest(canonical(own[f]))) !== (was?.[f] ?? '');
    if (!own) return was ? undefined : theirs;
    if (!theirs) return was && !fields.some(touched) ? undefined : own;
    return { ...own, ...Object.fromEntries(fields.filter(f => !was || !touched(f)).map(f => [f, theirs[f] ?? undefined])) };
  }
  const ids = (prefix: string, own: string[]) => [...new Set([...own, ...[...there.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))])];
  const boxes = list(isObject(stored.containers) ? stored.containers.containers : []).filter(isObject), kept: unknown[] = boxes.filter(c => typeof c.id !== 'string');
  for (const id of ids('c-', boxes.map(c => String(c.id)))) {
    const own = boxes.find(c => c.id === id), extra = isObject(extras[id]) ? extras[id] : {};
    const all = merge(`c-${id}`, own && { ...extra, slot: own.slot, name: own.name, rules: own.rules }, ['slot', 'name', 'rules', 'role', 'capacity', 'overflow', 'urls']);
    if (!all) { delete extras[id]; continue; }
    const { slot, name, rules, role, capacity, overflow, urls } = all;
    kept.push({ id, slot, name, rules }); extras[id] = { role, capacity, overflow, urls };
  }
  const rows = list(spaces.workspaces).filter(isObject), order = (id: string) => { const n = there.get(`w-${id}`)?.order; return typeof n === 'number' ? n : Infinity; };
  const workspaces = ids('w-', rows.map(w => String(w.id))).flatMap(id => {
    const own = rows.find(w => w.id === id), keys = own && isObject(own.hotkey) ? own.hotkey : {};
    const all = merge(`w-${id}`, own && { name: own.name, containers: own.containers, mac: keys.mac, windows: keys.windows }, ['name', 'containers', 'mac', 'windows']);
    return all ? [{ id, name: all.name, containers: all.containers, hotkey: { mac: all.mac ?? null, windows: all.windows ?? null } }] : [];
  }).sort((a, b) => order(a.id) - order(b.id) || 0);
  const own = list(names.apps).filter(isObject), apps = ids('a-', own.map(a => String(a.id))).flatMap(id => { const all = merge(`a-${id}`, own.find(a => a.id === id), ['names', 'mac', 'windows']); return all ? [{ ...all, id }] : []; });
  return { ...stored, containers: { version: 1, containers: kept }, workspaces: { version: 2, workspaces, extras }, apps: { version: 2, apps } };
}
