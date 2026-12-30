// Messages between the worker, which decides everything, and the panel page, which draws it.
import type { Box, Mode, Row, Side, Tab } from './model.ts';
import type { Overflow } from './workspaces.ts';

/** What the panel shows in place of the list: where to put a window, one container, one workspace, a new workspace, or
 * the names an app goes by. */
export type Edit =
  | { window: Row; title: string; slot: number; aside?: boolean }
  | { container: string }
  | { workspace: string }
  | { create: { name: string; /** What it would hold; `fresh`: a container made for it. */ boxes: { slot: number; name: string; fresh: boolean }[]; left: string[] } }
  | { app: Row; own: { id: string; names: string[] }[] };
export interface Show {
  type: 'show'; session: number; mode: Mode; side: Side;
  state: 'ready' | 'starting' | 'denied';
  rows: Row[]; boxes: Box[]; selected: string | null;
  /** The workspaces; empty, there are none and nothing says that there could be. */
  tabs: Tab[];
  /** What was typed to find a window. The page has it already, unless it was loaded anew. */
  query: string;
  /** Why a switch did not work; shown instead of the list. */
  notice?: string;
  edit?: Edit;
  /** The side panel beside a window: it has the keyboard, and stays until a window is chosen, Esc, or a click elsewhere. */
  stays?: boolean;
}
export type FromWorker =
  | Show
  | { type: 'rows'; session: number; rows: Row[]; selected: string | null }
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
  /** All that is typed by now, to find a window. */
  | { type: 'find'; session: number; text: string }
  /** Return, or ⌥ let go. */
  | { type: 'commit'; session: number }
  | { type: 'cancel'; session: number }
  // Containers. The worker checks every one of these against what it has: the page may be a moment behind.
  /** The container's latest window, as its key does. */
  | { type: 'jump'; session: number; slot: number }
  /** Shows where to put a window, a container, a workspace, a new one, the names of a window's app, or with none of them the list again. */
  | { type: 'edit'; session: number; window?: string; container?: string; workspace?: string; create?: boolean; names?: boolean }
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
  // The names of apps.
  | { type: 'add-name'; session: number; window: string; name: string }
  | { type: 'drop-app'; session: number; app: string };
