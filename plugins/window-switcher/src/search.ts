// Finding a window by a few letters. Plain functions, tested as such.
import type { DesktopWindow } from '@one2x/medeo-plugin-sdk';
import { BUILT_IN, type Book } from './apps.ts';
import { fold } from './text.ts';

type Known = Pick<DesktopWindow, 'title' | 'application' | 'application_id'>;
/** Windows matching every word of `query` in their title or app name: best match first, then most recent. */
export function search<T extends Known>(windows: T[], query: string, book: Book = BUILT_IN): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return windows;
  const others = new Map<string, string[]>();
  const names = (w: T) => others.get(w.application_id) ?? others.set(w.application_id, book.names({ app: w.application, ids: [w.application_id] }).map(fold)).get(w.application_id)!;
  return windows
    .map((window, recent) => ({ window, recent, score: words.reduce((sum, word) => sum && add(sum, match(word, window, names(window))), 1) }))
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score || a.recent - b.recent)
    .map(r => r.window);
}
const add = (sum: number, score: number) => score ? sum + score : 0;
/** Its app by the initials, then by the start of its name, then the title. The other names of the app (`Visual Studio
 * Code` where macOS says `Code`) count a little less than the one the user sees. */
function match(word: string, window: Known, others: string[]): number {
  const app = fold(window.application);
  return Math.max(rate(word, app, 5), rate(word, fold(window.title), 0), ...[app, ...others].map(name => short(word, name)), ...others.map(name => known(word, name)));
}
const initials = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => w[0]).join('');
function short(word: string, name: string): number {
  const letters = initials(name);
  return word.length < 2 || letters.length < 2 ? 0 : letters === word ? 110 : letters.startsWith(word) ? 102 : 0;
}
function known(word: string, name: string): number {
  if (name.startsWith(word) || (word.length > 1 && name.replace(/[^\p{L}\p{N}]+/gu, '').startsWith(word))) return 95;
  return name.includes(word) ? 45 : 0;
}
/** Start of the text, start of a word, anywhere, then the letters in order. Wherever it fits best counts: the `t` of `Beta Test` is
 * the one of `Test`. */
function rate(word: string, text: string, bonus: number): number {
  const first = text.indexOf(word), begins = (at: number) => !/[\p{L}\p{N}]/u.test(text[at - 1]) || /[^\x00-\x7f]/.test(word);
  if (first === 0) return 100 + bonus;
  for (let at = first; at > 0; at = text.indexOf(word, at + 1)) if (begins(at)) return 80 + bonus;
  if (first > 0) return 40 + bonus;
  if (word.length < 2) return 0;
  if (initials(text).includes(word)) return 60 + bonus;
  let from = 0;
  for (const letter of word) { from = text.indexOf(letter, from) + 1; if (!from) return 0; }
  return word.length >= 3 ? 10 + bonus : 0;
}
