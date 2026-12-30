// Draws what the worker sends and reports what the user does. It keeps no state of its own
// beyond the last message, so a reload or a new session starts clean.
import { channel, i18n, operations, windowManagement } from '@one2x/medeo-plugin-sdk';
import { NAME_LENGTH, SLOTS, TITLE_LENGTH } from '../src/containers.ts';
import { sections, type Box, type Row } from '../src/model.ts';
import type { Edit, FromPage, FromWorker, Show } from '../src/protocol.ts';

const send = (message: FromPage) => { void channel.post(message); };
const card = document.getElementById('card')!, root = document.documentElement;
let view: Show | undefined, strings: Record<string, string> = {};
const icons = new Map<string, string>();
const tr = (key: string, values: Record<string, string> = {}) =>
  Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v), strings[key] ?? '');

const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
/** Minimized, hidden, or the number of the display it is on. */
function mark(row: Row): HTMLElement | null {
  const label = row.state ? tr(`state.${row.state}`) : row.screen ? tr('state.screen', { n: String(row.screen) }) : '';
  if (!label) return null;
  const box = el('span', 'mark'), ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 14'); svg.setAttribute('width', '16'); svg.setAttribute('height', '14'); svg.setAttribute('aria-hidden', 'true');
  const add = (tag: string, attrs: Record<string, string>, text = '') => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.textContent = text; svg.append(e); };
  if (row.state === 'minimized') { add('path', { d: 'M3 11.5h10' }); add('path', { d: 'M8 2.5v6M5.4 6 8 8.6 10.6 6' }); }
  else if (row.state === 'hidden') { add('path', { d: 'M1.8 7S4 3 8 3s6.2 4 6.2 4-2.2 4-6.2 4-6.2-4-6.2-4Z' }); add('path', { d: 'M3 12 13 2' }); }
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
  e.setAttribute('role', view?.mode === 'edge' ? 'listitem' : 'option');
  if (view?.stays) e.tabIndex = -1;
  e.classList.toggle('current', row.current); e.classList.toggle('away', row.state !== '');
  e.append(first ? icon(row) : el('span', 'ic'), el('span', 't', row.title));
  if (view?.mode === 'edge') e.append(more('window-switcher.put', tr('container.put'), { window: row.id }));
  if (state) e.append(state);
  if (first && row.app !== row.title) e.append(el('span', 'app', row.app));
  e.title = [...new Set([row.title, row.app, state?.title])].filter(Boolean).join(' · ');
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
/** The dots that come with the pointer at the end of a line. */
function more(testid: string, label: string, what: { window: string } | { container: string }): HTMLElement {
  const e = button('more', '⋯', testid, () => change({ type: 'edit', ...what }));
  e.title = label; e.setAttribute('aria-label', label);
  return e;
}
function key(box: Box): HTMLElement | null {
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
const bar = (...content: Node[]) => {
  const e = el('div', 'bar'), back = button('back', '‹', 'window-switcher.back', () => leave());
  back.title = tr('container.back'); back.setAttribute('aria-label', back.title);
  e.append(back, ...content);
  return e;
};
/** The name being typed goes along, whichever way the form is left. */
let flush = () => {};
const leave = () => { flush(); change({ type: 'edit' }); };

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
    ...(there ? [button('wide', tr('container.out', { name: there.name }), 'window-switcher.out', () => change({ type: 'out', window: window.id }))] : []),
  ];
}
function boxForm(box: Box): Node[] {
  const field = el('input', 'name') as HTMLInputElement;
  Object.assign(field, { type: 'text', value: box.name, maxLength: NAME_LENGTH }); field.dataset.testid = 'window-switcher.name';
  field.setAttribute('aria-label', tr('container.name'));
  let sent = box.name;
  flush = () => { const name = field.value.trim(); if (name && name !== sent) { sent = name; change({ type: 'rename', container: box.id, name }); } };
  field.addEventListener('change', () => flush());
  field.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) leave(); });
  const numbers = el('div', 'numbers');
  for (const slot of SLOTS) {
    const other = view?.boxes.find(b => b.slot === slot && b.id !== box.id);
    const e = button('number', String(slot), 'window-switcher.number', () => { flush(); if (slot !== box.slot) change({ type: 'renumber', container: box.id, slot }); });
    e.classList.toggle('on', slot === box.slot); e.classList.toggle('used', !!other);
    e.setAttribute('aria-pressed', String(slot === box.slot));
    e.title = other ? tr('container.swap', { name: other.name }) : '';
    numbers.append(e);
  }
  const rules = box.rules.map((rule, index) => {
    const e = el('div', 'rule'), text = rule.title ? tr('container.rule', { app: rule.app, title: rule.title }) : tr('container.all', { app: rule.app });
    const drop = button('drop', '×', 'window-switcher.drop-rule', () => { flush(); change({ type: 'drop-rule', container: box.id, index }); });
    drop.title = tr('container.drop'); drop.setAttribute('aria-label', `${drop.title}: ${text}`);
    const t = el('span', 't', text); t.title = text; e.append(t, drop);
    return e;
  });
  const keys = key(box);
  return [
    bar(field, ...(keys ? [keys] : [])),
    el('div', 'label', tr('container.number')), numbers,
    el('div', 'label', tr('container.rules')), ...(rules.length ? rules : [el('div', 'rule none', tr('container.no_rules'))]),
    button('wide danger', tr('container.remove'), 'window-switcher.remove', () => change({ type: 'remove', container: box.id })),
  ];
}
function form(v: Show, edit: Edit): Node[] | undefined {
  if ('window' in edit) return putForm(v, edit);
  const box = v.boxes.find(b => b.id === edit.container);
  return box && boxForm(box);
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
function draw(): void {
  const v = view;
  if (!v) return;
  root.dataset.mode = v.mode; root.dataset.side = v.side; root.classList.toggle('form', !!v.edit);
  for (const name of ['role', 'aria-label', 'aria-activedescendant']) card.removeAttribute(name);
  flush = () => {};
  const content = v.edit && !v.notice ? form(v, v.edit) : undefined;
  if (content) card.replaceChildren(...content);
  else if (v.notice) card.replaceChildren(message(v.notice));
  else if (v.state === 'denied') card.replaceChildren(message(tr('denied.title'), tr('denied.detail'), { label: tr('denied.allow'), run: async () => operations.wait(await windowManagement.request()) }));
  else if (!v.rows.length) card.replaceChildren(message(tr(v.state === 'ready' ? 'empty' : 'starting')));
  else {
    const top = card.scrollTop;
    if (v.mode !== 'edge') card.setAttribute('role', 'listbox');
    card.setAttribute('aria-label', tr('plugin.name'));
    card.replaceChildren(...(v.mode === 'edge' ? sections(v.rows, v.boxes) : v.rows.map(r => ({ rows: [r], box: undefined }))).map(({ box, rows }) => {
      const group = el('div', 'group');
      group.setAttribute('role', v.mode === 'edge' ? 'list' : 'presentation');
      if (v.mode === 'edge') group.setAttribute('aria-label', box?.name ?? rows[0].app);
      if (box) group.append(head(box));
      // In a container apps mix: each row says whose it is, unless the one above is of the same app.
      group.append(...rows.map((row, i) => line(row, i === 0 || rows[i - 1].appId !== row.appId)));
      return group;
    }));
    card.scrollTop = top;
    if (v.mode !== 'edge') choose(v.selected);
    else if (v.stays) choose(v.selected);
  }
}
function choose(id: string | null): void {
  for (const e of card.querySelectorAll<HTMLElement>('.row')) {
    const on = e.dataset.id === id;
    e.classList.toggle('sel', on);
    // At the side these are lines of lists, not options: the focus itself says which one it is.
    if (view?.stays) { if (on) e.focus(); continue; }
    e.setAttribute('aria-selected', String(on));
    if (on) { e.scrollIntoView({ block: 'nearest' }); card.setAttribute('aria-activedescendant', e.id); }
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
      if (!again) { rewind(); card.scrollTop = 0; }
      draw(); enter();
      break;
    }
    case 'rows': if (view?.session === m.session) { view = { ...view, rows: m.rows, selected: m.selected }; draw(); } break;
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
  (event.target as Element).closest?.('[data-mode=edge] :is(.row, .head)')?.querySelector<HTMLElement>('.more')?.click();
});
window.addEventListener('keydown', event => {
  if (!view) return;
  // The fields of a form have their keys to themselves; Esc goes back to the list.
  if (view.edit) { if (event.key === 'Escape' && !event.isComposing) leave(); return; }
  const session = view.session, by = event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey) ? 1 : event.key === 'ArrowUp' || event.key === 'Tab' ? -1 : 0;
  if (by) { event.preventDefault(); send({ type: 'move', session, by }); }
  else if (event.key === 'Escape') send({ type: 'cancel', session });
  // Return on the button of a message is the button's.
  else if (event.key === 'Enter' && view.rows.length && (!view.stays || view.selected)) send({ type: 'commit', session });
});
window.addEventListener('keyup', event => { if (event.key === 'Alt' && view?.mode === 'switch') send({ type: 'commit', session: view.session }); });
// A click elsewhere: Medeo hides the window, the worker has to know.
window.addEventListener('blur', () => { if (view && (view.mode !== 'edge' || view.edit || view.stays)) { flush(); send({ type: 'cancel', session: view.session }); } });

const load = async () => { strings = await i18n.catalog(); document.title = tr('plugin.name'); draw(); };
i18n.onDidChangeLocale(() => void load().catch(() => {}));
void load().catch(() => {}).finally(() => send({ type: 'hello' }));
