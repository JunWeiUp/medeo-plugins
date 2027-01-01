// The one list of windows (R10): sidebar, switcher, search and numbers take their rows from here, so they agree on what there is,
// what it is called, and what the user does not want to see. Plain functions.
import type { Book } from './data/catalog.ts';
import { settingOf } from './data/catalog.ts';
import { shown, unread } from './data/titles.ts';
import type { AppSetting, IgnoreRule } from './data/types.ts';
import type { App, Window } from './native.ts';
import { fold } from './text.ts';

/** What the end of a row says, the most important first. `away`: Medeo keeps it out of sight, as it belongs to another workspace;
 * `bare`: an app without a window. The last three are of what belongs to the workspace and is not open (src/wants.ts): it is not open,
 * its app is not installed, or nobody knows which app that would be here; `tried`: the workspace was launched, and it did not open. */
export type State = 'unmanaged' | 'stuck' | 'away' | 'hidden' | 'minimized' | 'bare' | 'missing' | 'tried' | 'absent' | 'strange';
export interface Row {
  /** Of the window. For an app that has none `app:` and the id Medeo has for it. */
  id: string;
  /** Its id in the catalog, and what Medeo calls it, for the icon. */
  app: string; icon: string;
  name: string; title: string; also: readonly string[];
  window?: Window; binding?: string;
  current: boolean; state?: State;
  /** Where it is `away`: the workspace it belongs to. */
  place?: { id: string; name: string };
  /** The user has put it aside (B26). */
  stash?: true;
  /** How many are unread in this window; `badge`: in all of its app. */
  unread?: string; badge?: string;
  /** Where it is `absent`: it can be downloaded. */
  get?: true;
}
export interface Sources {
  /** The one used last first. */
  windows: readonly Window[]; apps: readonly App[];
  book: Book; settings: readonly AppSetting[]; ignore: readonly IgnoreRule[]; locale: string;
  binding(window: string): string | undefined;
  aside(window: string): boolean;
  /** Windows of apps that did not answer just now. */
  stuck: ReadonlySet<string>;
  /** The workspace a window belongs to that Medeo keeps out of sight. */
  place(window: Window): { id: string; name: string } | undefined;
}
/** The user does not want to see it: the whole app, or windows with these words in the title (R7: written like a rule). */
export const isIgnored = (app: string, title: string, settings: readonly AppSetting[], ignore: readonly IgnoreRule[]): boolean =>
  !settingOf(settings, app).show || ignore.some(r => (!r.app || r.app === app) && fold(title).includes(fold(r.title)));
/** What the catalog says a window is, else what the system says. */
export const roleOf = (w: Window, book: Book): 'window' | 'dialog' | 'ignore' => book.treat(w) ?? (w.role === 'dialog' ? 'dialog' : 'window');

function stateOf(w: Window, stuck: ReadonlySet<string>): State | undefined {
  if (w.reason === 'elevated' || w.reason === 'no_accessibility') return 'unmanaged';
  if (w.reason === 'not_answering' || stuck.has(w.id)) return 'stuck';
  return w.parked ? 'away' : w.hidden ? 'hidden' : w.minimized ? 'minimized' : undefined;
}
export function rowsOf({ windows, apps, book, settings, ignore, locale, binding, aside, stuck, place }: Sources): Row[] {
  // A dialog is no row of its own, but for an app that has nothing else: there would be no way to it.
  const real = new Set(windows.filter(w => roleOf(w, book) === 'window').map(w => w.application_id)), badges = new Map(apps.flatMap(a => a.badge ? [[a.application_id, a.badge] as const] : []));
  return windows.flatMap(w => {
    const app = book.ofWindow(w), role = roleOf(w, book);
    if (role === 'ignore' || (role === 'dialog' && real.has(w.application_id)) || isIgnored(app, w.title, settings, ignore)) return [];
    const name = book.label(app, locale, w.application), names = book.names(app, w.application), state = stateOf(w, stuck), count = unread(w.title), badge = badges.get(w.application_id), at = state === 'away' ? place(w) : undefined, bound = binding(w.id);
    return [{
      id: w.id, app, icon: w.application_id, name, title: shown(w.title, names).slice(0, 200), also: names.filter(n => n !== name), window: w, current: w.focused,
      ...(bound ? { binding: bound } : {}), ...(aside(w.id) ? { stash: true as const } : {}), ...(state ? { state } : {}), ...(at ? { place: at } : {}), ...(count ? { unread: String(count) } : {}), ...(badge ? { badge } : {}),
    }];
  });
}
/** Apps that run without a window: last in the switcher, found by the search, and choosing one is a click on its icon in the Dock. */
export function bareOf({ apps, windows, book, settings, ignore, locale }: Sources): Row[] {
  const open = new Set(windows.map(w => w.application_id));
  return apps.filter(a => !a.windows && !open.has(a.application_id)).flatMap(a => {
    const app = book.of({ name: a.application, ids: [a.application_id] });
    if (isIgnored(app, '', settings, ignore)) return [];
    const name = book.label(app, locale, a.application);
    return [{ id: `app:${a.application_id}`, app, icon: a.application_id, name, title: '', also: book.names(app, a.application).filter(n => n !== name), current: false, state: 'bare' as const }];
  });
}
