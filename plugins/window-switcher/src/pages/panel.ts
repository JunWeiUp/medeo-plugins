// The page of the panel in the middle. It draws what the worker sends. With a field it has the keyboard, and says what is typed and
// which keys choose; without one Medeo tells the worker of the keys, and this only shows what became of them.
import { channel } from '@one2x/medeo-plugin-sdk';
import { texts } from '../i18n.ts';
import type { Deed, FromPanel, PanelView, RowView, ToAll, ToPanel } from '../messages.ts';
import { button, el, iconOf, icons, send, steady } from './dom.ts';

const n = Number(document.documentElement.dataset.n), me = `panel-${n}`, t = texts(), tr = t.tr;
const card = document.getElementById('panel')!, field = el('input', { class: 'field', testid: 'find' }), head = el('div', { class: 'head' }), list = el('div', { class: 'list', role: 'listbox', testid: 'results' }), foot = el('footer', { class: 'foot' });
field.type = 'text'; field.autocomplete = 'off'; field.spellcheck = false; field.maxLength = 200;
card.append(head, field, list, foot);
type Said = FromPanel extends infer M ? M extends FromPanel ? Omit<M, 'from' | 'n'> : never : never;
const tell = (m: Said) => send({ from: 'panel', n, ...m });
let view: PanelView | undefined;

function rowOf(row: RowView, i: number): HTMLElement {
  const v = view!, tail = row.taught ? tr('find.taught') : row.count !== undefined ? tr('find.windows', { n: row.count }) : row.state === 'away' && row.place ? row.place : row.state ? tr(`state.${row.state}`) : '';
  const e = el('div', { class: 'row', role: 'option', testid: 'result' }, row.count !== undefined ? el('span', { class: 'ic many' }) : iconOf(row.icon), el('span', { class: 't' }, el('b', {}, row.name), row.title && ` ${row.title}`), tail && el('span', { class: row.taught ? 'tail taught' : 'tail' }, tail));
  e.id = `r-${i}`; e.dataset.id = row.id; if (row.state) e.dataset.state = row.state;
  e.classList.toggle('dim', !!row.state && row.state !== 'bare'); e.classList.toggle('sel', i === v.at); e.setAttribute('aria-selected', String(i === v.at));
  e.setAttribute('aria-label', [row.name, row.title, tail].filter(Boolean).join(' '));
  return e;
}
/** The chosen row, in view, and the bar that grows while W, Q, M or H is held. */
function mark(scroll = true): void {
  const v = view;
  if (!v) return;
  for (const [i, row] of [...list.querySelectorAll<HTMLElement>('.row')].entries()) {
    const on = i === v.at;
    row.classList.toggle('sel', on); row.classList.toggle('holding', on && !!v.holding); row.setAttribute('aria-selected', String(on));
    if (on && scroll) row.scrollIntoView({ block: 'nearest' });
  }
  if (v.rows.length) { list.setAttribute('aria-activedescendant', `r-${v.at}`); field.setAttribute('aria-activedescendant', `r-${v.at}`); }
}
const mod = (key: string) => view!.system === 'mac' ? `⌘${key}` : `Ctrl+${key}`;
function footer(v: PanelView): (HTMLElement | undefined)[] {
  const hint = (key: string) => el('span', {}, tr(`keys.${key}`)), deed = (d: Deed, key: string) => v.deeds.includes(d) ? button(`${key} ${tr(`deed.${d}`)}`, `deed-${d}`, () => tell({ type: 'do', deed: d }), 'deed') : undefined;
  if (v.sure) return [el('div', { class: 'line sure', role: 'alert', testid: 'sure' }, tr(`sure.${v.sure.deed}`, { name: v.sure.name, n: v.sure.count }))];
  if (v.field) return [el('div', { class: 'line' }, hint('choose'), hint('enter'), ...[deed('close', mod('W')), deed('quit', mod('Q'))].filter(d => !!d), hint('escape'))];
  if (v.kind === 'hold') return [el('div', { class: 'line' }, hint('release'), hint('choose'), hint('cancel'))];
  if (v.query) return [el('div', { class: 'line' }, hint('choose'), hint('enter'), hint('escape'))];
  const held = (['close', 'quit', 'minimize', 'hide'] as const).flatMap(d => { const b = deed(d, { close: 'W', quit: 'Q', minimize: 'M', hide: 'H' }[d]); return b ? [b] : []; });
  return [el('div', { class: 'line' }, hint(v.kind === 'app' ? 'next.app' : 'next'), hint('type')), held.length ? el('div', { class: 'line' }, el('span', {}, tr('keys.hold')), ...held) : undefined];
}
function draw(): void {
  const v = view;
  if (!v) return;
  const title = v.kind === 'app' ? tr('panel.app', { app: v.name ?? '' }) : v.kind === 'custom' ? tr('panel.custom', { name: v.name ?? '', only: v.only ?? '' }) : tr('panel.switch');
  field.hidden = !v.field; head.hidden = v.field;
  head.replaceChildren(v.query || v.kind === 'hold' ? el('span', { class: 'typed', testid: 'typed' }, v.query) : title); head.classList.toggle('query', !!v.query || v.kind === 'hold');
  field.placeholder = tr('find.hint'); field.setAttribute('aria-label', tr('find.label'));
  // Not while a word is being put together, and not over what was typed since.
  if (v.field && !composing && field.value !== v.query && (!said || v.query === said)) field.value = v.query;
  list.replaceChildren(...v.rows.length ? v.rows.map(rowOf) : [el('p', { class: 'empty', testid: 'none' }, tr('find.none'))]);
  list.setAttribute('aria-label', v.field ? tr('find.label') : title);
  foot.replaceChildren(...footer(v).filter(f => !!f));
  mark();
  take();
}
const redraw = steady(draw);
let composing = false, said = '';
const typed = () => { said = field.value; tell({ type: 'query', text: field.value }); };
field.addEventListener('compositionstart', () => { composing = true; });
field.addEventListener('compositionend', () => { composing = false; typed(); });
field.addEventListener('input', () => { if (!composing) typed(); });
document.addEventListener('keydown', e => {
  const v = view;
  // Return and Esc of an input method are its own.
  if (!v || e.isComposing || composing || e.keyCode === 229) return;
  const command = v.system === 'mac' ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey, deed = command && !e.altKey && !e.shiftKey ? ({ KeyW: 'close', KeyQ: 'quit', KeyM: 'minimize', KeyH: 'hide' } as Record<string, Deed>)[e.code] : undefined;
  const step = e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey) || (e.ctrlKey && e.code === 'KeyN') ? 1 : e.key === 'ArrowUp' || e.key === 'Tab' || (e.ctrlKey && e.code === 'KeyP') ? -1 : 0;
  if (deed) { e.preventDefault(); if (!e.repeat) tell({ type: 'do', deed }); } else if (step) { e.preventDefault(); if (e.key !== 'Tab' || !e.repeat) tell({ type: 'step', by: step }); } else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) tell({ type: 'commit' }); } else if (e.key === 'Escape') { e.preventDefault(); tell({ type: 'cancel' }); }
});
list.addEventListener('mousedown', e => e.preventDefault()); // the field keeps the keyboard
list.addEventListener('click', e => { const row = (e.target as HTMLElement).closest<HTMLElement>('.row'); if (row) tell({ type: 'pick', id: row.dataset.id! }); });
// The window is larger than its card: what is beside it is not the panel.
document.addEventListener('mousedown', e => { if (!card.contains(e.target as Node)) tell({ type: 'cancel' }); });
// What is not to be seen cannot have the keyboard: the card is shown before its field asks for it.
const take = () => { if (view?.field && document.activeElement !== field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); } };
window.addEventListener('focus', take);
window.addEventListener('blur', () => { if (view?.field) tell({ type: 'blur' }); });
document.addEventListener('contextmenu', e => e.preventDefault());

channel.onMessage<ToPanel | ToAll>(m => {
  if (m?.to === 'all') { if (m.type === 'icons') { for (const [id, src] of Object.entries(m.icons)) icons.set(id, src); redraw(); } return; }
  if (m?.to !== me) return;
  if (m.type === 'draw') { const next = view?.n !== m.view.n; if (next) { said = ''; composing = false; field.value = ''; } view = m.view; card.classList.add('in'); if (next) draw(); else redraw(); }
  else if (m.type === 'at') { if (view?.n === m.n) { const { holding: _, ...rest } = view; view = { ...rest, at: m.at, ...(m.holding ? { holding: m.holding } : {}) }; mark(); } }
  else { view = undefined; card.classList.remove('in'); list.replaceChildren(); field.value = ''; }
});
t.onChange(() => void t.load().then(draw).catch(() => {}));
void t.load().catch(() => {}).finally(() => tell({ type: 'hello' }));
