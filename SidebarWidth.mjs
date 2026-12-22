// sidebar-width.ts
var RAIL = 92;
var LEAST = 240;
var MOST = 400;
var CONVERSATION = 340;
function sidebarWidth(asked, windowWidth, unit) {
  if (asked < (RAIL + LEAST) / 2 * unit)
    return Math.round(RAIL * unit);
  const least = Math.round(LEAST * unit);
  const most = Math.min(MOST * unit, Math.max(least, windowWidth - CONVERSATION * unit));
  return Math.round(Math.max(least, Math.min(most, asked)));
}
function isRail(width, unit) {
  return width < LEAST * unit - 1;
}
function savedSidebar(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 4096 ? value : 0;
}
export {
  sidebarWidth,
  savedSidebar,
  isRail,
  RAIL,
  LEAST
};
