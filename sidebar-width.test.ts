import { expect, test } from "bun:test";
import { isRail, savedSidebar, sidebarWidth } from "./sidebar-width";

test("a list down to 240 wide, then a rail of avatars", () => {
  expect([1000, 480, 399, 320, 240, 200, 166].map((w) => sidebarWidth(w, 1400, 1))).toEqual([400, 400, 399, 320, 240, 240, 240]);
  expect([165, 92, 10, -50].map((w) => sidebarWidth(w, 1400, 1))).toEqual([92, 92, 92, 92]);
});
test("the conversation keeps its room, and a small window still has a list", () => {
  expect(sidebarWidth(400, 720, 1)).toBe(380);
  expect(sidebarWidth(320, 500, 1)).toBe(240);
});
test("only the rail is a rail, at any text size", () => {
  for (const unit of [0.75, 1, 1.25, 1.5]) {
    expect(isRail(sidebarWidth(100 * unit, 1400, unit), unit)).toBe(true);
    expect(isRail(sidebarWidth(240 * unit, 1400, unit), unit)).toBe(false);
    expect(isRail(sidebarWidth(320 * unit, 400, unit), unit)).toBe(false);
  }
});
test("a saved width is a number a drag could have left", () => {
  expect([92, 320.5].map(savedSidebar)).toEqual([92, 320.5]);
  for (const bad of [undefined, null, "320", NaN, Infinity, -1, 0, 1e9, {}]) expect(savedSidebar(bad)).toBe(0);
});
