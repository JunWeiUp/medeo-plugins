// What the worker and its windows say to each other. A message of the worker reaches every window, so each names the one it is for.
// Pages get what there is to show, not how: the words on buttons they have themselves.
import type { Grouping, Range, System } from './data/types.ts';
import type { State } from './rows.ts';
import type { Group } from './sidebar.ts';

export interface Button { id: string; label: string }
/** The line at the bottom of the display (src/toast.ts). */
export type ToToast = { to: 'toast'; n: number } & ({ type: 'say'; text: string; buttons: Button[] } | { type: 'in' } | { type: 'out' });
export type FromToast = { from: 'toast' } & ({ type: 'hello' } | { type: 'size'; n: number; width: number; height: number } | { type: 'press'; n: number; id: string } | { type: 'over'; n: number; over: boolean });

/** What can be done with a window or its app. */
export type Deed = 'close' | 'minimize' | 'hide' | 'quit';
export interface RowView {
  id: string; name: string; title: string; icon: string;
  state?: State; /** The workspace it waits in. */ place?: string; /** Why it is as it is, for whoever rests the pointer on it. */ why?: 'elevated' | 'no_accessibility' | 'not_answering' | 'away'; unread?: string; current?: true;
  /** While ⌥ is held: its number, and whether that is what was typed. */
  number?: string; hit?: true;
  /** The user taught these letters to mean this one. */
  taught?: true;
  /** All windows of a container, by its name: how many. */
  count?: number;
  /** What cannot be done with it. */
  no?: Deed[];
}
export interface GroupView { id: string; kind: Group['kind']; name: string; /** Its numbers, `10–19`. */ span?: string; rows: RowView[] }
/** What the top of the sidebar says when something is not as usual. `off`: the user left the shortcuts to Contexts, or to the system.
 * `still`: windows are not put back by themselves. */
export type Chip = { kind: 'off'; contexts: boolean } | { kind: 'paused'; reason: 'secure_input' | 'application' | 'elevated' | 'broken'; name?: string; /** Its window can be gone to. */ window?: true } | { kind: 'still' };
export interface SideView {
  /** `denied`: the system does not let Medeo see the windows any more. */
  mode: 'list' | 'denied' | 'starting';
  system: System; group: Grouping; range: Range; pinned: boolean;
  /** The one that is shown, the one the groups are of, and all there are. */
  workspace?: string; of?: string; workspaces: { id: string; name: string; keys?: string }[];
  chip?: Chip; groups: GroupView[];
  /** How many windows are not listed because of `range`. */
  missing: number;
  /** It came by itself, for the first time: how to get it back is said. */
  first?: true;
  /** What this Medeo can do with windows. */
  deeds: Deed[];
}
export type SideId = `side-${number}`;
export type ToSide = { to: SideId } & ({ type: 'draw'; view: SideView } | { type: 'in' } | { type: 'out' });
export type Place = { before?: string; after?: string };
export type FromSide = { from: 'side'; n: number } & (
  | { type: 'hello' }
  /** The pointer came, or has gone and nothing is open or dragged. */
  | { type: 'enter' } | { type: 'leave' }
  | { type: 'pick'; id: string } | { type: 'do'; id: string; deed: Deed } | { type: 'ignore'; id: string }
  | { type: 'group'; group: Grouping } | { type: 'range'; range: Range } | { type: 'pin'; on: boolean } | { type: 'away' }
  /** A row, or a whole group, was dragged before or after another. */
  | ({ type: 'move'; id: string } & Place) | ({ type: 'move-group'; id: string } & Place)
  /** A row was dragged into another container. */
  | { type: 'assign'; id: string; container: string }
  | { type: 'chip'; what: 'use' | 'go' | 'unpause' | 'reposition' }
  | { type: 'workspace'; id: string | null } | { type: 'allow' });

/** How a panel was opened: ⌘Tab, ⌘` for the app in use, a switcher the user added; the search, and typing while a key is held. */
export type PanelKind = 'switch' | 'app' | 'custom' | 'find' | 'hold';
export interface PanelView {
  /** Which opening of the panel this is; what a page says about an earlier one is late. */
  n: number; kind: PanelKind; system: System;
  /** The app, or the switcher and what it is limited to. */
  name?: string; only?: string;
  query: string; rows: RowView[]; at: number;
  /** It has a field to type into, which has the keyboard. The same panel is on every display, but only on one of them it is `here`. */
  field: boolean; here: boolean;
  /** This key is held down: when it has been for long enough it does something (add. 3.1). */
  holding?: Deed;
  /** To be done to all windows of a container: asked for once more (B9). */
  sure?: { deed: Deed; name: string; count: number };
  deeds: Deed[];
}
export type PanelId = `panel-${number}`;
export type ToPanel = { to: PanelId } & ({ type: 'draw'; view: PanelView } | { type: 'at'; n: number; at: number; holding?: Deed } | { type: 'out' });
export type FromPanel = { from: 'panel'; n: number } & (
  | { type: 'hello' }
  | { type: 'query'; text: string } | { type: 'step'; by: number } | { type: 'commit' } | { type: 'cancel' }
  | { type: 'pick'; id: string } | { type: 'do'; deed: Deed }
  /** It lost the keyboard: the user has clicked elsewhere. */
  | { type: 'blur' });

/** Icons, for every page that asks for them; what is meant for all of them. */
export type ToAll = { to: 'all'; type: 'icons'; icons: Record<string, string> };
