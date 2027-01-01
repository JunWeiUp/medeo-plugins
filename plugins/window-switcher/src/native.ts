// Medeo's window management as this plugin uses it. The SDK it is built with (0.11.5) does not have the newer methods yet: these are
// their types as medeo-desktop-plugin-sdk has them, to be taken from there once it is published. What a Medeo cannot do is not
// among the methods it names, and then nothing here asks for it.
import { applications, capabilities, operations, windowManagement } from '@one2x/medeo-plugin-sdk';
import type { Installed } from './apps.ts';
import type { DesktopWindow as Known, ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';

export type { ManagedScreen, WindowFrame };
export interface Window extends Known {
  /** Out of sight by `hide`. */
  parked?: boolean;
  role?: 'standard' | 'dialog'; document_key?: string; class_name?: string;
  /** On the Space (Windows: virtual desktop) in front, or on another; absent when that cannot be told. */
  space?: 'here' | 'elsewhere';
  tabs?: number; web_app?: boolean;
  /** What cannot be done with it, and why. */
  limits?: ('move' | 'hide' | 'close' | 'minimize')[];
  reason?: 'elevated' | 'not_answering' | 'no_accessibility';
}
export interface Windows { state: 'starting' | 'ready' | 'denied'; revision: number; windows: Window[] }
/** An app that runs, also without a window. */
export interface App { application_id: string; application: string; bundle_id: string; application_path: string; windows: number; active: boolean; hidden: boolean; badge?: string }

export type EdgeEvent = { display_id: string; x: number; y: number } & ({ kind?: 'edge'; edge: 'left' | 'right' } | { kind: 'trackpad' });
export type DropEvent = { kind: 'over'; window: string; area: string | null } | { kind: 'drop'; window: string; area: string };
export interface EdgeOptions { in_fullscreen?: boolean; line?: string[]; trackpad?: boolean; drops?: ({ id: string } & WindowFrame)[] }

export type HoldKey = 'Fn' | 'Alt' | 'LeftAlt' | 'RightAlt' | 'LeftCommand' | 'RightCommand' | 'RightControl' | 'CapsLock';
export interface KeyWatch {
  chords: { id: string; keys: string; hold?: boolean; over_system?: boolean }[];
  holds: { id: string; key: HoldKey; starts: 'letter' | 'digit'; alone_ms?: number }[];
  pause_in: string[];
}
export interface KeyState {
  state: 'on' | 'paused' | 'off';
  reason?: 'secure_input' | 'application' | 'elevated' | 'permission' | 'not_answering' | 'stopped';
  application?: string; application_id?: string;
}
export interface Refused { id: string; error: 'shortcut_system' | 'shortcut_conflict' | 'not_supported'; by?: string }
export interface KeyAnswer extends KeyState { taken: string[]; refused: Refused[]; others: string[] }
export type KeyEvent = { at: number } & (
  | { type: 'press'; id: string }
  | { type: 'start'; id: string; session: number; key: string; shift: boolean }
  | { type: 'key'; session: number; key: string; shift: boolean; repeat: boolean }
  | { type: 'held'; session: number; key: string }
  | { type: 'up'; session: number; key: string; ms: number }
  | { type: 'end'; session: number; by: 'release' | 'escape' | 'enter' | 'blocked' }
  | { type: 'alone'; id: string; on: boolean }
  | ({ type: 'state' } & KeyState));

export interface Acted { id: string; done?: true; asks?: true; error?: string }
export interface Hidden { id: string; by?: 'application' | 'corner' | 'minimize' | null; frame?: WindowFrame; error?: string }
export interface Placed { id: string; frame?: WindowFrame; resized?: boolean; error?: string }

/** What this Medeo can do. */
export type StartReason = 'startup' | 'command' | 'launcher' | 'open' | 'wake' | 'recover' | 'enable' | 'install';
export interface PlatformState { keep_running: boolean; turned_on: boolean; start_reason: StartReason }
export type OldAccountRead =
  | { status: 'ready'; records: readonly { id: string; fields: Record<string, unknown> }[]; account?: string }
  | { status: 'waiting' | 'signed_out' | 'off' | 'failed' };

export interface Able {
  /** Hide windows and put many of them into place. */
  arrange: boolean;
  /** The apps that run, and with them everything the other newer methods and fields tell. */
  apps: boolean;
  keys: boolean; act: boolean; input: boolean;
  /** Records of the account; whether in a collection of their own is found out by asking. */
  sync: boolean;
  /** Open an app, also without going to it; a newer table of apps; whether Medeo keeps this plugin running, and its live state. */
  launch: boolean; catalog: boolean; keepRunning: boolean; platformState: boolean;
}
export async function ableTo(): Promise<Able> {
  // Before Medeo commits a newly-booted instance, capabilities.list fails with stale_instance:
  // let load() retry rather than treating every newer capability as missing for the whole run.
  const all = await capabilities.list().catch(error => { if (known(error, 'stale_instance')) throw error; return []; });
  const have = new Set(all.flatMap(c => c.available_methods ?? []));
  const has = (...methods: string[]) => methods.every(m => have.has(m)), own = (...names: string[]) => has(...names.map(n => `window_management.${n}`));
  return {
    arrange: own('set_frames', 'hide', 'show'), apps: own('apps'), keys: own('keys', 'key_events', 'key_ack'), act: own('act'), input: own('input_source'),
    sync: has('storage.sync_state', 'storage.sync_enable', 'storage.sync_put', 'storage.sync_list'), launch: has('applications.launch'), catalog: has('applications.catalog'), keepRunning: has('platform.keep_running'), platformState: has('platform.state'),
  };
}

const wait = <T>(job: Promise<{ id: string; status: string }>): Promise<T> => job.then(j => operations.wait<T>(j));
const call = <T>(method: string, args: Record<string, unknown> = {}): Promise<T> => wait<T>(capabilities.invoke(`window_management.${method}`, args));
/** An answer that comes in pages. One that changed between two of them is asked for again. */
async function pages<T extends { revision: number; next: number | null }>(method: string, args: Record<string, unknown>, join: (first: T, rest: T[]) => T): Promise<T> {
  for (;;) {
    const got: T[] = [];
    for (let offset = 0; ;) {
      const page = await capabilities.invoke<T>(`window_management.${method}`, { ...args, offset });
      if (got.length && page.revision !== got[0].revision) break;
      got.push(page);
      if (page.next === null || page.next === undefined) return join(got[0], got);
      offset = page.next;
    }
  }
}
export const native = {
  windows: () => windowManagement.list() as Promise<Windows>,
  apps: async (badges = false): Promise<App[]> => (await pages<{ revision: number; next: number | null; apps: App[] }>('apps', badges ? { badges } : {}, (first, all) => ({ ...first, apps: all.flatMap(p => p.apps) }))).apps,
  screens: () => wait<ManagedScreen[]>(windowManagement.screens()),
  pointer: () => wait<{ x: number; y: number; modifiers?: string[]; idle_ms?: number }>(windowManagement.pointer()),
  icons: async (ids: string[]) => (await wait<{ icons: Record<string, string | null> }>(windowManagement.icons(ids))).icons,
  activate: (id: string) => wait<{ focused: true; again?: true }>(windowManagement.activate(id)),
  activateApp: (application_id: string) => call<{ focused: true; again?: true }>('activate', { application_id }),
  /** `[]` and no options: nothing is watched. An older Medeo does not know the options. */
  edges: (edges: 'left'[], delay_ms: number, options?: EdgeOptions) => call<{ watching: string[]; trackpad?: 'on' | 'off' | 'missing' }>('edges', { edges, delay_ms, ...options }),
  edgeEvents: () => capabilities.invoke<(EdgeEvent | DropEvent)[]>('window_management.edge_events'),
  place: async (items: ({ id: string } & WindowFrame)[]) => (await call<{ results: Placed[] }>('set_frames', { items })).results,
  hide: async (ids: string[], method: 'auto' | 'minimize') => (await call<{ results: Hidden[] }>('hide', { ids, method })).results,
  show: async (ids?: string[]) => (await call<{ results: Hidden[] }>('show', ids ? { ids } : {})).results,
  act: async (action: 'close' | 'minimize', ids: string[]) => (await call<{ results: Acted[] }>('act', { action, ids })).results,
  actApp: async (action: 'hide' | 'quit', application_ids: string[]) => (await call<{ results: Acted[] }>('act', { action: `${action}_application`, application_ids })).results,
  keys: (watch: KeyWatch) => call<KeyAnswer>('keys', { ...watch }),
  keyEvents: () => capabilities.invoke<{ now: number; events: KeyEvent[] }>('window_management.key_events'),
  keyAck: (session: number) => call<null>('key_ack', { session }),
  input: (mode: 'latin' | 'restore') => call<{ changed: boolean }>('input_source', { mode }),
  installed: async (again: boolean) => { const { status, error, entries } = await applications.list(again); return { status, error, entries: entries as Installed[] }; },
  /** `activate: false`: it does not take the keyboard, as far as it does not come forward by itself. An older Medeo says so in another way. */
  launch: (id: string, activate: boolean, quiet: boolean) => activate ? applications.launch(id) : quiet ? capabilities.invoke<{ id: string }>('applications.launch', { id, activate }) : capabilities.invoke<{ id: string }>('applications.open', { id, targets: [], activate }),
  open: (id: string, targets: string[], activate: boolean) => capabilities.invoke<{ id: string }>('applications.open', { id, targets, activate }),
  launched: async () => { const { launch } = await applications.state(); return { launch }; },
  /** Of installed apps, by the ids `installed` gives; those that are still being drawn are left out. */
  appIcons: async (ids: string[]) => { const { icons, pending } = await applications.icons(ids); return { icons, pending }; },
  /** Authoritative live Host state for this official plugin. */
  platformState: () => capabilities.invoke<PlatformState>('platform.state'),
};
export type Native = typeof native;
/** The newer table of apps, as Medeo has downloaded and checked it; undefined when it never has. */
export async function downloaded(): Promise<unknown> {
  for (let text = '', offset = 0, sequence = -1; ;) {
    const page = await capabilities.invoke<{ sequence: number; data: string; next: number | null } | null>('applications.catalog', { offset });
    if (!page) return undefined;
    if (offset && page.sequence !== sequence) { text = ''; offset = 0; continue; } // a newer one came between two pages
    sequence = page.sequence; text += page.data;
    if (page.next === null || page.next === undefined) return JSON.parse(text);
    offset = page.next;
  }
}
/** Everything 0.3.0 has on the account, beside our own collection. */
export async function oldRecords(): Promise<{ id: string; fields: Record<string, unknown> }[]> {
  const out: { id: string; fields: Record<string, unknown> }[] = [];
  for (let after: string | null = null; ;) {
    const page: { items: typeof out; next: string | null } = await capabilities.invoke('storage.sync_list', after ? { after } : {});
    out.push(...page.items);
    if (!page.next || page.next === after) return out;
    after = page.next;
  }
}
/** Reads 0.3.0 account records while distinguishing not-ready, signed-out, off, failed and confirmed empty. */
export async function oldAccount(): Promise<OldAccountRead> {
  let state: { enabled: boolean; status: string; last_synced_at: number | null };
  try { state = await capabilities.invoke('storage.sync_state', {}); } catch { return { status: 'failed' }; }
  if (state.status === 'signed_out') return { status: 'signed_out' };
  if (!state.enabled || state.status === 'off') return { status: 'off' };
  if (state.last_synced_at === null) return { status: 'waiting' };
  try {
    const records = await oldRecords();
    const mark = records.find(r => r.id === 'account')?.fields.mark;
    return { status: 'ready', records, ...(typeof mark === 'string' && mark ? { account: mark } : {}) };
  } catch { return { status: 'failed' }; }
}
export const code = (error: unknown): string => (error instanceof Error ? error.message : String(error)) || 'failed';
/** The first of these an error names. */
export const known = <T extends string>(error: unknown, ...codes: T[]): T | undefined => codes.find(c => code(error).includes(c));
