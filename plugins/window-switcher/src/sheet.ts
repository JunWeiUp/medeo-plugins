// The dialog of Window Management: one window, for whatever the user has asked for that needs an answer, such as the name of a workspace
// (WF-3). It has the keyboard, stands over the other windows, and goes with Esc. What is in it, others say; this opens and closes it.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';
import type { SheetView, ToSheet } from './messages.ts';

/** Room around the card for its shadow, as in ui/sheet.css. */
export const ROOM = 32;
export interface Ports {
  open(bounds: WindowFrame): Promise<unknown>;
  close(): Promise<unknown>;
  post(message: ToSheet): void;
  /** What the display the user looks at has free; or the one this was on, as long as that is there. */
  area(was?: WindowFrame): Promise<WindowFrame | undefined>;
  failed(error: unknown): void;
}
/** `view`: what it shows now. `gone`: it was closed without an answer. */
export interface Sheet { width: number; view(): SheetView | undefined; gone?(): void }
export function sheets(ports: Ports) {
  let now: Sheet | undefined, there = false, height = 0, free: WindowFrame | undefined, turn = 0;
  const bounds = (f: WindowFrame): WindowFrame => {
    const w = Math.min(now!.width, f.width - 24), h = Math.min(height || 320, f.height - 24);
    return { x: Math.round(f.x + (f.width - w) / 2 - ROOM), y: Math.round(f.y + Math.max(12, (f.height - h) * 0.38) - ROOM), width: Math.round(w + 2 * ROOM), height: Math.round(h + 2 * ROOM) };
  };
  function draw(): void { const view = now?.view(); if (there && view) ports.post({ to: 'sheet', type: 'draw', view }); }
  async function close(): Promise<void> { turn++; if (!now) return; now = undefined; there = false; await ports.close().catch(ports.failed); }
  return {
    async open(sheet: Sheet): Promise<void> {
      const mine = ++turn, had = now;
      if (had) had.gone?.();
      now = sheet; height = 0;
      const area = await ports.area();
      if (mine !== turn || !area) return;
      free = area;
      if (there) draw(); else await ports.open(bounds(area)).catch(ports.failed);
    },
    close, draw,
    /** The displays have changed. The one it is on may be gone, and what it shows may want another width by now. */
    async moved(): Promise<void> {
      const mine = turn, area = now && await ports.area(free);
      if (mine !== turn || !area) return;
      free = area; await ports.open(bounds(area)).catch(ports.failed);
    },
    showing: (sheet: Sheet) => now === sheet,
    /** From the page: it has loaded, says how high its card is, or the user does not want it any more. */
    async heard(m: { type: 'hello' } | { type: 'size'; height: number } | { type: 'cancel' }): Promise<void> {
      if (m.type === 'hello') { there = true; draw(); return; }
      if (!now) return;
      if (m.type === 'cancel') { const { gone } = now; await close(); gone?.(); return; }
      if (free && Math.abs(m.height - height) > 1) { height = m.height; await ports.open(bounds(free)).catch(ports.failed); }
    },
  };
}
export type Sheets = ReturnType<typeof sheets>;
