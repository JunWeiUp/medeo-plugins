// Switches, fields and rows of the settings: what all its pages are made of. `data-f` names a control, so that it has the focus again once
// the page was drawn anew.
import { button, el, iconOf } from './dom.ts';

export const name = <E extends HTMLElement>(e: E, id: string): E => { e.dataset.f = id; return e; };
export const actions = (...all: (HTMLElement | undefined | false)[]) => el('div', { class: 'actions' }, ...all.filter((e): e is HTMLElement => !!e));
export function toggle(on: boolean, id: string, label: string, run: (on: boolean) => void, off = false): HTMLElement {
  const e = name(button('', id, () => { const next = e.getAttribute('aria-checked') !== 'true'; e.setAttribute('aria-checked', String(next)); run(next); }, 'switch'), id);
  e.setAttribute('role', 'switch'); e.setAttribute('aria-checked', String(on)); e.setAttribute('aria-label', label); e.disabled = off;
  return e;
}
export const small = (text: string, id: string, run: () => void, cls = '') => name(button(text, id, run, `small ${cls}`), id);
export const row = (title: Node | string, detail: string | (Node | string)[], ...controls: (HTMLElement | undefined | false)[]) => el('div', { class: 'set' }, el('div', { class: 'what' }, el('span', {}, title), ...(typeof detail === 'string' ? detail ? [el('small', {}, detail)] : [] : detail.map(d => el('small', {}, d)))), ...controls.filter((e): e is HTMLElement => !!e));
export function pick(id: string, label: string, value: string, options: [string, string][], run: (value: string) => void): HTMLElement {
  const e = name(el('select', { testid: id, label }, ...options.map(([v, text]) => { const o = el('option', {}, text); o.value = v; o.selected = v === value; return o; })), id);
  e.addEventListener('change', () => run(e.value));
  return e;
}
/** An app by its icon and its name. */
export const app = (icon: string, text: Node | string) => el('span', { class: 'app' }, iconOf(icon), el('span', { class: 't' }, text));
export const rows = (...all: (Node | false | undefined)[]) => all.filter((e): e is Node => !!e);
export const field = (label: string, ...inside: (Node | string)[]) => el('div', { class: 'field' }, el('span', {}, label), el('span', { class: 'inside' }, ...inside));
/** `done`: Return; `cancel`: Esc. Both of an input method are its own. */
export function input(id: string, label: string, value: string, hint: string, changed: (text: string) => void, done: () => void, cancel: () => void): HTMLInputElement {
  const e = name(el('input', { testid: id, label }), id);
  e.type = 'text'; e.value = value; e.placeholder = hint; e.autocomplete = 'off'; e.spellcheck = false; e.maxLength = 120;
  e.addEventListener('input', () => changed(e.value));
  e.addEventListener('keydown', event => { if (event.isComposing || event.keyCode === 229) return; if (event.key === 'Enter') { event.preventDefault(); done(); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); } });
  return e;
}
