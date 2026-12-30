// Containers: nine numbered places that windows go into by themselves. Plain functions over plain data.
//
// `Container` is what a second computer would need to do the same, and nothing else: no window ids, no
// positions, no title the user did not type. What only means something here is a `Pin`, and is never stored.
import type { DesktopWindow } from '@one2x/medeo-plugin-sdk';
import { BUILT_IN, type Book } from './apps.ts';
import { fold, isObject, tidy } from './text.ts';

/** Windows a container takes: those of an app, or of them the ones whose title contains `title`. */
export interface Rule {
  /** The app's name. It is what matches where the app has an id we have not seen: on the other system, and
   * on Windows on another computer, where the id of a program depends on where it is installed. */
  app: string;
  ids: string[];
  title?: string;
}
export interface Container {
  id: string;
  /** 1 to 9, the number on its key. It is the container's own: removing another one does not change it. */
  slot: number;
  name: string;
  rules: Rule[];
}
export interface Stored { version: 1; containers: Container[] }
/** The place for windows that are set aside. It is no container: it has no number and takes nothing by itself. */
export const STASH = 'stash';
/** One window the user put somewhere by hand; `container` null: into none. The app guards against an id given out twice. */
export interface Pin { app: string; container: string | null }
export type Pins = ReadonlyMap<string, Pin>;

export const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const NAME_LENGTH = 40, TITLE_LENGTH = 120;
const MAX_RULES = 24, MAX_IDS = 16;

/** What was stored, without anything that makes no sense: one broken entry must not cost the others. */
export function parse(value: unknown): Container[] {
  const list = isObject(value) && Array.isArray(value.containers) ? value.containers : [];
  const slots = new Set<number>(), ids = new Set<string>(), out: Container[] = [];
  for (const entry of list) {
    if (!isObject(entry) || typeof entry.id !== 'string' || !entry.id || ids.has(entry.id)) continue;
    const slot = entry.slot as number, name = tidy(entry.name, NAME_LENGTH);
    if (!(SLOTS as readonly number[]).includes(slot) || slots.has(slot) || !name) continue;
    const rules: Rule[] = [];
    for (const rule of Array.isArray(entry.rules) ? entry.rules : []) {
      if (!isObject(rule)) continue;
      const app = tidy(rule.app, TITLE_LENGTH), title = tidy(rule.title, TITLE_LENGTH);
      const known = Array.isArray(rule.ids) ? rule.ids.filter((id): id is string => typeof id === 'string' && !!id).slice(0, MAX_IDS) : [];
      if (app || known.length) rules.push({ app, ids: known, ...(title ? { title } : {}) });
    }
    slots.add(slot); ids.add(entry.id);
    out.push({ id: entry.id, slot, name, rules: rules.slice(0, MAX_RULES) });
  }
  return bySlot(out);
}
export const stored = (containers: Container[]): Stored => ({ version: 1, containers });
const bySlot = (containers: Container[]) => [...containers].sort((a, b) => a.slot - b.slot);

// ---------------------------------------------------------------- which window goes where
type Known = Pick<DesktopWindow, 'id' | 'title' | 'application' | 'application_id'>;
const ofApp = (rule: Rule, window: Known) => rule.ids.includes(window.application_id) || (!!rule.app && fold(rule.app) === fold(window.application));
const refOf = (window: Known) => ({ app: window.application, ids: [window.application_id] });
/** Its app by name or id, or the same app as the other system knows it. */
const meant = (rule: Rule, window: Known, book: Book) => ofApp(rule, window) || book.same(rule, refOf(window));
const takes = (rule: Rule, window: Known, book: Book) => meant(rule, window, book) && (!rule.title || fold(window.title).includes(fold(rule.title)));
/** The container asks for this app, whatever the title. */
export const asksFor = (container: Container, window: Known, book: Book = BUILT_IN) => container.rules.some(rule => meant(rule, window, book));

interface Match { container: Container; rule: Rule }
/** The rule a window goes by. One that names a title says more than one for the whole app, a longer title more
 * than a shorter one; then the app itself more than its like on the other system; between equals the lower number wins. */
function matching(window: Known, containers: Container[], book: Book): Match | undefined {
  let best: Match | undefined, most = -1;
  for (const container of bySlot(containers)) for (const rule of container.rules) {
    const says = (rule.title?.length ?? 0) * 2 + (ofApp(rule, window) ? 1 : 0);
    if (says > most && takes(rule, window, book)) { best = { container, rule }; most = says; }
  }
  return best;
}
/** The container a window is in. It is never in two. */
export function containerOf(window: Known, containers: Container[], pins: Pins, book: Book = BUILT_IN): Container | undefined {
  const pin = pins.get(window.id);
  if (pin && pin.app === window.application_id) {
    if (pin.container === null || pin.container === STASH) return undefined;
    const put = containers.find(c => c.id === pin.container);
    if (put) return put;
  }
  return matching(window, containers, book)?.container;
}
/** Where the number leads: the container's most recent window; from inside it, on to the one used longest ago, so that
 * pressing again goes through all of them. Undefined where there is nothing to switch to. */
export function target<T extends Known & Pick<DesktopWindow, 'focused'>>(windows: T[], container: Container, containers: Container[], pins: Pins): T | undefined {
  return next(windows.filter(w => containerOf(w, containers, pins)?.id === container.id));
}
/** The same among the windows that are in the container. */
export function next<T extends Pick<DesktopWindow, 'focused'>>(members: T[]): T | undefined {
  return members.some(w => w.focused) ? members.filter(w => !w.focused).at(-1) : members[0];
}

/** An installed app, as Medeo lists it. `application_id`: the id its windows go by, where that is another one. */
export interface Installed { id: string; title: string; bundle_id: string; application_id?: string }
/** What to open for a container without a window: the app of its first rule that has no window at all. One that has some is
 * left alone, as opening it would not bring the window the rule asks for. `app` is missing where it is not installed;
 * undefined: nothing to open. */
export function toOpen(container: Container, windows: Known[], installed: Installed[], book: Book = BUILT_IN): { name: string; app?: Installed } | undefined {
  let missing: { name: string } | undefined;
  for (const rule of container.rules) {
    if (windows.some(w => meant(rule, w, book))) continue;
    const app = installed.find(a => rule.ids.includes(a.bundle_id) || (!!a.application_id && rule.ids.includes(a.application_id)))
      ?? installed.find(a => !!rule.app && fold(a.title) === fold(rule.app))
      ?? installed.find(a => book.same(rule, { app: a.title, ids: [a.application_id ?? a.bundle_id].filter(Boolean) }));
    if (app) return { name: rule.app || app.title, app };
    missing ??= { name: rule.app };
  }
  return missing;
}

/** What to open where something is attached to the container: the first of its apps that is installed, whether or not it has
 * windows, as what is attached brings the one that is wanted. */
export function first(container: Container, installed: Installed[], book: Book = BUILT_IN): { name: string; app?: Installed } | undefined {
  for (const rule of container.rules) { const found = toOpen({ ...container, rules: [rule] }, [], installed, book); if (found?.app) return found; }
  return container.rules.length ? { name: container.rules[0].app } : undefined;
}

// ---------------------------------------------------------------- changes the user makes
export interface Change { containers: Container[]; pins: Pins }
export const sameRule = (a: Rule, b: Rule, book: Book) => fold(a.title ?? '') === fold(b.title ?? '') && (fold(a.app) === fold(b.app) || a.ids.some(id => b.ids.includes(id)) || book.same(a, b));

/** Puts a window into the container with this number, which is made when there is none, and has the container take its
 * like from now on: every window of the app, or with `title` those whose title contains it. */
export function put(state: Change, window: Known, slot: number, title: string | undefined, newId: () => string, book: Book = BUILT_IN): Change {
  const text = tidy(title, TITLE_LENGTH);
  const rule: Rule = { app: window.application, ids: [window.application_id], ...(text ? { title: text } : {}) };
  const there = state.containers.find(c => c.slot === slot);
  const goal = there ?? { id: newId(), slot, name: tidy(text || window.application, NAME_LENGTH) || String(slot), rules: [] };
  // The same windows cannot go to two places: the last word counts.
  const others = state.containers.filter(c => c !== there).map(c => ({ ...c, rules: c.rules.filter(r => !sameRule(r, rule, book)) }));
  const had = goal.rules.find(r => sameRule(r, rule, book));
  const merged = had ? { ...had, ids: [...new Set([...had.ids, ...rule.ids])].slice(-MAX_IDS) } : rule;
  const rules = [...goal.rules.filter(r => r !== had), merged].slice(-MAX_RULES);
  // "Every window of the app" includes those that were moved one by one before.
  const pins = new Map([...state.pins].filter(([id, pin]) => id !== window.id && (text || pin.app !== window.application_id)));
  return { containers: bySlot([...others, { ...goal, rules }]), pins: pins.set(window.id, { app: window.application_id, container: goal.id }) };
}
/** Takes a window out. The rule that brought it goes too when it brings no other window now: otherwise the window would
 * be back the next time it opens. A rule that others are there by stays, and only this window is let out. */
export function takeOut(state: Change, window: Known, windows: Known[], book: Book = BUILT_IN): Change {
  // Set aside by hand: back to where it goes by itself.
  if (state.pins.get(window.id)?.container === STASH) return { ...state, pins: new Map([...state.pins].filter(([id]) => id !== window.id)) };
  const container = containerOf(window, state.containers, state.pins, book);
  if (!container) return state;
  const others = windows.filter(w => w.id !== window.id && containerOf(w, state.containers, state.pins, book)?.id === container.id);
  const idle = (rule: Rule) => takes(rule, window, book) && !others.some(w => takes(rule, w, book));
  return {
    containers: state.containers.map(c => c === container ? { ...c, rules: c.rules.filter(r => !idle(r)) } : c),
    pins: new Map(state.pins).set(window.id, { app: window.application_id, container: null }),
  };
}
const change = (state: Change, id: string, make: (c: Container) => Container): Change =>
  ({ ...state, containers: bySlot(state.containers.map(c => c.id === id ? make(c) : c)) });
export function rename(state: Change, id: string, name: string): Change {
  const text = tidy(name, NAME_LENGTH);
  return text ? change(state, id, c => ({ ...c, name: text })) : state;
}
/** Gives a container another number; one that already has it takes the old one. */
export function renumber(state: Change, id: string, slot: number): Change {
  const from = state.containers.find(c => c.id === id)?.slot;
  if (!from || !(SLOTS as readonly number[]).includes(slot)) return state;
  return { ...state, containers: bySlot(state.containers.map(c => c.id === id ? { ...c, slot } : c.slot === slot ? { ...c, slot: from } : c)) };
}
export const dropRule = (state: Change, id: string, index: number): Change =>
  change(state, id, c => ({ ...c, rules: c.rules.filter((_, i) => i !== index) }));
export function remove(state: Change, id: string): Change {
  return { containers: state.containers.filter(c => c.id !== id), pins: new Map([...state.pins].filter(([, pin]) => pin.container !== id)) };
}

/** The part of a title that tells this window from the others of its app and is likely to stay: of `worker.ts —
 * medeo-plugins — Visual Studio Code` the project. A suggestion; the user sees it and can change it. */
export function lasting(window: Known): string {
  const parts = window.title.split(/\s+[-–—|·]\s+/).map(p => p.trim()).filter(p => /\p{L}/u.test(p) && fold(p) !== fold(window.application));
  return tidy(parts.at(-1) ?? window.title, TITLE_LENGTH);
}

// ---------------------------------------------------------------- the keys
export type Numbers = 'auto' | 'control' | 'alt' | 'control_alt' | 'off';
/** `Control+1` as the platform writes it and as the user reads it; undefined when the numbers are off. On Windows
 * Ctrl+1 is how browsers and editors change tabs, and a global key would take it from all of them. */
export function chord(numbers: Numbers, windows: boolean, slot: number): { keys: string; label: string } | undefined {
  const use = numbers === 'auto' ? (windows ? 'alt' : 'control') : numbers;
  if (use === 'off') return undefined;
  const parts = use === 'control' ? ['Control'] : use === 'alt' ? ['Alt'] : ['Control', 'Alt'];
  const label = windows ? [...parts.map(p => p === 'Control' ? 'Ctrl' : p), slot].join('+') : parts.map(p => p === 'Control' ? '⌃' : '⌥').join('') + slot;
  return { keys: [...parts, slot].join('+'), label };
}
