// What the panel shows and where, without a platform call: tested as plain functions.
import type { DesktopWindow, ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';

export type Side = 'left' | 'right';
/** `edge`: slid out under the pointer. `switch`: while ⌥ is held. `list`: opened by a command, stays. */
export type Mode = 'edge' | 'switch' | 'list';
/** One window as the page draws it. */
export interface Row {
  id: string; title: string; app: string; appId: string;
  state: '' | 'minimized' | 'hidden';
  /** The display it is on, counted from the left; 0 when that is this display or there is only one. */
  screen: number;
  current: boolean;
  /** The container it is in. */
  box?: string;
}
/** A container as the page draws it. */
export interface Box {
  id: string; slot: number; name: string;
  /** Its key, `⌃1`; empty when the numbers are off. `blocked`: another app or shortcut has that key. */
  key: string; blocked: boolean;
  rules: { app: string; title?: string }[];
}
/** Kept in step with `ui/style.css`. `put`, `box`: the two forms, without the button to take a window out and without rules. */
export const SIZE = { edge: 320, center: 480, row: 32, head: 28, tall: 36, gap: 4, pad: 8, inset: 8, shadow: 24, message: 168, note: 64, put: 296, box: 172 };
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
    state: w.minimized ? 'minimized' : w.hidden ? 'hidden' : '',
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
/** The side panel from top to bottom: the containers by their numbers, also empty ones, then all other windows by app. */
export function sections(rows: Row[], boxes: Box[]): { box?: Box; rows: Row[] }[] {
  const known = new Set(boxes.map(b => b.id));
  return [
    ...boxes.map(box => ({ box, rows: rows.filter(r => r.box === box.id) })),
    ...grouped(rows.filter(r => !r.box || !known.has(r.box))).map(rows => ({ rows })),
  ];
}
/** A list on screen must not move under the pointer: known windows keep their place, new ones go last. */
export function keepOrder(shown: string[], windows: DesktopWindow[]): DesktopWindow[] {
  const place = new Map(shown.map((id, i) => [id, i]));
  return [...windows].sort((a, b) => (place.get(a.id) ?? shown.length) - (place.get(b.id) ?? shown.length));
}
export const wrap = (index: number, count: number) => count ? ((index % count) + count) % count : 0;

/** The height the card needs for its content. */
export function cardHeight(mode: Mode, rows: Row[], boxes: Box[] = []): number {
  if (!rows.length) return SIZE.message;
  if (mode === 'edge') return SIZE.pad * 2 + rows.length * SIZE.row + boxes.length * SIZE.head + (sections(rows, boxes).length - 1) * SIZE.gap;
  return SIZE.pad * 2 + Math.min(rows.length, CENTER_ROWS) * SIZE.tall;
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

/** Windows matching every word of `query` in their title or app name: best match first, then most recent. */
export function search(windows: DesktopWindow[], query: string): DesktopWindow[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return windows;
  return windows
    .map((window, recent) => ({ window, recent, score: words.reduce((sum, word) => sum && add(sum, match(word, window)), 1) }))
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score || a.recent - b.recent)
    .map(r => r.window);
}
const add = (sum: number, score: number) => score ? sum + score : 0;
const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
function match(word: string, window: DesktopWindow): number {
  return Math.max(rate(word, fold(window.application), 5), rate(word, fold(window.title), 0));
}
/** Start of the text, start of a word, anywhere, then the letters in order (`vsc` finds Visual Studio Code). */
function rate(word: string, text: string, bonus: number): number {
  const at = text.indexOf(word);
  if (at === 0) return 100 + bonus;
  if (at > 0) return (/[\p{L}\p{N}]/u.test(text[at - 1]) && !/[^\x00-\x7f]/.test(word) ? 40 : 80) + bonus;
  if (word.length < 2) return 0;
  const initials = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => w[0]).join('');
  if (initials.includes(word)) return 60 + bonus;
  let from = 0;
  for (const letter of word) { from = text.indexOf(letter, from) + 1; if (!from) return 0; }
  return word.length >= 3 ? 10 + bonus : 0;
}
