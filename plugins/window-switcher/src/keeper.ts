// Keeps the windows of a workspace where they belong: moves and hides them when one is shown, puts them back when an app
// or Medeo was started again or the displays changed, and undoes all of it. Which window is which it asks the recognizer
// (src/data/bindings.ts); what belongs where comes in through `Ports`. It draws nothing.
//
// Windows move by themselves at four moments only (R12): a workspace is shown, an app came back, Medeo was started, the displays
// changed. A window nobody can tell from another is not moved at all (R6).
import { asleep, batches, moves, plan, type Move } from './arrange.ts';
import { LATE, SETTLE, type Recognizer } from './data/bindings.ts';
import type { Traits } from './data/catalog.ts';
import * as displays from './data/displays.ts';
import type { Displays, Workspace } from './data/types.ts';
import type { Assigned } from './data/workspaces.ts';
import type { Hidden, ManagedScreen, Placed, Window, WindowFrame } from './native.ts';

export type Hiding = 'auto' | 'minimize' | 'off';
export interface Ports {
  now(): number;
  screens(): Promise<ManagedScreen[]>;
  place(items: ({ id: string } & WindowFrame)[]): Promise<Placed[]>;
  show(ids?: string[]): Promise<Hidden[]>;
  hide(ids: string[], method: 'auto' | 'minimize'): Promise<Hidden[]>;
  windows: Recognizer;
  /** The workspace that is shown, as it was then: what another device changes counts from the next time on (R14). */
  workspace(): Workspace | undefined;
  /** Another one is shown, or none. */
  setWorkspace(workspace: Workspace | undefined): Promise<void>;
  assigned(windows: readonly Window[], workspace: Workspace): ReadonlyMap<string, Assigned>;
  displays(): Displays;
  setDisplays(next: Displays): Promise<void>;
  /** The name for a set of so many displays. */
  nameOf(displays: number): string;
  /** What pinned sidebars keep of the displays (B5). */
  reserve(): displays.Reserve;
  /** Windows go back to their places by themselves (R16). */
  repositions(): boolean;
  /** Neither moved nor hidden. */
  leave(window: Window): boolean;
  /** No window to work in. */
  aside(window: Window): boolean;
  traits(window: Window): Traits;
  /** Look at the windows again after this many milliseconds, whether or not something changed. */
  later(ms: number): void;
  /** Writes down what is known of the windows. Nothing moves before that is done: it says where they were. */
  flush(): Promise<void>;
}
/** Everything one step did. */
interface Step { moved: Move[]; hid: string[]; shown: string[]; was: Workspace | undefined; focus?: string }
/** What there is to tell about it. */
export interface Done { focus?: string; moved: number; hid: number; suggested: boolean; stubborn: string[] }
const STEPS = 10;

export function keeper(ports: Ports) {
  const known = ports.windows, history: Step[] = [];
  let shape = '', on = false, work: Promise<unknown> = Promise.resolve();
  /** One thing after the other: a look at the windows must not see half of a switch. */
  const alone = <T>(job: () => Promise<T>): Promise<T> => { const next = work.then(job); work = next.catch(() => {}); return next; };
  const took = (step: Step) => { if (step.moved.length || step.hid.length || step.shown.length) { history.push(step); if (history.length > STEPS) history.shift(); } };

  const visible = (f: WindowFrame, screens: ManagedScreen[]) => {
    const at = displays.regionOf(f, screens);
    return displays.keysOf(screens).find(k => k.key === at?.display)?.screen.visible_frame ?? (screens.find(s => s.primary) ?? screens[0])?.visible_frame;
  };
  const inParts = async <I, O>(items: readonly I[], run: (part: I[]) => Promise<O[]>): Promise<O[]> => { const rows: O[] = []; for (let at = 0; at < items.length; at += 64) rows.push(...await run(items.slice(at, at + 64))); return rows; };
  /** Moves windows and says which did not become as small as asked. Those stay in view. */
  async function put(list: readonly Move[], screens: ManagedScreen[]): Promise<{ moved: Move[]; stubborn: string[] }> {
    const moved: Move[] = [], stubborn: string[] = [], again: Move[] = [], ask = (part: Move[]) => ports.place(part.map(m => ({ id: m.id, ...m.to })));
    for (const row of await inParts(list, ask)) {
      const move = list.find(m => m.id === row.id);
      if (!move || row.error || !row.frame) continue;
      const is = row.frame, area = visible(move.to, screens), one = { ...move, to: is };
      moved.push(one);
      if (is.width > move.to.width + 12 || is.height > move.to.height + 12) stubborn.push(move.id);
      const goal = area ? displays.inside({ ...is, x: move.to.x, y: move.to.y }, area) : is;
      if (!displays.close(is, goal, 1)) again.push({ ...one, to: goal });
    }
    if (again.length) for (const row of await inParts(again, ask)) { const one = moved.find(m => m.id === row.id); if (one && row.frame) one.to = row.frame; }
    return { moved, stubborn };
  }
  /** Puts windows into their areas. Where they were is on disk before the first one moves. `byUser`: a window that is not where it
   * was put last was moved by the user, and that is the place to go back to. */
  async function arrange(windows: readonly Window[], list: readonly Move[], screens: ManagedScreen[], byUser: boolean): Promise<{ moved: Move[]; stubborn: string[] }> {
    if (!list.length) return { moved: [], stubborn: [] };
    const windowOf = (id: string) => windows.find(w => w.id === id)!;
    for (const move of list) {
      const b = known.ensure(windowOf(move.id));
      if (!b.before || (byUser && b.at && !displays.close(b.at, move.from))) known.edit(b, { before: move.from });
    }
    await ports.flush();
    const done = await put(list, screens);
    for (const { id, to } of done.moved) {
      const b = known.of(id), { again } = ports.traits(windowOf(id));
      if (b) known.edit(b, { at: to });
      if (again) { twice.set(id, { to, due: ports.now() + again }); ports.later(again + 50); }
    }
    return { moved: done.moved, stubborn: [...new Set(done.stubborn.map(id => windowOf(id).application))] };
  }
  const areas = (screens: ManagedScreen[], workspace: Workspace) => {
    const { regions, suggested } = displays.regionsFor(ports.displays(), screens, workspace), reserve = ports.reserve();
    return { suggested, frames: new Map(Object.entries(regions).flatMap(([id, region]) => { const f = displays.frameOf(region, screens, reserve); return f ? [[id, f] as const] : []; })) };
  };
  const mayMove = (w: Window) => !asleep(w) && !w.fullscreen && w.role !== 'dialog' && !ports.leave(w) && !ports.aside(w) && !w.limits?.includes('move') && !known.unsure.has(w.id);
  const loose = (w: Window) => ports.traits(w).loose;
  const shapeOf = (screens: ManagedScreen[]) => JSON.stringify(displays.keysOf(screens).map(({ key, screen: { frame: f } }) => [key, f.x, f.y, f.width, f.height]));
  /** The windows of the workspace that is shown, to where they belong now. */
  async function straighten(windows: readonly Window[], workspace: Workspace, screens: ManagedScreen[], which: (w: Window) => boolean): Promise<Done> {
    const { frames, suggested } = areas(screens, workspace), placed = ports.assigned(windows, workspace), mine = new Set(workspace.containers.map(c => c.id));
    const { moved, stubborn } = await arrange(windows, moves(windows.filter(w => which(w) && mayMove(w) && mine.has(placed.get(w.id)?.container ?? '')), w => frames.get(placed.get(w.id)!.container!), loose), screens, false);
    took({ moved, hid: [], shown: [], was: workspace });
    return { moved: moved.length, hid: 0, suggested: moved.length > 0 && suggested.length > 0, stubborn };
  }
  /** Apps that go back to a place of their own right after they were moved are told once more. */
  const twice = new Map<string, { to: WindowFrame; due: number }>();
  async function insist(windows: readonly Window[]): Promise<void> {
    const now = ports.now(), list: Move[] = [];
    for (const [id, { to, due }] of twice) {
      if (now < due) continue;
      twice.delete(id);
      const w = windows.find(w => w.id === id);
      // Much later it is the user who has moved it.
      if (w && mayMove(w) && now < due + 2 * SETTLE && !displays.close(w.frame, to)) list.push({ id, from: w.frame, to });
    }
    if (list.length) await put(list, await ports.screens());
  }
  const bringBack = (ids?: string[]) => ids ? inParts(ids, part => ports.show(part)) : ports.show();
  const back = async (ids?: string[]) => (await bringBack(ids)).filter(r => r.by).map(r => r.id);
  async function hide(windows: readonly Window[], ids: readonly string[], method: 'auto' | 'minimize'): Promise<string[]> {
    const hid: string[] = [];
    for (const part of batches(windows, ids)) for (const row of await ports.hide(part, method)) if (row.by) hid.push(row.id);
    return hid;
  }

  return {
    /** This Medeo can hide windows and arrange many of them at once. */
    on: () => on,
    async load(able: boolean): Promise<void> { on = able; if (on) shape = shapeOf(await ports.screens().catch(() => [])); },
    /** The windows as they are now. Says what was moved, when an app or Medeo has come back. */
    observe: (windows: readonly Window[]) => alone(async (): Promise<Done | undefined> => {
      await known.look(windows);
      if (!on) return undefined;
      await insist(windows);
      const now = ports.now(), workspace = ports.workspace(), coming = (w: Window) => { const one = known.live(w.id)!; return one.how === 'back' && !one.done && now - one.first <= LATE; };
      const ready = windows.filter(w => coming(w) && now - known.live(w.id)!.since >= SETTLE && !known.unsure.has(w.id));
      let done: Done | undefined;
      if (workspace && ports.repositions() && ready.length) {
        const placed = ports.assigned(windows, workspace), own = new Set(workspace.containers.map(c => c.id)), mine = ready.filter(w => own.has(placed.get(w.id)?.container ?? ''));
        known.settle(mine);
        done = await straighten(windows, workspace, await ports.screens(), w => mine.includes(w));
      }
      const waiting = windows.filter(coming);
      if (waiting.length) ports.later(waiting.some(w => now - known.live(w.id)!.since < SETTLE) ? SETTLE + 50 : LATE);
      return done?.moved ? done : undefined;
    }),
    /** To the front with a workspace. Undefined where none of its windows is open. `focus`: this one gets the keyboard, else one of
     * the main container (B21). `wanted`: nobody has gone on to something else. */
    show: (workspace: Workspace, windows: readonly Window[], hiding: Hiding, { focus, wanted = () => true }: { focus?: string; wanted?: () => boolean } = {}) => alone(async (): Promise<Done | undefined> => {
      await known.look(windows);
      const screens = await ports.screens(), was = ports.workspace(), main = new Set(workspace.containers.filter(c => c.priority === 'main').map(c => c.id));
      shape = shapeOf(screens);
      const { frames, suggested } = areas(screens, workspace);
      const todo = plan({ windows, placed: ports.assigned(windows, workspace), containers: new Set(workspace.containers.map(c => c.id)), main, frames, leave: ports.leave, aside: ports.aside, loose, unsure: known.unsure });
      if (!todo) return undefined;
      const step: Step = { moved: [], hid: [], shown: [], was, focus: windows.find(w => w.focused)?.id };
      await ports.setWorkspace(workspace);
      known.settle(windows);
      try {
        const { moved, stubborn } = await arrange(windows, ports.repositions() ? todo.place : [], screens, true);
        step.moved = moved;
        const come = [...new Set([...todo.show, ...(focus && windows.some(w => w.id === focus && w.parked) ? [focus] : [])])];
        if (come.length) {
          const rows = await bringBack(come);
          step.shown = rows.filter(r => r.by).map(r => r.id);
          // A hidden window takes its place only when it is back: until then Medeo says what was asked for, not what the app allows.
          const off = moved.filter(m => rows.some(r => r.id === m.id && r.frame && !displays.close(r.frame, m.to))).map(m => todo.place.find(p => p.id === m.id)!);
          const late = await arrange(windows, off, screens, false);
          step.moved = moved.map(m => late.moved.find(l => l.id === m.id) ?? m);
          stubborn.push(...late.stubborn.filter(app => !stubborn.includes(app)));
        }
        // Somebody who went on to a window meanwhile keeps it.
        if (hiding !== 'off' && wanted()) step.hid = await hide(windows, todo.hide.filter(id => id !== focus), hiding);
        return { focus: focus && windows.some(w => w.id === focus) ? focus : todo.focus, moved: step.moved.length, hid: step.hid.length, suggested: moved.length > 0 && suggested.length > 0, stubborn };
      } finally { took(step); void ports.flush().catch(() => {}); }
    }),
    /** Windows that came because their app was opened for this container, to the place it has. */
    bring: (container: string, ids: readonly string[], windows: readonly Window[], workspace: Workspace) => alone(async (): Promise<Done> => {
      await known.look(windows);
      const mine = windows.filter(w => ids.includes(w.id));
      known.settle(mine);
      if (!on) return { moved: 0, hid: 0, suggested: false, stubborn: [] };
      const screens = await ports.screens(), { frames } = areas(screens, workspace);
      const { moved, stubborn } = await arrange(windows, moves(mine.filter(mayMove), () => frames.get(container), loose), screens, true);
      took({ moved, hid: [], shown: [], was: ports.workspace() });
      return { moved: moved.length, hid: 0, suggested: false, stubborn };
    }),
    /** The displays changed, or the computer woke up. Undefined where nothing had to be done. */
    displays: (windows: readonly Window[]) => alone(async (): Promise<Done | undefined> => {
      const screens = await ports.screens(), now = shapeOf(screens), workspace = ports.workspace();
      if (!on || now === shape || !screens.length) return undefined;
      shape = now;
      if (!workspace || !ports.repositions()) return undefined;
      await known.look(windows);
      const done = await straighten(windows, workspace, screens, () => true);
      return done.moved ? done : undefined;
    }),
    /** A sidebar was pinned, or a place was changed: the windows of the workspace that is shown, to where they belong. */
    straighten: (windows: readonly Window[]) => alone(async (): Promise<Done | undefined> => {
      const workspace = ports.workspace();
      if (!on || !workspace) return undefined;
      await known.look(windows);
      return straighten(windows, workspace, await ports.screens(), () => true);
    }),
    /** Takes back the last step as a whole. A window that was moved since is the user's. */
    undo: (windows: readonly Window[]) => alone(async (): Promise<{ focus?: string }> => {
      const step = history.pop();
      if (!step) return {};
      const here = new Map(windows.map(w => [w.id, w]));
      const { moved } = await put(step.moved.filter(m => here.has(m.id) && displays.close(here.get(m.id)!.frame, m.to)).map(m => ({ id: m.id, from: m.to, to: m.from })), []);
      for (const { id, to } of moved) { const b = known.of(id); if (b) known.edit(b, b.before && displays.close(b.before, to) ? { before: undefined, at: undefined } : { at: to }); }
      const come = step.hid.filter(id => here.get(id)?.parked), away = step.shown.filter(id => here.has(id) && !here.get(id)!.parked && !asleep(here.get(id)!));
      if (come.length) await back(come);
      if (away.length) await hide(windows, away, 'auto');
      await ports.setWorkspace(step.was);
      await ports.flush();
      return step.focus && here.has(step.focus) ? { focus: step.focus } : {};
    }),
    /** Everything back to where it was before anything was arranged. */
    restore: (windows: readonly Window[]) => alone(async () => {
      await known.look(windows);
      const screens = await ports.screens(), step: Step = { moved: [], hid: [], shown: [], was: ports.workspace() };
      const list = windows.flatMap(w => { const before = known.of(w.id)?.before, area = before && visible(before, screens); return before && area ? [{ id: w.id, from: w.frame, to: displays.regionOf(before, screens) ? before : displays.inside(before, area) }] : []; });
      const { moved } = await put(list, []);
      step.moved = moved;
      for (const { id } of moved) known.edit(known.of(id)!, { before: undefined, at: undefined });
      step.shown = await back();
      took(step);
      await ports.setWorkspace(undefined);
      await ports.flush();
    }),
    /** Every hidden window back, where it is, and no workspace shown. */
    showAll: () => alone(async () => {
      took({ moved: [], hid: [], shown: await back(), was: ports.workspace() });
      await ports.setWorkspace(undefined);
    }),
    /** It is turned off: every hidden window is back, and the workspace stays the one for when it is on again (B32). */
    release: () => alone(async () => { if (on) await back(); }),
    /** Hidden or brought back by themselves, such as a window that is set aside (B26). */
    away: (ids: readonly string[], windows: readonly Window[], hiding: 'auto' | 'minimize' = 'auto') => alone(() => hide(windows, ids, hiding)),
    back: (ids: readonly string[]) => alone(() => back([...ids])),
    regions: (screens: ManagedScreen[], workspace: Workspace) => displays.regionsFor(ports.displays(), screens, workspace),
    /** A place for a container on the displays there are now; its windows go there at once. What was only suggested for the others
     * of the workspace is kept with it. */
    setRegion: (container: string, region: displays.Region | null, windows: readonly Window[], workspace: Workspace) => alone(async (): Promise<Done> => {
      const screens = await ports.screens(), { regions: now, suggested } = displays.regionsFor(ports.displays(), screens, workspace);
      const others = Object.fromEntries(suggested.filter(id => id !== container).map(id => [id, now[id]]));
      await ports.setDisplays(displays.put(ports.displays(), screens, workspace.id, { ...others, [container]: region }, ports.now(), ports.nameOf));
      if (!region) return { moved: 0, hid: 0, suggested: false, stubborn: [] };
      await known.look(windows);
      const { frames } = areas(screens, workspace), placed = ports.assigned(windows, workspace);
      const { moved, stubborn } = await arrange(windows, moves(windows.filter(w => mayMove(w) && placed.get(w.id)?.container === container), () => frames.get(container), loose), screens, true);
      took({ moved, hid: [], shown: [], was: ports.workspace() });
      await ports.flush();
      return { moved: moved.length, hid: 0, suggested: false, stubborn };
    }),
    /** A workspace was saved from what is on screen: its containers stay where they are now. One whose windows lie in several
     * places has none. */
    adopt: (workspace: Workspace, windows: readonly Window[]) => alone(async () => {
      const screens = await ports.screens(), placed = ports.assigned(windows, workspace), reserve = ports.reserve(), found: Record<string, displays.Region> = {};
      for (const { id } of workspace.containers) {
        const mine = windows.filter(w => placed.get(w.id)?.container === id && !w.minimized && !w.hidden && !w.fullscreen && w.role !== 'dialog');
        if (!mine.length || !mine.every(w => displays.close(w.frame, mine[0].frame, 40))) continue;
        const region = displays.regionOf(mine[0].frame, screens, reserve);
        if (region) found[id] = region;
      }
      if (Object.keys(found).length) await ports.setDisplays(displays.put(ports.displays(), screens, workspace.id, found, ports.now(), ports.nameOf));
      await ports.setWorkspace(workspace);
    }),
    /** The workspace that is shown is no more. */
    ended: (workspace: string) => alone(async () => {
      if (ports.workspace()?.id !== workspace) return;
      took({ moved: [], hid: [], shown: await back(), was: undefined });
      await ports.setWorkspace(undefined);
    }),
    /** What the last step can be taken back, and whether some window still knows where it was before all of it. */
    state: (windows: readonly Window[]) => ({ undo: history.length > 0, restore: windows.some(w => known.of(w.id)?.before), hidden: windows.filter(w => w.parked).length }),
  };
}
export type Keeper = ReturnType<typeof keeper>;
