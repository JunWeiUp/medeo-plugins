// What a sidebar shows: which rows, in which groups, in which order, and the number each has while ⌥ is held (B4, B6, B14). The order
// is the user's: it changes when a row is dragged and never because a window was used (R10). Plain functions.
import type { Assigned } from './data/workspaces.ts';
import { STASH, type Grouping, type Here, type Range, type WindowContainer } from './data/types.ts';
import type { Row } from './rows.ts';

export type Order = Here['order'];
/** `rest`: in no container. `away`: of another workspace, out of sight now. `flat`: all in one, with nothing over it. */
export interface Group { id: string; kind: 'app' | 'use' | 'rest' | 'stash' | 'away' | 'flat'; name: string; rows: Row[] }

/** By what a row keeps its place: what stays the same after a restart, or for the first moments the window itself. */
export const keyOf = (row: Pick<Row, 'id' | 'binding'>): string => row.binding ?? `win:${row.id}`;
/** Brings an order up to date: what is new comes last. A window that turns out to be one of before goes back to its place, any other
 * stays where it is once it has a lasting key. Nothing else changes, and without a change it is the very same list. */
export function follow(order: string[], rows: readonly Pick<Row, 'id' | 'binding'>[]): string[] {
  let next = order;
  const there = new Set(order), open = new Set<string>();
  for (const row of rows) {
    const key = keyOf(row), was = `win:${row.id}`;
    open.add(key);
    if (there.has(key)) { if (key !== was && there.has(was)) next = next.filter(k => k !== was); continue; }
    next = there.has(was) ? next.map(k => k === was ? key : k) : [...next, key];
    there.add(key);
  }
  // Of those that are gone only a lasting key may come back.
  return next.some(k => k.startsWith('win:') && !open.has(k)) ? next.filter(k => !k.startsWith('win:') || open.has(k)) : next;
}
/** The same for apps, by their ids. */
export const followApps = (order: string[], rows: readonly Row[]): string[] => { const news = [...new Set(rows.map(r => r.app))].filter(a => !order.includes(a)); return news.length ? [...order, ...news] : order; };
/** To be written down: without keys that mean nothing later, and without those nobody knows any more. */
export const lasting = (order: string[], known: (key: string) => boolean, most: number): string[] => { const kept = order.filter(k => !k.startsWith('win:') && known(k)); return kept.length === order.length && kept.length <= most ? order : kept.slice(-most); };
/** Before one, or after one. */
export function moved(order: string[], key: string, to: { before?: string; after?: string }): string[] {
  const others = order.filter(k => k !== key), at = to.before !== undefined ? others.indexOf(to.before) : to.after !== undefined ? others.indexOf(to.after) + 1 : -1;
  if (!order.includes(key) || at < 0 || (to.before === undefined && !others.includes(to.after!))) return order;
  const next = [...others.slice(0, at), key, ...others.slice(at)];
  return next.every((k, i) => k === order[i]) ? order : next;
}

/** `space` says nothing where the system does not tell: such a window counts as being here. */
export const inRange = (row: Row, range: Range, display: string): boolean => range === 'all' || !row.window || (range === 'display' ? row.window.display_id === display : row.window.space !== 'elsewhere');
/** What is shown of the workspace: its containers in their order, and which window is in which. */
export interface Use { containers: readonly WindowContainer[]; placed: ReadonlyMap<string, Assigned>; /** Names for the two that are no containers. */ rest: string; stash: string }
export function groupsOf(rows: readonly Row[], group: Grouping, order: Order, use?: Use): Group[] {
  const sorted = (list: string[]) => { const at = new Map(list.map((k, i) => [k, i])), place = (r: Row) => at.get(keyOf(r)) ?? list.length; return rows.map((r, i) => ({ r, i })).sort((a, b) => place(a.r) - place(b.r) || a.i - b.i).map(x => x.r); };
  if (group === 'use' && use) {
    const all = sorted(order.use), of = (r: Row) => use.placed.get(r.id)?.container ?? null, elsewhere = (r: Row) => !!r.place && of(r) === null;
    const others = new Map(all.filter(elsewhere).map(r => [r.place!.id, r.place!.name]));
    return [
      ...use.containers.map(c => ({ id: c.id, kind: 'use' as const, name: c.name, rows: all.filter(r => of(r) === c.id) })),
      ...[{ id: 'rest', kind: 'rest' as const, name: use.rest, rows: all.filter(r => of(r) === null && !elsewhere(r)) }, { id: STASH, kind: 'stash' as const, name: use.stash, rows: all.filter(r => of(r) === STASH) },
        ...[...others].map(([id, name]) => ({ id: `away:${id}`, kind: 'away' as const, name, rows: all.filter(r => elsewhere(r) && r.place!.id === id) }))].filter(g => g.rows.length),
    ];
  }
  if (group === 'none') return [{ id: 'all', kind: 'flat', name: '', rows: sorted(order.none) }];
  const all = sorted(order.app), at = new Map(order.apps.map((a, i) => [a, i])), ids = [...new Set(all.map(r => r.app))].sort((a, b) => (at.get(a) ?? 1e9) - (at.get(b) ?? 1e9));
  return ids.map(id => { const own = all.filter(r => r.app === id); return { id, kind: 'app' as const, name: own[0].name, rows: own }; });
}
/** The first group has 1 to 9 and 0, the nine after it 10 to 99. Further rows and groups have none. Without groups every ten rows are one. */
export function numbersOf(groups: readonly Group[]): Map<string, string> {
  const out = new Map<string, string>(), number = (group: number, place: number) => group > 9 || place > 9 ? undefined : group === 0 ? String((place + 1) % 10) : `${group}${place}`;
  groups.forEach((g, i) => g.rows.forEach((row, n) => { const text = g.kind === 'flat' ? number(Math.floor(n / 10), n % 10) : number(i, n); if (text) out.set(row.id, text); }));
  return out;
}
/** `1–0`, `10–19`: which numbers a group has. */
export const spanOf = (index: number): string => index === 0 ? '1–0' : index < 10 ? `${index}0–${index}9` : '';
/** A number that can still become another one: 1 may be 10 to 19. */
export const mayGrow = (digits: string, numbers: ReadonlyMap<string, string>): boolean => digits.length === 1 && [...numbers.values()].some(n => n.length === 2 && n.startsWith(digits));
/** The unread of an app are at its first row, unless a window says of itself how many it has. */
export function unreadOf(groups: readonly Group[]): Map<string, string> {
  const out = new Map<string, string>(), rows = groups.flatMap(g => g.rows), done = new Set(rows.filter(r => r.unread).map(r => r.icon));
  for (const r of rows) { if (r.unread) out.set(r.id, r.unread); else if (r.badge && !done.has(r.icon)) { out.set(r.id, r.badge); done.add(r.icon); } }
  return out;
}
