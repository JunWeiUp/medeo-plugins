// The texts, in the user's language: asked for once, and then there without waiting. For the worker and for the pages.
import { i18n } from '@one2x/medeo-plugin-sdk';

/** Around a part that is to stand out, such as letters to type. No title has these characters (src/data/titles.ts). */
const OPEN = '\ue000', CLOSE = '\ue001';
export const strong = (text: string) => OPEN + text + CLOSE;
export const pieces = (text: string): { text: string; strong: boolean }[] => text.split(OPEN).flatMap((part, i) => {
  if (i === 0) return [{ text: part, strong: false }];
  const end = part.indexOf(CLOSE);
  return end < 0 ? [{ text: part, strong: false }] : [{ text: part.slice(0, end), strong: true }, { text: part.slice(end + 1), strong: false }];
}).filter(p => p.text);
export const plain = (text: string) => text.replaceAll(OPEN, '').replaceAll(CLOSE, '');

export type Values = Record<string, string | number>;
/** `key.one` where there is one and `n` is 1: English has another word then. */
export function format(strings: Record<string, string>, key: string, values: Values = {}): string {
  const text = (values.n === 1 && strings[`${key}.one`]) || strings[key] || '';
  return Object.entries(values).reduce((all, [name, value]) => all.replaceAll(`{${name}}`, String(value)), text);
}
export function texts() {
  let strings: Record<string, string> = {}, locale = 'en';
  return {
    tr: (key: string, values?: Values) => format(strings, key, values),
    locale: () => locale,
    /** In two steps, so that the texts are there even where the language cannot be told. */
    async load(): Promise<void> {
      strings = await i18n.catalog();
      const state = await i18n.state().catch(() => undefined);
      locale = state?.catalog_locale ?? state?.locale ?? 'en';
    },
    onChange: (then: () => void) => i18n.onDidChangeLocale(then),
  };
}
export type Texts = ReturnType<typeof texts>;
