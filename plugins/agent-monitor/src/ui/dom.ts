// Tiny XSS-safe DOM builder & localization helper shared between Dashboard and Dynamic Island windows.
import { i18n } from '@one2x/medeo-plugin-sdk';

export type Child = Node | string | number | false | null | undefined;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, unknown> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'className') node.className = String(value);
      else if (key === 'style' && typeof value === 'string') node.setAttribute('style', value);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (key === 'checked' && node instanceof HTMLInputElement) {
        node.checked = Boolean(value);
      } else if (key === 'value' && (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement)) {
        node.value = String(value);
      } else if (key === 'disabled' && 'disabled' in node) {
        (node as HTMLButtonElement).disabled = Boolean(value);
      } else if (value === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  for (const child of children) {
    if (child === false || child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export class Translator {
  private catalog: Record<string, string> = {};

  async load(): Promise<void> {
    this.catalog = await i18n.catalog().catch(() => ({}));
  }

  t(key: string, fallback: string, params?: Record<string, string | number>): string {
    let text = this.catalog[key] ?? fallback;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  }
}

export function shortTime(ts: number | null): string {
  if (!ts) return '--:--:--';
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

export function relativeMinutes(mins: number): string {
  if (mins <= 0) return 'now';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ${mins % 60}m`;
  return `${Math.floor(h / 24)}d`;
}
