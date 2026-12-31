// What a title says. Titles stay on this computer: nothing in here goes anywhere but onto the screen and into `WindowBinding`.
import type { TitleRule } from './catalog.ts';
import { plain } from '../i18n.ts';
import { fold, tidy } from '../text.ts';
import type { Qualifier } from './types.ts';

/** `(3) Inbox`, `[2] Chat`: how many are unread, as far as the app says so in its title. */
const COUNT = /^(?:\((\d{1,4})\+?\)|\[(\d{1,4})\+?\])\s*/u, CHANGED = /^[●•*]\s*|\s*[●•*]$/gu, SEAM = /\s+[-–—|·]\s+/;
export const unread = (title: string): number | undefined => { const found = COUNT.exec(title.trim()); return found ? Number(found[1] ?? found[2]) || undefined : undefined; };
const saved = (part: string) => part.replace(CHANGED, '').trim(), bare = (title: string) => saved(title.trim().replace(COUNT, ''));
/** The app's own name, alone or with a version: `Obsidian v1.8.4`. */
const isName = (part: string, names: readonly string[]) => { const text = fold(part).replace(/\s+v?\d[\d.]*$/, ''); return names.some(name => fold(name) === text || fold(name) === fold(part)); };

/** The title without the name of its app at the end, which the row says anyway, and without the count of unread. */
export function shown(title: string, names: readonly string[]): string {
  let text = title.trim().replace(COUNT, '');
  for (;;) {
    const seams = [...text.matchAll(/\s+[-–—|·]\s+/g)], last = seams.at(-1);
    if (!last || !isName(text.slice(last.index + last[0].length), names)) break;
    text = text.slice(0, last.index);
  }
  return isName(text, names) ? '' : plain(text).trim();
}
/** What of a title is likely to be the same tomorrow, to compare it by. */
export function stem(title: string, names: readonly string[]): string {
  const plain = fold(bare(title)), parts = plain.split(SEAM).map(saved).filter(part => part && !isName(part, names));
  return parts.join(' - ') || plain;
}
/** The project, account or document in a title, where the catalog says how the app writes it. */
export function qualifierOf(title: string, names: readonly string[], rule: TitleRule | undefined): Qualifier | undefined {
  if (!rule) return undefined;
  const parts = bare(title).split(rule.split).map(saved).filter(part => part && !isName(part, names));
  if (parts.length < (rule.least ?? 1)) return undefined;
  for (const kind of ['project', 'account', 'document'] as const) {
    const text = rule[kind] === undefined ? '' : tidy(parts[rule[kind]], 200);
    if (text) return { kind, text };
  }
  return undefined;
}
export const sameQualifier = (a: Qualifier | undefined, b: Qualifier | undefined) => !!a && !!b && a.kind === b.kind && fold(a.text) === fold(b.text);
