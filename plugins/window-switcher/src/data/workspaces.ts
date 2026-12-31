// Workspaces and their containers: which window belongs where, and the changes the user makes. Plain functions over plain data.
import type { DesktopWindow } from '@one2x/medeo-plugin-sdk';
import { fold, freshId, tidy } from '../text.ts';
import type { Book } from './catalog.ts';
import { isChord, tidyChord } from './chords.ts';
import { LIMITS, byOrder, capacity as fits } from './parse.ts';
import { STASH, type AssignmentRule, type By, type LogicalWindow, type Overflow, type Priority, type System, type WindowBinding, type WindowContainer, type Workspace } from './types.ts';

// ---------------------------------------------------------------- which window goes where
type Known = Pick<DesktopWindow, 'id' | 'title' | 'application' | 'application_id'>;
/** The rule fits. With both an app or a kind of app and a title, both have to. */
export function takes(rule: AssignmentRule, { app, title }: { app: string; title: string }, book: Book): boolean {
  return (rule.app ? rule.app === app || book.instead(rule.app) === app : !!rule.category && rule.category === book.category(app)) && (!rule.title || fold(title).includes(fold(rule.title)));
}
/** A longer title says more than a shorter one or none, the app itself more than its kind. */
const weight = (rule: AssignmentRule) => fold(rule.title ?? '').length * 2 + (rule.app ? 1 : 0);
/** The container whose rule says most about a window of this app with this title; between equals the first. */
export function ruleFor(of: { app: string; title: string }, workspace: Pick<Workspace, 'containers'>, book: Book): WindowContainer | undefined {
  let best: WindowContainer | undefined, most = -1;
  for (const c of workspace.containers) for (const rule of c.rules) if (weight(rule) > most && takes(rule, of, book)) { best = c; most = weight(rule); }
  return best;
}
export const byRule = (window: Known, workspace: Pick<Workspace, 'containers'>, book: Book) => ruleFor({ app: book.ofWindow(window), title: window.title }, workspace, book);

export interface Assigned {
  /** A container of the workspace, `STASH`, or `null`: unassigned. */
  container: string | null;
  by?: By;
  /** In a container that has no room for it in front, or not in it for that reason. */
  behind?: true; full?: true;
}
/** What is known here about the windows. `unsure`: nobody can tell which ones these are, so they are in none (R6). */
export interface Sight { book: Book; binding(window: string): WindowBinding | undefined; unsure?: ReadonlySet<string> }

/** Where every window is, `windows` with the one used last first. By hand counts before what was learned, that before the rules (R3), and
 * no window is in two places (R2). A container that is full keeps those put there by hand, then the ones used last. */
export function assign(windows: readonly Known[], workspace: Pick<Workspace, 'id' | 'containers'>, { book, binding, unsure = new Set() }: Sight): Map<string, Assigned> {
  const { id, containers } = workspace, out = new Map<string, Assigned>(), there = new Set(containers.map(c => c.id)), when = new Map<string, number>();
  const owner = new Map(containers.flatMap(c => c.windows.map(w => [w.id, c.id] as const)));
  const strange: Known[] = [], here = new Set<string>();
  for (const w of windows) {
    const known = binding(w.id), place = known?.places[id];
    if (known) here.add(known.id);
    if (known?.stash !== undefined) out.set(w.id, { container: STASH, by: 'hand' });
    else if (place && place.by !== 'rule' && (place.container === null || there.has(place.container))) { out.set(w.id, { container: place.container, by: place.by }); when.set(w.id, place.at); }
    else if (known && owner.has(known.id)) { out.set(w.id, { container: owner.get(known.id)!, by: 'hand' }); when.set(w.id, 0); }
    else if (unsure.has(w.id)) out.set(w.id, { container: null });
    else strange.push(w);
  }
  // A window another device knows as one of a container: here it can only be the one window of its app that is left.
  const elsewhere = containers.flatMap(c => c.windows.filter(w => !here.has(w.id)).map(w => ({ app: w.app, container: c.id })));
  for (const w of strange) {
    const app = book.ofWindow(w), means = elsewhere.filter(e => e.app === app);
    if (means.length === 1 && strange.filter(o => book.ofWindow(o) === app).length === 1) { out.set(w.id, { container: means[0].container, by: 'learned' }); continue; }
    const c = byRule(w, workspace, book);
    out.set(w.id, c ? { container: c.id, by: 'rule' } : { container: null });
  }
  for (const c of containers) {
    const inside = windows.filter(w => out.get(w.id)!.container === c.id);
    if (!c.capacity || inside.length <= c.capacity) continue;
    const rank = (w: Known) => when.get(w.id) ?? -1;
    for (const w of [...inside].sort((a, b) => rank(b) - rank(a)).slice(c.capacity)) out.set(w.id, c.overflow === 'stack' ? { ...out.get(w.id)!, behind: true } : { container: c.overflow === 'stash' ? STASH : null, full: true });
  }
  return out;
}

// ---------------------------------------------------------------- workspaces
export const active = (all: readonly Workspace[]): Workspace[] => byOrder(all.filter(w => w.trashed === undefined));
export const find = (all: readonly Workspace[], id: string | null | undefined): Workspace | undefined => id ? all.find(w => w.id === id && w.trashed === undefined) : undefined;
/** A workspace as it was when it was shown, but with the names and drawings it has now: those change nothing about the windows (R14). */
export function named(then: Workspace, now: Workspace | undefined): Workspace {
  if (!now || now === then) return then;
  const containers = then.containers.map(c => { const n = now.containers.find(o => o.id === c.id); return !n || (n.name === c.name && n.icon === c.icon) ? c : { ...c, name: n.name, icon: n.icon }; });
  return { ...then, name: now.name, icon: now.icon, containers };
}
const edit = (all: Workspace[], id: string, make: (w: Workspace) => Workspace): Workspace[] => all.map(w => w.id === id ? make(w) : w);
/** Between these two; `undefined`: at that end. */
export const between = (before: number | undefined, after: number | undefined): number => before === undefined ? (after === undefined ? 1 : after - 1) : after === undefined ? before + 1 : (before + after) / 2;
const last = (all: readonly { order: number }[]) => between(all.length ? Math.max(...all.map(w => w.order)) : undefined, undefined);
/** `工作区 {n}` with the smallest number nobody uses (R21). */
export function freeName(taken: readonly string[], name: (n: number) => string): string {
  const used = new Set(taken.map(fold));
  for (let n = 1; ; n++) if (!used.has(fold(name(n)))) return name(n);
}
export function create(all: Workspace[], name: string, containers: WindowContainer[] = [], id = freshId()): Workspace[] {
  const text = tidy(name, LIMITS.name), here = active(all);
  return !text || here.length >= LIMITS.workspaces ? all : [...all, { id, name: text, icon: '', order: last(here), hotkey: { mac: null, windows: null }, openMissing: true, containers: containers.map((c, i) => ({ ...c, order: i + 1 })) }];
}
export const rename = (all: Workspace[], id: string, name: string): Workspace[] => { const text = tidy(name, LIMITS.name); return text ? edit(all, id, w => ({ ...w, name: text })) : all; };
export const setIcon = (all: Workspace[], id: string, icon: string): Workspace[] => edit(all, id, w => ({ ...w, icon }));
export const setOpenMissing = (all: Workspace[], id: string, on: boolean): Workspace[] => edit(all, id, w => ({ ...w, openMissing: on }));
export const setHotkey = (all: Workspace[], id: string, system: System, keys: string | null): Workspace[] =>
  keys === null || isChord(keys) ? edit(all, id, w => ({ ...w, hotkey: { ...w.hotkey, [system]: keys && tidyChord(keys) } })) : all;
/** Before another one, or to the end. Only what is moved changes: two devices that move different ones do not disturb each other. */
export function move<T extends { id: string; order: number }>(all: T[], id: string, before: string | null): T[] {
  const others = byOrder(all).filter(x => x.id !== id), at = before === null ? others.length : others.findIndex(x => x.id === before);
  return at < 0 || before === id ? all : all.map(x => x.id === id ? { ...x, order: between(others[at - 1]?.order, others[at]?.order) } : x);
}
/** Into the trash, from where it can come back for 30 days. The oldest go when there are too many. */
export const TRASH_MS = 30 * 86400_000;
export const trash = (all: Workspace[], id: string, now: number): Workspace[] => sweep(edit(all, id, w => ({ ...w, trashed: now })), now);
/** Back among the others: as the last of them, or where it was (`order`). */
export const restore = (all: Workspace[], id: string, order = last(active(all))): Workspace[] => edit(all, id, ({ trashed: _, ...w }) => ({ ...w, order }));
export function sweep(all: Workspace[], now: number): Workspace[] {
  const gone = all.filter(w => w.trashed !== undefined).sort((a, b) => b.trashed! - a.trashed!).filter((w, i) => i >= LIMITS.trashed || now - w.trashed! > TRASH_MS);
  return gone.length ? all.filter(w => !gone.includes(w)) : all;
}

// ---------------------------------------------------------------- the containers of one
const boxes = (all: Workspace[], id: string, make: (list: WindowContainer[]) => WindowContainer[]): Workspace[] => edit(all, id, w => ({ ...w, containers: byOrder(make(w.containers)) }));
const box = (all: Workspace[], id: string, container: string, make: (c: WindowContainer) => WindowContainer) => boxes(all, id, list => list.map(c => c.id === container ? make(c) : c));
export const newContainer = (name: string, more: Partial<WindowContainer> = {}): WindowContainer => ({ id: freshId(), name: tidy(name, LIMITS.name), icon: '', order: 1, priority: 'side', capacity: null, overflow: 'stack', rules: [], windows: [], urls: [], ...more });
export const addContainer = (all: Workspace[], id: string, container: WindowContainer): Workspace[] =>
  boxes(all, id, list => !container.name || list.length >= LIMITS.containers ? list : [...list, { ...container, order: last(list) }]);
/** One that was removed a moment ago, where it was. */
export const putBack = (all: Workspace[], id: string, container: WindowContainer): Workspace[] => boxes(all, id, list => list.some(c => c.id === container.id) || list.length >= LIMITS.containers ? list : [...list, container]);
export const removeContainer = (all: Workspace[], id: string, container: string): Workspace[] => boxes(all, id, list => list.filter(c => c.id !== container));
export const renameContainer = (all: Workspace[], id: string, container: string, name: string): Workspace[] => { const text = tidy(name, LIMITS.name); return text ? box(all, id, container, c => ({ ...c, name: text })) : all; };
export const setContainerIcon = (all: Workspace[], id: string, container: string, icon: string): Workspace[] => box(all, id, container, c => ({ ...c, icon }));
export const moveContainer = (all: Workspace[], id: string, container: string, before: string | null): Workspace[] => boxes(all, id, list => move(list, container, before));
export const setPriority = (all: Workspace[], id: string, container: string, priority: Priority): Workspace[] => box(all, id, container, c => ({ ...c, priority }));
export const setLimit = (all: Workspace[], id: string, container: string, capacity: number | null, overflow: Overflow): Workspace[] =>
  capacity !== null && fits(capacity) === null ? all : box(all, id, container, c => ({ ...c, capacity, overflow }));
export const setUrls = (all: Workspace[], id: string, container: string, urls: string[]): Workspace[] => box(all, id, container, c => ({ ...c, urls: urls.slice(0, LIMITS.urls) }));
const sameRule = (a: AssignmentRule, b: AssignmentRule) => a.app === b.app && a.category === b.category && fold(a.title ?? '') === fold(b.title ?? '');
/** The same windows cannot go to two places: a rule another container has goes over to this one. */
export const addRule = (all: Workspace[], id: string, container: string, rule: AssignmentRule): Workspace[] =>
  boxes(all, id, list => list.map(c => ({ ...c, rules: [...c.rules.filter(r => !sameRule(r, rule)), ...(c.id === container ? [rule] : [])].slice(-LIMITS.rules) })));
export const dropRule = (all: Workspace[], id: string, container: string, index: number): Workspace[] => box(all, id, container, c => ({ ...c, rules: c.rules.filter((_, i) => i !== index) }));
/** One certain window into a container, or out of all of them. It is in one only (R2). */
export const putWindow = (all: Workspace[], id: string, window: LogicalWindow, container: string | null): Workspace[] =>
  boxes(all, id, list => list.map(c => {
    const others = c.windows.filter(w => w.id !== window.id);
    return c.id === container ? { ...c, windows: [...others, window].slice(-LIMITS.windows) } : others.length === c.windows.length ? c : { ...c, windows: others };
  }));

// ---------------------------------------------------------------- what the ways to switch have in common
type Shown = Known & Pick<DesktopWindow, 'focused' | 'minimized' | 'hidden' | 'fullscreen'> & { parked?: boolean };
/** The windows to bring forward, one after the other, so that these containers are in front of everything else; the last one has
 * the keyboard then. Nothing where they are in front already; undefined where none of their windows is open.
 *
 * What the user minimized or hid stays so (`parked`: Medeo hid it), unless it is all that a container has. A full screen of its own has
 * nothing in front of it, and going there would only change the Space. */
export function forward<T extends Shown>(windows: T[], containers: readonly WindowContainer[], placed: ReadonlyMap<string, Assigned>): string[] | undefined {
  const ids = new Set(containers.map(c => c.id)), main = new Set(containers.filter(c => c.priority === 'main').map(c => c.id));
  const asleep = (w: T) => (w.minimized || w.hidden) && !w.parked, boxOf = (w: T) => placed.get(w.id)?.container ?? '', inside = (w: T) => ids.has(boxOf(w));
  const company = new Set(windows.filter(w => inside(w) && !asleep(w)).map(boxOf)), alone = new Set<string>();
  const group = windows.filter(w => inside(w) && (!asleep(w) || (!company.has(boxOf(w)) && !alone.has(boxOf(w)) && !!alone.add(boxOf(w)))));
  if (!group.length) return undefined;
  const front = group.filter(w => !placed.get(w.id)!.behind);
  const goal = [front.filter(w => main.has(boxOf(w))), front, group].flatMap(list => [list.find(w => !asleep(w)), list[0]]).find(Boolean)!;
  const rest = group.filter(w => w !== goal && !w.fullscreen), covered = windows.findIndex(w => !inside(w) && !asleep(w) && !w.parked);
  if (goal.focused && rest.every(w => !asleep(w) && !w.parked && (covered < 0 || windows.indexOf(w) < covered))) return [];
  const behind = (w: T) => Number(!placed.get(w.id)!.behind);
  return [...rest.reverse().sort((a, b) => behind(a) - behind(b)), goal].map(w => w.id);
}
