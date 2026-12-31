// Window Management: the windows of every app in a panel at the side of the display, under ⌥Tab
// (Alt+` on Windows) and in the launcher, on Medeo's `window_management` capability. Medeo observes the windows and
// brings exactly one of them forward; this plugin decides what is shown, where, and when it goes. Windows go into
// numbered containers by themselves (src/containers.ts), and Control+1 to 9 (Alt on Windows) switches to them.
// Workspaces (src/workspaces.ts) are groups of containers. Going to one puts its windows into their places and hides the others
// (src/keeper.ts), where Medeo can do that; otherwise it only brings them to the front.
import { appWindows, applications, capabilities, channel, config, definePlugin, events, i18n, launcher, operations, shortcuts, storage, windowManagement } from '@one2x/medeo-plugin-sdk';
import type { DesktopWindow, DesktopWindows, ManagedScreen, PointerEdge, WindowFrame } from '@one2x/medeo-plugin-sdk';
import * as apps from './src/apps.ts';
import * as choices from './src/choices.ts';
import * as containers from './src/containers.ts';
import { isReal, keeper, type Hiding, type Row as Answer } from './src/keeper.ts';
import { label } from './src/keys.ts';
import { SIZE, besideOf, cardHeight, covers, displayAt, keepOrder, place, placeBeside, rowsOf, sections, wrap, type Box, type Mode, type Row, type Side, type Tab } from './src/model.ts';
import type { Edit, FromPage, FromWorker, Place, Show } from './src/protocol.ts';
import { isArea, keysOf, regionOf } from './src/regions.ts';
import { search } from './src/search.ts';
import { shelf } from './src/store.ts';
import type { Outcome } from './src/sync.ts';
import { syncer } from './src/syncer.ts';
import * as targets from './src/targets.ts';
import * as workspaces from './src/workspaces.ts';

const PANEL = 'panel', TARGETS = 'targets', SYNC = 'sync';
/** Windows keeps Alt+Tab for its own switcher and gives it to nobody. */
const WINDOWS = /Windows/.test(navigator.userAgent), KEY = WINDOWS ? '`' : 'Tab', SYSTEM: workspaces.System = WINDOWS ? 'windows' : 'mac';
const KEYS = { next: `Alt+${KEY}`, previous: `Alt+Shift+${KEY}` };
/** How long the pointer rests at the edge, and how long it may stay off the panel. */
const REST_MS = 120, AWAY_MS = 260, SLIDE_MS = 150, NOTICE_MS = 2600;
/** A click on the button that opened the panel first takes the keyboard from it, and then runs the command again. */
const CLICK_MS = 500;
/** A switch is over long before this, unless its app hangs. */
const SWITCH_MS = 400;
/** Windows that change while nobody looks at the panel are looked at so much later, and what was learned is stored. */
const LOOK_MS = 300, KEEP_MS = 3000;
/** How often to ask whether somebody has signed in: Medeo does not tell a plugin that asked before anybody was. */
const SIGNED_OUT_MS = 30_000;
/** Where the containers are stored, and the ids of their keys: `slot-1`; for a workspace `ws-` and its id. */
const STORE = 'containers', SLOT = 'slot-', SPACE = 'ws-';
const wait = <T>(job: Promise<{ id: string; status: string }>) => job.then(j => operations.wait<T>(j));
const code = (error: unknown) => (error instanceof Error ? error.message : String(error)) || 'failed';
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const post = (message: FromWorker) => channel.post(message);

/** What is on screen, or about to be. Every message of the page names its session. */
interface View {
  session: number; mode: Mode; side: Side;
  state: Show['state']; notice?: string;
  /** `windows`: as they are shown, which stays while the panel is open. `recent`: the one used last first. */
  windows: DesktopWindow[]; recent: DesktopWindow[]; index: number;
  /** What was typed, what it finds, and the line to go back to without it. */
  query: string; found: DesktopWindow[]; home?: number;
  screens: ManagedScreen[]; screen?: ManagedScreen; pointerY?: number; bounds?: WindowFrame;
  /** The side panel while the user changes something: it has the keyboard and stays when the pointer leaves. */
  edit?: { window: DesktopWindow } | { container: string } | { workspace: string } | { create: string } | { app: DesktopWindow } | { region: string };
  /** Apps that did not fit into the area that was just chosen. */
  stubborn?: string;
  /** The window the user was in when the form took the keyboard. */
  from?: string;
  /** The window a command asked the side panel to be beside. */
  beside?: WindowFrame;
  /** The field at the top of the side panel was clicked: the panel has the keyboard and stays, as beside a window. */
  finding?: boolean;
  /** Opened by ⌥Tab, then something was typed: letting go of ⌥ no longer switches, and ⌥Tab goes on through what was found. */
  written?: boolean;
}
/** The side panel, when keys choose in it. */
const keyed = (v: View) => !!v.beside || !!v.finding;
let view: View | undefined, sessions = 0, stopped = false;
/** The last answer, or the question still under way: two who ask at once get the same list. */
let list: Promise<DesktopWindows> | undefined, stale = true;
let settings = { side: 'left' as Side, edge: true, shortcut: true, numbers: 'auto' as containers.Numbers, hide: 'auto' as Hiding };
/** The containers, and what was put by hand since Medeo started. `loaded`: never write over what could not be read. */
interface Kept extends containers.Change { workspaces: workspaces.Workspaces; apps: apps.App[]; files: targets.Files }
let kept: Kept = { containers: [], pins: new Map(), workspaces: workspaces.NONE, apps: [], files: targets.NONE }, loaded = false;
/** What came after the containers. Where one could not be read, or a later version wrote it, it is off and left alone. */
const disk = shelf(storage), usable = { workspaces: false, apps: false, choices: false, files: false };
/** This Medeo opens files and addresses with an app. */
let opens = false;
let book = apps.BUILT_IN, appsFile: Record<string, unknown> = {};
/** The workspace switched to last, where the keeper does not know. */
let current: string | undefined;
/** Where windows belong, and what Medeo has to do for it. */
const native = async (method: string, args: Record<string, unknown>) => (await wait<{ results: Answer[] }>(capabilities.invoke(`window_management.${method}`, args))).results;
const keep = keeper({
  now: () => Date.now(), id: () => newId(), salt: () => newId(), print: (text, salt) => choices.printed(salt, text), screens: () => screensNow(),
  place: items => native('set_frames', { items }), show: ids => native('show', ids ? { ids } : {}), hide: (ids, method) => native('hide', { ids, method }),
  names: w => [w.application, ...book.names({ app: w.application, ids: [w.application_id] })],
  where: windows => where(windows), rule: w => containers.containerOf(w, kept.containers, new Map(), book)?.id ?? null,
  exists: id => id === containers.STASH || kept.containers.some(c => c.id === id),
  main: () => new Set(Object.entries(kept.workspaces.extras).filter(([, extra]) => extra.role === 'main').map(([id]) => id)),
  pins: () => kept.pins, pin: (w, container) => { kept = { ...kept, pins: new Map(kept.pins).set(w.id, { app: w.application_id, container }) }; },
  later: ms => lookLater(ms),
}, disk);
/** The same containers on every device, where Medeo can do it and the user has turned it on. */
const syncing = syncer({
  now: () => Date.now(), id: () => newId(), call: (method, args) => capabilities.invoke(`storage.${method}`, args), book: () => book, apply: done => fromSync(done),
  local: () => ({ containers: kept.containers, ...(usable.workspaces ? { workspaces: kept.workspaces } : {}), ...(usable.apps ? { apps: kept.apps } : {}) }),
}, disk);
/** Ids of keys that somebody else has. */
const blocked = new Set<string>();
/** The switch under way. */
let switching: Promise<void> | undefined;
const icons = new Map<string, string>(), sentIcons = new Set<string>();

/** The windows now. Medeo rings once when they change after a read, so an unchanged list costs nothing. */
async function read(): Promise<DesktopWindows> {
  // Two quick taps go there and back: the second goes by the order the first one leaves behind.
  if (switching) await Promise.race([switching, pause(SWITCH_MS)]);
  if (!list || stale) {
    stale = false;
    const asked = list = windowManagement.list();
    // Only the finished list is worth keeping: ask again after a failure, or while Medeo has none.
    const forget = () => { if (list === asked) list = undefined; };
    asked.then(now => { if (now.state !== 'ready') forget(); }, forget);
  }
  return list;
}
const screensNow = () => wait<ManagedScreen[]>(windowManagement.screens());
const pointerNow = () => wait<{ x: number; y: number; modifiers?: string[] }>(windowManagement.pointer());

// ---------------------------------------------------------------- showing
const newView = (more: Pick<View, 'mode'> & Partial<View>): View => ({ session: ++sessions, side: settings.side, state: 'starting', windows: [], recent: [], query: '', found: [], index: 0, screens: [], ...more });
const containerOf = (window: DesktopWindow) => containers.containerOf(window, kept.containers, kept.pins, book);
/** Where each window is. A container that is full goes by who was used last: all windows, that one first. */
const where = (recent: DesktopWindow[]) => workspaces.places(recent, kept, kept.workspaces, book, keep.unsure);
/** The windows in this container, the one used last first. */
function members(recent: DesktopWindow[], id: string): DesktopWindow[] { const at = where(recent); return recent.filter(w => at.get(w.id)?.place === id); }
const grouping = () => kept.workspaces.workspaces.length > 0;
const boxes = (): Box[] => kept.containers.map(({ id, slot, name, rules }) => ({
  id, slot, name, key: containers.chord(settings.numbers, WINDOWS, slot)?.label ?? '', blocked: blocked.has(`${SLOT}${slot}`), rules: rules.map(({ app, title }) => title ? { app, title } : { app }),
  ...(grouping() ? { capacity: kept.workspaces.extras[id]?.capacity ?? 0, overflow: kept.workspaces.extras[id]?.overflow ?? 'stash', main: kept.workspaces.extras[id]?.role === 'main', ...(attaching() ? { opens: attached(id).length } : {}) } : {}),
}));
/** What is attached to containers counts, like everything of workspaces, only where there is one. */
const attaching = () => opens && usable.files && usable.workspaces && grouping();
const attached = (id: string) => attaching() ? targets.itemsOf(id, kept.files, kept.workspaces.extras) : [];
const tabs = (): Tab[] => kept.workspaces.workspaces.map(({ id, name, containers, hotkey }) => ({
  id, name, active: id === (keep.on() ? keep.current() : current), key: hotkey[SYSTEM] ? label(hotkey[SYSTEM], WINDOWS) : '', blocked: blocked.has(`${SPACE}${id}`), containers,
}));
function drawn(v: View, windows = v.windows): Row[] {
  const at = where(v.recent);
  return rowsOf(windows, v.screens, v.screen?.id ?? '', w => (at.has(w.id) ? at.get(w.id)!.place : containerOf(w)?.id) || undefined)
    .map(row => at.get(row.id)?.behind ? { ...row, behind: true } : keep.unsure.has(row.id) ? { ...row, unsure: true } : row);
}
/** The windows in the order the keys go through them. */
function inOrder(v: View): DesktopWindow[] {
  if (v.query) return v.found;
  if (!keyed(v)) return v.windows;
  const at = new Map(v.windows.map(w => [w.id, w]));
  return sections(drawn(v), boxes(), tabs()).flatMap(s => s.rows.map(r => at.get(r.id)!));
}
function form(v: View): Edit | undefined {
  const { edit } = v;
  if (!edit || 'container' in edit || 'workspace' in edit) return edit;
  if ('window' in edit) return { window: drawn(v, [edit.window])[0], title: containers.lasting(edit.window), slot: containerOf(edit.window)?.slot ?? 0, aside: kept.pins.get(edit.window.id)?.container === containers.STASH, ...(arranging() ? { leave: keep.isLeft(edit.window) } : {}) };
  if ('region' in edit) return { region: placeOf(v, edit.region) };
  if ('app' in edit) return { app: drawn(v, [edit.app])[0], own: kept.apps.map(({ id, names }) => ({ id, names })) };
  let made = 0;
  const shot = workspaces.snapshot(kept, v.recent, book, () => `new-${++made}`), fresh = new Set(shot.fresh);
  const list = shot.state.containers.filter(c => shot.containers.includes(c.id));
  return { create: { name: edit.create, boxes: list.map(c => ({ slot: c.slot, name: c.name, fresh: fresh.has(c) })), left: shot.left } };
}
/** There is a workspace, and Medeo can arrange its windows. */
const arranging = () => keep.on() && grouping();
/** Windows matter while no panel is open. Without a workspace they do not: then nothing is remembered of them. */
const watching = () => grouping() && keep.watching();
/** Containers that are shown together with this one. */
const together = (id: string) => { const all = kept.workspaces.workspaces.filter(w => w.containers.includes(id)); return (all.find(w => w.id === keep.current()) ?? all[0])?.containers.filter(c => kept.containers.some(k => k.id === c)) ?? [id]; };
function placeOf(v: View, container: string): Place {
  const ids = together(container), { regions, suggested } = keep.regions(v.screens, ids), found = (id: string) => kept.containers.find(c => c.id === id)!;
  return {
    container, displays: keysOf(v.screens).map(({ key, screen: { visible_frame: f } }, i) => ({ key, n: i + 1, width: f.width, height: f.height })), now: regions[container] ?? null, suggested: suggested.includes(container), ...(v.stubborn ? { stubborn: v.stubborn } : {}),
    others: ids.filter(id => id !== container && regions[id]).map(id => ({ slot: found(id).slot, name: found(id).name, ...regions[id] })),
  };
}
const tools = (v: View) => v.mode === 'edge' && arranging() ? keep.state(v.recent) : undefined;
function message(v: View): Show {
  const side = v.mode === 'edge';
  return {
    type: 'show', session: v.session, mode: v.mode, side: v.side, state: v.state, rows: drawn(v, v.query ? v.found : v.windows), boxes: side ? boxes() : [], tabs: side ? tabs() : [], tools: tools(v), ...(side && syncing.on() ? { sync: syncing.state().status === 'needs_confirmation' ? 'asks' : 'ready' } : {}),
    selected: selected(v)?.id ?? null, query: v.query, notice: v.notice, edit: form(v), stays: !!v.beside && !v.finding, finding: !!v.finding,
  };
}
function height(v: View): number {
  if (v.notice) return SIZE.note;
  const { rows, boxes, tabs, tools, edit, sync } = message(v), lines = (n: number) => Math.max(1, n) * SIZE.row;
  if (!edit) return cardHeight(v.mode, rows, boxes, tabs, v.state === 'ready' && (!!v.query || rows.length > 0), !!tools, !!v.query) + (sync === 'asks' && rows.length && !v.query ? SIZE.tabs : 0);
  if ('container' in edit) return SIZE.box + lines(boxes.find(b => b.id === edit.container)?.rules.length ?? 0) + (tabs.length ? SIZE.limit : 0) + (tools ? SIZE.tall : 0) + (attaching() ? SIZE.tall : 0) + (sync ? SIZE.tall : 0);
  if ('region' in edit) return SIZE.region + (edit.region.displays.length > 1 ? SIZE.row : 0);
  if ('workspace' in edit) return SIZE.workspace + lines(boxes.length);
  if ('create' in edit) return SIZE.create + lines(edit.create.boxes.length) + (edit.create.left.length ? SIZE.row : 0);
  if ('app' in edit) return SIZE.app + lines(edit.own.length);
  return SIZE.put + (edit.slot ? SIZE.tall * 2 : 0) + (tabs.length ? SIZE.tall : 0) + (tools ? SIZE.row : 0);
}
/** At the side nothing is chosen, unless the panel has the keyboard and an arrow key was pressed (`index` 0 and up). */
function selected(v: View): DesktopWindow | undefined {
  if (v.mode === 'edge' && (!keyed(v) || v.index < 0)) return undefined;
  const windows = inOrder(v);
  return windows[wrap(v.index, windows.length)];
}
function measure(v: View): WindowFrame {
  const area = v.screen?.visible_frame ?? { x: 0, y: 0, width: 1280, height: 800 };
  if (!v.beside) return place(v.mode, v.side, height(v), area, v.pointerY);
  const { bounds, side } = placeBeside(v.beside, height(v), area);
  v.side = side;
  return bounds;
}
/** Its content became longer or shorter. The side panel grows downwards only: what is under the pointer stays there. So does
 * a list while something is typed: `home` is set from then on. */
async function resize(v: View): Promise<void> {
  if (!v.bounds) return;
  const next = measure(v), bottom = v.screen ? v.screen.visible_frame.y + v.screen.visible_frame.height : Infinity;
  v.bounds = v.mode === 'edge' || v.home !== undefined ? { ...next, y: v.bounds.y, height: Math.min(next.height, bottom - v.bounds.y) } : next;
  await appWindows.setBounds(PANEL, v.bounds).catch(() => {});
}
async function present(v: View, bounds = measure(v)): Promise<void> {
  v.bounds = bounds;
  // A loaded page draws it while still hidden; a new one asks with `hello`.
  await post(message(v));
  const title = await i18n.t('plugin.name');
  if (view !== v) return; // closed before it was there: opening it now would leave it behind
  await appWindows.open({
    id: PANEL, entry: 'ui/panel.html', title, width: v.bounds.width, height: v.bounds.height, bounds: v.bounds,
    panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: true,
    // Sliding out under the pointer must not take the keyboard from the app the user types in.
    focusable: (v.mode !== 'edge' || !!v.edit || keyed(v)) && !v.notice,
  });
  if (!view) { void appWindows.hide(PANEL).catch(() => {}); return; }
  void loadIcons(v.windows).catch(() => {});
  // Something changed while it was opening: the bell rang before there was a list to update.
  if (stale && view === v) void refresh().catch(() => {});
}
function close(slide = false): void {
  const was = view;
  if (!was) return;
  view = undefined;
  void post({ type: 'close', session: was.session, slide });
  const hide = () => { if (!view) void appWindows.hide(PANEL).catch(() => {}); };
  if (slide) setTimeout(hide, SLIDE_MS); else hide();
}
/** The list changed while it is on screen. */
async function refresh(): Promise<void> {
  const v = view;
  // What the user is typing into must not be drawn anew; the list is read again when it is back.
  if (!v || v.notice || v.edit) return;
  const now = await read();
  if (view !== v || !v.bounds || v.edit) return;
  const before = inOrder(v).length, chosen = selected(v)?.id, state = v.state;
  v.state = now.state;
  v.recent = now.windows;
  v.windows = keepOrder(v.windows.map(w => w.id), now.windows);
  if (v.query) v.found = look(v.windows, v.query);
  if (chosen) v.index = Math.max(0, inOrder(v).findIndex(w => w.id === chosen));
  if (state !== v.state) return present(v); // Accessibility was just allowed
  const { rows, selected: id } = message(v);
  await post({ type: 'rows', session: v.session, rows, selected: id, query: v.query, tools: tools(v) });
  if (before !== inOrder(v).length) await resize(v);
  void loadIcons(v.windows).catch(() => {});
}
async function loadIcons(windows: DesktopWindow[]): Promise<void> {
  let missing = [...new Set(windows.map(w => w.application_id))].filter(id => !icons.has(id));
  while (missing.length) {
    const got = (await wait<{ icons: Record<string, string | null> }>(windowManagement.icons(missing.slice(0, 64)))).icons;
    for (const [id, png] of Object.entries(got)) if (png) icons.set(id, `data:image/png;base64,${png}`);
    if (!Object.keys(got).length) break;
    missing = missing.filter(id => !(id in got));
  }
  const news = [...icons].filter(([id]) => !sentIcons.has(id));
  if (!news.length || !pageReady) return;
  for (const [id] of news) sentIcons.add(id);
  await post({ type: 'icons', icons: Object.fromEntries(news) });
}
let pageReady = false;
/** Reads the list once and fetches the icons, so that the first panel comes out complete. */
const warmUp = async () => loadIcons((await read()).windows);
let started = false;

// ---------------------------------------------------------------- windows that come back
let looking: ReturnType<typeof setTimeout> | undefined, lookAt = 0, keeping: ReturnType<typeof setTimeout> | undefined;
/** Looks at the windows after a while, whether or not a panel is open. */
function lookLater(ms: number): void {
  const at = Date.now() + ms;
  if (stopped || (looking && lookAt <= at)) return;
  clearTimeout(looking); lookAt = at;
  looking = setTimeout(() => { looking = undefined; void lookNow().catch(error => console.warn('look', code(error))); }, ms);
}
async function lookNow(): Promise<void> {
  if (stopped || !watching()) return;
  const now = await read(), unsure = [...keep.unsure].join();
  if (now.state !== 'ready' || stopped) return;
  await keep.observe(now.windows, kept.workspaces.workspaces.find(w => w.id === keep.current())?.containers ?? []);
  if (view && unsure !== [...keep.unsure].join()) void refresh().catch(() => {});
  keeping ??= setTimeout(() => { keeping = undefined; if (!stopped) void keep.flush().catch(error => console.warn('windows', code(error))); }, KEEP_MS);
}
/** Displays came or went, and have come to rest. */
async function displaysChanged(): Promise<void> {
  if (!keep.on()) return;
  stale = true;
  const now = await read();
  if (now.state === 'ready' && (await keep.displays(now.windows))?.suggested) await tell(await i18n.t('region.suggested'));
}
/** Whether this Medeo can hide windows and arrange many of them at once, and open files with an app. An older one says that it
 * cannot by not naming the methods. */
async function able(): Promise<{ arrange: boolean; open: boolean; sync: boolean }> {
  const all = await capabilities.list().catch(() => []);
  const has = (permission: string, ...methods: string[]) => { const known = all.find(c => c.permission === permission)?.available_methods ?? []; return methods.every(m => known.includes(`${permission}.${m}`)); };
  return { arrange: has('window_management', 'set_frames', 'hide', 'show'), open: has('applications', 'pick', 'open'), sync: has('storage', 'sync_state', 'sync_enable', 'sync_put', 'sync_list') };
}

// ---------------------------------------------------------------- the edge of the display
async function slideOut(hit: PointerEdge): Promise<void> {
  if (view) return;
  const v: View = view = newView({ mode: 'edge', side: hit.edge, pointerY: hit.y });
  try {
    const [now, screens] = await Promise.all([read(), screensNow()]);
    if (view !== v) return;
    // Without the permission the edge does nothing: a card that explains it would open by accident all day.
    if (now.state !== 'ready' || !now.windows.length) { view = undefined; return; }
    Object.assign(v, { state: now.state, windows: now.windows, recent: now.windows, screens, screen: screens.find(s => s.id === hit.display_id) ?? screens[0] });
    await present(v);
    void stayWhilePointed(v);
  } catch (error) { if (view === v) close(); throw error; }
}
/** The page reports the pointer leaving. This finds out when it could not: it was gone before the panel came. */
async function stayWhilePointed(v: View): Promise<void> {
  while (view === v) { await pause(700); await leaveIfAway(v); }
}
async function leaveIfAway(v: View): Promise<void> {
  if (view !== v || v.mode !== 'edge' || !v.bounds || v.edit || keyed(v)) return;
  const pointer = await pointerNow().catch(() => undefined);
  if (view === v && !v.edit && !keyed(v) && v.bounds && pointer && !covers(v.bounds, pointer)) close(true);
}

// ---------------------------------------------------------------- ⌥Tab and the command
/** ⌥Tab: the first press chooses the window before this one, each further press the next. */
async function press(by: 1 | -1): Promise<void> {
  course++;
  if ((view?.mode === 'switch' || view?.written) && !view.notice) { move(view, by); return; }
  if (view) close();
  const v: View = view = newView({ mode: 'switch', index: by });
  try {
    if (!await fill(v)) return;
    if (v.state !== 'ready') { v.mode = 'list'; await present(v); return; }
    // Nothing of the list has the focus (the Finder's desktop): the most recent window is the first choice.
    if (by === 1 && !v.windows[0]?.focused) v.index -= 1;
    // Tapped and let go: switch at once, without a list flashing by.
    for (const ms of [0, 50, 50]) {
      await pause(ms);
      if (view !== v) return;
      if (!await holding()) return commit(v);
    }
    if (view !== v) return;
    await present(v);
    // The page hears ⌥ being let go, unless that happened before it had the keyboard.
    // A letter, or a click on the field, makes it a list that stays: ⌥ is let go to go on writing.
    while (view === v && v.mode === 'switch') { await pause(120); if (view === v && v.mode === 'switch' && !await holding() && v.mode === 'switch') return commit(v); }
  } catch (error) { if (view === v) close(); throw error; }
}
const holding = async () => (await pointerNow()).modifiers?.includes('Alt') ?? true;
/** Opened by a command: it stays until a window is chosen, Esc, or a click elsewhere. `create`: with the form for a new
 * workspace of this name. */
async function openList(create?: string): Promise<void> {
  course++;
  if (view) close();
  const v: View = view = newView({ mode: 'list' });
  try {
    if (!await fill(v)) return;
    if (v.windows[0]?.focused && v.windows.length > 1) v.index = 1;
    if (create && v.state === 'ready') v.edit = { create };
    await present(v);
  } catch (error) { if (view === v) close(); throw error; }
}
/** The command to save what is on screen as a workspace. */
async function openCreate(): Promise<void> {
  for (let n = 0; !loaded && n < 50; n++) await pause(100); // Medeo has only just started
  if (usable.workspaces) return openList(await newName());
  if (view) close();
  void tell(await i18n.t('workspace.locked')).catch(() => {});
}
const newName = async () => workspaces.freeName(kept.workspaces, await i18n.t('workspace.default'));
/** Medeo's own button: the side panel beside its window. The same button closes it. */
async function openBeside(beside: WindowFrame): Promise<void> {
  course++;
  if (view?.beside || Date.now() - besideLeft < CLICK_MS) { besideLeft = 0; close(true); return; }
  if (view) close();
  const v: View = view = newView({ mode: 'edge', side: 'left', index: -1, beside });
  try {
    const [now, screens] = await Promise.all([read(), screensNow()]);
    if (view !== v) return;
    // What to do about a missing permission needs the room of the centred list.
    if (now.state !== 'ready') { view = undefined; return openList(); }
    Object.assign(v, { state: now.state, windows: now.windows, recent: now.windows, screens, screen: displayAt(screens, { x: beside.x + beside.width / 2, y: beside.y + beside.height / 2 }) });
    await present(v);
  } catch (error) { if (view === v) close(); throw error; }
}
let besideLeft = 0;
/** Reads what a centred list needs. It opens on the display the pointer is on, wherever the window in use is. */
async function fill(v: View): Promise<boolean> {
  const [now, screens, pointer] = await Promise.all([read(), screensNow(), pointerNow()]);
  if (view !== v) return false;
  Object.assign(v, { state: now.state, windows: now.windows, recent: now.windows, screens, screen: displayAt(screens, pointer) });
  void print(now.windows).catch(() => {});
  return true;
}
function move(v: View, by: number): void {
  if (v.mode === 'edge' && v.index < 0 && by < 0) v.index = 0; // up from nowhere is the last one
  const count = v.query ? v.found.length : v.windows.length;
  v.index = count ? wrap(v.index + by, count) : v.index + by;
  if (v.bounds) void post({ type: 'select', session: v.session, selected: selected(v)?.id ?? null });
}
function commit(v: View): Promise<void> | void {
  if (view !== v) return; // the page and the check of the keys may both hear ⌥ let go
  const window = selected(v);
  if (!window) return close();
  if (v.query) learn(v.query, window);
  return go(window.id, v);
}

// ---------------------------------------------------------------- finding by typing
/** What was chosen the last time for the same letters: `chosen` since Medeo started, `learned` before that. */
let learned = choices.NONE, lessons = Promise.resolve();
const chosen = new Map<string, string>();
/** Prints of titles, made before they are asked for: finding a window waits for nothing. */
const prints = new Map<string, string>();
async function print(windows: DesktopWindow[]): Promise<void> {
  const { salt } = learned;
  if (!salt) return; // nothing learned yet
  if (prints.size > 2000) prints.clear();
  for (const { title } of windows) if (!prints.has(title)) prints.set(title, await choices.printed(salt, title));
}
function look(windows: DesktopWindow[], text: string): DesktopWindow[] {
  const found = search(windows, text, book);
  return choices.lead(found, choices.recall(learned, text, found, title => prints.get(title), chosen.get(choices.typed(text))));
}
function learn(text: string, window: DesktopWindow): void {
  const typed = choices.typed(text);
  if (!typed) return;
  chosen.set(typed, window.id);
  if (!usable.choices) return;
  lessons = lessons.then(async () => {
    const salt = learned.salt || crypto.randomUUID();
    const next = choices.remember({ ...learned, salt }, text, window.application_id, await choices.printed(salt, window.title));
    if (stopped) return;
    await disk.save('choices', next);
    learned = next;
  }).catch(error => console.warn('choices', code(error)));
}
/** The field was clicked: the panel stays where it is, under the pointer, with the keyboard, also without ⌥. */
async function lookFor(v: View): Promise<void> {
  if (v.mode === 'list' || v.finding || v.notice || v.edit || v.state !== 'ready') return;
  course++;
  if (v.mode === 'switch') { v.mode = 'list'; v.written = true; } else { v.finding = true; v.index = -1; }
  void print(v.recent).catch(() => {});
  await present(v, v.bounds);
}
/** All that is typed by now. It is done at once: ⌥ let go right after a letter must find the list staying. */
function find(v: View, typed: string): void {
  if ((v.mode === 'edge' && !v.finding) || v.notice || v.edit || v.state !== 'ready') return;
  const text = typed.trim() ? typed.slice(0, 200) : '';
  if (text && v.mode === 'switch') { v.mode = 'list'; v.written = true; }
  v.home ??= v.index;
  v.query = text;
  v.found = text ? look(v.recent, text) : [];
  v.index = text ? 0 : v.home;
  if (!v.bounds) return;
  const { rows, selected: id } = message(v);
  void post({ type: 'rows', session: v.session, rows, selected: id, query: v.query, tools: tools(v) });
  void resize(v);
}

// ---------------------------------------------------------------- containers
let jumps = Promise.resolve(), edits = Promise.resolve();
/** Counts what the user does to get to a window. Whoever waits for one gives up when it moved on. */
let course = 0;
/** The container whose app is being opened: its key pressed again is the same wish, not a new one. */
let opening: { id: string; turn: number } | undefined;
/** To the container with this number. One press after the other: the second goes by the order the first leaves behind. */
function jump(slot: number): void {
  jumps = jumps.then(async () => {
    const container = kept.containers.find(c => c.slot === slot);
    if (!container || (opening?.id === container.id && opening.turn === course)) return;
    const turn = ++course;
    if (view) close();
    const { state, windows } = await read();
    if (state !== 'ready') return openList(); // says what is missing
    const inside = members(windows, container.id), next = containers.next(inside);
    if (next) void go(next.id);
    else if (!inside.some(w => w.focused)) void open(container, windows, turn).catch(error => console.warn('open', code(error)));
  }).catch(error => console.warn('container', slot, code(error)));
}
/** To the front with the windows of a workspace. The others are hidden, or stay where they are, behind them. */
function goTo(id: string): void {
  jumps = jumps.then(async () => {
    const workspace = kept.workspaces.workspaces.find(w => w.id === id);
    if (!workspace) return;
    const turn = ++course;
    if (view) close();
    const { state, windows } = await read();
    if (state !== 'ready') return openList();
    const say = async (key: string, values: Record<string, string> = {}) => { void tell(await i18n.t(key, values)).catch(() => {}); };
    const done = keep.on() ? await keep.show(workspace, windows, settings.hide, () => course === turn) : undefined;
    if (!keep.on()) current = id;
    const ids = done && !done.raise ? [done.focus] : workspaces.forward(windows, workspace, where(windows), kept.workspaces);
    if (!ids) return say('workspace.empty', { name: workspace.name });
    stale = true;
    if (course !== turn) return;
    // The next key waits for the windows, not for what is said about them.
    if (ids.length) try { await bringForward(ids); } catch (error) { console.warn('switch failed', code(error)); return void tell(await reason(code(error))).catch(() => {}); }
    if (!done || view) return;
    // One thing at a time, what matters most first.
    if (done.suggested) await say('region.suggested');
    else if (done.hid && !await storage.get('explained')) { await storage.set('explained', true); await say('workspace.hidden'); }
    else if (done.stubborn.length) await say('region.stubborn', { app: done.stubborn.join(', ') });
  }).catch(async error => {
    console.warn('workspace', code(error));
    void tell(await (code(error) === 'os_permission_denied' ? reason(code(error)) : i18n.t('workspace.failed'))).catch(() => {});
  }).catch(() => {});
}
/** What the buttons under the workspaces do. The panel stays and shows what became of it. */
function tool(v: View, what: 'undo' | 'restore' | 'show' | 'pause'): void {
  jumps = jumps.then(async () => {
    if (!arranging()) return;
    const { windows } = await read();
    if (what === 'undo') { const { focus } = await keep.undo(windows); if (focus) await bringForward([focus]).catch(() => {}); }
    else if (what === 'restore') await keep.restore(windows);
    else if (what === 'show') await keep.showAll();
    else await keep.pause(!keep.state(windows).paused);
    await renew(v);
  }).catch(async error => { console.warn(what, code(error)); if (view === v) close(); void tell(await i18n.t('workspace.failed')).catch(() => {}); }).catch(() => {});
}
/** Reads the windows anew and draws all of the panel. */
async function renew(v: View): Promise<void> {
  stale = true;
  const now = await read();
  if (view !== v) return;
  v.windows = keepOrder(v.windows.map(w => w.id), now.windows); v.recent = now.windows;
  await redraw(v);
}
/** A place for a container: an area of a display, where its window is now, or none. */
function setRegion(v: View, container: string, region: (windows: DesktopWindow[]) => ReturnType<typeof regionOf> | null): void {
  edits = edits.then(async () => {
    if (!arranging() || !kept.containers.some(c => c.id === container)) return;
    const { windows } = await read(), goal = region(windows);
    if (goal === undefined) return;
    const { stubborn } = await keep.setRegion(container, goal, windows, together(container));
    v.stubborn = stubborn.join(', ');
    await renew(v);
  }).catch(async error => { console.warn('region', code(error)); if (view === v) close(); await tell(await i18n.t('workspace.failed')); }).catch(() => {});
}
/** Starts the app of a container with what is attached to it. Resolves with the app, and what went wrong as a key of `container.*`.
 * `empty`: there is nothing to start. `starting` hears of it just before. */
async function start(container: containers.Container, windows: DesktopWindow[], activate: boolean, starting: (app: string) => Promise<boolean>): Promise<{ app: string; failed?: string }> {
  const items = attached(container.id);
  let app = '';
  // Once more with a new list: the app may have been installed or updated since.
  for (const again of [false, true]) {
    let choice: ReturnType<typeof containers.toOpen>;
    try { const list = await installed(again); choice = items.length ? containers.first(container, list, book) : containers.toOpen(container, windows, list, book); }
    catch (error) { console.info('applications', code(error)); } // not allowed, or not on this system
    if (!choice) return { app, failed: 'empty' };
    app = choice.name;
    if (!choice.app) { if (again) return { app, failed: 'not_installed' }; continue; }
    if (!await starting(app)) return { app };
    const error = await launch(choice.app.id, items.map(i => i.target), activate);
    // An outcome that is not known may still bring a window.
    if (!error || error === 'application_outcome_unknown') break;
    console.warn('open', error);
    if (error === 'target_missing' || error === 'target_refused') return { app, failed: error };
    if (error === 'application_busy') return { app, failed: 'busy' };
    if (again || !['application_changed', 'application_missing'].includes(error)) return { app, failed: 'open_failed' };
  }
  return { app };
}
/** Waits until every one of these containers has a window, with `fresh` one that is not among `windows`. Resolves with those that
 * have none, and with undefined when the user has gone on to something else. */
async function arrived(ids: string[], known: DesktopWindow[], turn: number, fresh = false): Promise<{ windows: DesktopWindow[]; missing: string[]; other: ReadonlySet<string> } | undefined> {
  const wait = targets.patience(Date.now()), before = new Set(known.map(w => w.id)), seen = new Set(before), other = new Set<string>();
  for (;;) {
    const { windows } = await read();
    if (course !== turn || stopped) return undefined;
    const found = (id: string) => members(windows, id).some(w => isReal(w) && (!fresh || !before.has(w.id)));
    const missing = ids.filter(id => kept.containers.some(c => c.id === id) && !found(id));
    for (const w of windows) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
      // Something came, if not yet what is waited for.
      for (const id of missing) if (containers.asksFor(kept.containers.find(c => c.id === id)!, w, book)) { wait.heard(Date.now()); if (isReal(w)) other.add(id); }
    }
    if (!missing.length || wait.over(Date.now())) return { windows, missing, other };
    await pause(150);
  }
}
/** Opens the app of a container without a window and goes to the window when it comes, unless the user has gone elsewhere.
 * `anyway`: also when it has a window, which the app may use again. */
async function open(container: containers.Container, windows: DesktopWindow[], turn: number, anyway = false): Promise<void> {
  // What is said last counts: it takes the place of the word that the app is being opened.
  const say = async (key: string, values: Record<string, string>) => {
    const text = await i18n.t(`container.${key}`, values);
    if (course !== turn) return;
    if (view?.notice) close();
    void tell(text).catch(() => {});
  };
  const from = windows.find(w => w.focused)?.id, had = anyway && members(windows, container.id).some(isReal);
  const mark = opening = { id: container.id, turn };
  try {
    const { app, failed } = await start(container, windows, true, async app => { if (!view?.notice) await say('opening', { app }); return course === turn; });
    if (failed) return await say(failed, failed === 'empty' || failed.startsWith('target_') ? { name: container.name } : { app });
    if (course !== turn) return;
    const came = await arrived([container.id], windows, turn, had);
    if (!came) return;
    if (came.missing.length) { if (!had) await say(came.other.size ? 'other_window' : 'no_window', { app }); return; }
    if (view?.notice) close();
    const inside = members(came.windows, container.id).filter(w => isReal(w) && (!had || !windows.some(o => o.id === w.id))), focused = came.windows.find(w => w.focused);
    if (keep.on() && grouping()) await keep.bring(container.id, inside.map(w => w.id), came.windows, together(container.id)).catch(error => console.warn('place', code(error)));
    // In front may be what was there before, or the app itself. Anything else the user went to meanwhile.
    const elsewhere = focused && focused.id !== from && !containers.asksFor(container, focused, book);
    if (course === turn && !inside.some(w => w.focused) && !elsewhere && inside[0]) void go(inside[0].id);
  } finally { if (opening === mark) opening = undefined; }
}
/** Opens every app of a workspace that has no window yet, waits for the windows, and shows the workspace. */
async function openAll(id: string): Promise<void> {
  const workspace = kept.workspaces.workspaces.find(w => w.id === id);
  if (!workspace) return;
  const turn = ++course;
  if (view) close();
  const { state, windows } = await read();
  if (state !== 'ready') return openList();
  const empty = kept.containers.filter(c => workspace.containers.includes(c.id) && c.rules.length && !members(windows, c.id).some(isReal));
  const failed: { id: string; key: string; name: string; app: string }[] = [], names = new Map<string, string>();
  if (empty.length) void tell(await i18n.t('workspace.opening', { name: workspace.name })).catch(() => {});
  for (const container of empty) {
    const { app, failed: key } = await start(container, (await read()).windows, false, async () => course === turn);
    if (course !== turn) return;
    names.set(container.id, app);
    if (key && key !== 'empty') failed.push({ id: container.id, key, name: container.name, app });
  }
  const came = await arrived(empty.map(c => c.id).filter(id => !failed.some(f => f.id === id)), windows, turn);
  if (!came) return;
  for (const id of came.missing) failed.push({ id, key: came.other.has(id) ? 'other_window' : 'no_window', name: kept.containers.find(c => c.id === id)!.name, app: names.get(id) ?? '' });
  if (view?.notice) close();
  goTo(id);
  await jumps;
  if (!failed.length) return;
  const { key, name, app } = failed[0];
  const text = failed.length > 1 ? await i18n.t('workspace.not_opened', { names: failed.map(f => f.app || f.name).join(', ') }) : await i18n.t(`container.${key}`, key.startsWith('target_') ? { name } : { app });
  if (view?.notice) close();
  void tell(text).catch(() => {});
}
async function installed(again: boolean): Promise<containers.Installed[]> {
  let list = await applications.list(again);
  for (let n = 0; list.status === 'loading' && n < 100; n++) { await pause(100); list = await applications.list(); }
  if (list.status !== 'ready') throw Error(list.error ?? list.status);
  return list.entries;
}
/** Resolves with what went wrong. */
async function launch(id: string, items: string[], activate: boolean): Promise<string | undefined> {
  // The SDK this is built with does not know `open` yet.
  const ask = () => opens && (items.length || !activate) ? capabilities.invoke<{ id: string }>('applications.open', { id, targets: items, activate }) : applications.launch(id);
  try {
    let job: { id: string } | undefined;
    // One app at a time: the one before may still be starting.
    for (let n = 0; !job; n++) try { job = await ask(); } catch (error) { if (code(error) !== 'application_busy' || n > 9) throw error; await pause(200); }
    for (let n = 0; n < 250; n++) {
      const { launch } = await applications.state();
      if (launch?.id !== job.id || launch.status === 'completed') return undefined;
      if (launch.status !== 'running') return launch.error ?? 'failed';
      await pause(100);
    }
    return 'application_outcome_unknown';
  } catch (error) { return code(error); }
}
/** One change after the other, each stored before it counts; then `after` shows it. */
function change(v: View | undefined, make: (now: Kept) => Partial<Kept>, after: () => Promise<void> | void, failed = 'container.failed', then?: () => Promise<void>): void {
  edits = edits.then(async () => {
    if (!loaded) throw Error('storage_failed');
    const before = kept.pins, next = { ...kept, ...make(kept) };
    await store(next);
    if (next.apps !== kept.apps) book = apps.book(next.apps);
    // A window may have been recognized meanwhile, and is where it was before.
    kept = { ...next, pins: new Map([...[...kept.pins].filter(([id]) => !before.has(id)), ...next.pins]) };
    await then?.();
    await applyKeys();
    if (watching()) lookLater(0);
    syncSoon();
    if (v && view === v) await after();
  }).catch(async error => {
    console.warn('containers', code(error));
    if (v && view === v) close();
    await tell(await i18n.t(failed));
  }).catch(() => {});
}
/** All of it or nothing. What is new goes to keys of its own, after a copy of the containers as they were. */
async function store(next: Kept): Promise<void> {
  const boxes = next.containers !== kept.containers, spaces = next.workspaces !== kept.workspaces, names = next.apps !== kept.apps, files = next.files !== kept.files;
  if (spaces || names || files) await disk.copy();
  if (boxes) await storage.set(STORE, containers.stored(next.containers));
  try {
    if (spaces) await disk.save('workspaces', next.workspaces);
    if (names) await disk.save('apps', { ...appsFile, ...apps.stored(next.apps) });
    if (files) await disk.save('files', next.files);
  } catch (error) {
    if (boxes) await storage.set(STORE, containers.stored(kept.containers)).catch(() => {});
    throw error;
  }
}
async function load(): Promise<void> {
  const boxes = containers.parse(await storage.get(STORE));
  const [spaces, names, lessons, files] = await Promise.all([
    disk.load('workspaces', workspaces.parse, workspaces.NONE), disk.load('apps', value => { appsFile = value; return apps.parse(value); }, []), disk.load('choices', choices.parse, choices.NONE), disk.load('files', targets.parse, targets.NONE),
  ]);
  Object.assign(usable, { workspaces: spaces.usable, apps: names.usable, choices: lessons.usable, files: files.usable });
  for (const [key, on] of Object.entries(usable)) if (!on) console.warn('not read, left alone:', key);
  book = apps.book(names.value);
  learned = lessons.value;
  kept = { containers: boxes, pins: new Map(), workspaces: spaces.value, apps: names.value, files: files.value };
  const can = await able();
  opens = can.open;
  await keep.load(can.arrange).catch(error => console.warn('keeper', code(error)));
  await syncing.load(can.sync).catch(error => console.warn('sync', code(error)));
  loaded = true;
}
/** The panel changes from the list to a form or back. It is placed anew, under the pointer. */
async function turn(v: View, edit: View['edit']): Promise<void> {
  const [now, pointer] = await Promise.all([edit ? undefined : read(), pointerNow().catch(() => undefined)]);
  if (view !== v) return;
  const back = v.edit && !edit;
  if (edit && !v.edit) v.from = v.windows.find(w => w.focused)?.id;
  v.edit = edit; v.stubborn = undefined;
  if (now) { v.windows = keepOrder(v.windows.map(w => w.id), now.windows); v.recent = now.windows; if (v.query) v.found = look(v.recent, v.query); }
  if (pointer) v.pointerY = pointer.y;
  await present(v);
  // macOS gives the keyboard back by itself. On Windows no window at all has it once the panel lets go. A panel that keeps it for its
  // field, or beside a window, would go with it.
  if (WINDOWS && back && v.from && !keyed(v) && v.mode === 'edge' && view === v) await wait(windowManagement.activate(v.from)).catch(error => console.warn('focus', code(error)));
}
const newId = () => crypto.randomUUID();
/** A change to the workspaces alone. Where there is none, or what is stored is not ours to change, nothing happens. */
const arrange = (v: View, make: (all: workspaces.Workspaces) => workspaces.Workspaces, after: () => Promise<void> | void = () => redraw(v), then?: () => Promise<void>): void => {
  if (usable.workspaces && grouping()) change(v, now => ({ workspaces: make(now.workspaces) }), after, 'workspace.failed', then);
};
/** `save`: with the containers of the windows on screen, and new ones for those that have none. */
function create(v: View, name: string, save: boolean): void {
  let made: string | undefined, members: string[] = [];
  change(v, now => {
    const shot = save ? workspaces.snapshot(now, v.recent, book, newId) : undefined;
    const all = workspaces.create(now.workspaces, name, shot?.containers ?? [], newId);
    if (all === now.workspaces) throw Error('too_many');
    if (save) { made = all.workspaces.at(-1)!.id; members = shot!.containers; }
    return { ...shot?.state, workspaces: all };
  }, async () => {
    if (v.mode === 'edge') return turn(v, undefined);
    close();
    void tell(await i18n.t('workspace.saved', { name })).catch(() => {});
  }, 'workspace.failed', async () => { if (!made) return; current = made; if (keep.on()) await keep.adopt(members, v.recent, made); });
}
// ---------------------------------------------------------------- files and addresses of a container
let attachingTo: string | undefined;
/** The window to choose them in. The panel goes: it could not stay behind the system's dialog. */
async function attach(container: string): Promise<void> {
  if (!attaching()) return;
  attachingTo = container;
  if (view) close();
  await showTargets();
  await appWindows.open({ id: TARGETS, entry: 'ui/targets.html', title: await i18n.t('target.title'), width: 440, height: 420 });
}
async function showTargets(note?: string): Promise<void> {
  const container = kept.containers.find(c => c.id === attachingTo);
  if (container) await post({ type: 'targets', container: container.id, name: container.name, app: container.rules[0]?.app ?? '', items: attached(container.id), ...(note ? { note } : {}) });
}
function addTarget(id: string, entry: unknown, typed: unknown): void {
  const file = targets.target(entry), url = typeof typed === 'string' ? targets.address(typed) : undefined;
  if (!file && !url) { void showTargets('target.bad_address').catch(() => {}); return; }
  if (attached(id).length >= targets.MOST) return;
  change(undefined, now => file ? { files: targets.add(now.files, id, file) } : { workspaces: workspaces.setUrls(now.workspaces, id, [...new Set([...targets.urlsOf(now.workspaces.extras[id]), url!])]) }, () => {}, 'workspace.failed', () => showTargets());
}
function dropTarget(id: string, item: string): void {
  change(undefined, now => now.files.files[id]?.some(t => t.id === item) ? { files: targets.drop(now.files, id, item) } : { workspaces: workspaces.setUrls(now.workspaces, id, targets.urlsOf(now.workspaces.extras[id]).filter(url => url !== item)) }, () => {}, 'workspace.failed', () => showTargets());
}
/** The messages of that window. */
function fromTargets(m: Extract<FromPage, { type: `target-${string}` | 'hello-targets' }>): void {
  if (m.type === 'hello-targets') { void showTargets().catch(() => {}); return; }
  const container = kept.containers.find(c => c.id === m.container);
  if (!container || !attaching()) return;
  if (m.type === 'target-add') addTarget(container.id, m.target, m.address);
  else if (m.type === 'target-drop') dropTarget(container.id, String(m.target));
  else void read().then(({ windows }) => open(container, windows, ++course, true)).catch(error => console.warn('open', code(error)));
}
const redraw = async (v: View) => { await post(message(v)); await resize(v); };

// ---------------------------------------------------------------- the same on every device
let syncAt: ReturnType<typeof setTimeout> | undefined, askAgain: ReturnType<typeof setTimeout> | undefined;
/** Brings this computer and the account together, a moment after something changed here or there. */
function syncSoon(ms = 300): void {
  if (!syncing.on() || stopped || syncAt) return;
  syncAt = setTimeout(() => { syncAt = undefined; edits = edits.then(syncNow); }, ms);
}
async function syncNow(): Promise<void> {
  if (stopped || !loaded) return;
  const { status } = syncing.state();
  // Nothing is lost: the next change, or Medeo's next word, tries again.
  try { await syncing.round(); } catch (error) { console.warn('sync', code(error)); }
  clearTimeout(askAgain);
  if (!stopped && syncing.state().status === 'signed_out') askAgain = setTimeout(() => syncSoon(0), SIGNED_OUT_MS);
  await showSync().catch(() => {});
  if (status !== syncing.state().status) await redrawList().catch(() => {});
}
const redrawList = async () => { if (view?.mode === 'edge' && !view.edit && !view.notice && view.bounds) await redraw(view); };
/** What another device changed. Windows stay where they are; only what was hidden for a workspace that is gone comes back. */
async function fromSync({ next, renamed, removed, moved }: Outcome): Promise<void> {
  const { containers: boxes, workspaces: spaces = kept.workspaces, apps: names = kept.apps } = next;
  if (boxes === kept.containers && spaces === kept.workspaces && names === kept.apps) return;
  const files = usable.files ? removed.containers.reduce(targets.forget, targets.rename(kept.files, renamed)) : kept.files;
  const after = { ...kept, containers: boxes, workspaces: spaces, apps: names, files };
  await disk.copy();
  await store(after);
  if (names !== kept.apps) book = apps.book(names);
  const pins = [...kept.pins].filter(([, { container }]) => !container || !removed.containers.includes(container)).map(([id, pin]) => [id, { ...pin, container: pin.container && (renamed.get(pin.container) ?? pin.container) }] as const);
  kept = { ...after, pins: new Map(pins) };
  try {
    if (keep.on() && renamed.size) await keep.rename(renamed);
    if (keep.on()) { for (const id of removed.containers) await keep.forget(id); for (const id of removed.workspaces) await keep.ended(id); }
  } catch (error) { console.warn('keeper', code(error)); }
  await applyKeys();
  if (watching()) lookLater(0);
  const v = view, edit = v?.edit;
  if (v && edit && (('container' in edit && !boxes.some(c => c.id === edit.container)) || ('region' in edit && !boxes.some(c => c.id === edit.region)) || ('workspace' in edit && !spaces.workspaces.some(w => w.id === edit.workspace)))) await turn(v, undefined).catch(() => {});
  else await redrawList().catch(() => {});
  if (moved.length) void tellWhenFree(await i18n.t('sync.moved', { names: moved.map(({ name, slot }) => `${name} → ${slot}`).join(', ') })).catch(() => {});
}
/** Nobody asked for it, so it does not take the place of what is on screen. */
async function tellWhenFree(text: string): Promise<void> {
  for (let n = 0; view && !stopped && n < 600; n++) await pause(1000);
  if (!stopped) await tell(text);
}
/** The window to turn it on. The panel goes: Medeo's own question could not stay over it. */
async function openSync(): Promise<void> {
  for (let n = 0; !loaded && n < 50; n++) await pause(100); // Medeo has only just started
  if (view) close();
  if (!syncing.on()) { void tell(await i18n.t('sync.unavailable')).catch(() => {}); return; }
  edits = edits.then(syncNow);
  await edits;
  await appWindows.open({ id: SYNC, entry: 'ui/sync.html', title: await i18n.t('sync.title'), width: 440, height: 290 });
}
const showSync = async () => { if (syncing.on()) await post({ type: 'sync', ...syncing.state() }); };

// ---------------------------------------------------------------- switching
/** Over when the window has the focus, or when the user has meanwhile gone on to another one. Of several, one after the
 * other, only the last has to come: it is the one the user works in. */
function bringForward(ids: string[]): Promise<unknown> {
  const turn = ++course;
  const job = (async () => {
    for (const [n, id] of ids.entries()) {
      if (course !== turn || stopped) return;
      try { await wait(windowManagement.activate(id)); }
      catch (error) {
        if (code(error) === 'superseded') return;
        if (n === ids.length - 1) throw error;
        console.warn('switch failed', id, code(error));
      }
    }
  })();
  const over = () => { stale = true; if (switching === settled) switching = undefined; };
  const settled: Promise<void> = switching = job.then(over, over);
  return job;
}
async function go(ids: string | string[], from?: View): Promise<void> {
  close();
  try { await bringForward([ids].flat()); }
  catch (error) { console.warn('switch failed', error); await tell(await reason(code(error)), from); }
}
const REASONS = ['resource_missing', 'application_busy', 'window_not_focused', 'os_permission_denied'];
const reason = (error: string) => i18n.t(`error.${REASONS.includes(error) ? error : 'failed'}`);
/** Says why no window came forward: where the list was, or in the middle of the display the pointer is on. */
async function tell(text: string, from?: View): Promise<void> {
  if (view) return;
  const v: View = view = { ...newView({ mode: 'list', state: 'ready' }), ...from, session: ++sessions, notice: text, edit: undefined, bounds: undefined, query: '', home: undefined };
  try {
    if (!from && !await fill(v)) return;
    await present(v);
  } catch (error) { if (view === v) close(); throw error; }
  await pause(NOTICE_MS);
  if (view === v) close(true);
}

// ---------------------------------------------------------------- settings
async function applySettings(): Promise<void> {
  const values = await config.all();
  const numbers = ['control', 'alt', 'control_alt', 'off'].includes(values.numbers as string) ? values.numbers as containers.Numbers : 'auto';
  const hide = ['minimize', 'off'].includes(values.hide as string) ? values.hide as Hiding : 'auto';
  settings = { hide, side: values.side === 'right' ? 'right' : 'left', edge: values.edge !== false, shortcut: values.shortcut !== false, numbers };
  await wait(windowManagement.watchEdges(settings.edge ? [settings.side] : [], REST_MS));
  await applyKeys();
}
let keysJob = Promise.resolve();
/** Holds exactly the keys in use: a number only while a container has it, and what a workspace was given. Settings and
 * containers may change at once. */
function applyKeys(): Promise<void> {
  return keysJob = keysJob.then(async () => {
    const wanted = new Map(settings.shortcut ? Object.entries(KEYS) : []);
    for (const { slot } of kept.containers) {
      const key = containers.chord(settings.numbers, WINDOWS, slot);
      if (key) wanted.set(`${SLOT}${slot}`, key.keys);
    }
    for (const { id, hotkey } of kept.workspaces.workspaces) if (hotkey[SYSTEM]) wanted.set(`${SPACE}${id}`, hotkey[SYSTEM]);
    const held = new Map((await shortcuts.list().catch(() => [])).map(s => [s.id, s.accelerator]));
    for (const [id, keys] of held) if (wanted.get(id) !== keys) await shortcuts.unregister(id).catch(() => {});
    blocked.clear();
    for (const [id, keys] of wanted) {
      if (held.get(id) === keys) continue;
      await shortcuts.register(id, keys, false).catch(error => { console.warn('shortcut', keys, code(error)); blocked.add(id); });
    }
  });
}
/** First start without Accessibility: say what is missing once, instead of a panel that never comes. */
async function welcome(): Promise<void> {
  const now = await read();
  if (now.state !== 'denied' || await storage.get('welcomed')) return;
  await storage.set('welcomed', true);
  await openList();
}

export const { activate, deactivate } = definePlugin({
  activate(context) {
    stopped = false;
    // The platform is ours only once activate has returned: start shortly after.
    void (async () => {
      for (let attempt = 0; attempt < 20 && !stopped; attempt++) {
        await pause(attempt ? 1000 : 50);
        try {
          if (!loaded) await load();
          await applySettings();
          // Asking for the list starts the observation, so that the order is known when it is needed.
          await warmUp();
          if (watching()) lookLater(0);
          syncSoon();
          started = true;
          break;
        } catch (error) { console.warn('start', attempt, code(error)); if (/permission_denied/.test(code(error))) break; }
      }
      await pause(1500);
      if (!stopped) await welcome();
    })().catch(error => console.warn('start', code(error)));

    context.commands.register('window-switcher.open', async args => { const beside = besideOf(args); await (beside ? openBeside(beside) : openList()); return { ok: true }; });
    context.commands.register('window-switcher.save-workspace', async () => { await openCreate(); return { ok: true }; });
    context.commands.register('window-switcher.sync', async () => { await openSync(); return { ok: true }; });
    const on = (dispose: () => void) => { context.subscriptions.push({ dispose }); };
    // The first answer after Medeo starts is often still empty: the list itself comes with this signal.
    on(events.onSignal('windows', () => { stale = true; if (watching()) lookLater(LOOK_MS); return view || !started || icons.size ? refresh() : warmUp(); }));
    // The SDK this is built with does not know the name yet. An older Medeo never rings it.
    on(events.onSignal('displays' as 'windows', () => displaysChanged()));
    on(events.onSignal('sync' as 'windows', () => syncSoon()));
    on(events.onSignal('edges', async () => { const hit = (await windowManagement.edgeEvents()).at(-1); if (hit && settings.edge) await slideOut(hit); }));
    on(events.onSignal('shortcuts', async () => {
      const pressed = await shortcuts.events() as { id: string }[];
      for (const { id } of pressed) {
        if (id.startsWith(SLOT)) jump(Number(id.slice(SLOT.length)));
        else if (id.startsWith(SPACE)) goTo(id.slice(SPACE.length));
        else void press(id === 'previous' ? -1 : 1).catch(error => console.warn('shortcut', code(error)));
      }
    }));
    on(events.onSignal('permissions', () => { stale = true; return applySettings(); }));
    on(config.onDidChange(() => { void applySettings().catch(() => {}); }));
    on(channel.onMessage<FromPage>(m => {
      if (m?.type === 'hello') {
        pageReady = true; sentIcons.clear();
        if (view) void post(message(view));
        void loadIcons(view?.windows ?? []).catch(() => {});
        return;
      }
      if (m?.type === 'hello-sync') { void showSync().catch(() => {}); return; }
      if (m?.type === 'sync-changed') { syncSoon(0); return; }
      if (m?.type === 'hello-targets' || m?.type === 'target-add' || m?.type === 'target-drop' || m?.type === 'target-open') return fromTargets(m);
      const v = view;
      if (!v || m?.session !== v.session) return;
      const window = 'window' in m ? v.windows.find(w => w.id === m.window) : undefined;
      const failed = (error: unknown) => { console.warn('panel', code(error)); if (view === v) close(); };
      switch (m.type) {
        case 'leave': setTimeout(() => void leaveIfAway(v), AWAY_MS); break;
        case 'pick': {
          const picked = v.windows.find(w => w.id === m.id);
          if (picked && v.query) learn(v.query, picked);
          if (picked) void go(m.id, v);
          break;
        }
        case 'look': void lookFor(v).catch(failed); break;
        case 'find': find(v, String(m.text ?? '')); break;
        case 'move': move(v, m.by); break;
        case 'commit': void commit(v); break;
        case 'cancel': if (v.beside) besideLeft = Date.now(); close(); break;
        case 'jump': jump(m.slot); break;
        case 'edit':
          if (v.mode !== 'edge' && !v.edit) break;
          // After what was changed last: a name just typed is on the list it goes back to.
          void edits.then(async () => turn(v, m.region && arranging() && kept.containers.some(c => c.id === m.region) ? { region: m.region } : window && m.names && usable.apps ? { app: window } : window ? { window }
            : m.create && usable.workspaces ? { create: await newName() }
            : kept.workspaces.workspaces.some(w => w.id === m.workspace) ? { workspace: m.workspace! }
            : kept.containers.some(c => c.id === m.container) ? { container: m.container! } : undefined)).catch(failed);
          break;
        case 'put': if (window && containers.SLOTS.some(s => s === m.slot)) change(v, now => containers.put(now, window, m.slot, m.title, newId, book), () => turn(v, undefined)); break;
        case 'out': if (window) change(v, now => containers.takeOut(now, window, v.windows, book), () => turn(v, undefined)); break;
        // Not drawn again: the field the name was typed into has it already, and may still have the caret.
        case 'rename': change(v, now => containers.rename(now, m.container, m.name), () => {}); break;
        case 'renumber': change(v, now => containers.renumber(now, m.container, m.slot), () => redraw(v)); break;
        case 'drop-rule': change(v, now => containers.dropRule(now, m.container, m.index), () => redraw(v)); break;
        case 'remove': change(v, now => ({ ...containers.remove(now, m.container), workspaces: workspaces.forget(now.workspaces, m.container), files: usable.files ? targets.forget(now.files, m.container) : now.files }), () => turn(v, undefined), undefined, async () => { if (keep.on()) await keep.forget(m.container); }); break;
        case 'add-name': if (window && usable.apps) change(v, now => ({ apps: apps.add(now.apps, window, m.name, newId) }), () => redraw(v), 'workspace.failed'); break;
        case 'drop-app': if (usable.apps) change(v, now => ({ apps: apps.drop(now.apps, m.app) }), () => redraw(v), 'workspace.failed'); break;
        case 'go': goTo(m.workspace); break;
        case 'stash': if (window && grouping()) change(v, now => workspaces.stash(now, window), () => turn(v, undefined)); break;
        case 'create': if (usable.workspaces) create(v, m.name, m.save); break;
        case 'limit': arrange(v, all => workspaces.limit(all, m.container, m.capacity, m.overflow)); break;
        case 'rename-workspace': arrange(v, all => workspaces.rename(all, m.workspace, m.name), () => {}); break;
        case 'move-workspace': arrange(v, all => workspaces.move(all, m.workspace, m.by)); break;
        case 'member': arrange(v, all => workspaces.toggle(all, m.workspace, m.container)); break;
        case 'keys': arrange(v, all => workspaces.setKeys(all, m.workspace, SYSTEM, m.keys)); break;
        case 'remove-workspace': arrange(v, all => workspaces.remove(all, m.workspace), () => turn(v, undefined), async () => { if (keep.on()) await keep.ended(m.workspace); }); break;
        case 'main': arrange(v, all => workspaces.setMain(all, m.container, m.on === true)); break;
        case 'region': {
          const { display, area } = m;
          if (area === null) setRegion(v, m.container, () => null);
          else if (isArea(area) && keysOf(v.screens).some(k => k.key === display)) setRegion(v, m.container, () => ({ display, area }));
          break;
        }
        case 'region-here': setRegion(v, m.container, windows => { const at = members(windows, m.container).find(w => !w.minimized && !w.hidden && !w.fullscreen); return at && regionOf(at.frame, v.screens); }); break;
        case 'sync': void openSync().catch(failed); break;
        case 'attach': void edits.then(() => attach(m.container)).catch(failed); break;
        case 'open-all': void edits.then(() => openAll(m.workspace)).catch(error => console.warn('open', code(error))); break;
        case 'tool': tool(v, m.do); break;
        case 'leave-app': if (window && arranging()) { edits = edits.then(async () => { await keep.leave(window.application_id, m.on === true); await redraw(v); }).catch(failed); } break;
      }
    }));
    context.subscriptions.push(launcher.provide({
      async search(query, { scoped, limit }) {
        if (!query.trim() && !scoped) return [];
        const title = await i18n.t('launcher.switch');
        return look((await read()).windows, query).slice(0, scoped ? limit : Math.min(limit, 6)).map(w => ({
          id: w.id, title: w.title || w.application, subtitle: w.application,
          ...(w.application_path ? { icon: { file: w.application_path } } : {}),
          actions: [{ id: 'switch', title }],
        }));
      },
      async action(id, _action, { query }) {
        const window = query.trim() ? (await read()).windows.find(w => w.id === id) : undefined;
        if (window) learn(query, window);
        try { await bringForward([id]); return { close: true }; }
        catch (error) { return { toast: await reason(code(error)), refresh: true }; }
      },
    }));
  },
  deactivate() { stopped = true; view = undefined; for (const timer of [looking, keeping, syncAt, askAgain]) clearTimeout(timer); },
});
