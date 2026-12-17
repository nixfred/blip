import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { NO_SCROLL_PHASE, fromWheel, wheelTravel } from "./wheel-travel";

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

test("the deployed QML module agrees with wheel-travel.ts", async () => {
  const runtime = await import("./WheelTravel.mjs");
  expect(runtime.NO_SCROLL_PHASE).toBe(NO_SCROLL_PHASE);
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
  expect(code.split("var d = root.wheelTravel(wheel)").length - 1).toBe(2);
  expect(code).toContain("if (root.fromWheel(wheel) && root.smoothWheel) threadGlide.by(-d)");
  expect(code).toContain("if (root.fromWheel(wheel) && root.smoothWheel) root.glideConversation(-d)");
  // the draft's field: a line a notch
  expect(code).toContain("var d = WheelTravel.wheelTravel(wheel.pixelDelta.y, wheel.angleDelta.y, wheel.phase, line / 120, 1)");
  // the event's two distances are read in the two helpers and the draft's handler, and nowhere else
  expect(code.split("wheel.pixelDelta").length - 1).toBe(3);
  expect(code.split("wheel.angleDelta").length - 1).toBe(2);
  expect(code).not.toContain("wheel.pixelDelta.y !== 0");
  expect(code).not.toContain("wheel.pixelDelta.y === 0");
});
