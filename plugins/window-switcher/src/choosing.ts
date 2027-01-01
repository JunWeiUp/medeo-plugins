// Which app is used here in place of one there is none of for this system (B30, figure 12 of the additions). The user says so once, and it counts on
// every computer with this system; on the other system the app itself is still meant.
import type { Book } from './data/catalog.ts';
import { setApp, settingOf } from './data/catalog.ts';
import type { Shared, System } from './data/types.ts';
import type { SheetView } from './messages.ts';
import type { Offer, Offers } from './offers.ts';
import type { Sheet, Sheets } from './sheet.ts';

/** As many are offered of the others before anybody types. */
const OTHERS = 30;
export interface Ports {
  book(): Book; system(): System; locale(): string; sheets: Sheets; offers: Offers;
  shared(): Shared; change(make: (shared: Shared) => Partial<Shared>): Promise<unknown>;
  /** These are drawn: their icons are fetched where they are not there yet. */
  icons(ids: string[]): void;
  failed(error: unknown): void;
}
export function choosing(ports: Ports) {
  let app = '', then: (app: string | undefined) => unknown = () => {}, found: Offer[] = [], query = '', turn = 0;
  const view = (): SheetView => {
    const book = ports.book(), kind = book.category(app), same = kind ? found.filter(o => book.category(o.id) === kind) : [], others = found.filter(o => !same.includes(o)).slice(0, OTHERS), now = settingOf(ports.shared().apps, app).instead?.[ports.system()];
    return { kind: 'choose', app: book.label(app, ports.locale()), system: ports.system(), query, ...(kind ? { of: book.kindName(kind, ports.locale()) } : {}), same, others, ...(now ? { now } : {}) };
  };
  const sheet: Sheet = { width: 420, view };
  async function look(text: string): Promise<boolean> {
    const mine = ++turn, all = (await ports.offers.find(text)).filter(o => o.id !== app);
    if (mine !== turn) return false;
    query = text; found = all; ports.icons(found.slice(0, OTHERS).map(o => o.icon).filter(Boolean));
    return true;
  }
  return {
    /** `done`: with the one that is used from now on, or without one where nothing is. Not when the user has not decided. */
    async open(id: string, done: (app: string | undefined) => unknown): Promise<void> { app = id; then = done; if (await look('')) await ports.sheets.open(sheet); },
    async seek(text: string): Promise<void> { if (ports.sheets.showing(sheet) && await look(text)) ports.sheets.draw(); },
    /** Empty: nothing is used in its place here, and nobody asks again (add. 12.4). */
    async use(id: string): Promise<void> {
      if (!ports.sheets.showing(sheet) || (id && !found.some(o => o.id === id))) return;
      const what = app, next = then;
      await ports.sheets.close();
      await ports.change(shared => { const apps = id ? ports.offers.known(shared.apps, id) : shared.apps; return { apps: setApp(apps, what, { instead: { ...settingOf(apps, what).instead, [ports.system()]: id } }) }; });
      await next(id || undefined);
    },
  };
}
export type Choosing = ReturnType<typeof choosing>;
