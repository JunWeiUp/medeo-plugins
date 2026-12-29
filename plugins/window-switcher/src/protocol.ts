// Messages between the worker, which decides everything, and the panel page, which draws it.
import type { Mode, Row, Side } from './model.ts';

export interface Show {
  type: 'show'; session: number; mode: Mode; side: Side;
  state: 'ready' | 'starting' | 'denied';
  rows: Row[]; selected: string | null;
  /** Why a switch did not work; shown instead of the list. */
  notice?: string;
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
  | { type: 'cancel'; session: number };
