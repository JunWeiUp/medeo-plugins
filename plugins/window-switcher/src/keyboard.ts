// The keys Medeo takes over for us: which ones, from what the user has set, and what becomes of them. A press goes to the panel, to the
// numbers or to a workspace; whatever is not among them stays the system's. Medeo gives all of them back when we do not answer, are
// turned off, or end (R11).
import { isChord, tidyChord } from './data/chords.ts';
import type { Here, HoldKey, System, Workspace } from './data/types.ts';
import * as ws from './data/workspaces.ts';
import { HOLDS, HOLD_NUMBERS_MS, KEYS } from './defaults.ts';
import type { PanelKind } from './messages.ts';
import { code, type KeyEvent, type KeyState, type KeyWatch, type Native, type Refused } from './native.ts';

export const NOBODY: KeyWatch = { chords: [], holds: [], pause_in: [] };
/** What can be chosen for the numbers, by the keys Medeo can tell apart: it knows no left Control. */
export const NUMBER_KEYS: Record<'Alt' | 'Control' | 'Command', HoldKey[]> = { Alt: ['Alt'], Control: ['RightControl'], Command: ['LeftCommand', 'RightCommand'] };
/** Keys of the system itself that Medeo takes over when it is told to. Any other one the system uses is refused, with the reason. */
const OVER: Record<System, RegExp> = { mac: /^Command\+(Tab|`)$/, windows: /^(Alt\+Tab|Command\+Control\+[1-9])$/ };

/** Which keys there are now for the three ways in. Without ⌘Tab the user has the ones that are always free for that (B17). */
export function chosen(here: Here, system: System): { switch: string; app: string; find: string } {
  const all = KEYS[system];
  return { switch: here.takeover ? here.keys.switch ?? all.switch : all.free.switch, app: here.takeover ? here.keys.app ?? all.app : all.free.app, find: here.keys.find ?? all.find };
}
/** What each workspace is switched to by: its own key, else the usual ones with its place among them, unless another has that. */
export function spaceKeys(here: Here, system: System, workspaces: readonly Workspace[]): Map<string, string> {
  const all = ws.active(workspaces), held = here.holds.workspaces === undefined ? HOLDS[system].workspaces : here.holds.workspaces, own = new Set(all.flatMap(w => w.hotkey[system] ?? []));
  return new Map(all.flatMap((w, i) => { const usual = held && i < 9 ? tidyChord(`${held}+${i + 1}`) : null, keys = w.hotkey[system] ?? (usual && !own.has(usual) ? usual : null); return keys && isChord(keys) ? [[w.id, keys] as const] : []; }));
}
export interface Wish {
  here: Here; system: System; workspaces: readonly Workspace[];
  /** Apps, by Medeo's ids, that get all keys while they are in front (B16). */
  pause: string[];
  /** A sidebar is on screen all the time: its numbers are to be seen at once. */
  pinned: boolean;
  /** Tell when the key for typing is held, letters or not: whether this keyboard has one at all. */
  feel?: boolean;
  /** The usual key for the search is somebody else's. */
  findElse: boolean;
}
export function watchFor({ here, system, workspaces, pause, pinned, feel, findElse }: Wish): KeyWatch {
  // The user left them to Contexts for now.
  if (here.keysOff) return NOBODY;
  const keys = chosen(here, system), over = (chord: string) => OVER[system].test(chord) ? { over_system: true } : {}, find = here.holds.find === undefined ? HOLDS[system].find : here.holds.find, numbers = here.holds.numbers === undefined ? HOLDS[system].numbers : here.holds.numbers;
  const known = ws.active(workspaces);
  return {
    chords: [
      { id: 'switch', keys: keys.switch, hold: true, ...over(keys.switch) }, { id: 'app', keys: keys.app, hold: true, ...over(keys.app) }, { id: 'find', keys: findElse && !here.keys.find ? KEYS[system].findElse : keys.find },
      ...here.switchers.filter(s => known.some(w => w.id === s.workspace)).map(s => ({ id: `custom-${s.id}`, keys: s.keys, hold: true })), ...[...spaceKeys(here, system, workspaces)].map(([id, chord]) => ({ id: `space-${id}`, keys: chord, ...over(chord) })),
    ],
    holds: [...(find ? [{ id: 'hold', key: find, starts: 'letter' as const, ...(feel ? { alone_ms: 0 } : {}) }] : []), ...(numbers ? NUMBER_KEYS[numbers].map((key, i) => ({ id: i ? `numbers-${i + 1}` : 'numbers', key, starts: 'digit' as const, alone_ms: pinned ? 0 : HOLD_NUMBERS_MS })) : [])],
    pause_in: pause.slice(0, 64),
  };
}

/** Medeo gave them back because we were too slow to answer, or the system turned them off: they are asked for again by ourselves, each
 * time a little later. After that only the user does. */
const AGAIN_MS = [1000, 5000, 20_000], CALM_MS = 5 * 60_000;
/** Another plugin has the keys, or another Medeo. One that ends is followed at once by the next Medeo; about a plugin nobody says so. */
const OTHER_MS = 30_000;
/** `other`: somebody else has them all, by name where that is known. */
export type Mine = Omit<KeyState, 'reason'> & { reason?: KeyState['reason'] | 'other' };
/** The page may be gone before it says that new keys were pressed. */
export const RECORD_MS = 15_000;
export interface Ports {
  native: Pick<Native, 'keys' | 'keyEvents' | 'keyAck'>;
  wish(): Omit<Wish, 'findElse'>;
  panel: { kind(): PanelKind | undefined; close(): void; start(kind: PanelKind, how?: { custom?: string; back?: boolean; key?: string }): unknown; key(key: string, how: { shift: boolean; repeat: boolean }): unknown; held(key: string): unknown; up(key: string): unknown; end(by: 'release' | 'escape' | 'enter' | 'blocked'): unknown };
  numbers: { alone(on: boolean, held?: number): void; start(digit: string): void; key(key: string): void; end(by: string): void };
  workspace(id: string): void;
  /** The key for typing was held (`Wish.feel`). */
  felt(): void;
  /** Whether the keys are ours, or why not, has changed. */
  changed(): void;
  /** The search goes by another key, because this one is used by somebody (table 3-4). */
  foundElse(refused: Refused): void;
  after(ms: number, run: () => void): () => void;
  now(): number;
  failed(error: unknown): void;
}
export function keyboard(ports: Ports) {
  let on = false, watch = NOBODY, sent = JSON.stringify(NOBODY), state: Mine = { state: 'off' }, refused: Refused[] = [], others: string[] = [], lost: Refused | undefined, session: 'panel' | 'numbers' | undefined, work: Promise<unknown> = Promise.resolve(), again = false, tries: number[] = [], aside: (() => void) | undefined;
  /** Tells Medeo what is wanted, when that is something else than before. Not in the middle of somebody's typing. */
  function apply(): Promise<void> {
    const job = work.then(async () => {
      if (session) { again = true; return; }
      const next = on && !aside ? watchFor({ ...ports.wish(), findElse: !!lost }) : NOBODY, text = JSON.stringify(next);
      if (text === sent) return;
      sent = text; watch = next;
      const answer = await ports.native.keys(watch).catch(error => { if (/resource_busy/.test(code(error))) return undefined; throw error; });
      if (!answer) return taken();
      const find = answer.refused.find(r => r.id === 'find');
      if (next.chords.length && answer.state === 'off' && !answer.reason) { refused = answer.refused; return taken(answer.refused.find(r => r.by)?.by); }
      state = { state: answer.state, ...(answer.reason ? { reason: answer.reason } : {}), ...(answer.application ? { application: answer.application } : {}), ...(answer.application_id ? { application_id: answer.application_id } : {}) };
      refused = answer.refused; others = answer.others ?? [];
      ports.changed();
      if (find && !lost && !ports.wish().here.keys.find) { lost = find; ports.foundElse(find); again = true; }
    }).catch(error => { sent = ''; state = { state: 'off', reason: 'stopped' }; ports.failed(error); askLater(); ports.changed(); });
    work = job.then(() => { if (again && !session) { again = false; void apply(); } });
    return job;
  }
  function askLater(): void {
    tries = tries.filter(at => ports.now() - at < CALM_MS);
    if (tries.length < AGAIN_MS.length) { ports.after(AGAIN_MS[tries.length], () => { if (on && state.state === 'off') { sent = ''; void apply(); } }); tries.push(ports.now()); }
  }
  function taken(by?: string): void {
    state = { state: 'off', reason: 'other', ...(by ? { application: by } : {}) }; ports.changed();
    ports.after(OTHER_MS, () => { if (on && state.reason === 'other') { sent = ''; void apply(); } });
  }
  function heard(e: KeyEvent): void {
    switch (e.type) {
      case 'press':
        if (e.id === 'find') { if (ports.panel.kind() === 'find') ports.panel.close(); else ports.panel.start('find'); } else if (e.id.startsWith('space-')) ports.workspace(e.id.slice(6));
        break;
      case 'start':
        // Medeo waits a second for this before it gives the keys back: at once, before anything else is done.
        void ports.native.keyAck(e.session).catch(ports.failed);
        session = e.id.startsWith('numbers') ? 'numbers' : 'panel';
        if (session === 'numbers') { ports.numbers.start(e.key); break; }
        // ⌥ may have been held for the numbers first, and then for ⌥Tab.
        ports.numbers.alone(false);
        if (e.id === 'hold') ports.panel.start('hold', { key: e.key });
        else if (e.id === 'switch' || e.id === 'app') ports.panel.start(e.id, { back: e.shift });
        else if (e.id.startsWith('custom-')) ports.panel.start('custom', { custom: e.id.slice(7), back: e.shift });
        break;
      case 'key': if (session === 'numbers') { if (!e.repeat) ports.numbers.key(e.key); } else ports.panel.key(e.key, { shift: e.shift, repeat: e.repeat }); break;
      case 'held': if (session === 'panel') ports.panel.held(e.key); break;
      case 'up': if (session === 'panel') ports.panel.up(e.key); break;
      case 'end': if (session === 'numbers') ports.numbers.end(e.by); else ports.panel.end(e.by); session = undefined; if (again) { again = false; void apply(); } break;
      case 'alone': if (e.id === 'hold') { if (e.on) ports.felt(); break; } ports.numbers.alone(e.on, watch.holds.find(h => h.id === e.id)?.alone_ms); break;
      case 'state': {
        const { at: _, type: __, ...next } = e, was = state; state = next;
        // They have come to us by themselves: only asking says which of them.
        if (next.state === 'on' && was.reason === 'other') { sent = ''; void apply(); }
        if (next.state === 'off') {
          // Off means until they are asked for again.
          session = undefined;
          if (next.reason !== 'permission') askLater();
        }
        ports.changed(); break;
      }
    }
  }
  return {
    turn(now: boolean): Promise<void> { on = now; if (!on) state = { state: 'off' }; return apply(); },
    apply,
    /** Asks again for what was refused, or was taken away. */
    retry(): Promise<void> { sent = ''; lost = undefined; tries = []; return apply(); },
    /** None of them are ours while the user presses new ones: those have to reach the page. */
    suspend(now: boolean): Promise<void> { aside?.(); aside = now ? ports.after(RECORD_MS, () => { aside = undefined; void apply(); }) : undefined; return apply(); },
    /** Would Medeo give us these, with the settings, or the workspaces, as they would be then? Who has them if not. */
    async trial(id: string, then: Partial<Pick<Wish, 'here' | 'workspaces'>>): Promise<Refused | undefined> {
      const job = work.then(async () => { const wish = watchFor({ ...ports.wish(), ...then, findElse: false }); sent = ''; return wish.chords.length ? (await ports.native.keys(wish)).refused.find(r => r.id === id) : undefined; });
      work = job.catch(() => {});
      try { return await job; } finally { void apply(); }
    },
    async pull(): Promise<void> { for (const e of (await ports.native.keyEvents()).events) heard(e); },
    state: () => state, refused: () => refused, /** Other programs that see keys before the system does, the one that is asked first in front. */ others: () => others, /** Who has the usual keys of the search, when it goes by others for that reason. */ lost: () => lost, busy: () => session,
  };
}
export type Keyboard = ReturnType<typeof keyboard>;
