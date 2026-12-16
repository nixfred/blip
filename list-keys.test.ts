import { describe, expect, test } from "bun:test";
import { GRID_ABOVE, GRID_BELOW, stepGrid } from "./emoji-picker";
import { LIST_ABOVE, columnOf, leadingPins, stepList } from "./list-keys";

/** One key from `cursor`, aiming for the column it is in (a cursor just put there). */
function key(cursor: number, dx: number, dy: number, total: number, pins: number, columns = 3): number {
  return stepList(cursor, dx, dy, total, pins, columns, columnOf(cursor, pins, columns));
}
const right = (c: number, total: number, pins: number) => key(c, 1, 0, total, pins);
const left = (c: number, total: number, pins: number) => key(c, -1, 0, total, pins);
const down = (c: number, total: number, pins: number) => key(c, 0, 1, total, pins);
const up = (c: number, total: number, pins: number) => key(c, 0, -1, total, pins);

describe("the pinned tiles are a grid to the arrows", () => {
  // six pins in two rows of three, then four rows:
  //   0 1 2
  //   3 4 5
  //   6, 7, 8, 9
  test("Left and Right go to the tile beside this one, and stop at the row's ends", () => {
    expect(right(0, 10, 6)).toBe(1);
    expect(right(1, 10, 6)).toBe(2);
    expect(right(2, 10, 6)).toBe(2);   // not on to the next row
    expect(left(2, 10, 6)).toBe(1);
    expect(left(3, 10, 6)).toBe(3);    // not back to the row above
    expect(right(3, 10, 6)).toBe(4);
    expect(right(5, 10, 6)).toBe(5);
  });

  test("Down and Up go to the tile under and over this one", () => {
    expect(down(0, 10, 6)).toBe(3);
    expect(down(1, 10, 6)).toBe(4);
    expect(down(2, 10, 6)).toBe(5);
    expect(up(3, 10, 6)).toBe(0);
    expect(up(4, 10, 6)).toBe(1);
    expect(up(5, 10, 6)).toBe(2);
  });

  test("Down from the last row of tiles is the first row of the list, from any column", () => {
    for (const tile of [3, 4, 5]) expect(down(tile, 10, 6)).toBe(6);
  });

  test("Up from the top row of tiles leaves the list, from any column", () => {
    for (const tile of [0, 1, 2]) expect(up(tile, 10, 6)).toBe(LIST_ABOVE);
  });

  test("a row has no tile beside it", () => {
    for (const row of [6, 7, 9]) {
      expect(right(row, 10, 6)).toBe(row);
      expect(left(row, 10, 6)).toBe(row);
    }
  });

  test("the rows under the tiles are a list, as before", () => {
    expect(down(6, 10, 6)).toBe(7);
    expect(up(8, 10, 6)).toBe(7);
    expect(down(9, 10, 6)).toBe(9);    // the end: it stops, it does not wrap
  });

  test("a short last row: the last tile where there is none below", () => {
    // 0 1 2
    // 3 4
    expect(down(0, 8, 5)).toBe(3);
    expect(down(1, 8, 5)).toBe(4);
    expect(down(2, 8, 5)).toBe(4);
    expect(right(4, 8, 5)).toBe(4);    // no tile there
    expect(down(4, 8, 5)).toBe(5);
    expect(down(3, 8, 5)).toBe(5);
  });

  test("fewer tiles than a row holds", () => {
    expect(right(0, 4, 2)).toBe(1);
    expect(right(1, 4, 2)).toBe(1);
    expect(down(1, 4, 2)).toBe(2);
    expect(up(1, 4, 2)).toBe(LIST_ABOVE);
  });

  test("pins and nothing else: Down from the last row stays", () => {
    expect(down(4, 6, 6)).toBe(4);
    expect(down(1, 6, 6)).toBe(4);
  });
});

describe("the column the reader chose is kept through Up and Down", () => {
  test("Down onto a short row and Up again is the tile it left", () => {
    // 0 1 2
    // 3 4        the cursor was put on 2: the goal is the third column
    const goal = columnOf(2, 5, 3);
    const below = stepList(2, 0, 1, 8, 5, 3, goal);
    expect(below).toBe(4);
    expect(stepList(below, 0, -1, 8, 5, 3, goal)).toBe(2);
  });

  test("Down off the tiles and Up again is the tile it left", () => {
    for (const tile of [3, 4, 5]) {
      const goal = columnOf(tile, 6, 3);
      const row = stepList(tile, 0, 1, 10, 6, 3, goal);
      expect(row).toBe(6);
      expect(stepList(row, 0, -1, 10, 6, 3, goal)).toBe(tile);
    }
  });

  test("Up from the first row with no column chosen is the first tile of the last row", () => {
    expect(stepList(6, 0, -1, 10, 6, 3, columnOf(6, 6, 3))).toBe(3);
    expect(stepList(5, 0, -1, 8, 5, 3, 0)).toBe(3);
  });

  test("Up into a short last row stops at its last tile", () => {
    // 0 1 2
    // 3            goal: the third column
    expect(stepList(4, 0, -1, 8, 4, 3, 2)).toBe(3);
    expect(stepList(3, 0, -1, 8, 4, 3, 2)).toBe(2);
  });

  test("a goal that is no column of the grid is the cursor's own", () => {
    for (const goal of [-1, 3, 99, 1.5, NaN, null, undefined, "2"]) {
      expect(stepList(1, 0, 1, 10, 6, 3, goal)).toBe(4);
      expect(stepList(6, 0, -1, 10, 6, 3, goal)).toBe(3);
    }
  });
});

describe("a list without tiles is the list it was", () => {
  test("Down is the next row and Up the one before", () => {
    expect(down(0, 5, 0)).toBe(1);
    expect(up(3, 5, 0)).toBe(2);
    expect(down(4, 5, 0)).toBe(4);
  });
  test("Up from the first row leaves the list", () => {
    expect(up(0, 5, 0)).toBe(LIST_ABOVE);
  });
  test("no cursor yet: Down is the first row, Up leaves the list", () => {
    expect(down(-1, 5, 0)).toBe(0);
    expect(up(-1, 5, 0)).toBe(LIST_ABOVE);
    expect(down(-1, 10, 6)).toBe(0);
    expect(right(-1, 10, 6)).toBe(-1);
  });
  test("Left and Right do nothing", () => {
    for (const row of [0, 2, 4]) {
      expect(right(row, 5, 0)).toBe(row);
      expect(left(row, 5, 0)).toBe(row);
    }
  });
  test("an empty list moves nothing", () => {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(key(-1, dx, dy, 0, 0)).toBe(-1);
  });
  test("a cursor past the end comes back to the last row", () => {
    expect(up(9, 5, 0)).toBe(4);
    expect(down(9, 5, 0)).toBe(4);
  });
});

describe("what it is handed", () => {
  test("no step is no move", () => {
    expect(key(4, 0, 0, 10, 6)).toBe(4);
  });
  test("more pins than conversations is every conversation", () => {
    expect(down(1, 4, 9)).toBe(3);     // 0 1 2 / 3
    expect(down(3, 4, 9)).toBe(3);
  });
  test("a column count that is none is one column", () => {
    for (const columns of [0, -3, NaN, null, undefined]) {
      expect(stepList(0, 0, 1, 5, 3, columns, 0)).toBe(1);
      expect(stepList(0, 1, 0, 5, 3, columns, 0)).toBe(0);
    }
  });
  test("numbers that are none move nothing or count as none", () => {
    expect(stepList("2", 0, 1, 10, 6, 3, 0)).toBe(0);          // no cursor: the first
    expect(stepList(2, 0, 1, "10", 6, 3, 0)).toBe(2);          // no list
    expect(stepList(2, "1", "1", 10, 6, 3, 0)).toBe(2);        // no step
    expect(stepList(0, 0, 1, 10, null, 3, 0)).toBe(1);         // no tiles: a list
  });
});

describe("how many tiles lead the list", () => {
  const pin = { chat: "a", pinned: true }, row = { chat: "b" };
  test("the pinned conversations at its head", () => {
    expect(leadingPins([pin, pin, row, row])).toBe(2);
    expect(leadingPins([row, row])).toBe(0);
    expect(leadingPins([pin, pin])).toBe(2);
    expect(leadingPins([])).toBe(0);
  });
  test("only the leading run: a tile's place is its index only while the pins come first", () => {
    expect(leadingPins([pin, row, pin])).toBe(1);
  });
  test("pinned must be true itself", () => {
    expect(leadingPins([{ pinned: 1 }, { pinned: "true" }])).toBe(0);
    expect(leadingPins([null, pin])).toBe(0);
  });
  test("what is not a list has none", () => {
    for (const value of [null, undefined, "pins", 3, { length: 2 }]) expect(leadingPins(value)).toBe(0);
  });
});

describe("the column of the cursor", () => {
  test("a tile's column, and 0 for a row", () => {
    expect([0, 1, 2, 3, 4, 5].map((c) => columnOf(c, 6, 3))).toEqual([0, 1, 2, 0, 1, 2]);
    expect(columnOf(6, 6, 3)).toBe(0);
    expect(columnOf(7, 6, 3)).toBe(0);
    expect(columnOf(-1, 6, 3)).toBe(0);
  });
});

test("among the tiles, Up and Down are the emoji grids' rule", () => {
  for (let pins = 1; pins <= 13; pins++) {
    for (const columns of [1, 2, 3, 4, 7]) {
      for (let at = 0; at < pins; at++) {
        for (const dy of [-1, 1]) {
          const grid = stepGrid(at, dy, pins, columns);
          // rows under the tiles, so leaving the grid downward has somewhere to go
          const list = stepList(at, 0, dy, pins + 3, pins, columns, columnOf(at, pins, columns));
          const expected = grid === GRID_ABOVE ? LIST_ABOVE : grid === GRID_BELOW ? pins : grid;
          expect([pins, columns, at, dy, list]).toEqual([pins, columns, at, dy, expected]);
        }
      }
    }
  }
});

test("no key leaves the list or lands between the tiles", () => {
  for (let total = 0; total <= 9; total++) {
    for (let pins = 0; pins <= total; pins++) {
      for (let at = -1; at < total; at++) {
        for (let goal = 0; goal < 3; goal++) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const next = stepList(at, dx, dy, total, pins, 3, goal);
            if (next === LIST_ABOVE && dy < 0) continue;
            expect(next === at || (next >= 0 && next < total)).toBe(true);
            // a step across never changes the row, and a step down or up never stays in it
            if (dx !== 0 && next !== at) expect(Math.floor(next / 3)).toBe(Math.floor(at / 3));
            if (dy !== 0 && next !== at && at >= 0 && at < pins && next < pins)
              expect(Math.floor(next / 3)).toBe(Math.floor(at / 3) + dy);
          }
        }
      }
    }
  }
});

test("every tile can be reached from every other with the four arrows", () => {
  for (let pins = 1; pins <= 9; pins++) {
    for (let from = 0; from < pins; from++) {
      const seen = new Set<number>([from]);
      const queue: Array<[number, number]> = [[from, columnOf(from, pins, 3)]];
      while (queue.length) {
        const [at, goal] = queue.shift()!;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const next = stepList(at, dx, dy, pins, pins, 3, goal);
          if (next < 0 || next >= pins || seen.has(next)) continue;
          seen.add(next);
          queue.push([next, dx !== 0 ? columnOf(next, pins, 3) : goal]);
        }
      }
      expect([pins, from, seen.size]).toEqual([pins, from, pins]);
    }
  }
});

test("the deployed QML module agrees with list-keys.ts", async () => {
  const runtime = await import("./ListKeys.mjs");
  expect(runtime.LIST_ABOVE).toBe(LIST_ABOVE);
  for (let total = 0; total <= 8; total++) {
    for (let pins = 0; pins <= total; pins++) {
      for (let at = -1; at <= total; at++) {
        expect(runtime.columnOf(at, pins, 3)).toBe(columnOf(at, pins, 3));
        for (let goal = -1; goal <= 3; goal++) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
            expect(runtime.stepList(at, dx, dy, total, pins, 3, goal)).toBe(stepList(at, dx, dy, total, pins, 3, goal));
          }
        }
      }
    }
  }
  const list = [{ pinned: true }, { pinned: true }, {}, { pinned: true }];
  expect(runtime.leadingPins(list)).toBe(leadingPins(list));
});
