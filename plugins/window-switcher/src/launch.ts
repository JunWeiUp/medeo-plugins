// A workspace is launched (B22, WF-4): the apps of what is not open are opened one after the other, and each window goes to its place as
// soon as it is there. Nobody is kept from working meanwhile, and nobody loses the keyboard (R8). What did not work out is left for the
// user, with one thing to do about each (B23, table 7-3). Which windows are missing says src/wants.ts, and where one goes src/keeper.ts.
import { SETTLE, type Recognizer } from './data/bindings.ts';
import type { Book } from './data/catalog.ts';
import { patience } from './data/targets.ts';
import type { Workspace } from './data/types.ts';
import * as ws from './data/workspaces.ts';
import type { Hiding, Keeper } from './keeper.ts';
import type { LaunchRow, LaunchView, Stage } from './messages.ts';
import type { Window, Windows } from './native.ts';
import type { Want } from './wants.ts';

/** How often it looks while something is on its way, and how long after the last window of an app no other one is expected of it. */
const LOOK_MS = 400, REST_MS = 4000;
/** A window that comes to the front within this time after it came did so by itself. */
const YOUNG_MS = 2500;
/** With everything in place the panel stays for a moment, so that this can be seen. */
const SEEN_MS = 700;
/** Before an app is tried once more. */
const AGAIN_MS = 800;
/** Input this short after the click that launched it is still that click. */
const CLICK_MS = 300;

export interface Item {
  want: Want; stage: Stage;
  /** What is opened with its app: files by Medeo's ids, and addresses. */
  targets: readonly string[];
  /** When its app was opened; how long to wait for it. */
  since?: number; wait?: ReturnType<typeof patience>; longer?: true; tried: number;
  /** Windows that may be the one (`unsure`), and the one it is. */
  maybe: string[]; window?: string;
}
export interface Ports {
  now(): number; after(ms: number, run: () => void): () => void; pause(ms: number): Promise<void>;
  read(): Promise<Windows>; changed(): void;
  keep(): Keeper; windows(): Recognizer; book(): Book; hiding(): Hiding;
  /** The workspace that is shown, by its id: with another one this launch is over. */
  shown(): string | null;
  /** This window belongs to the workspace that is shown. */
  mine(window: Window, list: readonly Window[]): boolean;
  /** Counts what the user does to get to a window. */
  course(): number;
  /** Windows are put into place by themselves; without that they count as being there once they are known. */
  repositions(): boolean;
  /** Opens the app with this id in the catalog. Resolves with what went wrong. */
  open(app: string, targets: readonly string[]): Promise<string | undefined>;
  /** Milliseconds since anybody used keyboard or mouse, where Medeo says so, and where the pointer is. */
  pointer(): Promise<{ x: number; y: number; idle_ms?: number }>;
  activate(window: string): Promise<unknown>;
  /** As a user reads it. */
  row(want: Want): { icon: string; name: string; title: string; get?: true }; name(window: Window): { icon: string; name: string; title: string };
  draw(view: LaunchView | undefined): void;
  /** Everything is in place, or there is nothing left to do about it. `undo`: something was moved, hidden or brought back. */
  finished(what: { stopped: boolean; undo: boolean; items: readonly Item[] }): void;
  /** What was tried and did not open: the sidebar says so. */
  tried(want: Want): void;
  failed(what: string): (error: unknown) => void;
}
interface Session {
  space: Workspace; items: Item[]; at: number; turn: number;
  /** Windows that were there before, the one in use then, and the one the user is in now. */
  before: Set<string>; from?: string; mine?: string;
  /** Somebody has used keyboard or mouse since; the main group has the keyboard. */
  touched: boolean; given: boolean;
  /** The other windows are out of sight. */
  cleared: boolean; stopped: boolean; over: boolean; came: Map<string, number>; brought: Set<string>; job: { done(): boolean }; stop(): void;
}
const ENDED: readonly Stage[] = ['done', 'gone', 'skipped', 'stopped'], TROUBLE: readonly Stage[] = ['unsure', 'late', 'failed', 'absent', 'strange', 'elevated'];
/** What there is to do about each, the first of them the likely one (B23). */
const ACTIONS: Partial<Record<Stage, LaunchRow['actions']>> = { late: ['wait', 'skip'], failed: ['again', 'skip'], absent: ['get', 'skip'], strange: ['choose', 'skip'], elevated: ['skip'] };

export function launching(ports: Ports) {
  let now: Session | undefined;
  /** Windows of apps that were opened for a workspace the user has left since: they go out of sight when they come. */
  let orphans: { apps: Set<string>; before: Set<string>; until: number } | undefined;
  const isReal = (w: Window) => w.role !== 'dialog' && ports.book().treat(w) !== 'dialog' && ports.book().treat(w) !== 'ignore';
  const mainFirst = (space: Workspace) => [...space.containers].sort((a, b) => Number(b.priority === 'main') - Number(a.priority === 'main')).map(c => c.id);

  // ---------------------------------------------------------------- what is shown
  function view(s: Session, may = true): LaunchView {
    // Once everything has a result only what did not work out is listed, also while one of those is tried again.
    s.over ||= may && s.items.every(i => ENDED.includes(i.stage) || TROUBLE.includes(i.stage));
    const all = s.items.filter(i => i.stage !== 'gone'), left = all.filter(i => !ENDED.includes(i.stage)), { over } = s;
    const rows = (over ? left : all).flatMap((i): LaunchRow[] => {
      const { get, ...row } = ports.row(i.want), actions = (ACTIONS[i.stage] ?? []).filter(a => (a !== 'get' || get) && (a !== 'wait' || !i.longer)), base = { id: i.want.id, ...row, stage: i.stage, actions };
      // Each window that may be the one is asked about by its own name (add. 14.8).
      return i.stage === 'unsure' ? i.maybe.map(id => ({ w: windowsNow.find(w => w.id === id), id })).flatMap(({ w, id }) => w ? [{ ...base, ...ports.name(w), window: id, wanted: row.title || row.name, actions: ['this' as const] }] : []) : [{ ...base, ...(i.longer && i.stage === 'late' ? { actions: ['again' as const, 'skip' as const] } : {}) }];
    });
    return { name: s.space.name, done: all.filter(i => i.stage === 'done').length, total: all.length, over, left: left.length, rows };
  }
  let windowsNow: readonly Window[] = [];
  const draw = () => ports.draw(now && now.items.length ? view(now) : undefined);

  // ---------------------------------------------------------------- one app after the other
  async function open(s: Session, items: Item[]): Promise<void> {
    const [{ want: { app } }] = items, targets = [...new Set(items.flatMap(i => i.targets))], to = (stage: Stage) => { for (const i of items) if (!ENDED.includes(i.stage)) i.stage = stage; };
    to('opening'); draw();
    let error = await ports.open(app, targets);
    // Once more by itself, but not for what will not be other the next time.
    if (error && error !== 'application_missing' && !/^target_/.test(error) && now === s && !s.stopped) { await ports.pause(AGAIN_MS); if (now === s && !s.stopped) error = await ports.open(app, targets); }
    if (error) ports.failed('open')(new Error(error));
    if (now !== s) return;
    const at = ports.now();
    for (const i of items) { i.since = at; i.wait = patience(at); i.tried++; }
    if (!s.stopped || !error) to(error === 'application_missing' ? 'absent' : error ? 'failed' : 'expecting');
    draw(); await tick(); after(s);
  }
  async function run(s: Session, items: Item[]): Promise<void> {
    for (const app of new Set(items.map(i => i.want.app))) { if (now !== s || s.stopped) return; const mine = items.filter(i => i.want.app === app && i.stage === 'waiting'); if (mine.length) await open(s, mine); }
  }

  // ---------------------------------------------------------------- windows come
  /** It stands where it belongs. One that has only just come was not looked at by the recognizer yet. */
  const placed = (w: Window) => { const one = ports.windows().live(w.id); return !!one && (one.done || !ports.repositions()); };
  /** Which very window it is matters: the user has put it where no rule would. */
  function certain(i: Item, space: Workspace): boolean { const b = i.want.binding ? ports.windows().byId(i.want.binding) : undefined; return !!b && b.places[space.id]?.by !== 'rule' && ws.ruleFor({ app: b.app, title: b.title }, space, ports.book())?.id !== i.want.container; }
  function match(s: Session, list: readonly Window[]): Item[] {
    const known = ports.windows(), book = ports.book(), time = ports.now(), done: Item[] = [], taken = new Set(s.items.flatMap(i => i.window ?? []));
    const fresh = list.filter(w => !s.before.has(w.id) && isReal(w));
    for (const w of list) if (!s.before.has(w.id) && !s.came.has(w.id)) { s.came.set(w.id, time); for (const i of s.items) if (i.want.app === book.ofWindow(w)) i.wait?.heard(time); }
    const open = () => s.items.filter(i => !ENDED.includes(i.stage) && i.stage !== 'absent' && i.stage !== 'strange'), ends = (i: Item, w: Window) => {
      i.window = w.id; i.maybe = []; taken.add(w.id);
      if (w.reason === 'elevated') { i.stage = 'elevated'; return; }
      if (!placed(w)) return;
      i.stage = 'done'; done.push(i);
      // Its app opened another window in its place: the one that was there before is not missed any more.
      const b = i.want.binding && known.of(w.id)?.id !== i.want.binding ? known.byId(i.want.binding) : undefined; if (b) known.edit(b, { closed: time });
    };
    for (const i of s.items) if (i.window && i.stage !== 'done' && i.stage !== 'elevated') { const w = list.find(w => w.id === i.window); if (w) ends(i, w); else { i.window = undefined; } }
    // The very window first, then any of its app that is in its group.
    for (const i of open()) { const w = i.want.binding && !i.window ? list.find(w => known.of(w.id)?.id === i.want.binding) : undefined; if (w) ends(i, w); }
    const settled = (w: Window) => { const one = known.live(w.id); return !!known.of(w.id) || (!!one && time - one.since >= SETTLE); }, at = ws.assign(list, s.space, { book, binding: id => known.of(id), unsure: known.unsure });
    for (const i of open()) {
      if (i.window || certain(i, s.space)) continue;
      const w = fresh.find(w => !taken.has(w.id) && book.ofWindow(w) === i.want.app && at.get(w.id)?.container === i.want.container && settled(w) && !s.items.some(o => o !== i && !o.window && o.want.binding && known.of(w.id)?.id === o.want.binding));
      if (w) ends(i, w);
    }
    for (const i of open()) {
      if (i.window) continue;
      const own = list.filter(w => isReal(w) && book.ofWindow(w) === i.want.app), last = Math.max(0, ...own.map(w => s.came.get(w.id) ?? 0)), here = own.length > 0;
      if (certain(i, s.space)) {
        // It has come, but nobody can tell which one it is: that is asked, and until then none of them is moved (R6, SM17).
        const maybe = own.filter(w => !taken.has(w.id) && (known.unsure.has(w.id) || (!known.of(w.id) && !s.before.has(w.id))) && time - (known.live(w.id)?.since ?? 0) >= SETTLE + 500).map(w => w.id);
        if (maybe.length) { i.stage = 'unsure'; i.maybe = maybe; continue; }
        if (i.stage === 'unsure') i.stage = 'expecting';
      // Its app did not open it again, and any other of its windows does as well.
      } else if (here && i.stage === 'expecting' && time - Math.max(last, i.since ?? 0) > REST_MS) { i.stage = 'gone'; const b = i.want.binding && known.byId(i.want.binding); if (b) known.edit(b, { closed: time }); continue; }
      // Something was opened with an app that is there anyway: it may have no window of its own.
      if (i.stage === 'expecting' && i.targets.length && own.some(w => s.before.has(w.id)) && time - (i.since ?? 0) > REST_MS) { i.stage = 'done'; continue; }
      if (i.stage === 'expecting' && i.wait?.over(time)) i.stage = 'late';
    }
    return done;
  }
  /** Windows that came while their app was running already are not put into place by themselves: they came for this. */
  async function bring(s: Session, list: readonly Window[]): Promise<void> {
    const known = ports.windows();
    for (const i of s.items) {
      const w = list.find(w => w.id === i.window);
      if (!w || s.before.has(w.id) || s.brought.has(w.id) || known.live(w.id)?.how !== 'new') continue;
      s.brought.add(w.id); await ports.keep().bring(i.want.container, [w.id], list, s.space).catch(ports.failed('bring')); ports.changed();
    }
  }

  // ---------------------------------------------------------------- the keyboard is the user's
  async function focus(s: Session, list: readonly Window[]): Promise<void> {
    const time = ports.now(), p = await ports.pointer().catch(() => undefined), front = list.find(w => w.focused), idle = p?.idle_ms;
    if (now !== s) return;
    if (idle === undefined ? !!front && front.id !== s.from && !s.came.has(front.id) : time - idle > s.at + CLICK_MS) s.touched = true;
    if (front && front.id !== s.mine) {
      const came = s.came.get(front.id), inside = !!p && p.x >= front.frame.x && p.x < front.frame.x + front.frame.width && p.y >= front.frame.y && p.y < front.frame.y + front.frame.height, back = s.mine && list.some(w => w.id === s.mine && !w.parked && !w.minimized);
      // An app that comes forward by itself, while the user is somewhere else: they go on where they were (add. 14.6).
      if (came !== undefined && time - came < YOUNG_MS && s.touched && back && !(inside && (idle ?? 0) < CLICK_MS) && ports.course() === s.turn) { await ports.activate(s.mine!).catch(ports.failed('give back')); return; }
      s.mine = front.id;
    }
    // Nobody has touched anything since: the main group is what they wait for.
    if (s.given || s.touched || ports.course() !== s.turn) return;
    const main = new Set(s.space.containers.filter(c => c.priority === 'main').map(c => c.id)), over = s.items.every(i => ENDED.includes(i.stage) || TROUBLE.includes(i.stage)), goal = s.items.find(i => i.stage === 'done' && i.window && main.has(i.want.container)) ?? (over ? s.items.find(i => i.stage === 'done' && i.window) : undefined);
    if (!goal || !list.some(w => w.id === goal.window)) return;
    s.given = true;
    if (front?.id !== goal.window) { s.mine = goal.window; await ports.activate(goal.window!).catch(ports.failed('focus')); }
  }

  // ---------------------------------------------------------------- over and over, until it is over
  let looking: Promise<void> | undefined;
  /** The windows are looked at. Two who ask at once get the same. */
  const tick = (): Promise<void> => looking ??= look().catch(ports.failed('launch')).finally(() => { looking = undefined; });
  async function look(): Promise<void> {
    const s = now, { state, windows: list } = await ports.read();
    if (state !== 'ready') return;
    windowsNow = list;
    if (orphans) await adopt(list);
    if (!s || now !== s) return;
    if (ports.shown() !== s.space.id) { leave(s); return; }
    const done = match(s, list);
    await bring(s, list);
    if (now !== s) return;
    if (done.length && !s.cleared) {
      // With the first of its windows in place the others go, but for the one the user is in (add. 14.5).
      s.cleared = true; const mine = list.find(w => w.focused)?.id;
      await ports.keep().show(s.space, list, ports.hiding(), { ...(mine ? { keep: mine } : {}), only: s.before, wanted: () => ports.shown() === s.space.id }).catch(ports.failed('show')); ports.changed();
    }
    await focus(s, list);
    if (now !== s) return;
    if (s.items.every(i => ENDED.includes(i.stage))) await finish(s); else draw();
  }
  function after(s: Session): void { s.stop(); if (now === s && !s.items.every(i => ENDED.includes(i.stage))) s.stop = ports.after(LOOK_MS, () => void tick().then(() => after(s))); }
  /** Nothing is on its way any more. The window that was left in view for the user goes with the others, if they are not in it now. */
  async function finish(s: Session): Promise<void> {
    if (now !== s) return;
    now = undefined; s.stop();
    const good = !s.over && s.items.every(i => i.stage === 'done' || i.stage === 'gone');
    if (good) ports.draw(view(s, false));
    if (s.cleared && s.from && ports.shown() === s.space.id) {
      const { windows: list } = await ports.read(), w = list.find(w => w.id === s.from), how = ports.hiding();
      if (w && !w.focused && !ports.mine(w, list) && how !== 'off') { await ports.keep().away([w.id], list, how, { undo: true, wanted: () => ports.shown() === s.space.id }).catch(ports.failed('away')); ports.changed(); }
    }
    const undo = s.job.done();
    if (good) await ports.pause(SEEN_MS);
    // Another one may be under way by now.
    if (now) return;
    draw(); ports.finished({ stopped: s.stopped, undo, items: s.items });
  }
  /** The user has gone on to something else: no other app is opened, and what still comes does not get in the way. */
  function leave(s: Session): void {
    const apps = new Set(s.items.filter(i => i.stage === 'opening' || i.stage === 'expecting' || i.stage === 'late').map(i => i.want.app));
    now = undefined; s.stop(); s.job.done();
    if (apps.size) { orphans = { apps, before: new Set(windowsNow.map(w => w.id)), until: ports.now() + 60_000 }; ports.after(LOOK_MS, () => void tick()); }
    draw();
  }
  async function adopt(list: readonly Window[]): Promise<void> {
    const o = orphans!, book = ports.book(), late = list.filter(w => !o.before.has(w.id) && isReal(w) && !w.parked && o.apps.has(book.ofWindow(w)) && !ports.mine(w, list)), how = ports.hiding();
    if (ports.now() > o.until || ports.shown() === null || how === 'off') { orphans = undefined; return; }
    for (const w of late) o.before.add(w.id);
    const away = late.filter(w => !w.focused).map(w => w.id);
    if (away.length) { await ports.keep().away(away, list, how, { wanted: () => ports.shown() !== null }).catch(ports.failed('away')); ports.changed(); }
  }

  return {
    /** What is not open is opened. `open`: some of its windows are there already, and in front. `job`: all of this is undone at once. */
    async start(space: Workspace, items: Item[], list: readonly Window[], open: boolean, job: { done(): boolean }): Promise<void> {
      if (now) leave(now);
      orphans = undefined;
      // The main group first: with that the user can begin.
      const order = mainFirst(space); items = [...items].sort((a, b) => order.indexOf(a.want.container) - order.indexOf(b.want.container));
      const front = list.find(w => w.focused)?.id, s: Session = { space, items, at: ports.now(), turn: ports.course(), before: new Set(list.map(w => w.id)), ...(front ? { from: front, mine: front } : {}), touched: false, given: open, cleared: open, stopped: false, over: false, came: new Map(), brought: new Set(), job, stop: () => {} };
      now = s; windowsNow = list;
      if (!open) await ports.keep().enter(space, list);
      draw();
      await tick();
      const going = run(s, items);
      after(s);
      await going;
    },
    /** The windows have changed. */
    tick: (): Promise<void> | undefined => now || orphans ? tick() : undefined,
    /** Windows are put into place for it, and nobody says so each time. */
    active: () => !!now,
    /** No other app is opened. What is in place stays there, and what was opened already still goes to its place (table 7-3). */
    async stop(): Promise<void> {
      const s = now;
      if (!s) return;
      s.stopped = true;
      for (const i of s.items) if (!ENDED.includes(i.stage)) { i.stage = 'stopped'; ports.tried(i.want); }
      await finish(s);
    },
    /** Window Management is turned off: nothing else is opened, and there is nothing to say. */
    end(): void { const s = now; now = orphans = undefined; if (s) { s.stopped = true; s.stop(); s.job.done(); } draw(); },
    /** The user does not want to hear of it now: what is left stays in the sidebar, where it can be opened. */
    async later(): Promise<void> { const s = now; if (!s) return; for (const i of s.items) if (!ENDED.includes(i.stage)) { i.stage = 'skipped'; ports.tried(i.want); } await finish(s); },
    /** What the user does about one of them. */
    async press(id: string, what: LaunchRow['actions'][number], window?: string): Promise<Want | undefined> {
      const s = now, i = s?.items.find(i => i.want.id === id);
      if (!s || !i || ENDED.includes(i.stage)) return undefined;
      const time = ports.now();
      if (what === 'skip') { i.stage = 'skipped'; ports.tried(i.want); }
      else if (what === 'wait') { i.stage = 'expecting'; i.longer = true; i.wait = patience(time, Math.max(5000, (i.since ?? time) + 60_000 - time), 60_000); }
      else if (what === 'again') { i.stage = 'waiting'; delete i.longer; draw(); void open(s, [i]).then(() => after(s)); return undefined; }
      else if (what === 'this' && window && i.want.binding) {
        const { windows: list } = await ports.read(), w = list.find(w => w.id === window);
        if (!w) return undefined;
        ports.windows().claim(w, i.want.binding); i.window = window; i.maybe = [];
        await ports.keep().bring(i.want.container, [window], list, s.space).catch(ports.failed('bring')); ports.changed();
      } else return i.want;
      draw(); await tick(); after(s);
      return undefined;
    },
    /** Another app is used for it from now on, or none is (B30). */
    async use(id: string, app: string | undefined): Promise<void> {
      const s = now, i = s?.items.find(i => i.want.id === id);
      if (!s || !i) return;
      if (app === undefined) { i.stage = 'skipped'; draw(); await tick(); after(s); return; }
      i.want = { ...i.want, app }; i.stage = 'waiting'; draw(); await open(s, [i]); after(s);
    },
    draw,
  };
}
export type Launching = ReturnType<typeof launching>;
