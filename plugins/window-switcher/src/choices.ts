// What was chosen the last time the same letters were typed. It stays on this computer, and has no title in it: only
// a print (a salted hash) that the same title gives again.
import type { DesktopWindow } from '@one2x/medeo-plugin-sdk';
import { identify } from './apps.ts';
import { fold, isObject } from './text.ts';

export interface Choice { text: string; app: string; print: string }
export interface Choices { version: 2; salt: string; /** The last one first. */ choices: Choice[]; [more: string]: unknown }
export const NONE: Choices = { version: 2, salt: '', choices: [] };
const MAX = 120, TEXT = 40;

const plain = (text: string) => [...fold(text).replace(/\s+/g, ' ')].slice(0, TEXT).join('');
export function parse(value: Record<string, unknown>): Choices | undefined {
  if (!Array.isArray(value.choices) || typeof value.salt !== 'string') return undefined;
  const choices = value.choices.filter((c): c is Choice => isObject(c) && [c.text, c.app, c.print].every(v => typeof v === 'string' && v));
  return { ...value, version: 2, salt: value.salt, choices: choices.slice(0, MAX) };
}
export function remember(all: Choices, text: string, appId: string, print: string): Choices {
  const typed = plain(text);
  return typed ? { ...all, choices: [{ text: typed, app: identify(appId).key, print }, ...all.choices.filter(c => c.text !== typed)].slice(0, MAX) } : all;
}
/** Which of the windows found was meant the last time: the one chosen since Medeo started (`here`), else the one with its
 * title, else the first of its app. */
export function recall<T extends Pick<DesktopWindow, 'id' | 'title' | 'application_id'>>(all: Choices, text: string, found: T[], printOf: (title: string) => string | undefined, here?: string): string | undefined {
  if (here && found.some(w => w.id === here)) return here;
  const choice = all.choices.find(c => c.text === plain(text));
  const same = choice ? found.filter(w => identify(w.application_id).key === choice.app) : [];
  return (same.find(w => printOf(w.title) === choice!.print) ?? same[0])?.id;
}
/** The window that `recall` names comes first. */
export const lead = <T extends { id: string }>(found: T[], id: string | undefined): T[] =>
  id === undefined ? found : [...found.filter(w => w.id === id), ...found.filter(w => w.id !== id)];
export async function printed(salt: string, title: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}\0${title}`)));
  return [...bytes.slice(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export const typed = plain;
