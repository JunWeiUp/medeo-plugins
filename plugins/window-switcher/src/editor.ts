// The page "Workspaces" of the settings (figure 9 of the additions): what it shows of the workspaces and their groups, and what becomes of
// what the user changes there. A change made here counts at once, unlike one of another device (R14), and no window moves for it (R12).
// What the user could not put back by hand can be taken back.
import type { Apps, Installed } from './apps.ts';
import { register, type Book } from './data/catalog.ts';
import { chordName } from './data/chords.ts';
import * as displays from './data/displays.ts';
import { LIMITS } from './data/parse.ts';
import * as targets from './data/targets.ts';
import { shown as shownTitle } from './data/titles.ts';
import type { AssignmentRule, Shared, System, WindowContainer, Workspace } from './data/types.ts';
import type { Assigned } from './data/workspaces.ts';
import * as ws from './data/workspaces.ts';
import type { Recognizer } from './data/bindings.ts';
import { KINDS } from './defaults.ts';
import { INSTALLED } from './desk.ts';
import { findApps } from './find.ts';
import type { Keeping, Values } from './keeping.ts';
import { spaceKeys } from './keyboard.ts';
import type { BoxView, FromHome, SpaceChange, SpacesView, SpaceView, ToHome } from './messages.ts';
import type { Window } from './native.ts';
import type { Row } from './rows.ts';
import { spanOf } from './sidebar.ts';
import type { Spaces } from './spaces.ts';
import { fold, tidy } from './text.ts';
import type { Said } from './toast.ts';
import type { Trash } from './trash.ts';

/** As many apps as are offered at once, found by a few letters. */
const FOUND = 12;
export interface Ports {
  kept: Keeping; system(): System; book(): Book; locale(): string;
  tr(key: string, values?: Record<string, string | number>): string;
  say(said: Said): void; post(message: ToHome): void;
  windows(): Recognizer; list(): readonly Window[];
  /** Every window as it is listed, also of apps that are not shown, and the apps without one. */
  all(): { rows: Row[]; bare: Row[] };
  assigned(list: readonly Window[], workspace: Pick<Workspace, 'id' | 'containers'>): Map<string, Assigned>;
  installed: Pick<Apps, 'load' | 'map' | 'find' | 'forKind'>;
  spaces: Pick<Spaces, 'edit' | 'recall'>; trash: Trash; views(): SpaceView[];
  change(make: (shared: Shared) => Partial<Shared>): Promise<unknown>; put<K extends 'displays' | 'files'>(name: K, next: Values[K]): Promise<unknown>;
  /** Somebody else has these keys. */
  refused(id: string): { by?: string };
  /** These are drawn: their icons are fetched where they are not there yet. */
  icons(ids: string[]): void;
  /** What is shown is another. */
  changed(): void;
  failed(error: unknown): void;
}
/** What a tag is known by, whatever is added or gone meanwhile. */
const keyOf = (r: AssignmentRule) => `rule:${r.app ?? `kind ${r.category}`}:${fold(r.title ?? '')}`;

export function editor(ports: Ports) {
  const { kept, tr } = ports;
  let at: string | undefined, listed = new Map<string, Row>();
  /** Apps as they are listed now: by what name, and with which icon. */
  const look = (): Row[] => { const { rows, bare } = ports.all(); listed = new Map([...bare, ...rows].map(r => [r.app, r])); return rows; };
  const label = (id: string) => ports.book().label(id, ports.locale(), listed.get(id)?.name), whatOf = (r: AssignmentRule) => r.app ? label(r.app) : ports.book().kindName(r.category!, ports.locale());
  const iconOf = (app: string): string => { const row = listed.get(app), entry = row ? undefined : ports.installed.find(app).entry; return row?.icon ?? (entry ? INSTALLED + entry.id : ''); };
  const now = (): Workspace | undefined => { const all = ws.active(kept.shared.workspaces); return all.find(w => w.id === at) ?? all.find(w => w.id === kept.now.workspace) ?? all[0]; };

  // ---------------------------------------------------------------- what is shown
  /** All of its apps, or all of their kind, go into this one anyway. */
  const whole = (c: WindowContainer, app: string) => c.rules.some(r => !r.title && (r.app ? r.app === app : r.category === ports.book().category(app)));
  /** Certain windows that are in it whatever the rules say: those that were put there on this computer, and those another one knows. */
  function certain(space: Workspace, c: WindowContainer): BoxView['takes'] {
    const all = ports.windows().all(), known = new Set(all.map(b => b.id)), owned = new Set(c.windows.map(w => w.id));
    const here = all.filter(b => { const place = b.places[space.id]; return b.closed === undefined && !!b.app && !whole(c, b.app) && (place ? place.container === c.id && place.by !== 'rule' : owned.has(b.id)); });
    return [...here.map(b => ({ key: `window:${b.id}`, app: b.app, title: shownTitle(b.title, ports.book().names(b.app)).slice(0, 200) })), ...c.windows.filter(w => !known.has(w.id) && !whole(c, w.app)).map(w => ({ key: `window:${w.id}`, app: w.app, title: w.label ?? '' }))]
      .map(({ key, app, title }) => ({ key, icon: iconOf(app), name: label(app), title, window: true as const }));
  }
  function boxView(space: Workspace, c: WindowContainer, i: number): BoxView {
    const book = ports.book(), forKind = (kind: string) => ports.installed.forKind(kind), opener = (item: Parameters<typeof targets.openerOf>[1]) => targets.openerOf(c, item, book, forKind);
    return {
      id: c.id, name: c.name, icon: c.icon, ...(spanOf(i) ? { span: spanOf(i) } : {}), priority: c.priority, capacity: c.capacity, overflow: c.overflow,
      takes: [...c.rules.map(r => ({ key: keyOf(r), icon: r.app ? iconOf(r.app) : '', name: whatOf(r), ...(r.app ? {} : { kind: true as const }), ...(r.title ? { title: r.title } : {}) })), ...certain(space, c)],
      opens: targets.itemsOf(c, kept.files).map(item => { const app = opener(item); return { key: `${item.kind}:${item.target}`, kind: item.kind, name: item.name, ...(app ? { with: label(app) } : {}) }; }),
      can: (['folder', 'file', 'address'] as const).filter(kind => opener({ kind, target: '' })),
    };
  }
  function view(): SpacesView {
    const space = now(), system = ports.system();
    look();
    if (space) void ports.installed.load();
    const keys = space && spaceKeys(kept.here, system, kept.shared.workspaces).get(space.id);
    const out: SpacesView = {
      list: ports.views(), gone: ports.trash.list(), kinds: KINDS.map(id => ({ id, name: ports.book().kindName(id, ports.locale()) })), ...(space && space.containers.length >= LIMITS.containers ? { full: true as const } : {}),
      ...(space ? { at: { id: space.id, name: space.name, icon: space.icon, keys: keys ? chordName(keys, system === 'windows', tr('key.space')) : '', ...(space.hotkey[system] ? { own: true as const } : {}), ...ports.refused(`space-${space.id}`), open: space.openMissing, boxes: space.containers.map((c, i) => boxView(space, c, i)) } } : {}),
    };
    ports.icons(out.at?.boxes.flatMap(b => b.takes.map(t => t.icon)).filter(Boolean) ?? []);
    return out;
  }

  // ---------------------------------------------------------------- what the user does
  const undo = (run: () => unknown) => ({ actions: [{ id: 'undo', label: tr('toast.undo'), run }] });
  /** An app nobody else knows is written down by its name, so that the rule means the same one on other devices. */
  function know(app: string): Promise<unknown> | undefined {
    if (ports.book().app(app)) return undefined;
    const row = listed.get(app), entry = ports.installed.map().get(app), it = row ? { name: row.window?.application || row.name, id: row.icon } : entry && { name: entry.title, id: entry.application_id ?? entry.bundle_id };
    return it && ports.change(shared => ({ apps: register(shared.apps, ports.book(), it).settings }));
  }
  async function take(space: Workspace, box: WindowContainer, { app, kind, title }: { app?: string; kind?: string; title?: string }): Promise<void> {
    const text = tidy(title, LIMITS.title), rule: AssignmentRule = { ...(app ? { app } : { category: kind }), ...(text ? { title: text } : {}) }, from = space.containers.find(c => c.id !== box.id && c.rules.some(r => keyOf(r) === keyOf(rule)));
    if ((!app && !kind) || (title !== undefined && !text)) return;
    if (app) await know(app);
    await ports.spaces.edit(space.id, all => ws.addRule(all, space.id, box.id, rule));
    // It was in another one, and an app is in one only (add. 9.3).
    if (from) ports.say({ text: tr('rule.moved', { what: text ? `${whatOf(rule)} ${text}` : whatOf(rule), from: from.name, name: box.name }), ...undo(() => ports.spaces.edit(space.id, all => ws.addRule(all, space.id, from.id, rule))) });
  }
  async function drop(space: Workspace, box: WindowContainer, key: string): Promise<void> {
    const index = box.rules.findIndex(r => keyOf(r) === key), id = key.slice('window:'.length);
    if (index >= 0) return ports.spaces.edit(space.id, all => ws.dropRule(all, space.id, box.id, index));
    if (!key.startsWith('window:')) return;
    // It is not kept in mind any more: from now on it goes where the rules say.
    const windows = ports.windows(), b = windows.byId(id);
    if (b) { const { [space.id]: _, ...places } = b.places; windows.edit(b, { places }, true); }
    await ports.spaces.edit(space.id, all => ws.putWindow(all, space.id, { id, app: b?.app ?? '' }, null));
  }
  /** Its windows are in none from now on, and stay where they are (add. 9.7). */
  async function remove(space: Workspace, box: WindowContainer): Promise<void> {
    const was = { displays: kept.displays, files: kept.files[box.id] };
    await ports.spaces.edit(space.id, all => ws.removeContainer(all, space.id, box.id));
    await ports.put('displays', displays.forgetContainer(kept.displays, space.id, box.id)); await ports.put('files', targets.forget(kept.files, box.id));
    ports.say({
      text: tr('switchers.gone', { name: box.name }), ...undo(async () => {
        await ports.spaces.edit(space.id, all => ws.putBack(all, space.id, box));
        await ports.put('displays', displays.recall(kept.displays, was.displays, space.id, box.id)); if (was.files) await ports.put('files', { ...kept.files, [box.id]: was.files });
      }),
    });
  }
  async function change(id: string, container: string | undefined, c: SpaceChange): Promise<void> {
    const space = ws.find(kept.shared.workspaces, id), box = space?.containers.find(b => b.id === container), { edit } = ports.spaces;
    if (!space || (container !== undefined && !box)) return;
    look();
    switch (c.what) {
      case 'name': await edit(id, all => box ? ws.renameContainer(all, id, box.id, c.text) : ws.rename(all, id, c.text)); break;
      case 'icon': if (/^[a-z]{0,24}$/.test(c.icon)) await edit(id, all => box ? ws.setContainerIcon(all, id, box.id, c.icon) : ws.setIcon(all, id, c.icon)); break;
      case 'move': if (box) await edit(id, all => ws.moveContainer(all, id, box.id, c.before)); else await edit(id, all => ws.move(all, id, c.before)); break;
      case 'open': await edit(id, all => ws.setOpenMissing(all, id, c.on)); break;
      case 'add': {
        const next = ws.newContainer(ws.freeName(space.containers.map(b => b.name), n => tr('box.default', { n })));
        await edit(id, all => ws.addContainer(all, id, next));
        ports.post({ to: 'home', type: 'added', id: next.id });
        break;
      }
      case 'remove': if (box) await remove(space, box); else await ports.trash.remove(id); break;
      case 'take': if (box) await take(space, box, c); break;
      case 'drop': if (box) await drop(space, box, c.key); break;
      case 'priority': if (box) await edit(id, all => ws.setPriority(all, id, box.id, c.priority)); break;
      case 'limit': if (box) await edit(id, all => ws.setLimit(all, id, box.id, c.capacity, c.overflow)); break;
      case 'attach': if (box) await ports.put('files', targets.add(kept.files, box.id, c.target)); break;
      case 'address': { const url = targets.address(c.url); if (box && url && !box.urls.includes(url)) await edit(id, all => ws.setUrls(all, id, box.id, [...box.urls, url])); break; }
      case 'detach': {
        const [, kind, target] = /^(\w+):(.*)$/s.exec(c.key) ?? [];
        if (box && kind === 'address') await edit(id, all => ws.setUrls(all, id, box.id, box.urls.filter(u => u !== target))); else if (box && target) await ports.put('files', targets.drop(kept.files, box.id, target));
        break;
      }
    }
    // Windows that belong to it now, and were out of sight because they did not, are there again.
    if (['take', 'drop', 'limit', 'remove'].includes(c.what)) await ports.spaces.recall(id);
    ports.changed();
  }
  /** Which windows a title rule would bring in: those that are in the group once it is there. One that was put elsewhere by hand stays there (B19). */
  function preview(app: string | null, text: string, container: string): void {
    const title = tidy(text, LIMITS.title), space = now(), list = ports.list(), rows = look();
    if (!space || !app) return;
    const next = title ? ws.find(ws.addRule([space], space.id, container, { app, title }), space.id)! : space, placed = ports.assigned(list, next), hit = title ? rows.filter(r => r.app === app && fold(r.window?.title ?? '').includes(fold(title)) && placed.get(r.id)?.container === container) : [];
    ports.post({ to: 'home', type: 'preview', app, text, windows: hit.map(r => [r.name, r.title].filter(Boolean).join(' ')) });
  }
  /** Apps of this computer by a few letters, as in the search. */
  async function seek(text: string): Promise<void> {
    await ports.installed.load();
    look();
    const book = ports.book(), all = new Map<string, Installed | undefined>([...listed.keys()].map(id => [id, undefined]));
    for (const [id, entry] of ports.installed.map()) all.set(id, entry);
    const pool = [...all].map(([id, entry]) => { const name = book.label(id, ports.locale(), listed.get(id)?.name ?? entry?.title); return { id, icon: listed.get(id)?.icon ?? (entry ? INSTALLED + entry.id : ''), name, title: '', also: book.names(id, entry?.title).filter(n => n !== name) }; });
    const apps = findApps(pool, text).slice(0, FOUND).map(({ id, name, icon }) => ({ id, name, icon }));
    ports.icons(apps.map(a => a.icon).filter(Boolean)); ports.post({ to: 'home', type: 'sought', text, apps });
  }
  return {
    view,
    /** This one is looked at. */
    look(id: string): void { at = id; },
    async heard(m: FromHome): Promise<void> {
      if (m.type === 'space') { at = m.id; ports.changed(); }
      else if (m.type === 'restore') { if (await ports.trash.restore(m.id)) at = m.id; ports.changed(); }
      else if (m.type === 'purge') { await ports.trash.purge(m.id); ports.changed(); }
      else if (m.type === 'edit') await change(m.id, m.box, m.change);
      else if (m.type === 'preview' && m.into) preview(m.app, m.text, m.into);
      else if (m.type === 'seek') await seek(m.text).catch(ports.failed);
    },
  };
}
export type Editor = ReturnType<typeof editor>;
