import { describe, expect, test } from "bun:test";
import {
  applyFolders, buildThreads, fetchChats, folderFromFlags, folderName, foldersFromChats,
  folderOf, foldThreadAliases, inOtherFolder, inboxUnread, mergeChats, mergeFolder, normalizeMsgStamps,
  rememberFolders, selectCodes, selectIncomingLinks, selectToasts, validFolders, validInbox, type ChatInfo, type ImsgMessage, type Thread,
} from "./collector";
import { filterThreads, folderStats } from "./inbox";

function msg(over: Partial<ImsgMessage> & { filtered?: unknown } = {}): ImsgMessage {
  return {
    ts: "2026-08-30T12:00:00Z", from_me: false, handle: "+15550100001", name: "Pat",
    service: "iMessage", chat: "+15550100001", text: "hello", ...over,
  } as ImsgMessage;
}

function thread(chat: string, folder?: "unknown" | "spam", ts = "2026-08-30T12:00:00Z"): Thread {
  return {
    chat, ...(folder ? { folder } : {}),
    guid: "", name: chat, handle: chat, service: "iMessage",
    last_ts: ts, last_text: "hi", last_from_me: false, count: 1, unread: 0,
    pinned: false, pin_order: null,
  };
}

function chat(id: string, folder?: "unknown" | "spam", aliases: string[] = [id]): ChatInfo {
  return {
    id, aliases, ...(folder ? { folder } : {}),
    name: null, service: "iMessage", last: "2026-08-30T12:00:00Z", last_text: "hi",
    last_from_me: false, last_handle: id, last_name: null,
    pinned: false, pin_order: null, pin_name: null, muted: false,
  };
}

describe("which list a conversation is in", () => {
  test("Messages wins, then Unknown Senders, and Spam only when every row is spam", () => {
    expect(folderFromFlags([])).toBeUndefined();
    expect(folderFromFlags([undefined])).toBeUndefined();
    expect(folderFromFlags([0])).toBeUndefined();
    expect(folderFromFlags([0, 2])).toBeUndefined();
    expect(folderFromFlags([2, null])).toBeUndefined();
    expect(folderFromFlags(["nope"])).toBeUndefined();
    expect(folderFromFlags([9])).toBeUndefined();
    expect(folderFromFlags([1])).toBe("unknown");
    expect(folderFromFlags([2, 1])).toBe("unknown");
    expect(folderFromFlags([1, 2, 2])).toBe("unknown");
    expect(folderFromFlags([2])).toBe("spam");
    expect(folderFromFlags([2, 2])).toBe("spam");
  });

  test("folding two rows uses the same order", () => {
    expect(mergeFolder(undefined, "spam")).toBeUndefined();
    expect(mergeFolder("spam", undefined)).toBeUndefined();
    expect(mergeFolder("unknown", "spam")).toBe("unknown");
    expect(mergeFolder("spam", "spam")).toBe("spam");
  });

  test("a folder is kept only when every message in the window agrees", () => {
    expect(buildThreads([msg({ filtered: 2 })], "")[0]!.folder).toBe("spam");
    const mixed = buildThreads([msg({ filtered: 2 }), msg({ ts: "2026-08-30T12:01:00Z" })], "");
    expect("folder" in mixed[0]!).toBe(false);
    expect(buildThreads([
      msg({ filtered: 1 }),
      msg({ filtered: 2, ts: "2026-08-30T12:01:00Z" }),
    ], "")[0]!.folder).toBe("unknown");
  });

  test("an inbox row folded with a spam row stays in Messages", () => {
    const phone = "+15550100001";
    const email = "pat@example.com";
    const out = foldThreadAliases(
      [thread(phone), thread(email, "spam", "2026-08-30T13:00:00Z")],
      { [email]: phone },
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.chat).toBe(phone);
    expect("folder" in out[0]!).toBe(false);
    expect(foldThreadAliases(
      [thread("a", "spam"), thread("b", "spam", "2026-08-30T13:00:00Z")],
      { a: "b" },
    )[0]!.folder).toBe("spam");
    expect(foldThreadAliases(
      [thread("a", "unknown"), thread("b", "spam", "2026-08-30T13:00:00Z")],
      { a: "b" },
    )[0]!.folder).toBe("unknown");
    // one row keeps the folder it arrived with
    expect(foldThreadAliases([thread(email, "spam")], { [email]: phone })[0]).toMatchObject({
      chat: phone, folder: "spam",
    });
  });
});

describe("the folder cache", () => {
  test("names and ids that are not a list are dropped", () => {
    expect(folderName(1)).toBe("unknown");
    expect(folderName(2)).toBe("spam");
    expect(folderName(0)).toBeUndefined();
    expect(folderName("nope")).toBeUndefined();
    expect(validFolders(["spam"])).toEqual({});
    expect(validFolders({ "bad\nid": "spam", ok: "spam", nope: 9, num: 1 })).toEqual({ ok: "spam", num: "unknown" });
    expect(validFolders({ ["a\u202eb"]: "spam" })).toEqual({});
    expect(validInbox(["ok", "ok", "bad\nid", 2])).toEqual(["ok"]);
  });

  test("the complete list is authoritative, and Messages wins an overlap", () => {
    const phone = "+15550100001";
    const email = "pat@example.com";
    const out = foldersFromChats([
      chat(phone, undefined, [phone, email]),
      chat("spam@example.com", "spam", ["spam@example.com", "old-spam"]),
      chat("+15550100002", "unknown"),
    ]);
    expect(out.folders).toEqual({
      "spam@example.com": "spam", "old-spam": "spam", "+15550100002": "unknown",
    });
    expect(out.inbox).toEqual([phone, email]);
    const overlap = foldersFromChats([
      chat("a", "spam", ["a", "b"]),
      chat("b"),
    ]);
    expect(overlap.folders.b).toBeUndefined();
    expect(overlap.folders.a).toBe("spam");
    expect(overlap.inbox).toContain("b");
  });

  test("a chat already in Messages stays there, even when this window says spam", () => {
    const phone = "+15550100001";
    const email = "pat@example.com";
    const out = rememberFolders({}, [phone], [thread(email, "spam")], { [email]: phone });
    expect(out.folders).toEqual({});
    expect(out.inbox).toEqual(expect.arrayContaining([phone, email]));
  });

  test("a new spam chat is stamped on every id of its cluster", () => {
    const out = rememberFolders({}, [], [thread("spam@example.com", "spam")], { "old-spam": "spam@example.com" });
    expect(out.folders).toEqual({ "spam@example.com": "spam", "old-spam": "spam" });
    expect(out.inbox).toEqual([]);
  });

  test("once classified, a window that says Messages clears the cached folder", () => {
    const out = rememberFolders({ a: "spam" }, [], [thread("a")], {});
    expect(out.folders).toEqual({});
    expect(out.inbox).toEqual(["a"]);
  });

  test("the first poll does not treat a missing flag as a list", () => {
    const out = rememberFolders({}, [], [thread("a"), thread("b", "spam")], {});
    expect(out.folders).toEqual({ b: "spam" });
    expect(out.inbox).toEqual([]);
    expect(rememberFolders({}, [], [thread("a")], {})).toEqual({ folders: {}, inbox: [] });
  });

  test("a quiet chat the window did not return keeps the list it had", () => {
    const out = rememberFolders({ quiet: "spam" }, ["a"], [thread("a")], {});
    expect(out.folders).toEqual({ quiet: "spam" });
    expect(out.inbox).toContain("a");
  });

  test("a known Messages id loses a folder, and the cache only fills a blank row", () => {
    const plain = thread("a");
    expect(applyFolders([plain], {}, ["a"])[0]).toBe(plain);
    const spam = thread("a", "spam");
    const stripped = applyFolders([spam], { a: "spam" }, ["a"])[0]!;
    expect("folder" in stripped).toBe(false);
    const kept = thread("a", "unknown");
    expect(applyFolders([kept], { a: "spam" }, [])[0]).toBe(kept);
    expect(applyFolders([plain], { a: "unknown" }, [])[0]!.folder).toBe("unknown");
  });

  test("the badge counts Messages only", () => {
    expect(inboxUnread({ a: 1, b: 2, c: 0 }, { b: "spam" })).toBe(1);
    expect(inboxUnread({ a: 1 }, { canon: "unknown" }, { a: "canon" })).toBe(0);
  });

  test("a toast follows the folded map, not a raw flag", () => {
    expect(inOtherFolder("a", { a: "spam" })).toBe(true);
    expect(inOtherFolder("alias", { canon: "unknown" }, { alias: "canon" })).toBe(true);
    expect(inOtherFolder("alias", {}, { alias: "canon" })).toBe(false);
  });

  test("everyone is everyone but Spam, and somebody allowed is heard from any list", () => {
    const [known, stranger, spam] = ["+15550100001", "+15550100002", "+15550100003"];
    const merged = "stranger@example.com";                       // the stranger's email row, folded onto the number
    const folders = { [stranger]: "unknown" as const, [spam]: "spam" as const };
    const rows = [known, stranger, spam, merged].map((id) => msg({ ts: "2026-09-02T12:30:00Z", chat: id, handle: id }));
    const heard = (allow: string[], policy: { all?: boolean; deny?: string[] }) =>
      selectToasts(rows, "2026-09-02T12:00:00Z", allow, [], [],
        { ...policy, folder: (id) => folderOf(id, folders, { [merged]: stranger }) }).map((t) => t.chat);
    expect(heard([], {})).toEqual([]);
    expect(heard([], { all: true })).toEqual([known, stranger, merged]);
    expect(heard([stranger], {})).toEqual([stranger]);
    expect(heard([spam], {})).toEqual([spam]);
    expect(heard([spam], { all: true, deny: [stranger] })).toEqual([known, spam, merged]);
    expect(heard([spam], { deny: [spam] })).toEqual([]);         // told to stop wins, as on any list
  });

  test("the chat list's folder replaces the window's", () => {
    const id = "+15550100001";
    const window = thread(id, "spam");
    const inbox = mergeChats([window], [chat(id)], {}, {});
    expect("folder" in inbox[0]!).toBe(false);
    const filed = mergeChats([], [chat("spam@example.com", "spam")], {}, {});
    expect(filed[0]!.folder).toBe("spam");
  });
});

describe("what crosses the bridge", () => {
  test("only Unknown Senders and Spam survive the fetch door", () => {
    const plain = msg();
    expect(normalizeMsgStamps(plain)).toBe(plain);
    expect("filtered" in normalizeMsgStamps(msg({ filtered: 0 }))).toBe(false);
    expect("filtered" in normalizeMsgStamps(msg({ filtered: "nope" }))).toBe(false);
    const unknown = msg({ filtered: 1 });
    expect(normalizeMsgStamps(unknown)).toBe(unknown);
    expect(normalizeMsgStamps(msg({ filtered: 2 })).filtered).toBe(2);
  });

  test("a code in Spam is still a code", () => {
    const m = msg({
      ts: "2026-09-02T12:30:00Z", chat: "77029", handle: "77029", name: null,
      text: "Your code is 483920", filtered: 2,
    });
    const out = selectCodes([m], "2026-09-02T12:00:00Z", [], [], Date.parse("2026-09-02T12:35:00Z"));
    expect(out.map((c) => c.code)).toEqual(["483920"]);
  });

  test("arriving links from Unknown Senders or Spam stay filtered out of auto-share", () => {
    const inbox = msg({ ts: "2026-09-02T12:30:00Z", chat: "+15550100001", handle: "+15550100001", text: "https://example.com/inbox" });
    const spam = msg({ ts: "2026-09-02T12:31:00Z", chat: "+15550100002", handle: "+15550100002", text: "https://example.com/spam", filtered: 2 });
    const unknown = msg({ ts: "2026-09-02T12:32:00Z", chat: "+15550100003", handle: "+15550100003", text: "https://example.com/unknown", filtered: 1 });
    const folderMap = { "+15550100002": "spam" as const, "+15550100003": "unknown" as const };
    const links = selectIncomingLinks([inbox, spam, unknown], "2026-09-02T12:00:00Z", [])
      .filter((l) => !inOtherFolder(l.chat, folderMap));
    expect(links.map((l) => l.chat)).toEqual(["+15550100001"]);
  });

  test("fetchChats stamps a folder only for 1 and 2", () => {
    const runner = (() => ({
      status: 0,
      stdout: JSON.stringify([
        { id: "+15550100001", service: "iMessage", last: "2026-08-30T12:00:00Z", filtered: 1 },
        { id: "spam@example.com", service: "SMS", last: "2026-08-30T12:00:00Z", filtered: 2 },
        { id: "+15550100002", service: "iMessage", last: "2026-08-30T12:00:00Z", filtered: 0 },
        { id: "+15550100003", service: "iMessage", last: "2026-08-30T12:00:00Z" },
      ]),
      stderr: "",
    })) as never;
    const out = fetchChats(runner)!;
    expect(out.map((c) => c.folder ?? "")).toEqual(["unknown", "spam", "", ""]);
  });
});

describe("the three lists", () => {
  const rows = [
    { chat: "a", unread: 1 },
    { chat: "b", unread: 0, folder: "unknown" },
    { chat: "c", unread: 2, folder: "spam" },
    { chat: "d", unread: 0, folder: "unknown" },
  ];

  test("Messages is the default, and search sees every list", () => {
    expect(filterThreads(rows, false)).toEqual([rows[0]]);
    expect(filterThreads(rows, true)).toEqual([rows[0]]);
    expect(filterThreads(rows, false, "unknown")).toEqual([rows[1], rows[3]]);
    expect(filterThreads(rows, true, "spam")).toEqual([rows[2]]);
    expect(filterThreads(rows, false, "*")).toEqual(rows);
    expect(filterThreads([{ unread: 0 }, { unread: 2 }], true)).toEqual([{ unread: 2 }]);
  });

  test("each list counts its own conversations", () => {
    expect(folderStats(rows)).toEqual({
      unknown: 2, unknownUnread: 0, spam: 1, spamUnread: 1, inboxUnread: 1,
    });
    expect(folderStats(null)).toEqual({
      unknown: 0, unknownUnread: 0, spam: 0, spamUnread: 0, inboxUnread: 0,
    });
  });
});
