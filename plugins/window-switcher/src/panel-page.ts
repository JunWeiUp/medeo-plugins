// Draws what the worker sends and reports what the user does. It keeps no state of its own
// beyond the last message and what is typed, so a reload or a new session starts clean.
import { channel, i18n, operations, windowManagement } from '@one2x/medeo-plugin-sdk';
import { NAME_LENGTH, SLOTS, TITLE_LENGTH } from './containers.ts';
import { act, chordOf, composing, writing } from './keys.ts';
import { sections, single, type Box, type Row, type Section, type Tab } from './model.ts';
import type { Edit, FromPage, FromWorker, Place, Show, Tools } from './protocol.ts';
import { PRESETS, isArea, type Area } from './regions.ts';

const send = (message: FromPage) => { void channel.post(message); };
const card = document.getElementById('card')!, list = document.getElementById('list')!, field = document.getElementById('find') as HTMLInputElement, root = document.documentElement;
let view: Show | undefined, strings: Record<string, string> = {};
const icons = new Map<string, string>();
const tr = (key: string, values: Record<string, string> = {}) =>
  Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v), strings[key] ?? '');

const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
/** Not recognized, minimized, hidden, or the number of the display it is on. */
function mark(row: Row): HTMLElement | null {
  const label = row.unsure ? tr('state.unsure') : row.state ? tr(`state.${row.state}`) : row.screen ? tr('state.screen', { n: String(row.screen) }) : '';
  if (!label) return null;
  const box = el('span', 'mark'), ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 14'); svg.setAttribute('width', '16'); svg.setAttribute('height', '14'); svg.setAttribute('aria-hidden', 'true');
  const add = (tag: string, attrs: Record<string, string>, text = '') => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.textContent = text; svg.append(e); };
  if (row.unsure) { add('rect', { x: '1.6', y: '1.6', width: '12.8', height: '10.8', rx: '2.4' }); add('text', { x: '8', y: '10' }, '?'); }
  else if (row.state === 'minimized') { add('path', { d: 'M3 11.5h10' }); add('path', { d: 'M8 2.5v6M5.4 6 8 8.6 10.6 6' }); }
  else if (row.state) { add('path', { d: 'M1.8 7S4 3 8 3s6.2 4 6.2 4-2.2 4-6.2 4-6.2-4-6.2-4Z' }); add('path', { d: 'M3 12 13 2' }); }
  else { add('rect', { x: '1.6', y: '1.6', width: '12.8', height: '10.8', rx: '2.4' }); add('text', { x: '8', y: '10' }, String(row.screen)); }
  box.title = label; box.append(svg);
  return box;
}
function icon(row: Row): HTMLElement {
  const box = el('span', 'ic'), src = icons.get(row.appId);
  if (!src) { box.classList.add('none'); return box; }
  const img = document.createElement('img'); img.src = src; img.alt = ''; img.draggable = false; box.append(img);
  return box;
}
function line(row: Row, first: boolean): HTMLElement {
  const e = el('div', 'row'), state = mark(row);
  e.id = `w-${row.id}`; e.dataset.id = row.id; e.dataset.testid = 'window-switcher.row';
  // An option hides what is inside it from assistive technology, and at the side a row has a button.
  e.setAttribute('role', view && !chosen(view) ? 'listitem' : 'option');
  if (view?.stays) e.tabIndex = -1;
  e.classList.toggle('current', row.current); e.classList.toggle('away', row.state !== ''); e.classList.toggle('behind', !!row.behind);
  e.append(first ? icon(row) : el('span', 'ic'), el('span', 't', row.title));
  if (view?.mode === 'edge') e.append(more('window-switcher.put', tr('container.put'), { window: row.id }));
  if (state) e.append(state);
  if (first && row.app !== row.title) e.append(el('span', 'app', row.app));
  e.title = [...new Set([row.title, row.app, state?.title, row.behind ? tr('workspace.behind') : ''])].filter(Boolean).join(' · ');
  e.setAttribute('aria-label', e.title);
  return e;
}
// ---------------------------------------------------------------- containers
const change = (message: FromPage extends infer M ? M extends { session: number } ? Omit<M, 'session'> : never : never) => { if (view) send({ ...message, session: view.session } as FromPage); };
function button(cls: string, text: string, testid: string, run: () => void): HTMLButtonElement {
  const e = el('button', cls, text) as HTMLButtonElement;
  e.type = 'button'; e.dataset.testid = testid;
  e.addEventListener('click', event => { event.stopPropagation(); run(); });
  return e;
}
/** Removals wait for the user's word: Medeo asks for it over a window that stays. */
function asking(): HTMLElement {
  const e = el('div', 'tabs');
  e.append(button('go', tr('sync.asks_short'), 'window-switcher.sync-asks', () => change({ type: 'sync' })));
  return e;
}
/** The dots that come with the pointer at the end of a line. */
function more(testid: string, label: string, what: { window: string } | { container: string } | { workspace: string }): HTMLElement {
  const e = button('more', '⋯', testid, () => change({ type: 'edit', ...what }));
  e.title = label; e.setAttribute('aria-label', label);
  return e;
}
function key(box: Pick<Box, 'key' | 'blocked'>): HTMLElement | null {
  if (!box.key) return null;
  const e = el('kbd', box.blocked ? 'blocked' : '', box.key);
  if (box.blocked) e.title = tr('container.blocked', { key: box.key });
  return e;
}
function head(box: Box): HTMLElement {
  const e = el('div', 'head'), keys = key(box);
  e.dataset.slot = String(box.slot); e.dataset.testid = 'window-switcher.container';
  e.append(el('span', 'slot', String(box.slot)), el('span', 't', box.name), more('window-switcher.container-edit', tr('container.edit'), { container: box.id }));
  if (keys) e.append(keys);
  return e;
}
/** A container and its only window in one line. The name says something only where it is not the app's or part of the title. */
function only(box: Box, row: Row): HTMLElement {
  const e = line(row, true), keys = key(box), own = ![row.title, row.app].some(text => text.toLowerCase().includes(box.name.toLowerCase()));
  e.prepend(el('span', 'slot', String(box.slot)));
  e.querySelector('.app')?.remove();
  if (own) e.append(el('span', 'app', box.name));
  if (keys) e.append(keys);
  e.title = [box.name, ...e.title.split(' · ').filter(text => text !== box.name)].join(' · '); e.setAttribute('aria-label', `${box.slot} ${e.title}`);
  return e;
}
/** The heading of what is set aside, and of what is in no container. */
function place(name: 'stash' | 'none'): HTMLElement {
  const e = el('div', 'head place');
  e.dataset.testid = `window-switcher.${name}`; e.append(el('span', 't', tr(`workspace.${name}`)));
  return e;
}
/** The workspaces side by side; the last button makes another one. */
function strip(all: Tab[]): HTMLElement {
  const e = el('div', 'tabs');
  e.setAttribute('role', 'group'); e.setAttribute('aria-label', tr('workspace.all'));
  for (const tab of all) {
    const box = el('div', 'tab'), go = button('go', tab.name, 'window-switcher.workspace', () => change({ type: 'go', workspace: tab.id }));
    box.dataset.workspace = tab.id; box.classList.toggle('on', tab.active);
    go.title = [tab.name, tab.key].filter(Boolean).join('  '); go.setAttribute('aria-pressed', String(tab.active));
    box.append(go, more('window-switcher.workspace-edit', tr('workspace.edit'), { workspace: tab.id }));
    e.append(box);
  }
  const add = button('add', '+', 'window-switcher.workspace-new', () => change({ type: 'edit', create: true }));
  add.title = tr('workspace.new'); add.setAttribute('aria-label', add.title);
  e.append(add);
  return e;
}
/** What can be taken back, and whether windows may move by themselves. */
function toolbar(tools: Tools): HTMLElement {
  const e = el('div', 'tabs tools');
  e.setAttribute('role', 'group'); e.setAttribute('aria-label', tr('tool.all'));
  for (const [what, on] of [['undo', tools.undo], ['show', tools.hidden > 0], ['restore', tools.restore], ['pause', true]] as const) {
    if (!on) continue;
    const name = what === 'pause' && tools.paused ? 'resume' : what, b = button('go', tr(`tool.${name}`), `window-switcher.tool-${what}`, () => change({ type: 'tool', do: what }));
    b.title = tr(`tool.${name}.detail`); if (what === 'pause') { b.setAttribute('aria-pressed', String(tools.paused)); b.classList.toggle('on', tools.paused); }
    e.append(b);
  }
  return e;
}
const bar = (...content: Node[]) => {
  const e = el('div', 'bar'), back = button('back', '‹', 'window-switcher.back', () => leave());
  back.title = tr('container.back'); back.setAttribute('aria-label', back.title);
  e.append(back, ...content);
  return e;
};
/** The name being typed goes along, whichever way the form is left. */
let flush = () => {};
const leave = () => { flush(); change({ type: 'edit' }); };

/** A name that is stored when it was typed. */
function nameField(value: string, label: string, testid: string, save: (name: string) => void): HTMLInputElement {
  const e = el('input', 'name') as HTMLInputElement;
  Object.assign(e, { type: 'text', value, maxLength: NAME_LENGTH }); e.dataset.testid = testid; e.setAttribute('aria-label', label);
  let sent = value;
  flush = () => { const name = e.value.trim(); if (name && name !== sent) { sent = name; save(name); } };
  e.addEventListener('change', () => flush());
  e.addEventListener('keydown', event => { if (event.key === 'Enter' && !composing(event)) leave(); });
  return e;
}
/** Which windows, then the number: a click on a number puts them there. */
function putForm(v: Show, edit: Extract<Edit, { window: Row }>): Node[] {
  const { window } = edit, alone = v.rows.filter(r => r.appId === window.appId).length < 2;
  const field = el('input') as HTMLInputElement, all = el('input') as HTMLInputElement, some = el('input') as HTMLInputElement;
  Object.assign(field, { type: 'text', value: edit.title, maxLength: TITLE_LENGTH }); field.dataset.testid = 'window-switcher.title';
  field.setAttribute('aria-label', tr('container.title'));
  for (const [radio, on, id] of [[all, alone || !edit.title, 'all'], [some, !alone && !!edit.title, 'some']] as const) Object.assign(radio, { type: 'radio', name: 'scope', id, checked: on });
  field.addEventListener('focus', () => { some.checked = true; });
  const scope = (radio: HTMLInputElement, label: string, ...rest: Node[]) => {
    const e = el('div', 'scope'), text = el('label', '', label) as HTMLLabelElement;
    text.htmlFor = radio.id; text.title = label; e.append(radio, text, ...rest);
    return e;
  };
  const slots = el('div', 'slots');
  for (const slot of SLOTS) {
    const box = v.boxes.find(b => b.slot === slot);
    const e = button(box ? 'place' : 'place empty', '', 'window-switcher.slot', () => {
      const title = some.checked ? field.value.trim() : '';
      if (some.checked && !title) { field.focus(); return; }
      change({ type: 'put', window: window.id, slot, ...(title ? { title } : {}) });
    });
    e.dataset.slot = String(slot); e.classList.toggle('on', slot === edit.slot);
    e.title = box?.name ?? tr('container.new', { n: String(slot) }); e.setAttribute('aria-label', `${slot} ${e.title}`);
    e.append(el('span', 'slot', String(slot)), el('span', 't', box?.name ?? tr('container.free')));
    slots.append(e);
  }
  const there = v.boxes.find(b => b.slot === edit.slot);
  return [
    bar(icon(window), el('span', 't', window.title)),
    scope(all, tr('container.all', { app: window.app })), scope(some, tr('container.title'), field),
    el('div', 'label', tr('container.where')), slots,
    ...(there ? [button('wide', tr('container.out', { name: there.name }), 'window-switcher.out', () => change({ type: 'out', window: window.id })), button('wide', tr('container.edit'), 'window-switcher.container-edit', () => change({ type: 'edit', container: there.id }))] : []),
    ...(!v.tabs.length ? [] : edit.aside ? [button('wide', tr('container.out', { name: tr('workspace.stash') }), 'window-switcher.out', () => change({ type: 'out', window: window.id }))]
      : [button('wide', tr('workspace.put_aside'), 'window-switcher.stash', () => change({ type: 'stash', window: window.id }))]),
    button('wide', tr('app.names', { app: window.app }), 'window-switcher.names', () => change({ type: 'edit', window: window.id, names: true })),
    ...(edit.leave === undefined ? [] : [tickLine(tr('app.leave', { app: window.app }), 'window-switcher.leave', edit.leave, on => change({ type: 'leave-app', window: window.id, on }))]),
  ];
}
/** The other names of an app: what the user said, and one more. */
function namesForm(edit: Extract<Edit, { app: Row }>): Node[] {
  const { app, own } = edit, name = el('input') as HTMLInputElement;
  const save = () => { if (name.value.trim()) change({ type: 'add-name', window: app.id, name: name.value.trim() }); else name.focus(); };
  Object.assign(name, { type: 'text', maxLength: TITLE_LENGTH }); name.dataset.testid = 'window-switcher.app-name'; name.setAttribute('aria-label', tr('app.other'));
  name.addEventListener('keydown', event => { if (event.key === 'Enter' && !composing(event)) save(); });
  const line = el('div', 'scope'); line.append(name, button('small', tr('app.add'), 'window-switcher.app-add', save));
  return [
    bar(icon(app), el('span', 't', app.app)), el('div', 'label', tr('app.other')), line, el('div', 'label', tr('app.own')),
    ...(own.length ? own.map(({ id, names }) => rule(names.join(' = '), tr('app.drop'), 'window-switcher.app-drop', () => change({ type: 'drop-app', app: id }))) : [el('div', 'rule none', tr('app.none'))]),
  ];
}
/** A box to tick with a text behind it. */
function tickLine(label: string, testid: string, checked: boolean, run: (on: boolean) => void): HTMLElement {
  const e = el('div', 'scope'), tick = el('input') as HTMLInputElement, text = el('label', '', label) as HTMLLabelElement;
  Object.assign(tick, { type: 'checkbox', id: testid, checked }); tick.dataset.testid = testid; tick.addEventListener('change', () => run(tick.checked));
  text.htmlFor = tick.id; text.title = label; e.append(tick, text);
  return e;
}
/** Part of a picture of a display. */
function part(area: Area, cls: string, text = ''): HTMLElement {
  const e = el('div', cls, text), [x, y, w, h] = area.map(n => `${n * 100}%`);
  Object.assign(e.style, { left: x, top: y, width: w, height: h });
  return e;
}
/** Where the windows of a container go: a part of a display, chosen or drawn. */
function placeForm(v: Show, place: Place): Node[] {
  const box = v.boxes.find(b => b.id === place.container)!, own = place.now?.display;
  let display = place.displays.find(d => d.key === own) ?? place.displays[0];
  const send = (area: Area | null) => change({ type: 'region', container: place.container, display: display.key, area });
  const picture = el('div', 'picture'), screen = el('div', 'screen'), choice = el('div', 'scope displays');
  screen.dataset.testid = 'window-switcher.screen'; screen.setAttribute('role', 'img'); screen.setAttribute('aria-label', tr('region.draw')); screen.title = tr('region.draw');
  const paint = () => {
    // As large as the picture allows, in the shape of the display.
    const width = Math.min(284, 172 * display.width / display.height);
    Object.assign(screen.style, { width: `${width}px`, height: `${width * display.height / display.width}px` });
    screen.replaceChildren(...place.others.filter(o => o.display === display.key).map(o => part(o.area, 'part', String(o.slot))), ...(own === display.key ? [part(place.now!.area, place.suggested ? 'part own maybe' : 'part own', String(box.slot))] : []));
    for (const b of choice.children) b.classList.toggle('on', (b as HTMLElement).dataset.key === display.key);
  };
  for (const d of place.displays) { const b = button('small', tr('region.display', { n: String(d.n) }), 'window-switcher.display', () => { display = d; paint(); }); b.dataset.key = d.key; choice.append(b); }
  // Halves, thirds and quarters all lie on twelfths.
  const at = (event: PointerEvent) => { const r = screen.getBoundingClientRect(); return [(event.clientX - r.left) / r.width, (event.clientY - r.top) / r.height].map(n => Math.max(0, Math.min(12, n * 12))); };
  screen.addEventListener('pointerdown', down => {
    down.preventDefault(); screen.setPointerCapture(down.pointerId);
    const from = at(down); let area: Area | undefined;
    const draw = part([0, 0, 0, 0], 'part own');
    const moved = (event: PointerEvent) => {
      const to = at(event), [x, y] = [0, 1].map(i => Math.floor(Math.min(from[i], to[i]))), [right, bottom] = [0, 1].map(i => Math.max(Math.ceil(Math.max(from[i], to[i])), Math.floor(Math.min(from[i], to[i])) + 1));
      if (!area && Math.hypot(to[0] - from[0], to[1] - from[1]) < 0.4) return; // a click is no drawing
      area = [x / 12, y / 12, (Math.min(12, right) - x) / 12, (Math.min(12, bottom) - y) / 12];
      draw.replaceWith(part(area, 'part own')); screen.querySelector('.drawn')?.remove();
      const shown = part(area, 'part own drawn'); screen.append(shown);
    };
    const done = () => { screen.removeEventListener('pointermove', moved); screen.removeEventListener('pointerup', done); screen.removeEventListener('pointercancel', done); if (area && isArea(area)) send(area); else paint(); };
    screen.addEventListener('pointermove', moved); screen.addEventListener('pointerup', done); screen.addEventListener('pointercancel', done);
  });
  const presets = el('div', 'presets');
  for (const { id, area } of PRESETS) {
    const b = button('preset', '', 'window-switcher.preset', () => send(area)); b.dataset.area = id;
    b.title = tr(`region.${id}`); b.setAttribute('aria-label', b.title); b.append(part(area, 'part own')); presets.append(b);
  }
  picture.append(screen); paint();
  return [
    bar(el('span', 'slot', String(box.slot)), el('span', 't', place.stubborn ? tr('region.stubborn', { app: place.stubborn }) : place.suggested ? tr('region.is_suggested') : box.name)), ...(place.displays.length > 1 ? [choice] : []), picture, presets,
    button('wide', tr('region.here'), 'window-switcher.region-here', () => change({ type: 'region-here', container: place.container })),
    button('wide', tr('region.none'), 'window-switcher.region-none', () => send(null)),
  ];
}
/** A line that can be taken away. */
function rule(text: string, label: string, testid: string, run: () => void): HTMLElement {
  const e = el('div', 'rule'), drop = button('drop', '×', testid, run), t = el('span', 't', text);
  drop.title = label; drop.setAttribute('aria-label', `${label}: ${text}`); t.title = text; e.append(t, drop);
  return e;
}
/** How many windows a container holds, and where the others go. */
function limits(box: Box): Node[] {
  const now = box.capacity ?? 0, over = box.overflow ?? 'stash', numbers = el('div', 'numbers');
  const set = (capacity: number, overflow: 'stash' | 'stack') => { flush(); change({ type: 'limit', container: box.id, capacity: capacity || null, overflow }); };
  for (let n = 0; n < 9; n++) {
    const e = button('number used', n ? String(n) : '∞', 'window-switcher.capacity', () => set(n, over));
    e.classList.toggle('on', n === now); e.setAttribute('aria-pressed', String(n === now));
    if (!n) { e.title = tr('container.any'); e.setAttribute('aria-label', e.title); }
    numbers.append(e);
  }
  const choice = el('div', 'scope');
  for (const way of ['stash', 'stack'] as const) {
    const radio = el('input') as HTMLInputElement, text = el('label', '', tr(`container.over_${way}`)) as HTMLLabelElement;
    Object.assign(radio, { type: 'radio', name: 'over', id: `over-${way}`, checked: way === over, disabled: !now });
    radio.dataset.testid = `window-switcher.over-${way}`; radio.addEventListener('change', () => set(now, way));
    text.htmlFor = radio.id; choice.append(radio, text);
  }
  return [el('div', 'label', tr('container.capacity')), numbers, choice, tickLine(tr('container.main'), 'window-switcher.main', !!box.main, on => { flush(); change({ type: 'main', container: box.id, on }); })];
}
/** Waits for the next shortcut that is pressed. */
let record: ((keys: string) => void) | undefined;
function workspaceForm(v: Show, tab: Tab): Node[] {
  const at = v.tabs.indexOf(tab), name = nameField(tab.name, tr('workspace.name'), 'window-switcher.workspace-name', text => change({ type: 'rename-workspace', workspace: tab.id, name: text }));
  const set = (keys: string | null) => { flush(); change({ type: 'keys', workspace: tab.id, keys }); };
  const keys = el('div', 'scope'), press = button('small', tab.key || tr('workspace.no_keys'), 'window-switcher.workspace-keys', () => { press.textContent = tr('workspace.press'); record = set; });
  if (tab.blocked) { press.classList.add('blocked'); press.title = tr('container.blocked', { key: tab.key }); }
  keys.append(press);
  if (tab.key) { const clear = button('drop', '×', 'window-switcher.workspace-keys-clear', () => set(null)); clear.title = tr('workspace.clear_keys'); clear.setAttribute('aria-label', clear.title); keys.append(clear); }
  const boxes = v.boxes.map(box => {
    const e = el('div', 'scope'), tick = el('input') as HTMLInputElement, text = el('label', 't', box.name) as HTMLLabelElement;
    Object.assign(tick, { type: 'checkbox', id: `in-${box.id}`, checked: tab.containers.includes(box.id) }); tick.dataset.testid = 'window-switcher.member'; tick.dataset.slot = String(box.slot);
    tick.addEventListener('change', () => { flush(); change({ type: 'member', workspace: tab.id, container: box.id }); });
    text.htmlFor = tick.id; e.append(tick, el('span', 'slot', String(box.slot)), text);
    return e;
  });
  const order = el('div', 'pair');
  for (const [by, id, off] of [[-1, 'earlier', at === 0], [1, 'later', at === v.tabs.length - 1]] as const) {
    const e = button('small', tr(`workspace.${id}`), `window-switcher.workspace-${id}`, () => { flush(); change({ type: 'move-workspace', workspace: tab.id, by }); });
    e.disabled = off; order.append(e);
  }
  return [
    bar(name), el('div', 'label', tr('workspace.keys')), keys, el('div', 'label', tr('workspace.boxes')), ...(boxes.length ? boxes : [el('div', 'rule none', tr('workspace.no_boxes'))]), order,
    button('wide', tr('workspace.open_all'), 'window-switcher.open-all', () => { flush(); change({ type: 'open-all', workspace: tab.id }); }),
    button('wide danger', tr('workspace.remove'), 'window-switcher.workspace-remove', () => change({ type: 'remove-workspace', workspace: tab.id })),
  ];
}
/** A new workspace: with what is on screen, or empty. */
function createForm({ create }: Extract<Edit, { create: unknown }>): Node[] {
  const name = el('input', 'name') as HTMLInputElement, make = (save: boolean) => change({ type: 'create', name: name.value.trim() || create.name, save });
  Object.assign(name, { type: 'text', value: create.name, maxLength: NAME_LENGTH }); name.dataset.testid = 'window-switcher.workspace-name'; name.setAttribute('aria-label', tr('workspace.name'));
  name.addEventListener('keydown', event => { if (event.key === 'Enter' && !composing(event) && create.boxes.length) make(true); });
  const boxes = create.boxes.map(box => { const e = el('div', 'rule'); e.append(el('span', 'slot', String(box.slot)), el('span', 't', box.name), ...(box.fresh ? [el('span', 'app', tr('container.free'))] : [])); return e; });
  const save = button('wide primary', tr('workspace.save'), 'window-switcher.workspace-save', () => make(true));
  save.disabled = !create.boxes.length;
  const left = el('div', 'rule none'), text = tr('workspace.left', { apps: create.left.join(', ') }); left.append(el('span', 't', text)); left.title = text;
  return [
    bar(name), el('div', 'label', tr('workspace.holds')), ...(boxes.length ? boxes : [el('div', 'rule none', tr('empty'))]), ...(create.left.length ? [left] : []),
    save, button('wide', tr('workspace.empty_one'), 'window-switcher.workspace-blank', () => make(false)),
  ];
}
function boxForm(v: Show, box: Box): Node[] {
  const name = nameField(box.name, tr('container.name'), 'window-switcher.name', text => change({ type: 'rename', container: box.id, name: text }));
  const numbers = el('div', 'numbers');
  for (const slot of SLOTS) {
    const other = view?.boxes.find(b => b.slot === slot && b.id !== box.id);
    const e = button('number', String(slot), 'window-switcher.number', () => { flush(); if (slot !== box.slot) change({ type: 'renumber', container: box.id, slot }); });
    e.classList.toggle('on', slot === box.slot); e.classList.toggle('used', !!other);
    e.setAttribute('aria-pressed', String(slot === box.slot));
    e.title = other ? tr('container.swap', { name: other.name }) : '';
    numbers.append(e);
  }
  const rules = box.rules.map(({ app, title }, index) => rule(title ? tr('container.rule', { app, title }) : tr('container.all', { app }), tr('container.drop'), 'window-switcher.drop-rule', () => { flush(); change({ type: 'drop-rule', container: box.id, index }); }));
  const keys = key(box);
  return [
    bar(name, ...(keys ? [keys] : [])),
    el('div', 'label', tr('container.number')), numbers,
    el('div', 'label', tr('container.rules')), ...(rules.length ? rules : [el('div', 'rule none', tr('container.no_rules'))]),
    ...(v.tabs.length ? limits(box) : []),
    ...(box.opens === undefined ? [] : [button('wide', box.opens ? tr('target.some', { n: String(box.opens) }) : tr('target.choose'), 'window-switcher.attach', () => { flush(); change({ type: 'attach', container: box.id }); })]),
    ...(v.tools ? [button('wide', tr('region.choose'), 'window-switcher.region', () => { flush(); change({ type: 'edit', region: box.id }); })] : []),
    ...(v.sync ? [button('wide', tr('sync.open'), 'window-switcher.sync', () => { flush(); change({ type: 'sync' }); })] : []),
    button('wide danger', tr('container.remove'), 'window-switcher.remove', () => change({ type: 'remove', container: box.id })),
  ];
}
function form(v: Show, edit: Edit): Node[] | undefined {
  if ('window' in edit) return putForm(v, edit);
  if ('app' in edit) return namesForm(edit);
  if ('create' in edit) return createForm(edit);
  if ('workspace' in edit) { const tab = v.tabs.find(t => t.id === edit.workspace); return tab && workspaceForm(v, tab); }
  if ('region' in edit) return placeForm(v, edit.region);
  const box = v.boxes.find(b => b.id === edit.container);
  return box && boxForm(v, box);
}

function message(title: string, detail = '', action?: { label: string; run: () => Promise<unknown> }): HTMLElement {
  const box = el('div', 'message');
  box.setAttribute('role', 'status'); box.dataset.testid = 'window-switcher.message';
  box.append(el('b', '', title)); if (detail) box.append(el('p', '', detail));
  if (action) {
    const button = el('button', 'primary', action.label) as HTMLButtonElement;
    button.dataset.testid = 'window-switcher.allow';
    button.addEventListener('click', () => { button.disabled = true; void action.run().catch(() => {}).finally(() => { button.disabled = false; }); });
    box.append(button);
  }
  return box;
}
/** One line under the other, of which the keys choose one; otherwise the side panel with all it has. */
const chosen = (v: Show) => v.mode !== 'edge' || !!v.query;
function draw(): void {
  const v = view;
  if (!v) return;
  root.dataset.mode = v.mode; root.dataset.side = v.side; root.classList.toggle('form', !!v.edit); root.classList.toggle('finding', !!v.finding);
  for (const name of ['role', 'aria-label', 'aria-activedescendant']) list.removeAttribute(name);
  field.removeAttribute('aria-activedescendant');
  flush = () => {}; record = undefined;
  const typed = !!field.value;
  field.hidden = !!v.notice || !!v.edit || v.state !== 'ready' || !(typed || v.rows.length);
  // Without the keyboard there is no caret in it either: the letters would go elsewhere.
  if (!writes(v)) field.blur(); else if (!field.hidden) field.focus();
  const content = v.edit && !v.notice ? form(v, v.edit) : undefined;
  if (content) list.replaceChildren(...content);
  else if (v.notice) list.replaceChildren(message(v.notice));
  else if (v.state === 'denied') list.replaceChildren(message(tr('denied.title'), tr('denied.detail'), { label: tr('denied.allow'), run: async () => operations.wait(await windowManagement.request()) }));
  else if (!v.rows.length) list.replaceChildren(message(tr(v.state !== 'ready' ? 'starting' : typed ? 'find.none' : 'empty')));
  else {
    const top = list.scrollTop, side = !chosen(v), parts: Section[] = side ? sections(v.rows, v.boxes, v.tabs) : v.rows.map(r => ({ rows: [r] }));
    if (!side) list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', tr('plugin.name'));
    list.replaceChildren(...(side && v.tabs.length ? [strip(v.tabs)] : []), ...(side && v.tools ? [toolbar(v.tools)] : []), ...(side && v.sync === 'asks' ? [asking()] : []), ...parts.map(part => {
      const { box, place: name, rows } = part;
      const group = el('div', 'group');
      group.setAttribute('role', side ? 'list' : 'presentation');
      if (side) group.setAttribute('aria-label', box?.name ?? (name ? tr(`workspace.${name}`) : rows[0].app));
      if (box && single(part)) { group.append(only(box, rows[0])); return group; }
      if (box) group.append(head(box)); else if (name) group.append(place(name));
      // In a container apps mix: each row says whose it is, unless the one above is of the same app.
      group.append(...rows.map((row, i) => line(row, i === 0 || rows[i - 1].appId !== row.appId)));
      return group;
    }));
    list.scrollTop = top;
    if (!side || v.stays || v.finding) choose(v.selected);
  }
}
function choose(id: string | null): void {
  for (const e of list.querySelectorAll<HTMLElement>('.row')) {
    const on = e.dataset.id === id;
    e.classList.toggle('sel', on);
    // At the side these are lines of lists, not options: the focus itself says which one it is.
    if (view?.stays) { if (on) e.focus(); continue; }
    e.setAttribute('aria-selected', String(on));
    if (on) { e.scrollIntoView({ block: 'nearest' }); (field.hidden || !writes(view!) ? list : field).setAttribute('aria-activedescendant', e.id); }
  }
}
/** Puts the card out of sight at once; the way in is played when the window is really on screen. */
function rewind(): void {
  root.classList.add('still'); card.classList.remove('in'); void card.offsetWidth; root.classList.remove('still');
}
const enter = () => requestAnimationFrame(() => requestAnimationFrame(() => { if (view) card.classList.add('in'); }));

channel.onMessage<FromWorker>(m => {
  switch (m?.type) {
    case 'show': {
      const again = view?.session === m.session;
      view = m;
      if (!again) { rewind(); list.scrollTop = 0; field.value = m.query; held = false; }
      draw(); enter();
      break;
    }
    case 'rows': if (view?.session === m.session) { view = { ...view, rows: m.rows, selected: m.selected, query: m.query, tools: m.tools }; draw(); } break;
    case 'select': if (view?.session === m.session) { view = { ...view, selected: m.selected }; choose(m.selected); } break;
    case 'close':
      if (view?.session !== m.session) break;
      view = undefined;
      if (m.slide) card.classList.remove('in'); else rewind();
      break;
    case 'icons':
      for (const [id, src] of Object.entries(m.icons)) icons.set(id, src);
      if (!view?.edit) draw(); // a form keeps what is typed
      break;
  }
});

card.addEventListener('click', event => {
  const at = (event.target as Element).closest<HTMLElement>('.row, .head');
  if (at?.dataset.id) change({ type: 'pick', id: at.dataset.id });
  else if (at?.dataset.slot) change({ type: 'jump', slot: Number(at.dataset.slot) });
});
root.addEventListener('mouseleave', () => { if (view?.mode === 'edge') send({ type: 'leave', session: view.session }); });
window.addEventListener('contextmenu', event => {
  event.preventDefault();
  (event.target as Element).closest?.('[data-mode=edge] :is(.row, .head, .tab)')?.querySelector<HTMLElement>('.more')?.click();
});
/** What is typed goes to the worker, which answers with what it finds. A word an input method is still at does not. */
const find = () => { if (view) send({ type: 'find', session: view.session, text: field.value }); };
field.addEventListener('input', event => { if (!(event as InputEvent).isComposing) find(); });
field.addEventListener('compositionend', find);
/** From ⌥Tab to a list that stays: a letter or a click on the field does it. ⌥ is still down then (`held`). */
let held = false;
function stay(alt: boolean): void { if (!view) return; view = { ...view, mode: 'list' }; held = alt; root.dataset.mode = 'list'; caret(); }
const writes = (v: Show) => writing(v, held);
function caret(): void { if (!view || view.edit || field.hidden) return; if (writes(view)) field.focus(); else field.blur(); }
/** ⌥ is up. The page may have missed it, so the next key without it says the same. */
function letGo(): void { if (!held) return; held = false; caret(); }
field.addEventListener('pointerdown', event => { if (!view || view.mode === 'list' || view.finding) return; change({ type: 'look' }); if (view.mode === 'switch') stay(event.altKey); });
field.addEventListener('mousedown', event => { if (held) event.preventDefault(); });
window.addEventListener('focus', () => { if (view && writes(view)) caret(); });
window.addEventListener('keydown', event => {
  if (!view) return;
  if (!event.altKey) letGo();
  if (record) {
    event.preventDefault();
    const keys = chordOf(event), done = record;
    if (event.key === 'Escape') draw(); else if (keys) { record = undefined; done(keys); }
    return;
  }
  // The fields of a form have their keys to themselves; Esc goes back to the list.
  if (view.edit) { if (event.key === 'Escape' && !composing(event)) leave(); return; }
  const session = view.session, what = act(event, view.mode === 'switch' || held ? 'switch' : 'list');
  if (what === 'cancel') send({ type: 'cancel', session });
  // Return on the button of a message is the button's.
  else if (what === 'commit') { if (view.rows.length && (!(view.stays || view.finding) || view.selected)) send({ type: 'commit', session }); }
  else if (typeof what === 'object' && 'move' in what) { event.preventDefault(); send({ type: 'move', session, by: what.move }); }
  else if (what && (view.mode !== 'edge' || view.finding) && view.state === 'ready' && !view.notice) {
    event.preventDefault();
    field.value = what === 'erase' ? [...field.value].slice(0, -1).join('') : field.value + what.text;
    if (view.mode === 'switch' && field.value) stay(event.altKey);
    find();
  }
});
window.addEventListener('keyup', event => { if (event.key !== 'Alt') return; letGo(); if (view?.mode === 'switch') send({ type: 'commit', session: view.session }); });
// A click elsewhere: Medeo hides the window, the worker has to know.
window.addEventListener('blur', () => { if (view && (view.mode !== 'edge' || view.edit || view.stays || view.finding)) { flush(); send({ type: 'cancel', session: view.session }); } });

const load = async () => { strings = await i18n.catalog(); document.title = tr('plugin.name'); field.placeholder = tr('find.hint'); field.setAttribute('aria-label', field.placeholder); draw(); };
i18n.onDidChangeLocale(() => void load().catch(() => {}));
void load().catch(() => {}).finally(() => send({ type: 'hello' }));
