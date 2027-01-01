// What the worker and its windows say to each other. A message of the worker reaches every window, so each names the one it is for.
// Pages get what there is to show, not how: the words on buttons they have themselves.
import type { Regions, Shape } from './data/layout.ts';
import type { Grouping, HoldKey, Overflow, Priority, Range, System, Target } from './data/types.ts';
import type { Offer } from './offers.ts';
import type { State } from './rows.ts';
import type { Gone } from './trash.ts';
import type { Group } from './sidebar.ts';

export interface Button { id: string; label: string }
/** The line at the bottom of the display (src/toast.ts). */
export type ToToast = { to: 'toast'; n: number } & ({ type: 'say'; text: string; buttons: Button[] } | { type: 'in' } | { type: 'out' });
export type FromToast = { from: 'toast' } & ({ type: 'hello' } | { type: 'size'; n: number; width: number; height: number } | { type: 'press'; n: number; id: string } | { type: 'over'; n: number; over: boolean });

/** What can be done with a window or its app. */
export type Deed = 'close' | 'minimize' | 'hide' | 'quit';
export interface RowView {
  id: string; name: string; title: string; icon: string;
  state?: State; /** The workspace it waits in. */ place?: string; /** Why it is as it is, for whoever rests the pointer on it. */ why?: 'elevated' | 'no_accessibility' | 'not_answering' | 'away' | 'stash' | 'missing' | 'absent' | 'strange'; /** Its app can be downloaded. */ get?: true; unread?: string; current?: true;
  /** While ⌥ is held: its number, and whether that is what was typed. */
  number?: string; hit?: true;
  /** The user taught these letters to mean this one. */
  taught?: true;
  /** The user has put it aside; or it cannot be put out of sight. */
  stash?: true; stays?: true;
  /** It was put into its group a moment ago (WF-3). */
  fresh?: true;
  /** All windows of a container, by its name: how many. */
  count?: number;
  /** What cannot be done with it. */
  no?: Deed[];
}
export interface GroupView { id: string; kind: Group['kind']; name: string; /** The name of a drawing. */ icon?: string; /** Its numbers, `10–19`. */ span?: string; rows: RowView[] }
/** What the top of the sidebar says when something is not as usual. `off`: the user left the shortcuts to Contexts, or to the system.
 * `still`: windows are not put back by themselves. */
export type Chip = { kind: 'off'; contexts: boolean } | { kind: 'paused'; reason: 'secure_input' | 'application' | 'elevated' | 'broken' | 'other'; name?: string; /** Its window can be gone to. */ window?: true } | { kind: 'still' };
export interface SideView {
  /** `denied`: the system does not let Medeo see the windows any more. */
  mode: 'list' | 'denied' | 'starting';
  system: System; group: Grouping; range: Range; pinned: boolean;
  /** The one that is shown, and all there are. `launch`: none is, or nothing of it is open, and they come first of all (WF-4). */
  workspace?: string; workspaces: SpaceView[]; launch?: true;
  /** How much of the one that is shown is not open and could be; and that windows can go back to where they were before anything was arranged. */
  missing_here?: number; restore?: true;
  chip?: Chip; groups: GroupView[];
  /** How many windows are not listed because of `range`. */
  missing: number;
  /** It came by itself, for the first time: how to get it back is said. */
  first?: true;
  /** What this Medeo can do with windows. */
  deeds: Deed[];
  /** What is on screen can be saved: the way to it is always at the bottom (WF-3). Windows can be put aside. */
  save?: true; aside?: true;
}
/** `icon`: the name of a drawing, else empty. `count`: how many windows it has, open or not; only where they come first of all. */
export interface SpaceView { id: string; name: string; icon: string; keys?: string; count?: number }
export type SideId = `side-${number}`;
/** `over`: a window itself is dragged over this group, or over none. */
export type ToSide = { to: SideId } & ({ type: 'draw'; view: SideView } | { type: 'in' } | { type: 'out' } | { type: 'over'; group: string | null });
/** Where a group is in the page, from top to bottom: a window can be dropped there. */
export interface Zone { group: string; top: number; height: number }
export type Place = { before?: string; after?: string };
export type FromSide = { from: 'side'; n: number } & (
  | { type: 'hello' }
  /** The pointer came, or has gone and nothing is open or dragged. */
  | { type: 'enter' } | { type: 'leave' }
  | { type: 'pick'; id: string } | { type: 'do'; id: string; deed: Deed } | { type: 'ignore'; id: string }
  | { type: 'group'; group: Grouping } | { type: 'range'; range: Range } | { type: 'pin'; on: boolean } | { type: 'away' }
  /** A row, or a whole group, was dragged before or after another. */
  | ({ type: 'move'; id: string } & Place) | ({ type: 'move-group'; id: string } & Place)
  /** A row was dragged into another group; `null`: out of all of them; `stash`: it is put aside. */
  | { type: 'assign'; id: string; container: string | null } | { type: 'zones'; zones: Zone[] }
  | { type: 'chip'; what: 'use' | 'go' | 'unpause' | 'reposition' }
  /** `null`: none of them, and every window is there. `restore`: to where they were before anything was arranged. `get`: to its download page. */
  | { type: 'workspace'; id: string | null } | { type: 'restore' } | { type: 'save' } | { type: 'layout' } | { type: 'edit'; id: string } | { type: 'remove'; id: string } | { type: 'get'; id: string });

/** How a panel was opened: ⌘Tab, ⌘` for the app in use, a switcher the user added; the search, and typing while a key is held. */
export type PanelKind = 'switch' | 'app' | 'custom' | 'find' | 'hold';
export interface PanelView {
  /** Which opening of the panel this is; what a page says about an earlier one is late. */
  n: number; kind: PanelKind; system: System;
  /** The app, or the switcher and what it is limited to. */
  name?: string; only?: string;
  query: string; rows: RowView[]; at: number;
  /** It has a field to type into, which has the keyboard. */
  field: boolean;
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

/** Where the groups of a workspace are on these displays (WF-6). `first`: it is launched when that is agreed to. `set`: what this set of displays is
 * called. `now`: where its windows are, as something to start from; `others`: how it is on other computers, to look at and to copy (table 5-3).
 * A group without a place in `regions` has none. */
export interface LayoutView { kind: 'layout'; space: string; name: string; first?: true; boxes: { id: string; name: string; priority: Priority }[]; shapes: Shape[]; regions: Regions; suggested: Regions; set: string; now?: Regions; others?: { device: string; sets: OtherSet[] }[] }
/** One set of displays of another computer. Its displays have only numbers here. `used`: when. */
export interface OtherSet { id: string; name: string; used: number; shapes: Shape[]; regions: Regions }
/** Which app is used here in place of `app` (figure 12 of the additions): first those of the same kind, which is called `of`. `now`: the one so far. */
export interface ChooseView { kind: 'choose'; app: string; system: System; query: string; of?: string; same: Offer[]; others: Offer[]; now?: string }
/** The dialog (src/sheet.ts): what is on screen is saved as a workspace (WF-3). `left`: apps that were only open for a moment. */
export type SheetView = { kind: 'save'; name: string; groups: { name: string; where: string; apps: string }[]; left: string[] } | LayoutView | ChooseView;
export type ToSheet = { to: 'sheet'; type: 'draw'; view: SheetView };
export type FromSheet = { from: 'sheet' } & (
  | { type: 'hello' } | { type: 'size'; height: number } | { type: 'cancel' }
  | { type: 'save'; name: string; names: string[] }
  | { type: 'layout'; regions: Regions } | { type: 'set-name'; name: string }
  /** Apps by a few letters; the one that is used from now on, empty: none is. */
  | { type: 'seek'; text: string } | { type: 'use'; app: string });

/** How far one window of a workspace is that is launched (table 7-3). `gone`: its app did not open it again, and another one does as well. */
export type Stage = 'waiting' | 'opening' | 'expecting' | 'done' | 'gone' | 'unsure' | 'late' | 'failed' | 'absent' | 'strange' | 'elevated' | 'skipped' | 'stopped';
export interface LaunchRow {
  id: string; icon: string; name: string; title: string; stage: Stage;
  /** Where it is not sure that this window is the one: it, and what is looked for. */
  window?: string; wanted?: string;
  /** What can be done about it: "this is the one", wait longer, once more, leave it, get it, choose another app. */
  actions: ('this' | 'wait' | 'again' | 'skip' | 'get' | 'choose')[];
}
/** The panel at the bottom right while a workspace is launched (WF-4). `over`: everything has a result, and only what did not work out is listed. */
export interface LaunchView { name: string; system?: System; done: number; total: number; over: boolean; left: number; rows: LaunchRow[] }
export type ToLaunch = { to: 'launch'; type: 'draw'; view: LaunchView };
export type FromLaunch = { from: 'launch' } & ({ type: 'hello' } | { type: 'size'; height: number } | { type: 'press'; id: string; what: LaunchRow['actions'][number]; window?: string } | { type: 'stop' } | { type: 'later' });

/** Icons, for every page that asks for them; what is meant for all of them. */
export type ToAll = { to: 'all'; type: 'icons'; icons: Record<string, string> };

// ---------------------------------------------------------------- the window of Window Management: what it is, and its settings
export type Tab = 'spaces' | 'common' | 'keys' | 'apps' | 'ignore' | 'learn';
/** `intro`: before it is on. `device`: the same on another computer of somebody who has workspaces already (WF-6). `contexts`: the user says whose
 * shortcuts count. `grant`: the system has to let Medeo see windows first. */
export type HomeStep = 'intro' | 'device' | 'contexts' | 'grant' | 'settings';
/** What came along with the account: from which computer, and how many groups each has. */
export interface Brought { from: string; workspaces: { name: string; icon: string; groups: number }[] }
export type KeyId = 'switch' | 'app' | 'find';
/** A group of a workspace, as it is edited (figure 9 of the additions). */
export interface BoxView {
  id: string; name: string; icon: string; span?: string; priority: Priority; capacity: number | null; overflow: Overflow;
  /** What it takes: an app, a kind of app, only windows with these words in the title, or a certain window. */
  takes: { key: string; icon: string; name: string; kind?: true; title?: string; window?: true; /** What is used here in its place, where there is none for this system; `choose`: that can be changed. */ here?: string; choose?: true }[];
  /** What is opened when the workspace is launched, and with which app; and for which of these it has one. */
  opens: { key: string; kind: 'file' | 'folder' | 'address'; name: string; with?: string }[]; can: ('file' | 'folder' | 'address')[];
}
/** All workspaces, and the one that is looked at. `own`: the key is not the one of its place. `full`: it can have no more groups. */
export interface SpacesView {
  list: SpaceView[]; kinds: { id: string; name: string }[]; full?: true;
  /** Deleted ones that can still be brought back. */
  gone: Gone[];
  at?: { id: string; name: string; icon: string; keys: string; own?: true; by?: string; open: boolean; boxes: BoxView[] };
}
/** What is changed about a workspace, or about one of its groups. A workspace that is removed can be brought back for a while. */
export type SpaceChange =
  | { what: 'name'; text: string } | { what: 'icon'; icon: string } | { what: 'move'; before: string | null } | { what: 'remove' }
  /** Of a workspace: whether launching it opens what is not open; one more group. */
  | { what: 'open'; on: boolean } | { what: 'add' }
  | { what: 'take'; app?: string; kind?: string; title?: string } | { what: 'drop'; key: string } | { what: 'choose'; key: string } | { what: 'priority'; priority: Priority } | { what: 'limit'; capacity: number | null; overflow: Overflow }
  | { what: 'attach'; target: Target } | { what: 'address'; url: string } | { what: 'detach'; key: string };
/** What is held for the numbers, in one word for both of a pair. */
export type NumberKey = 'Alt' | 'Control' | 'Command';
export interface SettingsView {
  system: System; spaces: SpacesView;
  /** Not as usual: the same as at the top of the sidebar. */
  denied?: true; chip?: Chip;
  /** Missing where this Medeo has no keys for us. Keys are written as they are read: `⌃⌥1`. */
  keys?: {
    takeover: boolean; usual: Record<'switch' | 'app', string>; free: Record<'switch' | 'app', string>;
    /** `changed`: not the usual one. `instead`: of this one, which somebody else uses. `by`: somebody else has these keys, and who. */
    rows: { id: KeyId; keys: string; changed?: true; instead?: string; /** Unless it is changing the input source. */ instead_by?: string; by?: string }[];
    find: HoldKey | null; numbers: NumberKey | null; workspaces: string | null; holds: { find: HoldKey[]; numbers: NumberKey[]; workspaces: string[] }; /** Those that cannot be used here, and why. */ no: { find?: string; numbers?: string };
    switchers: { id: string; name: string; workspace: string; container: string | null; only: string; keys: string; by?: string }[];
    /** What a switcher can be limited to; none without a workspace. `suggest`: keys nobody uses yet. */
    places: { workspace: string; container: string | null; name: string }[]; name: string; suggest?: { keys: string; name: string };
    /** Other programs that see keys before the system does, the one that is asked first in front. */
    others: string[];
  };
  reposition?: boolean; edge?: { fullscreen: boolean; trackpad?: boolean | 'missing' };
  sync?: { on: boolean; status: 'off' | 'signed_out' | 'waiting' | 'up_to_date' | 'needs_confirmation'; at: number | null; refused: number };
  /** Pending or failed 0.3.0 account import, or unreadable 0.3.0 items left untouched. */
  migration?: { status: 'failed' | 'waiting' | 'signed_out' | 'off' | 'skipped'; skipped?: number; retry?: true };
  apps: { id: string; name: string; icon: string; show: boolean; move: boolean; pause: boolean }[];
  /** A whole app has the id `app:<id>`. */
  ignored: { id: string; name: string; icon: string; title?: string; count: number }[];
  /** Without a title the window is not open now. */
  learned: { text: string; name: string; icon: string; title?: string }[];
  /** Medeo keeps us running, or not: then it can be turned off here. */
  keeps: boolean;
}
export type ToHome = { to: 'home' } & (
  | { type: 'step'; step: Exclude<HomeStep, 'settings'>; system: System; keeps: boolean; /** It came by itself: over the windows, without a title bar and without the keyboard (R8). */ quiet?: true; /** Contexts was asked to quit, or did not. */ contexts?: 'quitting' | 'stuck'; brought?: Brought }
  | { type: 'settings'; view: SettingsView; tab?: Tab }
  /** What became of keys that were pressed: they can be used, or why not. */
  | { type: 'pressed'; id: string; keys: string; name: string; error?: string }
  | { type: 'preview'; text: string; app: string | null; windows: string[] }
  /** This group was added; these apps were found. */
  | { type: 'added'; id: string } | { type: 'sought'; text: string; apps: Offer[] });
export type FromHome = { from: 'home' } & (
  | { type: 'hello' } | { type: 'later' }
  /** The user has clicked: the page itself has told Medeo to keep us running, which only a click can. */
  | { type: 'on' } | { type: 'off' } | { type: 'contexts'; ours: boolean } | { type: 'tab'; tab: Tab }
  | { type: 'set'; what: 'takeover' | 'reposition' | 'fullscreen' | 'trackpad'; on: boolean }
  | { type: 'hold'; what: 'find' | 'numbers' | 'workspaces'; key: string | null }
  /** The user is about to press new keys: until they have, none are ours. */
  | { type: 'record'; on: boolean }
  /** The workspace that is looked at; what is changed about it, or about its group `box`; apps of this computer by a few letters. */
  | { type: 'space'; id: string } | { type: 'restore'; id: string } | { type: 'purge'; id: string } | { type: 'edit'; id: string; box?: string; change: SpaceChange } | { type: 'seek'; text: string }
  /** For one of the three, or `space-` and a workspace; for a switcher (`switcher`, or a new one) they are only looked at. `null`: the usual ones again. */
  | { type: 'press'; id: string; keys: string | null }
  | { type: 'switcher'; id?: string; name: string; workspace: string; container: string | null; keys: string } | { type: 'switcher-gone'; id: string }
  | { type: 'app'; id: string; what: 'show' | 'move' | 'pause'; on: boolean }
  /** Which windows have these words in the title: to be ignored, or to go `into` a group. */
  | { type: 'preview'; app: string | null; text: string; into?: string } | { type: 'ignore'; app: string | null; text: string } | { type: 'listed'; id: string }
  | { type: 'forget'; text: string }
  /** Syncing was turned on or off; the page has asked Medeo itself, as only a window may. */
  | { type: 'sync' } | { type: 'migrate-retry' } | { type: 'chip'; what: 'use' | 'go' | 'unpause' | 'reposition' });
