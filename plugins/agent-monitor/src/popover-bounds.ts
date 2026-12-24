// Pure multi-monitor positioning helper that horizontally centers the menu-bar Popover
// directly underneath the clicked menu-bar icon (and keeps it strictly within screen bounds).

export interface ScreenBox {
  x: number;
  y: number;
  width: number;
  height: number;
  vx: number;
  vy: number;
  vw: number;
  vh: number;
}

export interface PointerSnapshot {
  x: number;
  y: number;
  screens: ScreenBox[];
}

export interface PopoverBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const EDGE_MARGIN = 8;
const MENU_BAR_GAP = 4;
const DEFAULT_MENU_BAR_HEIGHT = 30;

/** Finds the display containing `(x, y)`, falling back to nearest horizontal screen or primary. */
export function pickScreenForPoint(x: number, y: number, screens: ScreenBox[]): ScreenBox | null {
  if (!screens.length) return null;
  const exact = screens.find(s => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height);
  if (exact) return exact;
  let best = screens[0];
  let bestDist = Infinity;
  for (const s of screens) {
    const cx = Math.min(Math.max(x, s.x), s.x + s.width);
    const cy = Math.min(Math.max(y, s.y), s.y + s.height);
    const dist = Math.hypot(x - cx, y - cy);
    if (dist < bestDist) {
      bestDist = dist;
      best = s;
    }
  }
  return best;
}

/**
 * Computes popover bounds centered horizontally under `anchorX` (usually the clicked menu-bar
 * icon center / cursor X) and anchored right below that display's menu bar.
 */
export function computePopoverBounds(
  pointer: PointerSnapshot | null,
  preferredWidth: number,
  preferredHeight: number,
  options?: { centerOnScreen?: boolean },
): PopoverBounds | null {
  if (!pointer || !pointer.screens.length) return null;
  const screen = pickScreenForPoint(pointer.x, pointer.y, pointer.screens);
  if (!screen) return null;

  const menuBarBottom = screen.vy > screen.y ? screen.vy : screen.y + DEFAULT_MENU_BAR_HEIGHT;
  const availWidth = Math.max(240, screen.vw - EDGE_MARGIN * 2);
  const width = Math.min(preferredWidth, availWidth);
  const bottomEdge = screen.vy + screen.vh;
  const availHeight = Math.max(280, bottomEdge - menuBarBottom - EDGE_MARGIN);
  const height = Math.max(320, Math.min(preferredHeight, availHeight));

  const anchorX = options?.centerOnScreen
    ? screen.vx + screen.vw / 2
    : pointer.x;

  const rawX = anchorX - width / 2;
  const minX = screen.vx + EDGE_MARGIN;
  const maxX = screen.vx + screen.vw - width - EDGE_MARGIN;
  const x = Math.round(Math.min(Math.max(rawX, minX), Math.max(minX, maxX)));
  const y = Math.round(menuBarBottom + MENU_BAR_GAP);

  return { x, y, width: Math.round(width), height: Math.round(height) };
}
