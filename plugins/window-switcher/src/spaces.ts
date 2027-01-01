// Workspaces at work: going to one, back to all windows, and what the user changes about where windows belong. Which windows move and
// hide is decided in src/keeper.ts, which app is opened for one that is missing in src/launch.ts; this puts it into order and says what
// became of it.
import type { Recognizer } from './data/bindings.ts';
import type { Assigned } from './data/workspaces.ts';
import * as ws from './data/workspaces.ts';
import type { Shared, Workspace } from './data/types.ts';
import type { Hiding, Keeper } from './keeper.ts';
import type { Item, Launching } from './launch.ts';
import type { Keeping } from './keeping.ts';
import { known, type Native, type Window, type Windows } from './native.ts';
import type { Row } from './rows.ts';
import type { Switching } from './switching.ts';
import type { Said } from './toast.ts';

export interface Ports {
  kept: Keeping; windows(): Recognizer; keep(): Keeper; switching: Switching; native: Pick<Native, 'activate'>;
  read(): Promise<Windows>; changed(): void; inUse(): Window | undefined; hiding(): Hiding;
  assigned(list: readonly Window[], workspace: Pick<Workspace, 'id' | 'containers'>): Map<string, Assigned>;
  tr(key: string, values?: Record<string, string | number>): string;
  say(said: Said): void;
  change(make: (shared: Shared) => Partial<Shared>): Promise<unknown>;
  told(what: string): boolean; tell(what: string): void;
  /** The sidebar and the panel make way. */
  leave(): void;
  draw(): void; refresh(): Promise<void>; look(ms: number): void;
  launching(): Launching;
  /** What of it has to be opened, or asked about. `again`: also what the user has closed today. */
  items(space: Workspace, again: boolean): Promise<Item[]>;
  /** It was never laid out on this computer: that is shown first, and `then` it goes on (WF-6). False: it was. */
  preview(space: Workspace, then: () => void): boolean;
  /** The one that is in use here was deleted on another device: this is the next time it is asked for, and it goes. */
  lost(id: string): Promise<void>;
  /** This row was put into its group just now, or that was taken back. */
  fresh(id: string | undefined): void;
  now(): number;
  /** Window Management was not turned off meanwhile. */
  started(): boolean;
  failed(what: string): (error: unknown) => void;
}
export const nameOf = (row: Pick<Row, 'name' | 'title'>) => [row.name, row.title].filter(Boolean).join(' ');

export function spaces(ports: Ports) {
  const { kept, switching, tr } = ports, ids = () => kept.shared.workspaces;
  const undoing = (also?: () => Promise<unknown>) => ({ id: 'undo', label: tr('moved.undo'), run: async () => { await also?.(); await undo(); } });
  /** Windows were moved: how many, and how to have it back (R12). By themselves, unless `undo`: what else the user takes back with it. `set`: for
   * these displays, which have only just come (WF-5). */
  function tellMoved(moved: number, { undo: also, set }: { undo?(): Promise<unknown>; set?: string } = {}): void { if (moved) ports.say({ text: set === undefined ? tr('moved.toast', { n: moved }) : tr('moved.displays', { n: moved, set }), actions: also ? [undoing(also)] : [undoing(), { id: 'pause', label: tr('moved.pause'), run: () => kept.set({ reposition: false }) }] }); }
  async function undo(): Promise<void> {
    const { windows: list } = await ports.read(), { focus } = await ports.keep().undo(list);
    ports.changed();
    if (focus && ports.inUse()?.id !== focus) await ports.native.activate(focus).catch(ports.failed('undo'));
    await ports.refresh();
  }
  /** To the front with a workspace, everything else out of sight. `focus`: the window it was asked for. The one that is shown, once more:
   * its windows go back to their places (add. 8.1). */
  async function show(id: string, focus?: string, quiet = false): Promise<void> {
    const turn = switching.moved(), keep = ports.keep(), again = kept.now.workspace === id && focus === undefined, wasNow = kept.now;
    ports.leave();
    // Where its windows are counts, and the user may have moved one just now.
    ports.changed();
    const { state, windows: list } = await ports.read(), space = ws.find(ids(), id);
    if (state !== 'ready' || !space || !ports.started()) return;
    let done: Awaited<ReturnType<Keeper['show']>>;
    try {
      done = keep.on() ? await keep.show(space, list, ports.hiding(), { ...(focus ? { focus } : {}), wanted: () => switching.course() === turn }) : undefined;
      if (keep.on() && !done && switching.course() !== turn) return;
      const go = done ? [done.focus!] : ws.forward([...list], space.containers, ports.assigned(list, space));
      if (!keep.on()) await kept.put('now', { workspace: space.id, last: space.id, definition: space });
      ports.changed();
      if (!go) { if (keep.on()) await keep.enter(space, list); ports.draw(); ports.say({ text: tr('workspace.empty', { name: space.name }) }); return; }
      if (switching.course() === turn) for (const target of go) await ports.native.activate(target);
      if (quiet) { /* Whoever has asked says what became of it. */ }
      else if (done?.hid && !ports.told('hidden')) { ports.say({ text: tr('workspace.hidden') }); ports.tell('hidden'); }
      else if (done?.stubborn.length) ports.say({ text: tr('workspace.stubborn', { app: done.stubborn.join(', ') }) });
      else if (done && again) ports.say({ text: tr('arranged.toast'), ...(done.moved || done.hid || done.shown ? { actions: [undoing()] } : {}) });
      else if (done?.moved) ports.say({ text: tr('moved.toast', { n: done.moved }), actions: [undoing()] });
    } catch (error) {
      ports.failed('workspace')(error);
      if (switching.course() === turn && !known(error, 'superseded')) {
        if (done?.token !== undefined) {
          ports.changed();
          const { windows: latest } = await ports.read().catch(() => ({ windows: list }));
          const back = await keep.rollback(done.token, latest).catch((err): { focus?: string } => { ports.failed('rollback')(err); return {}; });
          ports.changed();
          if (back.focus && switching.course() === turn) await ports.native.activate(back.focus).catch(() => {});
        } else if (!keep.on() && kept.now.workspace === space.id) {
          await kept.put('now', wasNow).catch(() => {});
        }
        ports.say({ text: tr(known(error, 'os_permission_denied') ? 'error.os_permission_denied' : 'workspace.failed') });
      }
    }
    await ports.refresh();
  }
  /** A workspace is asked for by its name or its key: what of it is not open is opened, and each window goes to its place when it comes (B22).
   * The one that is shown, once more, is the same. Going to and fro, what the user has closed today stays closed (add. 8.2). */
  async function launch(id: string, again = kept.now.workspace === id): Promise<void> {
    const space = ws.find(ids(), id), keep = ports.keep();
    if (!space) return kept.now.workspace === id ? ports.lost(id) : undefined;
    if (!keep.on()) return show(id);
    ports.leave();
    if (ports.preview(space, () => void launch(id, again).catch(ports.failed('launch')))) return;
    ports.changed();
    const { state, windows: list } = await ports.read();
    if (state !== 'ready') return;
    const items = await ports.items(space, again), boxes = new Set(space.containers.map(c => c.id)), placed = ports.assigned(list, space), open = list.some(w => boxes.has(placed.get(w.id)?.container ?? ''));
    if (!items.length) return show(id);
    if (!ports.started()) return;
    const job = keep.join();
    // What is there comes to the front at once; the rest follows.
    if (open) await show(id, undefined, true); else switching.moved();
    const { windows: then } = await ports.read();
    if (ports.started()) await ports.launching().start(space, items, then, open, job);
  }
  /** No workspace: every window that was hidden is back where it was. */
  async function all(): Promise<void> {
    switching.moved(); ports.leave();
    const { state, windows: list } = await ports.read();
    if (state !== 'ready') return;
    await ports.keep().showAll(list); ports.changed();
    await ports.refresh();
  }
  /** Everything back to where it was before anything was arranged (add. 8.4). */
  async function restore(): Promise<void> {
    switching.moved(); ports.leave();
    const { state, windows: list } = await ports.read();
    if (state !== 'ready') return;
    const done = await ports.keep().restore(list); ports.changed();
    ports.say({ text: tr('restored.toast'), actions: !done ? [] : [{ id: 'undo', label: tr('toast.undo'), run: () => undo() }] });
    await ports.refresh();
  }
  /** A workspace is changed here: that counts at once, unlike what another device does (R14). `only`: that and nothing else, where the user does not
   * look at the workspace as a whole; what another device has changed still waits. */
  async function edit(id: string, make: (all: Workspace[]) => Workspace[], only = false): Promise<void> {
    await ports.change(shared => ({ workspaces: make(shared.workspaces) }));
    const then = kept.now.definition, next = only && then ? make([then])[0] : ws.find(ids(), id);
    if (next && kept.now.workspace === id) await kept.put('now', { ...kept.now, definition: next });
    ports.draw();
  }
  /** Windows that belong to the workspace that is shown now that it was changed, and were out of sight until then, are there again. */
  async function recall(id: string): Promise<void> {
    const space = kept.now.workspace === id ? ws.find(ids(), id) : undefined, keep = ports.keep();
    if (!space || !keep.on()) return;
    const { windows: list } = await ports.read(), own = new Set(space.containers.map(c => c.id)), placed = ports.assigned(list, space), come = list.filter(w => w.parked && own.has(placed.get(w.id)?.container ?? '')).map(w => w.id);
    if (come.length && (await keep.back(come, list)).length) { ports.changed(); await ports.refresh(); }
  }
  /** Out of sight and marked as put aside, or the other way round. False where it cannot be hidden. */
  async function setAside(w: Window, on: boolean): Promise<boolean> {
    const windows = ports.windows(), keep = ports.keep(), { id } = windows.edit(windows.ensure(w), { stash: on ? ports.now() : undefined }, true), { windows: list } = await ports.read(), was = list.find(o => o.id === w.id) ?? w;
    const done = await (on ? keep.away([w.id], list, ports.hiding() === 'minimize' ? 'minimize' : 'auto') : keep.back([w.id], list)).catch(error => { ports.failed('aside')(error); return []; });
    ports.changed();
    if (!on || done.length || was.parked || was.minimized || was.hidden) return true;
    const b = windows.byId(id);
    if (b) windows.edit(b, { stash: undefined }, true);
    return false;
  }
  /** Put aside for later (B26): out of sight at once, whatever workspace is shown, with a row at the end of the sidebar. */
  async function stash(row: Row): Promise<void> {
    const w = row.window;
    if (!w || !ports.keep().on() || row.stash) return;
    const list = (await ports.read()).windows, focused = !!list.find(o => o.id === w.id)?.focused, next = list.find(o => o.id !== w.id && !o.parked && !o.minimized && !o.hidden && o.role !== 'dialog' && o.space !== 'elsewhere');
    if (!await setAside(w, true)) { ports.say({ text: tr('stash.failed', { window: nameOf(row) }) }); return; }
    // The keyboard goes to the one before it: nobody types into what cannot be seen.
    if (focused && next) await ports.native.activate(next.id).catch(ports.failed('aside'));
    ports.say({ text: tr('stash.toast', { window: nameOf(row) }), actions: [{ id: 'undo', label: tr('toast.undo'), run: async () => { await setAside(w, false); if (focused) await ports.native.activate(w.id).catch(ports.failed('aside')); await ports.refresh(); } }] });
    await ports.refresh();
  }
  /** Dragged into another container, or out of all of them (`null`): it belongs there from now on, before any rule (R3, B20). What tells it
   * from others stays here; only a window with a project, document or account of its own is one that other devices can know (Q9). */
  async function assign(row: Row, container: string | null): Promise<void> {
    const space = kept.now.workspace ? kept.now.definition ?? ws.find(ids(), kept.now.workspace) : undefined, box = space?.containers.find(c => c.id === container);
    if (!space || (container !== null && !box) || !row.window) return;
    const windows = ports.windows(), w = row.window;
    // Out of the stash as well.
    if (row.stash) await setAside(w, false);
    const b = windows.ensure(w), was = b.places[space.id], owner = space.containers.find(c => c.windows.some(o => o.id === b.id))?.id ?? null, what = b.qualifier?.text;
    // What tells it from others is found out now: its app may quit next.
    ports.look(0);
    windows.place(w, space.id, { container, by: 'hand', at: ports.now() });
    windows.settle([w]);
    ports.fresh(container === null ? undefined : row.id);
    await edit(space.id, all => ws.putWindow(all, space.id, { id: b.id, app: b.app }, b.qualifier ? container : null), true);
    const list = (await ports.read()).windows, keep = ports.keep();
    // Assigning a window to a group only records its membership (R12: do not move it across screens);
    // if it was hidden by Medeo, bring it back in place without changing its frame.
    const parked = !!box && keep.on() && !row.stash && !!list.find(o => o.id === w.id)?.parked;
    const shown = parked ? await keep.back([w.id], list).catch(error => { ports.failed('bring')(error); return [] as string[]; }) : [];
    if (shown.length) ports.changed();
    ports.say({
      text: !box ? tr('assigned.none', { window: nameOf(row) }) : what ? tr('assigned.that', { what, app: row.name, name: box.name }) : tr('assigned.toast', { window: nameOf(row), name: box.name }),
      actions: [{ id: 'undo', label: tr('toast.undo'), run: async () => { ports.fresh(undefined); windows.place(w, space.id, was); await edit(space.id, all => ws.putWindow(all, space.id, { id: b.id, app: b.app }, owner), true); if (shown.length) { await keep.away(shown, (await ports.read()).windows, ports.hiding() === 'minimize' ? 'minimize' : 'auto').catch(ports.failed('undo')); ports.changed(); } if (row.stash) { await setAside(w, true); await ports.refresh(); } } }],
    });
    ports.draw();
  }
  return { show, launch, all, restore, undo, edit, recall, assign, stash, setAside, tellMoved };
}
export type Spaces = ReturnType<typeof spaces>;
