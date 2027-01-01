// Where the containers of a workspace go as long as nobody has said so (B28), and what the user does to that: the line between two is
// moved, two change places, and the layout of another computer is taken as a start. Plain functions, for the worker and for the page
// that draws them.
import type { Area, Region } from './displays.ts';
import type { Priority } from './types.ts';

export interface Box { id: string; priority: Priority }
/** A display as far as its shape matters, in points; they come from left to right. */
export interface Shape { key: string; width: number; height: number; primary: boolean }
export type Regions = Record<string, Region>;
/** From this width on a display has room for one at each side of the main one. */
const WIDE = 1900;
/** No part becomes smaller than this. `HAIR`: closer than this is the same place. */
export const SMALLEST = 0.15;
const HAIR = 0.004;
const near = (a: number, b: number) => Math.abs(a - b) < HAIR;
export const samePlace = (a: Region | undefined, b: Region | undefined): boolean => !!a && !!b && a.display === b.display && a.area.every((n, i) => near(n, b.area[i]));

/** The same places for all of them. */
export const alike = (a: Regions, b: Regions, boxes: readonly { id: string }[]): boolean => boxes.every(({ id }) => a[id] === b[id] || samePlace(a[id], b[id]));

// ---------------------------------------------------------------- suggested
/** The main ones, those that go to a side, and those that only lie behind. Somebody has to be the main one. */
function roles(boxes: readonly Box[]): { main: Box[]; side: Box[]; back: Box[] } {
  const main = boxes.filter(b => b.priority === 'main');
  if (!main.length) main.push(...[boxes.find(b => b.priority === 'side') ?? boxes[0]].filter(Boolean));
  const rest = boxes.filter(b => !main.includes(b));
  return { main, side: rest.filter(b => b.priority === 'side'), back: rest.filter(b => b.priority !== 'side') };
}
/** A strip of the display along its longer side. */
const strip = ({ width, height }: Shape, from: number, size: number): Area => width >= height ? [from, 0, size, 1] : [0, from, 1, size];
/** All on one display: the main one has two thirds, the first of the others the rest, everybody else is behind the main one (WF-6). */
function together(boxes: readonly Box[], shape: Shape): Regions {
  const { main, side } = roles(boxes), sides = side.slice(0, side.length > 1 && shape.width >= WIDE && shape.width > shape.height ? 2 : 1), mains = main.slice(0, 2);
  const [from, size] = sides.length > 1 ? [0.25, 0.5] : sides.length ? [0, 2 / 3] : [0, 1], out: Regions = {};
  mains.forEach((b, i) => { out[b.id] = { display: shape.key, area: strip(shape, from + i * size / mains.length, size / mains.length) }; });
  if (sides.length > 1) { out[sides[0].id] = { display: shape.key, area: strip(shape, 0, 0.25) }; out[sides[1].id] = { display: shape.key, area: strip(shape, 0.75, 0.25) }; }
  else if (sides.length) out[sides[0].id] = { display: shape.key, area: strip(shape, size, 1 - size) };
  for (const b of boxes) out[b.id] ??= out[mains[0].id];
  return out;
}
/** With several displays the main one has the largest for itself, and the others share the rest from left to right (figure 2-1). */
export function suggest(boxes: readonly Box[], shapes: readonly Shape[]): Regions {
  if (!boxes.length || !shapes.length) return {};
  if (shapes.length === 1) return together(boxes, shapes[0]);
  const { main, side, back } = roles(boxes), size = (s: Shape) => s.width * s.height, large = shapes.reduce((best, s) => size(s) > size(best) || (size(s) === size(best) && s.primary) ? s : best), others = shapes.filter(s => s !== large);
  const out = together(main, large);
  others.forEach((shape, i) => {
    const here = side.filter((_, n) => n % others.length === i), parts = Math.min(here.length, 2);
    here.forEach((b, n) => { out[b.id] = { display: shape.key, area: strip(shape, n < parts ? n / parts : 0, 1 / parts) }; });
  });
  for (const b of back) out[b.id] = out[main[0].id];
  return out;
}
/** Of those that share a place the one in front: the main one before the others, then as they come. By who is behind it. */
export function behind(boxes: readonly Box[], regions: Regions): Record<string, string> {
  const rank = { main: 0, side: 1, stack: 2 }, order = boxes.filter(b => regions[b.id]).map((b, i) => ({ b, i })).sort((x, y) => rank[x.b.priority] - rank[y.b.priority] || x.i - y.i).map(x => x.b.id), out: Record<string, string> = {};
  for (const [i, id] of order.entries()) { const front = order.slice(0, i).find(o => !out[o] && samePlace(regions[o], regions[id])); if (front) out[id] = front; }
  return out;
}

// ---------------------------------------------------------------- what the user does
/** Edges as close as this are one line: many people leave a little room between their windows. */
const GAP = 0.022;
/** A line between containers of one display. `across`: from left to right, so it goes up and down. `room`: how far the edges along it are apart. */
export interface Divider { display: string; across: boolean; at: number; room: number; from: number; to: number }
export function dividers(regions: Regions): Divider[] {
  const out: Divider[] = [], all = Object.values(regions).filter((r, i, list) => list.findIndex(o => samePlace(o, r)) === i);
  for (const display of new Set(all.map(r => r.display))) for (const across of [false, true]) {
    const mine = all.filter(r => r.display === display).map(r => r.area), start = across ? 1 : 0, long = across ? 3 : 2, other = across ? 0 : 1, wide = across ? 2 : 3;
    const edges = mine.flatMap(a => [{ at: a[start], ends: false, a }, { at: a[start] + a[long], ends: true, a }]).sort((x, y) => x.at - y.at), lines: (typeof edges)[] = [];
    for (const e of edges) { const last = lines.at(-1); if (last && e.at - last.at(-1)!.at <= GAP) last.push(e); else lines.push([e]); }
    for (const line of lines) {
      const before = line.filter(e => e.ends).map(e => e.a), after = line.filter(e => !e.ends).map(e => e.a), touch = [...before, ...after], low = line[0].at, high = line.at(-1)!.at;
      if (before.some(a => after.some(b => a[other] < b[other] + b[wide] - HAIR && b[other] < a[other] + a[wide] - HAIR))) out.push({ display, across, at: (low + high) / 2, room: high - low, from: Math.min(...touch.map(a => a[other])), to: Math.max(...touch.map(a => a[other] + a[wide])) });
    }
  }
  return out;
}
/** Everything that touches the line goes along, those behind others as well; the room along it stays, and nothing becomes too small. */
export function drag(regions: Regions, { display, across, at, room }: Divider, to: number): Regions {
  const start = across ? 1 : 0, long = across ? 3 : 2, on = (n: number) => Math.abs(n - at) <= room / 2 + HAIR, mine = Object.values(regions).filter(r => r.display === display).map(r => r.area), end = (a: Area) => a[start] + a[long];
  const low = Math.max(-at + room / 2, ...mine.filter(a => on(end(a))).map(a => a[start] + SMALLEST - end(a))), high = Math.min(1 - at - room / 2, ...mine.filter(a => on(a[start])).map(a => end(a) - SMALLEST - a[start]));
  if (low > high) return regions;
  const by = Math.max(low, Math.min(high, to - at));
  return Object.fromEntries(Object.entries(regions).map(([id, r]) => {
    if (r.display !== display || (!on(r.area[start]) && !on(end(r.area)))) return [id, r];
    const area = [...r.area] as [number, number, number, number];
    if (on(end(r.area))) area[long] += by; else { area[start] += by; area[long] -= by; }
    return [id, { display, area }];
  }));
}
/** One was dropped on another. They change places, each with those behind it; one that lies behind goes behind the other. */
export function swap(boxes: readonly Box[], regions: Regions, id: string, on: string): Regions {
  const a = regions[id], b = regions[on];
  if (!a || !b || id === on || samePlace(a, b)) return regions;
  if (behind(boxes, regions)[id]) return { ...regions, [id]: b };
  return Object.fromEntries(Object.entries(regions).map(([k, r]) => [k, samePlace(r, a) ? b : samePlace(r, b) ? a : r]));
}

/** The layout somebody has on other displays, as a start for these (table 5-3). With as many displays each goes to its own from left to
 * right; with more of them here the one with the main container is the largest; with fewer they are put together as suggested. */
export function take(boxes: readonly Box[], regions: Regions, from: readonly Shape[], to: readonly Shape[]): Regions {
  const suggested = suggest(boxes, to), known = boxes.filter(b => regions[b.id] && from.some(s => s.key === regions[b.id].display));
  if (!known.length || from.length > to.length) return suggested;
  const place = new Map<string, string>();
  if (from.length === to.length) from.forEach((s, i) => place.set(s.key, to[i].key));
  else {
    const size = (s: Shape) => s.width * s.height, first = regions[(known.find(b => b.priority === 'main') ?? known[0]).id].display, large = to.reduce((best, s) => size(s) > size(best) ? s : best);
    place.set(first, large.key);
    const free = to.filter(s => s !== large);
    for (const s of from) if (s.key !== first) place.set(s.key, free.shift()!.key);
  }
  const lead = known.find(b => b.priority === 'main') ?? known[0], out: Regions = {};
  for (const b of boxes) { const r = regions[known.includes(b) ? b.id : lead.id]; out[b.id] = { display: place.get(r.display)!, area: r.area }; }
  return out;
}

// ---------------------------------------------------------------- in words
/** Which part of a display it is: `left` and `2/3`. The words for it are `area.left` and so on. */
export type Side = 'all' | 'left' | 'right' | 'middle' | 'top' | 'bottom' | 'topleft' | 'topright' | 'bottomleft' | 'bottomright';
export function sideOf([x, y, w, h]: Area): Side {
  const across = w > 0.85, down = h > 0.85, side = x + w / 2 < 0.45 ? 'left' : x + w / 2 > 0.55 ? 'right' : 'middle', half = y + h / 2 < 0.5 ? 'top' : 'bottom';
  return across && down ? 'all' : down ? side : across || side === 'middle' ? half : `${half}${side}`;
}
/** How much of it, as people say it: a half, a third, else per cent. */
export function shareOf([, , w, h]: Area): string {
  const n = h > 0.85 ? w : w > 0.85 ? h : w * h, found = ([[1 / 2, '1/2'], [1 / 3, '1/3'], [2 / 3, '2/3'], [1 / 4, '1/4'], [3 / 4, '3/4']] as const).find(([v]) => Math.abs(v - n) < 0.012);
  return found ? found[1] : `${Math.round(n * 100)}%`;
}
