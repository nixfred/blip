// Rebuild the QML module: bun build wheel-travel.ts --target browser --format esm --outfile WheelTravel.mjs
/**
 * How far one scroll event moves a list, and whether a mouse wheel sent it.
 *
 * Qt hands a wheel handler two distances: `pixelDelta`, in pixels, and
 * `angleDelta`, which is 120 for one notch of a wheel. Blip moves a list by
 * the pixels for a finger on a touchpad and by the angle for a wheel, 120 px
 * a notch, and it used to tell the two apart by whether the event had a pixel
 * distance at all: Qt's Wayland platform gave a wheel none. From Qt 6.12 it
 * gives every scroll both (qtbase d19bd66, "wayland: Always populate
 * pixelDelta for axis scroll events"), and a notch is 15 px there. So a notch
 * moved 15 px where it was built to move 120, and a flick of forty notches
 * took a conversation 600 px, not 4800 (Jon, 2026-12-16: scrolling with the
 * wheel "feels very belabored").
 *
 * What still tells them apart is the event's phase, and it is what Qt's own
 * Flickable goes by: a finger's scroll is a gesture, with a begin, updates and
 * an end, and a wheel's notch is none of those. Measured through Hyprland
 * 0.57.2 and Qt 6.12.1 with a virtual pointer, as (pixelDelta, angleDelta,
 * phase):
 *
 *   a notch of a wheel          (15, 120, 0)   before Qt 6.12: (0, 120, 0)
 *   a finger, 4 px              ( 4,  48, 2)   after (0, 0, 1), before (0, 0, 3)
 *   a finger, under a pixel     ( 0,   5, 2)   and (1, 5, 2) when Qt's carry is whole
 *   a continuous source, 7.5 px ( 8,  90, 0)
 *
 * Two things follow from going by the phase, both as in Flickable. A finger
 * moving under a pixel an event is moved by its pixels and nothing else: the
 * old rule took an event whose pixels rounded to nothing for a wheel's and
 * moved it by the angle, so eight events of 0.4 px moved a list 28 px. And a
 * continuous source (a trackpoint's scroll button) has no phase, so it counts
 * as a wheel and moves by its angle, twelve times its pixels, where Blip used
 * to move it by the pixels. That one is not measured on a real device; its
 * speed is `scroll_gain`'s now.
 */

/** Qt::NoScrollPhase: the event is not part of a gesture. */
export const NO_SCROLL_PHASE = 0;

/** Did a mouse wheel send this event? `phase` is the event's own; a Qt whose
 *  event has none is asked the old way, by whether there is a pixel distance. */
export function fromWheel(pixelY: number, phase: unknown): boolean {
  return typeof phase === "number" ? phase === NO_SCROLL_PHASE : pixelY === 0;
}

/** The pixels this event moves a list: a wheel's angle (120 a notch) times
 *  the wheel's gain, a finger's pixels times the touchpad's. The sign is the
 *  event's, so the caller takes it from the list's position. */
export function wheelTravel(pixelY: number, angleY: number, phase: unknown, wheelGain: number, touchpadGain: number): number {
  return fromWheel(pixelY, phase) ? angleY * wheelGain : pixelY * touchpadGain;
}
