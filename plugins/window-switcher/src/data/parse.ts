// What is stored, or comes from the account, without anything that makes no sense: one broken entry must not cost the others.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';
import { APP_IDS, APP_NAMES, APP_TEXT } from './catalog.ts';
import { isChord, tidyChord } from './chords.ts';
import { here as freshHere, SIDE } from '../defaults.ts';
import { isId, isObject, tidy } from '../text.ts';
import * as targets from './targets.ts';
import { STASH, type AppSetting, type AssignmentRule, type ContainerLayout, type CustomSwitcher, type DisplayConfiguration, type Displays, type Files, type Grouping, type Here, type HoldKey, type IgnoreRule, type LearnedAbbreviation, type LogicalWindow, type Now, type Part, type Qualifier, type ScreenRegion, type SideSettings, type WindowBinding, type WindowContainer, type Workspace } from './types.ts';

export const LIMITS = { name: 40, title: 120, workspaces: 20, trashed: 10, containers: 12, rules: 24, windows: 40, urls: 8, apps: 200, ignore: 100, learned: 200, configurations: 12, switchers: 16, order: 600 } as const;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const number = (value: unknown, otherwise: number): number => typeof value === 'number' && Number.isFinite(value) ? value : otherwise;
const appId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{1,48}$/.test(value);
/** Those that are understood, none twice, and no more than there may be. */
function each<T>(values: unknown, read: (value: unknown) => T | undefined, most: number, key: (value: T) => string = v => JSON.stringify(v)): T[] {
  const out: T[] = [], met = new Set<string>();
  for (const value of list(values)) { const one = read(value); if (one !== undefined && !met.has(key(one))) { met.add(key(one)); out.push(one); } }
  return out.slice(0, most);
}
export const byOrder = <T extends { id: string; order: number }>(all: T[]): T[] => [...all].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));

// ---------------------------------------------------------------- shared
export function rule(value: unknown): AssignmentRule | undefined {
  if (!isObject(value)) return undefined;
  const title = tidy(value.title, LIMITS.title), said = title ? { title } : {};
  if (appId(value.app)) return { app: value.app, ...said };
  return appId(value.category) ? { category: value.category, ...said } : undefined;
}
export function logical(value: unknown): LogicalWindow | undefined {
  if (!isObject(value) || !isId(value.id) || !appId(value.app)) return undefined;
  const label = tidy(value.label, LIMITS.name);
  return { id: value.id, app: value.app, ...(label ? { label } : {}) };
}
export const capacity = (value: unknown): number | null => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 99 ? value as number : null;
export function container(value: unknown): WindowContainer | undefined {
  if (!isObject(value) || !isId(value.id)) return undefined;
  const name = tidy(value.name, LIMITS.name);
  if (!name) return undefined;
  return {
    id: value.id, name, icon: tidy(value.icon, 24), order: number(value.order, 0),
    priority: value.priority === 'main' || value.priority === 'stack' ? value.priority : 'side',
    capacity: capacity(value.capacity), overflow: value.overflow === 'stash' || value.overflow === 'unassigned' ? value.overflow : 'stack',
    rules: each(value.rules, rule, LIMITS.rules), windows: each(value.windows, logical, LIMITS.windows, w => w.id),
    urls: each(value.urls, v => typeof v === 'string' ? targets.address(v) : undefined, LIMITS.urls),
  };
}
const chord = (value: unknown) => isChord(value) ? tidyChord(value) : null;
/** `boxes`: its containers, where they are stored apart from it. */
export function workspace(value: unknown, boxes?: unknown[]): Workspace | undefined {
  if (!isObject(value) || !isId(value.id)) return undefined;
  const name = tidy(value.name, LIMITS.name), keys = isObject(value.hotkey) ? value.hotkey : {};
  if (!name) return undefined;
  return {
    id: value.id, name, icon: tidy(value.icon, 24), order: number(value.order, 0), hotkey: { mac: chord(keys.mac), windows: chord(keys.windows) }, openMissing: value.openMissing !== false,
    containers: byOrder(each(boxes ?? value.containers, container, LIMITS.containers, c => c.id)), ...(typeof value.trashed === 'number' ? { trashed: value.trashed } : {}),
  };
}
export function app(value: unknown): AppSetting | undefined {
  if (!isObject(value) || !appId(value.id)) return undefined;
  const texts = (v: unknown, most: number) => { const all = each(v, t => tidy(t, APP_TEXT) || undefined, most); return all.length ? all : undefined; };
  const names = texts(value.names, APP_NAMES), mac = texts(value.mac, APP_IDS), windows = texts(value.windows, APP_IDS), other = isObject(value.instead) ? value.instead : {};
  const instead = Object.fromEntries((['mac', 'windows'] as const).flatMap(s => other[s] === '' || (appId(other[s]) && other[s] !== value.id) ? [[s, other[s] as string]] : []));
  return {
    id: value.id, ...(names ? { names } : {}), ...(mac ? { mac } : {}), ...(windows ? { windows } : {}), ...(appId(value.category) ? { category: value.category } : {}),
    show: value.show !== false, move: value.move !== false, pauseKeys: value.pauseKeys === true, ...(Object.keys(instead).length ? { instead } : {}),
  };
}
export const apps = (value: unknown): AppSetting[] => each(value, app, LIMITS.apps, a => a.id);
export function ignoreRule(value: unknown): IgnoreRule | undefined {
  if (!isObject(value) || !isId(value.id)) return undefined;
  const title = tidy(value.title, LIMITS.title);
  return title ? { id: value.id, ...(appId(value.app) ? { app: value.app } : {}), title } : undefined;
}
export const ignore = (value: unknown): IgnoreRule[] => each(value, ignoreRule, LIMITS.ignore, r => r.id);
export function abbreviation(value: unknown): LearnedAbbreviation | undefined {
  if (!isObject(value) || typeof value.text !== 'string' || !value.text || [...value.text].length > 3 || !appId(value.app)) return undefined;
  return { text: value.text, app: value.app, ...(isId(value.window) ? { window: value.window } : {}), at: number(value.at, 0) };
}
export const learned = (value: unknown): LearnedAbbreviation[] => each(value, abbreviation, LIMITS.learned, l => l.text);

// ---------------------------------------------------------------- one for each device
const percent = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= -0.01 && n <= 100.01;
export function region(value: unknown): ScreenRegion | undefined {
  if (!Array.isArray(value) || value.length !== 5 || !Number.isInteger(value[0]) || value[0] < 0 || value[0] > 15 || !value.slice(1).every(percent)) return undefined;
  const [, left, top, width, height] = value as number[];
  return width >= 4.9 && height >= 4.9 && left + width <= 100.02 && top + height <= 100.02 ? value as ScreenRegion : undefined;
}
export function layout(value: unknown): ContainerLayout {
  const out: ContainerLayout = {};
  for (const [id, one] of Object.entries(isObject(value) ? value : {})) { const at = one === null ? null : region(one); if (isId(id) && at !== undefined) out[id] = at; }
  return out;
}
export function configuration(value: unknown): DisplayConfiguration | undefined {
  if (!isObject(value) || !isId(value.id)) return undefined;
  const displays = each(value.displays, d => isObject(d) && [d.x, d.y, d.width, d.height].every(Number.isFinite) ? { x: d.x as number, y: d.y as number, width: d.width as number, height: d.height as number, primary: d.primary === true } : undefined, 16);
  return { id: value.id, name: tidy(value.name, LIMITS.name), used: number(value.used, 0), displays, layouts: Object.fromEntries(Object.entries(isObject(value.layouts) ? value.layouts : {}).filter(([id]) => isId(id)).map(([id, l]) => [id, layout(l)])) };
}
export function displays(value: unknown): Displays {
  const { configurations, screens } = isObject(value) ? value : {}, keys = isObject(screens) ? screens : {};
  const known = each(configurations, configuration, LIMITS.configurations, c => c.id).filter(c => Array.isArray(keys[c.id]) && (keys[c.id] as unknown[]).length > 0 && (keys[c.id] as unknown[]).every(k => typeof k === 'string'));
  return { configurations: known, screens: Object.fromEntries(known.map(c => [c.id, keys[c.id] as string[]])) };
}

// ---------------------------------------------------------------- this computer only
const isFrame = (f: unknown): f is WindowFrame => isObject(f) && [f.x, f.y, f.width, f.height].every(Number.isFinite);
const qualifier = (value: unknown): Qualifier | undefined => isObject(value) && (value.kind === 'project' || value.kind === 'document' || value.kind === 'account') && typeof value.text === 'string' && value.text ? { kind: value.kind, text: value.text } : undefined;
const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
const part = (value: unknown): Part | undefined => Array.isArray(value) && value.length === 4 && value.every(percent) && value[2] >= 1 && value[3] >= 1 && value[0] + value[2] <= 100.02 && value[1] + value[3] <= 100.02 ? value as Part : undefined;
export function binding(value: unknown): WindowBinding | undefined {
  if (!isObject(value) || !isId(value.id) || typeof value.app !== 'string' || typeof value.title !== 'string') return undefined;
  const places: WindowBinding['places'] = {}, print = value.print, q = qualifier(value.qualifier);
  // Until now every workspace had a stash of its own.
  let stash = typeof value.stash === 'number' ? value.stash : undefined;
  for (const [workspace, p] of Object.entries(isObject(value.places) ? value.places : {})) {
    if (!isId(workspace) || !isObject(p) || (p.container !== null && !isId(p.container)) || (p.by !== 'hand' && p.by !== 'learned' && p.by !== 'rule')) continue;
    if (p.container === STASH) { stash ??= number(p.at, 0); continue; }
    const area = part(p.area);
    places[workspace] = { container: p.container, by: p.by, at: number(p.at, 0), ...(area ? { area } : {}) };
  }
  return {
    id: value.id, app: value.app, title: value.title, ...(q ? { qualifier: q } : {}), ...(text(value.documentKey) ? { documentKey: text(value.documentKey) } : {}), ...(text(value.className) ? { className: text(value.className) } : {}),
    ...(text(value.osWindow) ? { osWindow: text(value.osWindow) } : {}), seen: number(value.seen, 0), places, tells: typeof value.tells === 'string' ? value.tells.replace(/[^dqto]/g, '') : '',
    ...(stash !== undefined ? { stash } : {}), ...(typeof value.closed === 'number' ? { closed: value.closed } : {}), ...(isFrame(value.before) ? { before: value.before } : {}), ...(isFrame(value.at) ? { at: value.at } : {}),
    ...(isObject(print) && [print.app, print.salt, print.title].every(t => typeof t === 'string') ? { print: { app: print.app as string, salt: print.salt as string, title: print.title as string, only: print.only === true } } : {}),
  };
}
export const bindings = (value: unknown): WindowBinding[] => each(value, binding, 1000, b => b.id);
const GROUPS: readonly Grouping[] = ['app', 'use', 'none'], HOLDS: readonly HoldKey[] = ['Fn', 'Alt', 'LeftAlt', 'RightAlt', 'LeftCommand', 'RightCommand', 'RightControl', 'CapsLock'];
export function side(value: unknown): SideSettings {
  const { group, range, pinned } = isObject(value) ? value : {};
  return { group: GROUPS.includes(group as Grouping) ? group as Grouping : SIDE.group, range: range === 'display' || range === 'space' ? range : SIDE.range, pinned: pinned === true };
}
export function switcher(value: unknown): CustomSwitcher | undefined {
  if (!isObject(value) || !isId(value.id) || !isId(value.workspace) || !isChord(value.keys)) return undefined;
  const name = tidy(value.name, LIMITS.name);
  return name ? { id: value.id, name, workspace: value.workspace, container: isId(value.container) ? value.container : null, keys: tidyChord(value.keys) } : undefined;
}
export function here(value: unknown): Here {
  const all = freshHere();
  if (!isObject(value)) return all;
  const keys = isObject(value.keys) ? value.keys : {}, holds = isObject(value.holds) ? value.holds : {}, order = isObject(value.order) ? value.order : {}, ids = (v: unknown, read: (id: unknown) => id is string) => each(v, id => read(id) ? id : undefined, LIMITS.order, id => id);
  return {
    ...all, ...(typeof value.on === 'boolean' ? { on: value.on } : {}), ...(typeof value.takeover === 'boolean' ? { takeover: value.takeover } : {}), ...(isObject(value.keysOff) ? { keysOff: { asked: value.keysOff.asked === true } } : {}),
    reposition: value.reposition !== false, fullscreen: value.fullscreen === true, trackpad: value.trackpad === true,
    keys: Object.fromEntries((['switch', 'app', 'find'] as const).flatMap(k => isChord(keys[k]) ? [[k, tidyChord(keys[k] as string)]] : [])),
    holds: {
      ...(holds.find === null || HOLDS.includes(holds.find as HoldKey) ? { find: holds.find as HoldKey | null } : {}),
      ...(holds.numbers === null || holds.numbers === 'Alt' || holds.numbers === 'Control' || holds.numbers === 'Command' ? { numbers: holds.numbers } : {}),
      ...(holds.workspaces === null || (typeof holds.workspaces === 'string' && isChord(`${holds.workspaces}+1`)) ? { workspaces: holds.workspaces as string | null } : {}),
    },
    switchers: each(value.switchers, switcher, LIMITS.switchers, s => s.id),
    sides: Object.fromEntries(Object.entries(isObject(value.sides) ? value.sides : {}).slice(-24).map(([key, s]) => [key, side(s)])),
    order: { apps: ids(order.apps, appId), app: ids(order.app, (v): v is string => isId(v)), use: ids(order.use, (v): v is string => isId(v)), none: ids(order.none, (v): v is string => isId(v)) },
    told: each(value.told, t => typeof t === 'string' && t.length < 64 ? t : undefined, 120, t => t), laid: each(value.laid, id => isId(id) ? id : undefined, 40, id => id),
  };
}
export function now(value: unknown): Now {
  if (!isObject(value)) return { workspace: null };
  const definition = workspace(value.definition), shown = isId(value.workspace) ? value.workspace : null, hidden = each(value.hidden, id => isId(id) ? id : undefined, 400, id => id);
  return { workspace: shown, ...(isId(value.last) ? { last: value.last } : {}), ...(definition && definition.id === shown ? { definition } : {}), ...(hidden.length ? { hidden } : {}) };
}
export const files = (value: unknown): Files => Object.fromEntries(Object.entries(isObject(value) ? value : {}).flatMap(([id, entries]) => { const good = each(entries, targets.target, targets.MOST, t => t.id); return isId(id) && good.length ? [[id, good]] : []; }));
