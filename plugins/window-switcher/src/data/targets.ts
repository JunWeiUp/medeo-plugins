// What a container opens when its workspace is launched: files and folders the user picked, and addresses. Plain functions over plain data.
//
// Medeo keeps the path of a file and gives an id for it, which is good on this computer only: files stay here. Addresses go along
// with the container.
import { isObject, tidy } from '../text.ts';
import type { Book } from './catalog.ts';
import type { Files, Target, WindowContainer } from './types.ts';

/** As many as Medeo opens at once. */
export const MOST = 8;
/** One thing to open, with what Medeo knows it by. */
export interface Item { kind: Target['kind'] | 'address'; name: string; target: string }

/** From wherever it comes, without anything that does not belong there. */
export function target(value: unknown): Target | undefined {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id || value.id.length > 80 || (value.kind !== 'file' && value.kind !== 'folder')) return undefined;
  const name = tidy(value.name, 200);
  return name ? { id: value.id, kind: value.kind, name } : undefined;
}
/** An address as the user types it, as Medeo opens it; undefined where it would refuse. Everything else could run something. */
export function address(text: string): string | undefined {
  const typed = text.trim();
  if (!typed || typed.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(typed)) return undefined;
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : /^(?:localhost|[^/:?#]+\.[^/:?#]+)(?:[/:?#]|$)/i.test(typed) ? `https://${typed}` : undefined;
  if (!full) return undefined;
  let url: URL;
  try { url = new URL(full); } catch { return undefined; }
  const web = url.protocol === 'https:' || url.protocol === 'http:';
  if (!web && !['obsidian:', 'vscode:', 'slack:'].includes(url.protocol)) return undefined;
  return (web && !url.hostname) || url.username || url.password || url.href.length > 2048 ? undefined : url.href;
}
export function nameOf(url: string): string {
  const { protocol, host, pathname } = new URL(url);
  return /^https?:$/.test(protocol) ? `${host}${pathname === '/' ? '' : pathname}` : url;
}
export const itemsOf = (container: WindowContainer, files: Files): Item[] => [
  ...(files[container.id] ?? []).map(({ id, kind, name }): Item => ({ kind, name, target: id })),
  ...container.urls.map((url): Item => ({ kind: 'address', name: nameOf(url), target: url })),
].slice(0, MOST);

/** Which app of a container opens something of this kind: the first that can, a certain app before any of its kind (add. 9.6). Addresses of an app's
 * own, such as `slack:`, are for that app. Undefined: none can. */
export function openerOf(container: Pick<WindowContainer, 'rules' | 'windows'>, item: Pick<Item, 'kind' | 'target'>, book: Book, forKind: (category: string) => string | undefined): string | undefined {
  const own = item.kind === 'address' ? /^(obsidian|vscode|slack):/.exec(item.target)?.[1] : undefined, what = item.kind === 'address' ? 'url' as const : item.kind;
  if (own) return own;
  const all = [...container.rules.flatMap(r => r.app ?? []), ...container.windows.map(w => w.app), ...container.rules.flatMap(r => r.category ? forKind(r.category) ?? [] : [])].flatMap(id => { const kind = book.kindOnly(id); return kind ? forKind(kind) ?? [] : book.instead(id) ?? id; });
  return all.find(id => book.app(id)?.opens?.includes(what));
}

export function add(all: Files, container: string, entry: Target): Files {
  const clean = target(entry), list = all[container] ?? [];
  return !clean || list.length >= MOST || list.some(t => t.id === clean.id) ? all : { ...all, [container]: [...list, clean] };
}
export function drop(all: Files, container: string, id: string): Files {
  const list = (all[container] ?? []).filter(t => t.id !== id), { [container]: _, ...others } = all;
  return list.length ? { ...others, [container]: list } : others;
}
export function forget(all: Files, container: string): Files { const { [container]: gone, ...files } = all; return gone ? files : all; }

/** How long to wait for a window after its app was asked for: 15 seconds, and as long again whenever something happens, such
 * as a dialog to sign in; never more than a minute (PRD, table 7-3). */
export function patience(start: number, quiet = 15_000, most = 60_000) {
  let end = start + quiet;
  return { heard: (now: number) => { end = Math.max(end, Math.min(now + quiet, start + most)); }, over: (now: number) => now >= end };
}
