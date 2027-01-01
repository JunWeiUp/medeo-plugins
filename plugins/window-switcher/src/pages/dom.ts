// What all pages need: elements, texts, and messages from and to the worker.
import { channel } from '@one2x/medeo-plugin-sdk';
import { pieces } from '../i18n.ts';

type Attributes = Partial<Record<'class' | 'id' | 'role' | 'title' | 'testid' | 'label', string>>;
/** Every control has a stable id for tests; the words on it are for people only. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, { testid, label, ...attributes }: Attributes = {}, ...children: (Node | string | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) if (value) e.setAttribute(name, value);
  if (testid) e.dataset.testid = `window-switcher.${testid}`;
  if (label) e.setAttribute('aria-label', label);
  e.append(...children.filter((c): c is Node | string => c !== undefined && c !== false && c !== ''));
  return e;
}
export function button(text: string, testid: string, run: (event: MouseEvent) => void, cls = ''): HTMLButtonElement {
  const e = el('button', { class: cls, testid }, text);
  e.type = 'button'; e.addEventListener('click', run);
  return e;
}
/** Longer than this nobody presses for a click. */
const PRESS_MS = 1200;
/** Draws at once, but not between pressing and letting go: what was pressed would be another element by then, and the click lost. */
export function steady(draw: () => void): () => void {
  let down: ReturnType<typeof setTimeout> | undefined, late = false;
  // The click comes right after the pointer was let go.
  const up = () => { clearTimeout(down); down = undefined; setTimeout(() => { if (late && !down) { late = false; draw(); } }, 0); };
  // A list that opens has the pointer to itself.
  window.addEventListener('pointerdown', e => { if (e.target instanceof HTMLSelectElement) return; clearTimeout(down); down = setTimeout(up, PRESS_MS); }, true);
  for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, e => { if (down && (type !== 'blur' || e.target === window)) up(); }, true);
  // It was let go outside.
  window.addEventListener('pointermove', e => { if (down && !e.buttons) up(); }, true);
  return () => { if (down) late = true; else draw(); };
}
/** Text with the parts that stand out. */
export const rich = (text: string): (Node | string)[] => pieces(text).map(p => p.strong ? el('b', {}, p.text) : p.text);
export const send = (message: object): void => { void channel.post(message).catch(() => {}); };

// ---------------------------------------------------------------- what the sidebar and the panel have in common
/** The texts, icons and rows of a page that lists windows. */
export const icons = new Map<string, string>();
/** `letter`: what is drawn for an app that has no icon here, as it is not installed. */
export function iconOf(id: string, letter = ''): HTMLElement {
  const src = icons.get(id), box = el('span', { class: src ? 'ic' : 'ic none' }, !src && [...letter][0]?.toUpperCase());
  if (src) { const img = el('img'); img.src = src; img.alt = ''; img.draggable = false; box.append(img); }
  return box;
}
/** Two strokes that say "opens a menu", as One2X draws it. */
export function chevron(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 10 10'); svg.setAttribute('class', 'chevron'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', 'M2.5 4 5 6.5 7.5 4'); svg.append(path);
  return svg;
}
