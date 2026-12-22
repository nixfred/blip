// Rebuild: bun build panel-size.ts --target browser --format esm --outfile PanelSize.mjs
export interface PanelSize { width: number; height: number }
export function parseSize(value: unknown): PanelSize | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const {width,height} = value as PanelSize;
  return Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1
    && width <= 16384 && height <= 16384 ? {width,height} : null;
}
/** `unit` is one of these limits' pixels at the desktop's text size, so larger text gets a card with room for as many words. */
export function fitSize(width:number,height:number,screenWidth:number,screenHeight:number,availableWidth:number,availableHeight:number,unit=1): PanelSize {
  const maxWidth = Math.max(1, Math.floor(Math.min(500 * unit, screenWidth || width, availableWidth || width)));
  const maxHeight = Math.max(1, Math.floor(Math.min((screenHeight || height) * .8, availableHeight || height)));
  return {
    width: Math.round(Math.min(maxWidth, Math.max(Math.min(280 * unit,maxWidth),width))),
    height: Math.round(Math.min(maxHeight, Math.max(Math.min(240 * unit,maxHeight),height))),
  };
}
/** Which end of the card stays put along one axis as its size changes: "start" (left, top), "end"
 *  (right, bottom), or "" when it grows from its middle. `bar` is the edge the bar is on when it lies
 *  across this axis; `align` is Omarchy's own rule for the section of the bar the icon is in, and an
 *  Omarchy without one leaves the place to say: a centred card up against the display's edge is held there. */
export type HeldEnd = "start" | "end" | "";
export function heldEnd(bar: HeldEnd, align: unknown, origin: number, size: number, screen: number, margin: number): HeldEnd {
  if (bar) return bar;
  if (align === "start" || align === "end") return align;
  if (origin <= margin + 1) return "start";
  return origin + size >= screen - margin - 1 ? "end" : "";
}
/** How much a card grows for each pixel the grip on its free side is dragged. */
export function growth(held: HeldEnd): number { return held === "end" ? -1 : held === "start" ? 1 : 2; }
