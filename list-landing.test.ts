import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildThreads, dedupeSelfEcho, foldThreadAliases, type ImsgMessage } from "./collector";
import { latestReceivedChat, receivedAt } from "./list-landing";

const row = (chat: string, last_ts: string, last_from_me: boolean, last_in_ts?: string) =>
  ({ chat, last_ts, last_from_me, ...(last_in_ts === undefined ? {} : { last_in_ts }) });

function msg(over: Partial<ImsgMessage> = {}): ImsgMessage {
  return {
    ts: "2026-12-08T12:00:00Z", from_me: false, handle: "+15550100011", name: "Ada",
    service: "iMessage", chat: "+15550100011", text: "hello", ...over,
  };
}

describe("receivedAt", () => {
  test("the collector's own answer is exact", () => {
    expect(receivedAt(row("A", "2026-12-08T12:05:00Z", true, "2026-12-08T12:00:00Z"))).toBe("2026-12-08T12:00:00Z");
  });
  test("without it, the last message counts when it was not yours", () => {
    expect(receivedAt(row("A", "2026-12-08T12:05:00Z", false))).toBe("2026-12-08T12:05:00Z");
    expect(receivedAt(row("A", "2026-12-08T12:05:00Z", true))).toBe("");
  });
  test("a row that says nothing usable says nothing", () => {
    for (const junk of [null, undefined, "A", 7, {}, { last_ts: 5, last_from_me: false }, { last_in_ts: "" }])
      expect(receivedAt(junk as never)).toBe("");
  });
});

describe("latestReceivedChat", () => {
  test("the conversation the newest received message is in, not the top row", () => {
    // the list's own order: your reply to A is the newest activity, B wrote last
    const list = [
      row("A", "2026-12-08T12:10:00Z", true, "2026-12-08T11:00:00Z"),
      row("B", "2026-12-08T12:05:00Z", false, "2026-12-08T12:05:00Z"),
      row("C", "2026-12-08T09:00:00Z", false, "2026-12-08T09:00:00Z"),
    ];
    expect(latestReceivedChat(list)).toBe("B");
  });
  test("a pinned conversation in front does not win by being in front", () => {
    const list = [
      row("PIN", "2026-11-01T08:00:00Z", false, "2026-11-01T08:00:00Z"),
      row("B", "2026-12-08T12:05:00Z", false, "2026-12-08T12:05:00Z"),
    ];
    expect(latestReceivedChat(list)).toBe("B");
  });
  test("a conversation you answered still counts by what it received", () => {
    const list = [
      row("A", "2026-12-08T12:10:00Z", true, "2026-12-08T12:09:00Z"),
      row("B", "2026-12-08T12:05:00Z", false, "2026-12-08T12:05:00Z"),
    ];
    expect(latestReceivedChat(list)).toBe("A");
  });
  test("two in the same second: the one higher in the list", () => {
    const list = [
      row("A", "2026-12-08T12:05:00Z", false, "2026-12-08T12:05:00Z"),
      row("B", "2026-12-08T12:05:00Z", false, "2026-12-08T12:05:00Z"),
    ];
    expect(latestReceivedChat(list)).toBe("A");
  });
  test("nothing received, nothing to land on", () => {
    expect(latestReceivedChat([])).toBe("");
    expect(latestReceivedChat([row("A", "2026-12-08T12:05:00Z", true)])).toBe("");
    for (const junk of [null, undefined, "x", 3, {}]) expect(latestReceivedChat(junk)).toBe("");
  });
  test("rows that are not rows, and rows with no chat, are passed over", () => {
    const list = [null, 4, { last_ts: "2026-12-08T13:00:00Z", last_from_me: false },
      { chat: null, last_in_ts: "2026-12-08T13:00:00Z" }, row("B", "2026-12-08T12:05:00Z", false)];
    expect(latestReceivedChat(list)).toBe("B");
  });
  test("a numeric chat id comes back as the string the list compares", () => {
    expect(latestReceivedChat([{ chat: 99123, last_ts: "2026-12-08T12:05:00Z", last_from_me: false }])).toBe("99123");
  });
});

describe("last_in_ts from the collector", () => {
  test("the newest received message, under your own later reply", () => {
    const [t] = buildThreads([
      msg({ ts: "2026-12-08T12:00:00Z", text: "first" }),
      msg({ ts: "2026-12-08T12:03:00Z", text: "second" }),
      msg({ ts: "2026-12-08T12:10:00Z", text: "my answer", from_me: true }),
    ], "");
    expect(t!.last_ts).toBe("2026-12-08T12:10:00Z");
    expect(t!.last_from_me).toBe(true);
    expect(t!.last_in_ts).toBe("2026-12-08T12:03:00Z");
  });
  test("a reaction is not a message received", () => {
    const [t] = buildThreads([
      msg({ ts: "2026-12-08T12:00:00Z", text: "hello" }),
      msg({ ts: "2026-12-08T12:10:00Z", text: "ok", from_me: true }),
      msg({ ts: "2026-12-08T12:20:00Z", text: "Liked “ok”", tapback: true }),
    ], "");
    expect(t!.last_in_ts).toBe("2026-12-08T12:00:00Z");
  });
  test("a conversation holding only your own messages carries none", () => {
    const [t] = buildThreads([msg({ from_me: true })], "");
    expect("last_in_ts" in t!).toBe(false);
  });
  test("a message scheduled for later is not one received", () => {
    const [t] = buildThreads([
      msg({ ts: "2026-12-08T12:00:00Z" }),
      msg({ ts: "2026-12-09T09:00:00Z", from_me: true, scheduled: true }),
    ], "");
    expect(t!.last_in_ts).toBe("2026-12-08T12:00:00Z");
  });
  test("a note to yourself is not received: its echo is dropped first", () => {
    const self = "+15550100099";
    const rows = dedupeSelfEcho([
      msg({ chat: self, handle: self, ts: "2026-12-08T12:30:00Z", text: "milk", from_me: true }),
      msg({ chat: self, handle: self, ts: "2026-12-08T12:30:00Z", text: "milk", from_me: false }),
      msg({ ts: "2026-12-08T12:00:00Z" }),
    ]);
    const threads = buildThreads(rows, "");
    expect(latestReceivedChat(threads)).toBe("+15550100011");
  });
  test("a merged conversation keeps the newest received of both rows", () => {
    const phone = "+15550100011";
    const email = "ada@example.com";
    const threads = buildThreads([
      msg({ chat: phone, ts: "2026-12-08T12:05:00Z" }),
      msg({ chat: email, handle: email, ts: "2026-12-08T12:00:00Z" }),
      msg({ chat: email, handle: email, ts: "2026-12-08T12:10:00Z", from_me: true }),
    ], "");
    const [t] = foldThreadAliases(threads, { [phone]: email });
    expect(t!.chat).toBe(email);
    expect(t!.last_ts).toBe("2026-12-08T12:10:00Z");
    expect(t!.last_in_ts).toBe("2026-12-08T12:05:00Z");
    // and the other way round: the canonical row's own is the newer
    const back = foldThreadAliases([...threads].reverse(), { [phone]: email });
    expect(back[0]!.last_in_ts).toBe("2026-12-08T12:05:00Z");
  });
  test("folding rows that received nothing adds no field", () => {
    const threads = buildThreads([
      msg({ chat: "chat1", ts: "2026-12-08T12:05:00Z", from_me: true }),
      msg({ chat: "chat2", ts: "2026-12-08T12:00:00Z", from_me: true }),
    ], "");
    const [t] = foldThreadAliases(threads, { chat1: "chat2" });
    expect("last_in_ts" in t!).toBe(false);
  });
});

// What the view does with the answer runs under QtTest (scripts/test-landing-ui.py).
// These are the three places outside it that the harness cannot reach.
describe("the hosts ask for the landing", () => {
  const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
  test("the popout: after the list is reset, before it shows", () => {
    const panel = read("Panel.qml");
    const open = panel.slice(panel.indexOf("function open(preparedSmsDraft) {"), panel.indexOf("function close()"));
    const order = ["view.resetToList()", "view.land()", "controller.show()"].map((call) => open.indexOf(call));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // and only when there is no conversation to come back to (the harness runs this function)
    expect(open).toContain("if (view.resumable) view.resume()\n    else { view.resetToList(); view.land() }");
  });
  test("the window: when it becomes visible", () => {
    const line = read("BlipWindow.qml").split("\n").find((l) => l.trimStart().startsWith("onVisibleChanged:"));
    expect(line).toMatch(/if \(visible\) \{ view\.land\(\);/);
  });
  test("the list's wheel stops the scroll-back and leaves the landing", () => {
    const view = read("BlipView.qml");
    const at = view.indexOf("root.landScrolls = false");
    expect(at).toBeGreaterThan(0);
    const handler = view.slice(view.lastIndexOf("onWheel: function(wheel) {", at), at + 500);
    expect(handler).toContain("threadFlick.contentHeight");   // the conversation LIST's wheel, not the bubbles'
    expect(handler).not.toContain("endLanding");
  });
});

test("the deployed QML module agrees with list-landing.ts", async () => {
  const runtime = await import("./ListLanding.mjs");
  const lists: unknown[] = [
    [],
    null,
    [row("A", "2026-12-08T12:10:00Z", true, "2026-12-08T11:00:00Z"), row("B", "2026-12-08T12:05:00Z", false)],
    [row("A", "2026-12-08T12:05:00Z", false), row("B", "2026-12-08T12:05:00Z", false)],
    [null, { chat: 99123, last_ts: "2026-12-08T12:05:00Z", last_from_me: false }],
  ];
  for (const list of lists) expect(runtime.latestReceivedChat(list)).toBe(latestReceivedChat(list));
  expect(runtime.receivedAt(row("A", "2026-12-08T12:05:00Z", false))).toBe("2026-12-08T12:05:00Z");
});
