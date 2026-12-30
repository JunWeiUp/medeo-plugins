// Window Switcher: the windows of every app in a panel at the side of the display, under ⌥Tab
// (Alt+` on Windows) and in the launcher, on Medeo's `window_management` capability. Medeo observes the windows and
// brings exactly one of them forward; this plugin decides what is shown, where, and when it goes.
import { appWindows, channel, config, definePlugin, events, i18n, launcher, operations, shortcuts, storage, windowManagement } from '@one2x/medeo-plugin-sdk';
import type { DesktopWindow, DesktopWindows, ManagedScreen, PointerEdge, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { SIZE, cardHeight, covers, displayAt, keepOrder, place, rowsOf, search, wrap, type Mode, type Side } from './src/model.ts';
import type { FromPage, FromWorker, Show } from './src/protocol.ts';

const PANEL = 'panel';
/** Windows keeps Alt+Tab for its own switcher and gives it to nobody. */
const KEY = /Windows/.test(navigator.userAgent) ? '`' : 'Tab';
const KEYS = { next: `Alt+${KEY}`, previous: `Alt+Shift+${KEY}` };
/** How long the pointer rests at the edge, and how long it may stay off the panel. */
const REST_MS = 120, AWAY_MS = 260, SLIDE_MS = 150, NOTICE_MS = 2600;
/** A switch is over long before this, unless its app hangs. */
const SWITCH_MS = 400;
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
}
let view: View | undefined, sessions = 0, stopped = false;
/** The last answer, or the question still under way: two who ask at once get the same list. */
let list: Promise<DesktopWindows> | undefined, stale = true;
let settings = { side: 'left' as Side, edge: true, shortcut: true };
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
function message(v: View): Show {
  const rows = rowsOf(v.windows, v.screens, v.screen?.id ?? '');
  return { type: 'show', session: v.session, mode: v.mode, side: v.side, state: v.state, rows, selected: selected(v)?.id ?? null, notice: v.notice };
}
const selected = (v: View) => v.mode === 'edge' ? undefined : v.windows[wrap(v.index, v.windows.length)];
function measure(v: View): WindowFrame {
  const area = v.screen?.visible_frame ?? { x: 0, y: 0, width: 1280, height: 800 };
  return place(v.mode, v.side, v.notice ? SIZE.note : cardHeight(v.mode, message(v).rows), area, v.pointerY);
}
async function present(v: View): Promise<void> {
  v.bounds = measure(v);
  // A loaded page draws it while still hidden; a new one asks with `hello`.
  await post(message(v));
  await appWindows.open({
    id: PANEL, entry: 'ui/panel.html', title: await i18n.t('plugin.name'), width: v.bounds.width, height: v.bounds.height, bounds: v.bounds,
    panel: true, transparent: true, movable: false, resizable: false, hide_on_blur: true,
    // Sliding out under the pointer must not take the keyboard from the app the user types in.
    focusable: v.mode !== 'edge' && !v.notice,
  });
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
  if (!v || v.notice) return;
  const now = await read();
  if (view !== v || !v.bounds) return;
  const before = v.windows.length, chosen = selected(v)?.id, state = v.state;
  v.state = now.state;
  v.windows = keepOrder(v.windows.map(w => w.id), now.windows);
  if (chosen) v.index = Math.max(0, v.windows.findIndex(w => w.id === chosen));
  if (state !== v.state) return present(v); // Accessibility was just allowed
  const { rows, selected: id } = message(v);
  await post({ type: 'rows', session: v.session, rows, selected: id });
  if (before !== v.windows.length) {
    const next = measure(v);
    // Growing downwards only: the rows under the pointer stay where they are.
    v.bounds = v.mode === 'edge' ? { ...next, y: v.bounds.y, height: Math.min(next.height, (v.screen ? v.screen.visible_frame.y + v.screen.visible_frame.height : Infinity) - v.bounds.y) } : next;
    await appWindows.setBounds(PANEL, v.bounds).catch(() => {});
  }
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
  if (view !== v || v.mode !== 'edge' || !v.bounds) return;
  const pointer = await pointerNow().catch(() => undefined);
  if (view === v && pointer && !covers(v.bounds, pointer)) close(true);
}

// ---------------------------------------------------------------- ⌥Tab and the command
/** ⌥Tab: the first press chooses the window before this one, each further press the next. */
async function press(by: 1 | -1): Promise<void> {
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
  if (view) close();
  const v: View = view = { session: ++sessions, mode: 'list', side: settings.side, state: 'starting', windows: [], index: 0, screens: [] };
  try {
    if (!await fill(v)) return;
    if (v.windows[0]?.focused && v.windows.length > 1) v.index = 1;
    await present(v);
  } catch (error) { if (view === v) close(); throw error; }
}
/** Reads what a centred list needs. It opens on the display the pointer is on, wherever the window in use is. */
async function fill(v: View): Promise<boolean> {
  const [now, screens, pointer] = await Promise.all([read(), screensNow(), pointerNow()]);
  if (view !== v) return false;
  Object.assign(v, { state: now.state, windows: now.windows, screens, screen: displayAt(screens, pointer) });
  return true;
}
function move(v: View, by: number): void {
  v.index = v.windows.length ? wrap(v.index + by, v.windows.length) : v.index + by;
  if (v.bounds) void post({ type: 'select', session: v.session, selected: selected(v)?.id ?? null });
}
function commit(v: View): Promise<void> | void {
  if (view !== v) return; // the page and the check of the keys may both hear ⌥ let go
  const window = selected(v);
  if (window) return go(v, window.id);
  close();
}

// ---------------------------------------------------------------- switching
/** Over when the window has the focus, or when the user has meanwhile gone on to another one. */
function bringForward(id: string): Promise<unknown> {
  const job = wait(windowManagement.activate(id)).catch(error => { if (code(error) !== 'superseded') throw error; });
  const over = () => { stale = true; if (switching === settled) switching = undefined; };
  const settled: Promise<void> = switching = job.then(over, over);
  return job;
}
async function go(v: View, id: string): Promise<void> {
  close();
  try { await bringForward(id); }
  catch (error) { await complain(v, code(error)); }
}
const REASONS = ['resource_missing', 'application_busy', 'window_not_focused', 'os_permission_denied'];
const reason = (error: string) => i18n.t(`error.${REASONS.includes(error) ? error : 'failed'}`);
/** Says why the window did not come forward, where the list was. */
async function complain(from: View, error: string): Promise<void> {
  console.warn('switch failed', error);
  if (view) return;
  const v: View = view = { ...from, session: ++sessions, notice: await reason(error), bounds: undefined };
  await present(v);
  await pause(NOTICE_MS);
  if (view === v) close(true);
}

// ---------------------------------------------------------------- settings
async function applySettings(): Promise<void> {
  const values = await config.all();
  settings = { side: values.side === 'right' ? 'right' : 'left', edge: values.edge !== false, shortcut: values.shortcut !== false };
  await wait(windowManagement.watchEdges(settings.edge ? [settings.side] : [], REST_MS));
  const held = new Map((await shortcuts.list().catch(() => [])).map(s => [s.id, s.accelerator]));
  for (const [id, keys] of Object.entries(KEYS)) {
    if (settings.shortcut && held.get(id) !== keys) await shortcuts.register(id, keys, false).catch(error => console.warn('shortcut', keys, code(error)));
    if (!settings.shortcut && held.has(id)) await shortcuts.unregister(id).catch(() => {});
  }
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

    context.commands.register('window-switcher.open', async () => { await openList(); return { ok: true }; });
    const on = (dispose: () => void) => { context.subscriptions.push({ dispose }); };
    // The first answer after Medeo starts is often still empty: the list itself comes with this signal.
    on(events.onSignal('windows', () => { stale = true; return view || !started || icons.size ? refresh() : warmUp(); }));
    on(events.onSignal('edges', async () => { const hit = (await windowManagement.edgeEvents()).at(-1); if (hit && settings.edge) await slideOut(hit); }));
    on(events.onSignal('shortcuts', async () => {
      const pressed = await shortcuts.events() as { id: string }[];
      for (const { id } of pressed) void press(id === 'previous' ? -1 : 1).catch(error => console.warn('shortcut', code(error)));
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
      switch (m.type) {
        case 'leave': setTimeout(() => void leaveIfAway(v), AWAY_MS); break;
        case 'pick': if (v.windows.some(w => w.id === m.id)) void go(v, m.id); break;
        case 'move': move(v, m.by); break;
        case 'commit': void commit(v); break;
        case 'cancel': close(); break;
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
