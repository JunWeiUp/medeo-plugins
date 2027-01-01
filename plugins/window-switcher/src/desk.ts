// What Medeo tells of windows, apps and displays, kept until it says that something has changed: asking again costs nothing then.
import type { Able, App, ManagedScreen, Native, Window, Windows } from './native.ts';

/** Icons of apps that are installed and do not run go by the id Medeo lists them under, with this in front. */
export const INSTALLED = 'at:';
export const NOBODY: Windows = { state: 'starting', revision: 0, windows: [] };
/** Badges are read by Medeo for ten seconds after they were asked for. */
const BADGES_MS = 8000;
export function desk(native: Native, able: () => Able, now: () => number, pause: (ms: number) => Promise<void>) {
  /** The window in use was somewhere else a moment ago: the user is moving it. */
  let moving = 0;
  let windows: Promise<Windows> | undefined, apps: Promise<App[]> | undefined, screens: Promise<ManagedScreen[]> | undefined, last: Windows = NOBODY, lastApps: App[] = [], lastScreens: ManagedScreen[] = [], asked = 0;
  const icons = new Map<string, string>();
  /** The answer, or the question still under way: two who ask at once get the same. One that failed is asked again. */
  const once = <T>(job: Promise<T>, forget: () => void): Promise<T> => { job.catch(forget); return job; };
  return {
    windows(): Promise<Windows> {
      if (windows) return windows;
      const job: Promise<Windows> = windows = once(native.windows(), () => { if (windows === job) windows = undefined; });
      void job.then(w => {
        const front = w.windows.find(o => o.focused), was = front && last.windows.find(o => o.id === front.id);
        if (was?.focused && (was.frame.x !== front!.frame.x || was.frame.y !== front!.frame.y)) moving = now();
        last = w; if (w.state !== 'ready' && windows === job) windows = undefined;
      }, () => {});
      return job;
    },
    /** `badges`: what the icons in the Dock say is about to be shown. */
    apps(badges = false): Promise<App[]> {
      if (!able().apps) return Promise.resolve([]);
      const due = badges && now() - asked > BADGES_MS;
      if (apps && !due) return apps;
      if (badges) asked = now();
      const job: Promise<App[]> = apps = once(native.apps(badges), () => { if (apps === job) apps = undefined; });
      void job.then(a => { lastApps = a; }, () => {});
      return job;
    },
    screens(): Promise<ManagedScreen[]> {
      if (screens) return screens;
      const job: Promise<ManagedScreen[]> = screens = once(native.screens(), () => { if (screens === job) screens = undefined; });
      void job.then(s => { lastScreens = s; }, () => {});
      return job;
    },
    /** The last answers, for what cannot wait. */
    now: (): { windows: Window[]; state: Windows['state']; apps: App[]; screens: ManagedScreen[] } => ({ windows: last.windows, state: last.state, apps: lastApps, screens: lastScreens }),
    /** Within the last moments. */
    dragging: (): boolean => now() - moving < 400,
    windowsChanged(): void { windows = undefined; apps = undefined; },
    screensChanged(): void { screens = undefined; },
    icons: icons as ReadonlyMap<string, string>,
    /** Fetches the icons of these apps that are not there yet; resolves with the new ones. */
    async fetchIcons(ids: readonly string[]): Promise<Record<string, string>> {
      const news: Record<string, string> = {};
      for (let missing = [...new Set(ids)].filter(id => id && !id.startsWith(INSTALLED) && !icons.has(id)); missing.length;) {
        const got = await native.icons(missing.slice(0, 64));
        for (const [id, png] of Object.entries(got)) if (png) { news[id] = `data:image/png;base64,${png}`; icons.set(id, news[id]); }
        if (!Object.keys(got).length) break;
        missing = missing.filter(id => !(id in got));
      }
      const own = [...new Set(ids)].filter(id => id.startsWith(INSTALLED) && !icons.has(id)).map(id => id.slice(INSTALLED.length));
      // Medeo draws them a few at a time, and says how many it is still at.
      for (let at = 0; at < own.length; at += 24) for (let tries = 0, left = own.slice(at, at + 24); left.length && tries < 20; tries++) {
        const { icons: got, pending } = await native.appIcons(left);
        for (const [id, url] of Object.entries(got)) { const key = INSTALLED + id; if (url) { news[key] = url; icons.set(key, url); } }
        left = left.filter(id => !(id in got));
        if (!pending) break;
        if (left.length) await pause(100);
      }
      return news;
    },
  };
}
export type Desk = ReturnType<typeof desk>;
