// What belongs to a workspace and is not open (B22, WF-4): the certain windows that were there the last time, and for a rule that takes
// an app or a kind of app the app itself. In the sidebar each is a grey row, and when the workspace is launched they are opened. Plain
// functions.
import type { Book } from './data/catalog.ts';
import type { WindowBinding, Workspace } from './data/types.ts';
import type { Assigned } from './data/workspaces.ts';
import type { Window } from './native.ts';

export interface Want {
  /** The same as long as it is wanted. */
  id: string;
  container: string;
  /** By its id in the catalog, and as it is used on this computer. Empty: of a kind there is no app here. */
  app: string;
  /** Any app of this kind would do. */
  kind?: string;
  /** This very window, with the title it had. */
  binding?: string; title: string;
}
export interface Sight {
  /** All windows, also those out of sight. */
  windows: readonly Window[]; placed: ReadonlyMap<string, Assigned>;
  bindings: readonly WindowBinding[];
  /** Of an open window what it is known by; undefined: not known yet. */
  of(window: string): WindowBinding | undefined;
  book: Book;
  /** The app that is used here for a kind. */
  forKind(category: string): string | undefined;
  /** The user does not want to see it. */
  ignored(app: string, title: string): boolean;
}
export function wants(workspace: Pick<Workspace, 'id' | 'containers'>, { windows, placed, bindings, of, book, forKind, ignored }: Sight): Want[] {
  const out: Want[] = [], real = windows.filter(w => w.role !== 'dialog'), openApps = new Set(real.map(w => book.ofWindow(w))), kindsOpen = new Set([...openApps].map(a => book.category(a))), live = new Set(windows.flatMap(w => of(w.id)?.id ?? []));
  const owner = new Map(workspace.containers.flatMap(c => c.windows.map(w => [w.id, c.id] as const))), here = new Map(bindings.map(b => [b.id, b])), boxes = new Set(workspace.containers.map(c => c.id));
  const app = (id: string) => book.instead(id) ?? id, kindOf = (r: { app?: string; category?: string }) => r.app ? book.kindOnly(r.app) : r.category;
  // A window that has come but is not known yet may be any of those that are missing: the user is not told that it is not there.
  const nameless = new Map<string, number>();
  for (const w of real) if (!of(w.id)) nameless.set(book.ofWindow(w), (nameless.get(book.ofWindow(w)) ?? 0) + 1);
  const wanted = new Set<string>(), add = (want: Want) => { if (!want.app || !ignored(want.app, want.title)) out.push(want); if (want.app) wanted.add(want.app); if (want.kind) wanted.add(`kind:${want.kind}`); const kind = book.category(want.app); if (kind) wanted.add(`kind:${kind}`); };

  for (const b of [...bindings].sort((a, b) => a.seen - b.seen || (a.id < b.id ? -1 : 1))) {
    if (b.closed !== undefined || b.stash !== undefined || live.has(b.id) || !b.app) continue;
    const place = b.places[workspace.id], box = place ? place.container : owner.get(b.id);
    if (!box || !boxes.has(box) || app(b.app) !== b.app) continue;
    const left = nameless.get(b.app) ?? 0;
    if (left) { nameless.set(b.app, left - 1); continue; }
    add({ id: `want:${b.id}`, container: box, app: b.app, binding: b.id, title: b.title });
  }
  // One another computer knows: here it is some window of its app, however many of them there are over there.
  const any = (container: string, id: string, title = '') => { const own = app(id); if (own && !book.kindOnly(own) && !openApps.has(own) && !wanted.has(own)) add({ id: `want:${container}:${own}`, container, app: own, title }); };
  for (const c of workspace.containers) {
    for (const w of c.windows) if (!here.has(w.id)) any(c.id, w.app, w.label);
    for (const r of c.rules) if (r.app) any(c.id, r.app);
  }
  // A kind of app, or an app there is none of here where any of its kind will do.
  for (const c of workspace.containers) for (const kind of [...c.windows.filter(w => !here.has(w.id)), ...c.rules].map(kindOf)) {
    if (!kind || kindsOpen.has(kind) || wanted.has(`kind:${kind}`)) continue;
    add({ id: `want:${c.id}:kind:${kind}`, container: c.id, app: forKind(kind) ?? '', kind, title: '' });
  }
  // As they come in the workspace, and no more than there is room for.
  return workspace.containers.flatMap(c => { const mine = out.filter(w => w.container === c.id), open = real.filter(w => placed.get(w.id)?.container === c.id).length; return c.capacity ? mine.slice(0, Math.max(0, c.capacity - open)) : mine; });
}
