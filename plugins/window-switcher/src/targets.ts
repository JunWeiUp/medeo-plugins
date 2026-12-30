// What a container opens with its app: files and folders the user picked, and addresses. Plain functions over plain data.
//
// Medeo keeps the path of a file and gives an id for it, which is good on this computer only: files are stored here
// (`files`). Addresses go along with the container (`workspaces`, src/workspaces.ts).
import { isObject, tidy } from './text.ts';

export interface Target { id: string; kind: 'file' | 'folder'; name: string }
export interface Files { version: 2; /** By container. */ files: Record<string, Target[]>; [more: string]: unknown }
export const NONE: Files = { version: 2, files: {} };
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
/** Undefined for what this version did not write: it is left alone then. */
export function parse(value: Record<string, unknown>): Files | undefined {
  if (!isObject(value.files)) return undefined;
  const files: Files['files'] = {};
  for (const [container, list] of Object.entries(value.files)) {
    const good = (Array.isArray(list) ? list : []).flatMap(entry => target(entry) ?? []);
    if (good.length) files[container] = good.slice(0, MOST);
  }
  return { ...value, version: 2, files };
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
function nameOf(url: string): string {
  const { protocol, host, pathname } = new URL(url);
  return /^https?:$/.test(protocol) ? `${host}${pathname === '/' ? '' : pathname}` : url;
}
export const itemsOf = (container: string, { files }: Files, extras: Record<string, { urls?: unknown }>): Item[] => [
  ...(files[container] ?? []).map(({ id, kind, name }): Item => ({ kind, name, target: id })),
  ...urlsOf(extras[container]).map((url): Item => ({ kind: 'address', name: nameOf(url), target: url })),
].slice(0, MOST);
export const urlsOf = (extra?: { urls?: unknown }): string[] => (Array.isArray(extra?.urls) ? extra.urls : []).flatMap(url => (typeof url === 'string' && address(url)) || []);

export function add(all: Files, container: string, entry: Target): Files {
  const clean = target(entry), list = all.files[container] ?? [];
  if (!clean || list.length >= MOST || list.some(t => t.id === clean.id)) return all;
  return { ...all, files: { ...all.files, [container]: [...list, clean] } };
}
export function drop(all: Files, container: string, id: string): Files {
  const list = (all.files[container] ?? []).filter(t => t.id !== id), { [container]: _, ...others } = all.files;
  return { ...all, files: list.length ? { ...others, [container]: list } : others };
}
/** Containers that go by another id now. */
export const rename = (all: Files, ids: ReadonlyMap<string, string>): Files => Object.keys(all.files).some(id => ids.has(id))
  ? { ...all, files: Object.fromEntries(Object.entries(all.files).map(([id, list]) => [ids.get(id) ?? id, list])) } : all;
export function forget(all: Files, container: string): Files {
  const { [container]: gone, ...files } = all.files;
  return gone ? { ...all, files } : all;
}

/** How long to wait for a window after its app was asked for: 15 seconds, and as long again whenever something happens, such
 * as a dialog to sign in; never more than a minute. */
export function patience(start: number, quiet = 15_000, most = 60_000) {
  let end = start + quiet;
  return { heard: (now: number) => { end = Math.max(end, Math.min(now + quiet, start + most)); }, over: (now: number) => now >= end };
}
