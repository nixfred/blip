import { expect, test } from "bun:test";
import { earlierLimit, jumpLabel, openingLimit, unreadBoundary } from "./inbox";

const rows = [
  { guid: "old", ts: "01" },
  { guid: "first", ts: "02" },
  { guid: "mine", ts: "03", from_me: true },
  { guid: "last", ts: "04" },
  { guid: "draft", ts: "05", pending: true },
  { guid: "later", ts: "06", scheduled: true },
];

test("a later arrival does not shift the original unread boundary", () => {
  expect(unreadBoundary(rows, 1, "02")).toBe("first");
  expect(unreadBoundary(rows, 2, "")).toBe("first");
  expect(unreadBoundary(rows, 0, "02")).toBe("");
  expect(unreadBoundary(rows, 1, "03")).toBe("");
  expect(unreadBoundary(rows, 1, "05")).toBe("");
  expect(unreadBoundary(rows, 10, "")).toBe("");
});

test("same-second arrivals use the trailing count", () => {
  const pair = [{ guid: "a", ts: "01" }, { guid: "b", ts: "01" }];
  expect(unreadBoundary(pair, 1, "01")).toBe("b");
  expect(unreadBoundary(pair, 2, "01")).toBe("a");
});

test("grow a full window only when the boundary predates it", () => {
  expect(openingLimit(0)).toBe(80);
  expect(openingLimit(100)).toBe(120);
  expect(openingLimit(2000)).toBe(1600);
  expect(earlierLimit(rows, "00", 6)).toBe(12);
  expect(earlierLimit(rows, "01", 6)).toBe(6);
  expect(earlierLimit(rows, "00", 7)).toBe(7);
  expect(earlierLimit(Array(1600).fill(rows[0]), "00", 1600)).toBe(1600);
});

test("jump label counts only arrivals while away from the bottom", () => {
  expect(jumpLabel(false, 3)).toBe("↓");
  expect(jumpLabel(true, 0)).toBe("↓ New messages");
  expect(jumpLabel(true, 1)).toBe("↓ 1 new message");
  expect(jumpLabel(true, 4)).toBe("↓ 4 new messages");
});
