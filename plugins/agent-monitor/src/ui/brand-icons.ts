// Crisp inline SVG brand badges for each AI Agent family (Claude, Anti-gravity, Codex, DeepSeek, Cursor, Gemini, OpenCode).
import type { AgentFamily, SessionState } from '../types.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag: string, attrs: Record<string, string | number>, children: SVGElement[] = []): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  for (const c of children) node.appendChild(c);
  return node;
}

export const BRAND_COLOR: Record<AgentFamily, string> = {
  claude: '#e08b63',
  antigravity: '#7bb2ff',
  codex: '#5eead4',
  deepseek: '#7cb7ff',
  cursor: '#cbd5e1',
  gemini: '#a5b4fc',
  opencode: '#94a3b8',
  other: '#94a3b8',
};

/** Creates a brand SVG glyph scaled to `size` px inside a rounded app tile or mini platform chip. */
export function createBrandSvg(family: AgentFamily, size = 36): SVGElement {
  const gradId = `ag-g-${Math.random().toString(36).slice(2, 7)}`;

  switch (family) {
    case 'claude':
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#d97757' }),
        // Crisp Claude starburst
        svgEl('g', { stroke: '#fff7ed', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, [
          svgEl('line', { x1: 18, y1: 8.5, x2: 18, y2: 27.5 }),
          svgEl('line', { x1: 8.5, y1: 18, x2: 27.5, y2: 18 }),
          svgEl('line', { x1: 11.3, y1: 11.3, x2: 24.7, y2: 24.7 }),
          svgEl('line', { x1: 24.7, y1: 11.3, x2: 11.3, y2: 24.7 }),
        ]),
        svgEl('circle', { cx: 18, cy: 18, r: 2.3, fill: '#fff7ed' }),
      ]);

    case 'antigravity':
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('defs', {}, [
          svgEl('linearGradient', { id: gradId, x1: 8, y1: 28, x2: 28, y2: 8, gradientUnits: 'userSpaceOnUse' }, [
            svgEl('stop', { offset: '0%', 'stop-color': '#3b82f6' }),
            svgEl('stop', { offset: '45%', 'stop-color': '#22c55e' }),
            svgEl('stop', { offset: '75%', 'stop-color': '#f59e0b' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#ef4444' }),
          ]),
        ]),
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#f8fafc' }),
        // Antigravity colorful arch
        svgEl('path', {
          d: 'M10.5 26.2C12.4 18.2 15.2 10.8 18 10.8C20.8 10.8 23.6 18.2 25.5 26.2C23.1 24.2 20.6 22.8 18 22.8C15.4 22.8 12.9 24.2 10.5 26.2Z',
          stroke: `url(#${gradId})`,
          'stroke-width': 3.2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      ]);

    case 'codex':
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#18181b', stroke: 'rgba(255,255,255,0.16)', 'stroke-width': 1 }),
        svgEl('circle', { cx: 18, cy: 18, r: 7.5, stroke: '#f8fafc', 'stroke-width': 2.1 }),
        svgEl('path', {
          d: 'M14.5 14.5L21.5 21.5M21.5 14.5L14.5 21.5M18 10.5V25.5',
          stroke: '#5eead4',
          'stroke-width': 1.7,
          'stroke-linecap': 'round',
        }),
        svgEl('circle', { cx: 18, cy: 18, r: 3.1, fill: '#18181b', stroke: '#f8fafc', 'stroke-width': 1.8 }),
      ]);

    case 'deepseek':
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#2563eb' }),
        svgEl('path', {
          d: 'M9.5 19.5C11.5 13.5 16.8 11.5 21.5 13C24.5 14 26.2 16.5 26.5 19.5C24.5 22.5 20.5 24.5 15.5 24C12.5 23.7 10.3 22 9.5 19.5Z',
          stroke: '#eff6ff',
          'stroke-width': 2.2,
          'stroke-linejoin': 'round',
        }),
        svgEl('circle', { cx: 21.5, cy: 17.5, r: 1.5, fill: '#eff6ff' }),
      ]);

    case 'cursor':
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#18181b', stroke: 'rgba(255,255,255,0.16)', 'stroke-width': 1 }),
        svgEl('polygon', { points: '18,8.5 27,13.6 27,22.4 18,27.5 9,22.4 9,13.6', stroke: '#f8fafc', 'stroke-width': 1.9, 'stroke-linejoin': 'round' }),
        svgEl('path', { d: 'M18 8.5V18M18 18L27 13.6M18 18L9 13.6', stroke: '#94a3b8', 'stroke-width': 1.5 }),
      ]);

    case 'gemini':
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#312e81' }),
        svgEl('path', {
          d: 'M18 8.5C18.8 14.2 21.8 17.2 27.5 18C21.8 18.8 18.8 21.8 18 27.5C17.2 21.8 14.2 18.8 8.5 18C14.2 17.2 17.2 14.2 18 8.5Z',
          fill: '#c7d2fe',
        }),
      ]);

    case 'opencode':
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#27272a', stroke: 'rgba(255,255,255,0.15)', 'stroke-width': 1 }),
        svgEl('path', {
          d: 'M13.5 13L9.5 18L13.5 23M22.5 13L26.5 18L22.5 23M19.5 12L16.5 24',
          stroke: '#f4f4f5',
          'stroke-width': 2.1,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      ]);

    default:
      return svgEl('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' }, [
        svgEl('rect', { width: 36, height: 36, rx: 9.5, fill: '#27272a' }),
        svgEl('path', {
          d: 'M9 19H13.5L16 13L19.5 23L22 17L24 19H27',
          stroke: '#38bdf8',
          'stroke-width': 2.2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      ]);
  }
}

/** Creates the 36x36 brand avatar tile with a cutout bottom-right status dot (green/amber/red/blue/gray). */
export function createAvatarWithStatus(family: AgentFamily, state: SessionState, unread: boolean, size = 36): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'am-avatar';
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  wrap.appendChild(createBrandSvg(family, size));

  const dot = document.createElement('span');
  const tone = state === 'stalled'
    ? 'stalled'
    : state === 'waiting'
      ? 'waiting'
      : state === 'running'
        ? 'running'
        : unread
          ? 'unread'
          : 'idle';
  dot.className = `am-avatar-dot ${tone}`;
  wrap.appendChild(dot);
  return wrap;
}
