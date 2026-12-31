// The page of the dialog. Each kind of dialog is drawn by itself; what they share is the card, its title, and that Esc closes it.
import { channel } from '@one2x/medeo-plugin-sdk';
import { texts } from '../i18n.ts';
import type { FromSheet, SheetView, ToAll, ToSheet } from '../messages.ts';
import { button, el, icons, send, steady } from './dom.ts';
import { choose } from './choose.ts';
import { layout } from './layout.ts';

const card = document.getElementById('sheet')!, t = texts(), tr = t.tr;
type Said = FromSheet extends infer M ? M extends FromSheet ? Omit<M, 'from'> : never : never;
export const tell = (m: Said) => send({ from: 'sheet', ...m });
export type View<K extends SheetView['kind']> = Extract<SheetView, { kind: K }>;
let view: SheetView | undefined;

/** The tint of a group, by its place among the others. */
export const tint = (i: number) => `t${i % 6 + 1}`;
const title = (text: string) => { document.title = text; card.setAttribute('aria-label', text); return el('header', {}, el('span', { class: 't' }, text)); };

// ---------------------------------------------------------------- "Save as Workspace" (WF-3)
function save(v: View<'save'>): void {
  const field = (id: string, label: string, value: string) => { const e = el('input', { testid: id, label }); e.type = 'text'; e.value = value; e.maxLength = 40; e.autocomplete = 'off'; e.spellcheck = false; return e; };
  const name = field('save-name', tr('form.name'), v.name), names = v.groups.map((g, i) => field(`save-group-${i + 1}`, tr('save.group'), g.name));
  const done = () => tell({ type: 'save', name: name.value, names: names.map(n => n.value) }), saves = button(tr('form.save'), 'save', done, 'primary');
  for (const e of [name, ...names]) e.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); done(); } });
  card.replaceChildren(title(tr('save.title')), el('div', { class: 'body' },
    el('label', { class: 'name' }, el('span', {}, tr('form.name')), name),
    el('div', { class: 'groups' }, ...v.groups.map((g, i) => el('div', { class: `group ${tint(i)}`, testid: 'save-group' }, names[i], el('span', {}, [g.where, g.apps].filter(Boolean).join(' · '))))),
    el('p', { class: 'note' }, tr('save.hint') + (v.left.length ? tr('save.left', { apps: v.left.join(t.locale().startsWith('zh') ? '」「' : ', ') }) : '')),
    el('div', { class: 'actions' }, saves, button(tr('form.cancel'), 'cancel', () => tell({ type: 'cancel' })))));
  // It is there with its name, and typing replaces it (R21, SM32).
  name.focus(); name.select();
}

// ---------------------------------------------------------------- the card
const plan = layout({ tr, locale: t.locale, tint, title, tell, measure, card }), chooser = choose({ tr, title, tell, measure, card });
const draws: { [K in SheetView['kind']]: (v: View<K>) => void } = { save, layout: v => plan.draw(v), choose: v => chooser.draw(v) };
function draw(): void {
  if (!view) return;
  if (view.kind !== 'layout') plan.forget();
  if (view.kind !== 'choose') chooser.forget();
  card.className = view.kind;
  (draws[view.kind] as (v: SheetView) => void)(view);
  measure();
}
/** The window is as high as the card would like to be. */
export function measure(): void { const body = card.querySelector('.body'); if (body) tell({ type: 'size', height: Math.ceil(card.getBoundingClientRect().height + body.scrollHeight - body.clientHeight) }); }
const redraw = steady(draw);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); tell({ type: 'cancel' }); } });
document.addEventListener('contextmenu', e => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); });
channel.onMessage<ToSheet | ToAll>(m => {
  if (m?.to === 'all') { if (m.type === 'icons') for (const [id, src] of Object.entries(m.icons)) icons.set(id, src); return; }
  if (m?.to === 'sheet') { view = m.view; redraw(); }
});
void t.load().catch(() => {}).finally(() => tell({ type: 'hello' }));
