// Where the groups of a workspace are on the displays there are (feature 30, WF-6): shown before a workspace is launched here for the first
// time, and whenever the user wants to change it. What they set is of this computer and of this set of displays only (R4). The page
// draws and changes it (src/pages/layout.ts); this says what there is to start from, and what becomes of it.
import type { Recognizer } from './data/bindings.ts';
import * as displays from './data/displays.ts';
import { alike, samePlace, type Regions } from './data/layout.ts';
import { LIMITS } from './data/parse.ts';
import type { Device, DisplayConfiguration, Displays, Part, Workspace } from './data/types.ts';
import * as ws from './data/workspaces.ts';
import type { Keeper } from './keeper.ts';
import type { LayoutView } from './messages.ts';
import type { ManagedScreen, Windows } from './native.ts';
import type { Sheet, Sheets } from './sheet.ts';
import { tidy } from './text.ts';

export interface Ports {
  keep(): Keeper; windows(): Recognizer; read(): Promise<Windows>; screens(): Promise<ManagedScreen[]>;
  spaces(): Workspace[]; displays(): Displays; put(next: Displays): Promise<unknown>;
  sheets: Sheets; nameOf: displays.Naming; now(): number;
  /** The other computers of the account, and their sets of displays. */
  others(): { device: Device; configurations: DisplayConfiguration[] }[];
  /** The user has agreed to have it laid out here. */
  agreed(workspace: string): Promise<unknown>;
  /** Its windows go to where they belong now. `back`: how the layout was before. */
  arrange(workspace: string, back: Displays): Promise<void>;
}
interface State { space: Workspace; screens: ManagedScreen[]; regions: Regions; suggested: Regions; now?: { regions: Regions; parts: Map<string, { container: string; area?: Part }> }; next?: (() => unknown) | undefined }

export function layouts(ports: Ports) {
  let state: State | undefined;
  /** How this workspace is on other computers: the one used last first, and of each only the sets of displays that have a layout for it. */
  function others(space: Workspace): NonNullable<LayoutView['others']> {
    return [...ports.others()].sort((a, b) => b.device.seen - a.device.seen).flatMap(({ device, configurations }) => {
      const sets = [...configurations].sort((a, b) => b.used - a.used).flatMap(c => { const it = displays.elsewhere(c, space.id); return it && space.containers.some(b => it.regions[b.id]) ? [{ id: `${device.id}-${c.id}`, name: c.name, used: c.used, ...it }] : []; });
      return sets.length ? [{ device: device.name, sets }] : [];
    });
  }
  const view = (): LayoutView | undefined => {
    if (!state) return undefined;
    const { space, screens, regions, suggested, now, next } = state, all = ports.displays(), set = displays.current(all, screens), away = others(space);
    return {
      kind: 'layout', space: space.id, name: space.name, ...(next ? { first: true as const } : {}), boxes: space.containers.map(({ id, name, priority }) => ({ id, name, priority })), shapes: displays.shapesOf(screens), regions, suggested,
      set: set?.name || ports.nameOf(screens), ...(now && !alike(now.regions, regions, space.containers) ? { now: now.regions } : {}), ...(away.length ? { others: away } : {}),
    };
  };
  // Three displays side by side want some room, or half of one is too narrow for a name.
  const sheet: Sheet = { get width() { return (state?.screens.length ?? 0) > 2 ? 900 : 700; }, view };
  /** What there is on these displays. A group without a place has none in it, unless there is no layout at all. */
  async function look(space: Workspace): Promise<State> {
    const [{ windows: list }, screens] = await Promise.all([ports.read(), ports.screens()]), keep = ports.keep(), { regions } = displays.regionsFor(ports.displays(), screens, space, true), now = await keep.present(space, list), seen = space.containers.some(c => list.some(w => now.parts.has(w.id)) && now.regions[c.id]);
    return { space, screens, regions, suggested: displays.suggestion(ports.displays(), screens, space), ...(seen ? { now } : {}) };
  }
  return {
    /** `next`: what happens once the user has agreed, instead of its windows being arranged. */
    async open(id: string, next?: () => unknown): Promise<void> {
      const space = ws.find(ports.spaces(), id);
      if (!space?.containers.length) { next?.(); return; }
      state = { ...await look(space), next };
      if (state.screens.length) await ports.sheets.open(sheet);
    },
    /** Displays came or went while it is open: it is about those there are now. */
    async refresh(): Promise<void> { if (!state || !ports.sheets.showing(sheet)) return; const { space, next } = state; state = { ...await look(space), next }; ports.sheets.draw(); },
    async rename(text: string): Promise<void> { const name = tidy(text, LIMITS.name); if (state && name) { await ports.put(displays.rename(ports.displays(), state.screens, name, ports.now(), ports.nameOf)); ports.sheets.draw(); } },
    /** As the page has it. Written down only where it is not what is suggested anyway. */
    async confirm(regions: Regions): Promise<void> {
      const mine = state;
      if (!mine || !ports.sheets.showing(sheet)) return;
      state = undefined;
      const { space, screens, suggested, now, next } = mine, keys = new Set(displays.keysOf(screens).map(k => k.key)), known = ports.windows(), back = ports.displays();
      const good: Regions = Object.fromEntries(space.containers.flatMap(({ id }) => { const r = regions[id]; return r && keys.has(r.display) && displays.isArea(r.area) ? [[id, { display: r.display, area: r.area }]] : []; }));
      await ports.sheets.close();
      await ports.keep().setLayout(space, alike(good, suggested, space.containers) ? null : good);
      // Where a group is as its windows are now, each keeps its own part of the place.
      if (now) for (const w of (await ports.read()).windows) {
        const b = known.of(w.id), part = now.parts.get(w.id);
        if (!b || !part || !samePlace(good[part.container], now.regions[part.container])) continue;
        const had = b.places[space.id], { area: _, ...place } = had?.container === part.container ? had : { container: part.container, by: 'rule' as const, at: ports.now() };
        known.edit(b, { places: { ...b.places, [space.id]: { ...place, ...(part.area ? { area: part.area } : {}) } } }, true);
      }
      await ports.agreed(space.id);
      if (next) next(); else await ports.arrange(space.id, back);
    },
  };
}
export type Layouts = ReturnType<typeof layouts>;
