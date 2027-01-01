// Letters the user taught (B13): the next time they lead to that window first, also after a restart and whatever its title is by then.
// Plain functions; the words themselves go to the user's other devices, the title of the window does not.
import { LIMITS } from './data/parse.ts';
import type { LearnedAbbreviation } from './data/types.ts';
import { LEARN_LETTERS } from './defaults.ts';
import { typed } from './find.ts';
import type { Row } from './rows.ts';

/** The row these letters mean. One that was taught on another device is told by its app, where that has only one window here.
 * `known`: this computer has seen that window, so if it is not there now, no other one is meant. */
export function meant<T extends Pick<Row, 'app' | 'binding'>>(rows: readonly T[], query: string, learned: readonly LearnedAbbreviation[], known: (window: string) => boolean): T | undefined {
  const text = typed(query), one = text ? learned.find(l => l.text === text) : undefined;
  if (!one) return undefined;
  const own = rows.filter(r => r.app === one.app), exact = one.window ? own.find(r => r.binding === one.window) : undefined;
  return exact ?? (own.length === 1 && !(one.window && known(one.window)) ? own[0] : undefined);
}
export const canLearn = (query: string) => { const n = [...typed(query)].length; return n > 0 && n <= LEARN_LETTERS; };
/** The latest wins. The oldest go when there are too many. */
export const teach = (learned: readonly LearnedAbbreviation[], query: string, app: string, window: string | undefined, at: number): LearnedAbbreviation[] =>
  [...learned.filter(l => l.text !== typed(query)), { text: typed(query), app, ...(window ? { window } : {}), at }].sort((a, b) => a.at - b.at).slice(-LIMITS.learned);
/** The shortest letters that find this window first, for the hint after the first switch (WF-1): initials of its title or its app. */
export function letters(row: Pick<Row, 'id' | 'name' | 'title'>, first: (query: string) => string | undefined, initials: (text: string) => string): string | undefined {
  const title = initials(row.title), app = initials(row.name), tries = [title.slice(0, 2), app.slice(0, 1) + title.slice(0, 1), app.slice(0, 2), title.slice(0, 3), app.slice(0, 1) + title.slice(0, 2), app.slice(0, 3)];
  return tries.find(t => t.length > 1 && first(t) === row.id);
}
