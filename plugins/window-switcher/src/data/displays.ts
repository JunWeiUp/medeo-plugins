// Where the containers of a workspace are, for every set of displays this computer has had. Plain functions over plain data.
//
// A region is a part of a display, so that another resolution changes nothing. A set of displays the user has arranged keeps its own
// layout; for one nobody has arranged yet a place is suggested from the layout used last, and not stored.
import type { ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { digest } from '../text.ts';
import { LIMITS } from './parse.ts';
import type { ContainerLayout, DisplayConfiguration, Displays, ScreenRegion, Workspace } from './types.ts';

/** Left, top, width and height as parts of what a display has free, and which display that is (by `keysOf`). */
export type Area = readonly [number, number, number, number];
export interface Region { display: string; area: Area }
/** Points at the left of a display that a sidebar keeps for itself, by display. */
export type Reserve = ReadonlyMap<string, number>;
export const NONE: Displays = { configurations: [], screens: {} };
const HAIR = 1e-6, SMALLEST = 0.05;
export const isArea = (a: Area): boolean => a.every(n => Number.isFinite(n) && n >= -HAIR && n <= 1 + HAIR) && a[2] >= SMALLEST - HAIR && a[3] >= SMALLEST - HAIR && a[0] + a[2] <= 1 + HAIR && a[1] + a[3] <= 1 + HAIR;

// ---------------------------------------------------------------- displays
/** Every display with a name that is the same tomorrow, from left to right. */
export function keysOf<S extends ManagedScreen>(screens: readonly S[]): { key: string; screen: S }[] {
  const met = new Map<string, number>();
  return [...screens].sort((a, b) => a.frame.x - b.frame.x || a.frame.y - b.frame.y).map(screen => {
    const name = screen.uuid || `name:${screen.name}`, count = (met.get(name) ?? 0) + 1;
    met.set(name, count);
    return { key: count > 1 ? `${name}#${count}` : name, screen };
  });
}
export const keyOf = (screens: readonly ManagedScreen[], id: string): string | undefined => keysOf(screens).find(k => k.screen.id === id)?.key;
const free = (key: string, { visible_frame: v }: ManagedScreen, reserve?: Reserve): WindowFrame => { const by = Math.min(reserve?.get(key) ?? 0, v.width / 2); return { ...v, x: v.x + by, width: v.width - by }; };
/** Neighbouring regions touch: the edges are rounded, not the sizes. */
export function frameOf({ display, area }: Region, screens: readonly ManagedScreen[], reserve?: Reserve): WindowFrame | undefined {
  const found = keysOf(screens).find(k => k.key === display);
  if (!found) return undefined;
  const v = free(display, found.screen, reserve), [x, y] = [Math.round(v.x + area[0] * v.width), Math.round(v.y + area[1] * v.height)];
  return { x, y, width: Math.round(v.x + (area[0] + area[2]) * v.width) - x, height: Math.round(v.y + (area[1] + area[3]) * v.height) - y };
}
/** The part a window takes now, on the display it is mostly on. */
export function regionOf(f: WindowFrame, screens: readonly ManagedScreen[], reserve?: Reserve): Region | undefined {
  let best: Region | undefined, most = 0;
  for (const { key, screen } of keysOf(screens)) {
    const v = free(key, screen, reserve), x = Math.max(f.x, v.x), y = Math.max(f.y, v.y), width = Math.min(f.x + f.width, v.x + v.width) - x, height = Math.min(f.y + f.height, v.y + v.height) - y;
    if (width <= 0 || height <= 0 || width * height <= most) continue;
    const area: Area = [(x - v.x) / v.width, (y - v.y) / v.height, width / v.width, height / v.height];
    if (isArea(area)) { best = { display: key, area }; most = width * height; }
  }
  return best;
}
/** The same size, moved into view. One that is too large shows its start. */
export const inside = (f: WindowFrame, v: WindowFrame): WindowFrame => ({ ...f, x: Math.max(v.x, Math.min(f.x, v.x + v.width - f.width)), y: Math.max(v.y, Math.min(f.y, v.y + v.height - f.height)) });
/** Both are the same place, as near as apps keep to it. */
export const close = (a: WindowFrame, b: WindowFrame, by = 12) => Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by && Math.abs(a.width - b.width) <= by && Math.abs(a.height - b.height) <= by;

// ---------------------------------------------------------------- which set of displays this is
/** How the displays lie to each other. Another resolution alone does not change it (PRD, table 5-1). */
function shape(all: readonly { x: number; y: number; width: number; height: number }[]): string {
  const side = (a: number, size: number, b: number, other: number) => a + size <= b + 1 ? '<' : b + other <= a + 1 ? '>' : '=';
  return all.flatMap((a, i) => all.slice(i + 1).map(b => side(a.x, a.width, b.x, b.width) + side(a.y, a.height, b.y, b.height))).join();
}
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().every((key, i) => key === [...b].sort()[i]);
const drawn = (screens: readonly ManagedScreen[]) => keysOf(screens).map(({ screen: { frame: { x, y, width, height }, primary } }) => ({ x, y, width, height, primary }));
export function current(all: Displays, screens: readonly ManagedScreen[]): DisplayConfiguration | undefined {
  const keys = keysOf(screens).map(k => k.key), form = shape(drawn(screens)), mine = all.configurations.filter(c => sameSet(all.screens[c.id], keys));
  return mine.find(c => c.displays.length && all.screens[c.id].join() === keys.join() && shape(c.displays) === form) ?? mine.find(c => !c.displays.length);
}
/** The set there is now, made when it is new. One of 0.3.0 learns where its displays are. `name`: by how many there are. */
export function ensure(all: Displays, screens: readonly ManagedScreen[], now: number, name: (displays: number) => string): { all: Displays; id: string } {
  const there = current(all, screens), keys = keysOf(screens).map(k => k.key), displays = drawn(screens);
  if (there?.displays.length) {
    const same = JSON.stringify(there.displays) === JSON.stringify(displays);
    return { id: there.id, all: same ? all : { ...all, configurations: all.configurations.map(c => c === there ? { ...c, displays } : c) } };
  }
  if (there) {
    const old = all.screens[there.id], at = (r: ScreenRegion | null): ScreenRegion | null => r && [keys.indexOf(old[r[0]]), r[1], r[2], r[3], r[4]];
    const layouts = Object.fromEntries(Object.entries(there.layouts).map(([workspace, l]) => [workspace, Object.fromEntries(Object.entries(l).map(([id, r]) => [id, at(r)]))]));
    return { id: there.id, all: { configurations: all.configurations.map(c => c === there ? { ...c, name: c.name || name(keys.length), displays, layouts } : c), screens: { ...all.screens, [there.id]: keys } } };
  }
  const id = digest(['displays', ...keys, shape(displays)].join('\0'));
  const configurations = [...all.configurations, { id, name: name(keys.length), used: now, displays, layouts: {} }].sort((a, b) => b.used - a.used).slice(0, LIMITS.configurations);
  return { id, all: { configurations, screens: Object.fromEntries(configurations.map(c => [c.id, c.id === id ? keys : all.screens[c.id]])) } };
}

// ---------------------------------------------------------------- regions as they are stored
const cent = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 10_000) / 100;
/** Per cent with two decimals. Again the edges are rounded, so that neighbours stay neighbours. */
export function packed({ display, area: [x, y, w, h] }: Region, keys: readonly string[]): ScreenRegion | undefined {
  const at = keys.indexOf(display), [left, top, right, bottom] = [x, y, x + w, y + h].map(cent);
  return at < 0 ? undefined : [at, left, top, Math.round((right - left) * 100) / 100, Math.round((bottom - top) * 100) / 100];
}
export const unpacked = ([at, x, y, w, h]: ScreenRegion, keys: readonly string[]): Region | undefined => keys[at] === undefined ? undefined : { display: keys[at], area: [x / 100, y / 100, w / 100, h / 100] };
const regionsIn = (all: Displays, c: DisplayConfiguration, workspace: string): Record<string, Region | null> =>
  Object.fromEntries(Object.entries(c.layouts[workspace] ?? {}).flatMap(([id, r]) => { const region = r && unpacked(r, all.screens[c.id]); return r === null || region ? [[id, region ?? null]] : []; }));

// ---------------------------------------------------------------- what applies now
/** Containers side by side: the first is the large one, the others share the rest from top to bottom. */
function tiles(count: number, main: boolean): Area[] {
  if (count < 2) return [[0, 0, 1, 1]];
  const wide = main || count > 2 ? 0.6 : 0.5, rows = Math.min(count - 1, 3);
  return Array.from({ length: count }, (_, i) => i === 0 ? [0, 0, wide, 1] : [wide, Math.min(i - 1, rows - 1) / rows, 1 - wide, 1 / rows] as const);
}
/** Where the containers of a workspace are, and which of these places are only suggested. A container that never had one has none:
 * nothing moves that nobody arranged. */
export function regionsFor(all: Displays, screens: readonly ManagedScreen[], workspace: Pick<Workspace, 'id' | 'containers'>): { regions: Record<string, Region>; suggested: string[] } {
  const now = current(all, screens), here = now ? regionsIn(all, now, workspace.id) : {}, keys = keysOf(screens), regions: Record<string, Region> = {}, lost = new Map<string, string[]>(), suggested: string[] = [], known: Record<string, Region> = {};
  if (!keys.length) return { regions, suggested };
  const others = [...all.configurations].sort((a, b) => b.used - a.used).filter(c => c !== now).map(c => regionsIn(all, c, workspace.id)), ids = workspace.containers.map(c => c.id), main = new Set(workspace.containers.filter(c => c.priority === 'main').map(c => c.id));
  for (const id of ids) {
    const stored = here[id];
    if (stored) { regions[id] = stored; continue; }
    const other = stored === null ? undefined : others.find(l => l[id])?.[id];
    if (!other) continue;
    known[id] = other; suggested.push(id);
    if (keys.some(k => k.key === other.display)) regions[id] = other;
    else lost.set(other.display, [...lost.get(other.display) ?? [], id]);
  }
  const empty = keys.filter(k => !Object.values(regions).some(r => r.display === k.key)), first = keys.find(k => k.screen.primary) ?? keys[0], crowd: string[] = [];
  for (const [, group] of lost) {
    // What was together on a display that is gone goes to another one together.
    const to = empty.shift();
    if (to) for (const id of group) regions[id] = { display: to.key, area: known[id].area };
    else crowd.push(...group);
  }
  if (crowd.length) {
    // No display is free: they share the main one with what is only suggested there anyway.
    const sharing = ids.filter(id => crowd.includes(id) || (suggested.includes(id) && regions[id]?.display === first.key)).sort((a, b) => Number(main.has(b)) - Number(main.has(a))), areas = tiles(sharing.length, main.has(sharing[0]));
    sharing.forEach((id, i) => { regions[id] = { display: first.key, area: areas[i] }; });
  }
  return { regions, suggested };
}

// ---------------------------------------------------------------- changes
/** Stores places for the displays there are now. `null`: the windows of this container stay where they are. */
export function put(all: Displays, screens: readonly ManagedScreen[], workspace: string, changes: Record<string, Region | null>, now: number, name: (displays: number) => string): Displays {
  if (!screens.length) return all;
  const { all: next, id } = ensure(all, screens, now, name), keys = next.screens[id], packedOnes: ContainerLayout = {};
  for (const [container, r] of Object.entries(changes)) { const p = r && packed(r, keys); if (p !== undefined) packedOnes[container] = p; }
  return { ...next, configurations: next.configurations.map(c => c.id === id ? { ...c, used: now, layouts: { ...c.layouts, [workspace]: { ...c.layouts[workspace], ...packedOnes } } } : c) };
}
const without = <T>(record: Record<string, T>, id: string): Record<string, T> => { const { [id]: _, ...rest } = record; return rest; };
export const forgetWorkspace = (all: Displays, workspace: string): Displays => all.configurations.some(c => workspace in c.layouts)
  ? { ...all, configurations: all.configurations.map(c => ({ ...c, layouts: without(c.layouts, workspace) })) } : all;
export const forgetContainer = (all: Displays, workspace: string, container: string): Displays => all.configurations.some(c => container in (c.layouts[workspace] ?? {}))
  ? { ...all, configurations: all.configurations.map(c => c.layouts[workspace] ? { ...c, layouts: { ...c.layouts, [workspace]: without(c.layouts[workspace], container) } } : c) } : all;
