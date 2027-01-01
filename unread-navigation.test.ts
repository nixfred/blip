import { expect, test } from "bun:test";
import { earlierLimit, jumpLabel, newMessages, openingLimit, unreadBoundary } from "./inbox";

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
  // six bubbles of an eighty-row page: the rest were tapbacks. What the Mac says decides, not the count.
  expect(earlierLimit(rows, "00", 80, true)).toBe(160);
  expect(earlierLimit(rows, "00", 80, false)).toBe(80);
  expect(earlierLimit(rows, "01", 80, true)).toBe(80);
  expect(earlierLimit(rows, "00", 1600, true)).toBe(1600);
});

test("the jump button says how many", () => {
  expect(jumpLabel(false, 3)).toBe("↓");
  expect(jumpLabel(true, 0)).toBe("↓ New messages");
  expect(jumpLabel(true, 1)).toBe("↓ 1 new message");
  expect(jumpLabel(true, 4)).toBe("↓ 4 new messages");
});

test("an arrival adds to the messages the conversation was opened with", () => {
  expect(newMessages(20, "10", 20, "10")).toBe(20);   // only looked at in passing: still unread
  expect(newMessages(20, "10", 0, "")).toBe(20);      // opened, so read
  expect(newMessages(20, "10", 1, "40")).toBe(21);    // one more, and the opening ones are read
  expect(newMessages(20, "10", 21, "10")).toBe(21);   // one more, before the Mac has them read
  expect(newMessages(0, "", 2, "40")).toBe(2);        // the reader has been to the newest since
  expect(newMessages(0, "", 0, "")).toBe(0);
});
