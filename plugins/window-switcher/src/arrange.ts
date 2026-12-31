// What happens when a workspace is shown: which windows come, where they go, which are hidden, and which one gets the
// keyboard. Plain functions; src/keeper.ts carries it out.
import { close } from './data/displays.ts';
import type { Assigned } from './data/workspaces.ts';
import { HIDE_UNASSIGNED } from './defaults.ts';
import type { Window, WindowFrame } from './native.ts';

/** Out of sight by the user's own doing: Medeo did not hide it, and does not bring it back. */
export const asleep = (w: Window) => (w.minimized || w.hidden) && !w.parked;
export interface Move { id: string; from: WindowFrame; to: WindowFrame }
export interface Plan { place: Move[]; show: string[]; hide: string[]; focus: string }
export interface Scene {
  /** The one used last first. */
  windows: readonly Window[];
  placed: ReadonlyMap<string, Assigned>;
  /** The containers of the workspace, and among them the main ones. */
  containers: ReadonlySet<string>; main: ReadonlySet<string>;
  /** Where this window of that container goes. */
  goal(window: Window, container: string): WindowFrame | undefined;
  /** Stays in view, whatever it belongs to: the user is in it. */
  keep?: string;
  /** Neither moved nor hidden: the user, or the catalog, says so for its app. */
  leave(window: Window): boolean;
  /** Not a window to work in: a small one over everything, or a panel. */
  aside(window: Window): boolean;
  loose(window: Window): number | undefined;
  /** It is not clear which windows these are: they are not moved. */
  unsure: ReadonlySet<string>;
}
/** The windows that are not where they should be. */
export const moves = (windows: readonly Window[], to: (w: Window) => WindowFrame | undefined, loose: (w: Window) => number | undefined = () => undefined): Move[] =>
  windows.flatMap(w => { const goal = to(w); return goal && !close(w.frame, goal, loose(w)) ? [{ id: w.id, from: w.frame, to: goal }] : []; });
/** Undefined where no window of the workspace is open. */
export function plan({ windows, placed, containers, main, goal, keep, leave, aside, loose, unsure }: Scene): Plan | undefined {
  const boxOf = (w: Window) => placed.get(w.id)?.container ?? '', mine = windows.filter(w => containers.has(boxOf(w)) && !aside(w));
  if (!mine.length) return undefined;
  const awake = mine.filter(w => !asleep(w)), front = awake.filter(w => !placed.get(w.id)!.behind);
  const focus = [front.filter(w => main.has(boxOf(w))), front, awake, mine].find(list => list.length)![0];
  const alone = windows.filter(w => w.id !== keep && !containers.has(boxOf(w)) && (HIDE_UNASSIGNED || placed.get(w.id)?.container !== null) && !asleep(w) && !w.parked && !w.fullscreen && !leave(w) && !aside(w) && !w.limits?.includes('hide'));
  // A dialog goes with its app: by itself it would be a loose end, and without it the app would not go as a whole.
  const stays = new Set(windows.filter(w => !asleep(w) && !w.parked && w.role !== 'dialog' && !alone.includes(w)).map(w => w.application_id));
  for (const w of mine) if (!asleep(w)) stays.add(w.application_id);
  return {
    place: moves(awake.filter(w => !w.fullscreen && w.role !== 'dialog' && !leave(w) && !w.limits?.includes('move') && !unsure.has(w.id)), w => goal(w, boxOf(w)), loose),
    show: mine.filter(w => w.parked).map(w => w.id),
    hide: alone.filter(w => w.role !== 'dialog' || !stays.has(w.application_id)).map(w => w.id),
    focus: focus.id,
  };
}
/** One call takes 64 windows. Those of one app stay together, as far as they fit: Medeo hides an app as a whole only when it is
 * asked for all of its windows at once. */
export function batches(windows: readonly Window[], ids: readonly string[], most = 64): string[][] {
  const wanted = new Set(ids), apps = new Map<string, string[]>(), out: string[][] = [[]];
  for (const w of windows) if (wanted.has(w.id)) apps.set(w.application_id, [...apps.get(w.application_id) ?? [], w.id]);
  for (const list of apps.values()) {
    if (out.at(-1)!.length + list.length > most && out.at(-1)!.length) out.push([]);
    for (let at = 0; at < list.length; at += most) { if (at) out.push([]); out.at(-1)!.push(...list.slice(at, at + most)); }
  }
  return out.filter(part => part.length);
}
