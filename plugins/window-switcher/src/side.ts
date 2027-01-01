// The sidebar of each display: when it slides out, stays and goes, and what it is told to show. It hangs at the left edge from top to
// bottom (WF-1), lies over the windows and never takes the keyboard from the app the user is in (R8).
//
// Every display has a window of its own, `side-1` to `side-8`, that is made when it is first needed and only hidden after that.
import type { ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { keysOf } from './data/displays.ts';
import type { SideSettings } from './data/types.ts';
import { AWAY_MS, FIRST_MS } from './defaults.ts';
import type { SideId, SideView, ToSide, Zone } from './messages.ts';

/** The width of the card, the room for its shadow at the right, and how long it slides. As in ui/side.css. */
export const WIDTH = 280, SHADOW = 24, SLIDE_MS = 160;
/** A page can only tell that the pointer has left if it ever was there. */
const CHECK_MS = 700;
export const MOST = 8;
/** `keys`: while the number key is held. `asked`: by a command. */
export type Why = 'edge' | 'trackpad' | 'pinned' | 'first' | 'keys' | 'asked';
interface Side {
  n: number; key: string; screen: ManagedScreen; open: boolean; why?: Why;
  /** Pinned, but put away for now (B5): the edge brings it back. */
  put: boolean;
  /** The page has loaded; the pointer is on it. */
  there: boolean; over: boolean;
  drawn?: string; /** Where its window was put last. */ placed?: string; stop(): void;
  /** Where its groups are, for windows that are dragged onto them. */
  zones: Zone[];
}
export interface Ports {
  screens(): Promise<ManagedScreen[]>;
  open(id: SideId, entry: string, bounds: WindowFrame): Promise<unknown>;
  hide(id: SideId): Promise<unknown>;
  post(message: ToSide): void;
  pointer(): Promise<{ x: number; y: number }>;
  /** What it shows on this display; undefined: there is nothing to show, so it does not come. */
  view(display: string, screen: ManagedScreen, why: Why): SideView | undefined;
  settings(display: string): SideSettings;
  /** A window that fills this display keeps it for itself: nothing comes over it by itself. */
  full(screen: ManagedScreen): boolean;
  /** Which displays show no sidebar now: there the edge is watched and marked. `drops`: where a window can be dropped, on the displays. */
  edges(closed: string[], drops: ({ id: string } & WindowFrame)[]): void;
  after(ms: number, run: () => void): () => void;
  failed(error: unknown): void;
  /** One went away by itself or was put away. */
  closed?(display: string): void;
}
/** `room` for the shadow at its right, where no click gets through. A pinned one has other windows right beside it, and no shadow. */
export const boundsOf = ({ visible_frame: v }: ManagedScreen, room = SHADOW): WindowFrame => ({ x: Math.round(v.x), y: Math.round(v.y), width: Math.min(WIDTH + room, Math.round(v.width)), height: Math.round(v.height) });
/** The pointer is on the card, or in the gap at the very edge. */
const covers = ({ visible_frame: v }: ManagedScreen, p: { x: number; y: number }) => p.x >= v.x - 2 && p.x < v.x + WIDTH && p.y >= v.y - 60 && p.y <= v.y + v.height + 60;

export function sidebars(ports: Ports) {
  const all = new Map<string, Side>();
  let on = false, watched = '';
  const id = (s: Side): SideId => `side-${s.n}`;
  const failed = (error: unknown) => ports.failed(error);
  function watch(): void {
    const closed = on ? [...all.values()].filter(s => !s.open).map(s => s.screen.id) : [], open = on ? [...all.values()].filter(s => s.open) : [];
    const drops = open.flatMap(s => { const { x, y } = boundsOf(s.screen); return s.zones.map(z => ({ id: `${s.n}:${z.group}`, x, y: y + z.top, width: WIDTH, height: z.height })); }).slice(0, 64), text = JSON.stringify([closed, drops]);
    if (text === watched) return;
    watched = text; ports.edges(closed, drops);
  }
  /** Draws it if there is anything new. False: there is nothing to show. */
  function draw(s: Side): boolean {
    const view = ports.view(s.key, s.screen, s.why ?? 'pinned');
    if (!view) return false;
    const text = JSON.stringify(view);
    if (text !== s.drawn) { s.drawn = text; ports.post({ to: id(s), type: 'draw', view }); }
    return true;
  }
  const put = (s: Side): Promise<unknown> => { const bounds = boundsOf(s.screen, s.why === 'pinned' ? 0 : SHADOW); s.placed = JSON.stringify(bounds); return ports.open(id(s), `ui/${id(s)}.html`, bounds); };
  /** Its window, if it is there, where it belongs now. */
  const fit = (s: Side): void => { if (s.open && s.placed !== JSON.stringify(boundsOf(s.screen, s.why === 'pinned' ? 0 : SHADOW))) void put(s).catch(failed); };
  async function open(s: Side, why: Why): Promise<void> {
    s.stop(); s.put = false;
    if (s.open) { if (s.why !== 'pinned') s.why = why; draw(s); fit(s); return; }
    s.why = why;
    // A page that is there draws it while it is still hidden; a new one asks with `hello`.
    if (!draw(s)) return;
    s.open = true; watch();
    try { await put(s); } catch (error) { s.open = false; watch(); return failed(error); }
    if (!s.open) { void ports.hide(id(s)).catch(failed); return; }
    if (s.there) ports.post({ to: id(s), type: 'in' });
    if (why === 'first' || why === 'asked') s.stop = ports.after(FIRST_MS, () => { s.why = 'edge'; void check(s); });
    else if (why === 'edge' || why === 'trackpad') s.stop = ports.after(CHECK_MS, () => void check(s));
  }
  function close(s: Side): void {
    s.stop(); s.over = false;
    if (!s.open) return;
    s.open = false; s.why = undefined;
    ports.post({ to: id(s), type: 'out' });
    s.stop = ports.after(SLIDE_MS + 20, () => { if (!s.open) void ports.hide(id(s)).catch(failed); });
    watch(); ports.closed?.(s.key);
  }
  const passing = (s: Side) => s.open && !s.over && (s.why === 'edge' || s.why === 'trackpad');
  /** Goes when the pointer is really off it. */
  async function check(s: Side): Promise<void> {
    if (!passing(s)) return;
    const pointer = await ports.pointer().catch(() => undefined);
    if (!passing(s)) return;
    if (pointer && !covers(s.screen, pointer)) close(s); else s.stop = ports.after(CHECK_MS, () => void check(s));
  }
  const stays = (s: Side) => ports.settings(s.key).pinned && !s.put && !ports.full(s.screen);
  /** Pinned ones are there, everything else as it was. */
  function settle(): void {
    for (const s of all.values()) {
      if (on && stays(s)) { if (!s.open) void open(s, 'pinned').catch(failed); else { s.stop(); s.why = 'pinned'; draw(s); fit(s); } }
      else if (s.open && (!on || s.why === 'pinned')) { if (on && s.over) { s.why = 'edge'; draw(s); fit(s); s.stop = ports.after(CHECK_MS, () => void check(s)); } else close(s); }
      else if (s.open && !draw(s)) close(s);
    }
    watch();
  }
  const at = (display: string) => all.get(display);
  return {
    /** Without it there is no sidebar at all, and no edge is watched. */
    async turn(now: boolean): Promise<void> { on = now; await this.displays(); },
    on: () => on,
    /** Displays came or went. A display keeps its window as long as it is there. */
    async displays(): Promise<void> {
      const now = keysOf(await ports.screens().catch(() => [])), there = new Set(now.map(k => k.key));
      for (const [key, s] of all) if (!there.has(key)) { close(s); all.delete(key); }
      for (const { key, screen } of now) {
        const s = all.get(key);
        if (s) { s.screen = screen; fit(s); continue; }
        const used = new Set([...all.values()].map(o => o.n)), n = Array.from({ length: MOST }, (_, i) => i + 1).find(n => !used.has(n));
        if (n) all.set(key, { n, key, screen, open: false, put: false, there: false, over: false, zones: [], stop: () => {} });
      }
      watched = '\0'; settle();
    },
    /** Something they show may have changed. */
    update: settle,
    async slide(display: string, why: Why): Promise<void> {
      const s = at(display) ?? [...all.values()].find(o => o.screen.id === display);
      if (!on || !s || (why === 'edge' && s.open)) return;
      await open(s, stays(s) && !s.put ? 'pinned' : why);
      if (ports.settings(s.key).pinned && s.open) { s.why = 'pinned'; s.stop(); fit(s); }
    },
    /** The number key was let go, or a row was chosen: goes unless it is pinned or the pointer is on it. */
    release(display: string): void { const s = at(display); if (s?.why === 'keys') { if (s.over) { s.why = 'edge'; void check(s); } else close(s); } },
    /** A window was chosen (B2). */
    chosen(): void { for (const s of all.values()) if (s.open && s.why !== 'pinned') close(s); },
    /** Put away until the edge is touched again, also when it is pinned (B5). */
    away(display: string): void { const s = at(display); if (s) { s.put = ports.settings(display).pinned; close(s); } },
    /** Drawn anew, whatever was drawn before. */
    redraw(): void { for (const s of all.values()) if (s.open) { s.drawn = undefined; draw(s); } },
    isOpen: (display: string) => !!at(display)?.open,
    /** Points that pinned ones take, for windows that are put into place. */
    pinned: () => new Map([...all.values()].filter(s => ports.settings(s.key).pinned).map(s => [s.key, WIDTH])),
    displayOf: (n: number) => [...all.values()].find(s => s.n === n)?.key,
    /** From a page: where its groups are now. */
    zones(n: number, zones: Zone[]): void { const s = [...all.values()].find(o => o.n === n); if (s) { s.zones = zones; watch(); } },
    /** A window is dragged over one of the groups, or over none any more. */
    over(n: number, group: string | null): void { const s = [...all.values()].find(o => o.n === n); if (s?.open) ports.post({ to: id(s), type: 'over', group }); },
    /** From a page: it has loaded, or the pointer came or went. */
    heard(n: number, what: 'hello' | 'enter' | 'leave'): void {
      const s = [...all.values()].find(o => o.n === n);
      if (!s) return;
      if (what === 'hello') { s.there = true; s.drawn = undefined; if (s.open && draw(s)) ports.post({ to: id(s), type: 'in' }); return; }
      // On its way out: `stop` is what hides its window now. Were it called off here, the window would stay where it is, see-through,
      // and take every click.
      if (!s.open) return;
      s.over = what === 'enter'; s.stop();
      if (what === 'enter') { if (s.why === 'first' || s.why === 'asked') s.why = 'edge'; } else if (s.open && s.why !== 'pinned' && s.why !== 'keys') s.stop = ports.after(AWAY_MS, () => void check(s));
    },
    all: () => [...all.values()].map(({ n, key, open, why, put }) => ({ n, key, open, why, put })),
  };
}
export type Sidebars = ReturnType<typeof sidebars>;
