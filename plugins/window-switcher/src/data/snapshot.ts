// "Save as Workspace" (B18): the windows on screen, put together by where they are, each group with a name for what it is for. Plain
// functions: nothing is stored here, and nothing moves.
//
// Windows next to each other are two groups, those above each other in one column are one (WF-3). With all of them in the same place,
// as on a small display, that would be a single group of everything: then they are put together by what they are for (add. 14.1).
import type { ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { KINDS } from '../defaults.ts';
import type { Book } from './catalog.ts';
import * as displays from './displays.ts';
import { sideOf, type Regions, type Side } from './layout.ts';
import { LIMITS } from './parse.ts';
import type { AssignmentRule, Part, Priority } from './types.ts';

type Known = { id: string; application: string; application_id: string; title: string; frame: WindowFrame; focused: boolean };
export interface Draft<W> {
  /** The one used last first. */
  windows: W[];
  name: string; priority: Priority; rules: AssignmentRule[];
  /** Windows that its rules would send elsewhere: they are here because the user has them here. */
  own: Set<string>;
  region: displays.Region; parts: Map<string, Part>;
  /** Where it is, in words: on which of the displays with windows on them, where there are several, and which part of it. */
  display?: 'left' | 'middle' | 'right'; side: Side;
}
export interface Sight { screens: readonly ManagedScreen[]; book: Book; locale: string }

/** How much two stretches have in common, of all they cover. */
const common = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c)) / (Math.max(b, d) - Math.min(a, c));
const ALIKE = 0.55;
/** Those that lie in one column (on a display that stands upright, in one row), also by way of a third one. */
function columns<W extends Known>(windows: readonly W[], upright: boolean): W[][] {
  const out: W[][] = [], span = ({ frame: f }: W) => upright ? [f.y, f.y + f.height] as const : [f.x, f.x + f.width] as const;
  for (const w of windows) {
    const [from, to] = span(w), mine = out.filter(g => g.some(o => { const [a, b] = span(o); return common(from, to, a, b) >= ALIKE; }));
    if (!mine.length) { out.push([w]); continue; }
    mine[0].push(w);
    for (const g of mine.slice(1)) { mine[0].push(...g); out.splice(out.indexOf(g), 1); }
  }
  const start = (g: W[]) => Math.min(...g.map(w => span(w)[0]));
  return out.sort((a, b) => start(a) - start(b));
}
/** What most of them are for; between equals what the one used last is for. */
function most(values: readonly (string | undefined)[]): string | undefined {
  const count = new Map<string, number>();
  for (const v of values) if (v) count.set(v, (count.get(v) ?? 0) + 1);
  let best: string | undefined;
  for (const [v, n] of count) if (best === undefined || n > count.get(best)!) best = v;
  return best;
}

/** `windows`: those to be saved, the one used last first. The groups come from left to right. */
export function snapshot<W extends Known>(windows: readonly W[], { screens, book, locale }: Sight): Draft<W>[] {
  const all = displays.keysOf(screens), on = (w: W) => displays.regionOf(w.frame, screens)?.display, used = all.filter(k => windows.some(w => on(w) === k.key));
  // Side-by-side columns count first on every display (portrait monitors included); only when all windows share one horizontal span do
  // stacked rows split vertically.
  let groups: { key: string; axis: 'x' | 'y'; windows: W[] }[] = used.flatMap(({ key }): { key: string; axis: 'x' | 'y'; windows: W[] }[] => {
    const mine = windows.filter(w => on(w) === key), byX = columns(mine, false);
    if (byX.length > 1) return byX.map(windows => ({ key, axis: 'x', windows }));
    const byY = columns(mine, true);
    return byY.length > 1 ? byY.map(windows => ({ key, axis: 'y', windows })) : byX.map(windows => ({ key, axis: 'x', windows }));
  });
  const kindOf = (w: W) => book.category(book.ofWindow(w)) ?? `app:${book.ofWindow(w)}`;
  if (groups.length === 1 && new Set(windows.map(kindOf)).size > 1) groups = [...new Set(groups[0].windows.map(kindOf))].map(kind => ({ key: groups[0].key, axis: groups[0].axis, windows: groups[0].windows.filter(w => kindOf(w) === kind) }));
  // What is too much goes along with the last one.
  while (groups.length > LIMITS.containers) { const last = groups.pop()!; groups.at(-1)!.windows.push(...last.windows); }
  for (const g of groups) g.windows.sort((a, b) => windows.indexOf(a) - windows.indexOf(b));

  // A kind of app that is in one group only is written down as a kind, any other app by itself; with windows in several groups its rule
  // is where most of them are.
  const homes = new Map<string, number>(), at = (w: W) => groups.findIndex(g => g.windows.includes(w));
  const home = (ids: readonly string[], of: (w: W) => string | undefined) => { for (const id of ids) homes.set(id, Number(most(windows.filter(w => of(w) === id).map(w => String(at(w)))))); };
  const kinds = KINDS.filter(kind => new Set(windows.filter(w => book.category(book.ofWindow(w)) === kind).map(at)).size === 1);
  home(kinds, w => book.category(book.ofWindow(w)));
  const single = (w: W) => { const kind = book.category(book.ofWindow(w)); return kind && kinds.includes(kind) ? undefined : book.ofWindow(w); };
  home([...new Set(windows.flatMap(w => single(w) ?? []))], single);

  const taken = new Set<string>(), name = (list: readonly W[]): string => {
    const kind = most(list.map(w => book.category(book.ofWindow(w)))), app = book.label(most(list.map(w => book.ofWindow(w)))!, locale, list[0].application), first = [...(kind ? [book.categoryName(kind, locale)] : []), app].find(n => n && !taken.has(n)) ?? app;
    let text = first;
    for (let n = 2; taken.has(text); n++) text = `${first} ${n}`;
    taken.add(text);
    return text;
  };
  const place = (key: string) => used.length < 2 ? undefined : used.findIndex(k => k.key === key) === 0 ? 'left' as const : used.at(-1)!.key === key ? 'right' as const : 'middle' as const;
  const drafts = groups.map((g, i): Draft<W> => {
    const frame = displays.around(g.windows.map(w => w.frame)), region = displays.regionOf(frame, screens)!, free = displays.frameOf(region, screens)!, neighbours = groups.filter(o => o.key === g.key);
    const own = new Set(g.windows.filter(w => { const app = single(w); return homes.get(app ?? book.category(book.ofWindow(w))!) !== i; }).map(w => w.id));
    const rules: AssignmentRule[] = [...homes].filter(([, n]) => n === i).map(([id]) => kinds.includes(id) ? { category: id } : { app: id });
    const parts = new Map(g.windows.filter(w => !displays.close(w.frame, free)).map(w => [w.id, displays.partOf(w.frame, free)] as const));
    const side = sideOf(region.area), index = neighbours.indexOf(g), display = place(g.key);
    return {
      windows: g.windows, name: name(g.windows), rules: rules.slice(0, LIMITS.rules), own, region, parts, ...(display ? { display } : {}),
      // Next to each other they are left/middle/right; stacked vertically they are top/middle/bottom.
      side: g.axis === 'y'
        ? (neighbours.length > 1 && !['all', 'left', 'right'].includes(side) ? index === 0 ? 'top' : index === neighbours.length - 1 ? 'bottom' : 'middle' : side)
        : (neighbours.length > 1 && !['all', 'top', 'bottom'].includes(side) ? index === 0 ? 'left' : index === neighbours.length - 1 ? 'right' : 'middle' : side),
      priority: book.categories.find(c => c.id === most(g.windows.map(w => book.category(book.ofWindow(w)))))?.priority ?? 'side',
    };
  });
  // One of them has to be the main one: where the user is, else the largest.
  if (drafts.length && !drafts.some(d => d.priority === 'main')) {
    const size = ({ region: { display, area } }: Draft<W>) => { const v = all.find(k => k.key === display)!.screen.visible_frame; return area[2] * v.width * area[3] * v.height; };
    (drafts.find(d => d.windows.some(w => w.focused)) ?? drafts.reduce((best, d) => size(d) > size(best) ? d : best)).priority = 'main';
  }
  return drafts;
}
export const regionsOf = <W>(drafts: readonly Draft<W>[], ids: readonly string[]): Regions => Object.fromEntries(drafts.map((d, i) => [ids[i], d.region]));

// ---------------------------------------------------------------- how much a window was used
/** Since the plugin runs, and never written down: when a window came, and how long it was the one in use. */
export function usage(now: () => number) {
  const seen = new Map<string, { came: number; used: number }>();
  let front: string | undefined, since = 0, begun = false;
  return {
    look(windows: readonly { id: string; focused: boolean }[]): void {
      const time = now(), last = front && seen.get(front);
      if (last) last.used += time - since;
      for (const { id } of windows) if (!seen.has(id)) seen.set(id, { came: begun ? time : -Infinity, used: 0 });
      const here = new Set(windows.map(w => w.id));
      for (const id of seen.keys()) if (!here.has(id)) seen.delete(id);
      front = windows.find(w => w.focused)?.id; since = time; begun = true;
    },
    /** It came within `young` and was used for less than `little`. */
    brief(id: string, young: number, little: number): boolean {
      const one = seen.get(id), time = now();
      return !!one && time - one.came < young && one.used + (front === id ? time - since : 0) < little;
    },
  };
}
export type Usage = ReturnType<typeof usage>;
