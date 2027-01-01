// Going to a window, and what else can be done with one. Medeo brings exactly this window forward and checks that it did (R9); what
// went wrong is said in a line at the bottom of the display, and an app that does not answer is marked in the lists for a while.
import type { Deed } from './messages.ts';
import { code, known, type Native } from './native.ts';
import type { Item } from './panel.ts';
import type { Row } from './rows.ts';
import type { Said } from './toast.ts';

/** A switch is over long before this, unless its app hangs. */
const SWITCH_MS = 400;
/** For so long a window whose app did not answer is marked. */
const STUCK_MS = 30_000;
export interface Ports {
  native: Pick<Native, 'activate' | 'activateApp' | 'act' | 'actApp'>;
  tr(key: string, values?: Record<string, string | number>): string;
  say(said: Said): void;
  after(ms: number, run: () => void): () => void;
  /** Medeo says that an app hangs, or does so no more. */
  stuck(changed: string): void;
  /** Written into the log of the plugin: why the window in front changes (SM12). Never a title. */
  note(why: string, id: string): void;
}
export function switching(ports: Ports) {
  const stuck = new Set<string>();
  let under: Promise<void> | undefined, course = 0;
  const nameOf = (row: Pick<Row, 'name' | 'title'>) => [row.name, row.title].filter(Boolean).join(' ');
  function hang(id: string): void { stuck.add(id); ports.stuck(id); ports.after(STUCK_MS, () => { if (stuck.delete(id)) ports.stuck(id); }); }
  const wrong = (row: Row, error: unknown) => {
    const what = known(error, 'superseded', 'resource_missing', 'application_missing', 'application_busy', 'window_not_focused', 'os_permission_denied');
    if (what === 'superseded') return;
    if (what === 'application_busy') hang(row.id);
    ports.say({ text: ports.tr(`error.${what ?? 'failed'}`, { app: row.name, window: nameOf(row) }) });
  };
  return {
    stuck: stuck as ReadonlySet<string>,
    /** Counts what the user does to get to a window. Whoever waits for one gives up when it has moved on. */
    course: () => course, moved: () => ++course,
    /** Two quick taps go there and back: the second goes by the order the first one leaves behind. */
    settled: async (): Promise<void> => { if (under) await Promise.race([under, new Promise<void>(done => ports.after(SWITCH_MS, done))]); },
    /** Resolves with whether the window is in front now. */
    async go(row: Row, why: string): Promise<boolean> {
      course++; ports.note(why, row.id);
      const job = row.state === 'bare' || !row.window ? ports.native.activateApp(row.icon) : ports.native.activate(row.id);
      const over = under = job.then(() => {}, () => {}).then(() => { if (under === over) under = undefined; });
      try { await job; if (stuck.delete(row.id)) ports.stuck(row.id); return true; } catch (error) { console.warn('switch', code(error)); wrong(row, error); return false; }
    },
    /** `asks`: the app wants to know something first, such as whether to save, and has come forward with it (add. 3.2). */
    async act(row: Item, deed: Deed): Promise<{ done: number; asks: boolean }> {
      const windows = row.box ?? (row.window ? [row] : []), apps = [...new Set((row.box ?? [row]).map(r => r.icon))];
      try {
        const results = deed === 'close' || deed === 'minimize' ? windows.length ? await ports.native.act(deed, windows.map(r => r.id)) : [] : await ports.native.actApp(deed, apps);
        const failed = results.find(r => r.error && r.error !== 'resource_missing' && r.error !== 'application_missing');
        if (failed) {
          const which = (row.box ?? [row]).find(r => r.id === failed.id || r.icon === failed.id) ?? row, what = known(failed.error, 'window_not_closed', 'application_busy', 'window_elevated', 'not_supported', 'os_permission_denied');
          if (what === 'application_busy') hang(which.id);
          ports.say({ text: ports.tr(`error.${what ?? 'act'}`, { app: which.name, window: nameOf(which) }) });
        }
        return { done: results.filter(r => r.done).length, asks: results.some(r => r.asks) };
      } catch (error) { console.warn(deed, code(error)); ports.say({ text: ports.tr(`error.${known(error, 'os_permission_denied') ?? 'act'}`, { app: row.name, window: nameOf(row) }) }); return { done: 0, asks: false }; }
    },
  };
}
export type Switching = ReturnType<typeof switching>;
