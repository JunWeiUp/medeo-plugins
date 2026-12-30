// Workspaces: named groups of containers that come to the front together. Plain functions over plain data.
//
// Containers and their rules stay where they are (`containers`, version 1, src/containers.ts); this says which of them
// belong together and how much each may hold, by their ids. Nothing in here counts while there is no workspace.
import type { DesktopWindow } from '@one2x/medeo-plugin-sdk';
import { BUILT_IN, type Book } from './apps.ts';
import { NAME_LENGTH, SLOTS, STASH, containerOf, type Change, type Container } from './containers.ts';
import { isChord } from './keys.ts';
import { fold, isObject, tidy } from './text.ts';

export type System = 'mac' | 'windows';
export interface Workspace {
  id: string; name: string;
  /** Ids of containers. One that is not there (yet) is passed over, not forgotten. */
  containers: string[];
  /** Each system has its own. */
  hotkey: Record<System, string | null>;
  [more: string]: unknown;
}
/** What a container has beyond its rules. `role` and `urls` are kept here for the work that comes next. */
export interface Extra { role?: string; capacity?: number; overflow?: Overflow; urls?: string[]; [more: string]: unknown }
/** Where windows go that a container has no room for: set aside, or behind the others in the container. */
export type Overflow = 'stash' | 'stack';
export interface Workspaces { version: 2; workspaces: Workspace[]; extras: Record<string, Extra>; [more: string]: unknown }
export const NONE: Workspaces = { version: 2, workspaces: [], extras: {} };
export const MAX_WORKSPACES = 20;

/** Undefined for what this version did not write: it is left alone then. Fields it does not know stay as they are. */
export function parse(value: Record<string, unknown>): Workspaces | undefined {
  if (!Array.isArray(value.workspaces) || !(value.extras === undefined || isObject(value.extras))) return undefined;
  const workspaces: Workspace[] = [], extras: Workspaces['extras'] = {};
  for (const entry of value.workspaces) {
    if (!isObject(entry) || typeof entry.id !== 'string' || !entry.id || workspaces.some(w => w.id === entry.id)) continue;
    const name = tidy(entry.name, NAME_LENGTH), keys = isObject(entry.hotkey) ? entry.hotkey : {};
    if (!name) continue;
    const members = Array.isArray(entry.containers) ? entry.containers.filter((id): id is string => typeof id === 'string' && !!id) : [];
    workspaces.push({ ...entry, id: entry.id, name, containers: [...new Set(members)], hotkey: { mac: isChord(keys.mac) ? keys.mac : null, windows: isChord(keys.windows) ? keys.windows : null } });
  }
  for (const [id, entry] of Object.entries(value.extras ?? {})) {
    if (!isObject(entry)) continue;
    const { capacity, overflow, ...rest } = entry;
    extras[id] = { ...rest, ...(fits(capacity) ? { capacity } : {}), ...(overflow === 'stash' || overflow === 'stack' ? { overflow } : {}) } as Extra;
  }
  return { ...value, version: 2, workspaces, extras };
}
const fits = (capacity: unknown): capacity is number => Number.isInteger(capacity) && (capacity as number) >= 1 && (capacity as number) <= 99;

// ---------------------------------------------------------------- where every window is
type Known = Pick<DesktopWindow, 'id' | 'title' | 'application' | 'application_id'>;
/** `place`: a container's id, `STASH`, or empty for none. `behind`: in a container that has no room for it in front. */
export interface Placed { place: string; behind: boolean }
/** `unsure`: nobody knows which windows these are, so they are in none. `windows`: most recent first. A container that is full keeps the ones used last, those put there by hand before all others. */
export function places(windows: Known[], { containers, pins }: Pick<Change, 'containers' | 'pins'>, { workspaces, extras }: Workspaces, book: Book = BUILT_IN, unsure: ReadonlySet<string> = new Set()): Map<string, Placed> {
  const out = new Map<string, Placed>(), members = new Map<string, string[]>(), on = workspaces.length > 0, byHand = [...pins.keys()];
  for (const window of windows) {
    const pin = pins.get(window.id), aside = on && pin?.container === STASH && pin.app === window.application_id;
    const place = aside ? STASH : on && unsure.has(window.id) ? '' : containerOf(window, containers, pins, book)?.id ?? '';
    out.set(window.id, { place, behind: false });
    if (place && !aside) members.set(place, [...members.get(place) ?? [], window.id]);
  }
  for (const [container, ids] of on ? members : []) {
    const { capacity, overflow } = extras[container] ?? {};
    if (!capacity || ids.length <= capacity) continue;
    const put = (id: string) => pins.get(id)?.container === container ? byHand.indexOf(id) : -1;
    const order = [...ids].sort((a, b) => put(b) - put(a));
    for (const id of order.slice(capacity)) out.set(id, overflow === 'stack' ? { place: container, behind: true } : { place: STASH, behind: false });
  }
  return out;
}
/** Sets one window aside, until it closes or is put somewhere. */
export function stash(state: Change, window: Known): Change {
  const pins = new Map([...state.pins].filter(([id]) => id !== window.id));
  return { ...state, pins: pins.set(window.id, { app: window.application_id, container: STASH }) };
}

type Shown = Known & Pick<DesktopWindow, 'focused' | 'minimized' | 'hidden' | 'fullscreen'> & { parked?: boolean };
/** The windows to bring forward, one after the other, so that the workspace is in front of everything else; the last one has
 * the keyboard then. Nothing where it is in front already; undefined where none of its windows is open.
 *
 * What the user minimized or hid stays so (`parked`: Medeo hid it), unless it is all that a container has. A full screen of its own has nothing in
 * front of it, and going there would only change the Space. */
export function forward<T extends Shown>(windows: T[], workspace: Workspace, placed: Map<string, Placed>, { extras }: Workspaces): string[] | undefined {
  const asleep = (w: T) => (w.minimized || w.hidden) && !w.parked, inside = (w: T) => workspace.containers.includes(placed.get(w.id)?.place ?? '');
  const company = new Set(windows.filter(w => inside(w) && !asleep(w)).map(w => placed.get(w.id)!.place));
  const alone = new Set<string>();
  const group = windows.filter(w => {
    if (!inside(w)) return false;
    if (!asleep(w)) return true;
    const { place } = placed.get(w.id)!;
    return !company.has(place) && !alone.has(place) && !!alone.add(place);
  });
  if (!group.length) return undefined;
  const front = group.filter(w => !placed.get(w.id)!.behind);
  const main = front.filter(w => extras[placed.get(w.id)!.place]?.role === 'main');
  const last = [main, front, group].flatMap(list => [list.find(w => !asleep(w)), list[0]]).find(Boolean)!;
  const rest = group.filter(w => w !== last && !w.fullscreen), covered = windows.findIndex(w => !inside(w) && !asleep(w) && !w.parked);
  if (last.focused && rest.every(w => !asleep(w) && !w.parked && (covered < 0 || windows.indexOf(w) < covered))) return [];
  const behind = (w: T) => Number(!placed.get(w.id)!.behind);
  return [...rest.reverse().sort((a, b) => behind(a) - behind(b)), last].map(w => w.id);
}

// ---------------------------------------------------------------- saving what is there now
export interface Snapshot {
  state: Change;
  /** The containers of the windows on screen, the one used last first. */
  containers: string[];
  /** Those of them that had to be made. */
  fresh: Container[];
  /** Apps for which no number was left. */
  left: string[];
}
/** Every app on screen gets a container that takes all of its windows, unless its window is in one already. A window that was
 * taken out or set aside by hand stays out. */
export function snapshot(state: Change, windows: Shown[], book: Book = BUILT_IN, newId: () => string): Snapshot {
  let { containers } = state;
  const members: string[] = [], fresh: Container[] = [], left: string[] = [];
  for (const window of windows) {
    if (window.minimized || window.hidden) continue;
    let goal = containerOf(window, containers, state.pins, book);
    const pin = state.pins.get(window.id);
    if (!goal && pin?.app === window.application_id && (pin.container === null || pin.container === STASH)) continue;
    if (!goal) {
      const slot = SLOTS.find(s => !containers.some(c => c.slot === s)), name = tidy(window.application, NAME_LENGTH);
      if (!slot) { if (!left.includes(window.application)) left.push(window.application); continue; }
      goal = { id: newId(), slot, name: name || String(slot), rules: [{ app: window.application, ids: [window.application_id] }] };
      fresh.push(goal);
      containers = [...containers, goal].sort((a, b) => a.slot - b.slot);
    }
    if (!members.includes(goal.id)) members.push(goal.id);
  }
  return { state: fresh.length ? { ...state, containers } : state, containers: members, fresh, left };
}

// ---------------------------------------------------------------- changes the user makes
const edit = (all: Workspaces, id: string, make: (w: Workspace) => Workspace): Workspaces => ({ ...all, workspaces: all.workspaces.map(w => w.id === id ? make(w) : w) });
export function create(all: Workspaces, name: string, containers: string[], newId: () => string): Workspaces {
  const text = tidy(name, NAME_LENGTH);
  if (!text || all.workspaces.length >= MAX_WORKSPACES) return all;
  return { ...all, workspaces: [...all.workspaces, { id: newId(), name: text, containers: [...containers], hotkey: { mac: null, windows: null } }] };
}
export function rename(all: Workspaces, id: string, name: string): Workspaces {
  const text = tidy(name, NAME_LENGTH);
  return text ? edit(all, id, w => ({ ...w, name: text })) : all;
}
/** One place to the front (-1) or to the back. */
export function move(all: Workspaces, id: string, by: number): Workspaces {
  const from = all.workspaces.findIndex(w => w.id === id), to = from + Math.sign(by);
  if (from < 0 || to === from || to < 0 || to >= all.workspaces.length) return all;
  const workspaces = [...all.workspaces];
  workspaces.splice(to, 0, ...workspaces.splice(from, 1));
  return { ...all, workspaces };
}
/** Puts a container into the workspace, or takes it out. It may be in several. */
export const toggle = (all: Workspaces, id: string, container: string): Workspaces =>
  edit(all, id, w => ({ ...w, containers: w.containers.includes(container) ? w.containers.filter(c => c !== container) : [...w.containers, container] }));
export const setKeys = (all: Workspaces, id: string, system: System, keys: string | null): Workspaces =>
  keys === null || isChord(keys) ? edit(all, id, w => ({ ...w, hotkey: { ...w.hotkey, [system]: keys } })) : all;
export const remove = (all: Workspaces, id: string): Workspaces => ({ ...all, workspaces: all.workspaces.filter(w => w.id !== id) });
/** How many windows the container holds, `null` for any number, and where the others go. */
export function limit(all: Workspaces, container: string, capacity: number | null, overflow: Overflow): Workspaces {
  if (capacity !== null && !fits(capacity)) return all;
  const { capacity: _, ...rest } = all.extras[container] ?? {};
  return { ...all, extras: { ...all.extras, [container]: { ...rest, ...(capacity === null ? {} : { capacity }), overflow } } };
}
/** Addresses that are opened with the app of a container. */
export function setUrls(all: Workspaces, container: string, urls: string[]): Workspaces {
  const { urls: _, ...rest } = all.extras[container] ?? {};
  return { ...all, extras: { ...all.extras, [container]: urls.length ? { ...rest, urls } : rest } };
}
/** The window of a main container has the keyboard when its workspace is shown. */
export function setMain(all: Workspaces, container: string, main: boolean): Workspaces {
  const { role: _, ...rest } = all.extras[container] ?? {};
  return { ...all, extras: { ...all.extras, [container]: main ? { ...rest, role: 'main' } : rest } };
}
/** The container was removed by the user. */
export function forget(all: Workspaces, container: string): Workspaces {
  if (!(container in all.extras) && !all.workspaces.some(w => w.containers.includes(container))) return all;
  const { [container]: _, ...extras } = all.extras;
  return { ...all, extras, workspaces: all.workspaces.map(w => w.containers.includes(container) ? { ...w, containers: w.containers.filter(c => c !== container) } : w) };
}
/** `Name`, `Name 2`, `Name 3`: the first that is free. */
export function freeName(all: Workspaces, name: string): string {
  const taken = new Set(all.workspaces.map(w => fold(w.name)));
  for (let n = 1; ; n++) { const text = n === 1 ? name : `${name} ${n}`; if (!taken.has(fold(text))) return text; }
}
