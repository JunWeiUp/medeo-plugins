// What Medeo refuses before it does anything, as its Host has it (medeo-desktop crates/platform-host/src: window_requests.rs, services.rs,
// effects.rs, applications.rs, invoke.rs). Every call of every test goes through this (tests/fake.mjs), so that nothing here can ask for
// what the real one would not take.
const bytes = v => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v)).length;
const text = (v, most) => typeof v === 'string' && bytes(v) <= most && !v.includes('\0'), plain = (v, most) => text(v, most) && v !== '' && !/[\u0000-\u001f\u007f-\u009f]/.test(v);
const id = v => text(v, 80) && /^[A-Za-z0-9._-]+$/.test(v), count = (v, min, max) => Number.isInteger(v) && v >= min && v <= max, within = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const flags = (args, ...names) => names.every(n => args[n] === undefined || typeof args[n] === 'boolean'), only = (args, ...names) => Object.keys(args).every(n => names.includes(n));
const list = (v, most, fits, least = 1) => Array.isArray(v) && v.length >= least && v.length <= most && v.every(fits), optional = (v, fits) => v === undefined || fits(v);
const frame = (f, side = 32768, least = [1, 1]) => within(f?.x, -65536, 65536) && within(f.y, -65536, 65536) && within(f.width, least[0], side) && within(f.height, least[1], side);
const bounds = b => only(b, 'x', 'y', 'width', 'height') && within(b.x, -32768, 32768) && within(b.y, -32768, 32768) && within(b.width, 48, 16384) && within(b.height, 24, 16384);
const none = args => only(args), one = args => id(args.id) && only(args, 'id'), ids = (v, most = 64, longest = 80) => list(v, most, i => plain(i, longest));

const MODIFIERS = { command: 'command', cmd: 'command', super: 'command', meta: 'command', control: 'control', ctrl: 'control', alt: 'alt', option: 'alt', shift: 'shift' };
const KEY = /^([a-z0-9`\-=[\]\\;',./]|tab|space|enter|return|escape|esc|backspace|delete|up|down|left|right|home|end|pageup|pagedown|f([1-9]|1\d|2[0-4]))$/i;
/** `Command+Tab`: at least one modifier besides Shift, none twice, and a key that can be taken over. */
const chord = keys => { const parts = String(keys).split('+').map(p => p.trim()), key = parts.pop(), held = parts.map(p => MODIFIERS[p.toLowerCase()]); return KEY.test(key) && held.every(Boolean) && new Set(held).size === held.length && held.some(h => h !== 'shift'); };
const HOLDS = ['Fn', 'Alt', 'LeftAlt', 'RightAlt', 'LeftCommand', 'RightCommand', 'RightControl', 'CapsLock'];
function keys({ chords, holds, pause_in, ...more }) {
  if (!none(more) || !list(chords, 64, c => only(c, 'id', 'keys', 'hold', 'over_system') && plain(c.id, 80) && chord(c.keys) && flags(c, 'hold', 'over_system'), 0) || !list(pause_in, 64, i => plain(i, 200), 0)) return false;
  if (!list(holds, 4, h => only(h, 'id', 'key', 'starts', 'alone_ms') && plain(h.id, 80) && HOLDS.includes(h.key) && ['letter', 'digit'].includes(h.starts) && optional(h.alone_ms, ms => count(ms, 0, 2000)), 0)) return false;
  const names = [...chords, ...holds].map(c => c.id);
  return new Set(names).size === names.length && new Set(holds.map(h => `${h.key} ${h.starts}`)).size === holds.length;
}
const collection = args => optional(args.collection, c => typeof c === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(c));
const record = i => typeof i?.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(i.id) && only(i, 'id', 'fields', 'create', 'deleted') && (i.deleted !== undefined ? i.deleted === true && i.fields === undefined && i.create === undefined
  : optional(i.create, c => c === true) && !!i.fields && Object.keys(i.fields).length > 0 && Object.keys(i.fields).every(n => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(n)));
const RULES = {
  'window_management.status': none, 'window_management.request': none, 'window_management.screens': none, 'window_management.pointer': none, 'window_management.edge_events': none, 'window_management.key_events': none,
  'window_management.list': a => only(a, 'offset') && optional(a.offset, n => count(n, 0, 100_000)), 'window_management.apps': a => only(a, 'offset', 'badges') && optional(a.offset, n => count(n, 0, 100_000)) && flags(a, 'badges'),
  'window_management.icons': a => only(a, 'ids') && ids(a.ids, 64, 200),
  'window_management.activate': a => a.application_id === undefined ? only(a, 'id') && text(a.id, 80) : only(a, 'application_id') && plain(a.application_id, 200),
  'window_management.edges': a => only(a, 'edges', 'delay_ms', 'in_fullscreen', 'line', 'trackpad', 'drops') && list(a.edges, 2, e => e === 'left' || e === 'right', 0) && count(a.delay_ms, 0, 2000) && flags(a, 'in_fullscreen', 'trackpad')
    && optional(a.line, l => list(l, 16, i => plain(i, 64), 0)) && optional(a.drops, d => list(d, 64, z => only(z, 'id', 'x', 'y', 'width', 'height') && plain(z.id, 80) && frame(z), 0)),
  'window_management.set_frames': a => only(a, 'items') && list(a.items, 64, i => only(i, 'id', 'x', 'y', 'width', 'height') && plain(i.id, 80) && frame(i)),
  'window_management.hide': a => only(a, 'ids', 'method') && ids(a.ids) && optional(a.method, m => m === 'auto' || m === 'minimize'), 'window_management.show': a => only(a, 'ids') && optional(a.ids, i => ids(i)),
  'window_management.act': a => a.action === 'close' || a.action === 'minimize' ? only(a, 'action', 'ids') && ids(a.ids) : (a.action === 'hide_application' || a.action === 'quit_application') && only(a, 'action', 'application_ids') && ids(a.application_ids, 16, 200),
  'window_management.keys': keys, 'window_management.key_ack': a => only(a, 'session') && count(a.session, 1, 2 ** 32 - 1), 'window_management.input_source': a => only(a, 'mode') && (a.mode === 'latin' || a.mode === 'restore'),
  'windows.open': a => only(a, 'id', 'entry', 'title', 'width', 'height', 'panel', 'overlay', 'display_id', 'bounds', 'click_through', 'hide_on_blur', 'focusable', 'exclude_from_capture', 'movable', 'resizable', 'transparent', 'opacity')
    && id(a.id) && /^[\w-]+(\/[\w-]+)*\.html$/.test(a.entry) && text(a.title, 160) && count(a.width, 48, 3840) && count(a.height, 24, 3840) && flags(a, 'panel', 'overlay', 'click_through', 'hide_on_blur', 'focusable', 'exclude_from_capture', 'movable', 'resizable', 'transparent')
    && !(a.panel && a.overlay) && optional(a.display_id, d => text(d, 64)) && optional(a.bounds, bounds) && optional(a.opacity, o => within(o, 0.1, 1)),
  'windows.close': one, 'windows.focus': one, 'windows.hide': one, 'windows.list': none, 'windows.setBounds': a => only(a, 'id', 'bounds') && id(a.id) && !!a.bounds && bounds(a.bounds),
  'storage.get': a => only(a, 'key') && plain(a.key, 128), 'storage.remove': a => only(a, 'key') && plain(a.key, 128), 'storage.set': a => only(a, 'key', 'value') && plain(a.key, 128) && a.value !== undefined && a.value !== null,
  'storage.sync_state': a => only(a, 'collection') && collection(a), 'storage.sync_enable': a => only(a, 'enabled', 'collection') && collection(a) && typeof a.enabled === 'boolean',
  'storage.sync_put': a => only(a, 'items', 'collection') && collection(a) && list(a.items, 100, record), 'storage.sync_list': a => only(a, 'after', 'collection') && collection(a) && optional(a.after, k => text(k, 64)),
  'applications.list': a => only(a, 'refresh') && flags(a, 'refresh'), 'applications.state': none, 'applications.icons': a => only(a, 'ids') && list(a.ids, 24, i => text(i, 64), 0), 'applications.pick': a => only(a, 'kind') && (a.kind === 'file' || a.kind === 'folder'),
  'applications.launch': a => only(a, 'id', 'activate') && text(a.id, 80) && flags(a, 'activate'), 'applications.open': a => only(a, 'id', 'targets', 'activate') && text(a.id, 80) && list(a.targets, 8, t => typeof t === 'string', 0) && flags(a, 'activate'),
  'applications.catalog': a => only(a, 'offset') && optional(a.offset, n => count(n, 0, 16 * 1024 * 1024)), 'platform.keep_running': a => only(a, 'on') && typeof a.on === 'boolean', 'platform.state': none,
  'system.info': none, 'system.running': a => only(a, 'rules') && list(a.rules, 16, r => only(r, 'name', 'path_contains') && (r.name ?? r.path_contains) !== undefined && [r.name, r.path_contains].every(t => optional(t, v => text(v, 64) && v.trim() !== ''))),
};
/** Undefined when Medeo would take it; else what it would say. */
export function refusal(method, args) {
  // As it arrives there: what is undefined is not in it, and what is no number is null.
  const sent = JSON.parse(JSON.stringify(args ?? {}));
  if (bytes(sent) > 64 * 1024) return 'request_too_large';
  return RULES[method] && !RULES[method](sent) ? 'invalid_argument' : undefined;
}
export { bytes };
