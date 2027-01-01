// The panel in the middle of the display: ⌘Tab, ⌘`, a switcher of one's own, the search, and typing while a key is held. It is one
// thing with five ways in (R10): the same windows, the same search, the same keys. This decides what is listed, what is chosen, and
// when it comes and goes; the page only draws (src/pages/panel.ts).
//
// It is on the display the pointer is on, and nowhere else (the user, 2026-12-31; B11 had it on every one). It has the keyboard when
// there is a field to type into. While a key is held down Medeo reports what is typed, and no window of ours needs the keyboard at all.
import type { ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { LEARN_LETTERS, QUICK_MS, STAYS_AFTER_TYPING } from './defaults.ts';
import type { Deed, PanelId, PanelKind, PanelView, ToPanel } from './messages.ts';
import type { Row } from './rows.ts';

/** The card, its rows, and the room around it for the shadow. As in ui/windows.css. */
export const PANEL = { width: 640, row: 40, head: 52, foot: 34, rows: 11, margin: 24, room: 32 };
export const MOST = 8;
/** One line: a window, an app without one, or a whole container found by its name. */
export interface Item extends Row { box?: readonly Row[] }
export interface Listing { pool: Item[]; /** Where the choice begins. */ at: number; name?: string; only?: string; /** What it was limited to when it opened: it stays so. */ app?: string; custom?: string }
interface Session {
  n: number; kind: PanelKind; list: Listing; items: Item[]; query: string; at: number; taught?: string;
  field: boolean; shown: boolean; over: boolean; stop(): void;
  /** W, Q, M or H is down: typed when it is let go soon, else it acts on the row that was chosen when it went down (add. 3.1). */
  down?: { key: string; id: string; deed: Deed; done: boolean };
  sure?: { deed: Deed; id: string };
}
export interface Ports {
  displays(): Promise<{ all: { key: string; screen: ManagedScreen }[]; /** The one the user looks at. */ here: string }>;
  open(id: PanelId, entry: string, bounds: WindowFrame, focusable: boolean): Promise<unknown>;
  hide(id: PanelId): Promise<unknown>;
  post(message: ToPanel): void;
  /** What there is to choose from; undefined: nothing to switch to. `of`: which switcher, or the app that was in use when it opened.
   * `again`: it is open, and shows even a single one. */
  list(kind: PanelKind, of?: { custom?: string; app?: string; again?: boolean }): Promise<Listing | undefined>;
  deeds(): Deed[];
  find(pool: readonly Item[], query: string, kind: PanelKind): { items: Item[]; taught?: string };
  view(session: { n: number; kind: PanelKind; list: Listing; items: readonly Item[]; query: string; at: number; taught?: string; field: boolean; holding?: Deed; sure?: PanelView['sure'] }): Omit<PanelView, 'here'>;
  go(item: Item, how: PanelKind): Promise<void>;
  /** Resolves with false when the user has to see something else now, such as a question of the app. */
  act(item: Item, deed: Deed): Promise<boolean>;
  learn(query: string, item: Item): void;
  /** A Latin keyboard while the user types into the field, and his own again after it. */
  latin(on: boolean): Promise<unknown>;
  after(ms: number, run: () => void): () => void;
  failed(error: unknown): void;
}
export const DEEDS: Record<string, Deed> = { w: 'close', q: 'quit', m: 'minimize', h: 'hide' };
/** In the middle, a little above it. It is as high as its rows need when it opens; later only the card in it becomes smaller. */
export function boundsOf({ visible_frame: v }: ManagedScreen, rows: number): WindowFrame {
  const { width, row, head, foot, margin, room } = PANEL, w = Math.min(width, v.width - 2 * margin), h = Math.min(head + Math.min(Math.max(rows, 1), PANEL.rows) * row + 2 * foot + 12, v.height - 2 * margin);
  return { x: Math.round(v.x + (v.width - w) / 2 - room), y: Math.round(v.y + (v.height - h) * 0.4 - room), width: Math.round(w + 2 * room), height: Math.round(h + 2 * room) };
}
const wrap = (i: number, count: number) => count ? ((i % count) + count) % count : 0;

export function panels(ports: Ports) {
  let now: Session | undefined, count = 0, latin = false;
  /** The page of each display it was on, and the pages that are on screen, or (`false`) on their way there. */
  const numbers = new Map<string, number>(), up = new Map<number, boolean>();
  let here = '', work: Promise<unknown> = Promise.resolve();
  const id = (n: number): PanelId => `panel-${n}`, failed = (error: unknown) => ports.failed(error);
  /** What happens one after the other: letters typed while the list is still being read must find it. */
  const inTurn = (job: () => unknown): Promise<unknown> => work = work.then(job).catch(failed);

  const messageOf = (s: Session): PanelView => {
    const sure = s.sure && s.items.find(i => i.id === s.sure!.id);
    return ports.view({ n: s.n, kind: s.kind, list: s.list, items: s.items, query: s.query, at: s.at, field: s.field, ...(s.taught ? { taught: s.taught } : {}), ...(s.down && !s.down.done ? { holding: s.down.deed } : {}), ...(sure ? { sure: { deed: s.sure!.deed, name: sure.name, count: sure.box?.length ?? 1 } } : {}) });
  };
  /** `page`: this one has asked. */
  const draw = (s: Session, page = numbers.get(here)) => { if (page !== undefined && page === numbers.get(here)) ports.post({ to: id(page), type: 'draw', view: messageOf(s) }); };
  const mark = (s: Session) => { if (s.shown) for (const n of up.keys()) ports.post({ to: id(n), type: 'at', n: s.n, at: s.at, ...(s.down && !s.down.done ? { holding: s.down.deed } : {}) }); };
  const keyboard = (on: boolean) => { if (latin === on) return; latin = on; void ports.latin(on).catch(failed); };

  /** Off the screen with every page but this one. */
  function down(but?: number): void { for (const [n, there] of up) if (n !== but) { up.delete(n); if (there) { ports.post({ to: id(n), type: 'out' }); void ports.hide(id(n)).catch(failed); } } }
  async function bring(n: number, screen: ManagedScreen, s: Session): Promise<void> {
    up.set(n, up.get(n) ?? false);
    try { await ports.open(id(n), `ui/${id(n)}.html`, boundsOf(screen, s.list.pool.length), s.field); } catch (error) { up.delete(n); throw error; }
    // Nobody wants it by now. Whoever has asked for it again meanwhile keeps it.
    if (up.has(n)) up.set(n, true); else void ports.hide(id(n)).catch(failed);
  }
  async function show(s: Session): Promise<void> {
    if (now !== s || s.shown) return;
    s.shown = true;
    const { all, here: at } = await ports.displays(), screen = all.find(d => d.key === at)?.screen;
    if (now !== s || !screen) return;
    here = at;
    for (const key of [...numbers.keys()]) if (!all.some(d => d.key === key)) numbers.delete(key);
    const n = numbers.get(here) ?? Array.from({ length: MOST }, (_, i) => i + 1).find(n => ![...numbers.values()].includes(n)) ?? 1;
    numbers.set(here, n);
    // A page that is there draws it while it is still hidden; a new one asks with `hello`.
    draw(s); down(n);
    await bring(n, screen, s);
    if (now === s && s.field) keyboard(true);
  }
  function close(): void {
    const s = now;
    if (!s) return;
    now = undefined; s.stop(); s.over = true;
    down(); keyboard(false);
  }
  /** What is found for what was typed; the first of it is chosen. Without anything typed it is the list as it opened. */
  function look(s: Session): void {
    if (!s.query.trim()) { s.items = s.list.pool; s.taught = undefined; s.at = s.list.at; return; }
    const { items, taught } = ports.find(s.list.pool, s.query, s.kind);
    s.items = items; s.taught = taught; s.at = 0;
  }
  function type(s: Session, query: string): void { s.query = query.slice(0, 200); s.sure = undefined; look(s); if (s.shown) draw(s); }
  function step(s: Session, by: number): void { s.sure = undefined; s.at = wrap(s.at + by, s.items.length); mark(s); }
  async function choose(s: Session, item: Item | undefined): Promise<void> {
    if (now !== s) return;
    const { query, items } = s;
    close();
    if (!item) return;
    // Letters that did not lead there by themselves are remembered (B13). Not for a whole container, which goes by its name.
    if (query.trim() && [...query.replace(/\s+/g, '')].length <= LEARN_LETTERS && items[0] !== item && !item.box) ports.learn(query, item);
    await ports.go(item, s.kind);
  }
  async function perform(s: Session, item: Item | undefined, deed: Deed): Promise<void> {
    if (!item) return;
    // All windows of a container at once: only when it is asked for twice.
    if (item.box && item.box.length > 1 && !(s.sure?.id === item.id && s.sure.deed === deed)) { s.sure = { deed, id: item.id }; draw(s); return; }
    s.sure = undefined;
    if (!await ports.act(item, deed) && now === s) close();
  }
  /** The keys that were held are let go, and something was typed: the list stays, with a field that has the keyboard (the user,
   * 2026-12-30). Return switches then. */
  async function stay(s: Session): Promise<void> {
    s.field = true; s.stop();
    if (s.shown) { const { all } = await ports.displays(), at = all.find(d => d.key === here), n = numbers.get(here); draw(s); if (now === s && at && n) await bring(n, at.screen, s); if (now === s) keyboard(true); }
    else await show(s);
  }

  return {
    /** Which way it is open, if it is. */
    kind: () => now?.kind,
    close,
    /** Opens one. `key`: what was typed first, while the key is held. */
    start: (kind: PanelKind, { custom, back = false, key = '' }: { custom?: string; back?: boolean; key?: string } = {}) => inTurn(async () => {
      close();
      const s: Session = { n: ++count, kind, list: { pool: [], at: 0 }, items: [], query: '', at: 0, field: kind === 'find', shown: false, over: false, stop: () => {} };
      now = s;
      const list = await ports.list(kind, custom ? { custom } : {});
      if (now !== s) return;
      if (!list) { now = undefined; return; }
      s.list = list; s.items = list.pool; s.at = back ? list.pool.length - 1 : list.at;
      if (key) { s.query = key; look(s); }
      // Tapped and let go: it switches without a panel flashing by (B7, SM7).
      if (kind === 'find') await show(s); else s.stop = ports.after(QUICK_MS, () => void show(s).catch(failed));
    }),
    /** A key went down while others are held. */
    key: (key: string, { shift = false, repeat = false } = {}) => inTurn(async () => {
      const s = now;
      if (!s || s.field) return;
      // Holding ⌘Tab or ⌘` stays on the current row; only a fresh tap moves on (the user, 2026-12-31).
      const next = key === 'Tab' || (key === '`' && s.kind !== 'hold' && !s.query);
      if (next && repeat) return;
      if (s.down && s.down.key !== key) { const { key: typed, done } = s.down; s.down = undefined; if (!done) type(s, s.query + typed); }
      if (next) return step(s, shift ? -1 : 1);
      if (key === 'Down' || key === 'Right') return step(s, 1);
      if (key === 'Up' || key === 'Left') return step(s, -1);
      if (key === 'Home' || key === 'End') { s.at = key === 'Home' ? 0 : Math.max(0, s.items.length - 1); return mark(s); }
      if (key === 'Backspace') return type(s, [...s.query].slice(0, -1).join(''));
      if (repeat) return;
      if (key === 'Space') { if (s.query) type(s, `${s.query} `); return; }
      if ([...key].length !== 1) return;
      const deed = s.kind === 'hold' ? undefined : DEEDS[key], chosen = s.items[s.at];
      if (deed && chosen && ports.deeds().includes(deed)) { s.down = { key, deed, id: chosen.id, done: false }; return mark(s); }
      type(s, s.query + key);
    }),
    /** It has been down for half a second, as Medeo measures it: that is no typing (add. 3.1). */
    held: (key: string) => inTurn(async () => {
      const s = now;
      if (!s?.down || s.down.key !== key || s.down.done) return;
      s.down.done = true; mark(s);
      await perform(s, s.items.find(i => i.id === s.down!.id) ?? s.list.pool.find(i => i.id === s.down!.id), s.down.deed);
    }),
    up: (key: string) => inTurn(() => { const s = now; if (!s?.down || s.down.key !== key) return; const { done } = s.down; s.down = undefined; if (!done) type(s, s.query + key); else mark(s); }),
    /** The keys were let go, or something ended it. */
    end: (by: 'release' | 'escape' | 'enter' | 'blocked') => inTurn(async () => {
      const s = now;
      if (!s || s.field) return;
      if (s.down && !s.down.done) { s.query += s.down.key; look(s); }
      s.down = undefined;
      if (by === 'escape' || by === 'blocked') return close();
      if (by === 'release' && s.query && s.kind !== 'hold' && STAYS_AFTER_TYPING) return stay(s);
      await choose(s, s.items[s.at]);
    }),
    /** The windows changed: those that are gone leave the list, and the next one is chosen instead (B8). New ones come last. */
    refresh: () => inTurn(async () => {
      const s = now;
      if (!s) return;
      const list = await ports.list(s.kind, { custom: s.list.custom, app: s.list.app, again: true });
      if (now !== s || !list) return;
      const chosen = s.items[s.at]?.id, next = new Map(list.pool.map(i => [i.id, i])), old = s.list.pool.filter(i => next.has(i.id)).map(i => next.get(i.id)!), known = new Set(old.map(i => i.id));
      s.list = { ...s.list, pool: [...old, ...list.pool.filter(i => !known.has(i.id))] };
      const at = s.at;
      if (s.query.trim()) { const found = ports.find(s.list.pool, s.query, s.kind); s.items = found.items; s.taught = found.taught; } else s.items = s.list.pool;
      const still = s.items.findIndex(i => i.id === chosen);
      s.at = still >= 0 ? still : Math.min(at, Math.max(0, s.items.length - 1));
      if (s.shown) draw(s);
    }),
    /** From a page. */
    heard: (page: number, m: { type: 'hello' } | { type: 'query'; text: string } | { type: 'step'; by: number } | { type: 'commit' } | { type: 'cancel' } | { type: 'pick'; id: string } | { type: 'do'; deed: Deed } | { type: 'blur' }) => inTurn(async () => {
      const s = now;
      if (m.type === 'hello') { if (s?.shown) draw(s, page); return; }
      if (!s) return;
      switch (m.type) {
        case 'query': type(s, m.text); break;
        case 'step': step(s, m.by); break;
        case 'commit': await choose(s, s.items[s.at]); break;
        case 'pick': await choose(s, s.items.find(i => i.id === m.id)); break;
        case 'do': await perform(s, s.items[s.at], m.deed); break;
        case 'blur': if (s.field && page === numbers.get(here)) close(); break;
        case 'cancel': close(); break;
      }
    }),
    redraw(): void { if (now?.shown) draw(now); },
    idle: () => work,
  };
}
export type Panels = ReturnType<typeof panels>;
