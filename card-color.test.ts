import { expect, test } from "bun:test";
import { cardColors, cardWidth, mainColor, stripColor, type Rgb } from "./card-color";

const pixels = (...parts: [Rgb, number][]) => parts.flatMap(([c, n]) => Array.from({ length: n }, () => [...c, 255]).flat());
const near = (a: Rgb, b: Rgb, by: number) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThanOrEqual(by));

test("the main colour is what most of the picture is close to, not its average", () => {
  expect(mainColor(pixels([[200, 30, 30], 70], [[30, 30, 200], 30]))).toEqual([200, 30, 30]);
  // a wall in many shades of one colour beats a flat patch that is a little larger than any one shade
  const wall = Array.from({ length: 10 }, (_, i) => [[180 + i, 140 + i, 100 + i], 10] as [Rgb, number]);
  near(mainColor(pixels(...wall, [[10, 10, 90], 40]))!, [184, 144, 104], 4);
  expect(mainColor([200, 0, 0, 0, 10, 20, 30, 255])).toEqual([10, 20, 30]);   // clear pixels are nobody's colour
  expect(mainColor([])).toBeNull();
  expect(mainColor([1, 2, 3, 0])).toBeNull();
});

test("the strip is the step Apple's own view takes", () => {
  // [the picture as shown, the strip under it], macOS 27.3
  const measured: [Rgb, Rgb][] = [
    [[255, 255, 255], [235, 235, 235]], [[242, 241, 237], [220, 219, 216]], [[212, 212, 212], [189, 189, 189]],
    [[178, 178, 178], [153, 152, 153]], [[104, 104, 104], [125, 125, 125]], [[62, 62, 62], [84, 84, 84]],
    [[6, 6, 6], [35, 35, 35]], [[189, 35, 20], [163, 24, 4]], [[156, 97, 95], [127, 75, 73]], [[98, 58, 12], [118, 66, 3]],
    [[95, 121, 155], [73, 97, 127]], [[220, 101, 247], [200, 87, 227]], [[194, 234, 194], [174, 212, 175]],
  ];
  for (const [shown, strip] of measured) near(stripColor(shown), strip, 14);   // Apple saturates a little too
  expect(stripColor([0, 0, 0])).toEqual([30, 30, 30]);
});

test("the words are dark on a light strip, and a post has X's colour", () => {
  expect(cardColors([238, 236, 232], false, true)!.text).toBe("#050505");
  expect(cardColors([200, 30, 30], false, true)!.text).toBe("#fcfcfc");
  expect(cardColors([200, 30, 30], false, false)).toEqual(cardColors([200, 30, 30], false, true));
  expect(cardColors([200, 30, 30], true, true)).toEqual({ fill: "#003450", text: "#fcfcfc" });
  expect(cardColors(null, true, false)).toEqual({ fill: "#eff9ff", text: "#050505" });
  expect(cardColors(null, false, true)).toBeNull();
});

test("a tall picture's card is narrower, a post's is not", () => {
  expect(cardWidth(350, 600, 400, false)).toBe(350);
  expect(cardWidth(350, 600, 600, false)).toBe(350);
  expect(cardWidth(350, 600, 725, false)).toBe(266);
  expect(cardWidth(350, 600, 1066, true)).toBe(350);
  expect(cardWidth(350, 0, 0, false)).toBe(350);
});
