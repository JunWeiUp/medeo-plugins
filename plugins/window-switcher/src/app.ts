// Window Management, put together: what Medeo tells, what the user has set, and the windows that show it. Each part decides about its
// own matter (sidebar, panel, places, switching); this passes things from one to the other and says when something is to be done.
import { appWindows, capabilities, channel, config, events, launcher, operations, storage, system as machine } from '@one2x/medeo-plugin-sdk';
import type { PluginContext } from '@one2x/medeo-plugin-sdk';
import { apps as appsOf } from './apps.ts';
import { recognizer, type Recognizer } from './data/bindings.ts';
import { PACKAGED, book as bookOf, newer, setApp, settingOf, type Book, type Catalog } from './data/catalog.ts';
import * as displays from './data/displays.ts';
import { LIMITS, byOrder } from './data/parse.ts';
import { COLLECTION } from './data/records.ts';
import { newDevice, store as storeOf } from './data/store.ts';
import { syncer } from './data/syncer.ts';
import { usage as usageOf } from './data/snapshot.ts';
import { STASH, type Device, type Here, type Now, type SideSettings, type System, type Workspace } from './data/types.ts';
import { itemsOf, openerOf } from './data/targets.ts';
import * as ws from './data/workspaces.ts';
import { CONTEXTS_MS, DISPLAYS_REST_MS, DISPLAYS_TOLD_MS, EDGE_LINE, HOLD_NUMBERS_MS, HOLDS, KEYS, NO_FN_MS, NUMBERS_ON, REST_MS, SIDE, SIDEBAR_WORKS_WHILE_PAUSED, TOAST_ACTION_MS, WITHOUT_FN } from './defaults.ts';
import { INSTALLED, desk as deskOf } from './desk.ts';
import { chordName, holdName } from './data/chords.ts';
import { choosing as choosingOf } from './choosing.ts';
import { editor as editorOf } from './editor.ts';
import { find, initialsOf, typed } from './find.ts';
import { home as homeOf } from './home.ts';
import { strong, texts as textsOf } from './i18n.ts';
import { keeper as keeperOf, type Hiding } from './keeper.ts';
import { keeping } from './keeping.ts';
import { keyboard as keyboardOf, spaceKeys } from './keyboard.ts';
import { layouts as layoutsOf } from './layouts.ts';
import { launching as launchingOf, type Item as Opening } from './launch.ts';
import { launchpad } from './launchpad.ts';
import { canLearn, letters, meant, teach } from './learned.ts';
import type { Brought, Chip, Deed, FromHome, FromLaunch, FromPanel, FromSheet, FromSide, FromToast, PanelKind, SettingsView, SideView, SpaceView, ToAll } from './messages.ts';
import { ableTo, code, downloaded, known, native, oldAccount, type Able, type DropEvent, type EdgeOptions, type ManagedScreen, type PlatformState, type Window, type WindowFrame } from './native.ts';
import { numbers as numbersOfKeys } from './numbers.ts';
import { offers as offersOf } from './offers.ts';
import { panels as panelsOf, type Item, type Listing } from './panel.ts';
import { bareOf, isIgnored, roleOf, rowsOf, type Row, type Sources } from './rows.ts';
import { saving as savingOf } from './saving.ts';
import { named, settings as settingsOf } from './settings.ts';
import { sheets } from './sheet.ts';
import { sidebars, type Why } from './side.ts';
import { follow, followApps, groupsOf, inRange, keyOf, lasting, moved, numbersOf, type Group } from './sidebar.ts';
import { nameOf, spaces as spacesOf } from './spaces.ts';
import { switching as switchingOf } from './switching.ts';
import { freshId, isObject, printed } from './text.ts';
import { toaster, type Said } from './toast.ts';
import { shown as shownTitle } from './data/titles.ts';
import { groupViews, panelView } from './views.ts';
import { trash as trashOf } from './trash.ts';
import { wants, type Want } from './wants.ts';

/** Windows that changed are looked at so much later, and what is known of them is written down later still, but before their order is
 * (`LATER_MS` in src/keeping.ts), which means nothing without it. */
const LOOK_MS = 300, KEEP_MS = 2000, SYNC_MS = 2000, SWEEP_MS = 6 * 3600_000, SYNCED_MS = 3000;
/** How often to ask whether somebody has signed in: Medeo does not tell a plugin that asked before anybody was. */
const SIGNED_OUT_MS = 30_000;
/** As many icons as fit into one message. */
const ICONS = 24;
/** Whoever asks for something does so at once; started without that, Medeo keeps us running. Looked again for the permission so often. */
const ASKED_MS = 2000, GRANT_MS = 3000;
const CONTEXTS = { name: 'Contexts', id: 'com.contextsformac.Contexts' };
const NOTHING: Able = { arrange: false, apps: false, keys: false, act: false, input: false, sync: false, launch: false, catalog: false, keepRunning: false, platformState: false };

export function run(context: PluginContext) {
  const now = () => Date.now(), texts = textsOf(), tr = texts.tr, timers = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false, able = NOTHING, system: System = /Windows/.test(navigator.userAgent) ? 'windows' : 'mac', hiding: Hiding = 'auto', started = false, asked = false, contextsThere = false, pad: 'on' | 'off' | 'missing' | undefined, seen = false;
  let hostState: PlatformState | undefined, hostEnabled: boolean | undefined, hadLegacy = false, failedMigrateTold = false, backfillFailed = false;
  const hostOff = () => hostEnabled === false;
  const warn = (what: string) => (error: unknown) => { if (!stopped) console.warn(what, code(error)); }, pause = (ms: number) => new Promise<void>(done => { after(ms, done); });
  function after(ms: number, job: () => void): () => void { const timer = setTimeout(() => { timers.delete(timer); if (!stopped) job(); }, ms); timers.add(timer); return () => { clearTimeout(timer); timers.delete(timer); }; }
  /** Runs it once after a while, however often it is asked for until then; a shorter wait counts. */
  function soon(job: () => unknown, what: string) { let stop: (() => void) | undefined, at = 0; return (ms: number) => { const due = now() + ms; if (stop && at <= due) return; stop?.(); at = due; stop = after(ms, () => { stop = undefined; void Promise.resolve().then(job).catch(warn(what)); }); }; }

  // -------------------------------------------------------------- what there is
  const disk = storeOf(storage), kept = keeping({ store: disk, after, failed: warn('write') }), desk = deskOf(native, () => able, now, pause);
  let catalog: Catalog = PACKAGED, book: { is: Book; apps: unknown; catalog: Catalog; system: System } | undefined;
  const books = (): Book => { const { apps } = kept.shared; if (book?.apps !== apps || book.catalog !== catalog || book.system !== system) book = { is: bookOf(apps, catalog, system), apps, catalog, system }; return book.is; }, usage = usageOf(now);
  let windows!: Recognizer;
  const seenLast = (app: string) => windows.all().reduce((last, b) => b.app === app ? Math.max(last, b.seen) : last, 0);
  const installed = appsOf({
    list: native.installed, launch: (id, activate) => native.launch(id, activate, able.catalog), open: native.open, state: native.launched, book: books, system: () => system, now, pause, failed: warn('applications'), changed: () => { draw(); void icons().catch(warn('icons')); },
    used: seenLast,
  });
  /** The workspace that is shown, as it was when it was shown (R14); only its names are those of now. Asked for all the time, so it is kept. */
  const shown = (): Workspace | undefined => {
    const { workspace: id, definition: then } = kept.now, now = id ? ws.find(kept.shared.workspaces, id) : undefined;
    if (!id || !then) return now;
    if (inView?.then !== then || inView.now !== now) inView = { then, now, is: ws.named(then, now) };
    return inView.is;
  };
  let inView: { then: Workspace; now: Workspace | undefined; is: Workspace } | undefined;
  /** Where windows belong while none is shown: in the one that was last, else in the first. */
  const used = (): Workspace | undefined => shown() ?? ws.find(kept.shared.workspaces, kept.now.last) ?? ws.active(kept.shared.workspaces)[0];
  const assigned = (list: readonly Window[], workspace: Pick<Workspace, 'id' | 'containers'>) => ws.assign(list, workspace, { book: books(), binding: id => windows.of(id), unsure: windows.unsure });
  const say = (said: Said) => void toast.say(said).catch(warn('toast'));
  const failedToSave = (error: unknown) => { warn('save')(error); say({ text: tr('error.not_saved') }); };
  const change = (make: Parameters<typeof kept.change>[0]) => kept.change(make).catch(failedToSave);
  const set = (more: Partial<Here>) => kept.set(more).catch(failedToSave);

  const toast = toaster({
    open: bounds => appWindows.open({ id: 'toast', entry: 'ui/toast.html', title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: false, focusable: false }),
    hide: () => appWindows.hide('toast'), post: m => void channel.post(m).catch(() => {}), area, after, now, failed: warn('toast'),
  });
  const switching = switchingOf({ native, tr, say, after, stuck: () => draw(), note: (why, id) => console.info('switch', why, id) });
  const told = (what: string) => kept.here.told.includes(what), tellOnce = (what: string) => void (told(what) || set({ told: [...kept.here.told, what] }));

  // -------------------------------------------------------------- the one list of windows
  /** The workspace that a window belongs to which is out of sight now. */
  function placeOf(w: Window): { id: string; name: string } | undefined {
    const all = ws.active(kept.shared.workspaces).filter(s => s.id !== kept.now.workspace);
    for (const s of [...all.filter(s => s.id === kept.now.last), ...all]) { const at = assigned([w], s).get(w.id)?.container; if (at && at !== STASH) return { id: s.id, name: s.name }; }
    return undefined;
  }
  const sources = (): Sources => ({ windows: desk.now().windows, apps: desk.now().apps, book: books(), settings: kept.shared.apps, ignore: kept.shared.ignore, locale: texts.locale(), binding: id => windows.of(id)?.id, aside: id => windows.of(id)?.stash !== undefined, stuck: switching.stuck, place: placeOf });
  /** New windows get their place at the end; nothing else changes the order (R10). */
  function ordered(rows: Row[]): void {
    const { order } = kept.here, next = { apps: followApps(order.apps, rows), app: follow(order.app, rows), use: follow(order.use, rows), none: follow(order.none, rows) };
    if ((Object.keys(next) as (keyof typeof next)[]).some(k => next[k] !== order[k])) kept.drift('here', { order: next });
  }
  const rows = (): Row[] => { const list = rowsOf(sources()); ordered(list); return list; };
  const inUse = () => desk.now().windows.find(w => w.focused);

  // -------------------------------------------------------------- displays
  const keyOfScreen = (id: string | undefined) => id === undefined ? undefined : displays.keyOf(desk.now().screens, id);
  /** The display the pointer is on, wherever the window in use is. */
  async function pointed(): Promise<ManagedScreen | undefined> {
    const [screens, p] = await Promise.all([desk.screens(), native.pointer()]);
    const off = ({ frame: f }: ManagedScreen) => Math.max(f.x - p.x, p.x - f.x - f.width + 1, 0) + Math.max(f.y - p.y, p.y - f.y - f.height + 1, 0);
    return screens.length ? screens.reduce((best, s) => off(s) < off(best) ? s : best) : undefined;
  }
  /** What the display the pointer is on has free. `was`: what the one had that something is on; as long as that is there, it stays on it. */
  async function area(was?: WindowFrame): Promise<WindowFrame | undefined> {
    const screens = await desk.screens(), key = was && displays.regionOf(was, screens)?.display;
    return (displays.keysOf(screens).find(k => k.key === key)?.screen ?? await pointed())?.visible_frame;
  }
  /** The display of the window in use. */
  const displayInUse = (): string | undefined => keyOfScreen(inUse()?.display_id) ?? displays.keysOf(desk.now().screens).find(k => k.screen.primary)?.key ?? displays.keysOf(desk.now().screens)[0]?.key;
  /** Whose numbers ⌥ means, where two sidebars differ. Nobody who types waits long for the pointer: when Medeo does not say where it is, it is the
   * display of the window in use. */
  async function displayOfNumbers(): Promise<string | undefined> {
    const at = NUMBERS_ON === 'pointer' ? await Promise.race([pointed().catch(error => { warn('pointer')(error); return undefined; }), pause(HOLD_NUMBERS_MS).then(() => undefined)]) : undefined;
    return keyOfScreen(at?.id) ?? displayInUse();
  }

  // -------------------------------------------------------------- what of a workspace is not open
  const wantsOf = (space: Workspace): Want[] => wants(space, { windows: desk.now().windows, placed: assigned(desk.now().windows, space), bindings: windows.all(), of: id => windows.of(id), book: books(), forKind: kind => installed.forKind(kind), ignored: (app, title) => isIgnored(app, title, kept.shared.apps, kept.shared.ignore) });
  function wantRow(want: Want): Row {
    const { app, kind, title } = want, found = app ? installed.find(app) : undefined, names = books().names(app), entry = found?.entry, state = !app || found?.state === 'absent' ? 'absent' as const : found?.state === 'strange' ? 'strange' as const : 'missing' as const;
    return { id: want.id, app, icon: entry ? INSTALLED + entry.id : '', name: app ? books().label(app, texts.locale()) : books().kindName(kind!, texts.locale()), title: shownTitle(title, names).slice(0, 200), also: [], current: false, state: state === 'missing' && tried.has(want.id) ? 'tried' as const : state, ...(state === 'absent' && app && books().get(app) ? { get: true as const } : {}) };
  }
  /** The workspace the sidebar is about: the one that is shown, once a window of it is open or the user has gone there. Before that, as after
   * the computer was started, there is nothing to group yet, and the workspaces come first of all (WF-4). */
  let entered: string | undefined;
  function spaceOn(): Workspace | undefined { const space = shown(), list = desk.now().windows, own = space && new Set(space.containers.map(c => c.id)), placed = space && assigned(list, space); return own && (space.id === entered || list.some(w => own.has(placed!.get(w.id)?.container ?? ''))) ? space : undefined; }
  const wantBy = (id: string): Want | undefined => { const space = spaceOn(); return space && wantsOf(space).find(w => w.id === id); };
  /** Opens what a grey row stands for. Its window goes to its place by itself, as whenever an app comes again. */
  async function openWant(want: Want): Promise<void> {
    side.chosen(); panel.close(); switching.moved(); tried.delete(want.id);
    await installed.load();
    // Nobody knows which app that is here: the user says so once, and then that one is opened.
    if (want.app && installed.find(want.app).state === 'strange') { await choosing.open(want.app, app => app ? openWant({ ...want, app }) : draw()); return; }
    const name = wantRow(want).name, error = want.app ? await installed.run(want.app) : 'application_missing';
    if (error === 'application_missing' && books().get(want.app)) return download(want.app);
    if (error) { warn('open')(new Error(error)); say({ text: tr('open.failed', { app: name }) }); }
    draw();
  }
  /** Its own download page, in the browser that was used last: Medeo opens an address only with an app. */
  async function download(app: string): Promise<void> {
    side.chosen(); await installed.load();
    const url = books().get(app), browser = installed.forKind('browse'), error = url && browser ? await installed.run(browser, [url]) : 'application_missing';
    if (error) { warn('download')(new Error(error)); say({ text: tr('get.failed', { app: books().label(app, texts.locale()) }) }); }
  }

  // -------------------------------------------------------------- the sidebar
  const sideOf = (display: string): SideSettings => kept.here.sides[display] ?? SIDE;
  /** How it is grouped now: by app as long as no workspace is there to group by. */
  const shownGroup = (display: string) => { const { group } = sideOf(display); return group === 'use' && !spaceOn() ? 'app' as const : group; };
  const setSide = (display: string, more: Partial<SideSettings>) => set({ sides: { ...kept.here.sides, [display]: { ...(kept.here.sides[display] ?? SIDE), ...more } } });
  function groupsOn(display: string, screen: string, all: Row[] = rows()): { groups: Group[]; missing: number; side: SideSettings } {
    const set = sideOf(display), space = set.group === 'use' ? spaceOn() : undefined, side: SideSettings = set.group === 'use' && !space ? { ...set, group: 'app' } : set, list = all.filter(r => inRange(r, side.range, screen)), wanted = space && wantsOf(space);
    const use = space && { containers: space.containers, placed: assigned(desk.now().windows, space), rest: tr('group.rest'), wants: (id: string) => wanted!.filter(w => w.container === id).map(wantRow) };
    return { groups: groupsOf(list, side.group, kept.here.order, tr('group.stash'), use), missing: all.length - list.length, side };
  }
  /** A row that was put into its group just now is marked as long as that can be taken back. */
  let fresh: string | undefined, freshStop = () => {};
  const markFresh = (id: string | undefined) => { freshStop(); fresh = id; if (id) freshStop = after(TOAST_ACTION_MS, () => { fresh = undefined; draw(); }); draw(); };
  const deeds = (): Deed[] => able.act ? ['close', 'minimize', 'hide', 'quit'] : [];
  /** `count`: with the windows each has, open or not. One that was deleted on another device stays among them as long as it is in use here (add. 11.6). */
  function spaceViews(count: boolean): SpaceView[] {
    const there = ws.active(kept.shared.workspaces), mine = shown(), all = mine && !there.some(w => w.id === mine.id) ? byOrder([...there, mine]) : there, own = able.keys ? spaceKeys(kept.here, system, there) : new Map<string, string>(), here = count ? rows() : [];
    return all.map(s => {
      const boxes = new Set(s.containers.map(c => c.id)), placed = count ? assigned(desk.now().windows, s) : undefined;
      return { id: s.id, name: s.name, icon: s.icon, ...(own.has(s.id) ? { keys: chordName(own.get(s.id)!, system === 'windows') } : {}), ...(placed ? { count: here.filter(r => boxes.has(placed.get(r.id)?.container ?? '')).length + wantsOf(s).length } : {}) };
    });
  }
  function sideView(display: string, screen: ManagedScreen, why: Why): SideView | undefined {
    const { state, windows: list } = desk.now(), set = sideOf(display), chip = chipNow(), base = { system, group: set.group, range: set.range, pinned: set.pinned, deeds: deeds(), ...(chip ? { chip } : {}) };
    if (state === 'denied') return { ...base, mode: 'denied', workspaces: [], groups: [], missing: 0 };
    if (state === 'starting') return why === 'edge' ? undefined : { ...base, mode: 'starting', workspaces: spaceViews(false), groups: [], missing: 0 };
    const { groups, missing, side } = groupsOn(display, screen.id), held = numbered.on(display), space = spaceOn(), workspaces = spaceViews(!space);
    return {
      ...base, group: side.group, mode: 'list', workspaces, ...(able.arrange ? { save: true as const, aside: true as const } : {}), groups: groupViews(groups, side.group === 'use', held?.numbers, held?.typed, fresh), missing,
      ...(space ? { workspace: space.id, missing_here: wantsOf(space).filter(w => wantRow(w).state === 'missing').length } : workspaces.length ? { launch: true as const } : {}), ...(keep.on() && keep.state(list).restore ? { restore: true as const } : {}), ...(why === 'first' ? { first: true as const } : {}),
    };
  }
  const side = sidebars({
    screens: () => desk.screens(), post: m => void channel.post(m).catch(() => {}), pointer: () => native.pointer(), view: sideView, settings: sideOf, after, failed: warn('side'),
    open: (id, entry, bounds) => appWindows.open({ id, entry, title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: false, focusable: false }),
    hide: id => appWindows.hide(id), full: screen => desk.now().windows.some(w => w.fullscreen && w.display_id === screen.id && w.space !== 'elsewhere' && !w.minimized && !w.hidden),
    edges: (closed, drops) => { const options: EdgeOptions = able.apps ? { in_fullscreen: kept.here.fullscreen, trackpad: kept.here.trackpad, line: EDGE_LINE ? closed : [], ...(drops.length ? { drops } : {}) } : {}; void native.edges(side.on() ? ['left'] : [], REST_MS, side.on() ? options : able.apps ? { line: [], trackpad: false } : {}).then(answer => { if (answer.trackpad !== pad) { pad = answer.trackpad; home.update(); } }).catch(warn('edges')); },
  });
  /** Something is not as usual, and the user can see why (table 7-4). */
  function chipNow(): Chip | undefined {
    const { state, reason, application, application_id } = keys.state();
    if (kept.here.keysOff) return { kind: 'off', contexts: contextsThere };
    if (able.keys && state === 'paused') { const why = reason === 'application' || reason === 'elevated' ? reason : 'secure_input'; return { kind: 'paused', reason: why, ...(application ? { name: application } : {}), ...(why === 'secure_input' && desk.now().windows.some(w => w.application_id === application_id) ? { window: true as const } : {}) }; }
    if (able.keys && reason === 'other') return { kind: 'paused', reason, ...(application ? { name: application } : {}) };
    if (able.keys && state === 'off' && reason && reason !== 'permission') return { kind: 'paused', reason: 'broken' };
    return kept.here.reposition ? undefined : { kind: 'still' };
  }
  const toAll = (m: ToAll) => void channel.post(m).catch(() => {});
  /** `more`: also of these apps. */
  async function icons(more: readonly string[] = []): Promise<void> {
    const { windows: list, apps } = desk.now();
    const space = started ? shown() : undefined, news = Object.entries(await desk.fetchIcons([...list.map(w => w.application_id), ...apps.map(a => a.application_id), ...(space ? wantsOf(space).map(w => wantRow(w).icon) : []), ...more]));
    for (let at = 0; at < news.length; at += ICONS) toAll({ to: 'all', type: 'icons', icons: Object.fromEntries(news.slice(at, at + ICONS)) });
  }
  const sendIcons = () => { const all = [...desk.icons]; for (let at = 0; at < all.length; at += ICONS) toAll({ to: 'all', type: 'icons', icons: Object.fromEntries(all.slice(at, at + ICONS)) }); };
  /** Everything on screen, as things are now. */
  function draw(): void { if (stopped || !started) return; side.update(); home.update(); }
  const badges = () => side.all().some(s => s.open);

  // -------------------------------------------------------------- the panel
  /** Containers of the workspace, for whoever types their names. */
  const boxes = (all: Row[]): Item[] => { const space = shown(); if (!space) return []; const placed = assigned(desk.now().windows, space); return space.containers.flatMap(c => { const own = all.filter(r => placed.get(r.id)?.container === c.id); return own.length ? [{ id: `box:${c.id}`, app: '', icon: '', name: c.name, title: '', also: [], current: false, box: own }] : []; }); };
  async function list(kind: PanelKind, of: { custom?: string; app?: string; again?: boolean } = {}): Promise<Listing | undefined> {
    await switching.settled();
    const [{ state }] = await Promise.all([desk.windows(), desk.apps().catch(() => [])]);
    if (state !== 'ready') return undefined;
    // The one in front first, also where Medeo is only just learning in which order they were used.
    const all = rows(), at = all.findIndex(r => r.current), recent = at > 0 ? [all[at], ...all.filter((_, i) => i !== at)] : all, bare = bareOf(sources());
    void icons().catch(warn('icons'));
    if (kind === 'find' || kind === 'hold') return { pool: [...recent, ...bare], at: 0 };
    /** The one before this one is chosen; where none of these is in use (the Finder's desktop is), the first. With nothing to go to nothing happens (B7). */
    const from = (pool: Item[], more: Partial<Listing> = {}): Listing | undefined => !of.again && !pool.some(r => !r.current) ? undefined : { pool, at: pool[0]?.current && pool.length > 1 ? 1 : 0, ...more };
    if (kind === 'switch') return from([...recent, ...bare]);
    if (kind === 'app') { const app = of.app ?? recent.find(r => r.current)?.app, own = recent.filter(r => r.app === app); return app === undefined ? undefined : from(own, { app, name: own[0]?.name ?? books().label(app, texts.locale()) }); }
    const one = kept.here.switchers.find(s => s.id === of.custom), space = one && ws.find(kept.shared.workspaces, one.workspace), box = space?.containers.find(c => c.id === one!.container);
    if (!one || !space || (one.container && !box)) return undefined;
    const placed = assigned(desk.now().windows, space), mine = new Set((box ? [box] : space.containers).map(c => c.id));
    return from(recent.filter(r => mine.has(placed.get(r.id)?.container ?? '')), { custom: one.id, name: one.name, only: box?.name ?? space.name });
  }
  const panel = panelsOf({
    async displays() { const [screens, at] = await Promise.all([desk.screens(), pointed()]), all = displays.keysOf(screens); return { all, here: all.find(k => k.screen.id === at?.id)?.key ?? all[0]?.key ?? '' }; },
    open: (id, entry, bounds, focusable) => appWindows.open({ id, entry, title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: false, focusable }),
    hide: id => appWindows.hide(id), post: m => void channel.post(m).catch(() => {}), after, failed: warn('panel'), list, deeds,
    find(pool, query, kind) { const all = [...pool, ...(kind === 'find' || kind === 'hold' ? boxes(rows()) : [])], taught = meant(pool, query, kept.shared.learned, id => !!windows.byId(id)); return { items: find(all, query, taught), ...(taught ? { taught: taught.id } : {}) }; },
    view: ({ list, ...s }) => panelView({ ...s, system, deeds: deeds(), ...(list.name ? { name: list.name } : {}), ...(list.only ? { only: list.only } : {}) }),
    go: async (item, how) => { await goTo(item, how); }, async act(item, deed) { const { asks } = await switching.act(item, deed); return !asks; }, learn, latin: on => able.input ? native.input(on ? 'latin' : 'restore') : Promise.resolve(),
  });
  /** To one window, wherever it is: a hidden one comes back with its workspace (B21), a container as a whole. Whether it is in front now. */
  async function goTo(item: Item, why: string): Promise<boolean> {
    side.chosen();
    if (item.box) { const space = shown(), ids = space && ws.forward([...desk.now().windows], space.containers.filter(c => `box:${c.id}` === item.id), assigned(desk.now().windows, space)); for (const id of ids ?? []) { const row = item.box.find(r => r.id === id); if (row && !await switching.go(row, why)) return false; } return true; }
    // Taken back: into its former group, and where that is one of another workspace, to that one (add. 10.3).
    if (item.stash && item.window) {
      const w = item.window, space = shown();
      await spaces.setAside(w, false);
      const place = space && (assigned([w], space).get(w.id)?.container ?? null) === null ? placeOf(w) : undefined;
      if (place) await spaces.show(place.id, w.id); else await switching.go(item, why);
      await refresh();
      return inUse()?.id === w.id;
    }
    if (item.state === 'away' && item.place && item.window) { await spaces.show(item.place.id, item.window.id); return inUse()?.id === item.window.id; }
    return switching.go(item, why);
  }
  /** These letters did not lead there: the next time they do (B13). */
  function learn(query: string, item: Item): void {
    if (!canLearn(query)) return;
    const window = item.window && windows.ensure(item.window).id, letters = typed(query);
    lookSoon(0);
    void change(shared => ({ apps: named(shared.apps, books(), item), learned: teach(shared.learned, query, item.app, window, now()) }));
    say({ text: tr('learn.toast', { letters: strong(letters), window: nameOf(item) }) });
  }
  /** What was learned under 0.3.0 is known by a print of the title only, until such a window is there. */
  async function remember(): Promise<void> {
    const prints = kept.state?.prints;
    if (!prints) return;
    for (const l of kept.shared.learned) {
      const print = l.window ? undefined : prints.titles[l.text];
      if (!print) continue;
      for (const r of rows().filter(r => r.app === l.app && r.window)) if (await printed(prints.salt, r.window!.title) === print) { const window = windows.ensure(r.window!).id; await kept.change(shared => ({ learned: shared.learned.map(o => o.text === l.text && !o.window ? { ...o, window } : o) })); break; }
    }
  }

  // -------------------------------------------------------------- the keys
  const numbered = numbersOfKeys({ display: displayOfNumbers, numbers: display => numbersOf(groupsOn(display, displays.keysOf(desk.now().screens).find(k => k.key === display)?.screen.id ?? '').groups), side: { isOpen: d => side.isOpen(d), slide: (d, why) => side.slide(d, why), release: d => side.release(d) }, go: id => { const row = rowBy(id), want = row ? undefined : wantBy(id); if (row) void goTo(row, 'number').catch(warn('number')); else if (want) void openWant(want).catch(warn('open')); }, draw: () => side.update(), after, failed: warn('numbers') });
  const paused = (): string[] => { const apps = new Set(kept.shared.apps.filter(a => a.pauseKeys).map(a => a.id)); return apps.size ? [...new Set([...desk.now().windows.filter(w => apps.has(books().ofWindow(w))).map(w => w.application_id), ...desk.now().apps.filter(a => apps.has(books().of({ name: a.application, ids: [a.application_id] }))).map(a => a.application_id)])].sort() : []; };
  const keys = keyboardOf({
    native, panel: { kind: () => panel.kind(), close: () => panel.close(), start: (kind, how) => panel.start(kind, how), key: (key, how) => panel.key(key, how), held: key => panel.held(key), up: key => panel.up(key), end: by => panel.end(by) }, numbers: numbered, after, now, failed: warn('keys'),
    wish: () => ({ here: kept.here, system, workspaces: kept.shared.workspaces, pause: paused(), pinned: displays.keysOf(desk.now().screens).some(k => sideOf(k.key).pinned), ...(feeling ? { feel: true } : {}) }), felt: () => { if (feeling) feeling = 'felt'; }, workspace: id => void spaces.launch(id).catch(warn('workspace')),
    changed: () => { const { state, reason } = keys.state(), there = SIDEBAR_WORKS_WHILE_PAUSED || !(state === 'paused' && reason === 'secure_input'); if (started && side.on() !== there) void side.turn(there).catch(warn('side')); draw(); },
    foundElse: r => { if (kept.here.told.includes('find-else')) return; void set({ told: [...kept.here.told, 'find-else'] }); const read = (keys: string) => chordName(keys, system === 'windows', tr('key.space')), what = { taken: read(KEYS[system].find), keys: read(KEYS[system].findElse) }; say({ text: r.by === 'input_source' ? tr('find.else', what) : tr('find.else.other', { ...what, who: settings.whoHas(r) }) }); },
  });
  const keysSoon = soon(() => keys.apply(), 'keys');
  /** The hint about Fn is on screen: whether that key was felt. */
  let feeling: 'waiting' | 'felt' | undefined;
  /** Once, after the first window was chosen in the sidebar: letters lead there as well (WF-1). Many keyboards keep Fn to themselves, and so do
   * some programs that hear of keys before Medeo does, such as an input method one speaks to while it is held: then another key is offered (plan 3). */
  async function hint(row: Row): Promise<void> {
    const key = kept.here.holds.find === undefined ? HOLDS[system].find : kept.here.holds.find;
    if (kept.here.told.includes('letters') || !key || !able.keys || keys.state().state !== 'on' || keys.refused().some(r => r.id === 'hold')) return;
    const all = await list('find'), text = all && letters(row, q => find(all.pool, q, meant(all.pool, q, kept.shared.learned, id => !!windows.byId(id)))[0]?.id, initialsOf);
    if (!text) return;
    void set({ told: [...kept.here.told, 'letters'] });
    const said = (k: typeof key, who?: string) => ({ text: tr(who ? 'hint.hold.first' : 'hint.hold', { key: holdName(k, system === 'windows', (which, key) => tr(`key.${which}`, { key })), letters: strong(text), who: who ?? '' }) });
    if (key !== 'Fn') { say(said(key)); return; }
    feeling = 'waiting'; void keys.apply(); say({ ...said(key), ms: NO_FN_MS + 1500 });
    after(NO_FN_MS, () => {
      const felt = feeling === 'felt';
      feeling = undefined; void keys.apply();
      if (!felt) say({ ...said(key, keys.others()[0]), actions: [{ id: 'no-fn', label: tr('hint.no_fn'), run: async () => { await set({ holds: { ...kept.here.holds, find: WITHOUT_FN } }); say(said(WITHOUT_FN)); } }] });
    });
  }

  // -------------------------------------------------------------- places and workspaces
  /** What a set of displays is called until the user says otherwise (add. 14.12). */
  const countName = (n: number) => tr(n <= 3 ? `displays.${n}` : 'displays.name', { n }), setName: displays.Naming = screens => screens.length === 1 && displays.builtIn(screens[0]) ? tr('displays.laptop') : countName(screens.length);
  let keep!: ReturnType<typeof keeperOf>;
  const setNow = (next: Now) => kept.put('now', next);
  function showing(workspace: Workspace | undefined): Promise<void> { entered = workspace?.id; const { workspace: was, last, hidden } = kept.now, before = was ?? last, more = hidden ? { hidden } : {}; return setNow(workspace ? { workspace: workspace.id, last: workspace.id, definition: workspace, ...more } : { workspace: null, ...(before ? { last: before } : {}), ...more }); }
  const leave = (w: Window) => { const app = books().ofWindow(w), s = settingOf(kept.shared.apps, app); return !s.move || !s.show || !!books().traits(w.application_id).leave; };
  const flush = () => disk.saveBindings(windows.stored());
  const spaces = spacesOf({
    kept, windows: () => windows, keep: () => keep, switching, native, read: () => desk.windows(), changed: () => desk.windowsChanged(), inUse, hiding: () => hiding, assigned, fresh: markFresh, tr, say, change, told, tell: tellOnce, started: () => started,
    leave: () => { side.chosen(); panel.close(); }, draw, refresh, look: ms => lookSoon(ms), now, failed: warn, launching: () => launch, items: toOpen, lost: id => trash.lost(id),
    preview(space, then) { if (kept.here.laid.includes(space.id) || kept.displays.configurations.some(c => space.id in c.layouts)) return false; void layouting.open(space.id, then).catch(warn('layout')); return true; },
  });

  const trash = trashOf({ kept, windows: () => windows, keep: () => keep, spaces, read: () => desk.windows(), changed: () => desk.windowsChanged(), refresh, change, put: (name, next) => kept.put(name, next).catch(failedToSave), tr, say, now });
  /** Every now and then, as Medeo may run for weeks. */
  const sweepSoon = soon(async () => { await trash.sweep(); sweepSoon(SWEEP_MS); }, 'trash');

  // -------------------------------------------------------------- a workspace is launched
  /** What was there today, by day: apps the user has closed since stay closed while he goes to and fro, and what is opened along with an app is
   * opened once (add. 8.2). Not written down: after the computer was started again everything is opened. */
  let today = { day: '', apps: new Set<string>(), opened: new Set<string>() };
  const ofToday = () => { const day = new Date(now()).toDateString(); if (today.day !== day) today = { day, apps: new Set(), opened: new Set() }; return today; };
  /** What a launch did not get open: its grey row says so until it is there. */
  const tried = new Set<string>(), absent = (app: string) => `absent:${app}`;
  async function toOpen(space: Workspace, again: boolean): Promise<Opening[]> {
    if (!space.openMissing) return [];
    await installed.load();
    // One that is not installed may be by now, but nobody waits for that each time.
    if (wantsOf(space).some(w => w.app && installed.find(w.app).state === 'absent' && !told(absent(w.app)))) await installed.load(true);
    const book = books(), { apps: seen, opened } = ofToday(), items: Opening[] = [], put = (want: Want, stage: Opening['stage'], targets: string[] = []) => items.push({ want, stage, targets, tried: 0, maybe: [] });
    for (const want of wantsOf(space)) {
      const { app, kind } = want, state = app ? installed.find(app).state : 'absent', stage = state === 'absent' || state === 'strange' ? state : 'waiting' as const;
      if (!again && (seen.has(app) || (kind && [...seen].some(a => book.category(a) === kind)))) continue;
      // Said once: from then on it is in the sidebar, where it can be downloaded or chosen (add. 12.1, 14.7).
      if (stage !== 'waiting' && told(absent(app || `kind ${kind}`))) continue;
      put(want, stage);
    }
    // What is attached to a group goes to the app that can open it, once a day.
    for (const c of space.containers) for (const item of itemsOf(c, kept.files)) {
      const app = openerOf(c, item, book, kind => installed.forKind(kind)), key = `${c.id} ${item.target}`;
      if (!app || opened.has(key) || installed.find(app).state !== 'here') continue;
      opened.add(key); const there = items.find(i => i.want.app === app && i.want.container === c.id && i.stage === 'waiting') ?? items.find(i => i.want.id === `open:${c.id}:${app}`);
      if (there) there.targets = [...there.targets, item.target]; else put({ id: `open:${c.id}:${app}`, container: c.id, app, title: item.name }, 'waiting', [item.target]);
    }
    // Windows that are there, but nobody can tell which one it is: the user is asked (SM17).
    for (const b of windows.all()) {
      const place = b.places[space.id], list = desk.now().windows, first = Math.min(...list.filter(w => windows.unsure.has(w.id) && book.ofWindow(w) === b.app).map(w => windows.live(w.id)?.first ?? Infinity));
      if (!place?.container || place.by === 'rule' || b.stash !== undefined || !Number.isFinite(first) || (b.closed !== undefined && b.closed < first) || list.some(w => windows.of(w.id)?.id === b.id) || !space.containers.some(c => c.id === place.container)) continue;
      put({ id: `want:${b.id}`, container: place.container, app: b.app, binding: b.id, title: b.title }, 'expecting');
    }
    return items;
  }
  const corner = launchpad({
    open: bounds => appWindows.open({ id: 'launch', entry: 'ui/launch.html', title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: false, focusable: false }),
    close: () => appWindows.close('launch'), post: m => void channel.post(m).catch(() => {}), area, failed: warn('launch panel'),
  });
  const launch = launchingOf({
    now, after, pause, read: () => desk.windows(), changed: () => desk.windowsChanged(), keep: () => keep, windows: () => windows, book: books, hiding: () => hiding, shown: () => kept.now.workspace, course: switching.course, repositions: () => kept.here.reposition,
    mine: (w, list) => { const space = shown(); return !!space?.containers.some(c => c.id === assigned(list, space).get(w.id)?.container); },
    open: (app, targets) => installed.run(app, [...targets], false), pointer: native.pointer, activate: id => native.activate(id), failed: warn,
    row: want => { const { icon, name, title, get } = wantRow(want); return { icon, name, title, ...(get ? { get } : {}) }; }, name: w => { const row = rowBy(w.id); return { icon: w.application_id, name: row?.name ?? w.application, title: row?.title ?? w.title }; },
    draw: view => { void corner.draw(view && { ...view, system }); if (view?.rows.some(r => r.icon && !desk.icons.has(r.icon))) void icons(view.rows.map(r => r.icon)).catch(warn('icons')); draw(); }, tried: want => { tried.add(want.id); },
    finished({ stopped, undo, items }) {
      for (const { stage, want } of items) if (stage === 'skipped' && (want.app === '' || !installed.find(want.app).entry)) tellOnce(absent(want.app || `kind ${want.kind}`));
      say({ text: tr(stopped ? 'launch.stopped' : 'arranged.toast'), ...(undo ? { actions: [{ id: 'undo', label: tr('moved.undo'), run: () => spaces.undo() }] } : {}) });
    },
  });
  async function fromLaunch(m: FromLaunch): Promise<void> {
    if (m.type === 'hello') sendIcons();
    if (m.type === 'hello' || m.type === 'size') return corner.heard(m);
    if (m.type === 'stop') return launch.stop();
    if (m.type === 'later') return launch.later();
    const want = await launch.press(m.id, m.what, m.window);
    if (want && m.what === 'get') await download(want.app);
    if (want && m.what === 'choose') await choosing.open(want.app, app => launch.use(m.id, app));
  }
  const sheet = sheets({
    open: bounds => appWindows.open({ id: 'sheet', entry: 'ui/sheet.html', title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: false, focusable: true }),
    close: () => appWindows.close('sheet'), post: m => void channel.post(m).catch(() => {}), area, failed: warn('sheet'),
  });
  const allRows = () => { const every = { ...sources(), settings: kept.shared.apps.map(a => a.show ? a : { ...a, show: true }), ignore: [] }; return { rows: rowsOf(every), bare: bareOf(every) }; };
  const more = (ids: string[]) => { if (ids.some(id => !desk.icons.has(id))) void icons(ids).catch(warn('icons')); };
  const offers = offersOf({ book: books, locale: () => texts.locale(), installed, all: allRows, used: seenLast });
  const choosing = choosingOf({ book: books, system: () => system, locale: () => texts.locale(), sheets: sheet, offers, shared: () => kept.shared, change, icons: more, failed: warn('choose') });
  const layouting = layoutsOf({
    keep: () => keep, windows: () => windows, read: () => desk.windows(), screens: () => desk.screens(), spaces: () => kept.shared.workspaces, displays: () => kept.displays, put: next => kept.put('displays', next).catch(failedToSave), sheets: sheet, nameOf: setName, now, others: () => syncing.devices(),
    agreed: id => kept.here.laid.includes(id) ? Promise.resolve() : set({ laid: [...kept.here.laid, id] }),
    async arrange(id, back) {
      // Of one that is not shown nothing moves: it counts the next time.
      if (kept.now.workspace !== id) return;
      const done = await keep.straighten((await desk.windows()).windows);
      desk.windowsChanged(); await refresh();
      if (done?.moved) spaces.tellMoved(done.moved, { undo: () => kept.put('displays', back) });
    },
  });
  const saving = savingOf({
    read: () => desk.windows(), screens: () => desk.screens(), rows, icons: () => sendIcons(), book: books, locale: () => texts.locale(), usage, windows: () => windows, sheets: sheet, tr, say, shared: () => kept.shared, change, now,
    async adopt(space, regions) {
      // From now on the sidebar is by what the windows are for, on every display (WF-3).
      const all = new Set([...Object.keys(kept.here.sides), ...displays.keysOf(await desk.screens()).map(k => k.key)]);
      await set({ laid: [...kept.here.laid, space.id], sides: Object.fromEntries([...all].map(key => [key, { ...(kept.here.sides[key] ?? SIDE), group: 'use' as const }])) });
      if (keep.on()) await keep.adopt(space, regions); else await showing(space);
      lookSoon(0); draw();
      const display = keyOfScreen((await pointed())?.id);
      if (display) await side.slide(display, 'asked');
    },
  });

  // -------------------------------------------------------------- windows change
  const lookSoon = soon(() => look(), 'look'), keepSoon = soon(() => flush(), 'windows');
  /** Finds out which windows these are, and puts back those of an app that has come again. */
  async function look(): Promise<void> {
    const { state, windows: list } = await desk.windows();
    if (state !== 'ready' || stopped) return;
    usage.look(list);
    if (ws.active(kept.shared.workspaces).length) void installed.load();
    const { apps: seen } = ofToday(), book = books();
    for (const w of list) if (w.role !== 'dialog') seen.add(book.ofWindow(w));
    const done = await keep.observe(list);
    if (done) { desk.windowsChanged(); if (!launch.active()) spaces.tellMoved(done.moved); }
    void launch.tick();
    keepSoon(KEEP_MS); await remember(); draw();
  }
  /** It has seen windows: from now on not being able to is something to explain, not a step that is still to be done (table 7-4). */
  function seeing(): void { seen = true; if (!kept.here.told.includes('first')) void set({ told: [...kept.here.told, 'first'] }); }
  async function refresh(): Promise<void> {
    await Promise.all([desk.windows(), desk.apps(badges()).catch(() => [])]);
    if (stopped) return;
    const { state } = desk.now();
    // The permission was withdrawn: the sidebar comes once by itself and says so, instead of ⌘Tab just being another one (B31, SM19).
    if (state === 'denied' && seen) { seen = false; panel.close(); const display = displayInUse(); if (display) void side.slide(display, 'asked').catch(warn('side')); }
    if (state === 'ready') seeing();
    draw(); void icons().catch(warn('icons'));
    if (able.keys && desk.now().state === 'ready' && keys.state().reason === 'permission') void keys.retry(); else if (able.keys && kept.shared.apps.some(a => a.pauseKeys)) keysSoon(0);
    await panel.refresh();
  }

  // -------------------------------------------------------------- the account
  const syncing = syncer({
    id: () => freshId(), call: (method, args) => capabilities.invoke(`storage.${method}`, { ...args, collection: COLLECTION }), shared: () => kept.shared, own: () => ({ device: kept.device!, displays: kept.displays }), imported: () => kept.state?.imported.ids ?? [],
    apply: next => kept.put('shared', next),
  }, storage);
  let backfilling: Promise<unknown> = Promise.resolve();
  const migrateContext = (screens: readonly ManagedScreen[]) => ({ now: now(), system, screens, catalog, name: (n: number) => tr('workspace.default', { n }), displays: (n: number, there?: readonly ManagedScreen[]) => there ? setName(there) : countName(n) });
  function migrationView(): SettingsView['migration'] {
    const imp = kept.state?.imported;
    if (!imp) return undefined;
    const skipped = imp.skipped.containers + imp.skipped.parts.length, acc = imp.account?.status;
    if (acc === 'failed') return { status: 'failed', ...(skipped ? { skipped } : {}), retry: true };
    if ((acc === 'waiting' || acc === 'signed_out' || acc === 'off') && able.sync && (hadLegacy || imp.containers > 0 || imp.workspaces > 0)) return { status: acc, ...(skipped ? { skipped } : {}), retry: true };
    if (skipped > 0) return { status: 'skipped', skipped, ...(able.sync ? { retry: true } : {}) };
    return undefined;
  }
  function needsBackfill(): boolean {
    if (!able.sync || !kept.state || disk.locked()) return false;
    const acc = kept.state.imported.account;
    if (!acc || acc.status !== 'done') return true;
    const current = syncing.account();
    return !!current && !(acc.checked ?? []).includes(current);
  }
  function holdSyncForBackfill(): boolean {
    if (!able.sync || !kept.state || disk.locked()) return false;
    if (backfillFailed) return true;
    const imp = kept.state.imported, status = imp.account?.status;
    if (status !== 'waiting' && status !== 'failed') return false;
    return hadLegacy || imp.containers > 0 || imp.workspaces > 0;
  }
  function backfill(manual = false): Promise<void> {
    const job = backfilling.then(async () => {
      if (!able.sync || !kept.state || !kept.device || stopped || disk.locked()) return;
      if (windows) await flush().catch(warn('windows'));
      await kept.flush().catch(warn('write'));
      const read = await oldAccount(), screens = await desk.screens().catch(() => []);
      backfillFailed = false;
      let result: Awaited<ReturnType<typeof disk.backfill>>;
      try {
        result = await disk.backfill(migrateContext(screens), kept.device, read, syncing.account() || undefined);
      } catch (error) {
        backfillFailed = true;
        warn('migrate')(error);
        if (manual) say({ text: tr('migrate.failed'), actions: [{ id: 'migrate-retry', label: tr('migrate.retry'), run: () => void backfill(true) }] });
        return;
      }
      kept.applyBackfill(result.kept, result.nowChanged);
      if (result.changed > 0) syncSoon(0);
      draw();
      if (manual) {
        if (result.status === 'done') say({ text: tr(result.changed > 0 ? 'migrate.ok' : 'migrate.ok.none') });
        else if (result.status === 'failed') say({ text: tr('migrate.failed'), actions: [{ id: 'migrate-retry', label: tr('migrate.retry'), run: () => void backfill(true) }] });
        else say({ text: tr(`migrate.${result.status}`) });
      } else if (started && result.status === 'failed' && !failedMigrateTold) {
        failedMigrateTold = true;
        say({ text: tr('migrate.failed'), actions: [{ id: 'migrate-retry', label: tr('migrate.retry'), run: () => void backfill(true) }] });
      }
    }).catch(warn('migrate'));
    backfilling = job;
    return job;
  }
  function noticeMigration(): void {
    const imp = kept.state?.imported;
    if (!imp) return;
    if (imp.account?.status === 'failed' && !failedMigrateTold) {
      failedMigrateTold = true;
      say({ text: tr('migrate.failed'), actions: [{ id: 'migrate-retry', label: tr('migrate.retry'), run: () => void backfill(true) }] });
    }
    const skipped = imp.skipped.containers + imp.skipped.parts.length;
    if (skipped > 0 && !told('migrate-skipped')) {
      tellOnce('migrate-skipped');
      say({ text: tr('migrate.skipped', { n: skipped }), actions: [{ id: 'settings', label: tr('toast.settings'), run: () => home.show('common') }] });
    }
  }
  let rounds: Promise<unknown> = Promise.resolve();
  const syncSoon = soon(() => rounds = rounds.then(async () => {
    if (!syncing.on()) return;
    if (needsBackfill()) await backfill();
    // Do not upload stale local-only 0.3.0 migrated values before 0.3.0 account backfill has resolved.
    if (holdSyncForBackfill()) {
      home.update();
      if (kept.state?.imported.account?.status === 'waiting' || backfillFailed) syncSoon(SIGNED_OUT_MS);
      return;
    }
    if (await syncing.round()) { await trash.sweep(); draw(); }
    if (needsBackfill()) await backfill();
    home.update();
    if (syncing.state().status === 'signed_out') syncSoon(SIGNED_OUT_MS);
  }).catch(warn('sync')), 'sync');

  // -------------------------------------------------------------- what the user does
  const rowBy = (id: string) => rows().find(r => r.id === id);
  async function fromSide(m: FromSide): Promise<void> {
    if (m.type === 'hello') { sendIcons(); side.heard(m.n, 'hello'); return; }
    if (m.type === 'enter' || m.type === 'leave') { side.heard(m.n, m.type); return; }
    const display = side.displayOf(m.n);
    if (!display) return;
    switch (m.type) {
      case 'pick': { const row = rowBy(m.id), want = row ? undefined : wantBy(m.id); if (want) await openWant(want); else if (!row) await refresh(); else if (await goTo(row, 'sidebar')) await hint(row); break; }
      case 'get': { const want = wantBy(m.id); if (want) await download(want.app); break; }
      case 'do': { const row = rowBy(m.id); if (row) { const { asks } = await switching.act(row, m.deed); if (asks) side.chosen(); } break; }
      // Where there is nothing to group by use yet, by app is what the user sees and not what they have chosen.
      case 'group': if (m.group !== shownGroup(display)) await setSide(display, { group: m.group }); break;
      case 'range': await setSide(display, { range: m.range }); break;
      case 'pin': await setSide(display, { pinned: m.on }); break;
      case 'away': side.away(display); break;
      case 'move': { const order = kept.here.order, group = shownGroup(display), key = (id?: string) => { const r = id === undefined ? undefined : rowBy(id); return r && keyOf(r); }, from = key(m.id); if (from) { void set({ order: { ...order, [group]: moved(order[group], from, { before: key(m.before), after: key(m.after) }) } }); numbered.again(); draw(); } break; }
      case 'move-group': { const space = spaceOn(); if (shownGroup(display) === 'app') void set({ order: { ...kept.here.order, apps: moved(kept.here.order.apps, m.id, m) } }); else if (space) { const at = space.containers.findIndex(c => c.id === m.after), before = m.before ?? space.containers[at + 1]?.id ?? null; await spaces.edit(space.id, all => ws.moveContainer(all, space.id, m.id, before)); } numbered.again(); draw(); break; }
      case 'ignore': { const row = rowBy(m.id); if (row) ignoreApp(row); break; }
      case 'workspace': await (m.id === null ? spaces.all() : spaces.launch(m.id)); break;
      case 'restore': await spaces.restore(); break;
      case 'save': side.chosen(); await saving.start(); break;
      case 'layout': if (kept.now.workspace) { side.chosen(); await layouting.open(kept.now.workspace); } break;
      case 'edit': side.chosen(); editing.look(m.id); await home.show('spaces'); break;
      case 'remove': await trash.remove(m.id); break;
      case 'assign': { const row = rowBy(m.id); if (row) await (m.container === STASH ? spaces.stash(row) : spaces.assign(row, m.container)); break; }
      case 'zones': side.zones(m.n, m.zones); break;
      case 'chip': await chipAsked(m.what); break;
    }
  }
  async function fromSheet(m: FromSheet): Promise<void> {
    if (m.type === 'hello') sendIcons();
    if (m.type === 'hello' || m.type === 'size' || m.type === 'cancel') return sheet.heard(m);
    if (!started) return;
    if (m.type === 'save') await saving.save(m.name, m.names);
    else if (m.type === 'layout') await layouting.confirm(m.regions);
    else if (m.type === 'set-name') await layouting.rename(m.name);
    else if (m.type === 'seek') await choosing.seek(m.text);
    else if (m.type === 'use') await choosing.use(m.app);
  }
  async function chipAsked(what: 'use' | 'go' | 'unpause' | 'reposition'): Promise<void> {
    const { application_id, application } = keys.state();
    if (what === 'reposition') await set({ reposition: true });
    else if (what === 'unpause') { const app = application_id && books().of({ name: application, ids: [application_id] }); if (app) await change(shared => ({ apps: setApp(shared.apps, app, { pauseKeys: false }) })); }
    else if (what === 'go') { const row = rows().find(r => r.icon === application_id); if (row) await goTo(row, 'sidebar'); }
    else if (kept.here.keysOff && await contexts.runs()) await home.ask();
    else await useKeys();
  }
  /** The shortcuts are ours, whoever had them until now. */
  async function useKeys(): Promise<void> { if (kept.here.keysOff) { const { keysOff: _, ...rest } = kept.here; await kept.put('here', rest).catch(failedToSave); } await keys.retry(); }
  /** Not on any list any more (B15). */
  function ignoreApp(row: Row): void { void change(shared => ({ apps: setApp(named(shared.apps, books(), row), row.app, { show: false }) })); say({ text: tr('ignored.toast', { app: row.name }), actions: [{ id: 'undo', label: tr('toast.undo'), run: () => change(shared => ({ apps: setApp(shared.apps, row.app, { show: true }) })) }, { id: 'settings', label: tr('toast.settings'), run: () => home.show('ignore') }] }); }

  // -------------------------------------------------------------- the introduction and the settings
  const granted = async (): Promise<boolean> => (await operations.wait<{ authorization: string }>(await capabilities.invoke('window_management.status'))).authorization === 'granted';
  /** Two programs that take the same keys: whoever is asked first is not certain, so Contexts has to go before ours count (figure 7). */
  const contexts = {
    runs: async (): Promise<boolean> => system === 'mac' && (await machine.running([{ name: CONTEXTS.name }]).then(job => operations.wait<boolean[]>(job)).catch(() => [false]))[0] === true,
    quit: async (): Promise<void> => { if (able.act) await native.actApp('quit', [CONTEXTS.id]); },
  };
  /** While it has the shortcuts: once it has quit the user is asked, but only once (add. 7.2). */
  const contextsSoon = soon(async () => {
    const { keysOff } = kept.here;
    if (!started || !keysOff) return;
    contextsThere = await contexts.runs(); draw(); contextsSoon(CONTEXTS_MS);
    if (contextsThere || keysOff.asked) return;
    await set({ keysOff: { asked: true } });
    say({ text: tr('contexts.gone'), actions: [{ id: 'use', label: tr('contexts.use'), run: useKeys }, { id: 'not-yet', label: tr('contexts.not_yet'), run: () => {} }] });
  }, 'contexts');
  /** Workspaces that came with the account, where it was never on (WF-6). They are from the computer that was used last. */
  function brought(): Brought | undefined {
    const all = kept.here.on === undefined ? ws.active(kept.shared.workspaces) : [], from = [...syncing.devices()].sort((a, b) => b.device.seen - a.device.seen)[0]?.device.name;
    return all.length && from ? { from, workspaces: all.map(w => ({ name: w.name, icon: w.icon, groups: w.containers.length })) } : undefined;
  }
  const home = homeOf({
    system: () => system, keeps: () => able.keepRunning, post: m => void channel.post(m).catch(() => {}), area, state: () => !kept.here.on || hostEnabled === false ? 'off' : started ? 'on' : 'waiting', brought, granted, contexts, after, failed: warn('home'), settings: () => settings.view(),
    open: (bounds, quiet) => appWindows.open({ id: 'home', entry: 'ui/home.html', title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, resizable: false, ...(quiet ? { panel: true, transparent: true, movable: false, hide_on_blur: false, focusable: false } : {}) }),
    close: () => appWindows.close('home').catch(() => {}),
    async begin(ours) { const { keysOff: _, ...rest } = kept.here; hostEnabled = true; hostState = { keep_running: true, turned_on: true, start_reason: 'enable' }; contextsThere = !ours; await kept.put('here', { ...rest, on: true, takeover: true, ...(ours ? {} : { keysOff: { asked: false } }), told: [...new Set([...rest.told, 'intro'])] }); },
    async ready(first, quit) {
      if (started) await keys.retry(); else await turn(true);
      contextsSoon(CONTEXTS_MS);
      if (quit) say({ text: tr('contexts.on') });
      if (!first) return;
      const screen = await pointed(), display = keyOfScreen(screen?.id);
      if (display) await side.slide(display, 'first');
    },
  });
  const editing = editorOf({
    kept, system: () => system, book: books, locale: () => texts.locale(), tr, say, post: m => void channel.post(m).catch(() => {}), windows: () => windows, list: () => desk.now().windows, all: allRows, assigned, installed, spaces, trash, views: () => spaceViews(false).filter(v => ws.find(kept.shared.workspaces, v.id)), change,
    put: (name, next) => kept.put(name, next).catch(failedToSave), refused: id => settings.refused(id), changed: () => draw(), failed: warn('editor'),
    icons: more, offers, choose: app => void choosing.open(app, () => draw()).catch(warn('choose')),
  });
  const settings = settingsOf({
    spaces: () => editing.view(), edit: spaces.edit, kept, keys, system: () => system, able: () => able, book: books, locale: () => texts.locale(), tr, icons: () => desk.icons, known: id => !!windows.byId(id), chip: chipNow, denied: () => desk.now().state === 'denied', trackpad: () => pad, synced: () => syncing.on() ? syncing.state() : undefined, migration: migrationView, say, post: m => void channel.post(m).catch(() => {}), change, set,
    all: allRows,
  });
  async function fromHome(m: FromHome): Promise<void> {
    if (m.type === 'hello') sendIcons();
    if (m.type === 'off') return turnOff();
    if (m.type === 'sync') { syncSoon(0); return; }
    if (m.type === 'migrate-retry') { await backfill(true); return; }
    if (m.type === 'chip') { await chipAsked(m.what); return; }
    if (m.type === 'hello' || m.type === 'later' || m.type === 'on' || m.type === 'contexts' || m.type === 'tab') return home.heard(m);
    if (started) await (m.type === 'space' || m.type === 'edit' || m.type === 'restore' || m.type === 'purge' || m.type === 'seek' || (m.type === 'preview' && m.into) ? editing : settings).heard(m);
  }
  /** Hidden windows come back, the keys are the system's again, and nothing is watched any more (B32, R17). */
  async function turnOff(): Promise<void> {
    // What is under way ends first: it would hide and move windows that are back already.
    started = false; hostEnabled = false; switching.moved(); launch.end(); panel.close(); toast.away(); void sheet.close();
    await Promise.all([set({ on: false }), keep.on() ? keep.release().catch(warn('off')) : undefined]);
    await turn(false); await home.off();
  }

  // -------------------------------------------------------------- from start to end
  async function load(): Promise<void> {
    able = await ableTo(); await texts.load();
    if (able.platformState) {
      // Distinguish a newer host whose `platform.state` failed (e.g. `stale_instance`) from an older host without it:
      // retry transient errors briefly, and if still unavailable stay disabled and retry later rather than taking over.
      hostState = undefined;
      for (let i = 0; i < 4 && !stopped; i++) {
        try { hostState = await native.platformState(); break; }
        catch (error) { warn(`platform.state ${i}`)(error); if (i < 3) await pause(i === 0 ? 50 : 150); }
      }
      hostEnabled = hostState ? hostState.keep_running : false;
    } else {
      hostState = undefined;
      hostEnabled = undefined;
    }
    const info = await machine.info().catch(() => undefined) as { platform?: string; device_name?: string } | undefined;
    if (info?.platform) system = info.platform === 'win32' ? 'windows' : 'mac';
    const values = await config.all().catch(() => ({} as Record<string, unknown>)); hiding = values.hide === 'minimize' || values.hide === 'off' ? values.hide : 'auto';
    const table = able.catalog ? newer(await downloaded().catch(() => undefined)) : undefined;
    if (table) catalog = table;
    const screens = await desk.screens().catch(() => []), before = await disk.load();
    hadLegacy = await disk.old().catch(() => false);
    const device: Device = before.device ? { ...before.device, seen: now(), ...(info?.device_name ? { name: info.device_name } : {}) } : newDevice(info?.device_name ?? tr('device.name'), system, now(), freshId());
    const all = await disk.migrate(migrateContext(screens), device, async () => able.sync ? oldAccount() : { status: 'off' });
    kept.setDevice(device); kept.fill(all);
    // How it is now is how it was shown: from here on what another device changes waits (R14).
    const space = kept.now.definition ? undefined : ws.find(kept.shared.workspaces, kept.now.workspace);
    if (space) kept.drift('now', { definition: space });
    windows = recognizer({ now, id: () => freshId(), system, book: books, print: (text, salt) => printed(salt, text), workspace: () => used()?.id ?? null, rule: w => { const space = used(); return space ? ws.byRule(w, space, books())?.id ?? null : null; }, exists: id => [...kept.shared.workspaces, ...(kept.now.definition ? [kept.now.definition] : [])].some(s => s.containers.some(c => c.id === id)), later: ms => lookSoon(ms), changed: s => keepSoon(s ? 0 : KEEP_MS) }, all.bindings);
    keep = keeperOf({
      now, screens: () => desk.screens(), place: native.place, show: native.show, hide: native.hide, windows, workspace: shown, setWorkspace: w => showing(ws.find(kept.shared.workspaces, w?.id)),
      async renew() { const now = ws.find(kept.shared.workspaces, kept.now.workspace); if (now && now !== kept.now.definition) await setNow({ ...kept.now, definition: now }); return now; }, assigned, displays: () => kept.displays, setDisplays: next => kept.put('displays', next), laid: id => kept.here.laid.includes(id), hidden: () => kept.now.hidden ?? [], setHidden: ids => kept.drift('now', { hidden: ids }), hiding: () => hiding, dragging: () => desk.dragging(), pause, nameOf: setName, reserve: () => side.pinned(),
      repositions: () => kept.here.reposition, leave, aside: w => roleOf(w, books()) === 'ignore' || isIgnored(books().ofWindow(w), w.title, kept.shared.apps, kept.shared.ignore), traits: w => books().traits(w.application_id), later: ms => lookSoon(ms), flush,
    });
    await keep.load(able.arrange); sweepSoon(ASKED_MS);
    // Places of windows nobody knows any more are no places.
    const { order } = kept.here, there = (id: string) => !!windows.byId(id), clean = (ids: string[]) => lasting(ids, there, LIMITS.order);
    kept.drift('here', { order: { apps: order.apps, app: clean(order.app), use: clean(order.use), none: clean(order.none) } });
  }
  /** On, but the system does not let Medeo see windows yet: it goes on as soon as it does, also without the window that says so. */
  const grantSoon = soon(async () => {
    if (started || !windows || !kept.here.on || hostOff()) return;
    if (!await granted().catch(() => false)) { grantSoon(GRANT_MS); return; }
    if (started || !windows || !kept.here.on || hostOff()) return;
    if (home.showing() === 'grant') await home.check(); else { await turn(true); const display = keyOfScreen((await pointed())?.id); if (display) await side.slide(display, 'first'); }
  }, 'grant');
  /** Turned on before. Whoever has never given the permission is still at that step, and has no sidebar (table 7-4). */
  async function wake(): Promise<void> { if (stopped || !windows || hostOff()) return; if (kept.here.takeover === undefined || kept.here.told.includes('first') || await granted().catch(() => false)) { await turn(true); contextsSoon(0); } else grantSoon(GRANT_MS); }
  /** Nobody has asked for anything: Medeo keeps us running. That is so for whoever had 0.3.0, and for a plugin that was installed by
   * hand. The first has the new sidebar at once, but ⌘Tab only once they say so; the other is asked before anything is read.
   * Never overrides an explicit `on === false` or a disabled host state. */
  async function byItself(): Promise<void> {
    if (stopped || asked || started || !windows || kept.here.on === false || hostOff()) return;
    const had = hadLegacy || await disk.old().catch(() => false);
    if (kept.here.on === undefined && !had) await synced();
    if (stopped || asked || started || (kept.here.on as boolean | undefined) === false || hostOff()) return;
    if (kept.here.on === undefined && !had) { await home.introduce(); return; }
    await set({ on: true }); await wake();
    if (kept.here.takeover === undefined && !kept.here.told.includes('intro')) { void set({ told: [...kept.here.told, 'intro'] }); await home.introduce(); }
  }
  async function turn(on: boolean): Promise<void> {
    if (on && hostEnabled === false) return;
    started = on;
    if (on && !keep.on()) await keep.load(able.arrange);
    if (on) { await Promise.all([desk.windows(), desk.apps().catch(() => [])]); if (desk.now().state === 'ready') seeing(); lookSoon(0); }
    await side.turn(on);
    if (on) { void icons().catch(warn('icons')); noticeMigration(); }
    if (able.keys) await keys.turn(on);
  }
  async function applyHostState(): Promise<void> {
    if (stopped || !windows || !hostState) return;
    hostEnabled = hostState.keep_running;
    if (kept.here.on === false) {
      // Explicit off always takes priority, except when the user explicitly re-enabled the plugin in Medeo.
      if (hostState.keep_running && hostState.start_reason === 'enable') { hostEnabled = true; await set({ on: true }); await wake(); }
    } else if (kept.here.on === true) {
      if (hostState.keep_running) await wake();
    } else if (hostState.keep_running && (hostState.start_reason === 'startup' || hostState.start_reason === 'enable' || hostState.start_reason === 'install' || hostState.start_reason === 'recover')) {
      after(0, () => void byItself().catch(warn('start')));
    }
  }
  const stateSoon = soon(async () => {
    if (stopped || !windows || !able.platformState || hostState || started) return;
    try {
      hostState = await native.platformState();
      if (stopped || started) return;
      await applyHostState();
      home.update();
    } catch (error) {
      warn('platform.state retry')(error);
      if (!stopped && !started) stateSoon(GRANT_MS);
    }
  }, 'state');
  /** What the account has is here, or nobody knows how long that will take. */
  const synced = async (): Promise<void> => { await ready; syncSoon(0); await pause(20); await Promise.race([rounds, pause(SYNCED_MS)]); };
  /** The platform is ours only once activate has returned: it starts shortly after. */
  const ready = (async () => {
    for (let attempt = 0; attempt < 20 && !stopped; attempt++) {
      await new Promise<void>(done => after(attempt ? (attempt < 4 ? 150 : 1000) : 30, done));
      try { await load(); break; } catch (error) { warn(`start ${attempt}`)(error); if (/permission_denied/.test(code(error))) return; }
    }
    if (stopped || !windows) return;
    await syncing.load(able.sync); syncSoon(0);
    if (able.platformState) {
      if (hostState) await applyHostState();
      else stateSoon(GRANT_MS);
    } else {
      // Older Medeo without `platform.state`: explicit off still wins; never infer consent when `on === false`.
      if (kept.here.on === true) await wake();
      else if (kept.here.on === undefined) after(ASKED_MS, () => void byItself().catch(warn('start')));
    }
  })().catch(warn('start'));

  const on = (dispose: () => void) => { context.subscriptions.push({ dispose }); };
  const command = (id: string, job: (args: unknown) => unknown) => context.commands.register(id, async args => { asked = true; await ready; await job(args); return { ok: true }; });
  /** Before it is on, everything leads to what it is. */
  const whenOn = (job: () => unknown) => () => started ? job() : home.show();
  command('window-switcher.open', whenOn(() => panel.start('find')));
  // Medeo asks for it when somebody signs in whose account has workspaces: they have to be here first.
  command('window-switcher.settings', async args => { if (isObject(args) && args.open === 'new_device') await synced(); await home.show(); });
  command('window-switcher.save-workspace', whenOn(() => saving.start()));
  command('window-switcher.sync', whenOn(() => home.show('common')));
  const signal = (name: string, job: () => unknown) => on(events.onSignal(name as 'windows', async () => { if (started) await job(); }));
  signal('windows', async () => { desk.windowsChanged(); lookSoon(LOOK_MS); await refresh(); });
  let rest: (() => void) | undefined;
  signal('displays', async () => {
    desk.screensChanged(); await side.displays(); keep.seen(desk.now().screens); void layouting.refresh().catch(warn('layout')).then(() => Promise.all([sheet.moved(), corner.moved()]));
    // The sidebars follow at once, the windows only when nobody plugs and unplugs any more.
    rest?.(); rest = after(DISPLAYS_REST_MS - DISPLAYS_TOLD_MS, () => void (async () => { const { state, windows: list } = await desk.windows(); if (state !== 'ready' || !started) return; const done = await keep.displays(list); if (done) { const { screens } = desk.now(); desk.windowsChanged(); if (!launch.active()) spaces.tellMoved(done.moved, { set: displays.current(kept.displays, screens)?.name || setName(screens) }); } })().catch(warn('displays')));
  });
  /** A window itself was dragged onto a group of the sidebar (B20). An area is named by the number of the sidebar and the group. */
  async function dragged({ kind, window, area }: DropEvent): Promise<void> {
    const [n, group] = area?.split(/:(.*)/s) ?? [];
    if (kind === 'over') { for (const s of side.all()) side.over(s.n, String(s.n) === n ? group : null); return; }
    side.over(Number(n), null); desk.windowsChanged(); await refresh();
    const row = rowBy(window);
    if (row) await (group === STASH ? spaces.stash(row) : spaces.assign(row, group === 'rest' ? null : group));
  }
  signal('edges', async () => { for (const e of await native.edgeEvents()) if (e.kind === 'over' || e.kind === 'drop') await dragged(e); else { const key = keyOfScreen(e.display_id); if (key) { if (!side.isOpen(key)) void desk.apps(true).then(() => draw()).catch(() => {}); await side.slide(key, e.kind === 'trackpad' ? 'trackpad' : 'edge'); } } });
  signal('keys', () => keys.pull());
  signal('sync', () => syncSoon(0));
  on(events.onSignal('permissions', async () => {
    if (stopped || !windows) return;
    if (!started) {
      if (kept.here.on && hostEnabled !== false) grantSoon(0);
      return;
    }
    desk.windowsChanged(); await refresh();
  }));
  on(texts.onChange(() => void texts.load().then(() => { side.redraw(); panel.redraw(); }).catch(() => {})));
  on(kept.onChange(name => { if (!started) return; if (name === 'shared' || name === 'displays') syncSoon(SYNC_MS); if (name === 'shared') lookSoon(LOOK_MS); if (able.keys && (name === 'shared' || name === 'here')) keysSoon(0); draw(); }));
  on(channel.onMessage<FromToast | FromSide | FromPanel | FromHome | FromSheet | FromLaunch>(m => {
    const { from } = m ?? {};
    if (from === 'toast') void toast.heard(m as FromToast).catch(warn('toast'));
    else if (from === 'home') void ready.then(() => fromHome(m as FromHome)).catch(warn('home'));
    else if (from === 'launch') void fromLaunch(m as FromLaunch).catch(warn('launch'));
    else if (from === 'sheet') void fromSheet(m as FromSheet).catch(warn('sheet'));
    else if (from === 'side' && started) void fromSide(m as FromSide).catch(warn('side'));
    else if (from === 'panel' && started) { const p = m as FromPanel; if (p.type === 'hello') sendIcons(); void panel.heard(p.n, p); }
  }));
  context.subscriptions.push(launcher.provide({
    async search(query, { scoped, limit }) {
      await ready;
      if (!started || kept.here.on === false || hostEnabled === false || (!query.trim() && !scoped)) return [];
      const all = await list('find');
      if (!all) return [];
      const found = query.trim() ? find(all.pool, query, meant(all.pool, query, kept.shared.learned, id => !!windows.byId(id))) : all.pool;
      return found.slice(0, scoped ? limit : Math.min(limit, 6)).map(r => ({ id: r.id, title: r.title || r.name, subtitle: r.name, ...(r.window?.application_path ? { icon: { file: r.window.application_path } } : {}), actions: [{ id: 'switch', title: tr('launcher.switch') }] }));
    },
    async action(id, _action, { query }) {
      await ready;
      if (!started || kept.here.on === false || hostEnabled === false) return { close: true };
      const all = await list('find'), item = all?.pool.find(r => r.id === id);
      if (!item) return { toast: tr('error.resource_missing'), refresh: true };
      if (query.trim() && find(all!.pool, query)[0] !== item) learn(query, item);
      await goTo(item, 'launcher');
      return { close: true };
    },
  }));
  return { stop(): void { stopped = true; if (windows) void flush().catch(() => {}); void kept.flush().catch(() => {}); for (const timer of timers) clearTimeout(timer); timers.clear(); }, ready };
}
