// A Medeo that is made up: windows, apps, displays, keys, storage, the account and the windows of the plugin, with the methods and
// signals of the real one (medeo-desktop docs/plugin-platform.md). Nothing in here is of Node, so that the preview in a browser
// (tests/preview.mjs) runs on the same.
import { bytes, refusal } from './rules.mjs';
export const SCREEN = (id, x = 0, width = 1500, height = 980, more = {}) => ({ id, uuid: `u${id}`, name: `Display ${id}`, primary: x === 0, scale: 2, frame: { x, y: 0, width, height }, visible_frame: { x, y: 40, width, height: height - 40 }, ...more });
const IDS = { 'Google Chrome': 'com.google.Chrome', 'VS Code': 'com.microsoft.VSCode', Obsidian: 'md.obsidian', 微信: 'com.tencent.xinWeChat', 飞书: 'com.electron.lark', 访达: 'com.apple.finder', 终端: 'com.apple.Terminal', Medeo: 'app.medeo.desktop', ChatGPT: 'com.openai.chat', Claude: 'com.anthropic.claudefordesktop', 日历: 'com.apple.iCal', Slack: 'com.tinyspeck.slackmacgap', '1Password': 'com.1password.1password', Contexts: 'com.contextsformac.Contexts' };
export const idOf = application => IDS[application] ?? `id.${application}`;
export const win = (id, application, title, more = {}) => ({ id, title, application, application_id: idOf(application), application_path: `/Applications/${application}.app`, bundle_id: idOf(application), frame: { x: 100, y: 100, width: 800, height: 600 }, display_id: '1', minimized: false, fullscreen: false, hidden: false, parked: false, focused: false, role: 'standard', document_key: '', class_name: '', space: 'here', ...more });
/** The windows of WF-2, the one used last first. */
export const DESK = () => [win('vs1', 'VS Code', 'app.tsx — medeo', { focused: true }), win('vs2', 'VS Code', 'README — medeo-docs'), win('ob', 'Obsidian', '方案笔记 - Obsidian'), win('ch1', 'Google Chrome', '对象状态 SSOT - Google Chrome'), win('ch2', 'Google Chrome', '竞品价格对比 - Google Chrome'), win('gpt', 'ChatGPT', '新对话'), win('cl', 'Claude', '方案评审'), win('wx', '微信', '产品群'), win('fs', '飞书', '会议纪要'), win('fd', '访达', '下载'), win('zs', '终端', 'medeo — -zsh — 80×24'), win('md', 'Medeo', '秋日短片 · 分镜')];

export function fakeMedeo(options = {}) {
  const listeners = new Set(), done = result => ({ id: 'op', status: 'completed', result, released: true }), pause = ms => new Promise(r => setTimeout(r, ms));
  const settle = make => async args => { try { return done(await make(args ?? {})); } catch (error) { return { id: 'op', status: 'failed', error: error.message, released: true }; } };
  const m = {
    system: 'mac', state: 'ready', windows: DESK(), bare: [], badges: {}, screens: [SCREEN('1')], pointer: { x: 700, y: 500, modifiers: [], idle_ms: 60_000 }, revision: 1, running: [], locale: 'zh-CN', catalogs: {}, name: '办公室的 Mac', table: undefined, keepsRunning: true, turnedOn: undefined, startReason: undefined, trusted: true,
    able: { arrange: true, apps: true, keys: true, act: true, input: true, launch: true, catalog: true, keepRunning: true, platformState: true }, account: undefined,
    /** What goes wrong: a method, or a method and a window or an app, by its error. `asks`: windows whose app wants to save first. */
    fail: {}, asks: new Set(), smallest: 0, /** How long it takes until a window of ours is open, time after time; and until it is known where the pointer is. */ opening: {}, pointerMs: 0,
    /** Apps by name: what is installed (all that have an id here, unless it says so), the titles of the windows each opens, and how many
     * milliseconds until the first of them is there; `none`: it opens none by itself. `forward`: it comes forward even when it is told not to. */
    installed: undefined, opens: {}, takes: {}, forward: new Set(), launchMs: 5,
    storage: new Map(), opened: new Map(), calls: [], queue: { edges: [], keys: [] }, watch: undefined, refused: {}, keyState: { state: 'on' }, others: [], edges: undefined, input: 'user', acks: [], /** Calls the real one would have refused. */ invalid: [], ...options,
  };
  if (!(m.storage instanceof Map)) m.storage = new Map(Object.entries(structuredClone(m.storage)));
  const signal = channel => { for (const l of [...listeners]) l({ type: 'signal', channel }); };
  const wrong = (method, id) => { const error = m.fail[`${method}:${id}`] ?? m.fail[method]; if (error) throw new Error(error); };
  const one = id => m.windows.find(w => w.id === id), rows = async (ids, make) => ({ results: await Promise.all(ids.map(async id => { try { return { id, ...await make(id) }; } catch (error) { return { id, error: error.message }; } })) });
  /** Windows were changed: Medeo says so, once. */
  let ringing = false;
  m.changed = windows => { if (windows) m.windows = windows; m.revision++; if (!ringing) { ringing = true; queueMicrotask(() => { ringing = false; signal('windows'); }); } };
  /** The display most of a window is on. */
  const displayOf = f => { const on = ({ frame: s }) => Math.max(0, Math.min(f.x + f.width, s.x + s.width) - Math.max(f.x, s.x)) * Math.max(0, Math.min(f.y + f.height, s.y + s.height) - Math.max(f.y, s.y)); return m.screens.reduce((best, s) => on(s) > on(best) ? s : best).id; };
  const edit = (id, more) => m.changed(m.windows.map(w => w.id === id ? { ...w, ...more } : w));
  /** The user, or Medeo, goes to a window. */
  m.front = id => { const w = one(id); if (w) m.changed([{ ...w, focused: true, minimized: false, hidden: false, parked: false, space: 'here' }, ...m.windows.filter(o => o !== w).map(o => ({ ...o, focused: false, ...(o.application_id === w.application_id && !o.parked ? { hidden: false } : {}) }))]); };
  m.shut = id => { const w = one(id); m.changed(m.windows.filter(o => o !== w)); if (w && !m.windows.some(o => o.application_id === w.application_id) && !m.bare.includes(w.application)) m.bare.push(w.application); };
  m.signal = signal; m.edit = edit;
  const apps = () => { const seen = new Map(); for (const w of m.windows) { const a = seen.get(w.application_id) ?? { application_id: w.application_id, application: w.application, bundle_id: w.bundle_id, application_path: w.application_path, windows: 0, active: false, hidden: true }; a.windows++; a.active ||= w.focused; a.hidden &&= w.hidden; seen.set(w.application_id, a); } for (const application of m.bare) if (!seen.has(idOf(application))) seen.set(idOf(application), { application_id: idOf(application), application, bundle_id: idOf(application), application_path: '', windows: 0, active: false, hidden: false }); return [...seen.values()].map(a => ({ ...a, ...(m.badges[a.application] ? { badge: m.badges[a.application] } : {}) })); };
  /** An app is started, one at a time: it says that it runs, and then its windows come, one after the other. */
  let jobs = 0;
  function start(app, targets, activate) {
    if (m.launched?.status === 'running') throw new Error('application_busy');
    if (!(m.installed ?? Object.keys(IDS)).includes(app)) throw new Error('application_missing');
    const job = m.launched = { id: `job-${++jobs}`, status: 'running', error: null }, error = m.fail[`launch:${app}`];
    (m.started ??= []).push([app, targets, activate]);
    setTimeout(() => {
      Object.assign(job, error ? { status: 'failed', error } : { status: 'completed' });
      if (error) return;
      const there = m.windows.filter(w => w.application === app);
      if (there.length && !targets.length) { if (activate) m.front(there[0].id); return; }
      const titles = m.opens[app] ?? [''], wait = m.takes[app] ?? 10;
      if (titles === 'none') return;
      titles.forEach((title, i) => setTimeout(() => m.born(app, title, activate || m.forward.has(app)), wait + i * 15));
    }, m.launchMs);
    return { id: job.id, status: 'running' };
  }
  /** A window that has just been opened, in front or behind the one in use. */
  m.born = (app, title, front = false, more = {}) => { const id = `n${++jobs}-${app}`, w = win(id, app, title, { ...m.looks?.(app, title), ...more }), at = m.windows.findIndex(o => o.focused) + 1; m.bare = m.bare.filter(a => a !== app); m.windows = [...m.windows.slice(0, at), w, ...m.windows.slice(at)]; if (front) m.front(id); else m.changed(); return id; };
  const names = { arrange: ['set_frames', 'hide', 'show'], apps: ['apps'], keys: ['keys', 'key_events', 'key_ack'], act: ['act'], input: ['input_source'] };

  m.handlers = {
    'capabilities.list': () => {
      if (m.stale && m.stale-- > 0) throw new Error('stale_instance');
      return [
        { permission: 'window_management', available_methods: ['status', 'request', 'focused', 'set_frame', 'screens', 'pointer', 'list', 'activate', 'icons', 'edges', 'edge_events', ...Object.entries(names).flatMap(([k, list]) => m.able[k] ? list : [])].map(n => `window_management.${n}`) },
        { permission: 'storage', available_methods: ['get', 'set', 'remove', ...m.account ? ['sync_state', 'sync_enable', 'sync_put', 'sync_list'] : []].map(n => `storage.${n}`) },
        { permission: 'applications', available_methods: ['list', 'state', 'icons', 'pick', 'open', ...m.able.launch ? ['launch'] : [], ...m.able.catalog ? ['catalog'] : []].map(n => `applications.${n}`) },
        { permission: 'app_windows', available_methods: [...m.able.keepRunning ? ['platform.keep_running'] : [], ...m.able.platformState ? ['platform.state'] : []] },
      ];
    },
    'i18n.catalog': () => m.catalogs[m.locale] ?? {}, 'i18n.state': () => ({ preference: 'system', locale: m.locale, system_locale: m.locale, catalog_locale: m.locale, direction: 'ltr' }), 'i18n.t': ({ key }) => m.catalogs[m.locale]?.[key] ?? key,
    'storage.get': ({ key }) => structuredClone(m.storage.get(key) ?? null), 'storage.remove': ({ key }) => { m.storage.delete(key); return null; },
    'storage.set': ({ key, value }) => { wrong('storage.set', key); if ([...m.storage].reduce((sum, [k, v]) => sum + (k === key ? 0 : bytes(v)), bytes(value)) > 1024 * 1024) throw new Error('storage_quota'); m.storage.set(key, structuredClone(value)); return null; },
    'system.running': settle(({ rules }) => rules.map(r => m.running.includes(r.name))), 'system.info': () => ({ platform: m.system === 'mac' ? 'darwin' : 'win32', architecture: 'arm64', release: '27', locale: m.locale, device_name: m.name, medeo: { version: '0.1.91', channel: 'stg' }, displays: [] }),
    'window_management.status': settle(() => ({ authorization: m.trusted ? 'granted' : 'denied' })), 'window_management.request': settle(() => { m.requested = (m.requested ?? 0) + 1; return { authorization: m.trusted ? 'granted' : 'denied' }; }),
    'window_management.list': async () => { if (m.slow) await pause(m.slow); return { state: m.trusted ? m.state : 'denied', revision: m.revision, windows: m.trusted && m.state === 'ready' ? structuredClone(m.windows) : [], next: null }; },
    'window_management.apps': () => ({ state: m.state, revision: m.revision, apps: apps(), next: null }),
    'window_management.screens': settle(() => structuredClone(m.screens)), 'window_management.pointer': settle(async () => { if (m.pointerMs) await pause(m.pointerMs); wrong('pointer'); return { ...m.pointer, ...(m.touched ? { idle_ms: Date.now() - m.touched } : {}) }; }),
    'window_management.icons': settle(({ ids }) => ({ icons: Object.fromEntries(ids.map(id => [id, m.icon ? m.icon(id) : 'aWNvbg=='])) })),
    'window_management.activate': settle(async ({ id, application_id }) => {
      if (m.switchMs) await pause(m.switchMs);
      if (application_id) { wrong('activate', application_id); const app = m.bare.find(a => idOf(a) === application_id); if (!app && !m.windows.some(w => w.application_id === application_id)) throw new Error('application_missing'); m.bare = m.bare.filter(a => a !== app); if (app) { m.windows = [win(`new-${app}`, app, m.opens?.[app] ?? ''), ...m.windows]; m.front(`new-${app}`); } return { focused: true }; }
      if (!one(id)) throw new Error('resource_missing');
      wrong('activate', id); m.front(id); return { focused: true };
    }),
    'window_management.edges': settle(args => { m.edges = args; return { watching: args.edges, trackpad: args.trackpad ? 'on' : 'off' }; }), 'window_management.edge_events': () => m.queue.edges.splice(0),
    'window_management.set_frames': settle(({ items }) => rows(items.map(i => i.id), id => { wrong('set_frames', id); if (!one(id)) throw new Error('resource_missing'); const { id: _, ...frame } = items.find(i => i.id === id); frame.width = Math.max(frame.width, m.smallest); edit(id, { frame, display_id: displayOf(frame) }); return { frame, resized: true }; })),
    'window_management.hide': settle(({ ids }) => rows(ids, id => { wrong('hide', id); const w = one(id); if (!w) throw new Error('resource_missing'); if (w.parked) return { by: null }; edit(id, { parked: true, hidden: true, focused: false }); return { by: 'application' }; })),
    'window_management.show': settle(({ ids }) => rows(ids ?? m.windows.filter(w => w.parked).map(w => w.id), id => { wrong('show', id); const w = one(id); if (!w) throw new Error('resource_missing'); if (!w.parked) return { by: null, frame: w.frame }; edit(id, { parked: false, hidden: false }); return { by: 'application', frame: w.frame }; })),
    'window_management.act': settle(({ action, ids, application_ids }) => {
      const asked = id => { m.asks.delete(id); m.front(id); return { asks: true }; };
      if (ids) return rows(ids, id => { wrong('act', id); if (!one(id)) throw new Error('resource_missing'); if (action === 'minimize') { edit(id, { minimized: true, focused: false }); return { done: true }; } if (m.asks.has(id)) return asked(id); m.shut(id); return { done: true }; });
      return rows(application_ids, app => { wrong('act', app); const mine = m.windows.filter(w => w.application_id === app); if (!mine.length && ![...m.bare, ...m.running].some(a => idOf(a) === app)) throw new Error('application_missing'); if (action === 'hide_application') { m.changed(m.windows.map(w => w.application_id === app ? { ...w, [m.system === 'mac' ? 'hidden' : 'minimized']: true, focused: false } : w)); return { done: true }; } const dirty = mine.find(w => m.asks.has(w.id)); if (dirty) return asked(dirty.id); m.bare = m.bare.filter(a => idOf(a) !== app); m.changed(m.windows.filter(w => w.application_id !== app)); m.running = m.running.filter(name => idOf(name) !== app); return { done: true }; });
    }),
    'window_management.keys': settle(watch => { wrong('keys'); m.watch = watch; const refused = [...watch.chords.map(c => [c.id, c.keys]), ...watch.holds.map(h => [h.id, h.key])].flatMap(([id, keys]) => m.refused[keys] ? [{ id, ...m.refused[keys] }] : []); return { ...m.keyState, taken: [...watch.chords, ...watch.holds].map(c => c.id).filter(id => !refused.some(r => r.id === id)), refused, others: m.others }; }),
    'window_management.key_events': () => ({ now: performance.now(), events: m.queue.keys.splice(0, 64) }), 'window_management.key_ack': settle(({ session }) => { m.acks.push(session); return null; }),
    'window_management.input_source': settle(({ mode }) => { const changed = m.input !== mode; m.input = mode === 'latin' ? 'latin' : 'user'; return { changed }; }),
    'windows.open': async args => { const ms = m.opening[args.id]?.shift(); if (ms) await pause(ms); wrong('windows.open', args.id); const had = m.opened.get(args.id); if (!had && m.opened.size >= 24) throw new Error('invalid_argument'); m.opened.set(args.id, { ...had, ...args, visible: true }); m.onOpen?.(m.opened.get(args.id), !had); return { id: args.id }; },
    'windows.hide': ({ id }) => { const w = m.opened.get(id); if (!w) throw new Error('resource_missing'); w.visible = false; m.onHide?.(w); return null; }, 'windows.close': ({ id }) => { const w = m.opened.get(id); if (!w) throw new Error('resource_missing'); m.opened.delete(id); m.onClose?.(w); return null; },
    'windows.focus': ({ id }) => { const w = m.opened.get(id); if (!w) throw new Error('resource_missing'); w.visible = true; return null; }, 'windows.setBounds': ({ id, bounds }) => { const w = m.opened.get(id); if (!w) throw new Error('resource_missing'); w.bounds = bounds; m.onBounds?.(w); return null; }, 'windows.list': () => [...m.opened.values()].map(({ id, title, visible }) => ({ id, title, visible })),
    'platform.keep_running': ({ on }) => { wrong('platform.keep_running'); m.keepsRunning = on; m.turnedOn = on; return { on }; },
    'platform.state': () => { wrong('platform.state'); return { keep_running: m.keepsRunning, turned_on: m.turnedOn ?? m.keepsRunning, start_reason: m.startReason ?? (m.keepsRunning ? 'startup' : 'command') }; },
    'applications.catalog': () => m.table ? { sequence: m.table.sequence, data: JSON.stringify(m.table), next: null } : null,
    'applications.list': () => { const entries = (m.installed ?? Object.keys(IDS)).map(app => ({ id: `a-${app}`, title: app, path: `/Applications/${app}.app`, bundle_id: idOf(app), application_id: idOf(app) })); return { status: 'ready', error: null, incomplete: false, total: entries.length, entries }; },
    'applications.state': () => ({ status: 'ready', error: null, launch: m.launched ? { ...m.launched } : null }), 'applications.icons': ({ ids }) => ({ icons: Object.fromEntries(ids.map(id => [id, `data:image/png;base64,${m.icon ? m.icon(idOf(id.slice(2))) : 'aWNvbg=='}`])), pending: 0 }),
    /** What the user picks in the dialog of the system, one after the other; nothing: it is closed. */
    'applications.pick': ({ kind }) => { wrong('applications.pick'); const name = (m.picks ??= []).shift(); if (!name) throw new Error('cancelled'); return { id: `t-${m.nextPick = (m.nextPick ?? 0) + 1}`, kind, name }; },
    'applications.launch': ({ id, activate = true }) => start(id.slice(2), [], activate), 'applications.open': ({ id, targets, activate = true }) => start(id.slice(2), targets, activate),
  };
  if (m.account) {
    const a = m.account; a.records ??= new Map(); a.gone ??= new Set(); a.state = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5, ...a.state };
    const box = c => c ? (a.collections ??= {})[c] ??= new Map() : a.records;
    Object.assign(m.handlers, {
      'storage.sync_state': ({ collection } = {}) => { wrong('storage.sync_state', collection ?? ''); return { ...(collection ? a.state : (a.legacyState ?? a.state)) }; },
      'storage.sync_enable': ({ enabled }) => { a.state = { ...a.state, enabled, status: enabled ? 'up_to_date' : 'off' }; if (a.legacyState) a.legacyState = { ...a.legacyState, enabled, status: enabled ? 'up_to_date' : 'off' }; signal('sync'); return { ...a.state }; },
      'storage.sync_list': ({ collection } = {}) => { wrong('storage.sync_list', collection ?? ''); return { items: [...box(collection)].sort(([x], [y]) => x < y ? -1 : 1).map(([id, fields]) => ({ id, fields: structuredClone(fields) })), next: null }; },
      'storage.sync_put': ({ items, collection }) => { wrong('storage.sync_put', collection ?? ''); const all = box(collection); for (const i of items) { const key = `${collection}/${i.id}`; if (i.deleted) { all.delete(i.id); a.gone.add(key); } else if (!(i.create && (all.has(i.id) || a.gone.has(key)))) all.set(i.id, Object.fromEntries(Object.entries({ ...all.get(i.id), ...structuredClone(i.fields) }).filter(([, v]) => v !== null))); } return { ...a.state }; },
    });
  }
  for (const [name, handler] of Object.entries(m.handlers)) m.handlers[name] = async args => { m.calls.push([name, args]); const { ...copy } = args ?? {}, no = refusal(name, copy); if (no) { m.invalid.push([name, no, JSON.stringify(copy).slice(0, 400)]); throw new Error(no); } return handler(copy); };
  m.on = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  m.count = name => m.calls.filter(([n]) => n === name).length; m.args = name => m.calls.filter(([n]) => n === name).map(([, a]) => a);
  /** The user goes to the left edge; holds and types keys as Medeo reports them. */
  m.edge = (y = 500, display_id = '1', kind = 'edge') => { m.queue.edges.push({ kind, edge: 'left', display_id, x: 0, y }); signal('edges'); };
  /** The user drags a window over a group of the sidebar, and lets it go there. */
  m.over = (window, area) => { m.queue.edges.push({ kind: 'over', window, area }); signal('edges'); }; m.drop = (window, area) => { m.queue.edges.push({ kind: 'drop', window, area }); signal('edges'); };
  let session = 0;
  const say = event => { m.queue.keys.push({ at: performance.now(), ...event }); signal('keys'); };
  m.keys = {
    press: id => say({ type: 'press', id }), start: (id, key, shift = false) => say({ type: 'start', id, session: ++session, key, shift }), key: (key, more = {}) => say({ type: 'key', session, key, shift: false, repeat: false, ...more }),
    held: key => say({ type: 'held', session, key }), up: (key, ms = 60) => say({ type: 'up', session, key, ms }), end: (by = 'release') => say({ type: 'end', session, by }), alone: (id, on) => say({ type: 'alone', id, on }), state: state => { m.keyState = state; say({ type: 'state', ...state }); },
    /** Typed one after the other, each let go at once. */
    type(text) { for (const key of text) { this.key(key); this.up(key); } },
  };
  return m;
}
