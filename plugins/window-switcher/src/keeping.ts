// What Window Management knows while it runs. A change counts at once and is then written down, one after the other; one that cannot be
// written is taken back, and whoever made it hears of it.
import type { Kept, Store } from './data/store.ts';
import { EMPTY } from './data/store.ts';
import * as displays from './data/displays.ts';
import type { Device, Displays, Files, Here, Now, Shared, State } from './data/types.ts';
import { here as freshHere } from './defaults.ts';

export interface Values { shared: Shared; displays: Displays; here: Here; now: Now; files: Files }
type Name = keyof Values;
/** What only follows from use, such as the order of new windows, has time. */
export const LATER_MS = 3000;
export interface Ports { store: Store; after(ms: number, run: () => void): () => void; failed(error: unknown): void }

export function keeping(ports: Ports) {
  const values: Values = { shared: EMPTY, displays: displays.NONE, here: freshHere(), now: { workspace: null }, files: {} };
  let device: Device | undefined, state: State | undefined, work: Promise<unknown> = Promise.resolve(), waiting: (() => void) | undefined;
  const late = new Set<'here' | 'now'>();
  function settle(): void { waiting = undefined; for (const name of late) { const next = values[name]; work = work.then(() => write(name, next)).catch(ports.failed); } late.clear(); }
  const listeners = new Set<(name: Name) => void>();
  const tell = (name: Name) => { for (const l of [...listeners]) l(name); };
  const write = async (name: Name, next: Values[Name]): Promise<void> => {
    if (name === 'shared') return ports.store.saveShared(next as Shared);
    if (name === 'here') { await ports.store.saveHere(next as Here); return; }
    if (name === 'now') { await ports.store.saveNow(next as Now); return; }
    if (name === 'files') { await ports.store.saveFiles(next as Files); return; }
    if (device) await ports.store.saveDevice(device, next as Displays);
  };
  function put<K extends Name>(name: K, next: Values[K]): Promise<void> {
    const before = values[name];
    if (next === before) return Promise.resolve();
    values[name] = next; tell(name);
    if (name === 'here' || name === 'now') late.delete(name);
    const job = work.then(() => write(name, next)).catch(error => {
      // Not when somebody has changed it since: that is written next.
      if (values[name] === next) { values[name] = before; tell(name); }
      throw error;
    });
    work = job.catch(() => {});
    return job;
  }
  return {
    get shared() { return values.shared; }, get displays() { return values.displays; }, get here() { return values.here; }, get now() { return values.now; }, get files() { return values.files; },
    get device() { return device; }, get state() { return state; },
    fill(kept: Kept): void { Object.assign(values, { shared: kept.shared, displays: kept.displays, here: kept.here, now: kept.now, files: kept.files }); device = kept.device ?? device; state = kept.state; for (const name of ['shared', 'displays', 'here', 'now', 'files'] as const) tell(name); },
    /** Updates data brought in by a late 0.3.0 account backfill without touching live `here`, and only updates `now` when affected. */
    applyBackfill(kept: Kept, nowChanged = false): void {
      values.shared = kept.shared; values.displays = kept.displays; values.files = kept.files; state = kept.state;
      if (nowChanged) values.now = kept.now;
      const names = nowChanged ? (['shared', 'displays', 'files', 'now'] as const) : (['shared', 'displays', 'files'] as const);
      for (const name of names) tell(name);
    },
    setDevice(next: Device): void { device = next; },
    put,
    change: (make: (shared: Shared) => Partial<Shared>): Promise<void> => put('shared', { ...values.shared, ...make(values.shared) }),
    set: (more: Partial<Here>): Promise<void> => put('here', { ...values.here, ...more }),
    /** The same, but written down only after a while: it may change again at once. */
    drift<K extends 'here' | 'now'>(name: K, more: Partial<Values[K]>): void {
      values[name] = { ...values[name], ...more }; late.add(name); tell(name);
      waiting ??= ports.after(LATER_MS, settle);
    },
    /** What has time is written now: the plugin is about to end, or a test wants to see it. */
    flush(): Promise<unknown> { waiting?.(); settle(); return work; },
    onChange(listener: (name: Name) => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
export type Keeping = ReturnType<typeof keeping>;
