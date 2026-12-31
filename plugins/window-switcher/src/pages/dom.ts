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
/** Text with the parts that stand out. */
export const rich = (text: string): (Node | string)[] => pieces(text).map(p => p.strong ? el('b', {}, p.text) : p.text);
export const send = (message: object): void => { void channel.post(message).catch(() => {}); };
