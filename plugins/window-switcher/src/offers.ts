// The apps of this computer to choose from: those that run, and those that are installed. For a group that is to take one more, and for an app
// there is none of on this system.
import type { Apps } from './apps.ts';
import type { Book } from './data/catalog.ts';
import { register } from './data/catalog.ts';
import type { AppSetting } from './data/types.ts';
import { INSTALLED } from './desk.ts';
import { compare, findApps } from './find.ts';
import type { Row } from './rows.ts';

export interface Offer { id: string; name: string; icon: string }
export interface Ports {
  book(): Book; locale(): string; installed: Pick<Apps, 'load' | 'map'>;
  /** Every window as it is listed, also of apps that are not shown, and the apps without one. */
  all(): { rows: Row[]; bare: Row[] };
  /** When a window of it was last seen here. */
  used(app: string): number;
}
export function offers(ports: Ports) {
  const running = () => { const { rows, bare } = ports.all(); return new Map([...bare, ...rows].map(r => [r.app, r])); };
  return {
    /** Those that fit these letters, the best first; without any all of them, the one used last first. */
    async find(text: string): Promise<Offer[]> {
      await ports.installed.load();
      const book = ports.book(), open = running(), there = ports.installed.map();
      const pool = [...new Set([...open.keys(), ...there.keys()])].map(id => { const row = open.get(id), entry = there.get(id), name = book.label(id, ports.locale(), row?.name ?? entry?.title); return { id, icon: row?.icon ?? (entry ? INSTALLED + entry.id : ''), name, title: '', also: book.names(id, entry?.title).filter(n => n !== name) }; });
      const found = text.trim() ? findApps(pool, text) : pool.map(p => ({ p, used: open.has(p.id) ? Infinity : ports.used(p.id) })).sort((a, b) => (a.used === b.used ? 0 : b.used - a.used) || compare(a.p.name, b.p.name)).map(o => o.p);
      return found.map(({ id, name, icon }) => ({ id, name, icon }));
    },
    /** One the catalog does not have is written down by its name, so that it is the same one on the other computers. */
    known(apps: AppSetting[], app: string): AppSetting[] {
      const book = ports.book(), row = book.app(app) ? undefined : running().get(app), entry = book.app(app) ? undefined : ports.installed.map().get(app), it = row ? { name: row.window?.application || row.name, id: row.icon } : entry && { name: entry.title, id: entry.application_id ?? entry.bundle_id };
      return it ? register(apps, book, it).settings : apps;
    },
  };
}
export type Offers = ReturnType<typeof offers>;
