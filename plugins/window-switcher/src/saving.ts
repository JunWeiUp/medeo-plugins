// "Save as Workspace" (WF-3): what is on screen now becomes a workspace. The groups are there with their names, nothing has to be filled
// in, and Return is enough (R1, R21).
import type { Book } from './data/catalog.ts';
import type { Regions } from './data/layout.ts';
import { LIMITS } from './data/parse.ts';
import { regionsOf, snapshot, type Draft, type Usage } from './data/snapshot.ts';
import type { Shared, WindowContainer, Workspace } from './data/types.ts';
import * as ws from './data/workspaces.ts';
import { BRIEF_MS, HARDLY_MS } from './defaults.ts';
import type { SheetView } from './messages.ts';
import type { ManagedScreen, Window, Windows } from './native.ts';
import type { Row } from './rows.ts';
import type { Sheet, Sheets } from './sheet.ts';
import { freshId, tidy } from './text.ts';
import type { Recognizer } from './data/bindings.ts';
import type { Said } from './toast.ts';

export interface Ports {
  read(): Promise<Windows>; screens(): Promise<ManagedScreen[]>; rows(): Row[]; icons(): void;
  book(): Book; locale(): string; usage: Usage; windows(): Recognizer; sheets: Sheets;
  tr(key: string, values?: Record<string, string | number>): string;
  say(said: Said): void;
  shared(): Shared;
  change(make: (shared: Shared) => Partial<Shared>): Promise<unknown>;
  /** It is the workspace that is shown now, with its containers where their windows are. */
  adopt(workspace: Workspace, regions: Regions): Promise<void>;
  now(): number;
}
/** A window that can be part of it: in view, and one that Medeo can do something with. */
const inView = (w: Window) => !w.minimized && !w.hidden && !w.parked && !w.fullscreen && w.space !== 'elsewhere' && w.role !== 'dialog' && w.reason !== 'elevated' && w.reason !== 'no_accessibility';

export function saving(ports: Ports) {
  const { tr } = ports;
  let drafts: Draft<Window>[] = [], left: Row[] = [], all: Row[] = [], name = '';
  const apps = (d: Draft<Window>) => { const count = new Map<string, number>(); for (const w of d.windows) { const n = nameIn(w); count.set(n, (count.get(n) ?? 0) + 1); } return [...count].map(([n, many]) => many > 1 ? tr('save.several', { app: n, n: many }) : n).join(tr('list.and')); };
  const nameIn = (w: Window) => all.find(r => r.id === w.id)?.name ?? w.application;
  const view = (): SheetView => ({
    kind: 'save', name, groups: drafts.map(d => ({ name: d.name, where: [...(d.display ? [tr(`display.${d.display}`)] : []), ...(d.display && d.side === 'all' ? [] : [tr(`area.${d.side}`)])].join(' '), apps: apps(d) })),
    left: [...new Set(left.map(r => r.name))],
  });
  const sheet: Sheet = { width: 520, view };
  return {
    async start(): Promise<void> {
      if (ws.active(ports.shared().workspaces).length >= LIMITS.workspaces) { ports.say({ text: tr('save.too_many', { n: LIMITS.workspaces }) }); return; }
      const [{ state, windows: list }, screens] = await Promise.all([ports.read(), ports.screens()]);
      if (state !== 'ready') return;
      all = ports.rows();
      const there = all.filter(r => r.window && inView(r.window)), brief = there.filter(r => ports.usage.brief(r.id, BRIEF_MS, HARDLY_MS));
      // With most of them new there is nothing to tell them apart by.
      left = brief.length * 2 < there.length ? brief : [];
      const windows = list.filter(w => there.some(r => r.id === w.id) && !left.some(r => r.id === w.id));
      if (!windows.length) { ports.say({ text: tr('save.nothing') }); return; }
      drafts = snapshot(windows, { screens, book: ports.book(), locale: ports.locale() });
      name = ws.freeName(ws.active(ports.shared().workspaces).map(w => w.name), n => tr('workspace.default', { n }));
      await ports.sheets.open(sheet);
    },
    /** `names`: of the groups, where the user has changed them. */
    async save(typed: string, names: readonly string[]): Promise<void> {
      if (!ports.sheets.showing(sheet) || !drafts.length) return;
      const mine = drafts, id = freshId(), known = ports.windows(), at = ports.now(), { windows: list } = await ports.read();
      drafts = [];
      await ports.sheets.close();
      const containers = mine.map((d, i): WindowContainer => {
        const inside = d.windows.filter(w => list.some(o => o.id === w.id)).map(w => ({ w, b: known.ensure(w) }));
        // Only what tells a window apart on any computer makes it one that the others can know (Q9).
        return ws.newContainer(tidy(names[i], LIMITS.name) || d.name, { priority: d.priority, rules: d.rules, windows: inside.filter(({ b }) => b.qualifier).map(({ b }) => ({ id: b.id, app: b.app })).slice(0, LIMITS.windows) });
      });
      await ports.change(shared => ({ workspaces: ws.create(shared.workspaces, tidy(typed, LIMITS.name) || name, containers, id) }));
      const space = ws.find(ports.shared().workspaces, id);
      if (!space) return;
      for (const [i, d] of mine.entries()) for (const w of d.windows) {
        if (!list.some(o => o.id === w.id)) continue;
        const area = d.parts.get(w.id);
        known.place(w, id, { container: containers[i].id, by: d.own.has(w.id) ? 'hand' : 'rule', at, ...(area ? { area } : {}) });
      }
      await ports.adopt(space, regionsOf(mine, containers.map(c => c.id)));
    },
  };
}
export type Saving = ReturnType<typeof saving>;
