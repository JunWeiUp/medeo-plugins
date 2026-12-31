// What the pages are told: made of rows and settings, and nothing in it that they do not show. Plain functions.
import type { Deed, GroupView, PanelView, RowView } from './messages.ts';
import type { Item } from './panel.ts';
import type { Row } from './rows.ts';
import { spanOf, unreadOf, type Group } from './sidebar.ts';

/** What cannot be done with this one. An app without a window can only be quit. */
export function cannot(row: Row): Deed[] {
  if (row.state === 'bare') return ['close', 'minimize', 'hide'];
  if (!row.window && !('box' in row)) return ['close', 'minimize', 'hide', 'quit'];
  const w = row.window, no = (['close', 'minimize'] as const).filter(d => w?.limits?.includes(d));
  return w?.reason === 'elevated' ? ['close', 'minimize', 'hide', 'quit'] : w?.reason === 'no_accessibility' ? ['close', 'minimize'] : no;
}
export function rowView(row: Row, more: Partial<RowView> = {}): RowView {
  const no = cannot(row), why = row.state === 'unmanaged' ? row.window?.reason : row.state === 'stuck' ? 'not_answering' : row.state === 'tried' ? 'missing' : row.state === 'away' && row.stash ? 'stash' : row.state === 'away' || row.state === 'missing' || row.state === 'absent' || row.state === 'strange' ? row.state : undefined;
  return { id: row.id, name: row.name, title: row.title, icon: row.icon, ...(row.state ? { state: row.state } : {}), ...(why ? { why } : {}), ...(row.place ? { place: row.place.name } : {}), ...(row.get ? { get: true as const } : {}), ...(row.current ? { current: true as const } : {}), ...(row.stash ? { stash: true as const } : {}), ...(row.window?.limits?.includes('hide') || row.window?.fullscreen ? { stays: true as const } : {}), ...(no.length ? { no } : {}), ...more };
}
/** `numbers`: while ⌥ is held; `typed`: the digits so far. `fresh`: this one was put into its group just now. */
export function groupViews(groups: readonly Group[], byUse: boolean, numbers?: ReadonlyMap<string, string>, typed?: string, fresh?: string): GroupView[] {
  const unread = unreadOf(groups);
  return groups.map((g, i) => ({
    id: g.id, kind: g.kind, name: g.name, ...(g.icon ? { icon: g.icon } : {}), ...(byUse && g.kind === 'use' && spanOf(i) ? { span: spanOf(i) } : {}),
    rows: g.rows.map(r => { const number = numbers?.get(r.id), count = unread.get(r.id); return rowView(r, { ...(number ? { number } : {}), ...(typed && number === typed ? { hit: true as const } : {}), ...(count ? { unread: count } : {}), ...(r.id === fresh ? { fresh: true as const } : {}) }); }),
  }));
}
export const itemView = (item: Item, taught?: string): RowView => rowView(item, { ...(item.box ? { count: item.box.length } : {}), ...(item.id === taught ? { taught: true as const } : {}) });
/** A page needs no more rows than one can go through with the keys. */
export const ROWS = 200;
export const panelView = (s: Omit<PanelView, 'here' | 'rows'> & { items: readonly Item[]; taught?: string }): Omit<PanelView, 'here'> => { const { items, taught, ...rest } = s; return { ...rest, rows: items.slice(0, ROWS).map(i => itemView(i, taught)) }; };
