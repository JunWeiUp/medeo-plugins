// A scripted Medeo for the tests of the worker. It has the methods the plugin used before it had workspaces and no other: asking for one fails.
import assert from 'node:assert/strict';
import { withFakeHost } from '@one2x/medeo-plugin-sdk/testing';

export const win = (id, app, title, more = {}) => ({
  id, title, application: app, application_id: `id.${app}`, application_path: `/Applications/${app}.app`, bundle_id: `id.${app}`,
  frame: { x: 0, y: 0, width: 800, height: 600 }, display_id: '1', minimized: false, fullscreen: false, hidden: false, focused: false, ...more,
});
export const SCREENS = [{ id: '1', uuid: 'u1', name: 'Built-in', primary: true, scale: 2, frame: { x: 0, y: 0, width: 1500, height: 980 }, visible_frame: { x: 0, y: 40, width: 1500, height: 940 } }];
export const THREE = [win('a', 'Chrome', 'Docs', { focused: true }), win('b', 'Code', 'worker.ts'), win('c', 'Chrome', 'Mail')];
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function until(check, what) { for (let i = 0; i < 300; i++) { if (check()) return; await sleep(10); } assert.fail(`timed out: ${what}`); }

let copies = 0;
/** Runs the plugin with a desktop the test changes: `desk.windows`, `desk.pointer`, `desk.activate`. */
export async function desktop(options, run) {
  const desk = { state: 'ready', windows: THREE, revision: 1, pointer: { x: 0, y: 500, modifiers: [] }, activate: () => ({ focused: true }), queue: { edges: [], shortcuts: [] }, calls: [], ...options };
  const done = result => ({ id: 'op', status: 'completed', result, released: true });
  const settle = make => async args => { try { return done(await make(args)); } catch (error) { return { id: 'op', status: 'failed', error: error.message, released: true }; } };
  const shortcuts = new Map(), disk = new Map(Object.entries(structuredClone({ welcomed: true, ...options.storage })));
  const handlers = {
    'window_management.list': async () => { if (desk.slow) await sleep(desk.slow); return { state: desk.state, revision: desk.revision, windows: desk.state === 'ready' ? desk.windows : [], next: null }; },
    'window_management.screens': settle(() => desk.screens ?? SCREENS),
    'window_management.pointer': settle(() => desk.pointer),
    'window_management.icons': settle(({ ids }) => ({ icons: Object.fromEntries(ids.map(id => [id, 'aWNvbg=='])) })),
    'window_management.edges': settle(({ edges }) => ({ watching: edges })),
    'window_management.activate': settle(({ id }) => desk.activate(id)),
    'window_management.edge_events': () => desk.queue.edges.splice(0),
    'shortcuts.events': () => desk.queue.shortcuts.splice(0),
    'shortcuts.list': () => [...shortcuts].map(([id, accelerator]) => ({ id, accelerator, open_ui: false })),
    'shortcuts.register': ({ id, accelerator }) => { if (desk.taken?.includes(accelerator)) throw new Error('shortcut_conflict'); shortcuts.set(id, accelerator); return null; },
    'shortcuts.unregister': ({ id }) => { shortcuts.delete(id); return null; },
    'windows.open': args => { if (args.id !== 'panel') { desk.other = args; return { id: args.id }; } desk.panel = { ...args, visible: true }; return { id: args.id }; },
    'windows.hide': () => { if (desk.panel) desk.panel.visible = false; return null; },
    'windows.setBounds': ({ bounds }) => { desk.panel.bounds = bounds; return null; },
    'i18n.t': ({ key, params }) => params?.app ? `${key} ${params.app}` : key,
    // Not allowed unless a test has apps: as for whoever has not granted it, and on a system without it.
    'applications.list': ({ refresh }) => { if (!desk.apps) throw new Error('permission_denied'); if (refresh && desk.appsLater) desk.apps = desk.appsLater; return { status: 'ready', error: null, incomplete: false, total: desk.apps.length, entries: desk.apps }; },
    'applications.launch': ({ id }) => { desk.launched = { id: `job${id}`, status: 'running', error: null }; void Promise.resolve(desk.onLaunch?.(id)).then(() => { desk.launched = { ...desk.launched, status: 'completed' }; }, error => { desk.launched = { ...desk.launched, status: 'failed', error: error.message }; }); return { id: `job${id}`, status: 'running' }; },
    'storage.set': ({ key, value }) => { if (desk.refuse === key) throw new Error('storage_quota'); disk.set(key, structuredClone(value)); return null; },
    'storage.get': ({ key }) => structuredClone(disk.get(key) ?? null),
    'applications.state': () => ({ status: 'ready', error: null, launch: desk.launched ?? null }),
  };
  // A Medeo that can hide and arrange windows, only for tests that ask for it. Everything it does shows in `desk.windows`.
  const each = (ids, make) => settle(async args => {
    const rows = ids(args).map(id => { const one = desk.windows.find(w => w.id === id); const { row, now } = one ? make(one, args) : { row: { error: 'resource_missing' } }; if (now) desk.windows = desk.windows.map(w => w === one ? { ...one, ...now } : w); return { id, ...row }; });
    desk.revision++; setTimeout(() => desk.ring('windows'), 5);
    return { results: rows };
  });
  const old = ['status', 'request', 'focused', 'set_frame', 'screens', 'pointer', 'list', 'activate', 'icons', 'edges', 'edge_events'], more = ['set_frames', 'hide', 'show'];
  // A Medeo that opens files and addresses with an app: `desk.opens`.
  handlers['applications.open'] = ({ id, targets, activate }) => {
    if (!desk.opens) throw new Error('unknown_method');
    if (desk.openError) throw new Error(desk.openError);
    desk.opened = [...desk.opened ?? [], { id, targets, activate }];
    return handlers['applications.launch']({ id });
  };
  handlers['windows.close'] = () => null;
  handlers['capabilities.list'] = () => [{ permission: 'applications', available_methods: ['list', 'launch', 'state', 'icons', ...desk.opens ? ['pick', 'open'] : []].map(m => `applications.${m}`) }, { permission: 'window_management', available_methods: [...old, ...desk.able ? more : []].map(m => `window_management.${m}`) }];
  if (desk.able) Object.assign(handlers, {
    'window_management.set_frames': each(a => a.items.map(i => i.id), (one, { items }) => { const { id, ...frame } = items.find(i => i.id === one.id); frame.width = Math.max(frame.width, desk.smallest ?? 0); return { row: { frame, resized: true }, now: { frame } }; }),
    'window_management.hide': each(a => a.ids, one => one.parked ? { row: { by: null } } : { row: { by: 'application' }, now: { parked: true, hidden: true, focused: false } }),
    'window_management.show': each(a => a.ids ?? desk.windows.filter(w => w.parked).map(w => w.id), one => one.parked ? { row: { by: 'application', frame: one.frame }, now: { parked: false, hidden: false } } : { row: { by: null, frame: one.frame } }),
  });
  // A Medeo that keeps records on the account, only for tests that have one: `desk.account` with `records`, by id, and `state`.
  if (desk.account) {
    const { account } = desk, known = handlers['capabilities.list'];
    account.state = { enabled: true, status: 'up_to_date', pending: false, last_synced_at: 5, ...account.state };
    handlers['capabilities.list'] = () => [...known(), { permission: 'storage', available_methods: ['get', 'set', 'sync_state', 'sync_enable', 'sync_put', 'sync_list'].map(m => `storage.${m}`) }];
    handlers['storage.sync_state'] = () => ({ ...account.state });
    handlers['storage.sync_list'] = () => ({ items: [...account.records].map(([id, fields]) => ({ id, fields: structuredClone(fields) })), next: null });
    handlers['storage.sync_put'] = ({ items }) => { for (const i of items) if (i.deleted) account.records.delete(i.id); else account.records.set(i.id, Object.fromEntries(Object.entries({ ...account.records.get(i.id), ...structuredClone(i.fields) }).filter(([, v]) => v !== null))); return { ...account.state }; };
  }
  for (const [name, handler] of Object.entries(handlers)) handlers[name] = args => { desk.calls.push([name, args]); return handler(args); };
  await withFakeHost({ handlers, config: { edge: true, side: 'left', shortcut: true, numbers: 'auto', ...options.config } }, async host => {
    const { activate, deactivate } = await import(`../worker.ts?copy=${++copies}`);
    const seen = [];
    const off = host.api.onMessage(m => seen.push(m));
    Object.assign(desk, {
      host, seen, keys: () => Object.fromEntries([...shortcuts].filter(([id]) => id.startsWith('slot-'))),
      registered: () => Object.fromEntries(shortcuts),
      last: type => seen.filter(m => m.type === type).at(-1),
      count: name => desk.calls.filter(([n]) => n === name).length,
      say: message => host.emitMessage({ session: desk.last('show')?.session, ...message }),
      ring: (channel, ...items) => { if (desk.over) return; desk.queue[channel]?.push(...items); host.emitEvent({ type: 'signal', channel }); },
      edge: (y = 500) => desk.ring('edges', { edge: 'left', display_id: '1', x: 0, y }),
      tab: (id = 'next') => desk.ring('shortcuts', { id }),
      changed: windows => { desk.windows = windows; desk.revision++; desk.ring('windows'); },
      activated: () => desk.calls.filter(([n]) => n === 'window_management.activate').map(([, a]) => a.id),
    });
    await activate(host.context);
    await until(() => desk.count('window_management.list') > 0 && (options.config?.edge === false || desk.count('window_management.edges') > 0), 'the plugin to start');
    await sleep(30);
    try { await run(desk); } finally { desk.over = true; deactivate(); off(); }
  });
}
