// The settings (figure 5 of the additions, WF-5): what each page shows, and what becomes of what the user does there. The first of them, about
// workspaces, is in src/editor.ts. Shortcuts, holds and the sidebar are of this computer; apps, ignored windows and learned letters go along to
// the others (add. 5.5).
import type { Book } from './data/catalog.ts';
import { register, setApp, settingOf } from './data/catalog.ts';
import { chordName, isChord, tidyChord } from './data/chords.ts';
import { LIMITS } from './data/parse.ts';
import type { Now as Synced } from './data/syncer.ts';
import type { AppSetting, CustomSwitcher, Here, HoldKey, System, Workspace } from './data/types.ts';
import * as ws from './data/workspaces.ts';
import { HOLDS, KEYS, SWITCHER_KEYS } from './defaults.ts';
import type { Keeping } from './keeping.ts';
import { chosen, spaceKeys, type Keyboard } from './keyboard.ts';
import { meant } from './learned.ts';
import type { Chip, FromHome, KeyId, NumberKey, SettingsView, SpacesView, ToHome } from './messages.ts';
import type { Spaces } from './spaces.ts';
import type { Able, Refused } from './native.ts';
import type { Row } from './rows.ts';
import { fold, freshId, tidy } from './text.ts';
import type { Said } from './toast.ts';

const IDS: KeyId[] = ['switch', 'app', 'find'];
/** What can be held, as far as the system tells when it is let go. Caps Lock says so only on Windows, Fn only on a Mac. */
export const FIND_CHOICES: Record<System, HoldKey[]> = { mac: ['Fn', 'LeftAlt', 'RightAlt', 'LeftCommand', 'RightCommand'], windows: ['RightAlt', 'LeftAlt', 'RightControl', 'CapsLock'] };
export const NUMBER_CHOICES: Record<System, NumberKey[]> = { mac: ['Alt', 'Control', 'Command'], windows: ['Alt', 'Control'] };
export const SPACE_CHOICES: Record<System, string[]> = { mac: ['Control+Alt', 'Control+Shift', 'Alt+Shift'], windows: ['Command+Control', 'Control+Alt', 'Alt+Shift'] };
const SYSTEM_USES = ['input_source', 'spotlight', 'mission_control', 'desktop', 'screenshot', 'app_switcher', 'window_switcher'];
const holding = <K extends keyof Here['holds']>(here: Here, system: System, what: K) => here.holds[what] === undefined ? HOLDS[system][what] as NonNullable<Here['holds'][K]> : here.holds[what]!;

/** An app the catalog does not have is written down by the name it has here: later, and on another device, nobody else knows it. */
export const named = (apps: AppSetting[], book: Book, row: Row | undefined): AppSetting[] => row ? register(apps, book, { name: row.window?.application || row.name, id: row.icon }).settings : apps;
export interface Ports {
  kept: Keeping; keys: Keyboard; spaces(): SpacesView; edit: Spaces['edit']; system(): System; able(): Able; book(): Book; locale(): string;
  tr(key: string, values?: Record<string, string | number>): string;
  /** Every window, also of apps that are not shown, and the apps without one. */
  all(): { rows: Row[]; bare: Row[] };
  icons(): ReadonlyMap<string, string>;
  /** A window by what lasts of it. */
  known(binding: string): boolean;
  chip(): Chip | undefined; denied(): boolean; trackpad(): 'on' | 'off' | 'missing' | undefined; synced(): Synced | undefined; migration(): SettingsView['migration'];
  say(said: Said): void; post(message: ToHome): void;
  change: (make: Parameters<Keeping['change']>[0]) => Promise<unknown>; set(more: Partial<Here>): Promise<unknown>;
}
export function settings(ports: Ports) {
  const { kept, tr } = ports, windows = () => ports.system() === 'windows', read = (keys: string) => chordName(keys, windows(), tr('key.space'));
  const whoHas = (r: Refused): string => r.error === 'shortcut_conflict' ? r.by ?? tr('by.program') : tr(r.error === 'not_supported' ? 'by.not_supported' : `by.${SYSTEM_USES.includes(r.by ?? '') ? r.by : 'other'}`);
  const refused = (id: string) => { const r = ports.keys.refused().find(r => r.id === id); return r ? { by: whoHas(r) } : {}; };
  const no = (what: 'find' | 'numbers', id: string) => { const { by } = refused(id); return by ? { [what]: by } : {}; };
  const places = () => ws.active(kept.shared.workspaces).flatMap(w => [{ workspace: w.id, container: null, name: w.name }, ...w.containers.map(c => ({ workspace: w.id, container: c.id, name: c.name }))]);

  // ---------------------------------------------------------------- who uses these keys already
  /** In words, or undefined: nobody of ours. `self`: whose keys are being changed. */
  function ours(keys: string, self: string): string | undefined {
    const { here } = kept, system = ports.system(), now = { ...chosen({ ...here, takeover: true }, system) }, name = read(keys), used = (who: string) => tr('key.taken', { keys: name, who });
    for (const id of IDS) if (id !== self && (now[id] === keys || (id === 'find' && !!ports.keys.lost() && !here.keys.find && KEYS[system].findElse === keys))) return used(tr(`key.${id}`));
    if (self !== 'switch' && self !== 'app' && Object.values(KEYS[system].free).includes(keys)) return tr('key.kept', { keys: name });
    const switcher = here.switchers.find(s => s.keys === keys && s.id !== self);
    if (switcher) return used(switcher.name);
    const digit = /^(.*)\+(\d)$/.exec(keys), numbers = holding(here, system, 'numbers'), own = /^space-(.*)$/.exec(self)?.[1];
    if (digit && numbers && digit[1] === numbers) return used(tr('key.numbers'));
    const usual = holding(here, system, 'workspaces');
    // One of these for a workspace itself is good, as long as no other one has it.
    if (!own && digit && digit[2] !== '0' && usual && tidyChord(`${usual}+1`) === tidyChord(`${digit[1]}+1`)) return used(tr('key.workspaces'));
    const space = [...spaceKeys(here, system, kept.shared.workspaces)].find(([id, k]) => k === keys && id !== own);
    return space ? used(ws.find(kept.shared.workspaces, space[0])!.name) : undefined;
  }
  /** Tries them out: what the system or another program uses only Medeo can tell. */
  async function refusal(keys: string, self: string, then: Parameters<Keyboard['trial']>[1]): Promise<string | undefined> {
    const mine = ours(keys, self);
    if (mine) return mine;
    const no = await ports.keys.trial(IDS.includes(self as KeyId) || self.startsWith('space-') ? self : `custom-${self}`, then);
    return no && tr('key.taken', { keys: read(keys), who: whoHas(no) });
  }
  const nameFree = () => ws.freeName(kept.here.switchers.map(s => s.name), n => tr('switchers.default', { n }));

  // ---------------------------------------------------------------- what is shown
  function view(): SettingsView {
    const { here, shared } = kept, system = ports.system(), able = ports.able(), book = ports.book(), chip = ports.chip(), synced = ports.synced(), trackpad = ports.trackpad(), now = chosen(here, system), all = KEYS[system];
    const { rows, bare } = ports.all(), icon = new Map([...bare, ...rows].map(r => [r.app, r.icon])), label = (id: string) => book.label(id, ports.locale(), [...rows, ...bare].find(r => r.app === id)?.name);
    // As in the sidebar, then those without a window, then those only a setting is about.
    const at = new Map(here.order.apps.map((a, i) => [a, i])), open = [...new Set(rows.map(r => r.app))].sort((a, b) => (at.get(a) ?? 1e9) - (at.get(b) ?? 1e9)), more = shared.apps.filter(s => !s.show || !s.move || s.pauseKeys).map(s => s.id).sort((a, b) => label(a).localeCompare(label(b)));
    const apps = [...new Set([...open, ...bare.map(r => r.app), ...more])].map(id => { const s = settingOf(shared.apps, id); return { id, name: label(id), icon: icon.get(id) ?? '', show: s.show, move: s.move, pause: s.pauseKeys }; });
    const count = (app: string | undefined, title?: string) => rows.filter(r => (!app || r.app === app) && (!title || fold(r.window?.title ?? '').includes(fold(title)))).length;
    const free = Object.fromEntries((['switch', 'app'] as const).map(id => [id, read(all.free[id])])) as Record<'switch' | 'app', string>, usual = { switch: read(all.switch), app: read(all.app) }, spots = places();
    return {
      system, spaces: ports.spaces(), ...(ports.denied() ? { denied: true as const } : {}), ...(chip ? { chip } : {}), keeps: able.keepRunning,
      ...(able.keys ? { keys: {
        takeover: !!here.takeover, usual, free,
        rows: IDS.map(id => {
          const other = id === 'find' && !!ports.keys.lost() && !here.keys.find;
          return { id, keys: read(other ? all.findElse : now[id]), ...(here.keys[id] && (id === 'find' || here.takeover) ? { changed: true as const } : {}), ...(other ? { instead: read(all.find), ...(ports.keys.lost()!.by === 'input_source' ? {} : { instead_by: whoHas(ports.keys.lost()!) }) } : {}), ...refused(id) };
        }),
        find: holding(here, system, 'find'), numbers: holding(here, system, 'numbers'), workspaces: holding(here, system, 'workspaces'), holds: { find: FIND_CHOICES[system], numbers: NUMBER_CHOICES[system], workspaces: SPACE_CHOICES[system] },
        no: { ...no('find', 'hold'), ...no('numbers', 'numbers') },
        switchers: here.switchers.map(s => ({ id: s.id, name: s.name, workspace: s.workspace, container: s.container, only: spots.find(p => p.workspace === s.workspace && p.container === s.container)?.name ?? '', keys: read(s.keys), ...refused(`custom-${s.id}`) })),
        places: spots, name: nameFree(), ...(spots.length && !ours(SWITCHER_KEYS, '') ? { suggest: { keys: SWITCHER_KEYS, name: read(SWITCHER_KEYS) } } : {}), others: ports.keys.others(),
      } } : {}),
      ...(able.arrange ? { reposition: here.reposition } : {}), ...(able.apps ? { edge: { fullscreen: here.fullscreen, ...(system === 'mac' ? { trackpad: trackpad === 'missing' ? 'missing' as const : here.trackpad } : {}) } } : {}),
      ...(synced ? { sync: { on: synced.enabled, status: synced.status, at: synced.last_synced_at, refused: synced.refused.length } } : {}),
      ...(ports.migration() ? { migration: ports.migration() } : {}),
      apps,
      ignored: [...shared.apps.filter(s => !s.show).map(s => ({ id: `app:${s.id}`, name: label(s.id), icon: icon.get(s.id) ?? '', count: count(s.id) })), ...shared.ignore.map(r => ({ id: r.id, name: r.app ? label(r.app) : '', icon: r.app ? icon.get(r.app) ?? '' : '', title: r.title, count: count(r.app, r.title) }))],
      learned: [...shared.learned].sort((a, b) => a.text < b.text ? -1 : 1).map(l => { const row = meant(rows, l.text, shared.learned, ports.known); return { text: l.text, name: label(l.app), icon: icon.get(l.app) ?? '', ...(row ? { title: row.title } : {}) }; }),
    };
  }

  // ---------------------------------------------------------------- what the user does
  async function pressed(id: string, keys: string | null): Promise<void> {
    const { here } = kept, one = id as KeyId, space = id.startsWith('space-') ? ws.find(kept.shared.workspaces, id.slice(6)) : undefined;
    if (keys === null && space) return ports.edit(space.id, all => ws.setHotkey(all, space.id, ports.system(), null));
    if (keys === null) { const { [one]: _, ...rest } = here.keys; await ports.set({ keys: rest }); return; }
    if (!isChord(keys)) return;
    const chord = tidyChord(keys), answer = (error?: string) => ports.post({ to: 'home', type: 'pressed', id, keys: chord, name: read(chord), ...(error ? { error } : {}) });
    if (space) {
      const set = (all: Workspace[]) => ws.setHotkey(all, space.id, ports.system(), chord), error = await refusal(chord, id, { workspaces: set(kept.shared.workspaces) });
      answer(error);
      if (!error) await ports.edit(space.id, set);
      return;
    }
    if (IDS.includes(one)) {
      // With ⌘Tab given back there is nothing to change but that: keys of one's own are for the switcher that has it (figure 5).
      const { keysOff: _, ...rest } = here, next: Here = { ...rest, keys: { ...here.keys, [one]: chord }, takeover: one === 'find' ? here.takeover ?? false : true }, error = await refusal(chord, one, { here: next });
      answer(error);
      if (!error) await ports.set({ keys: next.keys, ...(one === 'find' ? {} : { takeover: true }) });
      return;
    }
    const [place] = places(), known = here.switchers.find(s => s.id === id);
    if (place) answer(await refusal(chord, id, { here: { ...here, switchers: [...here.switchers.filter(s => s.id !== id), { ...(known ?? { name: '-', workspace: place.workspace, container: null }), id, keys: chord }] } }));
  }
  const ignoring = (app: string | null, text: string) => { const title = tidy(text, 120); return title ? ports.all().rows.filter(r => (!app || r.app === app) && fold(r.window?.title ?? '').includes(fold(title))) : []; };
  const rowOf = (app: string) => { const { rows, bare } = ports.all(); return [...rows, ...bare].find(r => r.app === app); };
  async function heard(m: FromHome): Promise<void> {
    const { here, shared } = kept, system = ports.system();
    switch (m.type) {
      case 'set': await ports.set({ [m.what]: m.on }); break;
      case 'hold': {
        const good: readonly (string | null)[] = [null, ...{ find: FIND_CHOICES, numbers: NUMBER_CHOICES, workspaces: SPACE_CHOICES }[m.what][system]];
        if (good.includes(m.key)) await ports.set({ holds: { ...here.holds, [m.what]: m.key } as Here['holds'] });
        break;
      }
      case 'record': await ports.keys.suspend(m.on); break;
      case 'press': await pressed(m.id, m.keys); break;
      case 'switcher': {
        // One that was only renamed says nothing about its keys.
        const name = tidy(m.name, LIMITS.name) || nameFree(), keys = m.keys || here.switchers.find(s => s.id === m.id)?.keys;
        if (!isChord(keys) || !places().some(p => p.workspace === m.workspace && p.container === m.container)) break;
        const one: CustomSwitcher = { id: m.id ?? freshId(), name, workspace: m.workspace, container: m.container, keys: tidyChord(keys) };
        await ports.set({ switchers: here.switchers.some(s => s.id === one.id) ? here.switchers.map(s => s.id === one.id ? one : s) : [...here.switchers, one].slice(0, LIMITS.switchers) });
        break;
      }
      case 'switcher-gone': {
        const gone = here.switchers.find(s => s.id === m.id);
        if (!gone) break;
        await ports.set({ switchers: here.switchers.filter(s => s !== gone) });
        ports.say({ text: tr('switchers.gone', { name: gone.name }), actions: [{ id: 'undo', label: tr('toast.undo'), run: () => ports.set({ switchers: [...kept.here.switchers.filter(s => s.id !== gone.id), gone] }) }] });
        break;
      }
      case 'app': await ports.change(s => ({ apps: setApp(named(s.apps, ports.book(), rowOf(m.id)), m.id, m.what === 'pause' ? { pauseKeys: m.on } : { [m.what]: m.on }) })); break;
      case 'preview': ports.post({ to: 'home', type: 'preview', app: m.app, text: m.text, windows: ignoring(m.app, m.text).map(r => [r.name, r.title].filter(Boolean).join(' ')) }); break;
      case 'ignore': { const title = tidy(m.text, 120); if (title && !shared.ignore.some(r => (r.app ?? null) === m.app && fold(r.title) === fold(title))) await ports.change(s => ({ ...(m.app ? { apps: named(s.apps, ports.book(), rowOf(m.app)) } : {}), ignore: [...s.ignore, { id: freshId(), ...(m.app ? { app: m.app } : {}), title }].slice(-LIMITS.ignore) })); break; }
      case 'listed': await ports.change(s => m.id.startsWith('app:') ? { apps: setApp(s.apps, m.id.slice(4), { show: true }) } : { ignore: s.ignore.filter(r => r.id !== m.id) }); break;
      case 'forget': {
        const gone = shared.learned.find(l => l.text === m.text);
        if (!gone) break;
        await ports.change(s => ({ learned: s.learned.filter(l => l.text !== gone.text) }));
        ports.say({ text: tr('learned.gone', { letters: gone.text }), actions: [{ id: 'undo', label: tr('toast.undo'), run: () => ports.change(s => ({ learned: [...s.learned.filter(l => l.text !== gone.text), gone] })) }] });
        break;
      }
      default: break;
    }
  }
  return { view, heard, whoHas, refused };
}
export type Settings = ReturnType<typeof settings>;
