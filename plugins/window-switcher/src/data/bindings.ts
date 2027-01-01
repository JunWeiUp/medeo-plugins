// Which window is which: after it was closed and opened again, after its app, Medeo or the computer was started again. The ids Medeo
// gives are new then; a `WindowBinding` stays. Every window on the lists has one: the order of the sidebar, the letters somebody learned
// and the place of a window all hang on it.
//
// A few clear rules, in this order, and no points: the same id, the same document, the same project (or account), the same title, the
// only window. Each holds only where both sides have exactly one such window. Where none does, the window is a new one, and where it
// may be one that was put somewhere it is `unsure` and not moved (R6).
import type { DesktopWindow } from '@one2x/medeo-plugin-sdk';
import type { System, WindowBinding, Place } from './types.ts';
import { identify, type Book } from './catalog.ts';
import { same } from '../text.ts';
import { qualifierOf, sameQualifier, stem } from './titles.ts';

export type Window = DesktopWindow & { parked?: boolean; role?: string; document_key?: string; class_name?: string };
export const MOST = 400;
const DAYS = 90 * 86400_000;
/** How long a title has to stay the same before it counts; how long an app may take to open its windows again, and a window to
 * get its title. */
export const SETTLE = 1000, ARRIVE = 15_000, LATE = 60_000;
/** Within what time the windows of an app that quits disappear, and how long that takes where it asks for each whether to save it. */
export const QUIT = 5000, ASKING = 60_000;
const DAY = 86400_000;

// ---------------------------------------------------------------- the rules
/** A window as it is now. `how`: `back` with its app or with Medeo, `new` while the app ran. `print`: what 0.3.0 would have stored of its title. */
export interface Face { id: string; app: string; key: string; doc: string; qualifier?: WindowBinding['qualifier']; title: string; standard: boolean; how: 'back' | 'new'; print?: string }
const tells = (b: WindowBinding, what: string) => b.tells.includes(what);
/** Its title, to compare: as `Face.title` or, from 0.3.0, as `Face.print`. */
export type Titles = (b: WindowBinding) => string;
/** Pairs of window and binding. A window it does not return is not recognized. `taken`: bindings of windows that are known; `standard`: how
 * many windows each app has by now, dialogs aside. */
export function match(bindings: readonly WindowBinding[], faces: readonly Face[], titleOf: Titles, { taken = new Set(), standard }: { taken?: ReadonlySet<string>; standard?: ReadonlyMap<string, number> } = {}): Map<string, string> {
  const found = new Map<string, string>(), free = new Set(bindings.filter(b => !taken.has(b.id)));
  const left = () => faces.filter(f => !found.has(f.id)), pair = (f: Face, b: WindowBinding) => { found.set(f.id, b.id); free.delete(b); };
  const ofApp = (b: WindowBinding, f: Face) => b.app ? b.app === f.app : b.print?.app === f.key;
  for (const f of faces) { const b = [...free].find(o => o.osWindow === f.id && ofApp(o, f)); if (b) pair(f, b); }
  /** Exactly one of each. Those that were open count first; one the user closed only where none of them is left. */
  const once = (fits: (b: WindowBinding, f: Face) => boolean, may: (f: Face) => boolean = () => true, closed = true) => {
    for (const open of closed ? [true, false] : [true]) {
      const pairs: [Face, WindowBinding][] = [];
      for (const f of left()) {
        if (!may(f)) continue;
        const known = [...free].filter(b => ofApp(b, f) && (b.closed === undefined) === open && fits(b, f));
        if (known.length !== 1 || left().filter(o => o.app === f.app && fits(known[0], o)).length !== 1) continue;
        // It may as well be one that was open and had nothing to tell it by: the older one must not win for want of others.
        if (!open && [...free].some(b => ofApp(b, f) && b.closed === undefined)) continue;
        pairs.push([f, known[0]]);
      }
      for (const [f, b] of pairs) pair(f, b);
    }
  };
  /** Their titles say that these are two: another project, account or document. */
  const apart = (b: WindowBinding, f: Face) => !!b.qualifier && !!f.qualifier && b.qualifier.kind === f.qualifier.kind && !sameQualifier(b.qualifier, f.qualifier);
  /** Which file it shows. For an editor that is the one in front just now, so a project says more. */
  const otherFile = (b: WindowBinding, f: Face) => !b.print && (b.documentKey ?? '') !== f.doc;
  /** By its looks it would be this one. */
  const alike = (b: WindowBinding, f: Face) => (!!f.doc && b.documentKey === f.doc) || sameQualifier(b.qualifier, f.qualifier) || (titleOf(b) !== '' && titleOf(b) === (b.print ? f.print : f.title));
  once((b, f) => tells(b, 'd') && b.documentKey === f.doc && !apart(b, f));
  // A project or an account that is opened again is the same one. A document only told by its name need not be: the next `Document1` is another.
  once((b, f) => tells(b, 'q') && sameQualifier(b.qualifier, f.qualifier) && (f.qualifier?.kind !== 'document' || (b.closed === undefined && !otherFile(b, f))), f => f.how === 'back' || f.qualifier?.kind !== 'document');
  // The next `New Tab` is not the one the user closed some time ago: a title alone says something only about those that were still open.
  once((b, f) => tells(b, 't') && titleOf(b) !== '' && titleOf(b) === (b.print ? f.print : f.title) && !apart(b, f) && !otherFile(b, f), f => f.how === 'back', false);
  for (const f of left()) {
    if (f.how !== 'back' || !f.standard) continue;
    const count = standard?.get(f.app) ?? faces.filter(o => o.app === f.app && o.standard).length, known = bindings.filter(b => ofApp(b, f) && b.closed === undefined);
    if (count === 1 && known.length === 1 && tells(known[0], 'o') && free.has(known[0]) && !apart(known[0], f) && !bindings.some(b => b !== known[0] && ofApp(b, f) && alike(b, f))) pair(f, known[0]);
  }
  return found;
}
const latest = (a: WindowBinding, b: WindowBinding) => b.seen - a.seen, byUser = (b: WindowBinding) => Number(b.stash !== undefined || Object.values(b.places).some(p => p.by !== 'rule'));
/** What stays where there is no room for all of them: what the user has put somewhere, or aside, before what the rules did, and the one seen last before
 * the others. */
export const dearest = (a: WindowBinding, b: WindowBinding) => byUser(b) - byUser(a) || latest(a, b);
export const prune = (all: readonly WindowBinding[], now: number): WindowBinding[] => all.filter(b => b.seen > now - DAYS).sort(dearest).slice(0, MOST).sort(latest);

// ---------------------------------------------------------------- over time
export interface Ports {
  now(): number; id(): string; system: System; book(): Book;
  /** A salted hash, as 0.3.0 kept it. */
  print(text: string, salt: string): Promise<string>;
  /** The workspace that is shown. */
  workspace(): string | null;
  /** The container a window goes to by the rules; `null`: none. */
  rule(window: Window): string | null;
  exists(container: string): boolean;
  /** Look at the windows again after this many milliseconds, whether or not something changed. */
  later(ms: number): void;
  /** Something is to be stored; `soon` what the user did, the rest has time. */
  changed(soon: boolean): void;
}
interface Live {
  app: string; text: string; first: number; since: number;
  /** `back` with its app or with Medeo, `new` while the app ran, `known`: it was there before anything was looked after. */
  how: 'back' | 'new' | 'known';
  /** Nothing more to do about its place. */
  done: boolean;
  binding?: string;
}
export function recognizer(ports: Ports, start: readonly WindowBinding[]) {
  let all = prune(start, ports.now()), begun = false, counts = new Map<string, number>();
  const live = new Map<string, Live>(), unsure = new Set<string>(), arriving = new Map<string, number>(), prints = new Map<string, string>(), stems = new Map<string, string>();
  /** Windows somebody did something to before they were looked at, such as one put aside as soon as it was there: they have a binding already. */
  const early = new Map<string, string>();
  /** When the last window of an app came while it ran, or when all this began: until then it was not about to quit. */
  const opened = new Map<string, number>();
  let since = 0;
  /** How the windows looked the last time, and those that have gone since: a window whose twin was closed a moment ago has not
   * become one of a kind. Its app may be about to quit. */
  interface Look { id: string; app: string; stem: string; doc: string; qualifier?: WindowBinding['qualifier']; standard: boolean }
  let looked = new Map<string, Look>(), gone: (Look & { at: number })[] = [];
  const byId = (id: string | undefined) => id === undefined ? undefined : all.find(b => b.id === id), of = (window: string) => byId(live.get(window)?.binding ?? early.get(window));
  const seenAs = (w: Window) => `${w.title}\0${w.document_key ?? ''}`, names = (w: Window, app: string) => ports.book().names(app, w.application);
  /** A window to work in; `isStandard`: one for which being the only one of its app says something. */
  const isReal = (w: Window) => w.role !== 'dialog', isStandard = (w: Window) => isReal(w) && !ports.book().traits(w.application_id).exact;
  function edit(b: WindowBinding, more: Partial<WindowBinding>, soon = false): WindowBinding {
    const next = { ...b, ...more };
    for (const key of ['closed', 'before', 'at', 'print', 'qualifier', 'documentKey', 'className', 'osWindow', 'stash'] as const) if (key in more && more[key] === undefined) delete next[key];
    if (same(next, b)) return b;
    all = all.map(o => o === b ? next : o); ports.changed(soon);
    return next;
  }
  function create(w: Window): WindowBinding {
    const one = live.get(w.id), b: WindowBinding = { id: ports.id(), app: ports.book().ofWindow(w), title: w.title, osWindow: w.id, seen: ports.now(), places: {}, tells: '' };
    all = [...all, b]; ports.changed(false);
    if (one) one.binding = b.id; else early.set(w.id, b.id);
    return b;
  }
  /** Its binding, also for a window that has only just come. What tells it from others is found out the next time the windows are looked at. */
  const ensure = (w: Window): WindowBinding => of(w.id) ?? create(w);
  const stemOf = (w: Window, app: string): string => {
    const key = `${app}\0${w.title}`, known = stems.get(key);
    if (known !== undefined) return known;
    if (stems.size > 2000) stems.clear();
    const text = ports.book().traits(w.application_id).exact ? w.title.trim() : stem(w.title, names(w, app));
    stems.set(key, text);
    return text;
  };
  const titleOf: Titles = b => b.print ? b.print.title : stem(b.title, ports.book().names(b.app));

  async function look(windows: readonly Window[]): Promise<void> {
    const now = ports.now(), first = !begun && all.length > 0;
    if (!begun) since = now;
    const count = new Map<string, number>(), book = ports.book(), appOf = (w: Window) => book.ofWindow(w);
    // An app that only asks for a password has not opened its windows yet.
    for (const w of windows) if (isReal(w)) count.set(appOf(w), (count.get(appOf(w)) ?? 0) + 1);
    // Its windows have the ids they had: only the plugin was started again, and the user was here all the time.
    const stayed = first && windows.some(w => all.some(b => b.osWindow === w.id && (!b.app || b.app === appOf(w))));
    for (const w of windows) {
      const app = appOf(w), text = seenAs(w), one = live.get(w.id);
      if (one) { if (one.text !== text) Object.assign(one, { text, since: now }); continue; }
      if (first || (begun && !counts.get(app))) arriving.set(app, Math.max(arriving.get(app) ?? 0, now + ARRIVE));
      if (counts.get(app) && isReal(w)) opened.set(app, now);
      const how = stayed || (!begun && !first) ? 'known' : (arriving.get(app) ?? 0) > now ? 'back' : 'new';
      live.set(w.id, { app, text, first: now, since: now, how, done: how !== 'back', ...(early.has(w.id) ? { binding: early.get(w.id)! } : {}) });
    }
    early.clear();
    const here = new Set(windows.map(w => w.id));
    for (const [id, one] of live) {
      if (here.has(id)) continue;
      live.delete(id); unsure.delete(id);
      if (looked.has(id)) gone.push({ ...looked.get(id)!, at: now });
      const b = byId(one.binding);
      if (b && count.get(one.app)) edit(b, { closed: now });
    }
    // An app that quits closes its windows one after the other: they were all open.
    for (const app of counts.keys()) if (!count.get(app)) for (const b of all) if (b.app === app && b.closed !== undefined && b.closed > now - ASKING && b.closed > Math.max(since, opened.get(app) ?? 0)) edit(b, { closed: undefined });
    counts = count; begun = true;

    const taken = () => new Set([...live.values()].flatMap(one => one.binding ?? [])), standard = new Map<string, number>(), faces: Face[] = [];
    for (const w of windows) if (isStandard(w)) standard.set(appOf(w), (standard.get(appOf(w)) ?? 0) + 1);
    const legacy = new Map(all.filter(b => b.print).map(b => [b.print!.app, b.print!.salt]));
    for (const w of windows) {
      const one = live.get(w.id)!;
      if (one.binding || !isReal(w)) continue;
      const { key } = identify(w.application_id), salt = legacy.get(key), text = stemOf(w, one.app);
      faces.push({ id: w.id, app: one.app, key, doc: w.document_key ?? '', qualifier: qualifierOf(w.title, names(w, one.app), book.title(one.app, ports.system)), title: text, standard: isStandard(w), how: one.how === 'back' ? 'back' : 'new', ...(salt !== undefined && text ? { print: await printOf(text, salt) } : {}) });
    }
    for (const [id, to] of match(all, faces, titleOf, { taken: taken(), standard })) {
      const one = live.get(id)!, b = byId(to)!;
      // A title that has only just come may not be the last one.
      if (b.osWindow !== id && (now - one.since < SETTLE || now - one.first > LATE + SETTLE)) continue;
      one.binding = to;
      edit(b, { osWindow: id, app: one.app, closed: undefined, print: undefined });
    }
    // Whoever has not come by now does not come any more, and does not stand in the way of others.
    const free = () => { const used = taken(); return all.filter(b => b.closed === undefined && !used.has(b.id)); };
    for (const b of free()) { const until = arriving.get(b.app); if (count.get(b.app) && (until === undefined || now > until - ARRIVE + LATE)) edit(b, { closed: now }); }
    const shown = ports.workspace();
    for (const w of windows) {
      const one = live.get(w.id)!, open = free().filter(b => b.app === one.app || (!b.app && b.print?.app === identify(w.application_id).key));
      if (one.binding || !isReal(w)) { unsure.delete(w.id); continue; }
      const waiting = one.how === 'back' && now - one.first <= LATE;
      // It may be one that was put somewhere else than it would go by itself.
      const place = (b: WindowBinding): Place | undefined => shown === null ? undefined : b.places[shown], rule = waiting && shown !== null ? ports.rule(w) : null;
      if (waiting) { if (open.some(b => { const p = place(b); return !!p && p.container !== rule && (p.container === null || ports.exists(p.container)); })) unsure.add(w.id); else unsure.delete(w.id); }
      // Nobody else is expected: it is a new one, once it has its title.
      if (!unsure.has(w.id) && now - one.since >= SETTLE && (!waiting || !open.length)) create(w);
    }
    remember(windows, now);
    const soonest = [...live].filter(([id, one]) => !one.binding && !unsure.has(id)).map(([, one]) => now - one.since < SETTLE ? SETTLE + 50 : LATE);
    if (soonest.length) ports.later(Math.min(...soonest));
  }
  async function printOf(text: string, salt: string): Promise<string> {
    const key = `${salt}\0${text}`, known = prints.get(key) ?? await ports.print(text, salt);
    if (prints.size > 2000) prints.clear();
    prints.set(key, known);
    return known;
  }
  /** Brings what is known of the windows up to date, and what tells each from the others of its app. */
  function remember(windows: readonly Window[], now: number): void {
    const book = ports.book(), next = new Map<string, Look>();
    for (const w of windows) if (isReal(w)) { const app = book.ofWindow(w); next.set(w.id, { id: w.id, app, stem: stemOf(w, app), doc: w.document_key ?? '', qualifier: qualifierOf(w.title, names(w, app), book.title(app, ports.system)), standard: isStandard(w) }); }
    looked = next; gone = gone.filter(o => now - o.at < QUIT);
    if (gone.length) ports.later(QUIT);
    const byApp = new Map<string, Look[]>();
    for (const o of [...looked.values(), ...gone]) byApp.set(o.app, [...byApp.get(o.app) ?? [], o]);
    for (const w of windows) {
      const one = looked.get(w.id), b = of(w.id);
      if (!one || !b) continue;
      const others = byApp.get(one.app)!.filter(o => o.id !== one.id);
      const tell = [one.doc && !others.some(o => o.doc === one.doc) ? 'd' : '', one.qualifier && !others.some(o => sameQualifier(o.qualifier, one.qualifier)) ? 'q' : '', one.stem && !others.some(o => o.stem === one.stem) ? 't' : '', one.standard && !others.some(o => o.standard) ? 'o' : ''].join('');
      const news = { osWindow: w.id, app: one.app, title: w.title, qualifier: one.qualifier, documentKey: one.doc || undefined, className: w.class_name || undefined, tells: tell };
      if (now - b.seen > DAY || (Object.keys(news) as (keyof typeof news)[]).some(k => !same(b[k], news[k]))) edit(b, { ...news, seen: now });
    }
  }

  return {
    look, of, ensure, unsure: unsure as ReadonlySet<string>,
    all: (): readonly WindowBinding[] => all,
    byId,
    /** What it is told from the others by, as the user may read it: the project, else the title. */
    edit,
    /** When it came, and how. */
    live: (window: string): Readonly<Live> | undefined => live.get(window),
    /** Nothing more to do about the place of these. */
    settle(windows: readonly { id: string }[]): void { for (const w of windows) { const one = live.get(w.id); if (one) one.done = true; } },
    /** The user, or a rule, says where a window belongs in this workspace. `undefined`: nobody does any more. */
    place(w: Window, workspace: string, place: Place | undefined): void {
      const b = ensure(w), { [workspace]: _, ...rest } = b.places;
      edit(b, { places: place ? { ...rest, [workspace]: place } : rest }, true); unsure.delete(w.id);
    },
    /** The user says that this window is the one of before: from now on it is known by what it looks like now (B23). What it was taken
     * for until then is forgotten. */
    claim(w: Window, binding: string): void {
      const one = live.get(w.id), b = byId(binding), was = one?.binding;
      if (!one || !b || was === binding) return;
      for (const other of live.values()) if (other.binding === binding) other.binding = undefined;
      one.binding = binding; one.done = true; unsure.delete(w.id);
      if (was !== undefined) all = all.filter(o => o.id !== was);
      edit(b, { osWindow: w.id, app: one.app, title: w.title, closed: undefined, print: undefined, seen: ports.now() }, true);
    },
    /** A container or a workspace is gone. */
    forget(workspace: string, container?: string): void {
      for (const b of all) if (b.places[workspace] && (container === undefined || b.places[workspace].container === container)) { const { [workspace]: _, ...rest } = b.places; edit(b, { places: rest }); }
    },
    /** To be written down: without what has not been seen for long. */
    stored(): WindowBinding[] { const used = new Set([...live.values()].flatMap(one => one.binding ?? [])); all = [...all.filter(b => used.has(b.id)), ...prune(all.filter(b => !used.has(b.id)), ports.now())].slice(0, MOST); return [...all]; },
  };
}
export type Recognizer = ReturnType<typeof recognizer>;
