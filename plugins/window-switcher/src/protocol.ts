// Messages between the worker, which decides everything, and the panel page, which draws it.
import type { Box, Mode, Row, Side } from './model.ts';

/** What the panel shows in place of the list: where to put a window, or one container. */
export type Edit = { window: Row; title: string; slot: number } | { container: string };
export interface Show {
  type: 'show'; session: number; mode: Mode; side: Side;
  state: 'ready' | 'starting' | 'denied';
  rows: Row[]; boxes: Box[]; selected: string | null;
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
  /** Return, or ⌥ let go. */
  | { type: 'commit'; session: number }
  | { type: 'cancel'; session: number }
  // Containers. The worker checks every one of these against what it has: the page may be a moment behind.
  /** The container's latest window, as its key does. */
  | { type: 'jump'; session: number; slot: number }
  /** Shows where to put a window, a container, or with neither the list again. */
  | { type: 'edit'; session: number; window?: string; container?: string }
  /** With `title` only windows whose title contains it, otherwise all of the app. */
  | { type: 'put'; session: number; window: string; slot: number; title?: string }
  | { type: 'out'; session: number; window: string }
  | { type: 'rename'; session: number; container: string; name: string }
  | { type: 'renumber'; session: number; container: string; slot: number }
  | { type: 'drop-rule'; session: number; container: string; index: number }
  | { type: 'remove'; session: number; container: string };
