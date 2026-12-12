import { describe, expect, test } from "bun:test";
import { type ImsgMessage } from "./collector";
import { parseStdinPayload, shapeResults, runSearch } from "./search";

const message = (fields: Partial<ImsgMessage>): ImsgMessage => ({
  id: 1, chat: "chat123", handle: "+15551234567", name: "Example",
  ts: "2026-09-01T12:00:00Z", text: "yes", from_me: false, service: "iMessage",
  ...fields,
});

describe("search self echoes", () => {
  test("keeps an outgoing group reply and another member's identical reply", () => {
    const rows = [
      message({ id: 1, from_me: true }),
      message({ id: 2, handle: "+15557654321" }),
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const hits = shapeResults(order, "yes", 10);
      expect(hits).toHaveLength(2);
      expect(hits.map(hit => hit.handle).sort()).toEqual(["+15551234567", "+15557654321"]);
    }
  });

  test("attributes a self echo to me regardless of bridge row order", () => {
    const rows = [
      message({ id: 1, chat: "+15551234567", from_me: true }),
      message({ id: 2, chat: "+15551234567" }),
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const hits = shapeResults(order, "yes", 10);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.from_me).toBe(true);
    }
  });

  test("a decoded incoming self echo inherits an empty outgoing row", () => {
    const hits = shapeResults([
      message({ id: 1, chat: "+15551234567", text: "", from_me: true }),
      message({ id: 2, chat: "+15551234567" }),
    ], "yes", 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.from_me).toBe(true);
    expect(hits[0]!.text).toBe("yes");
  });

  test("re-synced incoming copies ahead of the sent row still collapse to one hit from me", () => {
    // The bridge answers newest first: two re-synced copies, the sent row, its echo.
    const hits = shapeResults([
      message({ id: 9, chat: "+15551234567" }),
      message({ id: 8, chat: "+15551234567" }),
      message({ id: 1, chat: "+15551234567", from_me: true }),
      message({ id: 2, chat: "+15551234567" }),
    ], "yes", 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.from_me).toBe(true);
  });

  test("search runner preserves both group hits through shaping and limiting", () => {
    const rows = [message({ id: 1, from_me: true }), message({ id: 2, handle: "+15557654321" })];
    const runner = ((_cmd: string, args: string[], options: { input: string }) => {
      expect(args).not.toContain("yes");
      expect(options.input).toBe("yes");
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as never;
    const result = runSearch("yes", 2, runner);
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(2);
  });
});

describe("thread-scoped search", () => {
  test("passes --chat to imsg search and filters hits to that conversation", () => {
    const rows = [
      message({ id: 1, chat: "+15551234567", text: "meet at 5" }),
      message({ id: 2, chat: "+15559999999", text: "meet at 6" }),
    ];
    let seenArgs: string[] = [];
    const runner = ((_cmd: string, args: string[]) => {
      seenArgs = args;
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as never;
    const result = runSearch(
      "meet",
      10,
      runner,
      [{ chat: "+15551234567", name: "Meetup", handle: "+15551234567" }],
      [],
      "+15551234567",
    );
    expect(seenArgs).toEqual(["--json", "search", "--stdin", "--chat", "+15551234567", "20"]);
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.chat).toBe("+15551234567");
    expect(result.results[0]!.kind).toBe("message");
  });

  test("falls back to global search + local chat filter on an older bridge without --chat", () => {
    let calls = 0;
    const rows = [
      message({ id: 1, chat: "+15551234567", text: "hello there" }),
      message({ id: 2, chat: "+15559999999", text: "hello world" }),
    ];
    const runner = ((_cmd: string, args: string[]) => {
      calls++;
      if (args.includes("--chat")) {
        return { status: 2, stdout: "", stderr: "imsg search: error: unrecognized arguments: --chat +15551234567" };
      }
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as never;
    const result = runSearch("hello", 10, runner, [], [], "+15551234567");
    expect(calls).toBe(2);
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.chat).toBe("+15551234567");
  });

  test("parseStdinPayload reads optional chat scope", () => {
    expect(parseStdinPayload(JSON.stringify({ query: "hi", chat: "+15551234567", threads: [] }), true))
      .toEqual({ query: "hi", chat: "+15551234567", threads: [] });
  });
});
