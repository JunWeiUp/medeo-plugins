// What Window Management knows, under the names of its PRD (table 2-5). There are three kinds, by where they may go:
//
//   every device of the account   Workspace, WindowContainer, AssignmentRule, LogicalWindow, IgnoreRule, AppSetting, LearnedAbbreviation
//   one for each device           Device, DisplayConfiguration: the others may read and copy them, never change them
//   this computer only            WindowBinding, Here, Now
//
// A title is only ever in the last kind. What goes to the account is made from the first two (src/records.ts), and neither has a
// field that could hold one, but for what the user wrote himself: names, and the text of a rule.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';

export type System = 'mac' | 'windows';

// ---------------------------------------------------------------- shared by every device
export interface Workspace {
  /** `[a-z0-9]{1,24}`, no hyphen: it becomes part of the name of a field on the account. */
  id: string;
  name: string; icon: string;
  /** Where it comes among the others. Moved between two, it gets the middle of theirs. */
  order: number;
  hotkey: Record<System, string | null>;
  /** Launching it opens the apps that are not open yet. */
  openMissing: boolean;
  /** By their `order`. They have no numbers of their own. */
  containers: WindowContainer[];
  /** When it was put into the trash. It is gone for good 30 days later. */
  trashed?: number;
}
export type Priority = 'main' | 'side' | 'stack';
/** Where windows go that a container has no room for: behind the others in it, aside, or to the unassigned ones. */
export type Overflow = 'stack' | 'stash' | 'unassigned';
/** A place for windows of one purpose. Windows come and go, it stays. The user sees it as a group with its name, never as a "container". */
export interface WindowContainer {
  id: string; name: string; icon: string; order: number;
  priority: Priority;
  /** How many windows it holds; `null`: any number. */
  capacity: number | null; overflow: Overflow;
  rules: AssignmentRule[];
  /** Certain windows, whatever the rules say. */
  windows: LogicalWindow[];
  /** Opened when the workspace is launched. */
  urls: string[];
}
/** Windows a container takes by itself: of an app, or of a kind of app; with `title` only those whose title contains it. */
export interface AssignmentRule { app?: string; category?: string; /** The user's own words. */ title?: string }
/** One window of an app, on whatever computer. What tells it from the others of its app is known only where it was seen. */
export interface LogicalWindow { id: string; app: string; /** Only a name the user gave it, never taken from its title. */ label?: string }
/** Windows that are on no list. A whole app is left out by `AppSetting.show`. */
export interface IgnoreRule { id: string; app?: string; title: string }
export interface AppSetting {
  /** Its id in the catalog, or `x-` and a digest of its name for an app the catalog does not have. */
  id: string;
  /** What the user added to what the catalog says; for an app it does not have, all there is. */
  names?: string[]; mac?: string[]; windows?: string[]; category?: string;
  /** On the lists; moved and hidden with workspaces; the shortcuts go to it and the system while it is in front. */
  show: boolean; move: boolean; pauseKeys: boolean;
  /** What is used in its place on that system, by its id, because it is not to be had there: the user has chosen it once (B30).
   * Empty: nothing is, and nobody asks again. */
  instead?: Partial<Record<System, string>>;
}
/** "These letters mean this window": learned when the user chose one that was not the first. */
export interface LearnedAbbreviation { text: string; app: string; /** Of a `WindowBinding`. */ window?: string; at: number }

/** Everything the devices of an account share. */
export interface Shared { workspaces: Workspace[]; apps: AppSetting[]; ignore: IgnoreRule[]; learned: LearnedAbbreviation[] }

// ---------------------------------------------------------------- one for each device
export interface Device { id: string; name: string; system: System; seen: number }
/** Number of the display, then left, top, width and height in per cent of what it has free of menu bar and Dock. `null`: the user
 * took the place away, and the windows stay where they are. */
export type ScreenRegion = [display: number, left: number, top: number, width: number, height: number];
/** Where the containers of a workspace are. Only what the user has set; the rest is suggested anew each time. */
export type ContainerLayout = Record<string, ScreenRegion | null>;
export interface DisplayConfiguration {
  id: string; name: string; used: number;
  /** From left to right. Empty for one that 0.3.0 knew, until it is there again: it did not write down where its displays were. */
  displays: { x: number; y: number; width: number; height: number; primary: boolean }[];
  /** By workspace. */
  layouts: Record<string, ContainerLayout>;
}
/** `wm.device`. `screens`: the system's ids of the displays of each configuration, in the same order. They stay here. */
export interface Displays { configurations: DisplayConfiguration[]; screens: Record<string, string[]> }

// ---------------------------------------------------------------- this computer only
/** What narrows an app down to one window: the part of its title that is still there tomorrow. */
export interface Qualifier { kind: 'project' | 'document' | 'account'; text: string }
/** Who said that a window belongs somewhere, the strongest first (R3). */
export type By = 'hand' | 'learned' | 'rule';
/** Left, top, width and height in per cent of the place its container has. */
export type Part = [left: number, top: number, width: number, height: number];
export interface Place {
  /** A container, or `null`: in none. */
  container: string | null;
  /** `rule`: only remembered, for whoever wants to know what was in there. Where the window goes the rules say anew each time. */
  by: By; at: number;
  /** Two windows of one container that lay above each other do so again. Missing for one that takes all of the place. */
  area?: Part;
}
export interface WindowBinding {
  /** The same as the `LogicalWindow` it stands for, where there is one. */
  id: string;
  app: string; title: string;
  qualifier?: Qualifier;
  /** The same for the same open file. Medeo gives only a digest. */
  documentKey?: string; className?: string;
  /** Which window of the system it is now. */
  osWindow?: string;
  seen: number;
  /** By workspace: so it is never in two containers of one (R2). */
  places: Record<string, Place>;
  /** When the user set it aside (B26). There is one stash, whatever workspace is shown. */
  stash?: number;
  /** What told it from the others of its app when it was last seen: `d`ocument, `q`ualifier, `t`itle, `o`nly window. */
  tells: string;
  /** Closed while its app ran on. Without it, it was there when it was last seen. */
  closed?: number;
  /** Where it was before anything was arranged, and where it was put. */
  before?: WindowFrame; at?: WindowFrame;
  /** From 0.3.0, which kept no titles: the app by its id, and a salted hash of the title. Gone once the window was seen again. */
  print?: { app: string; salt: string; title: string; only: boolean };
}

export type Grouping = 'app' | 'use' | 'none';
export type Range = 'all' | 'display' | 'space';
/** The sidebar of one display. */
export interface SideSettings { group: Grouping; range: Range; pinned: boolean }
/** Held down while typing (`find`), held for the numbers, and with a digit for the workspaces; `null`: not used. */
export type HoldKey = 'Fn' | 'Alt' | 'LeftAlt' | 'RightAlt' | 'LeftCommand' | 'RightCommand' | 'RightControl' | 'CapsLock';
/** A switcher the user added: only the windows of a workspace, or of one of its containers. */
export interface CustomSwitcher { id: string; name: string; workspace: string; container: string | null; keys: string }
export interface Here {
  /** Window Management is on. Undefined while the user was never asked. */
  on?: boolean;
  /** It has ⌘Tab and ⌘` (Alt+Tab and Alt+` on Windows). Undefined for whoever had 0.3.0 and was not asked yet. */
  takeover?: boolean;
  /** The user gave the shortcuts to Contexts for now: `asked` again once it has quit, and only once. */
  keysOff?: { asked: boolean };
  /** Windows are put back into their places by themselves. */
  reposition: boolean;
  /** Also slides out over a full screen, and by two fingers from the top of the trackpad. */
  fullscreen: boolean; trackpad: boolean;
  /** Only what is not the default (src/defaults.ts). */
  keys: Partial<Record<'switch' | 'app' | 'find', string>>;
  holds: { find?: HoldKey | null; numbers?: 'Alt' | 'Control' | 'Command' | null; workspaces?: string | null };
  switchers: CustomSwitcher[];
  /** By the system's id of the display. */
  sides: Record<string, SideSettings>;
  /** The order of the sidebar, which use never changes (R10): apps by their ids, and windows by their bindings, for each grouping. */
  order: { apps: string[] } & Record<Grouping, string[]>;
  /** What was said once and is not said again. */
  told: string[];
  /** Workspaces that were saved on this computer, or whose layout the user has agreed to here. Where nothing else is known
   * of one, its containers get the places that are suggested; any other is not moved about (R14). */
  laid: string[];
}
export interface Now {
  /** The workspace that is shown, and the one before it when none is. */
  workspace: string | null; last?: string;
  /** How it was when it was shown. What another device changes counts from the next time on (R14). */
  definition?: Workspace;
  /** Windows, by their bindings, that Medeo keeps out of sight. They are all there again when it ends, and hidden again when it is back (B32). */
  hidden?: string[];
}
export interface Target { id: string; kind: 'file' | 'folder'; name: string }
/** By container. Medeo keeps the paths and gives ids for them that are good here only. */
export type Files = Record<string, Target[]>;
export type OldAccountStatus = 'waiting' | 'signed_out' | 'off' | 'failed' | 'done';
/** `wm.state`: there is one as soon as everything of 0.3.0 was taken over, or there was nothing. */
export interface State {
  format: 1;
  imported: {
    at: number; containers: number; workspaces: number;
    /** What of it could not be read. It is still where it was. */
    skipped: { containers: number; parts: string[] };
    /** The records that came out of it, by which another device knows not to bring them back once they were deleted. */
    ids: string[];
    /** Status of bringing over 0.3.0 records from the account: retried per account until confirmed read or empty. */
    account?: { status: OldAccountStatus; marks?: string[]; checked?: string[]; rev?: number };
  };
  /** Prints of titles 0.3.0 had learned letters for, until the window is seen again. */
  prints?: { salt: string; titles: Record<string, string> };
}

/** Where windows are that the user put aside for later, or that a full container has no room for. */
export const STASH = 'stash';
