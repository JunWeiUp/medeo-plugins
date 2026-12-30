// Window Switcher: the windows of every app in a panel at the side of the display, under ⌥Tab
// (Alt+` on Windows) and in the launcher, on Medeo's `window_management` capability. Medeo observes the windows and
// brings exactly one of them forward; this plugin decides what is shown, where, and when it goes. Windows go into
// numbered containers by themselves (src/containers.ts), and Control+1 to 9 (Alt on Windows) switches to them.
import { appWindows, applications, channel, config, definePlugin, events, i18n, launcher, operations, shortcuts, storage, windowManagement } from '@one2x/medeo-plugin-sdk';
import type { DesktopWindow, DesktopWindows, ManagedScreen, PointerEdge, WindowFrame } from '@one2x/medeo-plugin-sdk';
import * as containers from './src/containers.ts';
import { SIZE, besideOf, cardHeight, covers, displayAt, keepOrder, place, placeBeside, rowsOf, search, sections, wrap, type Box, type Mode, type Side } from './src/model.ts';
import type { FromPage, FromWorker, Show } from './src/protocol.ts';

const PANEL = 'panel';
/** Windows keeps Alt+Tab for its own switcher and gives it to nobody. */
const WINDOWS = /Windows/.test(navigator.userAgent), KEY = WINDOWS ? '`' : 'Tab';
const KEYS = { next: `Alt+${KEY}`, previous: `Alt+Shift+${KEY}` };
/** How long the pointer rests at the edge, and how long it may stay off the panel. */
const REST_MS = 120, AWAY_MS = 260, SLIDE_MS = 150, NOTICE_MS = 2600;
/** A click on the button that opened the panel first takes the keyboard from it, and then runs the command again. */
const CLICK_MS = 500;
/** A switch is over long before this, unless its app hangs. */
const SWITCH_MS = 400;
/** How long an app that was opened may take to show its window. */
const OPEN_MS = 15_000;
/** Where the containers are stored, and the ids of their keys: `slot-1`. */
const STORE = 'containers', SLOT = 'slot-';
const wait = <T>(job: Promise<{ id: string; status: string }>) => job.then(j => operations.wait<T>(j));
const code = (error: unknown) => (error instanceof Error ? error.message : String(error)) || 'failed';
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const post = (message: FromWorker) => channel.post(message);

/** What is on screen, or about to be. Every message of the page names its session. */
interface View {
  session: number; mode: Mode; side: Side;
  state: Show['state']; notice?: string;
  windows: DesktopWindow[]; index: number;
  screens: ManagedScreen[]; screen?: ManagedScreen; pointerY?: number; bounds?: WindowFrame;
  /** The side panel while the user changes something: it has the keyboard and stays when the pointer leaves. */
  edit?: { window: DesktopWindow } | { container: string };
  /** The window the user was in when the form took the keyboard. */
  from?: string;
  /** The window a command asked the side panel to be beside. */
  beside?: WindowFrame;
}
let view: View | undefined, sessions = 0, stopped = false;
/** The last answer, or the question still under way: two who ask at once get the same list. */
let list: Promise<DesktopWindows> | undefined, stale = true;
let settings = { side: 'left' as Side, edge: true, shortcut: true, numbers: 'auto' as containers.Numbers };
/** The containers, and what was put by hand since Medeo started. `loaded`: never write over what could not be read. */
let kept: containers.Change = { containers: [], pins: new Map() }, loaded = false;
/** Numbers whose key somebody else has. */
const blocked = new Set<number>();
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
const containerOf = (window: DesktopWindow) => containers.containerOf(window, kept.containers, kept.pins);
const boxes = (): Box[] => kept.containers.map(({ id, slot, name, rules }) => ({
  id, slot, name, key: containers.chord(settings.numbers, WINDOWS, slot)?.label ?? '', blocked: blocked.has(slot), rules: rules.map(({ app, title }) => title ? { app, title } : { app }),
}));
const drawn = (v: View, windows = v.windows) => rowsOf(windows, v.screens, v.screen?.id ?? '', w => containerOf(w)?.id);
/** The windows in the order the keys go through them. */
function inOrder(v: View): DesktopWindow[] {
  if (!v.beside) return v.windows;
  const at = new Map(v.windows.map(w => [w.id, w]));
  return sections(drawn(v), boxes()).flatMap(s => s.rows.map(r => at.get(r.id)!));
}
function message(v: View): Show {
  const edit = v.edit && ('container' in v.edit ? v.edit : { window: drawn(v, [v.edit.window])[0], title: containers.lasting(v.edit.window), slot: containerOf(v.edit.window)?.slot ?? 0 });
  return {
    type: 'show', session: v.session, mode: v.mode, side: v.side, state: v.state, rows: drawn(v), boxes: v.mode === 'edge' ? boxes() : [],
    selected: selected(v)?.id ?? null, notice: v.notice, edit, stays: !!v.beside,
  };
}
function height(v: View): number {
  if (v.notice) return SIZE.note;
  const { rows, boxes, edit } = message(v);
  if (!edit) return cardHeight(v.mode, rows, boxes);
  return 'container' in edit ? SIZE.box + Math.max(1, boxes.find(b => b.id === edit.container)?.rules.length ?? 0) * SIZE.row : SIZE.put + (edit.slot ? SIZE.tall : 0);
}
/** At the side nothing is chosen, unless the panel has the keyboard and an arrow key was pressed (`index` 0 and up). */
function selected(v: View): DesktopWindow | undefined {
  if (v.mode === 'edge' && (!v.beside || v.index < 0)) return undefined;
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
/** Its content became longer or shorter. The side panel grows downwards only: what is under the pointer stays there. */
async function resize(v: View): Promise<void> {
  if (!v.bounds) return;
  const next = measure(v), bottom = v.screen ? v.screen.visible_frame.y + v.screen.visible_frame.height : Infinity;
  v.bounds = v.mode === 'edge' ? { ...next, y: v.bounds.y, height: Math.min(next.height, bottom - v.bounds.y) } : next;
  await appWindows.setBounds(PANEL, v.bounds).catch(() => {});
}
async function present(v: View): Promise<void> {
  v.bounds = measure(v);
  // A loaded page draws it while still hidden; a new one asks with `hello`.
  await post(message(v));
  const title = await i18n.t('plugin.name');
  if (view !== v) return; // closed before it was there: opening it now would leave it behind
  await appWindows.open({
    id: PANEL, entry: 'ui/panel.html', title, width: v.bounds.width, height: v.bounds.height, bounds: v.bounds,
    panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: true,
    // Sliding out under the pointer must not take the keyboard from the app the user types in.
    focusable: (v.mode !== 'edge' || !!v.edit || !!v.beside) && !v.notice,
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
  const before = v.windows.length, chosen = selected(v)?.id, state = v.state;
  v.state = now.state;
  v.windows = keepOrder(v.windows.map(w => w.id), now.windows);
  if (chosen) v.index = Math.max(0, inOrder(v).findIndex(w => w.id === chosen));
  if (state !== v.state) return present(v); // Accessibility was just allowed
  const { rows, selected: id } = message(v);
  await post({ type: 'rows', session: v.session, rows, selected: id });
  if (before !== v.windows.length) await resize(v);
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

// ---------------------------------------------------------------- the edge of the display
async function slideOut(hit: PointerEdge): Promise<void> {
  if (view) return;
  const v: View = view = { session: ++sessions, mode: 'edge', side: hit.edge, state: 'starting', windows: [], index: 0, screens: [], pointerY: hit.y };
  try {
    const [now, screens] = await Promise.all([read(), screensNow()]);
    if (view !== v) return;
    // Without the permission the edge does nothing: a card that explains it would open by accident all day.
    if (now.state !== 'ready' || !now.windows.length) { view = undefined; return; }
    Object.assign(v, { state: now.state, windows: now.windows, screens, screen: screens.find(s => s.id === hit.display_id) ?? screens[0] });
    await present(v);
    void stayWhilePointed(v);
  } catch (error) { if (view === v) close(); throw error; }
}
/** The page reports the pointer leaving. This finds out when it could not: it was gone before the panel came. */
async function stayWhilePointed(v: View): Promise<void> {
  while (view === v) { await pause(700); await leaveIfAway(v); }
}
async function leaveIfAway(v: View): Promise<void> {
  if (view !== v || v.mode !== 'edge' || !v.bounds || v.edit || v.beside) return;
  const pointer = await pointerNow().catch(() => undefined);
  if (view === v && !v.edit && v.bounds && pointer && !covers(v.bounds, pointer)) close(true);
}

// ---------------------------------------------------------------- ⌥Tab and the command
/** ⌥Tab: the first press chooses the window before this one, each further press the next. */
async function press(by: 1 | -1): Promise<void> {
  course++;
  if (view?.mode === 'switch' && !view.notice) { move(view, by); return; }
  if (view) close();
  const v: View = view = { session: ++sessions, mode: 'switch', side: settings.side, state: 'starting', windows: [], index: by, screens: [] };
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
    while (view === v) { await pause(120); if (view === v && !await holding()) return commit(v); }
  } catch (error) { if (view === v) close(); throw error; }
}
const holding = async () => (await pointerNow()).modifiers?.includes('Alt') ?? true;
/** Opened by a command: it stays until a window is chosen, Esc, or a click elsewhere. */
async function openList(): Promise<void> {
  course++;
  if (view) close();
  const v: View = view = { session: ++sessions, mode: 'list', side: settings.side, state: 'starting', windows: [], index: 0, screens: [] };
  try {
    if (!await fill(v)) return;
    if (v.windows[0]?.focused && v.windows.length > 1) v.index = 1;
    await present(v);
  } catch (error) { if (view === v) close(); throw error; }
}
/** Medeo's own button: the side panel beside its window. The same button closes it. */
async function openBeside(beside: WindowFrame): Promise<void> {
  course++;
  if (view?.beside || Date.now() - besideLeft < CLICK_MS) { besideLeft = 0; close(true); return; }
  if (view) close();
  const v: View = view = { session: ++sessions, mode: 'edge', side: 'left', state: 'starting', windows: [], index: -1, screens: [], beside };
  try {
    const [now, screens] = await Promise.all([read(), screensNow()]);
    if (view !== v) return;
    // What to do about a missing permission needs the room of the centred list.
    if (now.state !== 'ready') { view = undefined; return openList(); }
    Object.assign(v, { state: now.state, windows: now.windows, screens, screen: displayAt(screens, { x: beside.x + beside.width / 2, y: beside.y + beside.height / 2 }) });
    await present(v);
  } catch (error) { if (view === v) close(); throw error; }
}
let besideLeft = 0;
/** Reads what a centred list needs. It opens on the display the pointer is on, wherever the window in use is. */
async function fill(v: View): Promise<boolean> {
  const [now, screens, pointer] = await Promise.all([read(), screensNow(), pointerNow()]);
  if (view !== v) return false;
  Object.assign(v, { state: now.state, windows: now.windows, screens, screen: displayAt(screens, pointer) });
  return true;
}
function move(v: View, by: number): void {
  if (v.beside && v.index < 0 && by < 0) v.index = 0; // up from nowhere is the last one
  v.index = v.windows.length ? wrap(v.index + by, v.windows.length) : v.index + by;
  if (v.bounds) void post({ type: 'select', session: v.session, selected: selected(v)?.id ?? null });
}
function commit(v: View): Promise<void> | void {
  if (view !== v) return; // the page and the check of the keys may both hear ⌥ let go
  const window = selected(v);
  if (window) return go(window.id, v);
  close();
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
    const next = containers.target(windows, container, kept.containers, kept.pins);
    if (next) void go(next.id);
    else if (!windows.some(w => w.focused && containerOf(w) === container)) void open(container, windows, turn).catch(error => console.warn('open', code(error)));
  }).catch(error => console.warn('container', slot, code(error)));
}
/** Opens the app of a container without a window and goes to the window when it comes, unless the user has gone elsewhere. */
async function open(container: containers.Container, windows: DesktopWindow[], turn: number): Promise<void> {
  // What is said last counts: it takes the place of the word that the app is being opened.
  const say = async (key: string, values: Record<string, string>) => {
    const text = await i18n.t(`container.${key}`, values);
    if (course !== turn) return;
    if (view?.notice) close();
    void tell(text).catch(() => {});
  };
  const from = windows.find(w => w.focused)?.id;
  const mark = opening = { id: container.id, turn };
  try {
    let name = '';
    // Once more with a new list: the app may have been installed or updated since.
    for (const again of [false, true]) {
      let choice: ReturnType<typeof containers.toOpen>;
      try { choice = containers.toOpen(container, windows, await installed(again)); }
      catch (error) { console.info('applications', code(error)); } // not allowed, or not on this system
      if (!choice) return await say('empty', { name: container.name });
      name = choice.name;
      if (!choice.app) { if (again) return await say('not_installed', { app: name }); continue; }
      if (!view?.notice) await say('opening', { app: name });
      if (course !== turn) return;
      const error = await launch(choice.app.id);
      // An outcome that is not known may still bring a window.
      if (!error || error === 'application_outcome_unknown') break;
      console.warn('open', error);
      if (again || !['application_changed', 'application_missing'].includes(error)) return await say('open_failed', { app: name });
    }
    for (const end = Date.now() + OPEN_MS; Date.now() < end; await pause(150)) {
      const now = (await read()).windows, here = kept.containers.find(c => c.id === container.id);
      if (course !== turn || stopped || !here) return;
      const focused = now.find(w => w.focused), mine = (w?: DesktopWindow) => !!w && containerOf(w) === here;
      if (now.some(mine)) {
        if (view?.notice) close();
        const next = mine(focused) ? undefined : containers.target(now, here, kept.containers, kept.pins);
        // In front may be what was there before, or the app itself. Anything else the user went to meanwhile.
        const elsewhere = focused && focused.id !== from && !here.rules.some(r => r.ids.includes(focused.application_id));
        if (next && !elsewhere) void go(next.id);
        return;
      }
    }
    await say('no_window', { app: name });
  } finally { if (opening === mark) opening = undefined; }
}
async function installed(again: boolean): Promise<containers.Installed[]> {
  let list = await applications.list(again);
  for (let n = 0; list.status === 'loading' && n < 100; n++) { await pause(100); list = await applications.list(); }
  if (list.status !== 'ready') throw Error(list.error ?? list.status);
  return list.entries;
}
/** Resolves with what went wrong. */
async function launch(id: string): Promise<string | undefined> {
  try {
    const job = await applications.launch(id);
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
function change(v: View, make: (now: containers.Change) => containers.Change, after: () => Promise<void> | void): void {
  edits = edits.then(async () => {
    if (!loaded) throw Error('storage_failed');
    const next = make(kept);
    if (next.containers !== kept.containers) await storage.set(STORE, containers.stored(next.containers));
    kept = next;
    await applyKeys();
    if (view === v) await after();
  }).catch(async error => {
    console.warn('containers', code(error));
    if (view === v) close();
    await tell(await i18n.t('container.failed'));
  }).catch(() => {});
}
/** The panel changes from the list to a form or back. It is placed anew, under the pointer. */
async function turn(v: View, edit: View['edit']): Promise<void> {
  const [now, pointer] = await Promise.all([edit ? undefined : read(), pointerNow().catch(() => undefined)]);
  if (view !== v) return;
  const back = v.edit && !edit;
  if (edit && !v.edit) v.from = v.windows.find(w => w.focused)?.id;
  v.edit = edit;
  if (now) v.windows = keepOrder(v.windows.map(w => w.id), now.windows);
  if (pointer) v.pointerY = pointer.y;
  await present(v);
  // macOS gives the keyboard back by itself. On Windows no window at all has it once the panel lets go.
  if (WINDOWS && back && v.from && !v.beside && view === v) await wait(windowManagement.activate(v.from)).catch(error => console.warn('focus', code(error)));
}
const redraw = async (v: View) => { await post(message(v)); await resize(v); };

// ---------------------------------------------------------------- switching
/** Over when the window has the focus, or when the user has meanwhile gone on to another one. */
function bringForward(id: string): Promise<unknown> {
  course++;
  const job = wait(windowManagement.activate(id)).catch(error => { if (code(error) !== 'superseded') throw error; });
  const over = () => { stale = true; if (switching === settled) switching = undefined; };
  const settled: Promise<void> = switching = job.then(over, over);
  return job;
}
async function go(id: string, from?: View): Promise<void> {
  close();
  try { await bringForward(id); }
  catch (error) { console.warn('switch failed', error); await tell(await reason(code(error)), from); }
}
const REASONS = ['resource_missing', 'application_busy', 'window_not_focused', 'os_permission_denied'];
const reason = (error: string) => i18n.t(`error.${REASONS.includes(error) ? error : 'failed'}`);
/** Says why no window came forward: where the list was, or in the middle of the display the pointer is on. */
async function tell(text: string, from?: View): Promise<void> {
  if (view) return;
  const v: View = view = { mode: 'list', side: settings.side, state: 'ready', windows: [], index: 0, screens: [], ...from, session: ++sessions, notice: text, edit: undefined, bounds: undefined };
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
  settings = { side: values.side === 'right' ? 'right' : 'left', edge: values.edge !== false, shortcut: values.shortcut !== false, numbers };
  await wait(windowManagement.watchEdges(settings.edge ? [settings.side] : [], REST_MS));
  await applyKeys();
}
let keysJob = Promise.resolve();
/** Holds exactly the keys in use: a number only while a container has it. Settings and containers may change at once. */
function applyKeys(): Promise<void> {
  return keysJob = keysJob.then(async () => {
    const wanted = new Map(settings.shortcut ? Object.entries(KEYS) : []), slots = new Map<string, number>();
    for (const { slot } of kept.containers) {
      const key = containers.chord(settings.numbers, WINDOWS, slot);
      if (key) { wanted.set(`${SLOT}${slot}`, key.keys); slots.set(`${SLOT}${slot}`, slot); }
    }
    const held = new Map((await shortcuts.list().catch(() => [])).map(s => [s.id, s.accelerator]));
    for (const [id, keys] of held) if (wanted.get(id) !== keys) await shortcuts.unregister(id).catch(() => {});
    blocked.clear();
    for (const [id, keys] of wanted) {
      if (held.get(id) === keys) continue;
      await shortcuts.register(id, keys, false).catch(error => { console.warn('shortcut', keys, code(error)); if (slots.has(id)) blocked.add(slots.get(id)!); });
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
          if (!loaded) { kept = { containers: containers.parse(await storage.get(STORE)), pins: new Map() }; loaded = true; }
          await applySettings();
          // Asking for the list starts the observation, so that the order is known when it is needed.
          await warmUp();
          started = true;
          break;
        } catch (error) { console.warn('start', attempt, code(error)); if (/permission_denied/.test(code(error))) break; }
      }
      await pause(1500);
      if (!stopped) await welcome();
    })().catch(error => console.warn('start', code(error)));

    context.commands.register('window-switcher.open', async args => { const beside = besideOf(args); await (beside ? openBeside(beside) : openList()); return { ok: true }; });
    const on = (dispose: () => void) => { context.subscriptions.push({ dispose }); };
    // The first answer after Medeo starts is often still empty: the list itself comes with this signal.
    on(events.onSignal('windows', () => { stale = true; return view || !started || icons.size ? refresh() : warmUp(); }));
    on(events.onSignal('edges', async () => { const hit = (await windowManagement.edgeEvents()).at(-1); if (hit && settings.edge) await slideOut(hit); }));
    on(events.onSignal('shortcuts', async () => {
      const pressed = await shortcuts.events() as { id: string }[];
      for (const { id } of pressed) {
        if (id.startsWith(SLOT)) jump(Number(id.slice(SLOT.length)));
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
      const v = view;
      if (!v || m?.session !== v.session) return;
      const window = 'window' in m ? v.windows.find(w => w.id === m.window) : undefined;
      const failed = (error: unknown) => { console.warn('panel', code(error)); if (view === v) close(); };
      switch (m.type) {
        case 'leave': setTimeout(() => void leaveIfAway(v), AWAY_MS); break;
        case 'pick': if (v.windows.some(w => w.id === m.id)) void go(m.id, v); break;
        case 'move': move(v, m.by); break;
        case 'commit': void commit(v); break;
        case 'cancel': if (v.beside) besideLeft = Date.now(); close(); break;
        case 'jump': jump(m.slot); break;
        case 'edit':
          if (v.mode !== 'edge') break;
          // After what was changed last: a name just typed is on the list it goes back to.
          void edits.then(() => turn(v, window ? { window } : kept.containers.some(c => c.id === m.container) ? { container: m.container! } : undefined)).catch(failed);
          break;
        case 'put': if (window && containers.SLOTS.some(s => s === m.slot)) change(v, now => containers.put(now, window, m.slot, m.title, () => crypto.randomUUID()), () => turn(v, undefined)); break;
        case 'out': if (window) change(v, now => containers.takeOut(now, window, v.windows), () => turn(v, undefined)); break;
        // Not drawn again: the field the name was typed into has it already, and may still have the caret.
        case 'rename': change(v, now => containers.rename(now, m.container, m.name), () => {}); break;
        case 'renumber': change(v, now => containers.renumber(now, m.container, m.slot), () => redraw(v)); break;
        case 'drop-rule': change(v, now => containers.dropRule(now, m.container, m.index), () => redraw(v)); break;
        case 'remove': change(v, now => containers.remove(now, m.container), () => turn(v, undefined)); break;
      }
    }));
    context.subscriptions.push(launcher.provide({
      async search(query, { scoped, limit }) {
        if (!query.trim() && !scoped) return [];
        const title = await i18n.t('launcher.switch');
        return search((await read()).windows, query).slice(0, scoped ? limit : Math.min(limit, 6)).map(w => ({
          id: w.id, title: w.title || w.application, subtitle: w.application,
          ...(w.application_path ? { icon: { file: w.application_path } } : {}),
          actions: [{ id: 'switch', title }],
        }));
      },
      async action(id) {
        try { await bringForward(id); return { close: true }; }
        catch (error) { return { toast: await reason(code(error)), refresh: true }; }
      },
    }));
  },
  deactivate() { stopped = true; view = undefined; },
});
