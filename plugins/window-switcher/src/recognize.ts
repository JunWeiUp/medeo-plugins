// Which window is which after an app or Medeo was started again: their ids are new then. Plain functions over plain data.
//
// A few clear rules, in this order, and no points: the same id, the same document, the same title, the only window. Each
// holds only where both sides have exactly one such window. Where none does the window is not touched.
//
// Nothing here can be read back: titles are salted hashes, and Medeo itself gives a document only as one.
import type { WindowFrame } from '@one2x/medeo-plugin-sdk';
import { fold, isObject } from './text.ts';

/** What is remembered of a window. */
export interface Mark {
  id: string;
  /** Its id in the last run of Medeo. */
  win: string;
  app: string;
  /** Empty where another window of the app had the same: it told nothing then, and must not tell anything later. */
  doc: string; title: string;
  /** It was the only window of its app. */
  only: boolean;
  /** It was there when it was last seen: neither closed while its app ran on, nor out of date. */
  open: boolean;
  seen: number; closed?: number;
  /** The container the user put it into by hand; `null`: into none. */
  pin?: string | null;
  /** Where it was before anything was arranged, and where it was put. */
  before?: WindowFrame; at?: WindowFrame;
}
/** A window as it is now. `how`: `back` with its app or with Medeo, `new` while the app ran. */
export interface Face { id: string; app: string; doc: string; title: string; standard: boolean; how: 'back' | 'new' }

/** What of a title is likely to be the same tomorrow. */
export function stem(title: string, names: string[]): string {
  const plain = fold(title).replace(/^(?:\(\d+\+?\)|\[\d+\+?\]|[●•*])\s*/u, '').replace(/\s*[●•*]$/u, ''), own = names.map(fold);
  const parts = plain.split(/\s+[-–—|·]\s+/).filter(part => part && !own.includes(part));
  return parts.join(' - ') || plain;
}

/** Pairs of window and mark. A window it does not return is not recognized. `faces`: the windows to recognize; `taken`: marks of
 * windows that are known; `standard`: how many windows each app has by now, dialogs aside. */
export function match(marks: Mark[], faces: Face[], { taken = new Set(), standard }: { taken?: ReadonlySet<string>; standard?: ReadonlyMap<string, number> } = {}): Map<string, string> {
  const found = new Map<string, string>(), free = new Set(marks.filter(m => !taken.has(m.id)));
  const left = () => faces.filter(f => !found.has(f.id));
  const pair = (face: Face, mark: Mark) => { found.set(face.id, mark.id); free.delete(mark); };
  for (const face of faces) {
    const mark = [...free].find(m => m.win === face.id && m.app === face.app);
    if (mark) pair(face, mark);
  }
  /** Exactly one of each. Those that were open count first; one closed long ago only where none of them is left. */
  const once = (fits: (m: Mark, f: Face) => boolean, may: (f: Face) => boolean) => {
    for (const open of [true, false]) {
      const pairs: [Face, Mark][] = [];
      for (const face of left()) {
        if (!may(face)) continue;
        const known = [...free].filter(m => m.app === face.app && m.open === open && fits(m, face));
        if (known.length !== 1 || left().filter(f => f.app === face.app && fits(known[0], f)).length !== 1) continue;
        // It may as well be one that was open and had nothing to tell it by: the older one must not win for want of others.
        if (!open && [...free].some(m => m.app === face.app && m.open)) continue;
        pairs.push([face, known[0]]);
      }
      for (const [face, mark] of pairs) pair(face, mark);
    }
  };
  const other = (m: Mark, f: Face) => !!m.doc && !!f.doc && m.doc !== f.doc;
  once((m, f) => !!m.doc && m.doc === f.doc, () => true);
  once((m, f) => !!m.title && m.title === f.title && !other(m, f), f => f.how === 'back');
  for (const face of left()) {
    if (face.how !== 'back' || !face.standard) continue;
    const count = standard?.get(face.app) ?? faces.filter(f => f.app === face.app && f.standard).length, known = marks.filter(m => m.app === face.app && m.open);
    if (count === 1 && known.length === 1 && known[0].only && free.has(known[0])) pair(face, known[0]);
  }
  return found;
}

// ---------------------------------------------------------------- on disk
export const MAX_MARKS = 300, PARTS = 8;
const DAYS = 30 * 86400_000;
export interface Part { version: 2; salt: string; windows: Mark[]; [more: string]: unknown }
export const EMPTY: Part = { version: 2, salt: '', windows: [] };
export const key = (part: number) => `windows.${part}`;
const isFrame = (f: unknown): f is WindowFrame => isObject(f) && [f.x, f.y, f.width, f.height].every(Number.isFinite);
/** Undefined for what this version did not write: it is left alone then. */
export function parse(value: Record<string, unknown>): Part | undefined {
  if (!Array.isArray(value.windows) || typeof value.salt !== 'string') return undefined;
  const windows: Mark[] = [];
  for (const m of value.windows) {
    if (!isObject(m) || !['id', 'win', 'app', 'doc', 'title'].every(k => typeof m[k] === 'string') || !m.id || !m.app || typeof m.seen !== 'number') continue;
    const { pin, before, at, closed, ...rest } = m;
    windows.push({
      ...rest, only: m.only === true, open: m.open === true, ...(typeof closed === 'number' ? { closed } : {}),
      ...(typeof pin === 'string' || pin === null ? { pin } : {}), ...(isFrame(before) ? { before } : {}), ...(isFrame(at) ? { at } : {}),
    } as Mark);
  }
  return { ...value, version: 2, salt: value.salt, windows };
}
/** Which part a mark is in: always the same one, so that a change writes only that. */
export function partOf(id: string): number {
  let sum = 0;
  for (const letter of id) sum = (sum * 31 + letter.codePointAt(0)!) >>> 0;
  return sum % PARTS;
}
export const split = (marks: Mark[], salt: string): Part[] => Array.from({ length: PARTS }, (_, part) => ({ version: 2, salt, windows: marks.filter(m => partOf(m.id) === part) }));
/** A part with another salt says nothing any more. */
export function join(parts: Part[]): { salt: string; marks: Mark[] } {
  const salt = parts.find(p => p.salt && p.windows.length)?.salt ?? parts.find(p => p.salt)?.salt ?? '';
  return { salt, marks: parts.flatMap(p => p.salt === salt ? p.windows : []) };
}
export const prune = (marks: Mark[], now: number): Mark[] => marks.filter(m => m.seen > now - DAYS).sort((a, b) => b.seen - a.seen).slice(0, MAX_MARKS);
