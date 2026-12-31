// Everything Window Management keeps on this computer: `wm.*` in the storage of the plugin, which cannot list its keys. So there is an index
// of the workspaces, written last: what it does not name is not there.
//
// The keys of 0.3.0 stay as they are. A computer has been brought over once `wm.state` is there; until then it is done again from the start.
import type { ManagedScreen } from '@one2x/medeo-plugin-sdk';
import { digest, isObject, same } from '../text.ts';
import { dearest } from './bindings.ts';
import type { Catalog } from './catalog.ts';
import * as displays from './displays.ts';
import * as legacy from './legacy.ts';
import { NOTHING, convert, missing, type Context } from './migrate.ts';
import * as parse from './parse.ts';
import type { Device, Displays, Files, Here, Now, Shared, State, System, WindowBinding } from './types.ts';

export interface Disk { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown>; remove(key: string): Promise<unknown> }
export const PARTS = 8;
/** Medeo takes 64 KB at once, with the key and all, and refuses more. */
const ROOM = 60 * 1024, size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
/** Always the same one, so that a change writes only that. */
export const partOf = (id: string, parts = PARTS): number => parseInt(digest(id).slice(-3), 36) % parts;
const WORKSPACE = (id: string) => `wm.workspace.${id}`, WINDOWS = (part: number) => `wm.windows.${part}`;
export interface Kept { shared: Shared; device?: Device; displays: Displays; here: Here; now: Now; bindings: WindowBinding[]; files: Files; state?: State }
export const EMPTY: Shared = { workspaces: [], apps: [], ignore: [], learned: [] };

export function store(disk: Disk) {
  /** A later version wrote it: nothing of it is changed. */
  let locked = false;
  /** As it is on disk. */
  let written: Shared = EMPTY, index: string[] = [], bindings: WindowBinding[] = [];
  const save = async (key: string, value: unknown) => { if (locked) throw Error('storage_failed'); await disk.set(key, value); };
  const parts = (all: WindowBinding[], part: number) => all.filter(b => partOf(b.id) === part);
  /** As many of them as can be written. In ten workspaces each, fifty are too many. */
  function fitting(part: WindowBinding[]): WindowBinding[] {
    if (size(part) <= ROOM) return part;
    const keep = new Set<WindowBinding>();
    let left = ROOM;
    for (const b of [...part].sort(dearest)) { left -= size(b) + 1; if (left < 0) break; keep.add(b); }
    return part.filter(b => keep.has(b));
  }

  async function load(): Promise<Kept> {
    const state = await disk.get('wm.state') ?? undefined;
    locked = isObject(state) && typeof state.format === 'number' && state.format > 1;
    const known = isObject(state) && state.format === 1 && isObject(state.imported) ? state as unknown as State : undefined;
    const listed = await disk.get('wm.index'), ids = known && isObject(listed) && Array.isArray(listed.workspaces) ? listed.workspaces.filter((id): id is string => typeof id === 'string') : [];
    const [workspaces, apps, ignore, learned, own, here, now, files, ...windows] = await Promise.all([
      Promise.all(ids.map(id => disk.get(WORKSPACE(id)))), disk.get('wm.apps'), disk.get('wm.ignore'), disk.get('wm.learned'), disk.get('wm.device'), disk.get('wm.here'), disk.get('wm.now'), disk.get('wm.files'), ...Array.from({ length: PARTS }, (_, n) => disk.get(WINDOWS(n))),
    ]);
    const device = isObject(own) && isObject(own.device) && typeof own.device.id === 'string' && typeof own.device.name === 'string' ? own.device as unknown as Device : undefined;
    // `wm.here` is also there before anything was brought over: whether the user has turned it on.
    if (!known) return { shared: EMPTY, displays: displays.NONE, here: parse.here(here), now: { workspace: null }, bindings: [], files: {}, ...(device ? { device } : {}) };
    index = ids; bindings = windows.flatMap(parse.bindings);
    written = { workspaces: workspaces.flatMap(w => parse.workspace(w) ?? []), apps: parse.apps(apps), ignore: parse.ignore(ignore), learned: parse.learned(learned) };
    return { shared: written, displays: parse.displays(own), here: parse.here(here), now: parse.now(now), bindings, files: parse.files(files), state: known, ...(device ? { device } : {}) };
  }
  /** Each workspace first, then the index, and only then goes what it does not name any more. */
  async function saveShared(next: Shared): Promise<void> {
    for (const w of next.workspaces) if (!same(w, written.workspaces.find(o => o.id === w.id))) {
      await save(WORKSPACE(w.id), w);
      written = { ...written, workspaces: [...written.workspaces.filter(o => o.id !== w.id), w] };
    }
    for (const [key, name] of [['wm.apps', 'apps'], ['wm.ignore', 'ignore'], ['wm.learned', 'learned']] as const) if (!same(next[name], written[name])) { await save(key, next[name]); written = { ...written, [name]: next[name] }; }
    const ids = next.workspaces.map(w => w.id), gone = index.filter(id => !ids.includes(id));
    if (!same(ids, index)) { await save('wm.index', { format: 1, workspaces: ids }); index = ids; }
    for (const id of gone) await disk.remove(WORKSPACE(id)).catch(() => {});
    written = { ...written, workspaces: next.workspaces };
  }
  async function saveBindings(next: WindowBinding[]): Promise<void> {
    for (let n = 0; n < PARTS; n++) if (!same(parts(next, n), parts(bindings, n))) { await save(WINDOWS(n), fitting(parts(next, n))); bindings = [...bindings.filter(b => partOf(b.id) !== n), ...parts(next, n)]; }
  }
  const saveDevice = (device: Device, all: Displays) => save('wm.device', { format: 1, device, ...all });

  return {
    locked: () => locked, load, saveShared, saveBindings, saveDevice,
    /** Windows that have no lasting key yet keep their place only as long as they are open. */
    saveHere: (here: Here) => save('wm.here', { ...here, order: Object.fromEntries(Object.entries(here.order).map(([k, list]) => [k, list.filter(id => !id.startsWith('win:'))])) }), saveNow: (now: Now) => save('wm.now', now), saveFiles: (files: Files) => save('wm.files', files), saveState: (state: State) => save('wm.state', state),
    /** Something of 0.3.0 is there. */
    old: async () => legacy.isThere(await legacy.values(key => disk.get(key))),
    /** Brings over what 0.3.0 had, once. `account`: its records there, as far as they can be read. Whatever goes wrong, `wm.state` is
     * missing then, and the next time does all of it again. */
    async migrate(context: Omit<Context, 'catalog'> & { catalog?: Catalog }, device: Device, account: () => Promise<readonly { id: string; fields: Record<string, unknown> }[]>): Promise<Kept> {
      if (locked) throw Error('storage_failed');
      const stored = await legacy.values(key => disk.get(key)), before = await load();
      if (before.state) return before;
      if (!legacy.isThere(stored)) { await saveDevice(device, displays.NONE); await save('wm.index', { format: 1, workspaces: [] }); await save('wm.state', NOTHING(context.now)); return load(); }
      const old = legacy.parse(legacy.withAccount(stored, await account().catch(() => []))), made = convert(old, context), lost = missing(old, made);
      if (lost.length) throw Error(`lost: ${lost.join(', ')}`);
      written = EMPTY; index = []; bindings = [];
      await saveBindings(made.bindings);
      await save('wm.files', made.files); await saveDevice(device, made.displays); await save('wm.here', { ...before.here, ...made.here }); await save('wm.now', made.now);
      await saveShared(made.shared);
      if (!made.shared.workspaces.length) await save('wm.index', { format: 1, workspaces: [] });
      await save('wm.state', made.state);
      return load();
    },
  };
}
export type Store = ReturnType<typeof store>;
export const newDevice = (name: string, system: System, now: number, id: string): Device => ({ id, name, system, seen: now });
/** What `ensure` needs of the displays when nothing was stored yet. */
export type Screens = readonly ManagedScreen[];
