// What the panel shows and where, without a platform call: tested as plain functions.
import type { DesktopWindow, ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { STASH } from './containers.ts';
import type { Overflow } from './workspaces.ts';

export type Side = 'left' | 'right';
/** `edge`: slid out under the pointer. `switch`: while ⌥ is held. `list`: opened by a command, stays. */
export type Mode = 'edge' | 'switch' | 'list';
/** One window as the page draws it. */
export interface Row {
  id: string; title: string; app: string; appId: string;
  /** `parked`: Medeo hid it for a workspace. */
  state: '' | 'minimized' | 'hidden' | 'parked';
  /** The display it is on, counted from the left; 0 when that is this display or there is only one. */
  screen: number;
  current: boolean;
  /** The container it is in, or `STASH`. */
  box?: string;
  /** The container has no room for it in front. */
  behind?: boolean;
  /** Nobody can tell which window it is, so it is in no container until the user says so. */
  unsure?: boolean;
}
/** A container as the page draws it. */
export interface Box {
  id: string; slot: number; name: string;
  /** Its key, `⌃1`; empty when the numbers are off. `blocked`: another app or shortcut has that key. */
  key: string; blocked: boolean;
  rules: { app: string; title?: string }[];
  /** How many windows it holds, 0 for any number, and where the others go. Only where there are workspaces. */
  capacity?: number; overflow?: Overflow;
  /** Its window has the keyboard when a workspace is shown. */
  main?: boolean;
  /** How many files and addresses are opened with its app. Missing where Medeo cannot open any. */
  opens?: number;
}
/** A workspace as the page draws it. `active`: the one switched to last. */
export interface Tab { id: string; name: string; active: boolean; key: string; blocked: boolean; containers: string[] }
/** Kept in step with `ui/style.css`. `put`, `box`: the two forms, without the button to take a window out and without rules. */
export const SIZE = {
  edge: 320, center: 480, row: 32, head: 28, tall: 36, gap: 4, pad: 8, inset: 8, shadow: 24, message: 168, note: 64, put: 332, box: 172,
  /** The line of workspaces, the field to search in; then what the forms have: `limit` of a container, a workspace, saving one, the names of an app. */
  tabs: 36, find: 40, limit: 120, region: 372, workspace: 248, create: 152, app: 140,
};
/** More rows than this do not help anybody pick one. */
export const MAX_ROWS = 80;
const CENTER_ROWS = 14;

export function screenNumbers(screens: ManagedScreen[]): Map<string, number> {
  const order = [...screens].sort((a, b) => a.frame.x - b.frame.x || a.frame.y - b.frame.y);
  return new Map(order.map((s, i) => [s.id, i + 1]));
}
/** The display the pointer is on. Displays share their edges, so a point belongs to exactly one; pushed
 * into a corner the pointer can read a hair outside all of them, and then the nearest is meant. */
export function displayAt(screens: ManagedScreen[], p: { x: number; y: number }): ManagedScreen | undefined {
  const off = (at: number, from: number, size: number) => at < from ? from - at : at < from + size ? 0 : at - from - size + 1;
  const away = ({ frame: f }: ManagedScreen) => off(p.x, f.x, f.width) + off(p.y, f.y, f.height);
  return [...screens].sort((a, b) => away(a) - away(b))[0];
}
export function rowsOf(windows: DesktopWindow[], screens: ManagedScreen[], display: string, box: (w: DesktopWindow) => string | undefined = () => undefined): Row[] {
  const numbers = screens.length > 1 ? screenNumbers(screens) : new Map<string, number>();
  return windows.slice(0, MAX_ROWS).map(w => ({
    id: w.id, title: w.title || w.application, app: w.application, appId: w.application_id,
    state: (w as { parked?: boolean }).parked ? 'parked' : w.minimized ? 'minimized' : w.hidden ? 'hidden' : '',
    screen: w.display_id && w.display_id !== display ? numbers.get(w.display_id) ?? 0 : 0,
    current: w.focused, box: box(w),
  }));
}
/** Windows of one app together, apps in the order their first window comes. */
export function grouped<T extends { appId: string }>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) (groups.get(row.appId) ?? groups.set(row.appId, []).get(row.appId)!).push(row);
  return [...groups.values()];
}
/** `place`: one of the two that come with workspaces, for what is set aside and for what is in no container. */
export interface Section { box?: Box; place?: 'stash' | 'none'; rows: Row[] }
/** A container with one window is one line: its number and key, and the window. */
export const single = (s: Section) => !!s.box && s.rows.length === 1;
/** The side panel from top to bottom: the containers by their numbers, also empty ones, then all other windows by app. With
 * workspaces the containers of the active one come first, and the rest has names. */
export function sections(rows: Row[], boxes: Box[], tabs: Tab[] = []): Section[] {
  const known = new Set(boxes.map(b => b.id)), mine = new Set(tabs.find(t => t.active)?.containers);
  const inBoxes = [...boxes.filter(b => mine.has(b.id)), ...boxes.filter(b => !mine.has(b.id))].map(box => ({ box, rows: [...rows.filter(r => r.box === box.id && !r.behind), ...rows.filter(r => r.box === box.id && r.behind)] }));
  if (!tabs.length) return [...inBoxes, ...grouped(rows.filter(r => !r.box || !known.has(r.box))).map(rows => ({ rows }))];
  const aside = rows.filter(r => r.box === STASH), none = grouped(rows.filter(r => r.box !== STASH && (!r.box || !known.has(r.box)))).flat();
  return [...inBoxes, ...(aside.length ? [{ place: 'stash' as const, rows: aside }] : []), ...(none.length ? [{ place: 'none' as const, rows: none }] : [])];
}
/** A list on screen must not move under the pointer: known windows keep their place, new ones go last. */
export function keepOrder(shown: string[], windows: DesktopWindow[]): DesktopWindow[] {
  const place = new Map(shown.map((id, i) => [id, i]));
  return [...windows].sort((a, b) => (place.get(a.id) ?? shown.length) - (place.get(b.id) ?? shown.length));
}
export const wrap = (index: number, count: number) => count ? ((index % count) + count) % count : 0;

/** The height the card needs for its content. `find`: with the field; `found`: only what was found, one under the other. */
export function cardHeight(mode: Mode, rows: Row[], boxes: Box[] = [], tabs: Tab[] = [], find = false, tools = false, found = false): number {
  const top = find ? SIZE.find : 0;
  if (!rows.length) return find ? top + SIZE.pad * 2 + SIZE.note : SIZE.message;
  if (mode !== 'edge') return top + SIZE.pad * 2 + Math.min(rows.length, CENTER_ROWS) * SIZE.tall;
  if (found) return top + SIZE.pad * 2 + rows.length * SIZE.row;
  const parts = sections(rows, boxes, tabs);
  return top + SIZE.pad * 2 + (tabs.length ? SIZE.tabs : 0) + (tools ? SIZE.tabs : 0) + rows.length * SIZE.row + parts.filter(p => (p.box && !single(p)) || p.place).length * SIZE.head + (parts.length - 1) * SIZE.gap;
}
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
/** The panel window: the card plus a transparent margin for its shadow. */
export function place(mode: Mode, side: Side, height: number, area: WindowFrame, pointerY?: number): WindowFrame {
  const m = SIZE.shadow, card = Math.min(height, area.height - m * 2);
  if (mode === 'edge') {
    const width = SIZE.inset + SIZE.edge + m;
    // Always in the middle, where the hand learns to find it, but never away from the pointer.
    let top = area.y + (area.height - card) / 2;
    if (pointerY !== undefined) top = clamp(top, pointerY - card + SIZE.row, pointerY - SIZE.row);
    top = clamp(top, area.y + m, area.y + area.height - m - card);
    return round({ x: side === 'left' ? area.x : area.x + area.width - width, y: top - m, width, height: card + m * 2 });
  }
  const width = Math.min(SIZE.center + m * 2, area.width);
  return round({ x: area.x + (area.width - width) / 2, y: area.y + Math.max(m, (area.height - card) * 0.4) - m, width, height: card + m * 2 });
}
/** The side panel beside a window: at its right edge and level with its top. Without room there it lies over the
 * window, at the edge of the display. `side` is where it slides out of. */
export function placeBeside(window: WindowFrame, height: number, area: WindowFrame): { bounds: WindowFrame; side: Side } {
  const m = SIZE.shadow, width = SIZE.inset + SIZE.edge + m, card = Math.min(height, area.height - m * 2);
  const right = window.x + window.width, end = area.x + area.width, fits = right >= area.x && right + width <= end;
  const top = clamp(window.y, area.y + m, area.y + area.height - m - card);
  return { side: fits ? 'left' : 'right', bounds: round({ x: fits ? right : clamp(right, area.x + width, end) - width, y: top - m, width, height: card + m * 2 }) };
}
/** Where a command wants the panel: `{ beside: { x, y, width, height } }`. Anybody can run it, so it may be anything. */
export function besideOf(args: unknown): WindowFrame | undefined {
  const at = (args as { beside?: Partial<WindowFrame> } | null | undefined)?.beside;
  const { x, y, width, height } = at ?? {};
  return [x, y, width, height].every(Number.isFinite) && width! > 0 && height! > 0 ? { x: x!, y: y!, width: width!, height: height! } : undefined;
}
const round = (f: WindowFrame): WindowFrame => ({ x: Math.round(f.x), y: Math.round(f.y), width: Math.round(f.width), height: Math.round(f.height) });
/** The pointer is on the panel, or pressed against the display edge it hangs from. */
export const covers = (f: WindowFrame, p: { x: number; y: number }) =>
  p.x >= f.x - 2 && p.x <= f.x + f.width + 2 && p.y >= f.y && p.y <= f.y + f.height;
