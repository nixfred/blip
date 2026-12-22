// Rebuild: bun build sidebar-width.ts --target browser --format esm --outfile SidebarWidth.mjs
/**
 * How wide the window's list is, from the width asked of it by dragging. Messages on macOS 27
 * measured 399, 239 and 93, divider included, for its widest, its narrowest and its rail of avatars;
 * these are those, in round numbers. `unit` is one of those points at the desktop's text size.
 */
export const RAIL = 92;
export const LEAST = 240;
const MOST = 400;
const CONVERSATION = 340;   // what the right pane keeps

export function sidebarWidth(asked: number, windowWidth: number, unit: number): number {
  if (asked < ((RAIL + LEAST) / 2) * unit) return Math.round(RAIL * unit);
  const least = Math.round(LEAST * unit);
  const most = Math.min(MOST * unit, Math.max(least, windowWidth - CONVERSATION * unit));
  return Math.round(Math.max(least, Math.min(most, asked)));
}
export function isRail(width: number, unit: number): boolean { return width < LEAST * unit - 1; }
/** A width read back from window.json: a number a drag could have left, or 0 for "never dragged". */
export function savedSidebar(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 4096 ? value : 0;
}
