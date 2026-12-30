// Messages between the worker, which decides everything, and the panel page, which draws it.
import type { Box, Mode, Row, Side, Tab } from './model.ts';
import type { Area, Region } from './regions.ts';
import type { Now } from './syncer.ts';
import type { Item, Target } from './targets.ts';
import type { Overflow } from './workspaces.ts';

/** What the panel shows in place of the list: where to put a window, one container, one workspace, a new workspace, or
 * the names an app goes by. */
export type Edit =
  /** `leave`: its app is neither moved nor hidden; missing where nothing is. */
  | { window: Row; title: string; slot: number; aside?: boolean; leave?: boolean }
  | { container: string }
  | { workspace: string }
  | { create: { name: string; /** What it would hold; `fresh`: a container made for it. */ boxes: { slot: number; name: string; fresh: boolean }[]; left: string[] } }
  | { app: Row; own: { id: string; names: string[] }[] }
  | { region: Place };
/** Where the windows of a container go. `others`: those shown together with it. */
export interface Place {
  container: string; displays: { key: string; n: number; width: number; height: number }[];
  now: Region | null; suggested: boolean;
  /** Apps whose windows did not become as small as the area. */
  stubborn?: string;
  others: { slot: number; name: string; display: string; area: Area }[];
}
/** What can be done about windows that were moved or hidden. */
export interface Tools { undo: boolean; restore: boolean; hidden: number; paused: boolean }
export interface Show {
  type: 'show'; session: number; mode: Mode; side: Side;
  state: 'ready' | 'starting' | 'denied';
  rows: Row[]; boxes: Box[]; selected: string | null;
  /** The workspaces; empty, there are none and nothing says that there could be. */
  tabs: Tab[];
  /** Missing where Medeo cannot arrange windows, or there is no workspace. */
  tools?: Tools;
  /** Containers can be the same on every device; `asks`: the user has to say whether removals count. Missing where Medeo cannot do it. */
  sync?: 'ready' | 'asks';
  /** What was typed to find a window. The page has it already, unless it was loaded anew. */
  query: string;
  /** Why a switch did not work; shown instead of the list. */
  notice?: string;
  edit?: Edit;
  /** The side panel beside a window: it has the keyboard, and stays until a window is chosen, Esc, or a click elsewhere. */
  stays?: boolean;
  /** The side panel after a click on its field: the same, with the keyboard in the field. */
  finding?: boolean;
}
/** What the window for files and addresses shows. `app`: what they are opened with; `note`: why the last thing was not taken. */
export interface Attached { type: 'targets'; container: string; name: string; app: string; items: Item[]; note?: string }
/** What the window about the other devices shows. */
export interface Synced extends Now { type: 'sync' }
export type FromWorker =
  | Attached
  | Synced
  | Show
  | { type: 'rows'; session: number; rows: Row[]; selected: string | null; query: string; tools?: Tools }
  | { type: 'select'; session: number; selected: string | null }
  /** `slide`: play the way out before the window is hidden. */
  | { type: 'close'; session: number; slide: boolean }
  | { type: 'icons'; icons: Record<string, string> };
export type FromPage =
  | { type: 'hello' }
  /** The pointer left the panel; whether it stays away is checked a moment later. */
  | { type: 'leave'; session: number }
  | { type: 'pick'; session: number; id: string }
  | { type: 'move'; session: number; by: number }
  /** The field was clicked, at the side or while ⌥ is held. */
  | { type: 'look'; session: number }
  /** All that is typed by now, to find a window. */
  | { type: 'find'; session: number; text: string }
  /** Return, or ⌥ let go. */
  | { type: 'commit'; session: number }
  | { type: 'cancel'; session: number }
  // Containers. The worker checks every one of these against what it has: the page may be a moment behind.
  /** The container's latest window, as its key does. */
  | { type: 'jump'; session: number; slot: number }
  /** Shows where to put a window, a container, a workspace, a new one, the names of a window's app, or with none of them the list again. */
  | { type: 'edit'; session: number; window?: string; container?: string; workspace?: string; create?: boolean; names?: boolean; region?: string }
  /** With `title` only windows whose title contains it, otherwise all of the app. */
  | { type: 'put'; session: number; window: string; slot: number; title?: string }
  | { type: 'out'; session: number; window: string }
  | { type: 'rename'; session: number; container: string; name: string }
  | { type: 'renumber'; session: number; container: string; slot: number }
  | { type: 'drop-rule'; session: number; container: string; index: number }
  | { type: 'remove'; session: number; container: string }
  // Workspaces.
  | { type: 'stash'; session: number; window: string }
  /** How many windows the container holds, null for any number, and where the others go. */
  | { type: 'limit'; session: number; container: string; capacity: number | null; overflow: Overflow }
  /** To the front with it, as its key does. */
  | { type: 'go'; session: number; workspace: string }
  /** `save`: with the windows on screen, otherwise empty. */
  | { type: 'create'; session: number; name: string; save: boolean }
  | { type: 'rename-workspace'; session: number; workspace: string; name: string }
  | { type: 'move-workspace'; session: number; workspace: string; by: number }
  | { type: 'member'; session: number; workspace: string; container: string }
  | { type: 'keys'; session: number; workspace: string; keys: string | null }
  | { type: 'remove-workspace'; session: number; workspace: string }
  /** It gets the keyboard when its workspace is shown. */
  | { type: 'main'; session: number; container: string; on: boolean }
  // Places.
  /** `area` null: its windows stay where they are. */
  | { type: 'region'; session: number; container: string; display: string; area: Area | null }
  /** Where its window is now. */
  | { type: 'region-here'; session: number; container: string }
  /** Opens the window to attach files and addresses. */
  | { type: 'attach'; session: number; container: string }
  /** Opens what is not open yet, then shows the workspace. */
  | { type: 'open-all'; session: number; workspace: string }
  | { type: 'tool'; session: number; do: 'undo' | 'restore' | 'show' | 'pause' }
  | { type: 'leave-app'; session: number; window: string; on: boolean }
  /** Opens the window about the other devices. */
  | { type: 'sync'; session: number }
  // From that window, which has no session. `sync-changed`: Medeo was asked to turn it on or off.
  | { type: 'hello-sync' }
  | { type: 'sync-changed' }
  // From the window for files and addresses, which has none either.
  | { type: 'hello-targets' }
  | { type: 'target-add'; container: string; target?: Target; address?: string }
  | { type: 'target-drop'; container: string; target: string }
  /** Opens them now, whether or not the container has a window. */
  | { type: 'target-open'; container: string }
  // The names of apps.
  | { type: 'add-name'; session: number; window: string; name: string }
  | { type: 'drop-app'; session: number; app: string };
