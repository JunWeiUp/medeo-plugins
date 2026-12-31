// The page of the window of Window Management: what it is, whose shortcuts count, the permission, and the five pages of settings. It
// draws what the worker sends; what is under way in it is a form that is filled in, and keys that are about to be pressed.
import { capabilities, channel } from '@one2x/medeo-plugin-sdk';
import { chordOf, heldName, holdName } from '../data/chords.ts';
import { COLLECTION } from '../data/records.ts';
import { texts } from '../i18n.ts';
import type { FromHome, HomeStep, SettingsView, Tab, ToAll, ToHome } from '../messages.ts';
import { button, el, iconOf, icons, send, steady } from './dom.ts';

const root = document.getElementById('home')!, t = texts(), tr = t.tr, TABS: Tab[] = ['common', 'keys', 'apps', 'ignore', 'learn'];
/** Keys that are not pressed in this time are not wanted. As in src/keyboard.ts. */
const RECORD_MS = 15_000;
type Said = FromHome extends infer M ? M extends FromHome ? Omit<M, 'from'> : never : never;
const tell = (m: Said) => send({ from: 'home', ...m });
type Form = { kind: 'switcher'; id?: string; name: string; at: number; keys: string; shown: string } | { kind: 'ignore'; app: string | null; text: string; windows?: string[] };
let now: Extract<ToHome, { type: 'step' }> | undefined, view: SettingsView | undefined, tab: Tab = 'common', busy = false, asked: HomeStep | undefined, problem = '';
let form: Form | undefined, recording: { id: string; stop(): void } | undefined, wrong: { id: string; text: string } | undefined, composing = false, late = false;

// ---------------------------------------------------------------- what only this window may ask of Medeo
const allow = () => void capabilities.invoke('window_management.request').catch(() => {});
async function keep(on: boolean): Promise<boolean> {
  const keeps = now?.keeps ?? view?.keeps;
  if (!keeps) return true;
  try { await capabilities.invoke('platform.keep_running', { on }); return true; } catch (error) { console.warn('keep', error); return false; }
}
/** `busy`: a second click changes nothing. */
async function once(job: () => Promise<void>): Promise<void> { if (busy) return; busy = true; problem = ''; paint(); try { await job(); } finally { busy = false; paint(); } }
const turnOn = () => once(async () => { if (await keep(true)) tell({ type: 'on' }); else problem = tr('intro.failed'); });
const turnOff = () => once(async () => { if (await keep(false)) tell({ type: 'off' }); else problem = tr('intro.failed'); });
const sync = (on: boolean) => once(async () => { await capabilities.invoke('storage.sync_enable', { enabled: on, collection: COLLECTION }).catch(error => console.warn('sync', error)); tell({ type: 'sync' }); });

// ---------------------------------------------------------------- parts
const actions = (...all: (HTMLElement | undefined | false)[]) => el('div', { class: 'actions' }, ...all.filter((e): e is HTMLElement => !!e));
const name = <E extends HTMLElement>(e: E, id: string): E => { e.dataset.f = id; return e; };
function toggle(on: boolean, id: string, label: string, run: (on: boolean) => void, off = false): HTMLElement {
  const e = name(button('', id, () => { const next = e.getAttribute('aria-checked') !== 'true'; e.setAttribute('aria-checked', String(next)); run(next); }, 'switch'), id);
  e.setAttribute('role', 'switch'); e.setAttribute('aria-checked', String(on)); e.setAttribute('aria-label', label); e.disabled = off;
  return e;
}
const small = (text: string, id: string, run: () => void, cls = '') => name(button(text, id, run, `small ${cls}`), id);
const row = (title: Node | string, detail: string | (Node | string)[], ...controls: (HTMLElement | undefined | false)[]) => el('div', { class: 'set' }, el('div', { class: 'what' }, el('span', {}, title), ...(typeof detail === 'string' ? detail ? [el('small', {}, detail)] : [] : detail.map(d => el('small', {}, d)))), ...controls.filter((e): e is HTMLElement => !!e));
function pick(id: string, label: string, value: string, options: [string, string][], run: (value: string) => void): HTMLElement {
  const e = name(el('select', { testid: id, label }, ...options.map(([v, text]) => { const o = el('option', {}, text); o.value = v; o.selected = v === value; return o; })), id);
  e.addEventListener('change', () => run(e.value));
  return e;
}
/** An app by its icon and its name. */
const app = (icon: string, text: Node | string) => el('span', { class: 'app' }, iconOf(icon), el('span', { class: 't' }, text));
const rows = (...all: (Node | false | undefined)[]) => all.filter((e): e is Node => !!e);

// ---------------------------------------------------------------- before it is on
const heading = (text: string) => el('h1', {}, text);
const steps: Record<Exclude<HomeStep, 'settings'>, (m: NonNullable<typeof now>) => Node[]> = {
  intro: m => [
    // Its title bar says the name; as a card over the windows it has none.
    ...(m.quiet ? [heading(tr('plugin.name'))] : []), el('p', {}, tr('intro.what')),
    el('dl', { class: 'facts' }, ...(['reads', 'not', 'local', 'changes'] as const).flatMap(k => [el('dt', {}, tr(`intro.${k}`)), el('dd', {}, tr(`intro.${k}.detail${k === 'changes' ? `.${m.system}` : ''}`))])),
    actions(off(name(button(tr('intro.on'), 'on', turnOn, 'primary'), 'on')), button(tr('intro.later'), 'later', () => tell({ type: 'later' }))), ...said(),
  ],
  contexts: m => [
    heading(tr('contexts.title')), el('p', {}, tr('contexts.which')),
    el('dl', { class: 'facts keys' }, ...[['⌘Tab', 'switch'], ['⌘`', 'app'], [`⌃${tr('key.space')}`, 'find'], [tr('contexts.keys.hold'), 'hold'], [tr('contexts.keys.numbers'), 'numbers']].flatMap(([keys, what]) => [el('dt', {}, keys), el('dd', {}, tr(`contexts.${what}`))])),
    ...(m.contexts === 'stuck' ? [el('p', { class: 'wrong', role: 'alert', testid: 'stuck' }, tr('contexts.stuck'))] : []),
    el('div', { class: 'choices' }, ...(['ours', 'theirs'] as const).map(k => {
      const waits = k === 'ours' && m.contexts === 'quitting', e = name(button('', `contexts-${k}`, () => tell({ type: 'contexts', ours: k === 'ours' }), 'choice'), `contexts-${k}`);
      e.append(el('b', {}, tr(`contexts.${k}`)), el('small', {}, tr(waits ? 'contexts.quitting' : `contexts.${k}.detail`))); e.disabled = m.contexts === 'quitting';
      return e;
    })),
  ],
  grant: () => [heading(tr('grant.title')), el('p', {}, tr('grant.detail')), el('p', { class: 'note' }, tr('grant.waiting')), actions(name(button(tr('grant.open'), 'grant', allow, 'primary'), 'grant'), button(tr('intro.later'), 'later', () => tell({ type: 'later' })))],
};
const off = (e: HTMLButtonElement) => { e.disabled = busy; return e; };
const said = () => problem ? [el('p', { class: 'wrong', role: 'alert' }, problem)] : [];

// ---------------------------------------------------------------- the settings
const held = (key: string, windows: boolean) => holdName(key, windows, (which, key) => tr(`key.${which}`, { key }));
function keyCell(id: string, shown: string, changed = false): HTMLElement[] {
  const on = recording?.id === id;
  return [el('span', { class: on ? 'key rec' : 'key', testid: `key-${id}` }, on ? tr('key.press') : shown || tr('key.none')), on ? small(tr('key.cancel'), `rec-${id}`, () => stop()) : small(tr('key.change'), `rec-${id}`, () => record(id)), ...(changed && !on ? [small(tr('key.default'), `usual-${id}`, () => tell({ type: 'press', id, keys: null }), 'plain')] : [])];
}
const unable = (by?: string) => by ? [el('span', { class: 'wrong' }, by)] : [];
const fault = (id: string) => wrong?.id === id ? [el('span', { class: 'wrong', role: 'alert' }, wrong.text)] : [];
const pages: Record<Tab, (v: SettingsView) => Node[]> = {
  common(v) {
    const k = v.keys, s = v.sync, line = !s ? '' : !s.on ? tr('sync.off') : s.status === 'signed_out' ? tr('sync.signed_out') : s.status === 'needs_confirmation' ? tr('sync.asks') : s.status === 'up_to_date' && s.at ? tr('sync.done', { time: new Intl.DateTimeFormat(t.locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(s.at) }) : tr('sync.waiting');
    return rows(
      k && row(tr(`set.takeover.${v.system}`), k.takeover ? tr('set.takeover.on', k.usual) : tr('set.takeover.off', { ...k.usual, free: k.free.switch, freeApp: k.free.app }), toggle(k.takeover, 'takeover', tr(`set.takeover.${v.system}`), on => tell({ type: 'set', what: 'takeover', on }))),
      v.reposition !== undefined && row(tr('set.reposition'), tr(v.reposition ? 'set.reposition.on' : 'set.reposition.off'), toggle(v.reposition, 'reposition', tr('set.reposition'), on => tell({ type: 'set', what: 'reposition', on }))),
      v.edge && row(tr('set.fullscreen'), tr('set.fullscreen.detail'), toggle(v.edge.fullscreen, 'fullscreen', tr('set.fullscreen'), on => tell({ type: 'set', what: 'fullscreen', on }))),
      v.edge?.trackpad !== undefined && row(tr('set.trackpad'), tr(v.edge.trackpad === 'missing' ? 'set.trackpad.missing' : 'set.trackpad.detail'), toggle(v.edge.trackpad === true, 'trackpad', tr('set.trackpad'), on => tell({ type: 'set', what: 'trackpad', on }), v.edge.trackpad === 'missing')),
      s && row(tr('set.sync'), [line, ...(s.on && s.refused ? [tr('sync.refused', { n: s.refused })] : []), tr('sync.what')], s.on && s.status === 'needs_confirmation' && small(tr('sync.confirm'), 'sync-confirm', () => void sync(true)), toggle(s.on, 'sync', tr('set.sync'), on => void sync(on), busy)),
      el('div', { class: 'last' }, small(tr('set.off'), 'off', turnOff), el('small', {}, tr('set.off.detail'))), ...said(),
    );
  },
  keys(v) {
    const k = v.keys, windows = v.system === 'windows';
    if (!k) return [el('p', { class: 'empty' }, tr('key.missing'))];
    const same = k.find && k.numbers && k.find.replace(/^(Left|Right)/, '') === k.numbers, unused: [string, string] = ['', tr('key.unused')];
    return rows(
      ...k.rows.map(r => row(tr(`key.${r.id}`), [...(r.instead ? [r.instead_by ? tr('key.else.other', { taken: r.instead, who: r.instead_by }) : tr('key.else', { taken: r.instead })] : r.id !== 'find' && !k.takeover ? [tr('key.free', { keys: k.usual.switch })] : []), ...(r.by ? [el('span', { class: 'wrong' }, tr('key.taken', { keys: r.keys, who: r.by }))] : []), ...fault(r.id)], ...keyCell(r.id, r.keys, r.changed))),
      row(tr('key.hold'), [tr(same ? 'key.hold.same' : 'key.hold.detail'), ...(k.find === 'Fn' ? [tr('key.hold.fn')] : []), ...unable(k.no.find)], pick('hold-find', tr('key.hold'), k.find ?? '', [...k.holds.find.map((h): [string, string] => [h, held(h, windows)]), unused], key => tell({ type: 'hold', what: 'find', key: key || null }))),
      row(tr('key.numbers'), [tr('key.numbers.detail'), ...unable(k.no.numbers)], pick('hold-numbers', tr('key.numbers'), k.numbers ?? '', [...k.holds.numbers.map((h): [string, string] => [h, held(h, windows)]), unused], key => tell({ type: 'hold', what: 'numbers', key: key || null }))),
      row(tr('key.workspaces'), tr('key.workspaces.detail'), pick('hold-workspaces', tr('key.workspaces'), k.workspaces ?? '', [...k.holds.workspaces.map((h): [string, string] => [h, heldName(h, windows)]), unused], key => tell({ type: 'hold', what: 'workspaces', key: key || null }))),
      k.others.length > 0 && el('p', { class: 'note' }, tr('key.others', { who: k.others.join(', ') })),
      el('h2', {}, tr('switchers.title')),
      ...k.switchers.map(s => form?.kind === 'switcher' && form.id === s.id ? switcherForm(k, form) : row(s.name, [s.only ? tr('switchers.only', { name: s.only }) : tr('switchers.lost'), ...(s.by ? [el('span', { class: 'wrong' }, tr('key.taken', { keys: s.keys, who: s.by }))] : [])], el('span', { class: 'key' }, s.keys),
        small(tr('key.change'), `edit-${s.id}`, () => { stop(); form = { kind: 'switcher', id: s.id, name: s.name, at: Math.max(0, k.places.findIndex(p => p.workspace === s.workspace && p.container === s.container)), keys: '', shown: s.keys }; paint(); choose('switcher-name'); }), small(tr('form.delete'), `gone-${s.id}`, () => tell({ type: 'switcher-gone', id: s.id })))),
      form?.kind === 'switcher' && form.id === undefined ? switcherForm(k, form) : row(el('span', { class: 'note' }, tr(k.places.length ? 'switchers.what' : 'switchers.needs')), '', (() => { const add = small(tr('switchers.add'), 'add-switcher', () => { stop(); form = { kind: 'switcher', name: k.name, at: 0, keys: '', shown: '' }; paint(); choose('switcher-name'); }); add.disabled = !k.places.length; return add; })()),
    );
  },
  apps(v) {
    const head = el('div', { class: 'cols head' }, el('span', {}, tr('apps.app')), ...(['show', 'move', 'pause'] as const).map(c => el('span', {}, tr(`apps.${c}`))));
    return [head, ...v.apps.map(a => el('div', { class: 'cols', testid: 'app' }, app(a.icon, a.name), ...(['show', 'move', 'pause'] as const).map(what => toggle(a[what], `${what}-${a.id}`, `${a.name}: ${tr(`apps.${what}`)}`, on => tell({ type: 'app', id: a.id, what, on })))))];
  },
  ignore(v) {
    const list = v.ignored.map(r => row(app(r.icon, r.title === undefined ? tr('ignored.app', { app: r.name }) : tr('ignored.title', { app: r.name || tr('ignored.any'), text: r.title })), r.count ? tr('ignored.count', { n: r.count }) : tr('ignored.none_now'), small(tr('ignored.restore'), `listed-${r.id}`, () => tell({ type: 'listed', id: r.id }))));
    return rows(...(list.length ? list : [el('p', { class: 'empty' }, tr('ignored.empty'))]), form?.kind === 'ignore' ? ignoreForm(v, form) : row(el('span', { class: 'note' }, tr('ignored.what')), '', small(tr('ignored.add'), 'add-ignore', () => { form = { kind: 'ignore', app: null, text: '' }; paint(); choose('ignore-text'); })));
  },
  learn: v => [el('p', { class: 'note' }, tr('learned.what')), ...(v.learned.length ? v.learned.map(l => row(el('span', { class: 'learned' }, el('b', {}, l.text), el('span', { class: 'to' }, '→'), app(l.icon, [l.name, l.title].filter(Boolean).join(' '))), l.title === undefined ? tr('learned.closed') : '', small(tr('form.delete'), `forget-${l.text}`, () => tell({ type: 'forget', text: l.text })))) : [el('p', { class: 'empty' }, tr('learned.empty'))])],
};
const field = (label: string, ...inside: (Node | string)[]) => el('div', { class: 'field' }, el('span', {}, label), el('span', { class: 'inside' }, ...inside));
function input(id: string, label: string, value: string, hint: string, changed: (text: string) => void, done: () => void): HTMLInputElement {
  const e = name(el('input', { testid: id, label }), id);
  e.type = 'text'; e.value = value; e.placeholder = hint; e.autocomplete = 'off'; e.spellcheck = false; e.maxLength = 120;
  e.addEventListener('input', () => changed(e.value));
  e.addEventListener('keydown', event => { if (event.isComposing || event.keyCode === 229) return; if (event.key === 'Enter') { event.preventDefault(); done(); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); shut(); } });
  return e;
}
const shut = () => { stop(); form = undefined; paint(); };
function switcherForm(k: NonNullable<SettingsView['keys']>, f: Extract<Form, { kind: 'switcher' }>): HTMLElement {
  const place = k.places[f.at] ?? k.places[0], good = !!(f.keys || f.shown), save = () => {
    if (!good || !place) return;
    // The keys of one that is only renamed are known to the worker.
    tell({ type: 'switcher', ...(f.id ? { id: f.id } : {}), name: f.name, workspace: place.workspace, container: place.container, keys: f.keys }); shut();
  };
  const saves = button(tr('form.save'), 'save-switcher', save, 'primary small');
  saves.disabled = !good;
  return el('div', { class: 'form', role: 'group', label: tr('switchers.title') },
    field(tr('form.name'), input('switcher-name', tr('form.name'), f.name, k.name, text => { f.name = text; }, save)),
    field(tr('form.only'), pick('switcher-only', tr('form.only'), String(k.places.indexOf(place)), k.places.map((p, i): [string, string] => [String(i), p.container === null ? tr('form.all', { name: p.name }) : `  ${p.name}`]), at => { f.at = Number(at); })),
    field(tr('form.keys'), ...keyCell(f.id ?? 'new', f.shown), ...(!good && k.suggest && recording === undefined ? [small(tr('form.use', { keys: k.suggest.name }), 'suggest', () => { record(f.id ?? 'new'); tell({ type: 'press', id: f.id ?? 'new', keys: k.suggest!.keys }); }, 'plain')] : [])),
    ...fault(f.id ?? 'new'), actions(saves, small(tr('form.cancel'), 'cancel', shut)));
}
let asking: ReturnType<typeof setTimeout> | undefined;
function ignoreForm(v: SettingsView, f: Extract<Form, { kind: 'ignore' }>): HTMLElement {
  const look = () => { clearTimeout(asking); f.windows = undefined; asking = setTimeout(() => { if (form === f && f.text.trim()) tell({ type: 'preview', app: f.app, text: f.text }); else paint(); }, 120); }, text = f.text.trim();
  const save = () => { if (!f.text.trim()) return; tell({ type: 'ignore', app: f.app, text: f.text }); shut(); }, saves = button(tr('ignored.save'), 'save-ignore', save, 'primary small');
  saves.disabled = !text;
  return el('div', { class: 'form', role: 'group', label: tr('ignored.add') },
    field(tr('apps.app'), pick('ignore-app', tr('apps.app'), f.app ?? '', [['', tr('ignored.any')], ...v.apps.map((a): [string, string] => [a.id, a.name])], id => { f.app = id || null; look(); })),
    field(tr('ignored.text'), input('ignore-text', tr('ignored.text'), f.text, tr('ignored.hint'), value => { f.text = value; saves.disabled = !value.trim(); look(); }, save)),
    el('p', { class: 'preview', role: 'status', testid: 'preview' }, ...(!text ? [tr('ignored.preview.empty')] : [f.windows === undefined ? '…' : f.windows.length ? tr('ignored.preview', { n: f.windows.length, windows: f.windows.slice(0, 6).join(', ') + (f.windows.length > 6 ? ' …' : '') }) : tr('ignored.preview.none'), el('br'), tr('ignored.syncs', { text })])),
    actions(saves, small(tr('form.cancel'), 'cancel', shut)));
}
/** What is not as usual, with what can be done about it: the same as at the top of the sidebar (table 7-4). */
function state(v: SettingsView): Node[] {
  if (v.denied) return [el('div', { class: 'state bad', role: 'alert', testid: 'state' }, el('div', {}, el('b', {}, tr('denied.title')), el('p', {}, tr('denied.detail'))), button(tr('denied.allow'), 'allow', allow, 'primary small'))];
  const c = v.chip;
  if (!c || c.kind === 'still') return [];
  const who = c.kind === 'paused' ? c.name ?? '' : '', key = c.kind === 'off' ? (c.contexts ? 'off.contexts' : 'off') : !who && (c.reason === 'secure_input' || c.reason === 'other') ? `${c.reason}.nobody` : c.reason, system = v.system === 'windows' && tr(`about.${key}.detail.windows`) ? '.windows' : '';
  const act = c.kind === 'off' ? ['use', tr('about.use')] as const : c.reason === 'application' ? ['unpause', tr('about.unpause')] as const : c.reason === 'broken' ? ['use', tr('about.again')] as const : undefined;
  return [el('div', { class: 'state', role: 'status', testid: 'state' }, el('div', {}, el('b', {}, tr(`about.${key}`, { app: who })), el('p', {}, tr(`about.${key}.detail${system}`, { app: who }))), act && button(act[1], `state-${act[0]}`, () => tell({ type: 'chip', what: act[0] }), 'small'))];
}
function open(next: Tab): void { stop(); form = undefined; tab = next; paint(); root.querySelector('.content')?.scrollTo(0, 0); }

// ---------------------------------------------------------------- drawing
function paint(): void {
  if (composing) { late = true; return; }
  const from = document.activeElement as HTMLElement | null, id = from?.dataset?.f, at = from instanceof HTMLInputElement ? [from.selectionStart, from.selectionEnd] as const : undefined, scroll = root.querySelector('.content')?.scrollTop ?? 0;
  if (now) { root.className = `step ${now.step}${now.quiet ? ' quiet' : ''}`; root.replaceChildren(...steps[now.step](now)); }
  else if (view) {
    const v = view, nav = el('nav', { role: 'tablist', label: tr('plugin.name') }, ...TABS.map(id => { const b = name(button(tr(`tab.${id}`), `tab-${id}`, () => open(id)), `tab-${id}`); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(id === tab)); b.tabIndex = id === tab ? 0 : -1; return b; }));
    nav.setAttribute('aria-orientation', 'vertical');
    nav.addEventListener('keydown', e => { const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (by) { e.preventDefault(); open(TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length]); root.querySelector<HTMLElement>(`[data-f="tab-${tab}"]`)?.focus(); } });
    root.className = 'settings'; root.replaceChildren(nav, el('section', { class: 'content', role: 'tabpanel', label: tr(`tab.${tab}`) }, ...state(v), ...pages[tab](v)));
    root.querySelector('.content')!.scrollTop = scroll;
  }
  const same = id && root.querySelector<HTMLElement>(`[data-f="${CSS.escape(id)}"]`);
  if (same) { same.focus({ preventScroll: true }); if (at && same instanceof HTMLInputElement) same.setSelectionRange(at[0], at[1]); }
}
const repaint = steady(paint);
/** A form that has just come: its name is there already, and typing replaces it (R21). */
function choose(id: string): void { const e = root.querySelector<HTMLInputElement>(`[data-f="${id}"]`); e?.focus(); e?.select(); e?.closest('.form')?.scrollIntoView({ block: 'nearest' }); }

// ---------------------------------------------------------------- new keys
function record(id: string): void {
  stop(); wrong = undefined;
  const timer = setTimeout(() => stop(), RECORD_MS);
  recording = { id, stop: () => clearTimeout(timer) }; tell({ type: 'record', on: true }); paint();
}
function stop(): void { if (!recording) return; recording.stop(); recording = undefined; wrong = undefined; tell({ type: 'record', on: false }); paint(); }
window.addEventListener('keydown', e => {
  if (!recording) { if (e.key === 'Escape' && now && !e.isComposing) tell({ type: 'later' }); return; }
  if (/^(Meta|Control|Alt|Shift|Fn|OS)/.test(e.key)) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat) return;
  if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) return stop();
  const keys = chordOf(e);
  if (!keys) { wrong = { id: recording.id, text: tr(`key.needs.${view?.system ?? 'mac'}`) }; return paint(); }
  tell({ type: 'press', id: recording.id, keys });
}, true);
window.addEventListener('blur', () => stop());
window.addEventListener('pagehide', () => { if (recording) tell({ type: 'record', on: false }); });
document.addEventListener('compositionstart', () => { composing = true; });
document.addEventListener('compositionend', () => { composing = false; if (late) { late = false; setTimeout(paint, 0); } });
document.addEventListener('contextmenu', e => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); });

channel.onMessage<ToHome | ToAll>(m => {
  if (m?.to === 'all') { if (m.type === 'icons') { for (const [id, src] of Object.entries(m.icons)) icons.set(id, src); if (view) repaint(); } return; }
  if (m?.to !== 'home') return;
  if (m.type === 'step') {
    now = m; view = undefined;
    // The system asks at once; the button is there for whoever has closed that.
    if (m.step === 'grant' && asked !== 'grant') allow();
    asked = m.step; paint(); root.querySelector<HTMLElement>('.primary, .choice')?.focus();
  } else if (m.type === 'settings') { const first = !view; now = undefined; asked = 'settings'; view = m.view; if (m.tab) tab = m.tab; if (first || m.tab) paint(); else repaint(); if (first) root.querySelector<HTMLElement>(`[data-f="tab-${tab}"]`)?.focus({ focusVisible: false } as FocusOptions); }
  else if (m.type === 'pressed') {
    if (recording?.id !== m.id) return;
    if (m.error) { wrong = { id: m.id, text: m.error }; paint(); return; }
    if (form?.kind === 'switcher' && (form.id ?? 'new') === m.id) { form.keys = m.keys; form.shown = m.name; }
    stop();
  } else if (form?.kind === 'ignore' && form.text === m.text && form.app === m.app) { form.windows = m.windows; paint(); }
});
t.onChange(() => void t.load().then(paint).catch(() => {}));
void t.load().catch(() => {}).finally(() => tell({ type: 'hello' }));
