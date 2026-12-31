// The window of Window Management itself: what it is and the one button that turns it on (WF-1), whose shortcuts count while Contexts
// runs (figure 7 of the additions), the permission it needs, and once it is on its settings (src/settings.ts). Nothing is read and
// nothing is watched before the user has turned it on.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';
import { CONTEXTS_QUIT_MS } from './defaults.ts';
import type { Brought, HomeStep, SettingsView, Tab, ToHome } from './messages.ts';
import type { System } from './data/types.ts';

/** For each workspace that came along, as many as are in view at once. */
const EACH = 52, IN_VIEW = 4;
/** With the title bar of the system, and room for the longest language. As a card over the windows it has its name inside, and a shadow
 * around it (`.quiet` in ui/home.css). */
export const SIZES: Record<HomeStep, { width: number; height: number }> = { intro: { width: 500, height: 350 }, device: { width: 500, height: 254 }, contexts: { width: 520, height: 510 }, grant: { width: 500, height: 280 }, settings: { width: 760, height: 588 } }, CARD = { width: 48, height: 110 };
export interface Ports {
  system(): System;
  /** Its window at this place; one that is there is moved. `quiet`: over the others, and without the keyboard. */
  open(bounds: WindowFrame, quiet: boolean): Promise<unknown>;
  close(): Promise<unknown>;
  post(message: ToHome): void;
  /** What the display the user looks at has free. */
  area(): Promise<WindowFrame | undefined>;
  /** `waiting`: it is on, but has never been able to see a window. */
  state(): 'off' | 'waiting' | 'on';
  /** Workspaces of another computer that are here already, on one where it was never on (B27). */
  brought(): Brought | undefined;
  /** Medeo can keep us running. */
  keeps(): boolean;
  granted(): Promise<boolean>;
  contexts: { runs(): Promise<boolean>; quit(): Promise<unknown> };
  /** The user wants it. `ours`: with the shortcuts; else they stay with Contexts for now. */
  begin(ours: boolean): Promise<void>;
  /** Everything it needs is there. `first`: the user has only just turned it on. `quit`: Contexts made way for it. */
  ready(first: boolean, quit: boolean): Promise<void>;
  settings(): SettingsView;
  after(ms: number, run: () => void): () => void;
  failed(error: unknown): void;
}
export function home(ports: Ports) {
  let step: HomeStep | undefined, there = false, tab: Tab | undefined, contexts: 'quitting' | 'stuck' | undefined, first = false, quit = false, quiet = false, drawn = '';
  /** What is under way: a later one ends it. */
  let turn = 0;
  function draw(again = false): void {
    if (!there || !step) return;
    const message: ToHome = step === 'settings' ? { to: 'home', type: 'settings', view: ports.settings(), ...(tab ? { tab } : {}) } : { to: 'home', type: 'step', step, system: ports.system(), keeps: ports.keeps(), ...(quiet ? { quiet: true as const } : {}), ...(contexts ? { contexts } : {}), ...(step === 'device' ? { brought: ports.brought() ?? { from: '', workspaces: [] } } : {}) }, text = JSON.stringify(message);
    tab = undefined;
    if (text === drawn && !again) return;
    drawn = text; ports.post(message);
  }
  async function go(next: HomeStep): Promise<void> {
    const mine = ++turn, area = await ports.area();
    if (mine !== turn) return;
    const width = SIZES[next].width + (quiet ? CARD.width : 0), height = SIZES[next].height + (next === 'device' ? EACH * Math.min(IN_VIEW, ports.brought()?.workspaces.length ?? 0) : 0) + (quiet ? CARD.height : 0), was = step;
    step = next; if (next !== 'contexts') contexts = undefined;
    draw();
    if (was !== next && area) { const w = Math.min(width, area.width), h = Math.min(height, area.height); await ports.open({ x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + (area.height - h) * 0.4), width: w, height: h }, quiet); }
  }
  /** What it is, or what is waiting for whoever has used it on another computer. */
  const opening = (): HomeStep => ports.brought() ? 'device' : 'intro';
  async function close(): Promise<void> { turn++; step = undefined; there = false; drawn = ''; await ports.close(); }
  async function begin(ours: boolean): Promise<void> {
    await ports.begin(ours);
    if (await ports.granted()) await finish(); else await go('grant');
  }
  async function finish(): Promise<void> { const was = { first, quit }; first = quit = false; await close(); await ports.ready(was.first, was.quit); }
  /** Asks it to quit, as its own menu would, and waits for that. */
  async function makeWay(): Promise<void> {
    const mine = ++turn;
    contexts = 'quitting'; draw();
    await ports.contexts.quit().catch(ports.failed);
    for (let waited = 0; waited < CONTEXTS_QUIT_MS; waited += 250) {
      if (!await ports.contexts.runs()) { if (mine !== turn) return; quit = true; return begin(true); }
      await new Promise<void>(done => ports.after(250, done));
      if (mine !== turn) return;
    }
    contexts = 'stuck'; draw();
  }
  return {
    /** To the front with it: as an introduction while it is off, else its settings. */
    async show(on?: Tab): Promise<void> {
      const state = ports.state(); tab = on;
      if (quiet) await close();
      quiet = false;
      // One that was closed at its title bar says nothing: it is opened like a new one, and then says that it is there.
      step = undefined;
      await go(state === 'off' ? opening() : state === 'waiting' ? 'grant' : 'settings');
    },
    /** Nobody has asked for it: what it is and what it changes is said once, without taking the keyboard from anybody. */
    async introduce(): Promise<void> { quiet = true; await go(opening()); },
    /** Contexts still runs, and the user wants the shortcuts here after all. */
    async ask(): Promise<void> { step = undefined; await go('contexts'); },
    close,
    showing: () => step,
    /** Something it shows may have changed. */
    update(): void { if (step === 'settings') draw(); },
    /** The system may have let Medeo see windows by now: it goes on by itself (WF-1). */
    async check(): Promise<void> { if (step === 'grant' && await ports.granted() && step === 'grant') await finish(); },
    async heard(m: { type: 'hello' } | { type: 'later' } | { type: 'on' } | { type: 'contexts'; ours: boolean } | { type: 'tab'; tab: Tab }): Promise<void> {
      if (m.type === 'hello') { there = true; draw(true); return; }
      if (m.type === 'later') return close();
      if (m.type === 'on') { if (step !== 'intro' && step !== 'device') return; first = true; if (await ports.contexts.runs()) await go('contexts'); else await begin(true); return; }
      if (m.type === 'contexts' && step === 'contexts' && contexts !== 'quitting') { if (m.ours) await makeWay(); else await begin(false); }
    },
    /** It was turned off. */
    async off(): Promise<void> { await go('intro'); },
  };
}
export type Home = ReturnType<typeof home>;
