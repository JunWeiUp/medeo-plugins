// The window of the panel at the bottom right (WF-4): it comes while a workspace is launched, is as high as what it lists, and never takes
// the keyboard (R8). What is in it says src/launch.ts.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';
import type { LaunchView, ToLaunch } from './messages.ts';

/** The card, the room around it for its shadow, and between it and the edges of the display. As in ui/launch.css. */
export const WIDTH = 440, ROOM = 24, EDGE = 14;
export interface Ports {
  open(bounds: WindowFrame): Promise<unknown>;
  close(): Promise<unknown>;
  post(message: ToLaunch): void;
  /** What the display the user looks at has free; or the one this was on, as long as that is there. */
  area(was?: WindowFrame): Promise<WindowFrame | undefined>;
  failed(error: unknown): void;
}
export function launchpad(ports: Ports) {
  let view: LaunchView | undefined, there = false, open = false, area: WindowFrame | undefined, height = 0, turn = 0, told = '';
  const bounds = (f: WindowFrame): WindowFrame => { const w = Math.min(WIDTH, f.width - 2 * EDGE), h = Math.min(height || 160, f.height - 2 * EDGE); return { x: Math.round(f.x + f.width - w - EDGE - ROOM), y: Math.round(f.y + f.height - h - EDGE - ROOM), width: Math.round(w + 2 * ROOM), height: Math.round(h + 2 * ROOM) }; };
  const post = () => { const text = JSON.stringify(view); if (there && view && text !== told) { told = text; ports.post({ to: 'launch', type: 'draw', view }); } };
  return {
    /** Undefined: it goes. */
    async draw(next: LaunchView | undefined): Promise<void> {
      const mine = ++turn; view = next;
      if (!next) { if (open) { open = there = false; height = 0; await ports.close().catch(ports.failed); } return; }
      if (open) return post();
      open = true; area = await ports.area();
      if (mine !== turn && !view) return;
      if (!area) { open = false; return; }
      await ports.open(bounds(area)).catch(error => { open = false; ports.failed(error); });
    },
    /** The displays have changed, and the one it is on may be gone: what is left to do has to stay in reach. */
    async moved(): Promise<void> {
      const next = open && area ? await ports.area(area) : undefined;
      if (!next || !open) return;
      area = next; await ports.open(bounds(area)).catch(ports.failed);
    },
    async heard(m: { type: 'hello' } | { type: 'size'; height: number }): Promise<void> {
      if (m.type === 'hello') { there = true; told = ''; post(); return; }
      if (open && area && Math.abs(m.height - height) > 1) { height = m.height; await ports.open(bounds(area)).catch(ports.failed); }
    },
  };
}
export type Launchpad = ReturnType<typeof launchpad>;
