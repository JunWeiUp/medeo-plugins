// Window Management, put together: what Medeo tells, what the user has set, and the windows that show it. Each part decides about its
// own matter (sidebar, panel, places, switching); this passes things from one to the other and says when something is to be done.
import { appWindows, capabilities, channel, config, events, launcher, storage, system as machine } from '@one2x/medeo-plugin-sdk';
import type { PluginContext } from '@one2x/medeo-plugin-sdk';
import { recognizer, type Recognizer } from './data/bindings.ts';
import { PACKAGED, book as bookOf, newer, setApp, settingOf, type Book, type Catalog } from './data/catalog.ts';
import * as displays from './data/displays.ts';
import { LIMITS } from './data/parse.ts';
import { COLLECTION } from './data/records.ts';
import { newDevice, store as storeOf } from './data/store.ts';
import { syncer } from './data/syncer.ts';
import { STASH, type Device, type Here, type Now, type SideSettings, type System, type Workspace } from './data/types.ts';
import * as ws from './data/workspaces.ts';
import { EDGE_LINE, KEYS, NUMBERS_ON_DISPLAY_IN_USE, REST_MS, SIDE, SIDEBAR_WORKS_WHILE_PAUSED } from './defaults.ts';
import { desk as deskOf } from './desk.ts';
import { chordName } from './data/chords.ts';
import { find, typed } from './find.ts';
import { strong, texts as textsOf } from './i18n.ts';
import { keeper as keeperOf, type Hiding } from './keeper.ts';
import { keeping } from './keeping.ts';
import { keyboard as keyboardOf, spaceKeys } from './keyboard.ts';
import { canLearn, meant, teach } from './learned.ts';
import type { Chip, Deed, FromPanel, FromSide, FromToast, PanelKind, SideView, ToAll } from './messages.ts';
import { ableTo, code, downloaded, known, native, oldRecords, type Able, type EdgeOptions, type ManagedScreen, type Window } from './native.ts';
import { numbers as numbersOfKeys } from './numbers.ts';
import { panels as panelsOf, type Item, type Listing } from './panel.ts';
import { bareOf, isIgnored, roleOf, rowsOf, type Row, type Sources } from './rows.ts';
import { sidebars, type Why } from './side.ts';
import { follow, followApps, groupsOf, inRange, keyOf, lasting, moved, numbersOf, type Group } from './sidebar.ts';
import { switching as switchingOf } from './switching.ts';
import { freshId, printed } from './text.ts';
import { toaster, type Said } from './toast.ts';
import { groupViews, panelView } from './views.ts';

/** Windows that changed are looked at so much later, and what is known of them is written down later still, but before their order is
 * (`LATER_MS` in src/keeping.ts), which means nothing without it. */
const LOOK_MS = 300, KEEP_MS = 2000, SYNC_MS = 2000;
/** How often to ask whether somebody has signed in: Medeo does not tell a plugin that asked before anybody was. */
const SIGNED_OUT_MS = 30_000;
/** As many icons as fit into one message. */
const ICONS = 24;
const NOTHING: Able = { arrange: false, apps: false, keys: false, act: false, input: false, sync: false, launch: false, catalog: false, keepRunning: false };

export function run(context: PluginContext) {
  const now = () => Date.now(), texts = textsOf(), tr = texts.tr, timers = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false, able = NOTHING, system: System = /Windows/.test(navigator.userAgent) ? 'windows' : 'mac', hiding: Hiding = 'auto', started = false;
  const warn = (what: string) => (error: unknown) => { if (!stopped) console.warn(what, code(error)); };
  function after(ms: number, job: () => void): () => void { const timer = setTimeout(() => { timers.delete(timer); if (!stopped) job(); }, ms); timers.add(timer); return () => { clearTimeout(timer); timers.delete(timer); }; }
  /** Runs it once after a while, however often it is asked for until then; a shorter wait counts. */
  function soon(job: () => unknown, what: string) { let stop: (() => void) | undefined, at = 0; return (ms: number) => { const due = now() + ms; if (stop && at <= due) return; stop?.(); at = due; stop = after(ms, () => { stop = undefined; void Promise.resolve().then(job).catch(warn(what)); }); }; }

  // -------------------------------------------------------------- what there is
  const disk = storeOf(storage), kept = keeping({ store: disk, after, failed: warn('write') }), desk = deskOf(native, () => able, now);
  let catalog: Catalog = PACKAGED, book: Book = bookOf([], catalog), bookFor = kept.shared.apps;
  const books = (): Book => { if (bookFor !== kept.shared.apps) { bookFor = kept.shared.apps; book = bookOf(bookFor, catalog); } return book; };
  let windows!: Recognizer;
  /** The workspace that is shown, as it was when it was shown (R14). */
  const shown = (): Workspace | undefined => kept.now.workspace ? kept.now.definition ?? ws.find(kept.shared.workspaces, kept.now.workspace) : undefined;
  /** What "by use" groups by: the one that is shown, else the one that was last, else the first. */
  const used = (): Workspace | undefined => shown() ?? ws.find(kept.shared.workspaces, kept.now.last) ?? ws.active(kept.shared.workspaces)[0];
  const assigned = (list: readonly Window[], workspace: Pick<Workspace, 'id' | 'containers'>) => ws.assign(list, workspace, { book: books(), binding: id => windows.of(id), unsure: windows.unsure });
  const say = (said: Said) => void toast.say(said).catch(warn('toast'));
  const failedToSave = (error: unknown) => { warn('save')(error); say({ text: tr('error.not_saved') }); };
  const change = (make: Parameters<typeof kept.change>[0]) => kept.change(make).catch(failedToSave);
  const set = (more: Partial<Here>) => kept.set(more).catch(failedToSave);

  const toast = toaster({
    open: bounds => appWindows.open({ id: 'toast', entry: 'ui/toast.html', title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: false, focusable: false }),
    hide: () => appWindows.hide('toast'), post: m => void channel.post(m).catch(() => {}), area: async () => (await pointed())?.visible_frame, after, now, failed: warn('toast'),
  });
  const switching = switchingOf({ native, tr, say, after, stuck: () => draw(), note: (why, id) => console.info('switch', why, id) });

  // -------------------------------------------------------------- the one list of windows
  /** The workspace that a window belongs to which is out of sight now. */
  function placeOf(w: Window): { id: string; name: string } | undefined {
    const all = ws.active(kept.shared.workspaces).filter(s => s.id !== kept.now.workspace);
    for (const s of [...all.filter(s => s.id === kept.now.last), ...all]) { const at = assigned([w], s).get(w.id)?.container; if (at && at !== STASH) return { id: s.id, name: s.name }; }
    return undefined;
  }
  const sources = (): Sources => ({ windows: desk.now().windows, apps: desk.now().apps, book: books(), settings: kept.shared.apps, ignore: kept.shared.ignore, locale: texts.locale(), binding: id => windows.of(id)?.id, stuck: switching.stuck, place: placeOf });
  /** New windows get their place at the end; nothing else changes the order (R10). */
  function ordered(rows: Row[]): void {
    const { order } = kept.here, next = { apps: followApps(order.apps, rows), app: follow(order.app, rows), use: follow(order.use, rows), none: follow(order.none, rows) };
    if ((Object.keys(next) as (keyof typeof next)[]).some(k => next[k] !== order[k])) kept.drift({ order: next });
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
  /** The display of the window in use: whose numbers ⌥ means, where two sidebars differ (add. 1.4). */
  const displayInUse = (): string | undefined => keyOfScreen(NUMBERS_ON_DISPLAY_IN_USE ? inUse()?.display_id : undefined) ?? displays.keysOf(desk.now().screens).find(k => k.screen.primary)?.key ?? displays.keysOf(desk.now().screens)[0]?.key;

  // -------------------------------------------------------------- the sidebar
  const sideOf = (display: string): SideSettings => { const s = kept.here.sides[display] ?? SIDE; return s.group === 'use' && !ws.active(kept.shared.workspaces).length ? { ...s, group: 'app' } : s; };
  const setSide = (display: string, more: Partial<SideSettings>) => set({ sides: { ...kept.here.sides, [display]: { ...(kept.here.sides[display] ?? SIDE), ...more } } });
  function groupsOn(display: string, screen: string, all: Row[] = rows()): { groups: Group[]; missing: number; side: SideSettings } {
    const side = sideOf(display), list = all.filter(r => inRange(r, side.range, screen)), space = side.group === 'use' ? used() : undefined;
    const use = space && { containers: space.containers, placed: assigned(desk.now().windows, space), rest: tr('group.rest'), stash: tr('group.stash') };
    return { groups: groupsOf(list, side.group, kept.here.order, use), missing: all.length - list.length, side };
  }
  const deeds = (): Deed[] => able.act ? ['close', 'minimize', 'hide', 'quit'] : [];
  function sideView(display: string, screen: ManagedScreen, why: Why): SideView | undefined {
    const { state } = desk.now(), spaces = ws.active(kept.shared.workspaces), own = able.keys ? spaceKeys(kept.here, system, spaces) : new Map<string, string>(), chip = chipNow(), base = { system, group: sideOf(display).group, range: sideOf(display).range, pinned: sideOf(display).pinned, workspaces: spaces.map(({ id, name }) => ({ id, name, ...(own.has(id) ? { keys: chordName(own.get(id)!, system === 'windows') } : {}) })), deeds: deeds(), ...(chip ? { chip } : {}) };
    if (state === 'denied') return { ...base, mode: 'denied', groups: [], missing: 0 };
    if (state === 'starting') return why === 'edge' ? undefined : { ...base, mode: 'starting', groups: [], missing: 0 };
    const { groups, missing, side } = groupsOn(display, screen.id), held = numbered.on(display);
    return { ...base, mode: 'list', groups: groupViews(groups, side.group === 'use', held?.numbers, held?.typed), missing, ...(kept.now.workspace ? { workspace: kept.now.workspace } : {}), ...(side.group === 'use' ? { of: used()!.id } : {}), ...(why === 'first' ? { first: true as const } : {}) };
  }
  const side = sidebars({
    screens: () => desk.screens(), post: m => void channel.post(m).catch(() => {}), pointer: () => native.pointer(), view: sideView, settings: sideOf, after, failed: warn('side'),
    open: (id, entry, bounds) => appWindows.open({ id, entry, title: tr('plugin.name'), width: bounds.width, height: bounds.height, bounds, panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: false, focusable: false }),
    hide: id => appWindows.hide(id), full: screen => desk.now().windows.some(w => w.fullscreen && w.display_id === screen.id && w.space !== 'elsewhere' && !w.minimized && !w.hidden),
    edges: closed => { const options: EdgeOptions = able.apps ? { in_fullscreen: kept.here.fullscreen, trackpad: kept.here.trackpad, line: EDGE_LINE ? closed : [] } : {}; void native.edges(side.on() ? ['left'] : [], REST_MS, side.on() ? options : able.apps ? { line: [], trackpad: false } : {}).catch(warn('edges')); },
  });
  /** Something is not as usual, and the user can see why (table 7-4). */
  function chipNow(): Chip | undefined {
    const { state, reason, application, application_id } = keys.state();
    if (kept.here.keysOff) return { kind: 'off', contexts: false };
    if (able.keys && state === 'paused') { const why = reason === 'application' || reason === 'elevated' ? reason : 'secure_input'; return { kind: 'paused', reason: why, ...(application ? { name: application } : {}), ...(why === 'secure_input' && desk.now().windows.some(w => w.application_id === application_id) ? { window: true as const } : {}) }; }
    if (able.keys && state === 'off' && reason && reason !== 'permission') return { kind: 'paused', reason: 'broken' };
    return kept.here.reposition ? undefined : { kind: 'still' };
  }
  const toAll = (m: ToAll) => void channel.post(m).catch(() => {});
  async function icons(): Promise<void> {
    const { windows: list, apps } = desk.now();
    const news = Object.entries(await desk.fetchIcons([...list.map(w => w.application_id), ...apps.map(a => a.application_id)]));
    for (let at = 0; at < news.length; at += ICONS) toAll({ to: 'all', type: 'icons', icons: Object.fromEntries(news.slice(at, at + ICONS)) });
  }
  const sendIcons = () => { const all = [...desk.icons]; for (let at = 0; at < all.length; at += ICONS) toAll({ to: 'all', type: 'icons', icons: Object.fromEntries(all.slice(at, at + ICONS)) }); };
  /** Everything on screen, as things are now. */
  function draw(): void { if (stopped || !started) return; side.update(); }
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
    go: (item, how) => goTo(item, how), async act(item, deed) { const { asks } = await switching.act(item, deed); return !asks; }, learn, latin: on => able.input ? native.input(on ? 'latin' : 'restore') : Promise.resolve(),
  });
  /** To one window, wherever it is: a hidden one comes back with its workspace (B21), a container as a whole. */
  async function goTo(item: Item, why: string): Promise<void> {
    side.chosen();
    if (item.box) { const space = shown(), ids = space && ws.forward([...desk.now().windows], space.containers.filter(c => `box:${c.id}` === item.id), assigned(desk.now().windows, space)); for (const id of ids ?? []) { const row = item.box.find(r => r.id === id); if (row && !await switching.go(row, why)) return; } return; }
    if (item.state === 'away' && item.place && item.window) { await showWorkspace(item.place.id, item.window.id); return; }
    await switching.go(item, why);
  }
  /** These letters did not lead there: the next time they do (B13). */
  function learn(query: string, item: Item): void {
    if (!canLearn(query)) return;
    const window = item.window && windows.ensure(item.window).id, letters = typed(query);
    lookSoon(0);
    void change(shared => ({ learned: teach(shared.learned, query, item.app, window, now()) }));
    say({ text: tr('learn.toast', { letters: strong(letters), window: [item.name, item.title].filter(Boolean).join(' ') }) });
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
  const numbered = numbersOfKeys({ display: displayInUse, numbers: display => numbersOf(groupsOn(display, displays.keysOf(desk.now().screens).find(k => k.key === display)?.screen.id ?? '').groups), side: { isOpen: d => side.isOpen(d), slide: (d, why) => side.slide(d, why), release: d => side.release(d) }, go: id => { const row = rowBy(id); if (row) void goTo(row, 'number').catch(warn('number')); }, draw: () => side.update(), after, failed: warn('numbers') });
  const paused = (): string[] => { const apps = new Set(kept.shared.apps.filter(a => a.pauseKeys).map(a => a.id)); return apps.size ? [...new Set([...desk.now().windows.filter(w => apps.has(books().ofWindow(w))).map(w => w.application_id), ...desk.now().apps.filter(a => apps.has(books().of({ name: a.application, ids: [a.application_id] }))).map(a => a.application_id)])].sort() : []; };
  const keys = keyboardOf({
    native, panel: { kind: () => panel.kind(), close: () => panel.close(), start: (kind, how) => panel.start(kind, how), key: (key, how) => panel.key(key, how), held: key => panel.held(key), up: key => panel.up(key), end: by => panel.end(by) }, numbers: numbered, after, now, failed: warn('keys'),
    wish: () => ({ here: kept.here, system, workspaces: kept.shared.workspaces, pause: paused(), pinned: displays.keysOf(desk.now().screens).some(k => sideOf(k.key).pinned) }), workspace: id => void showWorkspace(id).catch(warn('workspace')),
    changed: () => { const { state, reason } = keys.state(), there = SIDEBAR_WORKS_WHILE_PAUSED || !(state === 'paused' && reason === 'secure_input'); if (started && side.on() !== there) void side.turn(there).catch(warn('side')); draw(); },
    foundElse: () => { if (kept.here.told.includes('find-else')) return; void set({ told: [...kept.here.told, 'find-else'] }); say({ text: tr('find.else', { taken: chordName(KEYS[system].find, system === 'windows', tr('key.space')), keys: chordName(KEYS[system].findElse, system === 'windows', tr('key.space')) }) }); },
  });
  const keysSoon = soon(() => keys.apply(), 'keys');

  // -------------------------------------------------------------- places and workspaces
  let keep!: ReturnType<typeof keeperOf>;
  const setNow = (next: Now) => kept.put('now', next);
  function showing(workspace: Workspace | undefined): Promise<void> { const { workspace: was, last } = kept.now, before = was ?? last; return setNow(workspace ? { workspace: workspace.id, last: workspace.id, definition: workspace } : { workspace: null, ...(before ? { last: before } : {}) }); }
  const leave = (w: Window) => { const app = books().ofWindow(w), s = settingOf(kept.shared.apps, app); return !s.move || !s.show || !!books().traits(w.application_id).leave; };
  const flush = () => disk.saveBindings(windows.stored());
  /** Windows were moved by themselves: how many, and how to have it back (R12). */
  const tellMoved = (moved: number) => { if (moved) say({ text: tr('moved.toast', { n: moved }), actions: [{ id: 'undo', label: tr('moved.undo'), run: () => undo() }, { id: 'pause', label: tr('moved.pause'), run: () => set({ reposition: false }) }] }); };
  async function undo(): Promise<void> { const { windows: list } = await desk.windows(), { focus } = await keep.undo(list); desk.windowsChanged(); if (focus && inUse()?.id !== focus) await native.activate(focus).catch(warn('undo')); await refresh(); }
  /** To the front with a workspace, everything else out of sight; `null`: all windows come back and none is shown. */
  async function showWorkspace(id: string | null, focus?: string): Promise<void> {
    const turn = switching.moved();
    side.chosen(); panel.close();
    const { state, windows: list } = await desk.windows();
    if (state !== 'ready') return;
    if (id === null) { await keep.showAll(); desk.windowsChanged(); return refresh(); }
    const space = ws.find(kept.shared.workspaces, id);
    if (!space) return;
    try {
      const done = keep.on() ? await keep.show(space, list, hiding, { ...(focus ? { focus } : {}), wanted: () => switching.course() === turn }) : undefined;
      if (!keep.on()) await showing(space);
      const ids = done ? [done.focus!] : ws.forward([...list], space.containers, assigned(list, space));
      desk.windowsChanged();
      if (!ids) { say({ text: tr('workspace.empty', { name: space.name }) }); return; }
      if (switching.course() === turn) for (const id of ids) await native.activate(id);
      if (done?.hid && !kept.here.told.includes('hidden')) { say({ text: tr('workspace.hidden') }); void set({ told: [...kept.here.told, 'hidden'] }); }
      else if (done?.stubborn.length) say({ text: tr('workspace.stubborn', { app: done.stubborn.join(', ') }) });
    } catch (error) { warn('workspace')(error); if (!known(error, 'superseded')) say({ text: tr(known(error, 'os_permission_denied') ? 'error.os_permission_denied' : 'workspace.failed') }); }
    await refresh();
  }

  // -------------------------------------------------------------- windows change
  const lookSoon = soon(() => look(), 'look'), keepSoon = soon(() => flush(), 'windows');
  /** Finds out which windows these are, and puts back those of an app that has come again. */
  async function look(): Promise<void> {
    const { state, windows: list } = await desk.windows();
    if (state !== 'ready' || stopped) return;
    const done = await keep.observe(list);
    if (done) { desk.windowsChanged(); tellMoved(done.moved); }
    keepSoon(KEEP_MS); await remember(); draw();
  }
  async function refresh(): Promise<void> {
    await Promise.all([desk.windows(), desk.apps(badges()).catch(() => [])]);
    if (stopped) return;
    draw(); void icons().catch(warn('icons'));
    if (able.keys && desk.now().state === 'ready' && keys.state().reason === 'permission') void keys.retry(); else if (able.keys && kept.shared.apps.some(a => a.pauseKeys)) keysSoon(0);
    await panel.refresh();
  }

  // -------------------------------------------------------------- the account
  const syncing = syncer({
    id: () => freshId(), call: (method, args) => capabilities.invoke(`storage.${method}`, { ...args, collection: COLLECTION }), shared: () => kept.shared, own: () => ({ device: kept.device!, displays: kept.displays }), imported: () => kept.state?.imported.ids ?? [],
    apply: next => kept.put('shared', next),
  }, storage);
  let rounds: Promise<unknown> = Promise.resolve();
  const syncSoon = soon(() => rounds = rounds.then(async () => {
    if (!syncing.on()) return;
    if (await syncing.round()) draw();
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
      case 'pick': { const row = rowBy(m.id); if (row) await goTo(row, 'sidebar'); else await refresh(); break; }
      case 'do': { const row = rowBy(m.id); if (row) { const { asks } = await switching.act(row, m.deed); if (asks) side.chosen(); } break; }
      case 'group': await setSide(display, { group: m.group }); break;
      case 'range': await setSide(display, { range: m.range }); break;
      case 'pin': await setSide(display, { pinned: m.on }); break;
      case 'away': side.away(display); break;
      case 'move': { const order = kept.here.order, group = sideOf(display).group, key = (id?: string) => { const r = id === undefined ? undefined : rowBy(id); return r && keyOf(r); }, from = key(m.id); if (from) { void set({ order: { ...order, [group]: moved(order[group], from, { before: key(m.before), after: key(m.after) }) } }); numbered.again(); draw(); } break; }
      case 'move-group': { const space = used(); if (sideOf(display).group === 'app') void set({ order: { ...kept.here.order, apps: moved(kept.here.order.apps, m.id, m) } }); else if (space) { const at = space.containers.findIndex(c => c.id === m.after), before = m.before ?? space.containers[at + 1]?.id ?? null; await edit(space.id, all => ws.moveContainer(all, space.id, m.id, before)); } numbered.again(); draw(); break; }
      case 'ignore': { const row = rowBy(m.id); if (row) ignoreApp(row); break; }
      case 'workspace': await showWorkspace(m.id); break;
      case 'allow': await capabilities.invoke('window_management.request').catch(warn('allow')); break;
      case 'assign': { const row = rowBy(m.id); if (row) await assignTo(row, m.container); break; }
      case 'chip': await chipAsked(m.what); break;
    }
  }
  /** A workspace is changed here: that counts at once, unlike what another device does (R14). */
  async function edit(id: string, make: (all: Workspace[]) => Workspace[]): Promise<void> { await change(shared => ({ workspaces: make(shared.workspaces) })); const next = ws.find(kept.shared.workspaces, id); if (next && kept.now.workspace === id) await setNow({ ...kept.now, definition: next }); draw(); }
  /** Dragged into another container: it belongs there from now on, before any rule (R3, B20). What tells it from others stays here; only
   * a window with a project, document or account of its own is one that other devices can know (Q9). */
  async function assignTo(row: Row, container: string): Promise<void> {
    const space = used(), box = space?.containers.find(c => c.id === container);
    if (!space || !box || !row.window) return;
    const w = row.window, b = windows.ensure(w), was = b.places[space.id], before = kept.shared.workspaces;
    // What tells it from others is found out now: its app may quit next.
    lookSoon(0);
    windows.place(w, space.id, { container, by: 'hand', at: now() });
    await edit(space.id, all => ws.putWindow(all, space.id, { id: b.id, app: b.app }, b.qualifier ? container : null));
    const list = (await desk.windows()).windows;
    if (kept.now.workspace === space.id && kept.here.reposition && keep.on()) { await keep.bring(container, [w.id], list, space).catch(warn('bring')); desk.windowsChanged(); }
    say({ text: tr('assigned.toast', { window: [row.name, row.title].filter(Boolean).join(' '), name: box.name }), actions: [{ id: 'undo', label: tr('toast.undo'), run: async () => { windows.place(w, space.id, was); await edit(space.id, all => all.map(o => o.id === space.id ? before.find(p => p.id === o.id) ?? o : o)); } }] });
    draw();
  }
  async function chipAsked(what: 'use' | 'go' | 'unpause' | 'reposition'): Promise<void> {
    const { application_id, application } = keys.state();
    if (what === 'reposition') await set({ reposition: true });
    else if (what === 'unpause') { const app = application_id && books().of({ name: application, ids: [application_id] }); if (app) await change(shared => ({ apps: setApp(shared.apps, app, { pauseKeys: false }) })); }
    else if (what === 'go') { const row = rows().find(r => r.icon === application_id); if (row) await goTo(row, 'sidebar'); }
    else { if (kept.here.keysOff) { const { keysOff: _, ...rest } = kept.here; await kept.put('here', rest).catch(failedToSave); } await keys.retry(); }
  }
  /** Not on any list any more (B15). */
  function ignoreApp(row: Row): void { void change(shared => ({ apps: setApp(shared.apps, row.app, { show: false }) })); say({ text: tr('ignored.toast', { app: row.name }), actions: [{ id: 'undo', label: tr('toast.undo'), run: () => change(shared => ({ apps: setApp(shared.apps, row.app, { show: true }) })) }] }); }

  // -------------------------------------------------------------- from start to end
  async function load(): Promise<void> {
    able = await ableTo(); await texts.load();
    const info = await machine.info().catch(() => undefined) as { platform?: string; device_name?: string } | undefined;
    if (info?.platform) system = info.platform === 'win32' ? 'windows' : 'mac';
    const values = await config.all().catch(() => ({} as Record<string, unknown>)); hiding = values.hide === 'minimize' || values.hide === 'off' ? values.hide : 'auto';
    const table = able.catalog ? newer(await downloaded().catch(() => undefined)) : undefined;
    if (table) { catalog = table; book = bookOf(kept.shared.apps, catalog); }
    const screens = await desk.screens().catch(() => []), before = await disk.load();
    const device: Device = before.device ? { ...before.device, seen: now(), ...(info?.device_name ? { name: info.device_name } : {}) } : newDevice(info?.device_name ?? tr('device.name'), system, now(), freshId());
    const all = await disk.migrate({ now: now(), system, screens, catalog, name: n => tr('workspace.default', { n }), displays: n => tr('displays.name', { n }) }, device, async () => able.sync ? oldRecords() : []);
    kept.setDevice(device); kept.fill(all);
    windows = recognizer({ now, id: () => freshId(), system, book: books, print: (text, salt) => printed(salt, text), workspace: () => used()?.id ?? null, rule: w => { const space = used(); return space ? ws.byRule(w, space, books())?.id ?? null : null; }, exists: id => id === STASH || kept.shared.workspaces.some(s => s.containers.some(c => c.id === id)), later: ms => lookSoon(ms), changed: s => keepSoon(s ? 0 : KEEP_MS) }, all.bindings);
    keep = keeperOf({
      now, screens: () => desk.screens(), place: native.place, show: native.show, hide: native.hide, windows, workspace: shown, setWorkspace: showing, assigned, displays: () => kept.displays, setDisplays: next => kept.put('displays', next), nameOf: n => tr('displays.name', { n }), reserve: () => side.pinned(),
      repositions: () => kept.here.reposition, leave, aside: w => roleOf(w, books()) === 'ignore' || isIgnored(books().ofWindow(w), w.title, kept.shared.apps, kept.shared.ignore), traits: w => books().traits(w.application_id), later: ms => lookSoon(ms), flush,
    });
    await keep.load(able.arrange);
    // Places of windows nobody knows any more are no places.
    const { order } = kept.here, there = (id: string) => !!windows.byId(id), clean = (ids: string[]) => lasting(ids, there, LIMITS.order);
    kept.drift({ order: { apps: order.apps, app: clean(order.app), use: clean(order.use), none: clean(order.none) } });
  }
  async function turn(on: boolean): Promise<void> {
    started = on;
    if (on) { await Promise.all([desk.windows(), desk.apps().catch(() => [])]); lookSoon(0); }
    await side.turn(on);
    if (on) void icons().catch(warn('icons'));
    if (able.keys) await keys.turn(on);
  }
  /** The platform is ours only once activate has returned: it starts shortly after. */
  const ready = (async () => {
    for (let attempt = 0; attempt < 20 && !stopped; attempt++) {
      await new Promise<void>(done => after(attempt ? 1000 : 30, done));
      try { await load(); break; } catch (error) { warn(`start ${attempt}`)(error); if (/permission_denied/.test(code(error))) return; }
    }
    if (stopped || !windows) return;
    await turn(true);
    await syncing.load(able.sync); syncSoon(0);
  })().catch(warn('start'));

  const on = (dispose: () => void) => { context.subscriptions.push({ dispose }); };
  const command = (id: string, job: (args: unknown) => unknown) => context.commands.register(id, async args => { await ready; await job(args); return { ok: true }; });
  command('window-switcher.open', () => panel.start('find'));
  command('window-switcher.save-workspace', () => {});
  command('window-switcher.sync', () => {});
  const signal = (name: string, job: () => unknown) => on(events.onSignal(name as 'windows', async () => { if (started) await job(); }));
  signal('windows', async () => { desk.windowsChanged(); lookSoon(LOOK_MS); await refresh(); });
  signal('displays', async () => { desk.screensChanged(); await side.displays(); const { state, windows: list } = await desk.windows(); if (state !== 'ready') return; const done = await keep.displays(list); if (done) { desk.windowsChanged(); tellMoved(done.moved); } });
  signal('edges', async () => { for (const e of await native.edgeEvents()) if (e.kind === undefined || e.kind === 'edge' || e.kind === 'trackpad') { const key = keyOfScreen(e.display_id); if (key) { if (!side.isOpen(key)) void desk.apps(true).then(() => draw()).catch(() => {}); await side.slide(key, e.kind === 'trackpad' ? 'trackpad' : 'edge'); } } });
  signal('keys', () => keys.pull());
  signal('sync', () => syncSoon(0));
  signal('permissions', async () => { desk.windowsChanged(); await refresh(); });
  on(texts.onChange(() => void texts.load().then(() => { side.redraw(); panel.redraw(); }).catch(() => {})));
  on(kept.onChange(name => { if (!started) return; if (name === 'shared') syncSoon(SYNC_MS); if (able.keys && (name === 'shared' || name === 'here')) keysSoon(0); draw(); }));
  on(channel.onMessage<FromToast | FromSide | FromPanel>(m => {
    const { from } = m ?? {};
    if (from === 'toast') void toast.heard(m as FromToast).catch(warn('toast'));
    else if (from === 'side' && started) void fromSide(m as FromSide).catch(warn('side'));
    else if (from === 'panel' && started) { const p = m as FromPanel; if (p.type === 'hello') sendIcons(); void panel.heard(p.n, p); }
  }));
  context.subscriptions.push(launcher.provide({
    async search(query, { scoped, limit }) {
      await ready;
      if (!started || (!query.trim() && !scoped)) return [];
      const all = await list('find');
      if (!all) return [];
      const found = query.trim() ? find(all.pool, query, meant(all.pool, query, kept.shared.learned, id => !!windows.byId(id))) : all.pool;
      return found.slice(0, scoped ? limit : Math.min(limit, 6)).map(r => ({ id: r.id, title: r.title || r.name, subtitle: r.name, ...(r.window?.application_path ? { icon: { file: r.window.application_path } } : {}), actions: [{ id: 'switch', title: tr('launcher.switch') }] }));
    },
    async action(id, _action, { query }) {
      const all = await list('find'), item = all?.pool.find(r => r.id === id);
      if (!item) return { toast: tr('error.resource_missing'), refresh: true };
      if (query.trim() && find(all!.pool, query)[0] !== item) learn(query, item);
      await goTo(item, 'launcher');
      return { close: true };
    },
  }));
  return { stop(): void { stopped = true; if (windows) void flush().catch(() => {}); void kept.flush().catch(() => {}); for (const timer of timers) clearTimeout(timer); timers.clear(); }, ready };
}
