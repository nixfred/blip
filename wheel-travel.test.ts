import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { COAST_FADE_MS, COAST_MAX, COAST_MIN, COAST_MS, NO_SCROLL_PHASE, PACE_FADE_MS, PACE_FAST, PACE_SLOW, SPEED_FADE_MS, coastFrom, fromWheel, paceAfter, paceGain, speedAfter, wheelTravel,
  type FingerSpeed, type WheelPace } from "./wheel-travel";

// Qt::ScrollPhase, as a wheel handler reads it.
const BEGIN = 1, UPDATE = 2, END = 3, MOMENTUM = 4;

// What MouseArea.onWheel was handed, measured through Hyprland 0.57.2 and
// Qt 6.12.1 with a virtual pointer: [pixelDelta.y, angleDelta.y, phase].
const NOTCH = [15, 120, NO_SCROLL_PHASE] as const;
const NOTCH_BEFORE_6_12 = [0, 120, NO_SCROLL_PHASE] as const;
const FINGER = [4, 48, UPDATE] as const;
const CONTINUOUS = [8, 90, NO_SCROLL_PHASE] as const;

function travel(event: readonly [number, number, unknown], wheelGain = 1, touchpadGain = 1): number {
  return wheelTravel(event[0], event[1], event[2], wheelGain, touchpadGain);
}

test("a notch of a wheel is 120 px, with or without Qt's pixel distance", () => {
  // Qt 6.12 gives a wheel a pixel distance too, 15 px a notch. Taking it for
  // a touchpad's is what made a notch 15 px.
  expect(travel(NOTCH)).toBe(120);
  expect(travel(NOTCH_BEFORE_6_12)).toBe(120);
  expect(travel([-15, -120, NO_SCROLL_PHASE])).toBe(-120);
  // two notches in one event, as a fast wheel sends
  expect(travel([30, 240, NO_SCROLL_PHASE])).toBe(240);
  expect(fromWheel(NOTCH[0], NOTCH[2])).toBe(true);
  expect(fromWheel(NOTCH_BEFORE_6_12[0], NOTCH_BEFORE_6_12[2])).toBe(true);
});

test("a flick of forty notches is forty notches", () => {
  let moved = 0;
  for (let i = 0; i < 40; i++) moved += travel(NOTCH);
  expect(moved).toBe(4800);
});

test("a finger moves a list by its pixels", () => {
  expect(travel(FINGER)).toBe(4);
  expect(travel([-4, -48, UPDATE])).toBe(-4);
  expect(travel([3, 36, MOMENTUM])).toBe(3);
  expect(fromWheel(FINGER[0], FINGER[2])).toBe(false);
  // the gesture's first and last events carry nothing
  expect(travel([0, 0, BEGIN])).toBe(0);
  expect(travel([0, 0, END])).toBe(0);
});

test("a finger moving under a pixel an event is not taken for a wheel", () => {
  // Eight events of 0.4 px, as measured: Qt rounds five of them to no pixels
  // and carries the rest forward, and every one has an angle of 5. Moved by
  // the angle whenever the pixels were nothing, 3.2 px of finger was 28 px.
  const slow: [number, number, number][] = [[0, 5, UPDATE], [1, 5, UPDATE], [0, 5, UPDATE], [1, 5, UPDATE],
    [0, 5, UPDATE], [0, 5, UPDATE], [1, 5, UPDATE], [0, 5, UPDATE]];
  expect(slow.reduce((sum, event) => sum + travel(event), 0)).toBe(3);
  for (const event of slow) expect(fromWheel(event[0], event[2])).toBe(false);
});

test("a source with no phase is a wheel, as it is to Qt's own lists", () => {
  // a trackpoint's scroll button: pixels and an angle of twelve times them
  expect(fromWheel(CONTINUOUS[0], CONTINUOUS[2])).toBe(true);
  expect(travel(CONTINUOUS)).toBe(90);
});

test("each gain is its own device's", () => {
  expect(travel(NOTCH, 0.25, 3)).toBe(30);
  expect(travel(FINGER, 0.25, 3)).toBe(12);
  // the draft's field: one line a notch, a finger 1:1
  const line = 17;
  expect(travel(NOTCH, line / 120, 1)).toBe(line);
  expect(travel(FINGER, line / 120, 1)).toBe(4);
});

test("an event that has no phase is asked the old way", () => {
  // A Qt whose wheel event says nothing of its phase: no pixel distance is a wheel.
  for (const phase of [undefined, null, "0"]) {
    expect(fromWheel(0, phase)).toBe(true);
    expect(fromWheel(4, phase)).toBe(false);
    expect(wheelTravel(0, 120, phase, 1, 1)).toBe(120);
    expect(wheelTravel(4, 48, phase, 1, 1)).toBe(4);
  }
});

// A turn of the wheel, `notches` evenly over `seconds`: how far it moves a
// list where a slow notch moves `base` px and one at speed up to `top` times that.
function turn(notches: number, seconds: number, base: number, top: number): number {
  let pace: WheelPace | null = null, moved = 0;
  for (let i = 0; i < notches; i++) {
    pace = paceAfter(pace, 120, notches > 1 ? (i * seconds * 1000) / (notches - 1) : 0);
    moved += base * paceGain(pace.level, top);
  }
  return Math.round(moved);
}

test("a slow notch is its own distance, however many of them", () => {
  expect(turn(1, 0, 30, 4)).toBe(30);
  // one every 300 ms, and five a second: reading speed
  expect(turn(3, 0.6, 30, 4)).toBe(90);
  expect(turn(5, 0.8, 30, 4)).toBe(150);
  // ten a second is where it starts to count
  expect(turn(10, 0.9, 30, 4)).toBeGreaterThanOrEqual(300);
  expect(turn(10, 0.9, 30, 4)).toBeLessThan(310);
});

test("a spin of the wheel carries the list, by turns as they were measured", () => {
  // Jon's wheel, 2026-12-16 (libinput, one notch an event): rolls of 14 to 19
  // notches a second, flicks of 75 to 120, a free spin of 136.
  expect(turn(19, 1.39, 30, 4)).toBe(654);
  expect(turn(14, 0.73, 30, 4)).toBe(554);
  expect(turn(21, 0.28, 30, 4)).toBe(1783);
  expect(turn(40, 0.44, 30, 4)).toBe(4153);
  expect(turn(55, 0.46, 30, 4)).toBe(6014);
  expect(turn(796, 5.85, 30, 4)).toBe(94954);
  // never more than the multiple, never less than a slow notch's distance
  for (const [notches, seconds] of [[1, 0], [7, 0.13], [40, 0.44], [796, 5.85]]) {
    expect(turn(notches, seconds, 30, 4)).toBeGreaterThanOrEqual(notches * 30);
    expect(turn(notches, seconds, 30, 4)).toBeLessThanOrEqual(notches * 120);
  }
});

test("without the key every notch is its own distance", () => {
  for (const top of [1, 0, 0.5, NaN]) {
    expect(paceGain(50, top)).toBe(1);
    expect(turn(40, 0.44, 30, top)).toBe(1200);
  }
});

test("the multiple grows evenly between slow and fast, with no step", () => {
  expect(paceGain(0, 4)).toBe(1);
  expect(paceGain(PACE_SLOW, 4)).toBe(1);
  expect(paceGain(PACE_FAST, 4)).toBe(4);
  expect(paceGain(1000, 4)).toBe(4);
  expect(paceGain((PACE_SLOW + PACE_FAST) / 2, 4)).toBe(2.5);
  let last = 1;
  for (let level = 0; level <= 12; level += 0.05) {
    const gain = paceGain(level, 4);
    expect(gain - last).toBeLessThan(0.03);
    expect(gain).toBeGreaterThanOrEqual(last);
    last = gain;
  }
});

test("the pace fades, turns over with the wheel, and counts a burst as it would spread out", () => {
  const one = paceAfter(null, 120, 1000);
  expect(one).toEqual({ at: 1000, level: 1, dir: 1 });
  // after the fade time a notch is worth 37% of itself
  expect(paceAfter(one, 120, 1000 + PACE_FADE_MS).level).toBeCloseTo(1 + Math.exp(-1), 10);
  // a second later it is gone
  expect(paceAfter(one, 120, 2000).level).toBeCloseTo(1, 2);
  // the other way starts from nothing
  expect(paceAfter({ at: 1000, level: 9, dir: 1 }, -120, 1010)).toEqual({ at: 1010, level: 1, dir: -1 });
  // two notches in one event, as a fast wheel sends, are two
  expect(paceAfter(null, 240, 0).level).toBe(2);
  // a quarter notch of a hi-res wheel is a quarter
  expect(paceAfter(null, 30, 0).level).toBe(0.25);
  // five events the event loop hands over at once count five, not infinitely fast
  let pace: WheelPace | null = null;
  for (let i = 0; i < 5; i++) pace = paceAfter(pace, 120, 5000);
  expect(pace!.level).toBe(5);
  // an event with no vertical angle changes nothing, and a clock that steps back fades nothing
  expect(paceAfter(one, 0, 1500)).toBe(one);
  expect(paceAfter(one, 120, 900).level).toBe(2);
  expect(paceAfter(undefined, 0, 7)).toEqual({ at: 7, level: 0, dir: 0 });
});

// A finger moving `pixels` every `every` ms, `events` times, lifting `lift` ms
// after its last event: how far the list coasts on.
function flick(events: number, pixels: number, every: number, lift = every): number {
  let speed: FingerSpeed | null = null;
  for (let i = 0; i < events; i++) speed = speedAfter(speed, pixels, i * every);
  return coastFrom(speed, (events - 1) * every + lift);
}

test("a finger that lifts at speed leaves the list coasting, about a third of a second's worth", () => {
  // 16 px every 8 ms is 2000 px a second: the coast is near speed * COAST_FADE_MS
  const coast = flick(25, 16, 8);
  expect(coast).toBeGreaterThan(2000 * COAST_FADE_MS / 1000 * 0.8);
  expect(coast).toBeLessThan(2000 * COAST_FADE_MS / 1000 * 1.1);
  // the other way is the same, the other way
  expect(flick(25, -16, 8)).toBeCloseTo(-coast, 9);
  // twice as fast coasts twice as far
  expect(flick(25, 32, 8)).toBeCloseTo(2 * coast, 9);
  // the same speed in fewer, larger events (a slower touchpad) coasts about as far
  expect(flick(8, 60, 30)).toBeGreaterThan(coast * 0.7);
  expect(flick(8, 60, 30)).toBeLessThan(coast * 1.3);
  // eased out as a cubic over COAST_MS, the coast starts at the speed it was worked out from
  expect(COAST_MS).toBe(3 * COAST_FADE_MS);
});

test("a slow finger, and one that rested before it lifted, stop the list where they leave it", () => {
  // 1 px every 8 ms is 125 px a second: placing the list, not throwing it
  expect(flick(40, 1, 8)).toBe(0);
  // just under and just over the least speed that coasts
  const at = (perSecond: number) => coastFrom({ at: 0, sum: perSecond * SPEED_FADE_MS / 1000 }, 0);
  expect(at(COAST_MIN - 1)).toBe(0);
  expect(at(COAST_MIN)).toBeCloseTo(COAST_MIN * COAST_FADE_MS / 1000, 9);
  expect(at(-COAST_MIN)).toBeCloseTo(-COAST_MIN * COAST_FADE_MS / 1000, 9);
  // fast, then a quarter second with the finger still down
  expect(flick(25, 16, 8, 250)).toBe(0);
  // no gesture, and a gesture that never moved
  expect(coastFrom(null, 100)).toBe(0);
  expect(coastFrom(undefined, 100)).toBe(0);
  expect(coastFrom(speedAfter(null, 0, 0), 5)).toBe(0);
});

test("a coast is never longer than the top speed's", () => {
  expect(flick(25, 400, 8)).toBe(COAST_MAX * COAST_FADE_MS / 1000);
  expect(flick(25, -400, 8)).toBe(-COAST_MAX * COAST_FADE_MS / 1000);
});

test("the finger's speed fades, and a clock that steps back fades nothing", () => {
  const one = speedAfter(null, 10, 1000);
  expect(one).toEqual({ at: 1000, sum: 10 });
  expect(speedAfter(one, 10, 1000 + SPEED_FADE_MS).sum).toBeCloseTo(10 + 10 * Math.exp(-1), 10);
  expect(speedAfter(one, 10, 900).sum).toBe(20);
  // a finger that turns round takes its speed with it
  expect(speedAfter(speedAfter(null, 50, 0), -50, 0).sum).toBe(0);
});

test("the deployed QML module agrees with wheel-travel.ts", async () => {
  const runtime = await import("./WheelTravel.mjs");
  expect(runtime.NO_SCROLL_PHASE).toBe(NO_SCROLL_PHASE);
  expect([runtime.PACE_FADE_MS, runtime.PACE_SLOW, runtime.PACE_FAST]).toEqual([PACE_FADE_MS, PACE_SLOW, PACE_FAST]);
  expect([runtime.SPEED_FADE_MS, runtime.COAST_FADE_MS, runtime.COAST_MS, runtime.COAST_MIN, runtime.COAST_MAX])
    .toEqual([SPEED_FADE_MS, COAST_FADE_MS, COAST_MS, COAST_MIN, COAST_MAX]);
  let speed: FingerSpeed | null = null, their: FingerSpeed | null = null;
  for (let i = 0; i < 40; i++) {
    const pixels = i < 20 ? 16 : i < 30 ? 1 : -40;
    speed = speedAfter(speed, pixels, i * 9);
    their = runtime.speedAfter(their, pixels, i * 9);
    expect(their).toEqual(speed);
    for (const lift of [0, 8, 60, 400]) expect(runtime.coastFrom(their, i * 9 + lift)).toBe(coastFrom(speed, i * 9 + lift));
  }
  let mine: WheelPace | null = null, theirs: WheelPace | null = null;
  for (let i = 0; i < 60; i++) {
    const angle = i === 30 ? -120 : i % 7 === 0 ? 240 : 120;
    mine = paceAfter(mine, angle, i * 13);
    theirs = runtime.paceAfter(theirs, angle, i * 13);
    expect(theirs).toEqual(mine);
    for (const top of [1, 2.5, 4, 10]) expect(runtime.paceGain(theirs!.level, top)).toBe(paceGain(mine.level, top));
  }
  for (const pixel of [-30, -15, -4, -1, 0, 1, 4, 15, 30]) {
    for (const angle of [-240, -120, -48, -5, 0, 5, 48, 120, 240]) {
      for (const phase of [NO_SCROLL_PHASE, BEGIN, UPDATE, END, MOMENTUM, undefined, null]) {
        expect(runtime.fromWheel(pixel, phase)).toBe(fromWheel(pixel, phase));
        for (const [wheelGain, touchpadGain] of [[1, 1], [0.25, 0.5], [10, 0.05]]) {
          expect(runtime.wheelTravel(pixel, angle, phase, wheelGain, touchpadGain))
            .toBe(wheelTravel(pixel, angle, phase, wheelGain, touchpadGain));
        }
      }
    }
  }
});

test("the view's three wheel handlers ask it, and nothing reads the pixel distance to tell a wheel", () => {
  const view = readFileSync(new URL("./BlipView.qml", import.meta.url), "utf8");
  expect(view).toContain('import "WheelTravel.mjs" as WheelTravel');
  const code = view.split("\n").filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
  // the two lists, through the view's gains
  expect(code).toContain('var d = root.wheelTravel(wheel, "list")');
  expect(code).toContain('var d = root.wheelTravel(wheel, "conversation")');
  expect(code).toContain("else if (root.fromWheel(wheel) && root.smoothWheel) threadGlide.by(-d)");
  expect(code).toContain("else if (root.fromWheel(wheel) && root.smoothWheel) root.glideConversation(-d)");
  // the draft's field: a line a notch
  expect(code).toContain("var d = WheelTravel.wheelTravel(wheel.pixelDelta.y, wheel.angleDelta.y, wheel.phase, line / 120, 1)");
  // the event's two distances are read in the two helpers and the draft's handler, and nowhere else
  expect(code.split("wheel.pixelDelta").length - 1).toBe(4);
  expect(code.split("wheel.angleDelta").length - 1).toBe(3);
  expect(code).not.toContain("wheel.pixelDelta.y !== 0");
  expect(code).not.toContain("wheel.pixelDelta.y === 0");
});
