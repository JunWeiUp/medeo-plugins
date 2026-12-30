// Draws what the worker sends and reports what the user does. It keeps no state of its own
// beyond the last message, so a reload or a new session starts clean.
import { channel, i18n, operations, windowManagement } from '@one2x/medeo-plugin-sdk';
import { grouped, type Row } from '../src/model.ts';
import type { FromPage, FromWorker, Show } from '../src/protocol.ts';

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
  e.setAttribute('role', 'option');
  e.classList.toggle('current', row.current); e.classList.toggle('away', row.state !== '');
  e.append(first ? icon(row) : el('span', 'ic'), el('span', 't', row.title));
  if (state) e.append(state);
  if (first && row.app !== row.title) e.append(el('span', 'app', row.app));
  e.title = [...new Set([row.title, row.app, state?.title])].filter(Boolean).join(' · ');
  e.setAttribute('aria-label', e.title);
  return e;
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
  root.dataset.mode = v.mode; root.dataset.side = v.side;
  card.removeAttribute('role');
  if (v.notice) card.replaceChildren(message(v.notice));
  else if (v.state === 'denied') card.replaceChildren(message(tr('denied.title'), tr('denied.detail'), { label: tr('denied.allow'), run: async () => operations.wait(await windowManagement.request()) }));
  else if (!v.rows.length) card.replaceChildren(message(tr(v.state === 'ready' ? 'empty' : 'starting')));
  else {
    const top = card.scrollTop;
    card.setAttribute('role', 'listbox'); card.setAttribute('aria-label', tr('plugin.name'));
    card.replaceChildren(...(v.mode === 'edge' ? grouped(v.rows) : v.rows.map(r => [r])).map(rows => {
      const group = el('div', 'group');
      group.setAttribute('role', v.mode === 'edge' ? 'group' : 'presentation');
      if (v.mode === 'edge') group.setAttribute('aria-label', rows[0].app);
      group.append(...rows.map((row, i) => line(row, i === 0)));
      return group;
    }));
    card.scrollTop = top;
    choose(v.selected);
  }
}
function choose(id: string | null): void {
  for (const e of card.querySelectorAll<HTMLElement>('.row')) {
    const on = e.dataset.id === id;
    e.classList.toggle('sel', on); e.setAttribute('aria-selected', String(on));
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
      draw();
      break;
  }
});

card.addEventListener('click', event => {
  const row = (event.target as Element).closest<HTMLElement>('.row');
  if (row?.dataset.id && view) send({ type: 'pick', session: view.session, id: row.dataset.id });
});
root.addEventListener('mouseleave', () => { if (view?.mode === 'edge') send({ type: 'leave', session: view.session }); });
window.addEventListener('contextmenu', event => event.preventDefault());
window.addEventListener('keydown', event => {
  if (!view) return;
  const session = view.session, by = event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey) ? 1 : event.key === 'ArrowUp' || event.key === 'Tab' ? -1 : 0;
  if (by) { event.preventDefault(); send({ type: 'move', session, by }); }
  else if (event.key === 'Escape') send({ type: 'cancel', session });
  // Return on the button of a message is the button's.
  else if (event.key === 'Enter' && view.rows.length) send({ type: 'commit', session });
});
window.addEventListener('keyup', event => { if (event.key === 'Alt' && view?.mode === 'switch') send({ type: 'commit', session: view.session }); });
// A click elsewhere: Medeo hides the window, the worker has to know.
window.addEventListener('blur', () => { if (view && view.mode !== 'edge') send({ type: 'cancel', session: view.session }); });

const load = async () => { strings = await i18n.catalog(); document.title = tr('plugin.name'); draw(); };
i18n.onDidChangeLocale(() => void load().catch(() => {}));
void load().catch(() => {}).finally(() => send({ type: 'hello' }));
