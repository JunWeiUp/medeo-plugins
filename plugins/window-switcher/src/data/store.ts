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
const BF_MANIFEST = 'wm.bf', BF_BACKUP = (key: string) => `wm.bf.${key}`;
interface BackfillJournal { format: 1; beforeState: State; keys: { key: string; existed: boolean }[] }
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

  /** Recovers any interrupted `backfill()` transaction using its write-ahead pre-image journal (`wm.bf`).
   * If `wm.state` already moved past `beforeState`, the commit succeeded and only journal cleanup remains.
   * Otherwise every modified key is restored to its pre-backfill value (and newly added keys removed) before
   * removing the journal, so interrupted writes are never mistaken for user edits on retry or restart. */
  async function recoverBackfill(strict: boolean): Promise<Map<string, unknown> | undefined> {
    const raw = await disk.get(BF_MANIFEST);
    if (!isObject(raw) || raw.format !== 1 || !isObject(raw.beforeState) || !Array.isArray(raw.keys)) return undefined;
    const journal = raw as unknown as BackfillJournal;
    const state = await disk.get('wm.state') ?? undefined;
    if (!same(state, journal.beforeState)) {
      // Commit already landed in `wm.state`: finish journal cleanup only.
      await disk.remove(BF_MANIFEST).catch(() => {});
      for (const entry of journal.keys) if (entry.existed) await disk.remove(BF_BACKUP(entry.key)).catch(() => {});
      return undefined;
    }
    const overlay = new Map<string, unknown>();
    for (const entry of journal.keys) {
      overlay.set(entry.key, entry.existed ? await disk.get(BF_BACKUP(entry.key)) : null);
    }
    try {
      for (const entry of journal.keys) {
        if (!entry.existed) continue;
        const oldVal = overlay.get(entry.key), cur = await disk.get(entry.key) ?? null;
        if (!same(cur, oldVal)) await disk.set(entry.key, oldVal);
      }
      for (const entry of journal.keys) {
        if (!entry.existed) await disk.remove(entry.key);
      }
      await disk.remove(BF_MANIFEST);
      for (const entry of journal.keys) if (entry.existed) await disk.remove(BF_BACKUP(entry.key)).catch(() => {});
      return undefined;
    } catch (error) {
      if (strict) throw error;
      return overlay;
    }
  }

  async function load(): Promise<Kept> {
    const overlay = await recoverBackfill(false);
    const readKey = async (key: string) => overlay?.has(key) ? overlay.get(key) : disk.get(key);
    const state = await readKey('wm.state') ?? undefined;
    locked = isObject(state) && typeof state.format === 'number' && state.format > 1;
    const known = isObject(state) && state.format === 1 && isObject(state.imported) ? state as unknown as State : undefined;
    const listed = await readKey('wm.index'), ids = known && isObject(listed) && Array.isArray(listed.workspaces) ? listed.workspaces.filter((id): id is string => typeof id === 'string') : [];
    const [workspaces, apps, ignore, learned, own, here, now, files, ...windows] = await Promise.all([
      Promise.all(ids.map(id => readKey(WORKSPACE(id)))), readKey('wm.apps'), readKey('wm.ignore'), readKey('wm.learned'), readKey('wm.device'), readKey('wm.here'), readKey('wm.now'), readKey('wm.files'), ...Array.from({ length: PARTS }, (_, n) => readKey(WINDOWS(n))),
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
     * account), merging changes against the initial local migration baseline so unedited fields match direct migration while
     * preserving all new-version edits and deletions. */
    async backfill(context: Omit<Context, 'catalog'> & { catalog?: Catalog }, device: Device, read: OldAccountRead, accountKey?: string): Promise<{ kept: Kept; added: number; changed: number; nowChanged: boolean; status: OldAccountStatus }> {
      if (locked) throw Error('storage_failed');
      await recoverBackfill(true);
      const before = await load();
      if (!before.state) return { kept: before, added: 0, changed: 0, nowChanged: false, status: read.status === 'ready' ? 'done' : read.status };
      const prev = before.state.imported.account ?? { status: 'waiting' as const }, marks = [...prev.marks ?? []], checked = [...prev.checked ?? []];
      const nextChecked = accountKey && !checked.includes(accountKey) ? [...checked, accountKey] : checked;
      const saveAccount = async (next: NonNullable<State['imported']['account']>) => {
        if (same(before.state!.imported.account, next)) return before;
        await save('wm.state', { ...before.state!, imported: { ...before.state!.imported, account: next } });
        return load();
      };
      if (read.status !== 'ready') {
        const kept = await saveAccount({ ...prev, status: read.status, ...(marks.length ? { marks } : {}), ...(checked.length ? { checked } : {}) });
        return { kept, added: 0, changed: 0, nowChanged: false, status: read.status };
      }
      const nextMarks = read.account && !marks.includes(read.account) ? [...marks, read.account] : marks;
      const stored = await legacy.values(key => disk.get(key)), merged = legacy.withAccount(stored, read.records);
      const doneAccount: NonNullable<State['imported']['account']> = { status: 'done', ...(nextMarks.length ? { marks: nextMarks } : {}), ...(nextChecked.length ? { checked: nextChecked } : {}) };
      if (!legacy.isThere(merged)) return { kept: await saveAccount(doneAccount), added: 0, changed: 0, nowChanged: false, status: 'done' };
      const old = legacy.parse(merged), made = convert(old, context), lost = missing(old, made);
      if (lost.length) throw Error(`lost: ${lost.join(', ')}`);
      // When reconciling the first unread 0.3.0 account against untouched local 0.3.0 keys, `reconcileBase` is the exact
      // output of the initial local-only migration so we can 3-way merge renames, edits, ordering and deletions cleanly.
      const localMigration = legacy.isThere(stored) ? convert(legacy.parse(stored), context) : undefined;
      const reconcileBase = prev.status !== 'done' ? localMigration : undefined;
      const boxLayouts = (all: Displays, wId: string, cId: string) =>
        all.configurations
          .flatMap(c => {
            const layout = c.layouts[wId];
            if (!layout || !(cId in layout)) return [];
            const raw = layout[cId];
            const norm = raw === null ? null : [all.screens[c.id]?.[raw[0]] ?? '', raw[1], raw[2], raw[3], raw[4]];
            return [[c.id, norm] as const];
          })
          .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      const spaceLayouts = (all: Displays, wId: string) =>
        all.configurations
          .flatMap(c => {
            const layout = c.layouts[wId];
            if (!layout || !Object.keys(layout).length) return [];
            const entries = Object.entries(layout)
              .map(([cid, raw]) => [cid, raw === null ? null : [all.screens[c.id]?.[raw[0]] ?? '', raw[1], raw[2], raw[3], raw[4]]] as const)
              .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
            return [[c.id, entries] as const];
          })
          .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      const orderFlipped = <T extends { id: string; order: number }>(cur: readonly T[], base: readonly T[], id: string): boolean => {
        const cList = parse.byOrder([...cur]), bList = parse.byOrder([...base]);
        const cAt = new Map(cList.map((x, i) => [x.id, i])), bAt = new Map(bList.map((x, i) => [x.id, i]));
        const ci = cAt.get(id), bi = bAt.get(id);
        if (ci === undefined || bi === undefined) return false;
        for (const [other, obi] of bAt) {
          if (other === id) continue;
          const oci = cAt.get(other);
          if (oci !== undefined && (ci < oci) !== (bi < obi)) return true;
        }
        return false;
      };
      const userReordered = <T extends { id: string; order: number }>(cur: readonly T[], base: readonly T[]): boolean => {
        if (!base.length) return false;
        const cList = parse.byOrder([...cur]), bList = parse.byOrder([...base]);
        const bMap = new Map(bList.map(x => [x.id, x]));
        const sharedInBase = bList.filter(x => cList.some(c => c.id === x.id)).map(x => x.id);
        const sharedInCur = cList.filter(x => bMap.has(x.id)).map(x => x.id);
        if (!same(sharedInCur, sharedInBase)) return true;
        if (cList.some(c => { const b = bMap.get(c.id); return !!b && c.order !== b.order; })) return true;
        const surviving = bList.filter(x => cList.some(c => c.id === x.id));
        const maxBase = surviving.length ? Math.max(...surviving.map(x => x.order)) : -Infinity;
        return cList.some(c => !bMap.has(c.id) && c.order <= maxBase);
      };
      const mergeOrdered = <T extends { id: string; order: number }>(
        items: readonly T[],
        targetMap: ReadonlyMap<string, { order: number }>,
        baseList: readonly { id: string; order: number }[],
      ): T[] => {
        const ordered = parse.byOrder(items.filter(x => targetMap.has(x.id)));
        const baseIndex = new Map(parse.byOrder([...baseList]).map((x, i) => [x.id, i]));
        for (const x of parse.byOrder(items.filter(x => !targetMap.has(x.id) && baseIndex.has(x.id)))) {
          const bi = baseIndex.get(x.id)!;
          const at = ordered.findIndex(o => { const oi = baseIndex.get(o.id); return oi !== undefined && oi > bi; });
          if (at >= 0) ordered.splice(at, 0, x);
          else ordered.push(x);
        }
        ordered.push(...parse.byOrder(items.filter(x => !targetMap.has(x.id) && !baseIndex.has(x.id))));
        return ordered.every(x => targetMap.has(x.id)) ? ordered : ordered.map((x, i) => ({ ...x, order: i + 1 }));
      };
      const sameBoxCore = (a: Shared['workspaces'][number]['containers'][number], b: Shared['workspaces'][number]['containers'][number]) =>
        a.name === b.name && a.icon === b.icon && a.priority === b.priority && a.capacity === b.capacity && a.overflow === b.overflow && same(a.rules, b.rules) && same(a.windows, b.windows) && same(a.urls, b.urls);
      const baseDisplays = reconcileBase?.displays ?? displays.NONE;
      const boxEdited = (wId: string, cC: Shared['workspaces'][number]['containers'][number], bC: Shared['workspaces'][number]['containers'][number], flipped: boolean) =>
        !sameBoxCore(cC, bC)
        || cC.order !== bC.order
        || flipped
        || !same(before.files[cC.id] ?? [], reconcileBase?.files[cC.id] ?? [])
        || !same(boxLayouts(before.displays, wId, cC.id), boxLayouts(baseDisplays, wId, cC.id));
      const baseActiveSpaces = ws.active(reconcileBase?.shared.workspaces ?? []);
      const curActiveSpaces = ws.active(before.shared.workspaces);
      const reorderedSpaces = !!reconcileBase && userReordered(curActiveSpaces, baseActiveSpaces);
      const alignTargetSpaces = (!!reconcileBase && !reorderedSpaces) || before.shared.workspaces.length === 0;
      const spaceEdited = (cW: Shared['workspaces'][number], bW: Shared['workspaces'][number]) =>
        cW.name !== bW.name
        || cW.icon !== bW.icon
        || cW.order !== bW.order
        || orderFlipped(curActiveSpaces, baseActiveSpaces, cW.id)
        || !same(cW.hotkey, bW.hotkey)
        || cW.openMissing !== bW.openMissing
        || cW.trashed !== bW.trashed
        || cW.containers.length !== bW.containers.length
        || cW.containers.some((c, i) => c.id !== bW.containers[i].id || boxEdited(cW.id, c, bW.containers[i], orderFlipped(cW.containers, bW.containers, c.id)))
        || !same(spaceLayouts(before.displays, cW.id), spaceLayouts(baseDisplays, cW.id));

      const already = new Set(before.state.imported.ids), addedBoxes = new Set<string>(), removedBoxes = new Set<string>(), addedSpaces = new Set<string>(), removedSpaces = new Set<string>();
      const baseSpaces = new Map((reconcileBase?.shared.workspaces ?? []).map(w => [w.id, w]));
      const targetSpaces = new Map(made.shared.workspaces.map(w => [w.id, w]));
      let workspaces: Shared['workspaces'] = [], added = 0, changed = 0;

      // 1. Reconcile existing workspaces against `base` and `target`.
      for (const cW of before.shared.workspaces) {
        const bW = baseSpaces.get(cW.id), tW = targetSpaces.get(cW.id);
        if (bW && !tW) {
          // Deleted in 0.3.0 account: remove only if untouched since initial migration (including files, layouts & order).
          if (!spaceEdited(cW, bW)) { removedSpaces.add(cW.id); for (const c of cW.containers) removedBoxes.add(c.id); changed++; continue; }
          workspaces.push(cW);
          continue;
        }
        if (!tW || cW.trashed !== undefined) {
          workspaces.push(cW);
          continue;
        }
        if (bW) {
          // Present in base, current, and target: 3-way merge scalar fields, containers, and ordering.
          const pick = <K extends 'name' | 'icon' | 'hotkey' | 'openMissing'>(k: K) => !same(tW[k], bW[k]) && same(cW[k], bW[k]) ? tW[k] : cW[k];
          const bBoxes = new Map(bW.containers.map(c => [c.id, c])), tBoxes = new Map(tW.containers.map(c => [c.id, c]));
          const reorderedBoxes = userReordered(cW.containers, bW.containers);
          let containers: Shared['workspaces'][number]['containers'] = [];
          for (const cC of cW.containers) {
            const bC = bBoxes.get(cC.id), tC = tBoxes.get(cC.id);
            if (bC && !tC) {
              if (!boxEdited(cW.id, cC, bC, orderFlipped(cW.containers, bW.containers, cC.id))) { removedBoxes.add(cC.id); changed++; continue; }
              containers.push(cC);
              continue;
            }
            if (bC && tC) {
              const pickBox = <K extends 'name' | 'icon' | 'priority' | 'capacity' | 'overflow' | 'rules' | 'urls'>(k: K) => !same(tC[k], bC[k]) && same(cC[k], bC[k]) ? tC[k] : cC[k];
              const mergedBox = {
                ...cC,
                name: pickBox('name'), icon: pickBox('icon'), order: reorderedBoxes ? cC.order : tC.order, priority: pickBox('priority'),
                capacity: pickBox('capacity'), overflow: pickBox('overflow'), rules: pickBox('rules'), urls: pickBox('urls'),
              };
              if (!same(mergedBox, cC)) changed++;
              containers.push(mergedBox);
              continue;
            }
            containers.push(cC);
          }
          // Add containers newly introduced by 0.3.0 cloud (never previously imported).
          const freshBoxes = tW.containers.filter(c => !already.has(`c-${c.id}`) && !containers.some(e => e.id === c.id));
          const room = Math.max(0, parse.LIMITS.containers - containers.length), take = freshBoxes.slice(0, room);
          if (take.length) {
            let order = containers.length ? Math.max(...containers.map(c => c.order)) : 0;
            for (const c of take) {
              addedBoxes.add(c.id); added++; changed++;
              containers.push({ ...c, order: !reorderedBoxes || bBoxes.size === 0 ? c.order : ++order });
            }
          }
          containers = !reorderedBoxes ? mergeOrdered(containers, tBoxes, bW.containers) : parse.byOrder(containers);
          const nextW = { ...cW, name: pick('name'), icon: pick('icon'), order: reorderedSpaces ? cW.order : tW.order, hotkey: pick('hotkey'), openMissing: pick('openMissing'), containers };
          if (!same(nextW, cW)) changed++;
          workspaces.push(nextW);
        } else {
          // Existing workspace not in local baseline: only append never-imported containers.
          const freshBoxes = tW.containers.filter(c => !already.has(`c-${c.id}`) && !cW.containers.some(e => e.id === c.id));
          const room = Math.max(0, parse.LIMITS.containers - cW.containers.length), take = freshBoxes.slice(0, room);
          if (!take.length) { workspaces.push(cW); continue; }
          let order = cW.containers.length ? Math.max(...cW.containers.map(c => c.order)) : 0;
          const appended = take.map(c => { addedBoxes.add(c.id); added++; changed++; return { ...c, order: ++order }; });
          workspaces.push({ ...cW, containers: parse.byOrder([...cW.containers, ...appended]) });
        }
      }

      // 2. Add workspaces newly introduced by 0.3.0 cloud (never previously imported).
      const maxOrder = () => workspaces.length ? Math.max(...workspaces.map(w => w.order)) : 0;
      for (const tW of made.shared.workspaces) {
        if (already.has(`w-${tW.id}`) || workspaces.some(o => o.id === tW.id)) continue;
        if (ws.active(workspaces).length >= parse.LIMITS.workspaces) break;
        const taken = new Set(ws.active(workspaces).map(o => fold(o.name)));
        const name = tW.id === REST && taken.has(fold(tW.name)) ? ws.freeName([...taken], context.name) : tW.name;
        workspaces.push({ ...tW, name, order: alignTargetSpaces ? tW.order : maxOrder() + 1 });
        addedSpaces.add(tW.id); for (const c of tW.containers) addedBoxes.add(c.id); added++; changed++;
      }
      const activeSpaces = workspaces.filter(w => w.trashed === undefined);
      const trashedSpaces = workspaces.filter(w => w.trashed !== undefined);
      workspaces = [
        ...(alignTargetSpaces ? mergeOrdered(activeSpaces, targetSpaces, baseActiveSpaces) : parse.byOrder(activeSpaces)),
        ...trashedSpaces,
      ];
      if (!same(workspaces, before.shared.workspaces) && changed === 0) changed++;

      // 3. Reconcile apps and learned abbreviations (0.3.0 `choices` are local-only: never resurrect forgotten ones).
      const baseApps = new Map((reconcileBase?.shared.apps ?? []).map(a => [a.id, a])), targetApps = new Map(made.shared.apps.map(a => [a.id, a]));
      const apps: Shared['apps'] = [];
      for (const cA of before.shared.apps) {
        const bA = baseApps.get(cA.id), tA = targetApps.get(cA.id);
        if (bA && !tA && same(cA, bA)) { changed++; continue; }
        if (bA && tA) {
          const pickA = <K extends 'names' | 'mac' | 'windows' | 'category' | 'show' | 'move' | 'pauseKeys' | 'instead'>(k: K) => !same(tA[k], bA[k]) && same(cA[k], bA[k]) ? tA[k] : cA[k];
          const mergedApp = {
            ...cA,
            ...(pickA('names') !== undefined ? { names: pickA('names') } : {}),
            ...(pickA('mac') !== undefined ? { mac: pickA('mac') } : {}),
            ...(pickA('windows') !== undefined ? { windows: pickA('windows') } : {}),
            ...(pickA('category') !== undefined ? { category: pickA('category') } : {}),
            show: pickA('show'), move: pickA('move'), pauseKeys: pickA('pauseKeys'),
            ...(pickA('instead') !== undefined ? { instead: pickA('instead') } : {}),
          };
          if (!same(mergedApp, cA)) changed++;
          apps.push(mergedApp);
          continue;
        }
        apps.push(cA);
      }
      for (const a of made.shared.apps) if (!already.has(`a-${a.id}`) && !apps.some(e => e.id === a.id) && apps.length < parse.LIMITS.apps) { apps.push(a); added++; changed++; }

      const localLearnedTexts = new Set((localMigration?.shared.learned ?? []).map(l => l.text));
      const baseLearned = new Map((reconcileBase?.shared.learned ?? []).map(l => [l.text, l]));
      const targetLearned = new Map(made.shared.learned.map(l => [l.text, l]));
      const learned = before.shared.learned.map(cL => {
        const bL = baseLearned.get(cL.text), tL = targetLearned.get(cL.text);
        if (bL && tL && !cL.window && cL.app === bL.app && tL.app !== bL.app) { changed++; return { ...cL, app: tL.app }; }
        return cL;
      });
      for (const l of made.shared.learned) {
        if (!localLearnedTexts.has(l.text) && !learned.some(e => e.text === l.text) && learned.length < parse.LIMITS.learned) { learned.push(l); changed++; }
      }
      const nextShared: Shared = { ...before.shared, workspaces, apps, learned };
      const nextFiles: Files = { ...before.files };
      for (const cid of removedBoxes) if (reconcileBase && same(nextFiles[cid], reconcileBase.files[cid])) delete nextFiles[cid];
      for (const cid of addedBoxes) if (made.files[cid] && !(cid in nextFiles)) nextFiles[cid] = made.files[cid];
      const localBindingIds = new Set((localMigration?.bindings ?? []).map(b => b.id));
      const madeBindings = new Map(made.bindings.map(b => [b.id, b]));
      const nextBindings = [
        ...before.bindings.map(b => {
          if (!addedSpaces.size) return b;
          const m = madeBindings.get(b.id);
          if (!m) return b;
          const extraPlaces = Object.entries(m.places).filter(([wid]) => addedSpaces.has(wid) && !(wid in b.places));
          return extraPlaces.length ? { ...b, places: { ...b.places, ...Object.fromEntries(extraPlaces) } } : b;
        }),
        ...made.bindings.filter(b => !localBindingIds.has(b.id) && !before.bindings.some(e => e.id === b.id)),
      ];

      // Merge display layouts for newly added workspaces/containers and remove layouts of deleted ones.
      let nextDisplays = before.displays;
      if (addedSpaces.size || addedBoxes.size || removedSpaces.size || removedBoxes.size) {
        const configs = before.displays.configurations.map(c => ({ ...c, layouts: Object.fromEntries(Object.entries(c.layouts).map(([wid, l]) => [wid, { ...l }])) })), screens = { ...before.displays.screens };
        for (const c of configs) {
          for (const wid of removedSpaces) delete c.layouts[wid];
          for (const layout of Object.values(c.layouts)) for (const cid of removedBoxes) delete layout[cid];
        }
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

      // Keep `wm.now` consistent when the active workspace was updated or removed by 0.3.0 backfill.
      let nextNow = before.now, nowChanged = false;
      if (before.now.workspace) {
        const updatedSpace = workspaces.find(w => w.id === before.now.workspace);
        if (!updatedSpace) { nextNow = { ...before.now, workspace: null, definition: undefined }; nowChanged = true; }
        else if (before.now.definition && baseSpaces.has(updatedSpace.id) && same(before.now.definition, baseSpaces.get(updatedSpace.id)) && !same(updatedSpace, before.now.definition)) {
          nextNow = { ...before.now, definition: updatedSpace }; nowChanged = true;
        }
      }

      const allIds = [...new Set([...before.state.imported.ids, ...made.state.imported.ids])];
      let nextState: State = {
        ...before.state, ...(made.state.prints && !before.state.prints ? { prints: made.state.prints } : {}),
        imported: {
          at: before.state.imported.at,
          containers: prev.status !== 'done' ? made.state.imported.containers : Math.max(before.state.imported.containers, made.state.imported.containers),
          workspaces: prev.status !== 'done' ? made.state.imported.workspaces : Math.max(before.state.imported.workspaces, made.state.imported.workspaces),
          skipped: made.state.imported.skipped, ids: allIds, account: doneAccount,
        },
      };

      // Collect every key this backfill will mutate so we can write a crash-safe pre-image journal before
      // touching any real `wm.*` key. `wm.state` is the single atomic commit point written last.
      const dirtyKeys = new Set<string>();
      for (let n = 0; n < PARTS; n++) if (!same(parts(nextBindings, n), parts(before.bindings, n))) dirtyKeys.add(WINDOWS(n));
      if (!same(nextFiles, before.files)) dirtyKeys.add('wm.files');
      if (!same(nextDisplays, before.displays)) dirtyKeys.add('wm.device');
      if (!same(nextShared, before.shared)) {
        for (const w of nextShared.workspaces) if (!same(w, before.shared.workspaces.find(o => o.id === w.id))) dirtyKeys.add(WORKSPACE(w.id));
        const nextIds = nextShared.workspaces.map(w => w.id);
        for (const id of index) if (!nextIds.includes(id)) dirtyKeys.add(WORKSPACE(id));
        for (const [key, name] of [['wm.apps', 'apps'], ['wm.ignore', 'ignore'], ['wm.learned', 'learned']] as const) {
          if (!same(nextShared[name], before.shared[name])) dirtyKeys.add(key);
        }
        if (!same(nextIds, index)) dirtyKeys.add('wm.index');
      }
      if (nowChanged) dirtyKeys.add('wm.now');
      if (dirtyKeys.size > 0 && same(nextState, before.state)) {
        nextState = { ...nextState, imported: { ...nextState.imported, account: { ...doneAccount, rev: (prev.rev ?? 0) + 1 } } };
      }

      const journalEntries: BackfillJournal['keys'] = [];
      let manifestWritten = false;
      try {
        if (dirtyKeys.size > 0) {
          for (const key of dirtyKeys) {
            const raw = await disk.get(key);
            const existed = raw !== null && raw !== undefined;
            journalEntries.push({ key, existed });
            if (existed) await save(BF_BACKUP(key), raw);
          }
          await save(BF_MANIFEST, { format: 1, beforeState: before.state, keys: journalEntries } satisfies BackfillJournal);
          manifestWritten = true;
        }
        if (!same(nextBindings, before.bindings)) await saveBindings(nextBindings);
        if (!same(nextFiles, before.files)) await save('wm.files', nextFiles);
        if (!same(nextDisplays, before.displays)) await saveDevice(device, nextDisplays);
        if (!same(nextShared, before.shared)) await saveShared(nextShared);
        if (nowChanged) await save('wm.now', nextNow);
        await save('wm.state', nextState);
      } catch (error) {
        if (manifestWritten) {
          await recoverBackfill(false).catch(() => {});
          await load().catch(() => {});
        } else {
          for (const entry of journalEntries) if (entry.existed) await disk.remove(BF_BACKUP(entry.key)).catch(() => {});
        }
        throw error;
      }
      if (manifestWritten) {
        await disk.remove(BF_MANIFEST).catch(() => {});
        for (const entry of journalEntries) if (entry.existed) await disk.remove(BF_BACKUP(entry.key)).catch(() => {});
      }
      return { kept: await load(), added, changed, nowChanged, status: 'done' };
    },
  };
}
export type Store = ReturnType<typeof store>;
export const newDevice = (name: string, system: System, now: number, id: string): Device => ({ id, name, system, seen: now });
/** What `ensure` needs of the displays when nothing was stored yet. */
export type Screens = readonly ManagedScreen[];
