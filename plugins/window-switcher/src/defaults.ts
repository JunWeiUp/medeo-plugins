// What the PRD leaves open, in one place. Whoever decides otherwise changes it here. After each: where it is from ("add. 3.1" is
// the addition to the wireframes with that number, "WF" a wireframe, "plan 13" the list in the plan).
import type { Here, HoldKey, SideSettings, System } from './data/types.ts';

/** The sidebar slides out when ⌥ is held this long with nothing else, and not for a shortcut with ⌥ (add. 2.2). */
export const HOLD_NUMBERS_MS = 300;
/** ⌘Tab let go within this time switches without a panel (SM7). */
export const QUICK_MS = 120;
/** How long the sidebar stays when it comes out by itself the first time (WF-1). */
export const FIRST_MS = 5000;
/** How long the pointer rests at the edge before the sidebar comes, and how long it may be off it. */
export const REST_MS = 120, AWAY_MS = 380;
/** A line at the bottom of the screen stays this long, longer with something to press (add. 3). */
export const TOAST_MS = 4200, TOAST_ACTION_MS = 7000;
/** Letters that are remembered for a window: at most so many (B13). */
export const LEARN_LETTERS = 3;
/** One wrong letter is forgiven from this many on (table 3-3). */
export const FORGIVE_LETTERS = 4;
/** Fn may not be there on an external keyboard: another key is offered when it was not felt in this time (plan 3). */
export const NO_FN_MS = 3000;
/** How often to look whether Contexts still runs, and how long it may take to quit (plan 7.7). */
export const CONTEXTS_MS = 30_000, CONTEXTS_QUIT_MS = 5000;
/** After typing in the panel of ⌘Tab, letting ⌘ go leaves the list open; Return switches (the user, 2026-12-30). */
export const STAYS_AFTER_TYPING = true;
/** Holding ⌥ brings the sidebar out, with its numbers, on the display the pointer is on (the user, 2026-12-31; add. 1.4 says on that of the
 * window in use). */
export const NUMBERS_ON: 'pointer' | 'window' = 'pointer';
/** With the keyboard taken by a password field the sidebar can still be clicked (add. 6.1; B31 would switch all of it off). */
export const SIDEBAR_WORKS_WHILE_PAUSED = true;
/** Two fingers to the left put the sidebar away: it hangs at the left edge (add. 2.1; B5 says to the right). */
export const SWIPE_AWAY: 'left' | 'right' = 'left';
/** A thin line marks the edge while the sidebar is away, but not over a full screen (WF-1). Medeo draws it. */
export const EDGE_LINE = true;
/** Windows that belong to no container go out of sight with the others when a workspace is shown (the user, 2026-12-30). */
export const HIDE_UNASSIGNED = true;
/** When displays come and go several times within this time, only the last counts (B24). Medeo says so once they have rested for
 * `DISPLAYS_TOLD_MS`. */
export const DISPLAYS_REST_MS = 5000, DISPLAYS_TOLD_MS = 1500;

/** Saving a workspace leaves out what was opened within this time and used for less than that, unless most windows are like that
 * (add. 14.2; B18 says "just opened, hardly used"). */
export const BRIEF_MS = 10 * 60_000, HARDLY_MS = 60_000;
/** Kinds of apps that are written down as a kind when a workspace is saved, so that another browser on another computer is one as
 * well (add. 14.3, WF-6). Of the others the app itself is. */
export const KINDS: readonly string[] = ['browse', 'terminal'];

export const SIDE: SideSettings = { group: 'app', range: 'all', pinned: false };
/** `Command` is ⌘, and the Windows key on Windows. `free`: once ⌘Tab was given back to the system. */
export interface Keys { switch: string; app: string; find: string; /** Where `find` is taken, usually to change the input source. */ findElse: string; free: { switch: string; app: string } }
export const KEYS: Record<System, Keys> = {
  mac: { switch: 'Command+Tab', app: 'Command+`', find: 'Control+Space', findElse: 'Control+Shift+Space', free: { switch: 'Alt+Tab', app: 'Alt+`' } },
  windows: { switch: 'Alt+Tab', app: 'Alt+`', find: 'Control+Shift+Space', findElse: 'Control+Alt+Space', free: { switch: 'Alt+`', app: 'Control+Alt+`' } },
};
/** Held to type, held for the numbers, and what goes with 1 to 9 for the workspaces (table 3-4, plan 9). */
export const HOLDS: Record<System, { find: HoldKey; numbers: 'Alt' | 'Control' | 'Command'; workspaces: string }> = {
  mac: { find: 'Fn', numbers: 'Alt', workspaces: 'Control+Alt' },
  windows: { find: 'RightAlt', numbers: 'Alt', workspaces: 'Command+Control' },
};
/** What to hold where there is no Fn. */
export const WITHOUT_FN: HoldKey = 'RightAlt';
/** Offered for a switcher of one's own. */
export const SWITCHER_KEYS = 'Control+Alt+Tab';

/** `on` and `takeover` are asked for (src/home.ts): nothing is watched before. */
export const here = (): Here => ({
  reposition: true, fullscreen: false, trackpad: false, keys: {}, holds: {}, switchers: [], sides: {}, order: { apps: [], app: [], use: [], none: [] }, told: [], laid: [],
});
