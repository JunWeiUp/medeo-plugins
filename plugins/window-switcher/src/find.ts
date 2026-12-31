// Finding a window by a few letters (PRD, table 3-3). The same windows and the same letters always give the same order: how recently
// a window was used never counts. Plain functions.
import { FORGIVE_LETTERS } from './defaults.ts';
import { isHan, letters } from './pinyin.ts';
import { fold } from './text.ts';

/** What a row can be found by: each of its texts, such as `Chrome Docs` and, for the other name of the app, `谷歌浏览器 Docs`. */
export interface Findable { name: string; title: string; /** Other names of the app. */ also?: readonly string[] }
/** Lower is better. Between two of these the PRD's table decides, within one the finer steps. */
export const RANK = { taught: 0, start: 10, run: 11, skip: 12, word: 20, inside: 30, scattered: 40, typo: 50 } as const;

/** A text cut into what one types: every character with the letters it goes by, and whether a word begins there. */
interface Shape { text: string; at: string[]; starts: number[]; /** Where the title begins, among `starts`. */ second: number }
const shapes = new Map<string, Shape>();
const WORD = /[\p{L}\p{N}]/u, UPPER = /\p{Lu}/u, DIGIT = /\p{N}/u;
/** `VS`, `SSOT`: read letter by letter. A longer one, such as README, is a word. */
const ACRONYM = 4;
function shape(name: string, title: string): Shape {
  const key = `${name}\0${title}`, had = shapes.get(key);
  if (had) return had;
  const source = [...`${name} ${title}`.normalize('NFKC')], at: string[] = [], starts: number[] = [], border = [...name.normalize('NFKC')].length + 1;
  let second = -1, text = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i], before = source[i - 1] ?? ' ', word = WORD.test(c);
    let begins = word && (!WORD.test(before) || isHan(c) || isHan(before) || DIGIT.test(c) !== DIGIT.test(before));
    if (word && !begins && UPPER.test(c)) {
      if (!UPPER.test(before)) begins = true; // camelCase
      else {
        let from = i, to = i;
        while (UPPER.test(source[from - 1] ?? '')) from--;
        while (UPPER.test(source[to + 1] ?? '')) to++;
        begins = to - from + 1 <= ACRONYM;
      }
    }
    if (i >= border && second < 0 && begins) second = starts.length;
    // One character may become several (ß) or none (an accent): each keeps its place.
    for (const [n, f] of [...(fold(c) || (word ? '' : ' '))].entries()) { if (begins && n === 0) starts.push(at.length); at.push(isHan(f) ? f + letters(f) : f); text += f; }
  }
  const made = { text, at, starts, second };
  if (shapes.size > 4000) shapes.clear();
  shapes.set(key, made);
  return made;
}
/** The first letters of its words as one would type them: `dxzt` for 对象状态. */
export const initialsOf = (text: string): string => { const { at, starts } = shape('', text); return starts.map(i => [...at[i]].find(c => /[a-z0-9]/.test(c)) ?? '').join(''); };
const goes = (s: Shape, i: number, letter: string) => s.at[i] !== undefined && s.at[i].includes(letter);

/** Its letters, one after the other, among the first letters of the words. */
function initials(s: Shape, q: string[]): number | undefined {
  const run = (from: number) => q.every((letter, i) => s.starts[from + i] !== undefined && goes(s, s.starts[from + i], letter));
  const heads = s.second > 0 ? [0, s.second] : [0];
  if (heads.some(run)) return RANK.start;
  if (q.length < 2) return undefined;
  for (let from = 1; from + q.length <= s.starts.length; from++) if (run(from)) return RANK.run;
  // Words may be left out, but not the first one: `vm` is VS Code — medeo.
  const skip = (from: number) => { let i = from; if (!goes(s, s.starts[i], q[0])) return false; for (const letter of q.slice(1)) { do i++; while (i < s.starts.length && !goes(s, s.starts[i], letter)); if (i >= s.starts.length) return false; } return true; };
  return heads.some(from => s.starts[from] !== undefined && skip(from)) ? RANK.skip : undefined;
}
/** At most one letter other, too many, missing, or changed with its neighbour. */
function nearly(typed: string, word: string): boolean {
  if (Math.abs(typed.length - word.length) > 1) return false;
  let i = 0;
  while (i < typed.length && typed[i] === word[i]) i++;
  const rest = (a: number, b: number) => typed.slice(i + a) === word.slice(i + b);
  return rest(1, 1) || rest(1, 0) || rest(0, 1) || (typed[i] === word[i + 1] && typed[i + 1] === word[i] && rest(2, 2));
}
function score(s: Shape, typed: string): number | undefined {
  const q = [...typed], first = initials(s, q);
  if (first !== undefined) return first;
  if (s.starts.some(i => s.text.startsWith(typed, [...s.text].slice(0, i).join('').length))) return RANK.word;
  if (s.text.includes(typed)) return RANK.inside;
  let i = 0;
  for (const c of s.text) if (c === q[i]) i++;
  if (i === q.length) return RANK.scattered;
  // A slip at the very first letter is rare, and forgiving it would find almost anything.
  if (q.length >= FORGIVE_LETTERS && s.starts.some(from => goes(s, from, q[0]) && [q.length - 1, q.length, q.length + 1].some(n => nearly(typed, [...s.text].slice(from, from + n).join(''))))) return RANK.typo;
  return undefined;
}
/** How well it fits what was typed; undefined: not at all. Words apart from each other all have to fit, and the worst counts. */
export function rank(row: Findable, query: string): number | undefined {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return undefined;
  let best: number | undefined;
  for (const name of [row.name, ...row.also ?? []]) {
    const s = shape(name, row.title), each = words.map(w => score(s, w)), all = each.includes(undefined) ? undefined : Math.max(...each as number[]);
    const joined = words.length > 1 ? initials(s, [...words.join('')]) : undefined;
    for (const r of [all, joined]) if (r !== undefined && (best === undefined || r < best)) best = r;
  }
  return best;
}
const collator = new Intl.Collator('zh-u-co-pinyin', { numeric: true, sensitivity: 'base' });
/** As in a dictionary: Latin letters, then Chinese by pinyin. The same in every language, so that a device in another one agrees. */
export const compare = (a: string, b: string): number => Number(isHan([...a][0] ?? '')) - Number(isHan([...b][0] ?? '')) || collator.compare(a, b);
/** The rows that fit, the best first; between equals by the name of the app, then the title, then as they were given.
 * `taught`: the one the user chose for these letters, first whatever its title is by now. */
export function find<T extends Findable>(rows: readonly T[], query: string, taught?: T): T[] {
  return rows.map((row, i) => ({ row, i, rank: row === taught ? RANK.taught : rank(row, query) }))
    .filter((f): f is typeof f & { rank: number } => f.rank !== undefined)
    .sort((a, b) => a.rank - b.rank || compare(a.row.name, b.row.name) || compare(a.row.title, b.row.title) || a.i - b.i).map(f => f.row);
}
/** Apps to choose from: first by the name the user sees, then by their other names. One that only has the letters somewhere is left out,
 * unless there is nothing better. */
export function findApps<T extends Findable>(apps: readonly T[], query: string): T[] {
  const OTHER = 100, fits = apps.flatMap(app => { const own = rank({ name: app.name, title: '' }, query), any = own ?? rank(app, query); return any === undefined ? [] : [{ app, at: own ?? any + OTHER, loose: any >= RANK.scattered }]; });
  const good = fits.filter(f => !f.loose);
  return (good.length ? good : fits).sort((a, b) => a.at - b.at || compare(a.app.name, b.app.name)).map(f => f.app);
}
/** Letters as they are remembered: small, without spaces. */
export const typed = (query: string) => fold(query).replace(/\s+/g, '');
