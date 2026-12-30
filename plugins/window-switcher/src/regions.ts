// Where a container's windows go, for every set of displays. Plain functions over plain data.
//
// An area is a part of a display, so that another resolution changes nothing. A set of displays the user has arranged keeps
// its own layout; for one nobody has arranged yet a place is suggested from the layout used last, and not stored.
import type { ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { isObject } from './text.ts';

/** Left, top, width and height as parts of what a display has free of menu bar and Dock. */
export type Area = readonly [number, number, number, number];
export interface Region { display: string; area: Area }
export interface Layout {
  /** The set of displays, sorted. */
  displays: string[];
  /** By container. `null`: the user took its place away here. */
  regions: Record<string, Region | null>;
  used: number;
  [more: string]: unknown;
}
/** All of it stays on this computer. */
export interface Layouts {
  version: 2; layouts: Layout[];
  /** The workspace that is shown. */
  current: string | null;
  /** Nothing moves by itself. */
  paused: boolean;
  /** Apps whose windows are neither moved nor hidden. */
  leave: string[];
  [more: string]: unknown;
}
export const NONE: Layouts = { version: 2, layouts: [], current: null, paused: false, leave: [] };
const MAX_LAYOUTS = 24, SMALLEST = 0.05, HAIR = 1e-6;

const third = 1 / 3, half = 1 / 2;
export const PRESETS: readonly { id: string; area: Area }[] = [
  { id: 'full', area: [0, 0, 1, 1] }, { id: 'left', area: [0, 0, half, 1] }, { id: 'right', area: [half, 0, half, 1] }, { id: 'top', area: [0, 0, 1, half] }, { id: 'bottom', area: [0, half, 1, half] },
  { id: 'left-third', area: [0, 0, third, 1] }, { id: 'center-third', area: [third, 0, third, 1] }, { id: 'right-third', area: [2 * third, 0, third, 1] },
  { id: 'left-two-thirds', area: [0, 0, 2 * third, 1] }, { id: 'right-two-thirds', area: [third, 0, 2 * third, 1] },
  { id: 'top-left', area: [0, 0, half, half] }, { id: 'top-right', area: [half, 0, half, half] }, { id: 'bottom-left', area: [0, half, half, half] }, { id: 'bottom-right', area: [half, half, half, half] },
];
export const isArea = (value: unknown): value is Area => Array.isArray(value) && value.length === 4 && value.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)
  && value[2] >= SMALLEST - HAIR && value[3] >= SMALLEST - HAIR && value[0] + value[2] <= 1 + HAIR && value[1] + value[3] <= 1 + HAIR;

/** Undefined for what this version did not write: it is left alone then. */
export function parse(value: Record<string, unknown>): Layouts | undefined {
  if (!Array.isArray(value.layouts)) return undefined;
  const layouts: Layout[] = [];
  for (const entry of value.layouts) {
    if (!isObject(entry) || !Array.isArray(entry.displays)) continue;
    const displays = entry.displays.filter((d): d is string => typeof d === 'string' && !!d);
    if (!displays.length) continue;
    const regions: Layout['regions'] = {};
    for (const [id, region] of Object.entries(isObject(entry.regions) ? entry.regions : {})) {
      if (region === null) regions[id] = null;
      else if (isObject(region) && typeof region.display === 'string' && isArea(region.area)) regions[id] = { ...region, display: region.display, area: region.area };
    }
    layouts.push({ ...entry, displays, regions, used: typeof entry.used === 'number' ? entry.used : 0 });
  }
  const leave = Array.isArray(value.leave) ? value.leave.filter((id): id is string => typeof id === 'string' && !!id) : [];
  return { ...value, version: 2, layouts, current: typeof value.current === 'string' ? value.current : null, paused: value.paused === true, leave };
}

// ---------------------------------------------------------------- displays
/** Every display with a name that is the same tomorrow, from left to right. */
export function keysOf<S extends ManagedScreen>(screens: S[]): { key: string; screen: S }[] {
  const met = new Map<string, number>();
  return [...screens].sort((a, b) => a.frame.x - b.frame.x || a.frame.y - b.frame.y).map(screen => {
    const name = screen.uuid || `name:${screen.name}`, count = (met.get(name) ?? 0) + 1;
    met.set(name, count);
    return { key: count > 1 ? `${name}#${count}` : name, screen };
  });
}
const setOf = (screens: ManagedScreen[]) => keysOf(screens).map(k => k.key).sort();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((key, i) => key === b[i]);
const layoutOf = (all: Layouts, screens: ManagedScreen[]) => { const set = setOf(screens); return all.layouts.find(l => same(l.displays, set)); };

/** Neighbouring areas touch: the edges are rounded, not the sizes. */
export function frameOf({ display, area }: Region, screens: ManagedScreen[]): WindowFrame | undefined {
  const v = keysOf(screens).find(k => k.key === display)?.screen.visible_frame;
  if (!v) return undefined;
  const [x, y] = [Math.round(v.x + area[0] * v.width), Math.round(v.y + area[1] * v.height)];
  return { x, y, width: Math.round(v.x + (area[0] + area[2]) * v.width) - x, height: Math.round(v.y + (area[1] + area[3]) * v.height) - y };
}
/** The area a window takes now, on the display it is mostly on. */
export function regionOf(f: WindowFrame, screens: ManagedScreen[]): Region | undefined {
  let best: Region | undefined, most = 0;
  for (const { key, screen: { visible_frame: v } } of keysOf(screens)) {
    const x = Math.max(f.x, v.x), y = Math.max(f.y, v.y), width = Math.min(f.x + f.width, v.x + v.width) - x, height = Math.min(f.y + f.height, v.y + v.height) - y;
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

// ---------------------------------------------------------------- what applies now
/** Containers side by side: the first is the large one, the others share the rest from top to bottom. */
function tiles(count: number, main: boolean): Area[] {
  if (count < 2) return [[0, 0, 1, 1]];
  const wide = main || count > 2 ? 0.6 : half, rows = Math.min(count - 1, 3);
  return Array.from({ length: count }, (_, i) => i === 0 ? [0, 0, wide, 1] : [wide, Math.min(i - 1, rows - 1) / rows, 1 - wide, 1 / rows] as const);
}
/** The areas of these containers, which are shown together, and which of them are only suggested. */
export function regionsFor(all: Layouts, screens: ManagedScreen[], ids: string[], main: ReadonlySet<string> = new Set()): { regions: Record<string, Region>; suggested: string[] } {
  const here = layoutOf(all, screens), keys = keysOf(screens), regions: Record<string, Region> = {}, lost = new Map<string, string[]>(), suggested: string[] = [], known: Record<string, Region> = {};
  if (!keys.length) return { regions, suggested };
  const latest = [...all.layouts].sort((a, b) => b.used - a.used);
  for (const id of ids) {
    const stored = here?.regions[id];
    if (stored) { regions[id] = stored; continue; }
    const other = stored === null ? undefined : latest.find(l => l !== here && l.regions[id])?.regions[id];
    if (!other) continue;
    known[id] = other; suggested.push(id);
    if (keys.some(k => k.key === other.display)) regions[id] = other;
    else lost.set(other.display, [...lost.get(other.display) ?? [], id]);
  }
  const free = keys.filter(k => !Object.values(regions).some(r => r.display === k.key)), first = keys.find(k => k.screen.primary) ?? keys[0];
  const crowd: string[] = [];
  for (const [, group] of lost) {
    // What was together on a display that is gone goes to another one together.
    const to = free.shift();
    if (to) for (const id of group) regions[id] = { display: to.key, area: known[id].area };
    else crowd.push(...group);
  }
  if (crowd.length) {
    // No display is free: they share the main one with what is only suggested there anyway.
    const sharing = ids.filter(id => crowd.includes(id) || (suggested.includes(id) && regions[id]?.display === first.key)).sort((a, b) => Number(main.has(b)) - Number(main.has(a)));
    const areas = tiles(sharing.length, main.has(sharing[0]));
    sharing.forEach((id, i) => { regions[id] = { display: first.key, area: areas[i] }; });
  }
  return { regions, suggested };
}

// ---------------------------------------------------------------- changes the user makes
/** Stores places for the displays there are now. */
export function put(all: Layouts, screens: ManagedScreen[], changes: Record<string, Region | null>, now: number): Layouts {
  const there = layoutOf(all, screens), displays = setOf(screens);
  if (!displays.length) return all;
  const next: Layout = { ...(there ?? { displays, regions: {} }), regions: { ...there?.regions, ...changes }, used: now };
  return { ...all, layouts: [...all.layouts.filter(l => l !== there), next].sort((a, b) => b.used - a.used).slice(0, MAX_LAYOUTS) };
}
/** Containers that go by another id now. */
export const rename = (all: Layouts, ids: ReadonlyMap<string, string>): Layouts => all.layouts.some(l => Object.keys(l.regions).some(id => ids.has(id)))
  ? { ...all, layouts: all.layouts.map(l => ({ ...l, regions: Object.fromEntries(Object.entries(l.regions).map(([id, region]) => [ids.get(id) ?? id, region])) })) } : all;
export const forget = (all: Layouts, container: string): Layouts => all.layouts.some(l => container in l.regions)
  ? { ...all, layouts: all.layouts.map(l => { const { [container]: _, ...regions } = l.regions; return { ...l, regions }; }) } : all;
