// Keeps the windows of a workspace where they belong: moves and hides them when one is shown, puts them back when an app
// or Medeo was started again or the displays changed, and undoes all of it. It decides nothing about containers and draws
// nothing; what it needs of Medeo and of the worker comes in through `Ports`.
//
// Windows move by themselves at four moments only: a workspace is shown, an app came back, the displays changed, Medeo was
// started. A window nobody can tell from another is not moved at all.
import type { ManagedScreen, WindowFrame } from '@one2x/medeo-plugin-sdk';
import { identify } from './apps.ts';
import { asleep, batches, moves, plan, type Move, type Window } from './arrange.ts';
import { traits } from './quirks.ts';
import * as marks from './recognize.ts';
import * as regions from './regions.ts';
import type { shelf } from './store.ts';
import type { Pins } from './containers.ts';
import type { Placed, Workspace } from './workspaces.ts';

/** What Medeo says of one window: where it is, how it was hidden, or why nothing was done. */
export interface Row { id: string; frame?: WindowFrame; by?: string | null; error?: string }
export interface Ports {
  now(): number;
  id(): string; salt(): string;
  /** The same text for the same title, and no way back. */
  print(text: string, salt: string): Promise<string>;
  screens(): Promise<ManagedScreen[]>;
  place(items: ({ id: string } & WindowFrame)[]): Promise<Row[]>;
  show(ids?: string[]): Promise<Row[]>;
  hide(ids: string[], method: 'auto' | 'minimize'): Promise<Row[]>;
  /** What the app of a window is called. */
  names(window: Window): string[];
  where(windows: Window[]): ReadonlyMap<string, Placed>;
  /** The container a window goes to when nobody put it anywhere; `null`: none. */
  rule(window: Window): string | null;
  exists(container: string): boolean;
  /** The containers that are the main ones of their workspace. */
  main(): ReadonlySet<string>;
  pins(): Pins;
  pin(window: Window, container: string | null): void;
  /** Look at the windows again after this many milliseconds, whether or not something changed. */
  later(ms: number): void;
}
export type Hiding = 'auto' | 'minimize' | 'off';
/** Everything one step did. */
interface Step { moved: Move[]; hid: string[]; shown: string[]; was: string | null; focus?: string }
interface Live {
  app: string; text: string; first: number; since: number;
  /** `back` with its app or with Medeo, `new` while the app ran, `known`: it was there before anything was looked after. */
  how: 'back' | 'new' | 'known';
  /** Nothing more to do about its place. */
  done: boolean;
  mark?: string;
}
/** How long a title has to stay the same before it counts; how long an app may take to open its windows again, and a window to
 * get its title; within what time the windows of an app that quits disappear. */
const SETTLE = 1000, ARRIVE = 15_000, LATE = 60_000, QUIT = 5000, STEPS = 10, DAY = 86400_000;
/** A window to work in. `isStandard`: one for which being the only one of its app says something. */
export const isReal = (w: Window) => w.role !== 'dialog' && !traits(w).float;
const isStandard = (w: Window) => isReal(w) && !traits(w).exact;
const appOf = (w: Window) => identify(w.application_id).key;
const seenAs = (w: Window) => `${w.title}\0${w.document_key ?? ''}`;

export function keeper(ports: Ports, disk: ReturnType<typeof shelf>) {
  let on = false, layouts = regions.NONE, kept: marks.Mark[] = [], salt = '', begun = false, restarted = false, shape = '';
  const live = new Map<string, Live>(), unsure = new Set<string>(), history: Step[] = [], prints = new Map<string, string>(), changed = new Set<number>();
  let counts = new Map<string, number>();
  const arriving = new Map<string, number>();
  /** How the windows looked the last time, and those that have gone since: a window whose twin was closed a moment ago has not
   * become one of a kind. Its app may be about to quit. */
  interface Look { id: string; app: string; title: string; doc: string; standard: boolean }
  let looked = new Map<string, Look>(), gone: (Look & { at: number })[] = [];
  let work: Promise<unknown> = Promise.resolve();
  /** One thing after the other: a look at the windows must not see half of a switch. */
  const alone = <T>(job: () => Promise<T>): Promise<T> => { const next = work.then(job); work = next.catch(() => {}); return next; };

  // -------------------------------------------------------------- what is remembered
  const markOf = (id?: string) => id === undefined ? undefined : kept.find(m => m.id === id);
  function edit(mark: marks.Mark, more: Partial<marks.Mark>): marks.Mark {
    const next = { ...mark, ...more };
    for (const key of ['pin', 'before', 'at', 'closed'] as const) if (key in more && more[key] === undefined) delete next[key];
    kept = kept.map(m => m === mark ? next : m); changed.add(marks.partOf(mark.id));
    return next;
  }
  function ensure(w: Window): marks.Mark {
    const one = live.get(w.id), there = markOf(one?.mark);
    if (there) return there;
    const mark: marks.Mark = { id: ports.id(), win: w.id, app: appOf(w), doc: '', title: '', only: false, open: true, seen: ports.now() };
    kept = [...kept, mark]; changed.add(marks.partOf(mark.id));
    if (one) one.mark = mark.id;
    return mark;
  }
  async function flush(): Promise<void> {
    if (!on || !changed.size) return;
    const before = kept;
    kept = marks.prune(kept, ports.now());
    for (const m of before) if (!kept.includes(m)) changed.add(marks.partOf(m.id));
    const parts = marks.split(kept, salt);
    for (const part of [...changed]) { await disk.save(marks.key(part), parts[part]); changed.delete(part); }
  }
  async function setLayouts(next: regions.Layouts): Promise<void> {
    if (next === layouts) return;
    await disk.save('layouts', next);
    layouts = next;
  }
  async function printOf(w: Window): Promise<string> {
    const text = traits(w).exact ? w.title.trim() : marks.stem(w.title, ports.names(w));
    if (!text) return '';
    if (prints.size > 2000) prints.clear();
    const known = prints.get(text) ?? await ports.print(text, salt);
    prints.set(text, known);
    return known;
  }

  // -------------------------------------------------------------- which window is which
  async function look(windows: Window[]): Promise<void> {
    const now = ports.now(), start = !begun && restarted, count = new Map<string, number>();
    // An app that only asks for a password, or shows a picture while it starts, has not opened its windows yet.
    for (const w of windows) if (isReal(w)) count.set(appOf(w), (count.get(appOf(w)) ?? 0) + 1);
    // Its windows have the ids they had: only the plugin was started again, and the user was here all the time.
    const same = start && windows.some(w => kept.some(m => m.win === w.id));
    for (const w of windows) {
      const app = appOf(w), text = seenAs(w), one = live.get(w.id);
      if (one) { if (one.text !== text) Object.assign(one, { text, since: now }); continue; }
      if (start || (begun && !counts.get(app))) arriving.set(app, Math.max(arriving.get(app) ?? 0, now + ARRIVE));
      const how = same || (!begun && !start) ? 'known' : (arriving.get(app) ?? 0) > now ? 'back' : 'new';
      live.set(w.id, { app, text, first: now, since: now, how, done: how !== 'back' });
    }
    const here = new Set(windows.map(w => w.id));
    for (const [id, one] of live) {
      if (here.has(id)) continue;
      live.delete(id); unsure.delete(id);
      if (looked.has(id)) gone.push({ ...looked.get(id)!, at: now });
      const mark = markOf(one.mark);
      if (mark && count.get(one.app)) edit(mark, { open: false, closed: now });
    }
    // An app that quits closes its windows one after the other: they were all open.
    for (const app of counts.keys()) if (!count.get(app)) for (const m of kept) if (m.app === app && m.closed && m.closed > now - QUIT) edit(m, { open: true, closed: undefined });
    counts = count; begun = true;

    const taken = () => new Set([...live.values()].flatMap(one => one.mark ?? []));
    const standard = new Map<string, number>(), known = new Set(kept.map(m => m.app)), faces: marks.Face[] = [];
    for (const w of windows) if (isStandard(w)) standard.set(appOf(w), (standard.get(appOf(w)) ?? 0) + 1);
    for (const w of windows) {
      const one = live.get(w.id)!;
      if (one.mark || !known.has(one.app)) continue;
      faces.push({ id: w.id, app: one.app, doc: w.document_key ?? '', title: await printOf(w), standard: isStandard(w), how: one.how === 'back' ? 'back' : 'new' });
    }
    for (const [id, to] of marks.match(kept, faces, { taken: taken(), standard })) {
      const w = windows.find(w => w.id === id)!, one = live.get(id)!, mark = markOf(to)!;
      // A title that has only just come may not be the last one.
      if (mark.win !== id && (now - one.since < SETTLE || now - one.first > LATE + SETTLE)) continue;
      one.mark = to;
      edit(mark, { win: id, open: true, closed: undefined });
      const mine = ports.pins().get(id)?.app === w.application_id;
      if (!mine && mark.pin !== undefined && (mark.pin === null || ports.exists(mark.pin))) ports.pin(w, mark.pin);
    }

    const free = () => { const used = taken(); return kept.filter(m => m.open && !used.has(m.id)); };
    const pins = ports.pins();
    for (const w of windows) {
      const one = live.get(w.id)!, pin = pins.get(w.id), mine = pin?.app === w.application_id;
      if (mine) { const mark = ensure(w); if (mark.pin !== pin!.container) edit(mark, { pin: pin!.container }); }
      else { const mark = markOf(one.mark); if (mark?.pin !== undefined) edit(mark, { pin: undefined }); }
      if (mine || one.mark) { unsure.delete(w.id); continue; }
      if (one.how !== 'back' || now - one.first > LATE) continue;
      // It may be one that was put somewhere else than it would go by itself.
      const rule = ports.rule(w);
      if (free().some(m => m.app === one.app && m.pin !== undefined && m.pin !== rule && (m.pin === null || ports.exists(m.pin)))) unsure.add(w.id);
      else unsure.delete(w.id);
    }
    // Whoever has not come by now does not come any more, and does not stand in the way of others.
    for (const m of free()) { const until = arriving.get(m.app); if (count.get(m.app) && (until === undefined || now > until - ARRIVE + LATE)) edit(m, { open: false, closed: now }); }
    await remember(windows, now);
  }
  /** Brings what is remembered of the windows up to date. What does not tell a window from another of its app is left out. */
  async function remember(windows: Window[], now: number): Promise<void> {
    const known = new Set([...live.values()].filter(one => one.mark).map(one => one.app)), next = new Map<string, Look>();
    for (const w of windows) if (known.has(appOf(w))) next.set(w.id, { id: w.id, app: appOf(w), title: await printOf(w), doc: w.document_key ?? '', standard: isStandard(w) });
    looked = next;
    gone = gone.filter(o => now - o.at < QUIT);
    if (gone.length) ports.later(QUIT);
    for (const one of looked.values()) {
      const mark = markOf(live.get(one.id)!.mark);
      if (!mark) continue;
      const others = [...looked.values(), ...gone].filter(o => o.id !== one.id && o.app === one.app);
      const next = { win: one.id, title: others.some(o => o.title === one.title) ? '' : one.title, doc: others.some(o => o.doc === one.doc) ? '' : one.doc, only: one.standard && !others.some(o => o.standard) };
      const stale = now - mark.seen > DAY || (Object.keys(next) as (keyof typeof next)[]).some(k => mark[k] !== next[k]);
      if (stale) edit(mark, { ...next, seen: now });
    }
  }

  // -------------------------------------------------------------- moving
  const visible = (f: WindowFrame, screens: ManagedScreen[]) => {
    const at = regions.regionOf(f, screens);
    return regions.keysOf(screens).find(k => k.key === at?.display)?.screen.visible_frame ?? (screens.find(s => s.primary) ?? screens[0])?.visible_frame;
  };
  const inParts = async <T>(items: T[], run: (part: T[]) => Promise<Row[]>) => { const rows: Row[] = []; for (let at = 0; at < items.length; at += 64) rows.push(...await run(items.slice(at, at + 64))); return rows; };
  /** Moves windows and says which apps did not become as small as asked. Those stay in view. */
  async function put(list: Move[], screens: ManagedScreen[]): Promise<{ moved: Move[]; stubborn: string[] }> {
    const moved: Move[] = [], stubborn: string[] = [], again: Move[] = [];
    for (const row of await inParts(list, part => ports.place(part.map(m => ({ id: m.id, ...m.to }))))) {
      const move = list.find(m => m.id === row.id);
      if (!move || row.error || !row.frame) continue;
      const is = row.frame, area = visible(move.to, screens);
      const one = { ...move, to: is }; moved.push(one);
      if (is.width > move.to.width + 12 || is.height > move.to.height + 12) stubborn.push(move.id);
      const goal = area ? regions.inside({ ...is, x: move.to.x, y: move.to.y }, area) : is;
      if (!regions.close(is, goal, 1)) again.push({ ...one, to: goal });
    }
    if (again.length) for (const row of await inParts(again, part => ports.place(part.map(m => ({ id: m.id, ...m.to }))))) { const one = moved.find(m => m.id === row.id); if (one && row.frame) one.to = row.frame; }
    return { moved, stubborn };
  }
  /** Puts windows into their areas. Where they were is on disk before the first one moves. `byUser`: a window that is not where it
   * was put last was moved by the user, and that is the place to go back to. */
  async function arrange(windows: Window[], list: Move[], screens: ManagedScreen[], byUser: boolean): Promise<{ moved: Move[]; stubborn: string[] }> {
    if (!list.length) return { moved: [], stubborn: [] };
    for (const move of list) {
      const mark = ensure(windows.find(w => w.id === move.id)!);
      if (!mark.before || (byUser && mark.at && !regions.close(mark.at, move.from))) edit(mark, { before: move.from });
    }
    await flush();
    const done = await put(list, screens);
    for (const { id, to } of done.moved) {
      const mark = markOf(live.get(id)?.mark), { again } = traits(windows.find(w => w.id === id)!);
      if (mark) edit(mark, { at: to });
      if (again) { twice.set(id, { to, due: ports.now() + again }); ports.later(again + 50); }
    }
    return { moved: done.moved, stubborn: [...new Set(done.stubborn.map(id => windows.find(w => w.id === id)!.application))] };
  }
  const areas = (screens: ManagedScreen[], ids: string[]) => {
    const { regions: found, suggested } = regions.regionsFor(layouts, screens, ids, ports.main());
    return { suggested, frames: new Map(Object.entries(found).flatMap(([id, region]) => { const f = regions.frameOf(region, screens); return f ? [[id, f] as const] : []; })) };
  };
  const mayMove = (w: Window) => !asleep(w) && !w.fullscreen && w.role !== 'dialog' && !left(w) && !unsure.has(w.id);
  const left = (w: Window) => layouts.leave.includes(appOf(w)) || !!traits(w).leave || !!traits(w).float;
  const settle = (windows: Window[]) => { for (const w of windows) { const one = live.get(w.id); if (one) one.done = true; } };
  function took(step: Step): void { if (step.moved.length || step.hid.length || step.shown.length) { history.push(step); if (history.length > STEPS) history.shift(); } }
  const shapeOf = (screens: ManagedScreen[]) => JSON.stringify(regions.keysOf(screens).map(({ key, screen: { frame: f } }) => [key, f.x, f.y, f.width, f.height]));
  /** The windows of the workspace that is shown, to where they belong now. */
  async function straighten(windows: Window[], containers: string[], screens: ManagedScreen[], which: (w: Window) => boolean): Promise<{ moved: Move[]; suggested: boolean }> {
    const { frames, suggested } = areas(screens, containers), placed = ports.where(windows);
    const list = moves(windows.filter(w => which(w) && mayMove(w) && containers.includes(placed.get(w.id)?.place ?? '')), w => frames.get(placed.get(w.id)!.place));
    const { moved } = await arrange(windows, list, screens, false);
    took({ moved, hid: [], shown: [], was: layouts.current });
    return { moved, suggested: moved.length > 0 && suggested.length > 0 };
  }
  let shown: string[] = [];
  /** Apps that go back to a place of their own right after they were moved are told once more. */
  const twice = new Map<string, { to: WindowFrame; due: number }>();
  async function insist(windows: Window[]): Promise<void> {
    const now = ports.now(), list: Move[] = [];
    for (const [id, { to, due }] of twice) {
      if (now < due) continue;
      twice.delete(id);
      const w = windows.find(w => w.id === id);
      // Much later it is the user who has moved it.
      if (w && mayMove(w) && now < due + 2 * SETTLE && !regions.close(w.frame, to)) list.push({ id, from: w.frame, to });
    }
    if (list.length) await put(list, await ports.screens());
  }
  const bringBack = (ids?: string[]) => ids ? inParts(ids, ports.show) : ports.show();
  const show = async (ids?: string[]) => (await bringBack(ids)).filter(r => r.by).map(r => r.id);
  async function hide(windows: Window[], ids: string[], method: 'auto' | 'minimize') {
    const hid: string[] = [];
    for (const part of batches(windows, ids)) for (const row of await ports.hide(part, method)) if (row.by) hid.push(row.id);
    return hid;
  }

  return {
    on: () => on, unsure: unsure as ReadonlySet<string>,
    current: () => on ? layouts.current : null,
    /** Something may have to be done when windows change. Otherwise nobody needs to look. */
    watching: () => on && (layouts.current !== null || kept.length > 0 || ports.pins().size > 0),
    async load(able: boolean): Promise<void> {
      if (!able) return;
      const [places, ...parts] = await Promise.all([disk.load('layouts', regions.parse, regions.NONE), ...Array.from({ length: marks.PARTS }, (_, part) => disk.load(marks.key(part), marks.parse, marks.EMPTY))]);
      on = places.usable && parts.every(p => p.usable);
      if (!on) return;
      layouts = places.value;
      const read = marks.join(parts.map(p => p.value));
      kept = marks.prune(read.marks, ports.now()); salt = read.salt || ports.salt();
      restarted = kept.length > 0 || layouts.current !== null;
      shape = shapeOf(await ports.screens().catch(() => []));
    },
    flush: () => alone(flush),
    /** The windows as they are now. `containers`: those of the workspace that is shown. */
    observe: (windows: Window[], containers: string[] = shown) => alone(async () => {
      if (!on) return;
      shown = containers;
      await look(windows);
      await insist(windows);
      const now = ports.now(), coming = (w: Window) => { const one = live.get(w.id)!; return one.how === 'back' && !one.done && now - one.first <= LATE; };
      const ready = windows.filter(w => coming(w) && now - live.get(w.id)!.since >= SETTLE && !unsure.has(w.id));
      if (layouts.current && !layouts.paused && ready.length) {
        const placed = ports.where(windows), mine = ready.filter(w => containers.includes(placed.get(w.id)?.place ?? ''));
        settle(mine);
        await straighten(windows, containers, await ports.screens(), w => mine.includes(w));
      }
      const waiting = windows.filter(coming);
      if (waiting.length) ports.later(waiting.some(w => now - live.get(w.id)!.since < SETTLE) ? SETTLE + 50 : LATE);
    }),
    /** To the front with a workspace. Undefined where none of its windows is open; `raise`: the others are still in the way. */
    show: (workspace: Workspace, windows: Window[], hiding: Hiding, wanted: () => boolean = () => true) => alone(async () => {
      await look(windows);
      const screens = await ports.screens(), containers = workspace.containers;
      shape = shapeOf(screens);
      const { frames, suggested } = areas(screens, containers);
      const todo = plan({ windows, placed: ports.where(windows), containers, main: ports.main(), frames, leave: left, float: w => !!traits(w).float, unsure });
      if (!todo) return undefined;
      const step: Step = { moved: [], hid: [], shown: [], was: layouts.current, focus: windows.find(w => w.focused)?.id };
      await setLayouts({ ...layouts, current: workspace.id });
      shown = containers;
      settle(windows);
      try {
        const { moved, stubborn } = await arrange(windows, layouts.paused ? [] : todo.place, screens, true);
        step.moved = moved;
        if (todo.show.length) {
          const back = await bringBack(todo.show);
          step.shown = back.filter(r => r.by).map(r => r.id);
          // A hidden window takes its place only when it is back: until then Medeo says what was asked for, not what the app allows.
          const off = moved.filter(m => back.some(r => r.id === m.id && r.frame && !regions.close(r.frame, m.to))).map(m => todo.place.find(p => p.id === m.id)!);
          const late = await arrange(windows, off, screens, false);
          step.moved = moved.map(m => late.moved.find(l => l.id === m.id) ?? m);
          stubborn.push(...late.stubborn.filter(app => !stubborn.includes(app)));
        }
        // Somebody who went on to a window meanwhile keeps it.
        if (hiding !== 'off' && !layouts.paused && wanted()) step.hid = await hide(windows, todo.hide, hiding);
        return { focus: todo.focus, raise: hiding === 'off' || layouts.paused, suggested: moved.length > 0 && suggested.length > 0, stubborn, hid: step.hid.length };
      } finally { took(step); void flush().catch(() => {}); }
    }),
    /** Windows that came because their app was opened for this container, to the place it has, whatever workspace is shown. */
    bring: (container: string, ids: string[], windows: Window[], together: string[] = [container]) => alone(async () => {
      await look(windows);
      const mine = windows.filter(w => ids.includes(w.id));
      settle(mine);
      if (!on || layouts.paused) return;
      const screens = await ports.screens(), { frames } = areas(screens, together);
      const { moved } = await arrange(windows, moves(mine.filter(mayMove), () => frames.get(container)), screens, true);
      took({ moved, hid: [], shown: [], was: layouts.current });
    }),
    /** The displays changed, or the computer woke up. Undefined where nothing had to be done. */
    displays: (windows: Window[]) => alone(async () => {
      const screens = await ports.screens(), now = shapeOf(screens);
      if (!on || now === shape || !screens.length) return undefined;
      shape = now;
      if (!layouts.current || layouts.paused) return undefined;
      await look(windows);
      const { moved, suggested } = await straighten(windows, shown, screens, () => true);
      return moved.length ? { suggested } : undefined;
    }),
    /** Takes back the last step as a whole. A window that was moved since is the user's. */
    undo: (windows: Window[]) => alone(async () => {
      const step = history.pop();
      if (!step) return {};
      const here = new Map(windows.map(w => [w.id, w]));
      const { moved } = await put(step.moved.filter(m => here.has(m.id) && regions.close(here.get(m.id)!.frame, m.to)).map(m => ({ id: m.id, from: m.to, to: m.from })), []);
      for (const { id, to } of moved) { const mark = markOf(live.get(id)?.mark); if (mark) edit(mark, mark.before && regions.close(mark.before, to) ? { before: undefined, at: undefined } : { at: to }); }
      const back = step.hid.filter(id => here.get(id)?.parked), away = step.shown.filter(id => here.has(id) && !here.get(id)!.parked && !asleep(here.get(id)!));
      if (back.length) await show(back);
      if (away.length) await hide(windows, away, 'auto');
      await setLayouts({ ...layouts, current: step.was });
      await flush();
      return { focus: step.focus && here.has(step.focus) ? step.focus : undefined };
    }),
    /** Everything back to where it was before anything was arranged. */
    restore: (windows: Window[]) => alone(async () => {
      await look(windows);
      const screens = await ports.screens(), step: Step = { moved: [], hid: [], shown: [], was: layouts.current };
      const list = windows.flatMap(w => { const before = markOf(live.get(w.id)?.mark)?.before, area = before && visible(before, screens); return before && area ? [{ id: w.id, from: w.frame, to: regions.regionOf(before, screens) ? before : regions.inside(before, area) }] : []; });
      const { moved } = await put(list, []);
      step.moved = moved;
      for (const { id } of moved) edit(markOf(live.get(id)!.mark)!, { before: undefined, at: undefined });
      step.shown = await show();
      took(step);
      await setLayouts({ ...layouts, current: null });
      await flush();
    }),
    /** Every hidden window back, where it is. */
    showAll: () => alone(async () => {
      took({ moved: [], hid: [], shown: await show(), was: layouts.current });
      await setLayouts({ ...layouts, current: null });
    }),
    pause: (paused: boolean) => alone(() => setLayouts({ ...layouts, paused })),
    leave: (application: string, on: boolean) => alone(() => { const { key } = identify(application), others = layouts.leave.filter(k => k !== key); return setLayouts({ ...layouts, leave: on ? [...others, key] : others }); }),
    isLeft: left,
    regions: (screens: ManagedScreen[], containers: string[]) => regions.regionsFor(layouts, screens, containers, ports.main()),
    /** A place for a container on the displays there are now; its windows go there at once. What was only suggested for the others
     * of the workspace is kept with it. */
    setRegion: (container: string, region: regions.Region | null, windows: Window[], together: string[] = []) => alone(async () => {
      const screens = await ports.screens(), { regions: now, suggested } = regions.regionsFor(layouts, screens, together, ports.main());
      const others = Object.fromEntries(suggested.filter(id => id !== container).map(id => [id, now[id]]));
      await setLayouts(regions.put(layouts, screens, { ...others, [container]: region }, ports.now()));
      if (!region) return { stubborn: [] };
      await look(windows);
      const { frames } = areas(screens, [container]), placed = ports.where(windows);
      const { moved, stubborn } = await arrange(windows, moves(windows.filter(w => mayMove(w) && placed.get(w.id)?.place === container), () => frames.get(container)), screens, true);
      took({ moved, hid: [], shown: [], was: layouts.current });
      await flush();
      return { stubborn };
    }),
    /** A workspace was saved from what is on screen: its containers stay where they are now. One whose windows lie in several
     * places has none. */
    adopt: (containers: string[], windows: Window[], workspace: string) => alone(async () => {
      const screens = await ports.screens(), placed = ports.where(windows), { regions: there } = regions.regionsFor(layouts, screens, containers), found: Record<string, regions.Region> = {};
      for (const id of containers) {
        const inside = windows.filter(w => placed.get(w.id)?.place === id && !w.minimized && !w.hidden && !w.fullscreen && w.role !== 'dialog');
        if (there[id] || !inside.length || !inside.every(w => regions.close(w.frame, inside[0].frame, 40))) continue;
        const region = regions.regionOf(inside[0].frame, screens);
        if (region) found[id] = region;
      }
      const next = Object.keys(found).length ? regions.put(layouts, screens, found, ports.now()) : layouts;
      shown = containers;
      await setLayouts({ ...next, current: workspace });
    }),
    /** A container or a workspace was removed. */
    forget: (container: string) => alone(() => setLayouts(regions.forget(layouts, container))),
    /** Containers go by another id: the same ones, as another device has them. */
    rename: (ids: ReadonlyMap<string, string>) => alone(async () => {
      for (const mark of kept) if (mark.pin && ids.has(mark.pin)) edit(mark, { pin: ids.get(mark.pin) });
      shown = shown.map(id => ids.get(id) ?? id);
      await setLayouts(regions.rename(layouts, ids));
      await flush();
    }),
    ended: (workspace: string) => alone(async () => {
      if (layouts.current !== workspace) return;
      took({ moved: [], hid: [], shown: await show(), was: null });
      await setLayouts({ ...layouts, current: null });
    }),
    state: (windows: Window[]) => ({ undo: history.length > 0, restore: windows.some(w => markOf(live.get(w.id)?.mark)?.before), hidden: windows.filter(w => w.parked).length, paused: layouts.paused }),
  };
}
export type Keeper = ReturnType<typeof keeper>;
