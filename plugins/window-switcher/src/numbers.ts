// Going to a window by its number: ⌥ is held, the rows of the sidebar say their numbers, one or two digits are typed, and letting ⌥ go
// switches (B14). Typed right away it works without the sidebar coming out at all (add. 2.2).
import { HOLD_NUMBERS_MS } from './defaults.ts';
import type { Why } from './side.ts';

export interface Ports {
  /** Whose numbers they are: of the display the window in use is on (add. 1.4). */
  display(): string | undefined;
  /** By row. */
  numbers(display: string): ReadonlyMap<string, string>;
  side: { isOpen(display: string): boolean; slide(display: string, why: Why): Promise<void>; release(display: string): void };
  go(id: string): void;
  draw(): void;
  after(ms: number, run: () => void): () => void;
  failed(error: unknown): void;
}
export function numbers(ports: Ports) {
  /** `numbers`: as they were when the key went down. A window that closes meanwhile must not give its number to the next one (R9). */
  let now: { display: string; numbers: ReadonlyMap<string, string>; digits: string; shown: boolean; typing: boolean; stop(): void } | undefined;
  function begin() { const display = now ? undefined : ports.display(); if (display !== undefined) now = { display, numbers: ports.numbers(display), digits: '', shown: false, typing: false, stop: () => {} }; return now; }
  function done(): void { const was = now; if (!was) return; was.stop(); now = undefined; if (was.shown) { ports.side.release(was.display); ports.draw(); } }
  function show(): void { const n = now; if (!n || n.shown) return; n.shown = true; void ports.side.slide(n.display, 'keys').then(() => ports.draw()).catch(ports.failed); }
  return {
    /** The key has been held for `held` and nothing else happened. A sidebar that is there shows its numbers at once; one that is not
     * comes a little later. */
    alone(on: boolean, held = 0): void {
      if (!on) { if (!now?.typing) done(); return; }
      const n = begin();
      if (!n || n.shown) return;
      if (ports.side.isOpen(n.display) || held >= HOLD_NUMBERS_MS) show(); else { n.stop(); n.stop = ports.after(HOLD_NUMBERS_MS - held, show); }
    },
    /** Who hesitates after a digit sees what it means. */
    start(digit: string): void { const n = begin(); if (!n) return; n.stop(); n.typing = true; n.digits = digit; if (n.shown) ports.draw(); else n.stop = ports.after(HOLD_NUMBERS_MS, show); },
    key(key: string): void {
      const n = now;
      if (!n?.typing) return;
      if (/^\d$/.test(key) && n.digits.length < 2) n.digits += key; else if (key === 'Backspace') n.digits = n.digits.slice(0, -1); else return;
      if (n.shown) ports.draw();
    },
    /** A number nobody has does nothing, and so does ending it otherwise. */
    end(by: string): void {
      const n = now;
      if (!n) return;
      const id = (by === 'release' || by === 'enter') && n.digits ? [...n.numbers].find(([, number]) => number === n.digits)?.[0] : undefined;
      n.typing = false; done();
      if (id) ports.go(id);
    },
    /** The user has put the rows into another order while the key is held: the numbers go along (B6). */
    again(): void { if (now) now.numbers = ports.numbers(now.display); },
    /** What the sidebar of this display has to show of it. */
    on: (display: string): { typed: string; numbers: ReadonlyMap<string, string> } | undefined => now?.shown && now.display === display ? { typed: now.digits, numbers: now.numbers } : undefined,
  };
}
export type Numbers = ReturnType<typeof numbers>;
