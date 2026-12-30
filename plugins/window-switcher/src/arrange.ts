// What happens when a workspace is shown: which windows come, where they go, which are hidden, and which one gets the
// keyboard. Plain functions; src/keeper.ts carries it out.
import type { DesktopWindow, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { traits } from './quirks.ts';
import { close } from './regions.ts';
import type { Placed } from './workspaces.ts';

/** A window as a Medeo that can hide windows tells it. */
export type Window = DesktopWindow & { parked?: boolean; role?: string; document_key?: string; class_name?: string };
/** Out of sight by the user's own doing: Medeo did not hide it, and does not bring it back. */
export const asleep = (w: Window) => (w.minimized || w.hidden) && !w.parked;
export interface Move { id: string; from: WindowFrame; to: WindowFrame }
export interface Plan { place: Move[]; show: string[]; hide: string[]; focus: string }
export interface Scene {
  /** The one used last first. */
  windows: Window[];
  placed: ReadonlyMap<string, Placed>;
  /** Those of the workspace, and among them the main one. */
  containers: readonly string[]; main: ReadonlySet<string>;
  /** Where the windows of a container go. */
  frames: ReadonlyMap<string, WindowFrame>;
  /** The user keeps this app for himself, or it is no window to work in. */
  leave(window: Window): boolean;
  float?(window: Window): boolean;
  /** It is not clear which windows these are: they are not moved. */
  unsure: ReadonlySet<string>;
}
/** Undefined where no window of the workspace is open. */
export function plan({ windows, placed, containers, main, frames, leave, float = () => false, unsure }: Scene): Plan | undefined {
  const boxOf = (w: Window) => placed.get(w.id)?.place ?? '', inside = windows.filter(w => containers.includes(boxOf(w)) && !float(w));
  if (!inside.length) return undefined;
  const awake = inside.filter(w => !asleep(w)), front = awake.filter(w => !placed.get(w.id)!.behind);
  const focus = [front.filter(w => main.has(boxOf(w))), front, awake, inside].find(list => list.length)![0];
  const alone = windows.filter(w => !containers.includes(boxOf(w)) && !asleep(w) && !w.parked && !w.fullscreen && !leave(w));
  // A dialog goes with its app: by itself it would be a loose end, and without it the app would not go as a whole.
  const stays = new Set(windows.filter(w => !asleep(w) && !w.parked && w.role !== 'dialog' && !alone.includes(w)).map(w => w.application_id));
  for (const w of inside) if (!asleep(w)) stays.add(w.application_id);
  return {
    place: moves(awake.filter(w => !w.fullscreen && w.role !== 'dialog' && !leave(w) && !unsure.has(w.id)), w => frames.get(boxOf(w))),
    show: inside.filter(w => w.parked).map(w => w.id),
    hide: alone.filter(w => w.role !== 'dialog' || !stays.has(w.application_id)).map(w => w.id),
    focus: focus.id,
  };
}
/** The windows that are not where they should be. */
export const moves = (windows: Window[], to: (w: Window) => WindowFrame | undefined): Move[] =>
  windows.flatMap(w => { const goal = to(w); return goal && !close(w.frame, goal, traits(w).loose) ? [{ id: w.id, from: w.frame, to: goal }] : []; });

/** One call takes 64 windows. Those of one app stay together, as far as they fit: Medeo hides an app as a whole only when it is
 * asked for all of its windows at once. */
export function batches(windows: Window[], ids: string[], most = 64): string[][] {
  const wanted = new Set(ids), apps = new Map<string, string[]>(), out: string[][] = [[]];
  for (const w of windows) if (wanted.has(w.id)) apps.set(w.application_id, [...apps.get(w.application_id) ?? [], w.id]);
  for (const list of apps.values()) {
    if (out.at(-1)!.length + list.length > most && out.at(-1)!.length) out.push([]);
    for (let at = 0; at < list.length; at += most) { if (at) out.push([]); out.at(-1)!.push(...list.slice(at, at + most)); }
  }
  return out.filter(part => part.length);
}
