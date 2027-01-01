// Everything Window Management keeps on this computer: `wm.*` in the storage of the plugin, which cannot list its keys. So there is an index
// of the workspaces, written last: what it does not name is not there.
//
// The keys of 0.3.0 stay as they are. A computer has been brought over once `wm.state` is there; until then it is done again from the start.
import type { ManagedScreen } from '@one2x/medeo-plugin-sdk';
import { digest, fold, isObject, same } from '../text.ts';
import type { OldAccountRead } from '../native.ts';
import { dearest } from './bindings.ts';
import type { Catalog } from './catalog.ts';
import * as displays from './displays.ts';
import * as legacy from './legacy.ts';
import { NOTHING, REST, convert, missing, type Context } from './migrate.ts';
import * as parse from './parse.ts';
import * as ws from './workspaces.ts';
import type { Device, Displays, Files, Here, Now, OldAccountStatus, Shared, State, System, WindowBinding } from './types.ts';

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
    /** Brings over what 0.3.0 had, once. `account`: its records there (or a structured status distinguishing waiting, signed_out, off,
     * failed and confirmed ready). Whatever goes wrong while writing, `wm.state` is missing then, and the next time does all of it again. */
    async migrate(context: Omit<Context, 'catalog'> & { catalog?: Catalog }, device: Device, account: () => Promise<OldAccountRead | readonly { id: string; fields: Record<string, unknown> }[]>): Promise<Kept> {
      if (locked) throw Error('storage_failed');
      const stored = await legacy.values(key => disk.get(key)), before = await load();
      if (before.state) return before;
      let read: OldAccountRead;
      try {
        const got = await account();
        if (Array.isArray(got)) {
          const mark = got.find(r => r.id === 'account')?.fields.mark;
          read = { status: 'ready', records: got, ...(typeof mark === 'string' && mark ? { account: mark } : {}) };
        } else read = got as OldAccountRead;
      } catch { read = { status: 'failed' }; }
      const merged = read.status === 'ready' ? legacy.withAccount(stored, read.records) : stored;
      const accountState: NonNullable<State['imported']['account']> = read.status === 'ready'
        ? { status: 'done', ...(read.account ? { marks: [read.account] } : {}) }
        : { status: read.status };
      if (!legacy.isThere(merged)) {
        await saveDevice(device, displays.NONE); await save('wm.index', { format: 1, workspaces: [] });
        const empty = NOTHING(context.now);
        await save('wm.state', { ...empty, imported: { ...empty.imported, account: accountState } });
        return load();
      }
      const old = legacy.parse(merged), made = convert(old, context), lost = missing(old, made);
      if (lost.length) throw Error(`lost: ${lost.join(', ')}`);
      written = EMPTY; index = []; bindings = [];
      await saveBindings(made.bindings);
      await save('wm.files', made.files); await saveDevice(device, made.displays); await save('wm.here', { ...before.here, ...made.here }); await save('wm.now', made.now);
      await saveShared(made.shared);
      if (!made.shared.workspaces.length) await save('wm.index', { format: 1, workspaces: [] });
      await save('wm.state', { ...made.state, imported: { ...made.state.imported, account: accountState } });
      return load();
    },
    /** Idempotently brings over any 0.3.0 account records that were not readable on first start (or belong to a newly signed-in
     * account), without overwriting edits or resurrecting deletions made in the new version. */
    async backfill(context: Omit<Context, 'catalog'> & { catalog?: Catalog }, device: Device, read: OldAccountRead, accountKey?: string): Promise<{ kept: Kept; added: number; status: OldAccountStatus }> {
      if (locked) throw Error('storage_failed');
      const before = await load();
      if (!before.state) return { kept: before, added: 0, status: read.status === 'ready' ? 'done' : read.status };
      const prev = before.state.imported.account ?? { status: 'waiting' as const }, marks = [...prev.marks ?? []], checked = [...prev.checked ?? []];
      const nextChecked = accountKey && !checked.includes(accountKey) ? [...checked, accountKey] : checked;
      const saveAccount = async (next: NonNullable<State['imported']['account']>) => {
        if (same(before.state!.imported.account, next)) return before;
        await save('wm.state', { ...before.state!, imported: { ...before.state!.imported, account: next } });
        return load();
      };
      if (read.status !== 'ready') {
        const kept = await saveAccount({ ...prev, status: read.status, ...(marks.length ? { marks } : {}), ...(checked.length ? { checked } : {}) });
        return { kept, added: 0, status: read.status };
      }
      const nextMarks = read.account && !marks.includes(read.account) ? [...marks, read.account] : marks;
      const stored = await legacy.values(key => disk.get(key)), merged = legacy.withAccount(stored, read.records);
      const doneAccount: NonNullable<State['imported']['account']> = { status: 'done', ...(nextMarks.length ? { marks: nextMarks } : {}), ...(nextChecked.length ? { checked: nextChecked } : {}) };
      if (!legacy.isThere(merged)) return { kept: await saveAccount(doneAccount), added: 0, status: 'done' };
      const old = legacy.parse(merged), made = convert(old, context), lost = missing(old, made);
      if (lost.length) throw Error(`lost: ${lost.join(', ')}`);

      const already = new Set(before.state.imported.ids), addedBoxes = new Set<string>(), addedSpaces = new Set<string>();
      let workspaces = [...before.shared.workspaces], added = 0;
      const maxOrder = () => workspaces.length ? Math.max(...workspaces.map(w => w.order)) : 0;
      for (const w of made.shared.workspaces) {
        const existing = workspaces.find(o => o.id === w.id);
        if (already.has(`w-${w.id}`)) {
          // Already imported before: never resurrect if deleted/trashed, and never overwrite user edits;
          // only append containers that were never imported before.
          if (!existing || existing.trashed !== undefined) continue;
          const freshBoxes = w.containers.filter(c => !already.has(`c-${c.id}`) && !existing.containers.some(e => e.id === c.id));
          const room = Math.max(0, parse.LIMITS.containers - existing.containers.length), take = freshBoxes.slice(0, room);
          if (!take.length) continue;
          let order = existing.containers.length ? Math.max(...existing.containers.map(c => c.order)) : 0;
          const appended = take.map(c => { addedBoxes.add(c.id); added++; return { ...c, order: ++order }; });
          workspaces = workspaces.map(o => o.id === existing.id ? { ...o, containers: [...o.containers, ...appended] } : o);
        } else if (existing) {
          if (existing.trashed !== undefined) continue;
          const freshBoxes = w.containers.filter(c => !already.has(`c-${c.id}`) && !existing.containers.some(e => e.id === c.id));
          const room = Math.max(0, parse.LIMITS.containers - existing.containers.length), take = freshBoxes.slice(0, room);
          if (!take.length) continue;
          let order = existing.containers.length ? Math.max(...existing.containers.map(c => c.order)) : 0;
          const appended = take.map(c => { addedBoxes.add(c.id); added++; return { ...c, order: ++order }; });
          workspaces = workspaces.map(o => o.id === existing.id ? { ...o, containers: [...o.containers, ...appended] } : o);
        } else if (ws.active(workspaces).length < parse.LIMITS.workspaces) {
          const taken = new Set(ws.active(workspaces).map(o => fold(o.name)));
          const name = w.id === REST && taken.has(fold(w.name)) ? ws.freeName([...taken], context.name) : w.name;
          workspaces.push({ ...w, name, order: maxOrder() + 1 });
          addedSpaces.add(w.id); for (const c of w.containers) addedBoxes.add(c.id); added++;
        }
      }
      const apps = [...before.shared.apps];
      for (const a of made.shared.apps) if (!already.has(`a-${a.id}`) && !apps.some(e => e.id === a.id) && apps.length < parse.LIMITS.apps) apps.push(a);
      const learned = [...before.shared.learned];
      for (const l of made.shared.learned) if (!learned.some(e => e.text === l.text) && learned.length < parse.LIMITS.learned) learned.push(l);
      const nextShared: Shared = { ...before.shared, workspaces, apps, learned };
      const nextFiles: Files = { ...before.files };
      for (const cid of addedBoxes) if (made.files[cid] && !(cid in nextFiles)) nextFiles[cid] = made.files[cid];
      const nextBindings = [...before.bindings, ...made.bindings.filter(b => !before.bindings.some(e => e.id === b.id))];
      // Merge display layouts only for newly added workspaces or containers so user edits stay intact.
      let nextDisplays = before.displays;
      if (addedSpaces.size || addedBoxes.size) {
        const configs = before.displays.configurations.map(c => ({ ...c, layouts: { ...c.layouts } })), screens = { ...before.displays.screens };
        for (const mc of made.displays.configurations) {
          let target = configs.find(c => c.id === mc.id);
          const relevant: typeof mc.layouts = {};
          for (const [wid, layout] of Object.entries(mc.layouts)) {
            const entries = Object.entries(layout).filter(([cid]) => addedSpaces.has(wid) || addedBoxes.has(cid));
            if (entries.length) relevant[wid] = Object.fromEntries(entries);
          }
          if (!Object.keys(relevant).length) continue;
          if (!target && configs.length < parse.LIMITS.configurations && made.displays.screens[mc.id]) {
            target = { ...mc, layouts: relevant }; configs.push(target); screens[mc.id] = made.displays.screens[mc.id];
          } else if (target) {
            for (const [wid, layout] of Object.entries(relevant)) target.layouts[wid] = { ...layout, ...target.layouts[wid] };
          }
        }
        nextDisplays = { configurations: configs, screens };
      }
      if (!same(nextBindings, before.bindings)) await saveBindings(nextBindings);
      if (!same(nextFiles, before.files)) await save('wm.files', nextFiles);
      if (!same(nextDisplays, before.displays)) await saveDevice(device, nextDisplays);
      if (!same(nextShared, before.shared)) await saveShared(nextShared);
      const allIds = [...new Set([...before.state.imported.ids, ...made.state.imported.ids])];
      const nextState: State = {
        ...before.state, ...(made.state.prints && !before.state.prints ? { prints: made.state.prints } : {}),
        imported: {
          at: before.state.imported.at,
          containers: Math.max(before.state.imported.containers, made.state.imported.containers),
          workspaces: Math.max(before.state.imported.workspaces, made.state.imported.workspaces),
          skipped: made.state.imported.skipped, ids: allIds, account: doneAccount,
        },
      };
      await save('wm.state', nextState);
      return { kept: await load(), added, status: 'done' };
    },
  };
}
export type Store = ReturnType<typeof store>;
export const newDevice = (name: string, system: System, now: number, id: string): Device => ({ id, name, system, seen: now });
/** What `ensure` needs of the displays when nothing was stored yet. */
export type Screens = readonly ManagedScreen[];
