// One line at the bottom of the display: what just happened, with at most two things to do about it. It never takes the keyboard (R8),
// goes by itself, and waits while the pointer is on it. Something new takes its place.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';
import { TOAST_ACTION_MS, TOAST_MS } from './defaults.ts';
import type { FromToast, ToToast } from './messages.ts';

/** Room around the card for its shadow, and between the card and the bottom of the display. `FADE`: as in ui/toast.css. */
export const MARGIN = 24, ABOVE = 20, FADE = 140;
export interface Action { id: string; label: string; run(): unknown }
/** `gone`: it went without any of its actions; not when something new took its place. */
export interface Said { text: string; actions?: Action[]; ms?: number; gone?(): void }
export interface Ports {
  /** Shows its window at this place, and makes it the first time. */
  open(bounds: WindowFrame): Promise<unknown>;
  hide(): Promise<unknown>;
  post(message: ToToast): void;
  /** What the display the user looks at has free of menu bar and Dock. */
  area(): Promise<WindowFrame | undefined>;
  /** Runs it later; returns what stops that. */
  after(ms: number, run: () => void): () => void;
  now(): number;
  failed(error: unknown): void;
}
/** In the middle, above the bottom. The size is the window's, with its margin. */
export const boundsOf = ({ x, y, width, height }: WindowFrame, size: { width: number; height: number }): WindowFrame => {
  const w = Math.min(Math.ceil(size.width), width), h = Math.min(Math.ceil(size.height), height);
  return { x: Math.round(x + (width - w) / 2), y: Math.round(y + height - h - ABOVE + MARGIN), width: w, height: h };
};

export function toaster(ports: Ports) {
  let n = 0, said: Said | undefined, area: WindowFrame | undefined, there = false, visible = false, stop = () => {}, until = 0, left = 0;
  const wait = (ms: number) => { stop(); left = ms; until = ports.now() + ms; stop = ports.after(ms, () => { const { gone } = said ?? {}; away(); gone?.(); }); };
  const send = () => { if (said) ports.post({ to: 'toast', type: 'say', n, text: said.text, buttons: (said.actions ?? []).slice(0, 2).map(({ id, label }) => ({ id, label })) }); };
  function away(): void {
    if (!said) return;
    said = undefined; stop();
    ports.post({ to: 'toast', type: 'out', n });
    // Not before it has faded, and not when there is something new by then.
    stop = ports.after(FADE, () => { if (!said && visible) { visible = false; void ports.hide().catch(ports.failed); } });
  }
  return {
    async say(next: Said): Promise<void> {
      stop(); said = next; const mine = ++n;
      const free = await ports.area();
      if (mine !== n) return;
      // What was there before goes all the same: nobody else would take it away now.
      if (!free) { away(); return; }
      area = free;
      // The page is made out of the way, and draws only once it has said how large it will be.
      if (there) send(); else await ports.open(boundsOf(free, { width: MARGIN * 4, height: MARGIN * 3 })).then(() => { visible = true; }, error => { said = undefined; ports.failed(error); });
    },
    away,
    showing: () => said?.text,
    /** From the page. */
    async heard(m: FromToast): Promise<void> {
      if (m.type === 'hello') { there = true; send(); return; }
      if (m.n !== n || !said || !area) return;
      const { actions = [], ms } = said;
      if (m.type === 'size') {
        await ports.open(boundsOf(area, m)).catch(ports.failed);
        visible = true;
        if (m.n !== n || !said) return;
        ports.post({ to: 'toast', type: 'in', n }); wait(ms ?? (actions.length ? TOAST_ACTION_MS : TOAST_MS));
      } else if (m.type === 'over') {
        if (m.over) { stop(); left = Math.max(0, until - ports.now()); } else wait(Math.max(left, 1500));
      } else { away(); await actions.find(a => a.id === m.id)?.run(); }
    },
  };
}
export type Toaster = ReturnType<typeof toaster>;
