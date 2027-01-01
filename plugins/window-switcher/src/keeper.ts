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
import type { Regions } from './data/layout.ts';
import type { Displays, Part, Workspace } from './data/types.ts';
import type { Assigned } from './data/workspaces.ts';
import type { Hidden, ManagedScreen, Placed, Window, WindowFrame } from './native.ts';

export type Hiding = 'auto' | 'minimize' | 'off';
export interface Ports {
  now(): number; pause(ms: number): Promise<void>;
  screens(): Promise<ManagedScreen[]>;
  place(items: ({ id: string } & WindowFrame)[]): Promise<Placed[]>;
  show(ids?: string[]): Promise<Hidden[]>;
  hide(ids: string[], method: 'auto' | 'minimize'): Promise<Hidden[]>;
  windows: Recognizer;
  /** The workspace that is shown, as it was then: what another device changes counts from the next time on (R14). `renew`: this is such a time, as
   * windows are about to go back to their places; the same one as it is now. */
  workspace(): Workspace | undefined;
  renew(): Promise<Workspace | undefined>;
  /** Another one is shown, or none. */
  setWorkspace(workspace: Workspace | undefined): Promise<void>;
  assigned(windows: readonly Window[], workspace: Workspace): ReadonlyMap<string, Assigned>;
  displays(): Displays;
  setDisplays(next: Displays): Promise<void>;
  /** The user has agreed to have this workspace laid out here: where nothing else is known, places are suggested. */
  laid(workspace: string): boolean;
  /** Windows, by their bindings, that are kept out of sight: written down, so that they are hidden again after a restart (B32). */
  hidden(): readonly string[];
  setHidden(ids: string[]): void;
  /** The name for this set of displays. */
  nameOf: displays.Naming;
  /** What pinned sidebars keep of the displays (B5). */
  reserve(): displays.Reserve;
  /** Windows go back to their places by themselves (R16). */
  repositions(): boolean;
  /** What the user has chosen for windows of other workspaces. */
  hiding(): Hiding;
  /** The user is moving a window just now (R12). */
  dragging(): boolean;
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
/** Everything one step did. `came`: when these windows had come back by themselves. */
interface Step { token?: number; moved: Move[]; hid: string[]; shown: string[]; was: Workspace | undefined; focus?: string; came?: number }
/** What there is to tell about it. `shown`: windows that were out of sight and are back. */
export interface Done { token?: number; focus?: string; moved: number; hid: number; shown?: number; suggested: boolean; stubborn: string[] }
const STEPS = 10;
/** Whoever drags a window has let it go by then. A window that is in view this long was brought back by the user: before that it may
 * be Medeo that ends and shows all of them. */
const DRAG_MS = 500, BACK_MS = 5000, RETRY_ROLLBACK_MS = 1000;
/** After the computer was started windows come back one after the other: what is put into place within this time is one step (R12). */
const TOGETHER_MS = 10_000;

interface PendingRollback { come: string[]; away: string[]; was: Workspace | undefined; hadWorkspace: boolean; focus?: string }

export function keeper(ports: Ports) {
  const known = ports.windows, history: Step[] = [], seen = new Map<string, number>(), steps = new Map<number, Step>();
  let stepSeq = 0, pendingRollback: PendingRollback | undefined;
  /** `other`: another set of displays was there in between, and the system may have moved windows to them. */
  let shape = '', other = false, on = false, work: Promise<unknown> = Promise.resolve(), joint: Step | undefined, began: number | undefined;
  const rememberStep = (step: Step) => {
    if (step.token === undefined) return;
    steps.set(step.token, { ...step, moved: step.moved.map(m => ({ ...m })), hid: [...step.hid], shown: [...step.shown] });
    if (steps.size > STEPS) steps.delete(steps.keys().next().value!);
  };
  /** One thing after the other: a look at the windows must not see half of a switch. */
  const alone = <T>(job: () => Promise<T>): Promise<T> => { const next = work.then(job); work = next.catch(() => {}); return next; };
  /** Steps that belong together are undone together: a window goes back to where it was before the first one. */
  function merge(into: Step, { moved, hid, shown, focus }: Step): void {
    for (const m of moved) { const had = into.moved.find(o => o.id === m.id); if (had) had.to = m.to; else into.moved.push({ ...m }); }
    for (const id of hid) if (into.shown.includes(id)) into.shown = into.shown.filter(o => o !== id); else if (!into.hid.includes(id)) into.hid.push(id);
    for (const id of shown) if (into.hid.includes(id)) into.hid = into.hid.filter(o => o !== id); else if (!into.shown.includes(id)) into.shown.push(id);
    into.focus ??= focus;
  }
  const took = (step: Step) => {
    if (!step.moved.length && !step.hid.length && !step.shown.length) return;
    if (joint) { merge(joint, step); if (history.at(-1) === joint) return; step = joint; }
    const last = history.at(-1);
    if (step.came && last?.came && step.came - last.came < TOGETHER_MS && last.was?.id === step.was?.id) { merge(last, step); last.came = step.came; return; }
    history.push(step); if (history.length > STEPS) history.shift();
  };
  /** Which windows are out of sight by us, for the next time Medeo starts. */
  function note(windows: readonly { id: string }[], hid: readonly string[], shown: readonly string[]): void {
    const of = (ids: readonly string[]) => ids.flatMap(id => { const w = windows.find(o => o.id === id); return w ? known.of(id)?.id ?? known.ensure(w as Window).id : known.of(id)?.id ?? []; });
    const back = new Set(of(shown)), next = [...ports.hidden().filter(id => !back.has(id)), ...of(hid).filter(id => !ports.hidden().includes(id))];
    if (hid.length || next.length !== ports.hidden().length) ports.setHidden(next);
  }

  const visible = (f: WindowFrame, screens: ManagedScreen[]) => {
    const at = displays.regionOf(f, screens);
    return displays.keysOf(screens).find(k => k.key === at?.display)?.screen.visible_frame ?? (screens.find(s => s.primary) ?? screens[0])?.visible_frame;
  };
  const inParts = async <I, O>(items: readonly I[], run: (part: I[]) => Promise<O[]>): Promise<O[]> => { const rows: O[] = []; for (let at = 0; at < items.length; at += 64) rows.push(...await run(items.slice(at, at + 64))); return rows; };
  /** Moves windows and says which did not become as small as asked. Those stay in view. */
  async function put(list: readonly Move[], screens: ManagedScreen[]): Promise<{ moved: Move[]; stubborn: string[] }> {
    if (!on) return { moved: [], stubborn: [] };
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
  const regionsFor = (screens: ManagedScreen[], workspace: Workspace) => displays.regionsFor(ports.displays(), screens, workspace, ports.laid(workspace.id));
  /** `goal`: a window has its own part of the place its container has, where it did not take all of it (WF-4). */
  const areas = (screens: ManagedScreen[], workspace: Workspace) => {
    const { regions, suggested } = regionsFor(screens, workspace), reserve = ports.reserve();
    const frames = new Map(Object.entries(regions).flatMap(([id, region]) => { const f = displays.frameOf(region, screens, reserve); return f ? [[id, f] as const] : []; }));
    const goal = (w: Window, container: string): WindowFrame | undefined => {
      const place = known.of(w.id)?.places[workspace.id], f = frames.get(container);
      return f && place?.container === container && place.area ? displays.partFrame(f, place.area) : f;
    };
    return { suggested, goal };
  };
  const mayMove = (w: Window) => !asleep(w) && !w.fullscreen && w.role !== 'dialog' && !ports.leave(w) && !ports.aside(w) && !w.limits?.includes('move') && !known.unsure.has(w.id);
  const loose = (w: Window) => ports.traits(w).loose;
  const shapeOf = (screens: ManagedScreen[]) => JSON.stringify(displays.keysOf(screens).map(({ key, screen: { frame: f } }) => [key, f.x, f.y, f.width, f.height]));
  /** The windows of the workspace that is shown, to where they belong now. `came`: only these, which have come back; `strayed`: only those that are
   * on another display than they belong on. */
  async function straighten(windows: readonly Window[], workspace: Workspace, screens: ManagedScreen[], { came, strayed }: { came?: readonly Window[]; strayed?: boolean } = {}): Promise<Done> {
    const { goal, suggested } = areas(screens, workspace), placed = ports.assigned(windows, workspace), mine = new Set(workspace.containers.map(c => c.id)), on = (f: WindowFrame) => displays.regionOf(f, screens)?.display;
    const off = moves((came ?? windows).filter(w => mayMove(w) && mine.has(placed.get(w.id)?.container ?? '')), w => goal(w, placed.get(w.id)!.container!), loose);
    const { moved, stubborn } = await arrange(windows, strayed ? off.filter(m => on(m.from) !== on(m.to)) : off, screens, false);
    took({ moved, hid: [], shown: [], was: workspace, ...(came ? { came: ports.now() } : {}) });
    // With those that were put into place just before: all of them are undone at once.
    return { moved: moved.length && came && !joint ? history.at(-1)!.moved.length : moved.length, hid: 0, suggested: moved.length > 0 && suggested.length > 0, stubborn };
  }
  /** Apps that go back to a place of their own right after they were moved are told once more, unless that was taken back. */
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
  const bringBack = async (windows: readonly { id: string }[], ids: readonly string[]) => { const rows = ids.length ? await inParts(ids, part => ports.show(part)) : []; note(windows, [], rows.filter(r => !r.error).map(r => r.id)); return rows; };
  const back = async (windows: readonly { id: string }[], ids: readonly string[]) => (await bringBack(windows, ids)).filter(r => r.by).map(r => r.id);
  async function hide(windows: readonly Window[], ids: readonly string[], method: 'auto' | 'minimize'): Promise<string[]> {
    const hid: string[] = [];
    try { for (const part of batches(windows, ids)) for (const row of on ? await ports.hide(part, method) : []) if (row.by) hid.push(row.id); } finally { note(windows, hid, []); }
    return hid;
  }
  /** Those the user has set aside stay there, whatever else comes back. */
  const stashed = (w: { id: string }) => known.of(w.id)?.stash !== undefined;
  /** Hidden windows that somebody else has brought back, such as the user by a click in the Dock: they are not hidden any more, and
   * not set aside either (add. 10.4). One may have been minimized when it was set aside: then Medeo has not hidden it. */
  function returned(windows: readonly Window[]): void {
    const now = ports.now(), hidden = new Set(ports.hidden()), gone: string[] = [];
    for (const w of windows) {
      const b = known.of(w.id);
      if (!b || (!hidden.has(b.id) && b.stash === undefined) || w.parked || asleep(w) || coming.has(b.id)) { seen.delete(w.id); continue; }
      const since = seen.get(w.id) ?? now;
      seen.set(w.id, since);
      // In use it is what the user wants; otherwise it may only be on its way.
      if (now - since < (b.stash !== undefined && w.focused ? 600 : BACK_MS)) { ports.later(b.stash !== undefined && w.focused ? 650 : BACK_MS); continue; }
      seen.delete(w.id); gone.push(b.id);
      if (b.stash !== undefined) known.edit(b, { stash: undefined }, true);
    }
    if (gone.length) ports.setHidden(ports.hidden().filter(id => !gone.includes(id)));
  }
  /** The user does not want to see these on the lists any more, or not have them hidden: they are in view again, or nobody would find them. */
  async function freed(windows: readonly Window[]): Promise<void> {
    const free = windows.filter(w => w.parked && (ports.aside(w) || (ports.leave(w) && !stashed(w))));
    if (!free.length) return;
    for (const w of free) { const b = known.of(w.id); if (b?.stash !== undefined) known.edit(b, { stash: undefined }, true); }
    const rows = await bringBack(windows, free.map(w => w.id));
    // Its app does not answer just now: it is asked again, as nobody else will.
    if (rows.some(r => r.error && r.error !== 'resource_missing')) ports.later(BACK_MS);
  }
  /** After a restart: those that were out of sight are so again, as soon as they are known for certain. Not the one the user is in. */
  const coming = new Set<string>();
  async function again(windows: readonly Window[]): Promise<void> {
    const how = ports.hiding();
    if (!coming.size) return;
    if (how === 'off' || ports.now() - began! > LATE) { coming.clear(); return; }
    const ids: string[] = [];
    for (const w of windows) { const b = known.of(w.id); if (!b || !coming.has(b.id)) continue; coming.delete(b.id); if (!w.focused && !asleep(w) && !w.parked && !w.fullscreen && !ports.leave(w) && !ports.aside(w)) ids.push(w.id); }
    if (ids.length) await hide(windows, ids, how);
    if (coming.size) ports.later(SETTLE + 50);
  }

  /** Retries restoring old windows whose rollback `show` previously failed (e.g. `application_busy`), only hiding
   * newly shown windows and restoring the prior workspace once at least one old window is confirmed visible. */
  async function recoverRollback(windows: readonly Window[]): Promise<boolean> {
    const task = pendingRollback;
    if (!task) return false;
    const here = new Map(windows.map(w => [w.id, w]));
    const still = task.come.filter(id => here.has(id) && (here.get(id)!.parked || asleep(here.get(id)!)));
    const alreadyBack = task.come.filter(id => here.has(id) && !here.get(id)!.parked && !asleep(here.get(id)!));
    const rows = still.length ? await bringBack(windows, still) : [];
    const restored = new Set([...alreadyBack, ...rows.filter(r => !r.error).map(r => r.id)]);
    const remaining = rows.filter(r => r.error && r.error !== 'resource_missing').map(r => r.id);
    let changed = rows.some(r => !r.error && r.by);
    if (restored.size > 0 && !task.hadWorkspace) {
      const active = windows.find(w => w.focused)?.id;
      const away = task.away.filter(id => id !== active && here.has(id) && !here.get(id)!.parked && !asleep(here.get(id)!));
      if (away.length) { await hide(windows, away, 'auto'); changed = true; }
      if (task.was?.id !== ports.workspace()?.id) { await ports.setWorkspace(task.was); changed = true; }
      task.hadWorkspace = true;
      task.away = [];
    }
    if (remaining.length > 0) {
      pendingRollback = { ...task, come: remaining };
      ports.later(RETRY_ROLLBACK_MS);
    } else {
      pendingRollback = undefined;
    }
    if (changed) await ports.flush();
    return changed;
  }

  return {
    /** This Medeo can hide windows and arrange many of them at once. */
    on: () => on,
    async load(able: boolean): Promise<void> { on = able; if (on) shape = shapeOf(await ports.screens().catch(() => [])); },
    /** The windows as they are now. Says what was moved, when an app or Medeo has come back. */
    observe: (windows: readonly Window[]) => alone(async (): Promise<Done | undefined> => {
      await known.look(windows);
      if (!on) return undefined;
      // Without a workspace all of them are to be seen, but for what the user has set aside.
      if (began === undefined) { began = ports.now(); for (const id of ports.hidden()) if (ports.workspace() || known.byId(id)?.stash !== undefined) coming.add(id); }
      await recoverRollback(windows);
      await again(windows); returned(windows); await freed(windows);
      await insist(windows);
      const now = ports.now(), workspace = ports.workspace(), arriving = (w: Window) => { const one = known.live(w.id)!; return one.how === 'back' && !one.done && now - one.first <= LATE; };
      const ready = windows.filter(w => arriving(w) && now - known.live(w.id)!.since >= SETTLE && !known.unsure.has(w.id));
      let done: Done | undefined;
      // Whoever is moving a window just now has let it go in a moment.
      if (workspace && ports.repositions() && ready.length && ports.dragging()) ports.later(DRAG_MS);
      else if (workspace && ports.repositions() && ready.length) {
        const space = await ports.renew() ?? workspace, placed = ports.assigned(windows, space), own = new Set(space.containers.map(c => c.id)), mine = ready.filter(w => own.has(placed.get(w.id)?.container ?? ''));
        known.settle(mine);
        done = await straighten(windows, space, await ports.screens(), { came: mine });
      }
      const waiting = windows.filter(arriving);
      if (waiting.length) ports.later(waiting.some(w => now - known.live(w.id)!.since < SETTLE) ? SETTLE + 50 : LATE);
      return done?.moved ? done : undefined;
    }),
    /** To the front with a workspace. Undefined where none of its windows is open. `focus`: this one gets the keyboard, else one of
     * the main container (B21). `keep`: this one stays in view although it belongs elsewhere. `only`: what has come since is on its way to its
     * place, and is left alone; then nothing is done where the workspace is not wanted any more. `wanted`: nobody has gone on to something else. */
    show: (workspace: Workspace, windows: readonly Window[], hiding: Hiding, { focus, keep, only, wanted = () => true }: { focus?: string; keep?: string; only?: ReadonlySet<string>; wanted?: () => boolean } = {}) => alone(async (): Promise<Done | undefined> => {
      if (only && !wanted()) return undefined;
      pendingRollback = undefined;
      await known.look(windows);
      const screens = await ports.screens(), was = ports.workspace(), main = new Set(workspace.containers.filter(c => c.priority === 'main').map(c => c.id));
      shape = shapeOf(screens);
      const { goal, suggested } = areas(screens, workspace), placed = ports.assigned(windows, workspace), boxes = new Set(workspace.containers.map(c => c.id));
      const todo = plan({ windows, placed, containers: boxes, main, goal, ...(keep ? { keep } : {}), leave: ports.leave, aside: ports.aside, loose, unsure: known.unsure });
      if (!todo) return undefined;
      const mine = windows.filter(w => boxes.has(placed.get(w.id)?.container ?? '') && !ports.aside(w));
      const alreadyVisible = new Set(mine.filter(w => !w.parked && !asleep(w)).map(w => w.id));
      const token = ++stepSeq, step: Step = { token, moved: [], hid: [], shown: [], was, focus: windows.find(w => w.focused)?.id };
      let commit = false;
      try {
        const { moved, stubborn } = await arrange(windows, ports.repositions() ? todo.place.filter(m => !only || only.has(m.id)) : [], screens, true);
        step.moved = moved;
        const come = [...new Set([...todo.show, ...(focus && windows.some(w => w.id === focus && w.parked) ? [focus] : [])])];
        const restored = new Set<string>();
        if (come.length) {
          const rows = await bringBack(windows, come), failedShow = rows.filter(r => r.error);
          for (const r of rows) if (!r.error) restored.add(r.id);
          step.shown = rows.filter(r => !r.error && r.by).map(r => r.id);
          // At least one target window must be confirmed visible before changing workspace or hiding old windows.
          const visibleCount = alreadyVisible.size + come.filter(id => restored.has(id)).length;
          if (visibleCount === 0) {
            if (step.moved.length) {
              const reverted = await put(step.moved.map(m => ({ id: m.id, from: m.to, to: m.from })), []);
              for (const { id, to } of reverted.moved) { const b = known.of(id); if (b) known.edit(b, b.before && displays.close(b.before, to) ? { before: undefined, at: undefined } : { at: to }); }
            }
            throw new Error(failedShow[0]?.error ?? 'application_busy');
          }
          // A hidden window takes its place only when it is back: until then Medeo says what was asked for, not what the app allows.
          const off = moved.filter(m => rows.some(r => !r.error && r.id === m.id && r.frame && !displays.close(r.frame, m.to))).map(m => todo.place.find(p => p.id === m.id)!);
          const late = await arrange(windows, off, screens, false);
          step.moved = moved.map(m => late.moved.find(l => l.id === m.id) ?? m);
          stubborn.push(...late.stubborn.filter(app => !stubborn.includes(app)));
        }
        // Somebody who went on to another switch or window meanwhile keeps it; do not clobber workspace or hide old windows.
        if (!wanted()) {
          if (step.moved.length || step.shown.length) { commit = true; rememberStep(step); }
          return undefined;
        }
        await ports.setWorkspace(workspace);
        known.settle(only ? windows.filter(w => only.has(w.id)) : windows);
        if (hiding !== 'off' && wanted()) step.hid = await hide(windows, todo.hide.filter(id => id !== focus && (!only || only.has(id))), hiding);
        coming.clear();
        commit = true; rememberStep(step);
        const usable = (id: string | undefined) => !!id && windows.some(w => w.id === id) && (!come.includes(id) || restored.has(id));
        const fallback = mine.find(w => alreadyVisible.has(w.id) || restored.has(w.id))?.id;
        const nextFocus = usable(focus) ? focus! : usable(todo.focus) ? todo.focus : fallback ?? todo.focus;
        return { token, focus: nextFocus, moved: step.moved.length, hid: step.hid.length, shown: step.shown.length, suggested: moved.length > 0 && suggested.length > 0, stubborn };
      } finally { if (commit) took(step); void ports.flush().catch(() => {}); }
    }),
    /** Rolls back a specific `show` step whose follow-up activation failed: confirms at least one old window is visible
     * before hiding newly shown windows, preserves any window the user focused in the meantime, and keeps a retry record
     * when old windows fail to restore (e.g. `application_busy`) so the desktop never drops to zero visible windows. */
    rollback: (token: number, windows: readonly Window[]) => alone(async (): Promise<{ focus?: string }> => {
      const step = steps.get(token);
      if (!step) return {};
      for (const { id } of step.moved) twice.delete(id);
      const here = new Map(windows.map(w => [w.id, w])), active = windows.find(w => w.focused)?.id;
      const { moved } = await put(step.moved.filter(m => here.has(m.id) && displays.close(here.get(m.id)!.frame, m.to)).map(m => ({ id: m.id, from: m.to, to: m.from })), []);
      for (const { id, to } of moved) { const b = known.of(id); if (b) known.edit(b, b.before && displays.close(b.before, to) ? { before: undefined, at: undefined } : { at: to }); }
      // Restore every window this step hid even if the latest window snapshot has not reflected `parked: true` yet.
      const come = [...step.hid], comeSet = new Set(come);
      // Never re-hide a window that the user selected in the meantime.
      const away = step.shown.filter(id => id !== active && here.has(id) && !here.get(id)!.parked && !asleep(here.get(id)!)), awaySet = new Set(away);
      const restored = new Set<string>(), failedCome: string[] = [];
      if (come.length) {
        const rows = await bringBack(windows, come);
        for (const r of rows) {
          if (!r.error) restored.add(r.id);
          else if (r.error !== 'resource_missing') failedCome.push(r.id);
        }
      }
      const otherVisible = windows.some(w => !awaySet.has(w.id) && !comeSet.has(w.id) && !w.parked && !asleep(w) && !ports.aside(w));
      const safeToHideAway = restored.size > 0 || (failedCome.length === 0 && otherVisible);
      if (safeToHideAway) {
        steps.delete(token);
        const at = history.findIndex(s => s.token === token);
        if (at >= 0) history.splice(at, 1);
        if (joint?.token === token) joint = undefined;
        if (away.length) await hide(windows, away, 'auto');
        if (step.was?.id !== ports.workspace()?.id) await ports.setWorkspace(step.was);
        if (failedCome.length) {
          pendingRollback = { come: failedCome, away: [], was: step.was, hadWorkspace: true, focus: step.focus };
          ports.later(RETRY_ROLLBACK_MS);
        } else {
          pendingRollback = undefined;
        }
      } else {
        // Keep currently visible windows on screen and retain a recovery record so `observe` retries restoring `failedCome`.
        if (failedCome.length) {
          pendingRollback = { come: failedCome, away, was: step.was, hadWorkspace: false, focus: step.focus };
          ports.later(RETRY_ROLLBACK_MS);
        }
      }
      await ports.flush();
      if (active) return {};
      if (step.focus && here.has(step.focus) && (!comeSet.has(step.focus) || restored.has(step.focus))) return { focus: step.focus };
      if (restored.size > 0) return { focus: [...restored][0] };
      return {};
    }),
    /** Windows that came because their app was opened for this container, to the place it has. */
    bring: (container: string, ids: readonly string[], windows: readonly Window[], workspace: Workspace) => alone(async (): Promise<Done> => {
      await known.look(windows);
      const mine = windows.filter(w => ids.includes(w.id));
      known.settle(mine);
      if (!on) return { moved: 0, hid: 0, suggested: false, stubborn: [] };
      const screens = await ports.screens(), { goal } = areas(screens, workspace);
      const { moved, stubborn } = await arrange(windows, ports.repositions() ? moves(mine.filter(mayMove), w => goal(w, container), loose) : [], screens, true);
      // One that was out of sight comes along.
      const shown = await back(windows, mine.filter(w => w.parked && !stashed(w)).map(w => w.id));
      took({ moved, hid: [], shown, was: ports.workspace() });
      return { moved: moved.length, hid: 0, suggested: false, stubborn };
    }),
    /** Everything from now on until `done` is one step to undo: a workspace that is launched has its windows one after the other. `done` says
     * whether there is anything to undo. */
    join: (): { done(): boolean } => { const step: Step = { moved: [], hid: [], shown: [], was: ports.workspace() }; joint = step; return { done: () => { if (joint === step) joint = undefined; return history.at(-1) === step; } }; },
    /** It is the one that is shown from now on, though none of its windows is open: they come one after the other. */
    enter: (workspace: Workspace, windows: readonly Window[]) => alone(async () => { await known.look(windows); shape = shapeOf(await ports.screens()); await ports.setWorkspace(workspace); known.settle(windows); }),
    /** These are the displays just now, though maybe not for long. */
    seen(screens: ManagedScreen[]): void { if (screens.length && shapeOf(screens) !== shape) other = true; },
    /** The displays changed. Where it is the same set again, as after the computer woke up, only what the system has left on another display goes
     * back: whatever else is not in its place was moved by the user. Undefined where nothing had to be done. */
    displays: (windows: readonly Window[]) => alone(async (): Promise<Done | undefined> => {
      const screens = await ports.screens(), now = shapeOf(screens), strayed = now === shape, workspace = ports.workspace();
      if (!on || (strayed && !other) || !screens.length) return undefined;
      for (let n = 0; n < 20 && ports.dragging(); n++) await ports.pause(DRAG_MS);
      shape = now; other = false;
      if (!workspace || !ports.repositions()) return undefined;
      await known.look(windows);
      const done = await straighten(windows, await ports.renew() ?? workspace, screens, { strayed });
      return done.moved ? done : undefined;
    }),
    /** A sidebar was pinned, or a place was changed: the windows of the workspace that is shown, to where they belong. */
    straighten: (windows: readonly Window[]) => alone(async (): Promise<Done | undefined> => {
      const workspace = ports.workspace();
      if (!on || !workspace) return undefined;
      await known.look(windows);
      return straighten(windows, workspace, await ports.screens());
    }),
    /** Takes back the last step as a whole. A window that was moved since is the user's. */
    undo: (windows: readonly Window[]) => alone(async (): Promise<{ focus?: string }> => {
      const step = history.pop();
      joint = undefined;
      if (!step) return {};
      for (const { id } of step.moved) twice.delete(id);
      const here = new Map(windows.map(w => [w.id, w]));
      const { moved } = await put(step.moved.filter(m => here.has(m.id) && displays.close(here.get(m.id)!.frame, m.to)).map(m => ({ id: m.id, from: m.to, to: m.from })), []);
      for (const { id, to } of moved) { const b = known.of(id); if (b) known.edit(b, b.before && displays.close(b.before, to) ? { before: undefined, at: undefined } : { at: to }); }
      const come = step.hid.filter(id => here.get(id)?.parked), comeSet = new Set(come), away = step.shown.filter(id => here.has(id) && !here.get(id)!.parked && !asleep(here.get(id)!)), awaySet = new Set(away);
      const restored = new Set<string>(), failedCome: string[] = [];
      if (come.length) {
        const rows = await bringBack(windows, come);
        for (const r of rows) {
          if (!r.error) restored.add(r.id);
          else if (r.error !== 'resource_missing') failedCome.push(r.id);
        }
      }
      const otherVisible = windows.some(w => !awaySet.has(w.id) && !comeSet.has(w.id) && !w.parked && !asleep(w) && !ports.aside(w));
      const safeToHideAway = restored.size > 0 || (failedCome.length === 0 && otherVisible);
      if (safeToHideAway) {
        if (away.length) await hide(windows, away, 'auto');
        // What was changed about the one that is shown stays: only which one it is goes back.
        if (step.was?.id !== ports.workspace()?.id) await ports.setWorkspace(step.was);
        if (failedCome.length) {
          pendingRollback = { come: failedCome, away: [], was: step.was, hadWorkspace: true, focus: step.focus };
          ports.later(RETRY_ROLLBACK_MS);
        }
      } else if (failedCome.length) {
        history.push(step);
        pendingRollback = { come: failedCome, away, was: step.was, hadWorkspace: false, focus: step.focus };
        ports.later(RETRY_ROLLBACK_MS);
      }
      await ports.flush();
      return step.focus && here.has(step.focus) && (!comeSet.has(step.focus) || restored.has(step.focus)) ? { focus: step.focus } : {};
    }),
    /** Everything back to where it was before anything was arranged. False: there was nothing to do. */
    restore: (windows: readonly Window[]) => alone(async (): Promise<boolean> => {
      pendingRollback = undefined;
      await known.look(windows);
      const screens = await ports.screens(), step: Step = { moved: [], hid: [], shown: [], was: ports.workspace() };
      const list = windows.flatMap(w => { const before = known.of(w.id)?.before, area = before && visible(before, screens); return before && area ? [{ id: w.id, from: w.frame, to: displays.regionOf(before, screens) ? before : displays.inside(before, area) }] : []; });
      twice.clear();
      const { moved } = await put(list, []);
      step.moved = moved;
      for (const { id } of moved) known.edit(known.of(id)!, { before: undefined, at: undefined });
      step.shown = await back(windows, windows.filter(w => w.parked && !stashed(w)).map(w => w.id));
      took(step);
      await ports.setWorkspace(undefined);
      await ports.flush();
      return step.moved.length + step.shown.length > 0;
    }),
    /** Every hidden window back, where it is, and no workspace shown. */
    showAll: (windows: readonly Window[]) => alone(async () => {
      pendingRollback = undefined;
      took({ moved: [], hid: [], shown: await back(windows, windows.filter(w => w.parked && !stashed(w)).map(w => w.id)), was: ports.workspace() });
      await ports.setWorkspace(undefined);
    }),
    /** It is turned off: every hidden window is back, those that were set aside too. The workspace stays the one for when it is on
     * again, and so does what was hidden (B32). Whatever is under way hides and moves nothing from now on, until `load`. */
    release(): Promise<void> { const had = on; on = false; return alone(async () => { pendingRollback = undefined; if (had) await ports.show(); began = undefined; seen.clear(); coming.clear(); twice.clear(); }); },
    /** Hidden or brought back by themselves, such as a window that is set aside (B26). */
    away: (ids: readonly string[], windows: readonly Window[], hiding: 'auto' | 'minimize' = 'auto', { undo = false, wanted = () => true }: { undo?: boolean; wanted?: () => boolean } = {}) => alone(async () => { const hid = wanted() ? await hide(windows, ids, hiding) : []; if (undo) took({ moved: [], hid, shown: [], was: ports.workspace() }); return hid; }),
    back: (ids: readonly string[], windows: readonly Window[]) => alone(() => back(windows, ids)),
    regions: (screens: ManagedScreen[], workspace: Workspace) => regionsFor(screens, workspace),
    /** A place for a container on the displays there are now; its windows go there at once. What was only suggested for the others
     * of the workspace is kept with it. */
    setRegion: (container: string, region: displays.Region | null, windows: readonly Window[], workspace: Workspace) => alone(async (): Promise<Done> => {
      const screens = await ports.screens(), { regions: now, suggested } = regionsFor(screens, workspace);
      const others = Object.fromEntries(suggested.filter(id => id !== container).map(id => [id, now[id]]));
      await ports.setDisplays(displays.put(ports.displays(), screens, workspace.id, { ...others, [container]: region }, ports.now(), ports.nameOf));
      if (!region) return { moved: 0, hid: 0, suggested: false, stubborn: [] };
      await known.look(windows);
      const { goal } = areas(screens, workspace), placed = ports.assigned(windows, workspace);
      const { moved, stubborn } = await arrange(windows, moves(windows.filter(w => mayMove(w) && placed.get(w.id)?.container === container), w => goal(w, container), loose), screens, true);
      took({ moved, hid: [], shown: [], was: ports.workspace() });
      await ports.flush();
      return { moved: moved.length, hid: 0, suggested: false, stubborn };
    }),
    /** The layout of a workspace on the displays there are now, as the user has set it. Nothing moves yet. `null`: as it is suggested. */
    setLayout: (workspace: Workspace, regions: Regions | null) => alone(async () => {
      const screens = await ports.screens();
      await ports.setDisplays(regions ? displays.put(ports.displays(), screens, workspace.id, regions, ports.now(), ports.nameOf) : displays.unput(ports.displays(), screens, workspace.id));
    }),
    /** A workspace was saved from what is on screen: its containers are where their windows are, and nothing moves. */
    adopt: (workspace: Workspace, regions: Regions) => alone(async () => {
      const screens = await ports.screens();
      shape = shapeOf(screens);
      await ports.setDisplays(displays.put(ports.displays(), screens, workspace.id, regions, ports.now(), ports.nameOf));
      await ports.setWorkspace(workspace);
    }),
    /** Where its windows are now, as places for its containers, and for each window its part of them. A container without a window in
     * view keeps the place it has. */
    present: (workspace: Workspace, windows: readonly Window[]) => alone(async (): Promise<{ regions: Regions; parts: Map<string, { container: string; area?: Part }> }> => {
      const screens = await ports.screens(), placed = ports.assigned(windows, workspace), reserve = ports.reserve(), { regions } = regionsFor(screens, workspace), parts = new Map<string, { container: string; area?: Part }>();
      for (const { id } of workspace.containers) {
        const mine = windows.filter(w => placed.get(w.id)?.container === id && !asleep(w) && !w.parked && !w.fullscreen && w.role !== 'dialog' && !ports.aside(w));
        const region = mine.length ? displays.regionOf(displays.around(mine.map(w => w.frame)), screens, reserve) : undefined, f = region && displays.frameOf(region, screens, reserve);
        if (!region || !f) continue;
        regions[id] = region;
        for (const w of mine) parts.set(w.id, { container: id, ...(displays.close(w.frame, f) ? {} : { area: displays.partOf(w.frame, f) }) });
      }
      return { regions, parts };
    }),
    /** The workspace that is shown is no more, and with it goes what could be taken back: that would lead into it again. */
    ended: (workspace: string, windows: readonly Window[]) => alone(async () => {
      if (ports.workspace()?.id !== workspace) return;
      pendingRollback = undefined;
      history.length = 0; joint = undefined;
      await back(windows, windows.filter(w => w.parked && !stashed(w)).map(w => w.id));
      await ports.setWorkspace(undefined);
    }),
    /** What the last step can be taken back, and whether some window still knows where it was before all of it. */
    state: (windows: readonly Window[]) => ({ undo: history.length > 0, restore: windows.some(w => known.of(w.id)?.before), hidden: windows.filter(w => w.parked).length }),
  };
}
export type Keeper = ReturnType<typeof keeper>;
