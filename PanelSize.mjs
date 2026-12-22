// panel-size.ts
function parseSize(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return null;
  const { width, height } = value;
  return Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1 && width <= 16384 && height <= 16384 ? { width, height } : null;
}
function fitSize(width, height, screenWidth, screenHeight, availableWidth, availableHeight, unit = 1) {
  const maxWidth = Math.max(1, Math.floor(Math.min(500 * unit, screenWidth || width, availableWidth || width)));
  const maxHeight = Math.max(1, Math.floor(Math.min((screenHeight || height) * 0.8, availableHeight || height)));
  return {
    width: Math.round(Math.min(maxWidth, Math.max(Math.min(280 * unit, maxWidth), width))),
    height: Math.round(Math.min(maxHeight, Math.max(Math.min(240 * unit, maxHeight), height)))
  };
}
function heldEnd(bar, align, origin, size, screen, margin) {
  if (bar)
    return bar;
  if (align === "start" || align === "end")
    return align;
  if (origin <= margin + 1)
    return "start";
  return origin + size >= screen - margin - 1 ? "end" : "";
}
function growth(held) {
  return held === "end" ? -1 : held === "start" ? 1 : 2;
}
export {
  parseSize,
  heldEnd,
  growth,
  fitSize
};
