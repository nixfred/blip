import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  blocklistRequest,
  buildBlockedSet,
  isBlockedHandle,
  isGroupIdentifier,
  loadBlocklist,
  MAX_BLOCK_REQUEST_BYTES,
  normalizeBlockId,
  readBlockRequest,
} from "./blocklist";
import {
  conversationAct,
  dropBlockedChats,
  dropBlockedMessages,
  isBlockedChatId,
  type ChatInfo,
  type ImsgMessage,
} from "./collector";
import { runSearch } from "./search";

function tempPath(name = "blocklist.json"): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "blip-blocklist-"));
  return { dir, path: join(dir, name) };
}

describe("normalizeBlockId & isBlockedHandle", () => {
  test("normalizes US phones, filtered suffix, emails, and preserves short codes", () => {
    expect(normalizeBlockId("+15551234567")).toBe("+15551234567");
    expect(normalizeBlockId("5551234567")).toBe("+15551234567");
    expect(normalizeBlockId("1 (555) 123-4567")).toBe("+15551234567");
    expect(normalizeBlockId("+15551234567(filtered)")).toBe("+15551234567");
    expect(normalizeBlockId("Spam@Example.COM ")).toBe("spam@example.com");
    expect(normalizeBlockId("22000")).toBe("22000");
    expect(normalizeBlockId("+44 20 7946 0958")).toBe("+442079460958");
    expect(normalizeBlockId("")).toBe("");
  });

  test("matches normalized DM handles and ignores group identifiers", () => {
    const blocked = buildBlockedSet(["+15551234567", "spam@example.com", "22000"]);
    expect(isBlockedHandle("5551234567", blocked)).toBe(true);
    expect(isBlockedHandle("+15551234567(filtered)", blocked)).toBe(true);
    expect(isBlockedHandle("SPAM@example.com", blocked)).toBe(true);
    expect(isBlockedHandle("22000", blocked)).toBe(true);
    expect(isBlockedHandle("+15559998888", blocked)).toBe(false);
    expect(isBlockedHandle("chat123456", blocked)).toBe(false);
    expect(isBlockedHandle("a".repeat(32), blocked)).toBe(false);
    expect(isGroupIdentifier("chat123456")).toBe(true);
    expect(isGroupIdentifier("+15551234567(filtered)")).toBe(false);
  });
});

describe("blocklistRequest file store", () => {
  test("loads empty when file is missing without creating it", () => {
    const { dir, path } = tempPath();
    try {
      expect(blocklistRequest({ action: "load" }, path)).toEqual({ ok: true, block: [] });
      expect(loadBlocklist(path)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("blocks, deduplicates normalized forms, stores aliases, and unblocks cleanly", () => {
    const { dir, path } = tempPath();
    try {
      const r1 = blocklistRequest({
        action: "block",
        chat: "+15551234567(filtered)",
        handle: "5551234567",
        aliases: ["spam@example.com", "chat999999"],
      }, path);
      expect(r1).toEqual({ ok: true, block: ["+15551234567", "spam@example.com"] });
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(loadBlocklist(path)).toEqual(["+15551234567", "spam@example.com"]);

      // Re-blocking a normalized equivalent is idempotent
      const r2 = blocklistRequest({ action: "block", chat: "5551234567" }, path);
      expect(r2).toEqual({ ok: true, block: ["+15551234567", "spam@example.com"] });

      // Unblocking by 10-digit form removes +1 form
      const r3 = blocklistRequest({ action: "unblock", chat: "5551234567" }, path);
      expect(r3).toEqual({ ok: true, block: ["spam@example.com"] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("refuses groups, control chars, malformed JSON, and oversized stdin", async () => {
    const { dir, path } = tempPath();
    try {
      const g = blocklistRequest({ action: "block", chat: "chat123456" }, path);
      expect(g.ok).toBe(false);
      expect(g.error).toContain("direct");

      const ctrl = blocklistRequest({ action: "block", chat: "+1555\n1234567" }, path);
      expect(ctrl.ok).toBe(false);

      writeFileSync(path, "{bad json");
      const bad = blocklistRequest({ action: "block", chat: "+15551234567" }, path);
      expect(bad.ok).toBe(false);
      expect(readFileSync(path, "utf8")).toBe("{bad json");

      const huge = (async function* () {
        yield Buffer.alloc(MAX_BLOCK_REQUEST_BYTES + 1, "a");
      })();
      await expect(readBlockRequest(huge)).rejects.toThrow("too large");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("collector blocking integration", () => {
  const msg = (chat: string, handle: string, text = "hi"): ImsgMessage => ({
    ts: "2026-12-09T12:00:00Z",
    from_me: false,
    handle,
    chat,
    service: "SMS",
    text,
    read: false,
  });

  test("dropBlockedMessages drops blocked DMs and aliases but keeps groups", () => {
    const blocked = buildBlockedSet(["+15551234567", "+15559990000"]);
    const aliases = { "alias@example.com": "+15559990000" };
    const rows = [
      msg("+15551112222", "+15551112222"),
      msg("5551234567", "5551234567"),
      msg("+15551234567(filtered)", "+15551234567"),
      msg("alias@example.com", "alias@example.com"),
      msg("chat1001", "+15551234567"),
    ];
    const kept = dropBlockedMessages(rows, blocked, aliases);
    expect(kept.map((m) => m.chat)).toEqual(["+15551112222", "chat1001"]);
    expect(isBlockedChatId("alias@example.com", blocked, aliases)).toBe(true);
    expect(isBlockedChatId("chat1001", blocked, aliases)).toBe(false);
  });

  test("dropBlockedChats drops blocked DMs by id or alias and keeps groups", () => {
    const blocked = buildBlockedSet(["+15551234567"]);
    const chats: ChatInfo[] = [
      { id: "+15551112222", name: "Keep", is_group: false, last_ts: "2026-12-09T12:00:00Z", last_text: "ok", last_from_me: false, count: 1, aliases: [], service: "iMessage" },
      { id: "alias@example.com", name: "Spam", is_group: false, last_ts: "2026-12-09T12:00:00Z", last_text: "x", last_from_me: false, count: 1, aliases: ["5551234567"], service: "SMS" },
      { id: "chat1001", name: "Squad", is_group: true, last_ts: "2026-12-09T12:00:00Z", last_text: "y", last_from_me: false, count: 1, aliases: [], service: "iMessage" },
    ];
    const kept = dropBlockedChats(chats, blocked);
    expect(kept?.map((c) => c.id)).toEqual(["+15551112222", "chat1001"]);
  });

  test("conversationAct('block', ...) strips (filtered) and invokes imsg-read --block", () => {
    let seenArgs: string[] = [];
    const res = conversationAct("block", "+15551234567(filtered)", "/tmp", ((_cmd: string, args: string[]) => {
      seenArgs = args;
      return { status: 0, stdout: "blocked\n", stderr: "" };
    }) as any);
    expect(res).toEqual({ ok: true, error: "" });
    expect(seenArgs).toEqual(["--block", "+15551234567"]);

    const grp = conversationAct("block", "chat1001", "/tmp", (() => ({ status: 0 })) as any);
    expect(grp.ok).toBe(false);
  });

  test("runSearch omits locally blocked 1:1 senders from message and conversation results", () => {
    const { dir, path } = tempPath();
    try {
      blocklistRequest({ action: "block", chat: "+15551234567" }, path);
      const fakeRunner = (() => ({
        status: 0,
        stderr: "",
        stdout: JSON.stringify([
          msg("+15551112222", "+15551112222", "hello world"),
          msg("5551234567", "5551234567", "hello world"),
          msg("chat1001", "+15551234567", "hello world"),
        ]),
      })) as any;
      const out = runSearch("hello", 20, fakeRunner, [
        { chat: "+15551112222", name: "Hello Friend", handle: "+15551112222" },
        { chat: "+15551234567", name: "Hello Spam", handle: "+15551234567" },
      ], loadBlocklist(path));
      expect(out.ok).toBe(true);
      expect(out.results.map((r) => `${r.kind}:${r.chat}`)).toEqual([
        "conversation:+15551112222",
        "message:+15551112222",
        "message:chat1001",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("international 10-digit E.164 keeps its country code and alphanumeric senders are blockable", () => {
    expect(normalizeBlockId("+4712345678")).toBe("+4712345678");
    expect(normalizeBlockId("5551234567")).toBe("+15551234567");
    expect(isGroupIdentifier("(555) 123-4567")).toBe(false);
    expect(isGroupIdentifier("BankAlert")).toBe(false);
    expect(isGroupIdentifier("chat12345")).toBe(true);
    expect(isGroupIdentifier("0123456789abcdef0123456789abcdef")).toBe(true);
    expect(isGroupIdentifier("new-group:1")).toBe(true);
    const blocked = buildBlockedSet(["+4712345678", "BankAlert"]);
    expect(isBlockedHandle("+4712345678", blocked)).toBe(true);
    expect(isBlockedHandle("+14712345678", blocked)).toBe(false);
    expect(isBlockedHandle("bankalert", blocked)).toBe(true);
  });
});
