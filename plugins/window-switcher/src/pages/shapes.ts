// The faces of workspaces and groups: the first character of the name, or a line drawing the user has chosen (add. 9.2).
import { el } from './dom.ts';

const SHAPES: Record<string, string> = {
  pen: 'M4 20l1-4L16 5l3 3L8 19z', code: 'M9 7l-5 5 5 5M15 7l5 5-5 5', chat: 'M4 5h16v11H11l-5 4v-4H4z', globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 10h4M4 14h4M16 10h4M16 14h4', book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11', mail: 'M4 6h16v12H4zM4 7l8 6 8-6', calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  folder: 'M3 6h6l2 2h10v11H3z', music: 'M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z', chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3', star: 'M12 4l2.5 5.2 5.5.8-4 4 1 5.7-5-2.7-5 2.7 1-5.7-4-4 5.5-.8z',
  heart: 'M12 20S4 15 4 9a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', camera: 'M3 8h4l2-3h6l2 3h4v11H3zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', case: 'M3 8h18v12H3zM8 8V5h8v3M3 13h18',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20', terminal: 'M4 5h16v14H4zM8 9l3 3-3 3M13 15h4', bolt: 'M13 3L5 14h6l-1 7 8-11h-6z', cart: 'M3 4h3l2 11h10l2-8H7M9 20h.01M17 20h.01',
};
export const NAMES = Object.keys(SHAPES);
export function shape(name: string): SVGSVGElement | undefined {
  if (!Object.hasOwn(SHAPES, name)) return undefined;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'shape'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', SHAPES[name]); svg.append(path);
  return svg;
}
/** Of a workspace: a tile, in one of six colours by its place among the others. */
export function face({ name, icon }: { name: string; icon: string }, at: number): HTMLElement { const e = el('span', { class: `face f${at % 6 + 1}` }, shape(icon) ?? [...name][0]?.toUpperCase()); e.setAttribute('aria-hidden', 'true'); return e; }
