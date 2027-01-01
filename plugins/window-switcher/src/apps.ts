// The apps that are installed here: which of them is the one that is meant, opening it, and opening something with it. Medeo starts one
// at a time and says how it went; whose windows come of it is seen elsewhere (src/launch.ts).
import type { Book } from './data/catalog.ts';
import type { System } from './data/types.ts';
import { code } from './native.ts';

/** As Medeo lists it. `application_id`: the id its windows go by, where that is another one. */
export interface Installed { id: string; title: string; path: string; bundle_id: string; application_id?: string }
/** `none`: the user has said that nothing is used in its place here. `strange`: there is none for this system, and nobody has said what
 * to use instead (B30). `absent`: not installed. `unknown`: Medeo has not said what is installed. */
export interface Found { app: string; state: 'here' | 'none' | 'strange' | 'absent' | 'unknown'; entry?: Installed }
export interface Ports {
  list(again: boolean): Promise<{ status: string; error: string | null; entries: Installed[] }>;
  launch(id: string, activate: boolean): Promise<{ id: string }>;
  open(id: string, targets: string[], activate: boolean): Promise<{ id: string }>;
  state(): Promise<{ launch: { id: string; status: string; error: string | null } | null }>;
  book(): Book; system(): System;
  /** When a window of it was last seen here. */
  used(app: string): number;
  now(): number; pause(ms: number): Promise<void>; failed(error: unknown): void;
  /** What is installed is known now, or is another. */
  changed(): void;
}
/** Medeo looks for apps by itself now and then: what it knows is read again after this time, and it looks at once when one was not found. */
const FRESH_MS = 5 * 60_000, SLOW_MS = 10_000, PAUSE_MS = 100;
/** One app after the other: until the one before has started Medeo says that it is busy. */
const BUSY_MS = 20_000, START_MS = 25_000;

export function apps(ports: Ports) {
  let entries: Installed[] | undefined, at = -Infinity, job: Promise<void> | undefined, last: Promise<unknown> = Promise.resolve();
  let of: { book: Book; entries: Installed[]; map: Map<string, Installed> } | undefined;
  /** By the id in the catalog. */
  function map(): ReadonlyMap<string, Installed> {
    const book = ports.book();
    if (!entries) return new Map();
    if (of?.book !== book || of.entries !== entries) { const map = new Map<string, Installed>(); for (const e of entries) { const id = book.of({ name: e.title, ids: [e.application_id, e.bundle_id].filter((i): i is string => !!i) }); if (!map.has(id)) map.set(id, e); } of = { book, entries, map }; }
    return of.map;
  }
  /** `again`: a new look, as something may have been installed since. Without that nobody waits for a list that is only a little old. */
  function load(again = false): Promise<void> {
    if (!again && entries) { if (!job && ports.now() - at > FRESH_MS) void ask(false); return Promise.resolve(); }
    return ask(again);
  }
  function ask(again: boolean): Promise<void> {
    return job ??= (async () => {
      let answer = await ports.list(again);
      for (let waited = 0; answer.status === 'loading' && waited < SLOW_MS; waited += PAUSE_MS) { await ports.pause(PAUSE_MS); answer = await ports.list(false); }
      if (answer.status !== 'ready') throw new Error(answer.error ?? answer.status);
      const was = entries; at = ports.now(); entries = answer.entries;
      if (JSON.stringify(was) !== JSON.stringify(entries)) ports.changed();
    })().catch(ports.failed).finally(() => { job = undefined; });
  }
  function find(app: string): Found {
    const book = ports.book(), other = book.instead(app), id = other ?? app;
    if (id === '') return { app, state: 'none' };
    if (!entries) return { app: id, state: 'unknown' };
    const entry = map().get(id), known = book.app(id);
    return entry ? { app: id, state: 'here', entry } : { app: id, state: known?.[ports.system()].length || book.get(id) ? 'absent' : 'strange' };
  }
  /** Of a kind of app the one to open: the one used last, else the first of the catalog that is there (WF-6: Edge). */
  function forKind(category: string): string | undefined {
    const book = ports.book(), all = [...map().keys()].filter(id => book.category(id) === category);
    return all.sort((a, b) => ports.used(b) - ports.used(a) || book.rank(a) - book.rank(b))[0];
  }
  /** Opens it, with these files and addresses. Resolves with what went wrong. */
  function start(entry: Installed, targets: string[], activate: boolean): Promise<string | undefined> {
    const mine = last.then(async () => {
      try {
        let going: { id: string } | undefined;
        for (const until = ports.now() + BUSY_MS; !going;) try { going = targets.length ? await ports.open(entry.id, targets, activate) : await ports.launch(entry.id, activate); } catch (error) { if (code(error) !== 'application_busy' || ports.now() > until) throw error; await ports.pause(200); }
        for (const until = ports.now() + START_MS; ports.now() < until;) {
          const { launch } = await ports.state();
          if (launch?.id !== going.id || launch.status === 'completed') return undefined;
          if (launch.status !== 'running') return launch.error ?? 'failed';
          await ports.pause(PAUSE_MS);
        }
        // It may still come: whoever waits for its window finds out.
        return undefined;
      } catch (error) { return code(error); }
    });
    last = mine;
    return mine;
  }
  return {
    load, find, forKind, start,
    /** The app with this id in the catalog, or the one the user has chosen for it. What is not there is looked for once more. */
    async run(app: string, targets: string[] = [], activate = true): Promise<string | undefined> {
      await load();
      let found = find(app);
      if (!found.entry) { await load(true); found = find(app); }
      if (!found.entry) return 'application_missing';
      const error = await start(found.entry, targets, activate);
      // It was updated since the list was made.
      if (error !== 'application_changed' && error !== 'application_missing') return error;
      await load(true); found = find(app);
      return found.entry ? start(found.entry, targets, activate) : 'application_missing';
    },
    all: (): readonly Installed[] => entries ?? [], known: () => entries !== undefined, map,
  };
}
export type Apps = ReturnType<typeof apps>;
