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

/**
 * The wheel's pace, for `scroll_accel=` (Jon, 2026-12-16: 120 px for one slow
 * notch was "way too many lines", and a notch small enough to read by made a
 * spin of the wheel go nowhere: "it needs a velocity curve").
 *
 * `scroll_gain` sets what one notch moves. With `scroll_accel=N` that is what
 * a SLOW notch moves, and a notch that comes at speed moves up to N times as
 * far. It is still direct: every event moves the list at once, by a distance
 * that depends on how fast the wheel is turning. Nothing is animated.
 *
 * The pace is a count of the notches turned lately in which each one fades
 * (to 37% after PACE_FADE_MS), so it needs no window of past events and a
 * burst that the event loop delivers all at once counts the same as one that
 * arrived spread out. One notch alone is 1. A wheel turning steadily at R
 * notches a second settles near R * 0.15 + 0.5: clicking through a
 * conversation at 5 a second is 1.4, a brisk roll at 20 a second 3.5, a
 * freewheeling spin at 90 a second 14. Up to PACE_SLOW a notch is worth
 * itself; from PACE_FAST it is worth the whole multiple; between them the
 * multiple grows evenly, so the first dozen notches of a spin carry the list
 * up to speed and there is no step.
 */
export const PACE_FADE_MS = 150;
export const PACE_SLOW = 2;
export const PACE_FAST = 9.5;

/** What is kept between a list's wheel events: when the last one came, the
 *  pace after it, and which way it turned. */
export interface WheelPace { at: number; level: number; dir: number }

/** The pace after one more wheel event of `angleY` (120 a notch) at `now`
 *  (ms). A turn the other way starts from nothing. */
export function paceAfter(pace: WheelPace | null | undefined, angleY: number, now: number): WheelPace {
  const dir = Math.sign(angleY);
  if (dir === 0) return pace ? pace : { at: now, level: 0, dir: 0 };
  let level = 0;
  if (pace && pace.dir === dir) level = pace.level * Math.exp(-Math.max(0, now - pace.at) / PACE_FADE_MS);
  return { at: now, level: level + Math.abs(angleY) / 120, dir };
}

/** How many times its own distance a notch at this pace moves: 1 for a slow
 *  one, `top` at speed. A `top` that is not above 1 is no acceleration. */
export function paceGain(level: number, top: number): number {
  if (!(top > 1)) return 1;
  const share = Math.max(0, Math.min(1, (level - PACE_SLOW) / (PACE_FAST - PACE_SLOW)));
  return 1 + (top - 1) * share;
}

/**
 * The coast after a finger lifts, for `touchpad_momentum=on` (Jon, 2026-12-16:
 * "momentum scroll / flick a trackpad").
 *
 * A finger moves a list as far as it moves, and stops it dead when it lifts:
 * a flick goes no further than the finger did. The compositor sends no
 * momentum of its own (libinput leaves it to the application), so with the
 * key on Blip coasts: when the gesture ends (`Qt.ScrollEnd`) the list goes on
 * from the speed the finger had, slowing to a stop.
 *
 * The speed is kept as the finger's pixels lately, each event fading (37%
 * left after SPEED_FADE_MS), which is a speed without a window of events and
 * forgets a finger that rested before it lifted. Under COAST_MIN a lift is a
 * stop: a finger placing the list must be able to leave it there. The coast
 * is `speed * COAST_FADE_MS` long and takes COAST_MS; eased out as a cubic
 * over three times the fade, it starts at exactly the speed the finger had,
 * so the list does not jump or stall where the finger lets go.
 *
 * NOT measured on a real touchpad: the numbers are the usual ones for a list
 * that coasts, and the events are a virtual pointer's.
 */
export const SPEED_FADE_MS = 60;
export const COAST_FADE_MS = 325;
export const COAST_MS = 3 * COAST_FADE_MS;
/** px a second: under this a lift is a stop, over the other it is that. */
export const COAST_MIN = 300;
export const COAST_MAX = 8000;

/** What is kept through a finger's gesture: when its last event came and the
 *  pixels it has moved lately, faded. */
export interface FingerSpeed { at: number; sum: number }

/** The speed after one more event of `pixels` at `now` (ms). */
export function speedAfter(speed: FingerSpeed | null | undefined, pixels: number, now: number): FingerSpeed {
  const kept = speed ? speed.sum * Math.exp(-Math.max(0, now - speed.at) / SPEED_FADE_MS) : 0;
  return { at: now, sum: kept + pixels };
}

/** How far a list coasts when the finger lifts at `now`, in pixels with the
 *  finger's sign; 0 when it was slow, had rested, or never moved. */
export function coastFrom(speed: FingerSpeed | null | undefined, now: number): number {
  if (!speed) return 0;
  const perSecond = speed.sum * Math.exp(-Math.max(0, now - speed.at) / SPEED_FADE_MS) / SPEED_FADE_MS * 1000;
  if (!(Math.abs(perSecond) >= COAST_MIN)) return 0;
  return Math.max(-COAST_MAX, Math.min(COAST_MAX, perSecond)) * COAST_FADE_MS / 1000;
}
