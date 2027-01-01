// Deleted workspaces (R14, figure 11 of the additions): nothing is asked, as each can be brought back for thirty days. What only this computer
// knows of one, its layouts, its files and which windows were put where, goes when it goes for good.
import type { Recognizer } from './data/bindings.ts';
import * as displays from './data/displays.ts';
import { LIMITS } from './data/parse.ts';
import type { Shared, Workspace } from './data/types.ts';
import * as ws from './data/workspaces.ts';
import type { Keeper } from './keeper.ts';
import type { Keeping, Values } from './keeping.ts';
import type { Windows } from './native.ts';
import type { Spaces } from './spaces.ts';
import type { Said } from './toast.ts';

const DAY = 86400_000;
export interface Ports {
  kept: Keeping; windows(): Recognizer; keep(): Keeper; spaces: Pick<Spaces, 'show'>;
  read(): Promise<Windows>; changed(): void; refresh(): Promise<void>;
  change(make: (shared: Shared) => Partial<Shared>): Promise<unknown>; put<K extends 'displays' | 'files' | 'here'>(name: K, next: Values[K]): Promise<unknown>;
  tr(key: string, values?: Record<string, string | number>): string; say(said: Said): void; now(): number;
}
/** One that was deleted: how many groups it has, and for how many days it can still be brought back. */
export interface Gone { id: string; name: string; icon: string; groups: number; days: number }

export function trash(ports: Ports) {
  const { kept, tr } = ports, find = (id: string) => kept.shared.workspaces.find(w => w.id === id), change = (make: (all: Workspace[]) => Workspace[]) => ports.change(shared => ({ workspaces: make(shared.workspaces) }));
  /** What this computer knows of workspaces and groups that are gone for good, here or on another one, is forgotten; not of the one that is in use,
   * for which nothing changes until it is left (R14). */
  async function forget(): Promise<void> {
    const { definition } = kept.now, there = new Map(kept.shared.workspaces.map(w => [w.id, new Set(w.containers.map(c => c.id))]));
    if (definition && kept.now.workspace) there.set(definition.id, new Set([...there.get(definition.id) ?? [], ...definition.containers.map(c => c.id)]));
    const boxes = new Set([...there.values()].flatMap(ids => [...ids])), known = (space: string, box: string) => !!there.get(space)?.has(box);
    let all = kept.displays;
    for (const c of all.configurations) for (const [space, layout] of Object.entries(c.layouts)) { if (!there.has(space)) all = displays.forgetWorkspace(all, space); else for (const box of Object.keys(layout)) if (!known(space, box)) all = displays.forgetContainer(all, space, box); }
    if (all !== kept.displays) await ports.put('displays', all);
    const files = Object.entries(kept.files).filter(([box]) => boxes.has(box)), laid = kept.here.laid.filter(id => there.has(id));
    if (files.length < Object.keys(kept.files).length) await ports.put('files', Object.fromEntries(files));
    if (laid.length < kept.here.laid.length) await ports.put('here', { ...kept.here, laid });
    for (const b of ports.windows().all()) for (const [space, { container }] of Object.entries(b.places)) if (!there.has(space)) ports.windows().forget(space); else if (container !== null && !known(space, container)) ports.windows().forget(space, container);
  }
  /** It comes last, and its key goes by that (add. 11.3). False: there is no room for it. */
  async function restore(id: string): Promise<boolean> {
    if (find(id)?.trashed === undefined) return false;
    if (ws.active(kept.shared.workspaces).length >= LIMITS.workspaces) { ports.say({ text: tr('trash.full', { n: LIMITS.workspaces }) }); return false; }
    await change(all => ws.restore(all, id));
    return true;
  }
  return {
    /** The one deleted last first. */
    list: (): Gone[] => kept.shared.workspaces.filter(w => w.trashed !== undefined).sort((a, b) => b.trashed! - a.trashed!).map(w => ({ id: w.id, name: w.name, icon: w.icon, groups: w.containers.length, days: Math.max(1, Math.ceil((w.trashed! + ws.TRASH_MS - ports.now()) / DAY)) })),
    /** The windows stay as they are; those that were out of sight because of it are back (add. 11.2, R17). */
    async remove(id: string): Promise<void> {
      const space = ws.find(kept.shared.workspaces, id), shown = kept.now.workspace === id;
      if (!space) return;
      await change(all => ws.trash(all, id, ports.now()));
      if (shown) { await ports.keep().ended(id, (await ports.read()).windows); ports.changed(); }
      ports.say({
        text: tr('trash.toast', { name: space.name }),
        actions: [{ id: 'undo', label: tr('toast.undo'), run: async () => {
          await change(all => ws.restore(all, id, space.order));
          if (shown) await ports.spaces.show(id, (await ports.read()).windows.find(w => w.focused)?.id, true);
          await ports.refresh();
        } }],
      });
      await forget(); await ports.refresh();
    },
    /** Another device has deleted the one that is in use here. Until now nothing has changed for it (R14, add. 11.6). */
    async lost(id: string): Promise<void> {
      const name = kept.now.definition?.name ?? find(id)?.name ?? '';
      await ports.keep().ended(id, (await ports.read()).windows); ports.changed();
      ports.say({ text: tr('trash.elsewhere', { name }), ...(find(id) ? { actions: [{ id: 'restore', label: tr('trash.restore'), run: async () => { await restore(id); await ports.refresh(); } }] } : {}) });
      await ports.refresh();
    },
    restore,
    /** For good, on every device. */
    async purge(id: string): Promise<void> { if (find(id)?.trashed === undefined) return; await change(all => all.filter(w => w.id !== id)); await forget(); },
    /** Thirty days are over for some of them; or others were deleted elsewhere. */
    async sweep(): Promise<void> { if (ws.sweep(kept.shared.workspaces, ports.now()) !== kept.shared.workspaces) await change(all => ws.sweep(all, ports.now())); await forget(); },
  };
}
export type Trash = ReturnType<typeof trash>;
