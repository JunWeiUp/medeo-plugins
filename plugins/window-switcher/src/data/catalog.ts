// Which app is which. The same app has another id on the other system, and another name in another language: 微信 is
// com.tencent.xinWeChat on a Mac and Weixin.exe on Windows. The list is data (`data/apps.json`): what each app is for, where to get it,
// how its titles are made, and which of its windows are none to work in. Medeo may have a newer one; what the user added counts first.
import packaged from '../../data/apps.json' with { type: 'json' };
import { KINDS } from '../defaults.ts';
import { digest, fold, isObject, tidy } from '../text.ts';
import type { AppSetting, Priority, System } from './types.ts';

/** Which part of a title says what, counted from 0 after it was cut at `split`. `least`: with fewer parts it says nothing. */
export interface TitleRule { split: string; project?: number; document?: number; account?: number; least?: number }
export interface CatalogApp {
  id: string;
  /** As the user sees it, by language; `also`: what else it is called. */
  names: Record<string, string>; also?: string[];
  /** What it is called on that system, where that is another name: the Finder is File Explorer on Windows. */
  on?: Partial<Record<System, Record<string, string>>>;
  category?: string;
  /** Bundle ids; the file of a program (`Weixin.exe`), or the family name of a packaged app (`MSTeams_8wekyb3d8bbwe`). */
  mac: string[]; windows: string[];
  /** Its official download page. Missing where none was opened to check it. */
  get?: Partial<Record<System, string>>;
  /** What it can be started with. */
  opens?: ('file' | 'folder' | 'url')[];
  title?: Partial<Record<System, TitleRule>>;
}
/** `name`: what its apps are for, as a group is called; `apps`: what they are called together. */
export interface Category { id: string; name: Record<string, string>; apps?: Record<string, string>; priority: Priority }
/** Windows of an app that are not what they look like. The first that fits counts; `class` `*`: any that is known. */
interface Special { app: string; class?: string; title?: string; treat: 'ignore' | 'dialog' | 'window' }
export interface Traits {
  /** Known again by its full title only, never for being the only window of its app. */
  exact?: boolean;
  /** Look after so many milliseconds whether the window is still where it was put, and put it there once more. */
  again?: number;
  /** How many pixels off still counts as being there. */
  loose?: number;
  /** Neither moved nor hidden. */
  leave?: boolean;
}
export interface Catalog { schema: 1; sequence: number; categories: Category[]; apps: CatalogApp[]; windows: Special[]; quirks: ({ ids: string[]; why: string } & Traits)[] }
export const PACKAGED = packaged as unknown as Catalog;

/** A newer list as Medeo has it, or undefined for one that is not newer or not understood: then the one in the package stays. */
export function newer(value: unknown, than: Catalog = PACKAGED): Catalog | undefined {
  if (!isObject(value) || value.schema !== 1 || !(Number(value.sequence) > than.sequence)) return undefined;
  const { apps, categories, windows, quirks } = value, texts = (v: unknown) => Array.isArray(v) && v.every(t => typeof t === 'string');
  if (![apps, categories, windows, quirks].every(Array.isArray) || !(apps as unknown[]).length) return undefined;
  const good = (apps as unknown[]).every(a => isObject(a) && /^[a-z0-9-]{1,40}$/.test(String(a.id)) && isObject(a.names) && typeof a.names.en === 'string' && texts(a.mac) && texts(a.windows) && (a.also === undefined || texts(a.also))
    && Object.values(isObject(a.get) ? a.get : {}).every(url => typeof url === 'string' && url.startsWith('https://')));
  return good && (categories as unknown[]).every(c => isObject(c) && typeof c.id === 'string' && isObject(c.name)) && (quirks as unknown[]).every(q => isObject(q) && texts(q.ids)) ? value as unknown as Catalog : undefined;
}

// ---------------------------------------------------------------- ids
const file = (stem: string) => `${stem.toLowerCase().replace(/[^a-z0-9]/g, '')}.exe`;
/** Where an id of Medeo's is from, and what stays of it on another computer. For a program on Windows Medeo gives the letters
 * of its file and a number made from its folder (`weixin-1a2b3c4d`), for a packaged app `family!app`. */
export function identify(id: string): { system: System; key: string } {
  const packaged = id.indexOf('!'), program = /^([a-z0-9]{0,60})-[0-9a-f]{8}$/.exec(id);
  if (packaged > 0) return { system: 'windows', key: id.slice(0, packaged).toLowerCase() };
  if (program) return { system: 'windows', key: program[1] ? file(program[1]) : id };
  return { system: 'mac', key: id.toLowerCase() };
}
/** An id as it is written in a list, in the form of `identify`. */
export const listed = (id: string) => /\.exe$/i.test(id) ? file(id.slice(0, -4)) : id.toLowerCase();
/** As it is written down, where that can be told: `family!app` without the app. */
export const written = (id: string) => { const { system, key } = identify(id); return system === 'mac' ? id : id.includes('!') ? id.split('!')[0] : key; };
/** The id of an app the catalog does not have: the same on every device where it is called the same. */
export const ownId = (name: string) => `x-${digest(fold(name))}`;

// ---------------------------------------------------------------- the book: the catalog and what the user added
/** An app as a window, a rule or an installed app has it. `keys`: ids as `identify` or a list writes them. */
export interface Ref { name?: string; ids?: readonly string[]; keys?: readonly string[] }
type Windowed = { application: string; application_id: string };
export interface Book {
  /** The id of this app: always the same one, whatever it is called here. */
  of(ref: Ref): string;
  ofWindow(window: Windowed): string;
  /** Undefined for one only a name is known of. */
  app(id: string): CatalogApp | undefined;
  /** Everything it is called; `name`: what it is called here. */
  names(id: string, name?: string): string[];
  /** As the user sees it. */
  label(id: string, locale: string, name?: string): string;
  category(id: string): string | undefined;
  /** Where it comes in the catalog: the better known ones first. */
  rank(id: string): number;
  /** Its download page for this system, from the catalog only. */
  get(id: string): string | undefined;
  categoryName(id: string, locale: string): string;
  /** `Browsers`: what the apps of this kind are called together. */
  kindName(id: string, locale: string): string;
  categories: readonly Category[];
  title(id: string, system: System): TitleRule | undefined;
  /** What kind of window this one is, whatever the system says; undefined where the list has nothing to say. */
  treat(window: Windowed & { title: string; class_name?: string }): Special['treat'] | undefined;
  traits(applicationId: string): Traits;
  /** What the user has chosen to use in the place of this app on this computer; empty: nothing. Undefined where nobody has said so. */
  instead(id: string): string | undefined;
  /** There is none of it for this system, but any app of this kind does as well: a browser is a browser (WF-6). */
  kindOnly(id: string): string | undefined;
  /** On this computer a window of `app` is meant where another one says `id`. */
  means(id: string, app: string): boolean;
}
/** Its language, then the one it is a variety of, then English. */
export const inLocale = (names: Record<string, string>, locale: string): string => names[locale] ?? names[locale.split('-')[0]] ?? names.en ?? Object.values(names)[0] ?? '';

export function book(settings: readonly AppSetting[] = [], catalog: Catalog = PACKAGED, here: System = 'mac'): Book {
  const byKey = new Map<string, string>(), byName = new Map<string, string>(), apps = new Map(catalog.apps.map(a => [a.id, a]));
  const enter = (map: Map<string, string>, key: string, id: string) => { if (!map.has(key)) map.set(key, id); };
  // The user's come first: they are asked before the catalog.
  for (const s of settings) {
    if (!s.names && !s.mac && !s.windows && !s.category) continue;
    const there = apps.get(s.id), names = s.names ?? [];
    apps.set(s.id, { ...(there ?? { id: s.id, names: { en: names[0] ?? s.id }, mac: [], windows: [] }), also: [...there?.also ?? [], ...names], mac: [...there?.mac ?? [], ...s.mac ?? []], windows: [...there?.windows ?? [], ...s.windows ?? []], ...(s.category ? { category: s.category } : {}) });
    for (const system of ['mac', 'windows'] as const) for (const id of s[system] ?? []) enter(byKey, `${system}:${listed(id)}`, s.id);
    for (const name of names) enter(byName, fold(name), s.id);
  }
  for (const a of catalog.apps) {
    for (const system of ['mac', 'windows'] as const) for (const id of a[system]) enter(byKey, `${system}:${listed(id)}`, a.id);
    for (const name of [...Object.values(a.names), ...a.also ?? []]) enter(byName, fold(name), a.id);
  }
  const special = new Map<string, Special[]>(), traits = new Map(catalog.quirks.flatMap(({ ids, why: _, ...t }) => ids.map(id => [listed(id), t] as const)));
  for (const w of catalog.windows) special.set(w.app, [...special.get(w.app) ?? [], w]);
  const of = ({ name = '', ids = [], keys = [] }: Ref): string => {
    for (const id of ids) { const { system, key } = identify(id), known = byKey.get(`${system}:${key}`); if (known) return known; }
    for (const key of keys) { const known = byKey.get(`mac:${listed(key)}`) ?? byKey.get(`windows:${listed(key)}`); if (known) return known; }
    return (name && byName.get(fold(name))) || ownId(name || ids[0] || keys[0] || '');
  };
  const others = new Map(settings.flatMap(s => { const other = s.instead?.[here]; return other === undefined ? [] : [[s.id, other] as const]; }));
  const kindOnly = (id: string) => { const app = apps.get(id); return app?.category && KINDS.includes(app.category) && !app[here].length && !app.get?.[here] && !others.has(id) ? app.category : undefined; };
  // Asked for every window each time a list is drawn: worked out once for each app.
  const seen = new Map<string, string>(), ranks = new Map(catalog.apps.map((a, i) => [a.id, i]));
  const label = (id: string, locale: string, name = '') => { const app = apps.get(id); return app ? inLocale(app.on?.[here] ?? app.names, locale) || name : name || id; };
  return {
    of,
    ofWindow({ application, application_id }) {
      const mark = `${application_id}\0${application}`, known = seen.get(mark);
      if (known) return known;
      if (seen.size > 2000) seen.clear();
      const id = of({ name: application, ids: [application_id] });
      seen.set(mark, id);
      return id;
    },
    app: id => apps.get(id),
    names: (id, name) => { const app = apps.get(id); return [...new Set([...(name ? [name] : []), ...(app ? [...Object.values(app.names), ...app.also ?? []] : [])])]; },
    label,
    category: id => apps.get(id)?.category,
    rank: id => ranks.get(id) ?? catalog.apps.length,
    get: id => apps.get(id)?.get?.[here],
    categoryName: (id, locale) => { const found = catalog.categories.find(c => c.id === id); return found ? inLocale(found.name, locale) : ''; },
    kindName: (id, locale) => { const found = [...catalog.categories, ...PACKAGED.categories].filter(c => c.id === id), names = found.find(c => c.apps)?.apps ?? found[0]?.name; return names ? inLocale(names, locale) : ''; },
    categories: catalog.categories,
    title: (id, system) => apps.get(id)?.title?.[system],
    treat(window) {
      const kind = window.class_name || undefined, title = fold(window.title);
      return special.get(this.ofWindow(window))?.find(s => (s.class === undefined || (s.class === '*' ? !!kind : s.class === kind)) && (s.title === undefined || fold(s.title) === title))?.treat;
    },
    traits: applicationId => traits.get(identify(applicationId).key) ?? {},
    instead: id => others.get(id), kindOnly,
    means: (id, app) => { if (id === app || others.get(id) === app) return true; const kind = kindOnly(id); return !!kind && kind === apps.get(app)?.category; },
  };
}
export const BUILT_IN = book();

// ---------------------------------------------------------------- what the user adds
export const APP_NAMES = 12, APP_IDS = 16, APP_TEXT = 120;
export const plainSetting = (id: string): AppSetting => ({ id, show: true, move: true, pauseKeys: false });
/** Nothing in it is other than for any app. */
export const isPlain = (s: AppSetting) => s.show && s.move && !s.pauseKeys && !s.names?.length && !s.mac?.length && !s.windows?.length && !s.category && !Object.keys(s.instead ?? {}).length;
export const settingOf = (settings: readonly AppSetting[], id: string) => settings.find(s => s.id === id) ?? plainSetting(id);
/** One app with something changed. One that says nothing any more goes. */
export function setApp(settings: AppSetting[], id: string, change: Partial<AppSetting>): AppSetting[] {
  const next = { ...settingOf(settings, id), ...change, id }, others = settings.filter(s => s.id !== id);
  return isPlain(next) ? others : settings.some(s => s.id === id) ? settings.map(s => s.id === id ? next : s) : [...settings, next];
}
/** An app the catalog does not have, by the name and the id it has here, so that a rule for it means it on the other devices as
 * well. One the catalog or the user has already stays as it is. */
export function register(settings: AppSetting[], known: Book, app: { name: string; id?: string }): { settings: AppSetting[]; id: string } {
  const id = known.of({ name: app.name, ids: app.id ? [app.id] : [] });
  if (known.app(id)) return { settings, id };
  const name = tidy(app.name, APP_TEXT) || id, { system } = identify(app.id ?? '');
  return { settings: setApp(settings, id, { names: [name], ...(app.id ? { [system]: [written(app.id)] } : {}) }), id };
}
