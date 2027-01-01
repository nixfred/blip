import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  aliasesOf,
  normalizeGroups,
  pushReadCommand,
  pushReadLogPath,
  buildThreads,
  detectSelfChats,
  fetchMessagesAfter,
  CATCHUP_MAX_ROWS,
  fetchChats,
  fetchGroups,
  newGroupWrote,
  groupName,
  dedupeSelfEcho,
  mergeTapbacks,
  isGroupChat,
  displayName,
  messagePreview,
  fetchMessages,
  fetchReadSnapshot,
  parseMacSession,
  fetchMacSession,
  checkMacSession,
  MAC_SESSION_FRESH_MS,
  loadAllowlist,
  loadMutelist,
  matchesMute,
  mutedChats,
  resolveMuted,
  dropMuted,
  dropMutedChats,
  visibleLedgerChats,
  keepCappedUnread,
  loadState,
  validPins,
  pinsFromChats,
  applyPins,
  maxTs,
  saveState,
  sweepStaleTemps,
  selectToasts,
  toastKey,
  windowCutoff,
  staleUnreadChats,
  coversBoundary,
  fetchChatBack,
  CATCHUP_CHAT_MAX,
  mergeCatchupRows,
  keepUnverifiedUnread,
  CATCHUP_CHAT_ROWS,
  unreadCounts,
  unreadOldest,
  stampBefore,
  lastInboundTs,
  effectiveMark,
  pushUnreadArgs,
  markUnreadOnMac,
  conversationAct,
  messagesMutedIds,
  applyAlertsOff,
  type ImsgMessage,
  type ChatInfo,
} from "./collector";

const tmp = () => mkdtempSync(join(tmpdir(), "blip-test-"));

function msg(over: Partial<ImsgMessage> = {}): ImsgMessage {
  return {
    ts: "2026-08-30T12:00:00Z",
    from_me: false,
    handle: "+15551234567",
    name: "Test Person",
    service: "iMessage",
    chat: "+15551234567",
    text: "hello",
    ...over,
  };
}

describe("buildThreads", () => {
  test("groups by chat and keeps the newest message as the preview", () => {
    const threads = buildThreads(
      [
        msg({ chat: "A", ts: "2026-08-30T10:00:00Z", text: "older" }),
        msg({ chat: "A", ts: "2026-08-30T11:00:00Z", text: "newer" }),
        msg({ chat: "B", ts: "2026-08-30T09:00:00Z", text: "b only" }),
      ],
      "",
    );
    expect(threads).toHaveLength(2);
    expect(threads[0]!.chat).toBe("A");          // newest thread first
    expect(threads[0]!.last_text).toBe("newer");
    expect(threads[0]!.count).toBe(2);
  });

  test("attachment previews never expose the object-replacement glyph", () => {
    expect(messagePreview("\uFFFC", { name: "IMG_0042.HEIC", mime: "image/heic" })).toBe("Photo");
    expect(messagePreview("\uFFFC", { name: "clip.mov", mime: "video/quicktime" })).toBe("Video");
    expect(messagePreview("caption \uFFFC", { name: "clip.mov", mime: "video/quicktime" })).toBe("caption");
    const threads = buildThreads([
      msg({ text: "\uFFFC", attachments: [{ name: "IMG_1.png", mime: "image/png", bytes: 5 }] }),
    ], "");
    expect(threads[0]!.last_text).toBe("Photo");
  });

  test("orders threads newest-first regardless of input order", () => {
    const threads = buildThreads(
      [
        msg({ chat: "old", ts: "2026-01-01T00:00:00Z" }),
        msg({ chat: "new", ts: "2026-08-30T23:59:59Z" }),
        msg({ chat: "mid", ts: "2026-05-05T12:00:00Z" }),
      ],
      "",
    );
    expect(threads.map((t) => t.chat)).toEqual(["new", "mid", "old"]);
  });

  test("first run reports zero unread — an empty watermark must not flag the backlog", () => {
    const threads = buildThreads([msg({ ts: "2026-08-30T10:00:00Z" })], "");
    expect(threads[0]!.unread).toBe(0);
  });

  test("counts only inbound messages newer than the watermark", () => {
    const threads = buildThreads(
      [
        msg({ ts: "2026-08-30T09:00:00Z" }),                     // old inbound
        msg({ ts: "2026-08-30T11:00:00Z" }),                     // new inbound  ✓
        msg({ ts: "2026-08-30T12:00:00Z", from_me: true }),      // new outbound ✗
      ],
      "2026-08-30T10:00:00Z",
    );
    expect(threads[0]!.unread).toBe(1);
  });

  test("a message exactly at the watermark is not unread", () => {
    const threads = buildThreads([msg({ ts: "2026-08-30T10:00:00Z" })], "2026-08-30T10:00:00Z");
    expect(threads[0]!.unread).toBe(0);
  });

  test("group-chat GUID chat ids survive as their own thread", () => {
    const guid = "053856bb0d9a40e392db59eace1c56d1";
    const threads = buildThreads([msg({ chat: guid, name: "Jordan Blake" })], "");
    expect(threads[0]!.chat).toBe(guid);
  });

  test("the same person across a DM and a group stays two threads", () => {
    // A contact can appear under both a phone handle (DM) and a GUID (group).
    const threads = buildThreads(
      [
        msg({ chat: "+15550100003", name: "Sam Lee" }),
        msg({ chat: "4d1c08ae0eb64c88acfe7d68473f0124", name: "Sam Lee" }),
      ],
      "",
    );
    expect(threads).toHaveLength(2);
  });

  test("handles an empty window", () => {
    expect(buildThreads([], "2026-01-01T00:00:00Z")).toEqual([]);
  });

  test("a per-thread read mark clears only that thread", () => {
    const threads = buildThreads(
      [
        msg({ chat: "A", handle: "A", ts: "2026-08-30T11:00:00Z" }),
        msg({ chat: "B", handle: "B", ts: "2026-08-30T11:00:00Z" }),
      ],
      "2026-08-30T10:00:00Z",
      { A: "2026-08-30T11:00:00Z" },
    );
    const byChat = Object.fromEntries(threads.map((t) => [t.chat, t.unread]));
    expect(byChat).toEqual({ A: 0, B: 1 });
  });

  test("a stale per-thread mark never resurrects unread below the global mark", () => {
    const threads = buildThreads(
      [msg({ chat: "A", handle: "A", ts: "2026-08-30T09:30:00Z" })],
      "2026-08-30T10:00:00Z",
      { A: "2026-08-30T09:00:00Z" },
    );
    expect(threads[0]!.unread).toBe(0);
  });

  test("unreadSince may sit below the global mark and resurrects that chat only", () => {
    const threads = buildThreads(
      [
        msg({ chat: "A", handle: "A", ts: "2026-08-30T09:30:00Z", read: true }),
        msg({ chat: "B", handle: "B", ts: "2026-08-30T09:30:00Z", read: true }),
      ],
      "2026-08-30T10:00:00Z",
      {},
      {},
      undefined,
      { A: "2026-08-30T09:00:00Z" },
    );
    const byChat = Object.fromEntries(threads.map((t) => [t.chat, t.unread]));
    expect(byChat).toEqual({ A: 1, B: 0 });
  });

  test("a null chat falls back to the handle — never the string \"null\"", () => {
    // Seen live: a spam SMS came back with chat:null and rendered as "null".
    const threads = buildThreads(
      [msg({ chat: null as unknown as string, handle: "+15550100006", name: null })],
      "",
    );
    expect(threads[0]!.chat).toBe("+15550100006");
    expect(threads[0]!.name).toBe("+15550100006");
    expect(threads[0]!.handle).toBe("+15550100006");
  });
});

describe("isGroupChat", () => {
  test("32 hex = group", () => expect(isGroupChat("053856bb0d9a40e392db59eace1c56d1")).toBe(true));
  test("phone = DM", () => expect(isGroupChat("+15550100003")).toBe(false));
  test("email = DM", () => expect(isGroupChat("someone@icloud.com")).toBe(false));
  test("chat<digits> = group (seen live)", () => expect(isGroupChat("chat640665907856941413")).toBe(true));
  test("an unknown shape is a group, never a DM target", () => expect(isGroupChat("weird-id")).toBe(true));
  // A carrier short code is a SENDER, not a group. 5+ digits already worked
  // (2.2.1); 3-4 digits fell through to "not a phone" and opened read-only
  // with "group id unknown". E.164 caps a real number at 15 digits, so that
  // is the upper bound -- and anything longer stays a group, which is the
  // safe direction: an unknown shape must never become a DM target.
  test("a 3-4 digit short code is a DM, not a group", () => {
    expect(isGroupChat("2536")).toBe(false);     // T-Mobile, seen live
    expect(isGroupChat("611")).toBe(false);      // carrier care
    expect(isGroupChat("99123")).toBe(false);    // 5-digit, already worked
  });
  test("beyond E.164's 15 digits it is a group again, never a DM", () => {
    expect(isGroupChat("1".repeat(15))).toBe(false);
    expect(isGroupChat("1".repeat(16))).toBe(true);
  });
  test("a 1-2 digit id is still a group, never a DM target", () => {
    expect(isGroupChat("1")).toBe(true);
    expect(isGroupChat("42")).toBe(true);
  });
  test("exit 255 (ssh failure via claude-on-mac shim) reads as offline", () => {
    const r = fetchMessages(10, (() => ({ status: 255, stdout: "", stderr: "ssh: connect" })) as never);
    expect(r.online).toBe(false);
  });
  test("groups JSON with an array of participants (claude-on-mac 1.4)", () => {
    const g = fetchGroups((() => ({ status: 0, stdout: JSON.stringify([{
      chat: "chat1", guid: "any;+;chat1", name: "", participants: ["+1", "+2"],
      participant_names: { "+1": "Alex", "+2": "Pat" }, last: null,
    }]), stderr: "" })) as never);
    expect(g!.chat1.participants).toEqual(["+1", "+2"]);
    expect(g!.chat1.participantNames).toEqual({ "+1": "Alex", "+2": "Pat" });
  });
});

describe("self-echo in the thread list", () => {
  test("a message Fred sends himself does not count as unread", () => {
    // Without this every panel send to the self-thread re-lit the dot.
    const msgs = dedupeSelfEcho([
      msg({ chat: "+15550100001", handle: "+15550100001", ts: "2026-08-30T11:00:00Z", from_me: true, text: "note" }),
      msg({ chat: "+15550100001", handle: "+15550100001", ts: "2026-08-30T11:00:00Z", from_me: false, text: "note" }),
    ], ["+15550100001"]);
    const threads = buildThreads(msgs, "2026-08-30T10:00:00Z");
    expect(threads[0]!.unread).toBe(0);
    expect(threads[0]!.last_from_me).toBe(true);
  });

  test("a tapback on either twin of a self-thread message survives the dedupe", () => {
    // Messages attaches the tapback to whichever row the reacting device
    // considers the message; the dedupe used to keep one row and lose the
    // other's tapbacks, so a reaction on your own note never showed.
    const love = [{ emoji: "❤️", from_me: true, by: null }];
    const base = { chat: "SELF", handle: "SELF", ts: "2026-09-05 17:00:00", text: "note" };
    for (const order of [[true, false], [false, true]]) {
      const msgs = dedupeSelfEcho([
        msg({ ...base, from_me: order[0]!, tapbacks: order[0] ? love : null }),
        msg({ ...base, from_me: order[1]!, tapbacks: order[1] ? love : null }),
      ], ["SELF"]);
      expect(msgs).toHaveLength(1);
      expect(msgs[0]!.from_me).toBe(true);
      expect(msgs[0]!.tapbacks).toEqual(love);
    }
    // the empty-outbound shape (an attachment) hands its tapback to the echo it promotes
    const empty = dedupeSelfEcho([
      msg({ chat: "SELF", handle: "SELF", ts: "2026-09-05 17:01:00", from_me: true, text: "", tapbacks: love }),
      msg({ chat: "SELF", handle: "SELF", ts: "2026-09-05 17:01:00", from_me: false, text: "" }),
    ], ["SELF"]);
    expect(empty).toHaveLength(1);
    expect(empty[0]!.tapbacks).toEqual(love);
    // the same tapback on both twins is one tapback
    const both = dedupeSelfEcho([
      msg({ ...base, ts: "2026-09-05 17:02:00", from_me: true, tapbacks: love }),
      msg({ ...base, ts: "2026-09-05 17:02:00", from_me: false, tapbacks: love }),
    ], ["SELF"]);
    expect(both[0]!.tapbacks).toEqual(love);
  });

  test("the same text in two different chats at one ts is two messages", () => {
    const msgs = dedupeSelfEcho([
      msg({ chat: "A", handle: "A", ts: "2026-08-30T11:00:00Z", text: "ok" }),
      msg({ chat: "B", handle: "B", ts: "2026-08-30T11:00:00Z", text: "ok" }),
    ]);
    expect(msgs).toHaveLength(2);
  });

  test("an empty self row cannot reclassify another chat at the same second", () => {
    const msgs = dedupeSelfEcho([
      msg({ chat: "SELF", handle: "SELF", from_me: true, text: "", ts: "2026-08-30T11:00:00Z" }),
      msg({ chat: "OTHER", handle: "OTHER", from_me: false, text: "urgent", ts: "2026-08-30T11:00:00Z" }),
    ], ["SELF"]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.chat).toBe("OTHER");
    expect(msgs[0]!.from_me).toBe(false);
  });

  test("two group members saying the same thing in one second remain distinct", () => {
    const chat = "053856bb0d9a40e392db59eace1c56d1";
    const msgs = dedupeSelfEcho([
      msg({ chat, handle: "ALICE", text: "yes" }),
      msg({ chat, handle: "BOB", text: "yes" }),
    ]);
    expect(msgs).toHaveLength(2);
  });

  test("infers a self chat only from a matching empty-outbound twin", () => {
    expect(detectSelfChats([
      msg({ chat: "SELF", handle: "SELF", from_me: true, text: "" }),
      msg({ chat: "SELF", handle: "SELF", from_me: false, text: "mine" }),
      msg({ chat: "OTHER", handle: "OTHER", from_me: false, text: "theirs" }),
    ])).toEqual(["SELF"]);
  });

  test("a named group uses its display_name", () => {
    const guid = "ce5a593a78af408282d61461ade89135";
    const threads = buildThreads([msg({ chat: guid, name: "Casey Morgan" })], "", {}, { [guid]: { name: "Team", guid: "any;+;" + guid, participants: ["+1"] } });
    expect(threads[0]!.name).toBe("Team");
    expect(threads[0]!.guid).toBe("any;+;" + guid);
  });

  test("a group with no cached metadata has an empty guid and stays unsendable", () => {
    const threads = buildThreads([msg({ chat: "053856bb0d9a40e392db59eace1c56d1" })], "");
    expect(threads[0]!.guid).toBe("");
  });

  test("a DM never carries a guid", () => {
    expect(buildThreads([msg()], "")[0]!.guid).toBe("");
  });

  test("an unnamed group lists its members, resolving names from the window", () => {
    const guid = "053856bb0d9a40e392db59eace1c56d1";
    const threads = buildThreads(
      [msg({ chat: guid, handle: "+15550100004", name: "Jordan Blake" })],
      "", {},
      { [guid]: { name: "", guid: "any;+;" + guid, participants: ["+15550100004", "+15550100005"] } },
    );
    expect(threads[0]!.name).toBe("Jordan Blake & +15550100005");
  });

  test("group threads expose named participants for explicit contact actions", () => {
    const guid = "053856bb0d9a40e392db59eace1c56d1";
    const groups = {
      [guid]: { name: "Friends", guid: "any;+;" + guid,
        participants: ["+15550100004", "+15550100005"],
        participantNames: { "+15550100004": "Jordan", "+15550100005": "Casey" } },
    };
    const thread = buildThreads([msg({ chat: guid, handle: "+15550100004" })], "", {}, groups)[0]!;
    expect(thread.participants).toEqual([
      { handle: "+15550100004", name: "Jordan" },
      { handle: "+15550100005", name: "Casey" },
    ]);
  });

  test("a group with no metadata at all falls back to its id, never one member", () => {
    const guid = "053856bb0d9a40e392db59eace1c56d1";
    expect(groupName(guid, undefined, new Map())).toBe(guid);
  });
});

describe("displayName", () => {
  test("prefers the first resolved contact name", () => {
    expect(displayName([msg({ name: null }), msg({ name: "Alex Rivera" })])).toBe("Alex Rivera");
  });

  test("falls back to the chat id when nobody is named", () => {
    // `imsg chats` returns name:null, and unknown numbers never resolve.
    expect(displayName([msg({ name: null, chat: "878478" })])).toBe("878478");
  });
  test("a filtered stranger's SMS shows the number, not the chat suffix", () => {
    expect(displayName([msg({ name: null, chat: "+18184632606(filtered)", handle: "+18184632606(filtered)" })])).toBe("+18184632606");
    // isGroupChat() files that shape as not-a-DM, so the list labels it through groupName.
    expect(isGroupChat("+18184632606(filtered)")).toBe(true);
    expect(groupName("+18184632606(filtered)", undefined, new Map())).toBe("+18184632606");
  });
});

describe("catch-up reconciles each unread against its own boundary", () => {
  const state = { unreadInitialized: true, watermark: "2026-09-16T12:00:00Z", readMark: "2026-09-01T00:00:00Z" };

  // The bug: one never-opened dot from weeks ago set the fetch depth for every
  // poll, so the window doubled 150 -> 8192 across that many sequential ssh
  // calls forever. Measured 2026-09-16: a 45-day-old unread cost 6 calls,
  // 4798 rows and 3.18 s against a 6 s poll timer.
  test("a stale unread no longer drags the window cutoff back", () => {
    expect(windowCutoff(state)).toBe(state.watermark);
    // the migration case still seeds from the read mark
    expect(windowCutoff({ ...state, unreadInitialized: false })).toBe(state.readMark);
  });

  test("only chats the window missed are caught up, oldest boundary first", () => {
    const oldest = {
      old: "2026-08-01T00:00:00Z",
      older: "2026-07-01T00:00:00Z",
      recent: "2026-09-16T13:00:00Z",
      empty: "2026-06-01T00:00:00Z",
    };
    const counts = { old: 1, older: 2, recent: 5, empty: 0 };
    const covered = "2026-09-16T11:00:00Z";
    // "recent" is inside the window and "empty" has nothing outstanding
    expect(staleUnreadChats(oldest, counts, covered)).toEqual(["older", "old"]);
    // no window rows at all covers nothing, so nothing is stale
    expect(staleUnreadChats(oldest, counts, "")).toEqual([]);
  });

  test("a short read covers the boundary — that is how a deleted unread is noticed", () => {
    const short = { ok: true, online: true, error: "", msgs: [msg({ ts: "2026-09-10T00:00:00Z" })], fetchedCount: 3 };
    // The boundary row is not there at all: the conversation has no more rows,
    // so the count computed from these IS the truth and the dot goes away.
    expect(coversBoundary(short, "2026-08-01T00:00:00Z", CATCHUP_CHAT_ROWS)).toBe(true);
  });

  test("a full read counts as covered only if it reached past the boundary", () => {
    const full = (from: string) => ({
      ok: true, online: true, error: "",
      msgs: [msg({ ts: from }), msg({ ts: "2026-09-16T00:00:00Z" })],
      fetchedCount: CATCHUP_CHAT_ROWS,
    });
    expect(coversBoundary(full("2026-07-01T00:00:00Z"), "2026-08-01T00:00:00Z")).toBe(true);
    expect(coversBoundary(full("2026-09-01T00:00:00Z"), "2026-08-01T00:00:00Z")).toBe(false);
    const failed = { ok: false, online: false, error: "offline", msgs: [], fetchedCount: 0 };
    expect(coversBoundary(failed, "2026-08-01T00:00:00Z")).toBe(false);
  });

  test("catch-up rows join the window once each", () => {
    const a = msg({ id: 1, ts: "2026-09-16T12:00:00Z" });
    const b = msg({ id: 2, ts: "2026-08-01T00:00:00Z" });
    const merged = mergeCatchupRows([a], [a, b]);
    expect(merged.map((m) => m.id)).toEqual([1, 2]);
    // a bridge that omits ROWIDs must not lose rows to the dedupe
    const bare = mergeCatchupRows([msg({ ts: "2026-09-16T12:00:00Z" })], [msg({ ts: "2026-08-01T00:00:00Z" })]);
    expect(bare).toHaveLength(2);
  });

  test("one busy conversation escalates alone, and stops at its own ceiling", () => {
    // The whole point of the change: depth is spent on the chat that needs it.
    const asked: number[] = [];
    const runner = ((_cmd: string, args: string[]) => {
      const limit = Number(args[args.length - 1]);
      asked.push(limit);
      // A conversation with more rows than the ceiling: every page comes back
      // full and never reaches back to the boundary.
      const msgs = Array.from({ length: limit }, (_, i) =>
        ({ ...msg({ ts: "2026-09-0" + (1 + (i % 9)) + "T00:00:00Z" }) }));
      return { status: 0, stdout: JSON.stringify(msgs), stderr: "", error: undefined };
    }) as never;

    const out = fetchChatBack("+15550100002", "2026-06-01T00:00:00Z", runner);
    expect(asked).toEqual([400, 800, 1600, 3200]);
    expect(asked[asked.length - 1]).toBe(CATCHUP_CHAT_MAX);
    expect(out.capped).toBe(true);   // -> the caller keeps that chat's count
  });

  test("a quiet conversation is one call, and is not capped", () => {
    const asked: number[] = [];
    const runner = ((_cmd: string, args: string[]) => {
      asked.push(Number(args[args.length - 1]));
      // 12 rows total: short of the ask, so the whole tail is in hand
      const msgs = Array.from({ length: 12 }, () => msg({ ts: "2026-07-01T00:00:00Z" }));
      return { status: 0, stdout: JSON.stringify(msgs), stderr: "", error: undefined };
    }) as never;

    const out = fetchChatBack("878478", "2026-06-01T00:00:00Z", runner);
    expect(asked).toEqual([400]);
    expect(out.capped).toBeUndefined();
  });

  test("a conversation the catch-up could not verify keeps its dots", () => {
    const counts = { a: 0, b: 3 };
    const oldest = { b: "2026-09-16T12:00:00Z" };
    const kept = keepUnverifiedUnread(
      counts, oldest,
      { a: 4, b: 1 }, { a: "2026-07-01T00:00:00Z", b: "2026-06-01T00:00:00Z" },
      new Set(["a"]),
    );
    // "a" was not reached this poll: the window saw none of its rows, so the
    // ledger keeps what it knew rather than reporting the undercount.
    expect(kept.counts.a).toBe(4);
    expect(kept.oldest.a).toBe("2026-07-01T00:00:00Z");
    // "b" was verified, so this poll's exact count stands even though it is lower
    expect(kept.counts.b).toBe(3);
    expect(kept.oldest.b).toBe("2026-09-16T12:00:00Z");
  });

  test("new arrivals still raise an unverified chat's count", () => {
    const kept = keepUnverifiedUnread(
      { a: 6 }, { a: "2026-09-16T12:00:00Z" },
      { a: 4 }, { a: "2026-07-01T00:00:00Z" },
      new Set(["a"]),
    );
    expect(kept.counts.a).toBe(6);
    // and the older boundary is the one that survives, so the next poll still
    // knows how far back this chat has to be reconciled
    expect(kept.oldest.a).toBe("2026-07-01T00:00:00Z");
  });
});

describe("selectToasts", () => {
  const allow = ["+15550100002"];

  test("a null-chat toast carries the handle, never the string null", () => {
    const out = selectToasts(
      [msg({ chat: null as unknown as string, handle: "+15550100002", ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z",
      allow,
      [],
    );
    expect(out[0]!.chat).toBe("+15550100002");
  });

  test("toasts an allowlisted inbound message", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", name: "Alex Rivera", ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z",
      allow,
      [],
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe("Alex Rivera");
  });

  // A toast for the conversation already open in front of you is noise, and
  // the same run suppresses its badge -- so without this gate the two
  // disagree: a notification fires saying there is something to read, and
  // there is nothing to click through to.
  test("does not toast the conversation being read", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30 11:00:00" })],
      "2026-08-30 10:00:00",
      allow,
      [],
      ["+15550100002"],
    );
    expect(out).toEqual([]);
  });

  test("still toasts every OTHER conversation while one is open", () => {
    const out = selectToasts(
      [
        msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30 11:00:00" }),
        msg({ chat: "+15550100003", handle: "+15550100003", ts: "2026-08-30 11:00:01" }),
      ],
      "2026-08-30 10:00:00",
      [...allow, "+15550100003"],     // both allowlisted: gate 4 is what differs
      [],
      ["+15550100002"],
    );
    expect(out.map((t) => t.chat)).toEqual(["+15550100003"]);
  });

  // Reading the canonical row covers its aliases, exactly as the read marks
  // do: a re-keyed group's retired chat row is the same conversation on screen.
  test("an alias of the open conversation is not toasted either", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30 11:00:00" })],
      "2026-08-30 10:00:00",
      allow,
      [],
      ["chat640665907856941413", "+15550100002"],   // canonical + alias
    );
    expect(out).toEqual([]);
  });

  test("nothing open toasts as before", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30 11:00:00" })],
      "2026-08-30 10:00:00",
      allow,
      [],
      [],
    );
    expect(out).toHaveLength(1);
  });

  // The badge already honours the Apple side (isUnread), so a toast for a
  // message read on the iPhone announces something the bar says is not there.
  test("does not toast a message already read on another device", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30T11:00:00Z", read: true })],
      "2026-08-30T10:00:00Z",
      allow,
      [],
    );
    expect(out).toEqual([]);
  });

  // Waking from suspend hands the collector everything that arrived while the
  // watermark stood still -- a night of messages, most of them read on the
  // phone hours ago, drained one notify-send at a time (#89).
  test("a wake-up backlog toasts only what is still unread", () => {
    const out = selectToasts(
      [
        msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30T23:00:00Z", text: "read on the phone", read: true }),
        msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30T23:30:00Z", text: "also read", read: true }),
        msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-31T07:00:00Z", text: "still unread", read: false }),
      ],
      "2026-08-30T22:00:00Z",
      allow,
      [],
    );
    expect(out.map((t) => t.ts)).toEqual(["2026-08-31T07:00:00Z"]);
    expect(out[0]?.text).toBe("New message");
    expect(JSON.stringify(out)).not.toContain("still unread");
  });

  // `read` arrives from imsg >= 1.9.0. An older bridge omits it, and undefined
  // must not read as "already seen" or that setup would never toast at all.
  test("a bridge that reports no read state toasts as before", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z",
      allow,
      [],
    );
    expect(out).toHaveLength(1);
  });

  test("drops senders that are not allowlisted", () => {
    // Bank alerts and 2FA codes are the reason this gate exists.
    const out = selectToasts(
      [msg({ chat: "878478", handle: "878478", ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z",
      allow,
      [],
    );
    expect(out).toEqual([]);
  });

  test("never toasts outbound", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", from_me: true, ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z",
      allow,
      [],
    );
    expect(out).toEqual([]);
  });

  test("never toasts the backlog on first run", () => {
    const out = selectToasts(
      [msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30T11:00:00Z" })],
      "",
      allow,
      [],
    );
    expect(out).toEqual([]);
  });

  test("suppresses a message already toasted — the self-thread echo guard", () => {
    // In the self-thread, the user's sent replies come back as from_me=false.
    // Without this dedupe the loop would notify on its own output forever.
    const m = msg({ chat: "+15550100001", handle: "+15550100001", ts: "2026-08-30T11:00:00Z", text: "echo" });
    const out = selectToasts([m], "2026-08-30T10:00:00Z", ["+15550100001"], [toastKey(m)]);
    expect(out).toEqual([]);
  });

  test("deduplicates identical messages within a single batch", () => {
    const m = msg({ chat: "+15550100002", handle: "+15550100002", ts: "2026-08-30T11:00:00Z" });
    const out = selectToasts([m, { ...m }], "2026-08-30T10:00:00Z", allow, []);
    expect(out).toHaveLength(1);
  });

  test("persisted toast keys are opaque and distinguish group senders", () => {
    const a = msg({ chat: "group", handle: "ALICE", text: "yes", ts: "2026-08-30T11:00:00Z" });
    const b = msg({ chat: "group", handle: "BOB", text: "yes", ts: "2026-08-30T11:00:00Z" });
    expect(toastKey(a)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(toastKey(a)).not.toContain("yes");
    expect(toastKey(a)).not.toBe(toastKey(b));
  });

  test("matches on handle when the chat id is an opaque GUID", () => {
    const out = selectToasts(
      [msg({ chat: "053856bb0d9a40e392db59eace1c56d1", handle: "+15550100004", ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z",
      ["+15550100004"],
      [],
    );
    expect(out).toHaveLength(1);
  });

  test("an empty allowlist toasts nothing", () => {
    const out = selectToasts(
      [msg({ ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z",
      [],
      [],
    );
    expect(out).toEqual([]);
  });
});

describe("maxTs", () => {
  test("returns the highest timestamp", () => {
    expect(maxTs([msg({ ts: "2026-08-30T09:00:00Z" }), msg({ ts: "2026-08-30T11:00:00Z" })], "")).toBe(
      "2026-08-30T11:00:00Z",
    );
  });

  test("never moves the watermark backwards on a short window", () => {
    expect(maxTs([msg({ ts: "2026-01-01T00:00:00Z" })], "2026-08-30T10:00:00Z")).toBe(
      "2026-08-30T10:00:00Z",
    );
  });

  test("an empty fetch leaves the watermark untouched", () => {
    expect(maxTs([], "2026-08-30T10:00:00Z")).toBe("2026-08-30T10:00:00Z");
  });
});

describe("state and allowlist I/O", () => {
  test("round-trips state", () => {
    const p = join(tmp(), "state.json");
    const opaque = `sha256:${"a".repeat(64)}`;
    expect(saveState({
      watermark: "2026-08-30T10:00:00Z", readMark: "2026-08-30T09:00:00Z",
      unreadCounts: { A: 2 }, unreadOldest: { A: "2026-08-30T09:01:00Z" },
      unreadInitialized: true, selfChats: ["SELF"],
      readMarks: { A: "2026-08-30T09:30:00Z" }, groups: {}, chatAliases: { OLD: "A" }, pins: { A: 0 }, toasted: [opaque],
      unselectable: ["49895"],
    }, p)).toBe(true);
    expect(loadState(p)).toEqual({
      watermark: "2026-08-30T10:00:00Z",
      readMark: "2026-08-30T09:00:00Z",
      unreadCounts: { A: 2 },
      unreadOldest: { A: "2026-08-30T09:01:00Z" },
      unreadInitialized: true,
      selfChats: ["SELF"],
      readMarks: { A: "2026-08-30T09:30:00Z" },
      unreadSince: {},
      groups: {},
      chatAliases: { OLD: "A" },
      pins: { A: 0 },
      alertsOff: [],
      mutedChats: [],
      muteKey: "",
      unselectable: ["49895"],
      toasted: [opaque],
    });
    expect(statSync(p).mode & 0o777).toBe(0o600);
  });

  test("a missing state file yields a safe empty watermark", () => {
    expect(loadState(join(tmp(), "nope.json"))).toEqual({
      watermark: "", readMark: "", unreadCounts: {}, unreadOldest: {}, unreadInitialized: false,
      selfChats: [], readMarks: {}, unreadSince: {}, groups: {}, chatAliases: {}, pins: {}, alertsOff: [], toasted: [],
    });
  });

  test("corrupt state does not throw", () => {
    const p = join(tmp(), "bad.json");
    writeFileSync(p, "{ this is not json");
    expect(loadState(p)).toEqual({
      watermark: "", readMark: "", unreadCounts: {}, unreadOldest: {}, unreadInitialized: false,
      selfChats: [], readMarks: {}, unreadSince: {}, groups: {}, chatAliases: {}, pins: {}, alertsOff: [], toasted: [],
    });
  });

  test("the toast ring is capped so the state file cannot grow forever", () => {
    const p = join(tmp(), "big.json");
    saveState({
      watermark: "x", readMark: "x", unreadCounts: {}, unreadOldest: {}, unreadInitialized: true,
      selfChats: [], readMarks: {}, unreadSince: {}, groups: {}, toasted: Array.from({ length: 500 }, (_, i) => `k${i}`),
    }, p);
    expect(loadState(p).toasted).toHaveLength(200);
  });

  test("legacy toast keys are scrubbed before the next save", () => {
    const p = join(tmp(), "legacy-text.json");
    writeFileSync(p, JSON.stringify({ watermark: "x", readMark: "x", toasted: ["ts|chat|secret body"] }));
    const state = loadState(p);
    expect(state.toasted[0]).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(state.toasted[0]).not.toContain("secret body");
    expect(saveState(state, p)).toBe(true);
    expect(readFileSync(p, "utf8")).not.toContain("secret body");
  });

  test("a state write failure is reported", () => {
    const blocker = join(tmp(), "not-a-directory");
    writeFileSync(blocker, "x");
    expect(saveState({
      watermark: "x", readMark: "x", unreadCounts: {}, unreadOldest: {}, unreadInitialized: true,
      selfChats: [], readMarks: {}, unreadSince: {}, groups: {}, toasted: [],
    }, join(blocker, "state.json"))).toBe(false);
  });

  test("a pre-two-mark state file inherits readMark from watermark", () => {
    // Migration guard: an old {watermark, toasted} file must report zero unread,
    // not a fabricated backlog, the first time the new collector reads it.
    const p = join(tmp(), "legacy.json");
    writeFileSync(p, JSON.stringify({ watermark: "2026-08-30T10:00:00Z", toasted: [] }));
    expect(loadState(p).readMark).toBe("2026-08-30T10:00:00Z");
    expect(loadState(p).readMarks).toEqual({});
  });

  test("a count-only ledger is reseeded so deletes can be reconciled", () => {
    const p = join(tmp(), "count-only.json");
    writeFileSync(p, JSON.stringify({
      watermark: "2026-08-30T12:00:00Z",
      readMark: "2026-08-30T10:00:00Z",
      unreadCounts: { A: 2 },
      unreadInitialized: true,
    }));
    expect(loadState(p).unreadInitialized).toBe(false);
  });

  // Both loaders swallow a parse error and return [], so a README example that
  // does not parse is indistinguishable from having no file: everything still
  // counts on the badge and nothing ever toasts, with no error anywhere. The
  // examples were fenced ```jsonc with a `//` line above the object, which
  // JSON.parse rejects -- copied as shown, they configured nothing.
  test("the README's allowlist and mutelist examples load as written", () => {
    const readme = readFileSync(new URL("./README.md", import.meta.url), "utf8");
    const blocks = [...readme.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => m[1]!);
    expect(blocks.length).toBeGreaterThanOrEqual(2);

    const allowBlock = blocks.find((b) => b.includes('"allow"'));
    const muteBlock = blocks.find((b) => b.includes('"mute"'));
    expect(allowBlock).toBeDefined();
    expect(muteBlock).toBeDefined();

    const a = join(tmp(), "readme-allow.json");
    writeFileSync(a, allowBlock!);
    expect(loadAllowlist(a).length).toBeGreaterThan(0);

    const m = join(tmp(), "readme-mute.json");
    writeFileSync(m, muteBlock!);
    expect(loadMutelist(m).length).toBeGreaterThan(0);
  });

  test("reads a bare-array allowlist", () => {
    const p = join(tmp(), "allow.json");
    writeFileSync(p, JSON.stringify(["+15551234567"]));
    expect(loadAllowlist(p)).toEqual(["+15551234567"]);
  });

  test("reads an {allow:[...]} allowlist", () => {
    const p = join(tmp(), "allow2.json");
    writeFileSync(p, JSON.stringify({ allow: ["+15551234567"], note: "ignored" }));
    expect(loadAllowlist(p)).toEqual(["+15551234567"]);
  });

  test("a missing allowlist is empty, not an error", () => {
    expect(loadAllowlist(join(tmp(), "none.json"))).toEqual([]);
  });

  test("non-string entries are filtered out", () => {
    const p = join(tmp(), "mixed.json");
    writeFileSync(p, JSON.stringify(["+15551234567", 42, null]));
    expect(loadAllowlist(p)).toEqual(["+15551234567"]);
  });
});

describe("Mac login session", () => {
  const reply = (gui: unknown, version: unknown = 1) => JSON.stringify({ version, gui });
  const ok = (stdout: string) => ({ status: 0, stdout, stderr: "" }) as never;
  const cachePath = () => join(mkdtempSync(join(tmpdir(), "blip-session-")), "mac-session.json");

  test("only a definite gui:false says signed-out; everything unclear is unknown", () => {
    expect(parseMacSession(reply(true))).toBe("ok");
    expect(parseMacSession(reply(false))).toBe("signed-out");
    for (const body of [reply(null), reply("no"), reply(0), reply(undefined), reply(true, 2), JSON.stringify({ gui: false }),
      "", "not json", "null", "[]", "{}"]) {
      expect(parseMacSession(body)).toBe("unknown");
    }
  });

  test("asks the bridge for `session`, and a failure or an older bridge is unknown, never signed-out", () => {
    const calls: string[][] = [];
    expect(fetchMacSession(((cmd: string, args: string[]) => { calls.push(args); return ok(reply(false)); }) as never)).toBe("signed-out");
    expect(calls[0]).toEqual(["--json", "session"]);
    for (const status of [1, 64, 69, 255, null]) {
      expect(fetchMacSession((() => ({ status, stdout: reply(false), stderr: "" })) as never)).toBe("unknown");
    }
    expect(fetchMacSession((() => { throw new Error("spawn failed"); }) as never)).toBe("unknown");
  });

  test("the answer is remembered for 20 s, then asked again", () => {
    const path = cachePath();
    let calls = 0;
    const runner = (() => { calls++; return ok(reply(false)); }) as never;
    const t0 = 1_800_000_000_000;
    expect(checkMacSession(runner, path, t0)).toBe("signed-out");
    expect(checkMacSession(runner, path, t0 + MAC_SESSION_FRESH_MS - 1)).toBe("signed-out");
    expect(calls).toBe(1);
    expect(checkMacSession((() => { calls++; return ok(reply(true)); }) as never, path, t0 + MAC_SESSION_FRESH_MS)).toBe("ok");
    expect(calls).toBe(2);
  });

  test("a clock that went backwards, or a cache that is not ours, is not trusted", () => {
    const path = cachePath();
    writeFileSync(path, JSON.stringify({ state: "signed-out", at: 2_000_000_000_000 }));
    expect(checkMacSession((() => ok(reply(true))) as never, path, 1_800_000_000_000)).toBe("ok");   // `at` is in the future
    for (const junk of ["not json", "[]", JSON.stringify({ state: "banana", at: 1_800_000_000_000 }),
      JSON.stringify({ state: "signed-out" }), JSON.stringify({ state: "signed-out", at: "now" })]) {
      writeFileSync(path, junk);
      expect(checkMacSession((() => ok(reply(true))) as never, path, 1_800_000_000_000)).toBe("ok");
    }
  });

  test("the cache file is private and holds a state and a clock, nothing else", () => {
    const path = cachePath();
    checkMacSession((() => ok(reply(false))) as never, path, 1_800_000_000_000);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ state: "signed-out", at: 1_800_000_000_000 });
  });

  test("an unwritable cache directory still answers", () => {
    expect(checkMacSession((() => ok(reply(false))) as never, "/proc/blip-nope/mac-session.json", 1_800_000_000_000)).toBe("signed-out");
  });
});

describe("stale atomic-write leftovers", () => {
  const fresh = () => { const d = mkdtempSync(join(tmpdir(), "blip-sweep-")); return { d, state: join(d, "state.json") }; };
  const plant = (path: string, ageMs: number) => {
    writeFileSync(path, "{}");
    const t = (Date.now() - ageMs) / 1000;
    utimesSync(path, t, t);
  };

  test("a save removes an hour-old state.json.<pid>.tmp and keeps everything else", () => {
    const { d, state } = fresh();
    plant(join(d, "state.json.3447586.tmp"), 2 * 3600_000);     // the real one: a crash, two months ago
    plant(join(d, "state.json.99.tmp"), 60_000);                // a writer that is running right now
    plant(join(d, "state.json.bak"), 9 * 3600_000);             // not ours: no pid, no .tmp
    plant(join(d, "window.json.123.tmp"), 9 * 3600_000);        // another file's temp
    plant(join(d, "state.json.12x.tmp"), 9 * 3600_000);         // pid must be digits
    plant(join(d, "AAAAAAAAAAA123.tmp"), 9 * 3600_000);         // digits after a prefix-length stem, but not our file
    expect(saveState({ ...loadState(state) }, state)).toBe(true);
    expect(existsSync(join(d, "state.json.3447586.tmp"))).toBe(false);
    for (const keep of ["state.json.99.tmp", "state.json.bak", "window.json.123.tmp", "state.json.12x.tmp", "AAAAAAAAAAA123.tmp", "state.json"]) {
      expect(existsSync(join(d, keep))).toBe(true);
    }
  });

  test("an unreadable directory never fails the save or the sweep", () => {
    expect(() => sweepStaleTemps("/nonexistent-dir-for-blip/state.json")).not.toThrow();
  });
});

describe("fetchMessages", () => {
  const fake = (r: { status: number; stdout?: string; stderr?: string }) =>
    (() => ({ status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" })) as never;

  test("parses a good response", () => {
    const r = fetchMessages(10, fake({ status: 0, stdout: JSON.stringify([msg()]) }));
    expect(r.ok).toBe(true);
    expect(r.online).toBe(true);
    expect(r.msgs).toHaveLength(1);
  });

  test("drops rows with neither chat nor handle, keeps handle-only rows", () => {
    // Leftovers of deleted conversations arrive with no chat and no handle;
    // one-off SMS senders arrive with no chat but a handle, and must stay.
    const r = fetchMessages(10, fake({ status: 0, stdout: JSON.stringify([
      msg(),
      msg({ chat: null as unknown as string, handle: "31614" }),
      msg({ chat: null as unknown as string, handle: null as unknown as string }),
    ]) }));
    expect(r.ok).toBe(true);
    expect(r.msgs.map((m) => m.handle)).toEqual(["+15551234567", "31614"]);
  });

  test("exit 69 reports the Mac offline, not a crash", () => {
    // 69 = EX_UNAVAILABLE, the documented code from the imsg shim's reachability guard.
    const r = fetchMessages(10, fake({ status: 69 }));
    expect(r.ok).toBe(false);
    expect(r.online).toBe(false);
    expect(r.error).toBe("Mac unreachable");
  });

  test("chat.db open timeout (exit 75 or legacy 69 stderr) keeps the Mac online and names the permission prompt", () => {
    for (const status of [75, 69]) {
      const r = fetchMessages(10, fake({
        status,
        stderr: "imsg: timed out opening chat.db — check for an unanswered macOS permission prompt on the Mac\n",
      }));
      expect(r.ok).toBe(false);
      expect(r.online).toBe(true);
      expect(r.error).toContain("permission prompt");
      expect(r.error).not.toBe("Mac unreachable");
    }
  });

  test("a non-zero exit surfaces the LAST stderr line (Python puts the cause last)", () => {
    const r = fetchMessages(10, fake({ status: 1, stderr: "Traceback (most recent call last):\n  File x\nValueError: bad row 7" }));
    expect(r.ok).toBe(false);
    expect(r.online).toBe(true);
    expect(r.error).toBe("ValueError: bad row 7");
  });
  test("a timeout (status null) reads as the Mac being asleep, not a bridge bug", () => {
    const r = fetchMessages(10, fake({ status: null, stderr: "" }));
    expect(r.ok).toBe(false);
    expect(r.online).toBe(false);
    expect(r.error).toMatch(/timed out/);
  });

  test("malformed stdout is reported, not thrown", () => {
    const r = fetchMessages(10, fake({ status: 0, stdout: "not json at all" }));
    expect(r.ok).toBe(false);
    expect(r.error).toContain("bad JSON");
  });

  test("a JSON object instead of an array is rejected", () => {
    const r = fetchMessages(10, fake({ status: 0, stdout: '{"oops":true}' }));
    expect(r.ok).toBe(false);
    expect(r.error).toContain("bad JSON");
  });
});

describe("fetchReadSnapshot", () => {
  const snapshot = JSON.stringify({ version: 1, chats: [
    { chat: "+15551234567", unread: 2, oldest: "2026-11-10T10:00:00Z", latest: "2026-11-10T11:00:00Z", aliases: [] },
    { chat: "chat0123", unread: 0, oldest: "", latest: "2026-11-09T11:00:00Z", aliases: ["chat0456"] },
  ] });
  const ok = (stdout: string) => ({ status: 0, stdout, stderr: "" }) as never;

  test("asks the bridge for the snapshot as JSON and parses every row", () => {
    const calls: string[][] = [];
    const got = fetchReadSnapshot(((cmd: string, args: string[]) => { calls.push([cmd, ...args]); return ok(snapshot); }) as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(1)).toEqual(["--json", "read-state"]);
    expect(got).toEqual({
      "+15551234567": { unread: 2, oldest: "2026-11-10T10:00:00Z", latest: "2026-11-10T11:00:00Z", aliases: [] },
      "chat0123": { unread: 0, oldest: "", latest: "2026-11-09T11:00:00Z", aliases: ["chat0456"] },
    });
  });

  test("says how the Mac's own switch for unknown senders stands, and nothing when the Mac does not", () => {
    for (const [said, want] of [[true, true], [false, false], [undefined, undefined], ["on", undefined], [1, undefined]] as const) {
      const mac: { screening?: boolean } = {};
      const body = JSON.stringify({ ...JSON.parse(snapshot), ...(said === undefined ? {} : { screening: said }) });
      expect(Object.keys(fetchReadSnapshot((() => ok(body)) as never, mac) ?? {})).toHaveLength(2);
      expect(mac.screening).toBe(want);
    }
  });

  test("a serve channel that predates read-state (status 64) is asked again one-shot", () => {
    let n = 0;
    const got = fetchReadSnapshot((() => (++n === 1
      ? { status: 64, stdout: "serve: 'read-state' is not available on this channel\n", stderr: "" }
      : { status: 0, stdout: snapshot, stderr: "" })) as never);
    expect(n).toBe(2);
    expect(Object.keys(got ?? {})).toEqual(["+15551234567", "chat0123"]);
  });

  test("any other failure is 'unavailable', never a guess and never a retry", () => {
    for (const status of [1, 69, 255, null]) {
      let n = 0;
      expect(fetchReadSnapshot((() => { n++; return { status, stdout: snapshot, stderr: "" }; }) as never)).toBeNull();
      expect(n).toBe(1);
    }
  });

  test("a body that is not a version-1 snapshot is unavailable", () => {
    for (const body of ["not json", "{}", JSON.stringify({ version: 2, chats: [] }),
      JSON.stringify({ version: 1, chats: [{ chat: "x", unread: 1, oldest: "", latest: "2026-11-10T11:00:00Z" }] })]) {
      expect(fetchReadSnapshot((() => ok(body)) as never)).toBeNull();
    }
  });
});

describe("adaptive unread catch-up", () => {
  test("expands until the previous watermark is inside the fetched window", () => {
    const all = [
      msg({ ts: "2026-08-30T12:04:00Z" }),
      msg({ ts: "2026-08-30T12:03:00Z" }),
      msg({ ts: "2026-08-30T12:02:00Z" }),
      msg({ ts: "2026-08-30T11:59:00Z" }),
    ];
    const limits: number[] = [];
    const fake = ((_cmd: string, args: string[]) => {
      const limit = Number(args[2]);
      limits.push(limit);
      return { status: 0, stdout: JSON.stringify(all.slice(0, limit)), stderr: "" };
    }) as never;
    const result = fetchMessagesAfter("2026-08-30T12:00:00Z", 2, fake);
    expect(result.ok).toBe(true);
    expect(result.msgs).toHaveLength(4);
    expect(limits).toEqual([2, 4]);
  });

  test("a dropped orphan row in a full page does not end the catch-up early (Astra #7)", () => {
    // Page 1 (limit 2) is FULL from the bridge's point of view, but one row has
    // neither chat nor handle and is dropped. Counting survivors read that as
    // "the bridge ran out" and stopped before the older unread.
    const all = [
      msg({ ts: "2026-08-30T12:03:00Z", handle: "+15550000001" }),
      msg({ ts: "2026-08-30T12:02:00Z", chat: null as unknown as string, handle: null as unknown as string }),
      msg({ ts: "2026-08-30T12:01:00Z", handle: "+15550000002" }),
      msg({ ts: "2026-08-30T11:59:00Z", handle: "+15550000003" }),
    ];
    const limits: number[] = [];
    const fake = ((_cmd: string, args: string[]) => {
      const limit = Number(args[2]);
      limits.push(limit);
      return { status: 0, stdout: JSON.stringify(all.slice(0, limit)), stderr: "" };
    }) as never;
    const r = fetchMessagesAfter("2026-08-30T12:00:00Z", 2, fake);
    expect(r.ok).toBe(true);
    expect(limits).toEqual([2, 4]);
    expect(r.fetchedCount).toBe(4);
    expect(r.msgs).toHaveLength(3);
  });

  test("catch-up stops doubling at CATCHUP_MAX_ROWS even if every page is full (Codex audit #12)", () => {
    const limits: number[] = [];
    const fake = ((_cmd: string, args: string[]) => {
      const limit = Number(args[2]);
      limits.push(limit);
      const rows = Array.from({ length: limit }, (_, i) => msg({ ts: "2026-08-30T12:01:00Z", handle: "H" + i }));
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as never;
    const r = fetchMessagesAfter("2026-08-30T12:00:00Z", 2, fake);
    expect(r.ok).toBe(true);
    expect(limits[limits.length - 1]).toBeLessThanOrEqual(CATCHUP_MAX_ROWS);
    expect(limits.length).toBeLessThan(20);
  });

  test("expands past an equal timestamp boundary", () => {
    const all = [
      msg({ ts: "2026-08-30T12:01:00Z", handle: "A" }),
      msg({ ts: "2026-08-30T12:00:00Z", handle: "B" }),
      msg({ ts: "2026-08-30T12:00:00Z", handle: "C" }),
    ];
    const limits: number[] = [];
    const fake = ((_cmd: string, args: string[]) => {
      const limit = Number(args[2]);
      limits.push(limit);
      return { status: 0, stdout: JSON.stringify(all.slice(0, limit)), stderr: "" };
    }) as never;
    expect(fetchMessagesAfter("2026-08-30T12:00:00Z", 2, fake).msgs).toHaveLength(3);
    expect(limits).toEqual([2, 4]);
  });

  test("the unread ledger records counts and its reconciliation boundary", () => {
    const rows = [
      msg({ chat: "A", ts: "2026-08-30T11:00:00Z" }),
      msg({ chat: "A", ts: "2026-08-30T10:30:00Z" }),
      msg({ chat: "A", ts: "2026-08-30T11:01:00Z", from_me: true }),
    ];
    expect(unreadCounts(rows, "2026-08-30T10:00:00Z", {})).toEqual({ A: 2 });
    expect(unreadOldest(rows, "2026-08-30T10:00:00Z", {})).toEqual({ A: "2026-08-30T10:30:00Z" });
  });

  test("rebuilding the covered unread range removes deleted rows", () => {
    const rowsAfterDelete = [msg({ chat: "A", ts: "2026-08-30T11:00:00Z" })];
    expect(unreadCounts(rowsAfterDelete, "2026-08-30T10:00:00Z", {})).toEqual({ A: 1 });
    expect(unreadOldest(rowsAfterDelete, "2026-08-30T10:00:00Z", {})).toEqual({ A: "2026-08-30T11:00:00Z" });
  });

  test("exact ledger counts override the bounded thread window", () => {
    const threads = buildThreads(
      [msg({ chat: "A", ts: "2026-08-30T11:00:00Z" })],
      "2026-08-30T10:00:00Z", {}, {}, { A: 151 },
    );
    expect(threads[0]!.unread).toBe(151);
  });
});

describe("readMarks pruning", () => {
  test("a per-thread mark at or below the global mark is dropped from state", () => {
    // collect() prunes; emulate its rule directly.
    const readMarks: Record<string, string> = { A: "2026-08-30T09:00:00Z", B: "2026-08-30T12:00:00Z" };
    const readMark = "2026-08-30T10:00:00Z";
    for (const [chat, ts] of Object.entries(readMarks)) if (ts <= readMark) delete readMarks[chat];
    expect(Object.keys(readMarks)).toEqual(["B"]);
  });
});

describe("text-bearing self twins", () => {
  test("a same-chat same-handle same-second text pair marks the self chat", () => {
    // imsg decodes attributedBody: the outbound twin is rarely empty.
    const msgs = [
      msg({ chat: "+15550100001", handle: "+15550100001", ts: "2026-08-30T21:45:00Z", from_me: true, text: "note" }),
      msg({ chat: "+15550100001", handle: "+15550100001", ts: "2026-08-30T21:45:00Z", from_me: false, text: "note" }),
    ];
    expect(detectSelfChats(msgs)).toEqual(["+15550100001"]);
    const out = dedupeSelfEcho(msgs);
    expect(out).toHaveLength(1);
    expect(out[0]!.from_me).toBe(true);
  });

  test("two different senders with the same text in one second stay distinct", () => {
    const msgs = [
      msg({ chat: "g", handle: "+15550100004", ts: "2026-08-30T21:45:00Z", from_me: false, text: "lol" }),
      msg({ chat: "g", handle: "+15550100005", ts: "2026-08-30T21:45:00Z", from_me: false, text: "lol" }),
    ];
    expect(detectSelfChats(msgs)).toEqual([]);
    expect(dedupeSelfEcho(msgs)).toHaveLength(2);
  });
});

describe("newGroupWrote", () => {
  const group = "ce5a593a78af408282d61461ade89135", at = "2026-09-01T10:00:00Z", later = "2026-09-01T11:00:00Z";
  const row = (chat: string, ts: string) => ({ chat, ts, handle: "+15550001111", from_me: false, text: "" }) as never;
  const known = { name: "", guid: "", participants: [] };
  test("asks once, for a message just in from a group not known yet", () => {
    expect(newGroupWrote([row(group, later)], at, {})).toBe(true);
    expect(newGroupWrote([row(group, at)], at, {})).toBe(false);
    expect(newGroupWrote([row(group, later)], at, { [group]: known })).toBe(false);
    expect(newGroupWrote([row(group, later)], at, { chat123: known }, { [group]: "chat123" })).toBe(false);
    expect(newGroupWrote([row("+15550001111", later), row("ava@example.test", later)], at, {})).toBe(false);
  });
});

describe("fetchGroups", () => {
  const fake = (r: { status: number; stdout?: string }) =>
    (() => ({ status: r.status, stdout: r.stdout ?? "", stderr: "" })) as never;
  test("parses sqlite -json rows into a map", () => {
    const g = fetchGroups(fake({ status: 0, stdout: JSON.stringify([{ chat: "abc", guid: "any;+;abc", name: "Team", participants: "+1,+2" }]) }));
    expect(g).toEqual({ abc: { name: "Team", guid: "any;+;abc", participants: ["+1", "+2"] } });
  });
  test("a failed lookup returns null so the cached copy is kept", () => {
    expect(fetchGroups(fake({ status: 69 }))).toBeNull();
    expect(fetchGroups(fake({ status: 0, stdout: "junk" }))).toBeNull();
  });
});

describe("phone-synced read state (imsg ≥1.9.0 `read`)", () => {
  const m = (over: Record<string, unknown>) => ({
    ts: "2026-08-31T12:00:00Z", from_me: false, handle: "+15551234567",
    name: null, service: "iMessage", chat: "+15551234567", text: "x", ...over,
  }) as never;

  test("a message read on the PHONE stops counting even past the local mark", () => {
    const counts = unreadCounts(
      [m({ read: true }), m({ ts: "2026-08-31T12:01:00Z", read: false })],
      "2026-08-31T00:00:00Z", {},
    );
    expect(counts["+15551234567"]).toBe(1);
  });

  test("rows without the read field fall back to local-only semantics", () => {
    const counts = unreadCounts([m({})], "2026-08-31T00:00:00Z", {});
    expect(counts["+15551234567"]).toBe(1);
  });

  test("Apple-unread still badges below the global floor (iPhone badge)", () => {
    const counts = unreadCounts([m({ read: false })], "2026-08-31T23:00:00Z", {});
    expect(counts["+15551234567"]).toBe(1);
  });

  test("opening a thread still hides its Apple-unread rows", () => {
    const counts = unreadCounts(
      [m({ read: false })],
      "2026-08-31T00:00:00Z",
      { "+15551234567": "2026-08-31T12:00:00Z" },
    );
    expect(counts["+15551234567"]).toBeUndefined();
  });

  test("a read tip hides older is_read=0 ghosts; an unread tip badges", () => {
    expect(unreadCounts([
      m({ ts: "2026-08-31T10:00:00Z", read: false }),
      m({ ts: "2026-08-31T12:00:00Z", read: true }),
    ], "2026-08-31T00:00:00Z", {})).toEqual({});
    expect(unreadCounts([
      m({ ts: "2026-08-31T10:00:00Z", read: true }),
      m({ ts: "2026-08-31T12:00:00Z", read: false }),
    ], "2026-08-31T23:00:00Z", {})["+15551234567"]).toBe(1);
  });
});

describe("future-dated messages must not poison read marks", () => {
  test("mark-all clamps the global mark to now; the future chat gets a per-chat mark", () => {
    // Simulated via collect()'s pieces: verify the clamp math directly.
    const { nowTs } = require("./collector") as typeof import("./collector");
    const now = nowTs();
    const future = "2099-01-01T00:00:00Z";
    expect(future > now).toBe(true);
    const readMark = future <= now ? future : now;
    expect(readMark).toBe(now);   // global mark never exceeds the clock
  });

  test("a chat read now stays readable for messages arriving later today", () => {
    const { isUnread, nowTs } = require("./collector") as typeof import("./collector");
    const mark = nowTs(new Date(Date.now() - 60000)); // read a minute ago
    const arriving = { ts: nowTs(), from_me: false, read: false } as never;
    expect(isUnread(arriving, mark)).toBe(true);  // new arrival still badges
  });
});

describe("failed-delivery detection", () => {
  const { selectFailures } = require("./collector") as typeof import("./collector");
  const now = "2026-08-31T20:30:00Z";
  const mine = (over: Record<string, unknown>) => ({
    ts: "2026-08-31T20:25:00Z", from_me: true, handle: "+15551234567", name: "Pat",
    service: "iMessage", chat: "+15551234567", text: "photo", ...over,
  }) as never;

  test("a recent own message with error≠0 becomes one failure toast", () => {
    const out = selectFailures([mine({ error: 25 })], [], now);
    expect(out.length).toBe(1);
    expect(out[0]!.name).toBe("Pat");
    expect(out[0]!.text).toContain("25");
    expect(out[0]!.key.startsWith("fail:")).toBe(true);
  });

  test("error 0, inbound rows, and old failures are ignored", () => {
    expect(selectFailures([mine({ error: 0 })], [], now).length).toBe(0);
    expect(selectFailures([mine({ error: 25, from_me: false })], [], now).length).toBe(0);
    expect(selectFailures([mine({ error: 25, ts: "2026-08-31T19:00:00Z" })], [], now).length).toBe(0);
  });

  test("a row the recipient has read is no failure, whatever error the Mac logged", () => {
    expect(selectFailures([mine({ service: "SMS", error: 4, read_at: "2026-08-31T20:25:06Z" })], [], now).length).toBe(0);
    expect(selectFailures([mine({ service: "SMS", error: 4 })], [], now).length).toBe(1);
  });

  test("an iMessage to a number that is not on it is only a failure when no text followed", () => {
    const refused = (ts: string) => mine({ error: 22, ts });
    // the Mac is sending it as a text: nobody is told before that had its time
    expect(selectFailures([refused("2026-08-31T20:29:45Z")], [], now)).toEqual([]);
    expect(selectFailures([refused("2026-08-31T20:29:15Z")], [], now)).toHaveLength(1);
    expect(selectFailures([refused("2026-08-31T20:29:15Z"), mine({ service: "SMS", ts: "2026-08-31T20:29:18Z" })], [], now)).toEqual([]);
    // any other failure is told at once
    expect(selectFailures([mine({ error: 4, ts: "2026-08-31T20:29:58Z" })], [], now)).toHaveLength(1);
  });

  test("dedupes through the toasted ring — interrupts exactly once", () => {
    const first = selectFailures([mine({ error: 25 })], [], now);
    const again = selectFailures([mine({ error: 25 })], first.map((f) => f.key), now);
    expect(again.length).toBe(0);
  });
});

describe("a message that has yet to arrive", () => {
  const { selectLate } = require("./collector") as typeof import("./collector");
  const now = "2026-08-31T20:30:00Z", PAT = "+15551234567", SAM = "+15551234568";
  const mine = (id: number, time: string, over: Record<string, unknown> = {}) => ({
    id, ts: time.length > 8 ? time : `2026-08-31T${time}Z`, from_me: true, handle: PAT, name: "Pat",
    service: "iMessage", chat: PAT, text: "photo", undelivered: true, ...over,
  }) as never;
  const told = (...msgs: never[]) => selectLate(msgs, [], now).notices.map((n) => n.chat);

  test("is told after an hour, and no more after a day", () => {
    expect(told(mine(1, "19:30:01"))).toEqual([]);
    expect(told(mine(1, "19:30:00"))).toEqual([PAT]);
    expect(told(mine(1, "2026-08-30T20:30:01Z"))).toEqual([PAT]);
    expect(told(mine(1, "2026-08-30T20:30:00Z"))).toEqual([]);
    expect(told(mine(1, "not a time at all"))).toEqual([]);
  });

  test("is not told once it arrived, was taken back or went as a text", () => {
    expect(told(mine(1, "19:00:00", { undelivered: undefined }))).toEqual([]);
    expect(told(mine(1, "19:00:00", { retracted: true }))).toEqual([]);
    expect(told(mine(1, "19:00:00"), mine(2, "20:10:00", { service: "SMS", undelivered: undefined }))).toEqual([]);
    expect(told(mine(1, "19:00:00", { service: "SMS", as_text: true, undelivered: undefined }))).toEqual([]);
  });

  test("brings one notification for all that wait in its conversation, and none for the next one there", () => {
    const first = selectLate([mine(1, "19:00:00"), mine(2, "19:10:00"), mine(3, "19:20:00", { chat: SAM, handle: SAM, name: "Sam" })], [], now);
    expect(first.notices.map((n) => [n.name, n.late])).toEqual([["Pat", true], ["Sam", true]]);
    expect(first.keys).toHaveLength(3);
    const next = selectLate([mine(1, "19:00:00"), mine(2, "19:10:00"), mine(4, "19:25:00")], first.keys, now);
    expect([next.notices, next.keys.length]).toEqual([[], 3]);
    // those have arrived since: the one after them is news again
    expect(selectLate([mine(5, "19:28:00")], next.keys, now).notices).toHaveLength(1);
  });

  test("leaves the words out", () => {
    expect(JSON.stringify(selectLate([mine(1, "19:00:00")], [], now))).not.toContain("photo");
  });
});

describe("a link that just arrived opens the share sheet", () => {
  const { firstUrl, selectIncomingLinks } = require("./collector") as typeof import("./collector");
  const WM = "2026-09-02T12:00:00Z";

  test("firstUrl finds one http(s) url and drops sentence punctuation", () => {
    expect(firstUrl("see https://gpc.sc/occ/pay to view bill.")).toBe("https://gpc.sc/occ/pay");
    expect(firstUrl("(https://example.com/a_b)")).toBe("https://example.com/a_b");
    expect(firstUrl("http://x.test/1?q=2#f")).toBe("http://x.test/1?q=2#f");
    expect(firstUrl("no link here")).toBe("");
    expect(firstUrl("ftp://nope.test/x")).toBe("");
    expect(firstUrl(null)).toBe("");
  });

  test("only NEW inbound links, newest last, one key each", () => {
    const out = selectIncomingLinks([
      msg({ ts: "2026-09-02T12:30:00Z", from_me: false, text: "read https://a.test/1" }),
      msg({ ts: "2026-09-02T11:00:00Z", from_me: false, text: "old https://b.test/2" }),   // before watermark
      msg({ ts: "2026-09-02T12:40:00Z", from_me: true, text: "mine https://c.test/3" }),   // outbound
      msg({ ts: "2026-09-02T12:50:00Z", from_me: false, text: "no url" }),
      msg({ ts: "2026-09-02T12:55:00Z", from_me: false, text: "later https://d.test/4" }),
    ], WM, []);
    expect(out.map((l) => l.url)).toEqual(["https://a.test/1", "https://d.test/4"]);
    expect(out[out.length - 1]!.url).toBe("https://d.test/4");   // the caller shows the newest
    expect(out.every((l) => l.key.startsWith("link:"))).toBe(true);
  });

  test("every link of a message rides along; url stays the first", () => {
    const out = selectIncomingLinks([
      msg({ ts: "2026-09-02T12:30:00Z", from_me: false, text: "two: https://a.test/1, and https://b.test/2." }),
    ], WM, []);
    expect(out[0]!.url).toBe("https://a.test/1");
    expect(out[0]!.urls).toEqual(["https://a.test/1", "https://b.test/2"]);
  });

  test("a link already read on the iPhone does not open the sheet after a long sleep", () => {
    const readLink = msg({ ts: "2026-09-02T12:30:00Z", from_me: false, text: "https://a.test/1", read: true });
    const unread = msg({ ts: "2026-09-02T12:31:00Z", from_me: false, text: "https://b.test/2", read: false });
    const out = selectIncomingLinks([readLink, unread], WM, []);
    expect(out.map((l) => l.url)).toEqual(["https://b.test/2"]);
  });

  test("a link fires once — its key suppresses the next poll", () => {
    const m = msg({ ts: "2026-09-02T12:30:00Z", from_me: false, text: "https://a.test/1" });
    const first = selectIncomingLinks([m], WM, []);
    expect(first.length).toBe(1);
    expect(selectIncomingLinks([m], WM, [first[0]!.key])).toEqual([]);
  });

  test("never the backlog on first run, never the self-thread", () => {
    const m = msg({ ts: "2026-09-02T12:30:00Z", from_me: false, text: "https://a.test/1" });
    expect(selectIncomingLinks([m], "", [])).toEqual([]);
    expect(selectIncomingLinks([m], WM, [], [String(m.chat || m.handle)])).toEqual([]);
  });
});

describe("a re-keyed group is ONE conversation", () => {
  const { aliasesFromChats, foldThreadAliases, foldChatRecord } =
    require("./collector") as typeof import("./collector");
  const chat = (id: string, aliases: string[] = []) => ({
    id, name: "Sportsball!", service: "iMessage", messages: 3, last: "2026-08-09T21:50:59Z",
    last_text: "", last_from_me: false, last_handle: "", last_name: null,
    pinned: false, pin_order: null, aliases,
  });
  const thread = (c: string, ts: string, count: number, unread: number) => ({
    chat: c, guid: "", name: "Sportsball!", handle: "+15551234567", service: "iMessage",
    last_ts: ts, last_text: "hi", last_from_me: false, count, unread,
    pinned: false, pin_order: null,
  }) as never;

  test("aliases map every older chat row onto the live one", () => {
    expect(aliasesFromChats([chat("chat2244", ["chat6703"]), chat("+1555", [])]))
      .toEqual({ chat6703: "chat2244" });
    // a row never aliases itself
    expect(aliasesFromChats([chat("chat2244", ["chat2244"])])).toEqual({});
  });

  test("two rows of one group become a single thread, counts summed", () => {
    const out = foldThreadAliases(
      [thread("chat6703", "2026-02-26T22:26:56Z", 5263, 1), thread("chat2244", "2026-08-09T21:50:59Z", 3477, 2)],
      { chat6703: "chat2244" },
    );
    expect(out.length).toBe(1);
    expect(out[0]!.chat).toBe("chat2244");
    expect(out[0]!.last_ts).toBe("2026-08-09T21:50:59Z");   // the LIVE row's preview
    expect(out[0]!.count).toBe(5263 + 3477);
    expect(out[0]!.unread).toBe(3);
  });

  test("the older row alone still shows, under the live id", () => {
    const out = foldThreadAliases([thread("chat6703", "2026-02-26T22:26:56Z", 5, 0)], { chat6703: "chat2244" });
    expect(out.length).toBe(1);
    expect(out[0]!.chat).toBe("chat2244");
  });

  test("no aliases is a no-op (same array back)", () => {
    const t = [thread("chat2244", "2026-08-09T21:50:59Z", 1, 0)];
    expect(foldThreadAliases(t, {})).toBe(t);
  });

  test("the unread ledger folds too — one badge, not two", () => {
    expect(foldChatRecord({ chat6703: 1, chat2244: 2, "+1555": 4 }, { chat6703: "chat2244" }, (a, b) => a + b))
      .toEqual({ chat2244: 3, "+1555": 4 });
    expect(foldChatRecord(
      { chat6703: "2026-02-26T22:26:56Z", chat2244: "2026-08-09T21:50:59Z" },
      { chat6703: "chat2244" },
      (a, b) => (a < b ? a : b),
    )).toEqual({ chat2244: "2026-02-26T22:26:56Z" });
  });

  test("a merged DM (phone + email) folds onto the live handle", () => {
    const phone = "+15550100001";
    const email = "pat@example.com";
    const out = foldThreadAliases(
      [
        thread(phone, "2026-09-04T21:32:29Z", 40, 0),
        thread(email, "2026-09-05T17:24:01Z", 12, 1),
      ],
      { [phone]: email },
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ chat: email, last_ts: "2026-09-05T17:24:01Z", unread: 1 });
  });

  // #165 review: a DM sends `--to <canonical>`, so an alias's service, the
  // other handle of a merged phone + email conversation, must not ride along.
  test("a merged DM keeps the canonical's own service, never the alias's", () => {
    const phone = "+15550100001";
    const email = "pat@example.com";
    const sms = (c: string, ts: string) => ({ ...(thread(c, ts, 1, 0) as object), service: "SMS" }) as never;
    const newerAlias = foldThreadAliases(
      [thread(email, "2026-09-04T21:32:29Z", 3, 0), sms(phone, "2026-09-05T17:24:01Z")],
      { [phone]: email },
    );
    expect(newerAlias[0]).toMatchObject({ chat: email, service: "iMessage" });
    // the canonical has no rows in the window: unknown, so the label decides
    const aliasOnly = foldThreadAliases([sms(phone, "2026-09-05T17:24:01Z")], { [phone]: email });
    expect(aliasOnly[0]).toMatchObject({ chat: email, service: "" });
  });

  test("foldThreadAliases keeps the canonical group GUID even when a retired alias appears first", () => {
    const oldGroup = "chat6703";
    const newGroup = "chat2244";
    const withGuid = (c: string, ts: string, guid: string) => ({ ...(thread(c, ts, 1, 0) as object), guid }) as never;
    const aliasFirst = foldThreadAliases(
      [
        withGuid(oldGroup, "2026-08-01T10:00:00Z", "any;+;chat6703"),
        withGuid(newGroup, "2026-08-09T21:50:59Z", "any;+;chat2244"),
      ],
      { [oldGroup]: newGroup },
    );
    expect(aliasFirst).toHaveLength(1);
    expect(aliasFirst[0]!.chat).toBe(newGroup);
    expect(aliasFirst[0]!.guid).toBe("any;+;chat2244");

    const canonFirst = foldThreadAliases(
      [
        withGuid(newGroup, "2026-08-09T21:50:59Z", "any;+;chat2244"),
        withGuid(oldGroup, "2026-08-01T10:00:00Z", "any;+;chat6703"),
      ],
      { [oldGroup]: newGroup },
    );
    expect(canonFirst[0]!.guid).toBe("any;+;chat2244");

    // When canonical has no guid in the window, fall back to alias's guid.
    const noCanonGuid = foldThreadAliases(
      [
        withGuid(oldGroup, "2026-08-01T10:00:00Z", "any;+;chat6703"),
        withGuid(newGroup, "2026-08-09T21:50:59Z", ""),
      ],
      { [oldGroup]: newGroup },
    );
    expect(noCanonGuid[0]!.guid).toBe("any;+;chat6703");
  });
});

describe("complete conversation list (mergeChats)", () => {
  const { mergeChats } = require("./collector") as typeof import("./collector");
  const windowThread = {
    chat: "+15551234567", guid: "", name: "Pat", handle: "+15551234567", service: "iMessage",
    last_ts: "2026-08-31T20:00:00Z", last_text: "hi", last_from_me: false, count: 3, unread: 1,
    pinned: false, pin_order: null,
  };
  const chats = [
    { id: "+15551234567", name: null, service: "iMessage", last: "2026-08-31T20:00:00Z",
      last_text: "hi", last_from_me: false, last_handle: "+15551234567", last_name: "Pat",
      pinned: false, pin_order: null, aliases: ["+15551234567"], pin_name: null },
    { id: "ce5a593a78af408282d61461ade89135", name: "Lunch Crew", service: "iMessage", last: "2026-08-31T19:00:00Z",
      last_text: "Nice", last_from_me: false, last_handle: "+15550001111", last_name: "Sam",
      pinned: false, pin_order: null, aliases: ["ce5a593a78af408282d61461ade89135"], pin_name: null },
    { id: "+15559990000", name: null, service: "SMS", last: "2026-08-20T09:00:00Z",
      last_text: "old news", last_from_me: true, last_handle: "+15559990000", last_name: "Quiet Q",
      pinned: false, pin_order: null, aliases: ["+15559990000"], pin_name: null },
  ];

  test("unnamed groups use resolved participants in both list merge paths", () => {
    const chat = {...chats[1]!, name:null};
    const info = {name:"", guid:"any;+;"+chat.id,
      participants:["+15551234567", "+15550001111"],
      participantNames:{"+15551234567":"Pat", "+15550001111":"Sam"}};
    const groups = {[chat.id]:info};
    const quiet = mergeChats([], [chat], groups, {})[0]!;
    expect(quiet.name).toBe("Pat & Sam");
    const existing = {...quiet, name:chat.id};
    expect(mergeChats([existing], [chat], groups, {})[0]!.name).toBe("Pat & Sam");
    expect(mergeChats([], [{...chat,name:"Custom title"}], groups, {})[0]!.name).toBe("Custom title");
    expect(mergeChats([], [chat], {[chat.id]:{...info,name:"Group title"}}, {})[0]!.name).toBe("Group title");
    const aliasChat = {...chat,id:"chat123456",aliases:["chat123456",chat.id]};
    const aliased = mergeChats([], [aliasChat], groups, {})[0]!;
    expect(aliased.name).toBe("Pat & Sam");
    expect(aliased.guid).toBe(info.guid);
    expect(mergeChats([], [chat], {}, {})[0]!.name).toBe(chat.id);
  });

    test("a group whose only name IS its chat id still names itself after people", () => {
      // The real shape, and the one the case above missed by using name:null.
      // `imsg chats` substitutes the identifier when a group has no display
      // name, so `name` came back as "3734fc1a..." and won the || chain ahead
      // of the participant fallback - unreachable for exactly the groups it is
      // for. Found live (Fred, 2026-09-10): 26 groups showed a raw hex id.
      const id = "ce5a593a78af408282d61461ade89135";
      const idChat = {...chats[1]!, id, name: id, aliases: [id]};
      const info = {name: "", guid: "any;+;" + id,
        participants: ["+15551234567", "+15550001111"],
        participantNames: {"+15551234567": "Pat", "+15550001111": "Sam"}};
      const groups = {[id]: info};
      expect(mergeChats([], [idChat], groups, {})[0]!.name).toBe("Pat & Sam");
      // and through the applyPin path, where an existing thread carries the id
      const existing = {...windowThread, chat: id, name: id, guid: "",
        participants: [{handle: "+15551234567", name: "Pat"},
                       {handle: "+15550001111", name: "Sam"}]};
      expect(mergeChats([existing], [idChat], groups, {})[0]!.name).toBe("Pat & Sam");
      // a retired alias id is just as much not-a-name
      const rekeyed = {...idChat, id: "chat9999", name: id, aliases: ["chat9999", id]};
      expect(mergeChats([], [rekeyed], {chat9999: info}, {})[0]!.name).toBe("Pat & Sam");
      // a real title still wins over the participants
      expect(mergeChats([], [{...idChat, name: "Lunch Crew"}], groups, {})[0]!.name).toBe("Lunch Crew");
    });

  test("quiet conversations outside the window appear, newest first", () => {
    const out = mergeChats([windowThread], chats, { ce5a593a78af408282d61461ade89135: { name: "Lunch Crew", guid: "any;+;ce5a", participants: [] } }, { ce5a593a78af408282d61461ade89135: 2 });
    expect(out.map((t) => t.chat)).toEqual(["+15551234567", "ce5a593a78af408282d61461ade89135", "+15559990000"]);
    const grp = out[1]!;
    expect(grp.name).toBe("Lunch Crew");
    expect(grp.guid).toBe("any;+;ce5a");   // still sendable
    expect(grp.unread).toBe(2);            // from the ledger
    expect(grp.last_text).toBe("Nice");
  });

  test("a chat already covered by the window keeps the window's richer row", () => {
    const out = mergeChats([windowThread], chats, {}, {});
    expect(out[0]!.count).toBe(windowThread.count);
    expect(out[0]!.unread).toBe(windowThread.unread);
  });

  // Live shape (Ian, 2026-09-16): a 1:1 keyed by an iCloud address, with the
  // phone number as an alias of the same cluster, every inbound iMessage — and
  // `imsg chats` reporting the cluster as RCS because its newest row was Blip's
  // own last send. Blip then passed `--service RCS` and every reply left green,
  // which made the next list row green too.
  test("a merged 1:1 the window computed as iMessage is not turned green by the chat list", () => {
    const merged = {
      ...chats[0]!, id: "nancy@icloud.com", service: "RCS",
      aliases: ["nancy@icloud.com", "+15551234567"],
    };
    const blue = { ...windowThread, chat: "nancy@icloud.com", service: "iMessage" };
    expect(mergeChats([blue], [merged], {}, {})[0]!.service).toBe("iMessage");
  });

  // Same failure when the unified row is stored as SMS. `any;-;+number` chats
  // are service_name SMS even when the live thread is iMessage. Copying that
  // onto the thread makes Blip add `--service SMS` and send a green bubble.
  test("a unified SMS chat row does not override a DM's iMessage send service", () => {
    const unified = { ...chats[0]!, service: "SMS" };
    expect(mergeChats([windowThread], [unified], {}, {})[0]!.service).toBe("iMessage");
  });

  test("a DM whose own id has no rows in the window takes the label", () => {
    // what foldThreadAliases leaves when only an alias had rows
    const unknown = { ...windowThread, service: "" };
    expect(mergeChats([unknown], [{ ...chats[0]!, service: "SMS" }], {}, {})[0]!.service).toBe("SMS");
  });

  // Live shapes (2026-11-12, a macOS 27.2 gateway). Two Android contacts, both
  // texting on RCS, so the window says RCS. One chat row's label said
  // iMessage, so with their reply the newest row, every send went out as
  // iMessage and failed with error 22. The other's label said SMS, so every
  // send went out as plain SMS, which the Mac logged as error 4. The label
  // follows the Mac's own last send, so it never corrected itself.
  test("an RCS contact whose chat row still says iMessage is sent RCS", () => {
    const rcs = { ...windowThread, service: "RCS" };
    const label = { ...chats[0]!, service: "iMessage", last_from_me: false };
    expect(mergeChats([rcs], [label], {}, {})[0]!.service).toBe("RCS");
  });

  test("an RCS contact whose chat row says SMS is sent RCS", () => {
    const rcs = { ...windowThread, service: "RCS" };
    const label = { ...chats[0]!, service: "SMS" };
    expect(mergeChats([rcs], [label], {}, {})[0]!.service).toBe("RCS");
  });

  test("the label cannot move a DM with rows onto iMessage either", () => {
    const green = { ...windowThread, service: "SMS" };
    expect(mergeChats([green], [chats[0]!], {}, {})[0]!.service).toBe("SMS");
  });

  test("a quiet DM the window has no rows for still takes the list's service", () => {
    const out = mergeChats([windowThread], chats, {}, {});
    expect(out.find((t) => t.chat === "+15559990000")!.service).toBe("SMS");
  });

  // Live shape: a contact who moved from iPhone to Android, every recent
  // inbound SMS, one send that went out as iMessage and failed (error 22).
  // That failed row is the cluster's newest, so `imsg chats` called the DM
  // iMessage and every later send failed the same way.
  test("a green DM is not turned blue by the list when the newest row is our own", () => {
    const green = { ...windowThread, service: "SMS" };
    const ours = { ...chats[0]!, service: "iMessage", last_from_me: true };
    expect(mergeChats([green], [ours], {}, {})[0]!.service).toBe("SMS");
  });

  test("a group still takes the list service, since it sends by chat id", () => {
    const id = "ce5a593a78af408282d61461ade89135";
    const group = { ...windowThread, chat: id, service: "iMessage" };
    const listed = { ...chats[1]!, service: "SMS" };
    expect(mergeChats([group], [listed], {}, {})[0]!.service).toBe("SMS");
  });

  test("pinned rows receive Messages-style names and cleaned latest previews", () => {
    const namedChats = chats.map((chat, index) => index === 0
      ? { ...chat, pin_name: "Pat", last_text: "Photo" }
      : chat);
    const matchingWindow = { ...windowThread, last_text: "\uFFFC" };
    const out = mergeChats([matchingWindow], namedChats, {}, {});
    expect(out[0]!.pin_name).toBe("Pat");
    expect(out[0]!.last_text).toBe("Photo");
  });

  test("DM rows are named from the contact, groups from the group cache", () => {
    const out = mergeChats([], chats, {}, {});
    expect(out.find((t) => t.chat === "+15559990000")!.name).toBe("Quiet Q");
    expect(out.find((t) => t.chat === "ce5a593a78af408282d61461ade89135")!.name).toBe("Lunch Crew");
  });

  test("mirrored pins sort first in Messages pin order, ahead of activity", () => {
    const out = mergeChats(
      [
        { ...windowThread, last_ts: "2026-08-31T22:00:00Z" },
        { ...windowThread, chat: "+15557770000", last_ts: "2026-08-31T21:00:00Z", pinned: false, pin_order: null },
      ],
      [
        { ...chats[0]!, pinned: false, pin_order: null },
        { ...chats[1]!, pinned: true, pin_order: 1 },
      ],
      {},
      {},
    );
    expect(out.map((t) => t.chat)).toEqual([
      "ce5a593a78af408282d61461ade89135",
      "+15551234567",
      "+15557770000",
    ]);
    expect(out[0]!.pinned).toBe(true);
    expect(out[0]!.pin_order).toBe(1);
  });
});

describe("pinned conversation metadata", () => {
  test("fetchChats preserves pin state and tolerates an older bridge", () => {
    const runner = ((_: string, __: string[]) => ({
      status: 0,
      stdout: JSON.stringify([
        {
          id: "+15551234567", name: "Pat", service: "iMessage", last: "2026-08-31T20:00:00Z",
          last_text: "hi", last_from_me: false, last_handle: "+15551234567", last_name: "Pat",
          pinned: true, pin_order: 0,
        },
        {
          id: "+15550001111", name: null, service: "SMS", last: "2026-08-31T19:00:00Z",
          last_text: "old", last_from_me: true, last_handle: "+15550001111", last_name: null,
        },
      ]),
      stderr: "",
    })) as never;
    const out = fetchChats(runner)!;
    expect(out[0]!.pinned).toBe(true);
    expect(out[0]!.pin_order).toBe(0);
    expect(out[1]!.pinned).toBe(false);
    expect(out[1]!.pin_order).toBe(null);
  });

  test("migrated named groups combine alias history, unread counts, and pin state", () => {
    const oldId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const newId = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const baseThread = {
      chat: newId, guid: "", name: "Project Team", handle: "+15550000001",
      service: "iMessage", last_ts: "2026-09-02 19:29:00", last_text: "",
      last_from_me: false, count: 0, unread: 0, pinned: false, pin_order: null,
    };
    const source = [{
      id: newId, aliases: [newId, oldId], name: "Project Team", service: "iMessage",
      last: "2026-09-02 19:29:00", last_text: "new side", last_from_me: false,
      last_handle: "+15550000001", last_name: "Eric", pinned: true, pin_order: 1,
      pin_name: "Project Team",
    }];
    const rich = [
      { ...baseThread, chat: oldId, name: "Project Team", count: 5, unread: 2,
        last_ts: "2026-09-01 09:00:00", last_text: "old side" },
      { ...baseThread, chat: newId, name: "Project Team", count: 3, unread: 1,
        last_ts: "2026-09-02 19:29:00", last_text: "new side" },
    ];
    const { foldThreadAliases, mergeChats } = require("./collector") as typeof import("./collector");
    const folded = foldThreadAliases(rich as never, { [oldId]: newId });
    const out = mergeChats(folded, source, {
      [newId]: { name: "Project Team", guid: `any;+;${newId}`, participants: ["+1", "+2"] },
    }, {});
    expect(out).toHaveLength(1);
    expect(out[0]!.chat).toBe(newId);
    expect(out[0]!.aliases).toEqual([newId, oldId]);
    expect(out[0]!.count).toBe(8);
    expect(out[0]!.unread).toBe(3);
    expect(out[0]!.pinned).toBe(true);
    expect(out[0]!.guid).toBe(`any;+;${newId}`);
  });
});

describe("explainBridgeError — a dim icon is not a diagnosis", () => {
  const { explainBridgeError } = require("./collector") as typeof import("./collector");
  test("missing Full Disk Access names the grant", () => {
    expect(explainBridgeError(1, "sqlite3.OperationalError: unable to open database file")).toContain("Full Disk Access");
    expect(explainBridgeError(1, "authorization denied")).toContain("Full Disk Access");
  });
  test("missing Automation names the prompt", () => {
    expect(explainBridgeError(1, "execution error: Not authorized to send Apple events to Messages. (-1743)")).toContain("Automation");
  });
  test("unconfigured shim points at blip-setup", () => {
    expect(explainBridgeError(78, "blip: no Mac configured — run blip-setup")).toContain("blip-setup");
  });
  test("missing Mac tools points at blip-setup", () => {
    expect(explainBridgeError(2, "python3: can't open file '/Users/x/.blip/bin/imsg': [Errno 2] No such file or directory")).toContain("blip-setup");
  });
  test("chat.db open timeout names the macOS permission prompt", () => {
    expect(explainBridgeError(75, "imsg: timed out opening chat.db — check for an unanswered macOS permission prompt on the Mac"))
      .toContain("permission prompt");
  });
  test("unknown errors fall back to the last stderr line", () => {
    expect(explainBridgeError(3, "something odd\nmore")).toBe("more");
    expect(explainBridgeError(3, "")).toBe("imsg exit 3");
  });
});

describe("toast identity is stable across polls (2.1.6)", () => {
  test("the same message with its text decoded on the second poll toasts once", () => {
    const first = { ts: "2026-09-01T20:00:05Z", from_me: false, handle: "+15550001111", name: "T", service: "iMessage", chat: "+15550001111", text: "" } as ImsgMessage;
    const second = { ...first, text: "Ok, I will be there" };
    const allow = ["+15550001111"];
    const t1 = selectToasts([first], "2026-09-01T20:00:00Z", allow, []);
    expect(t1).toHaveLength(1);
    const t2 = selectToasts([second], "2026-09-01T20:00:00Z", allow, [t1[0]!.key]);
    expect(t2).toHaveLength(0);
  });
  test("a bridge ROWID wins over the ts/chat/handle fallback", () => {
    const a = { id: 42, ts: "2026-09-01T20:00:05Z", from_me: false, handle: "h", name: null, service: "iMessage", chat: "h", text: "x" } as ImsgMessage;
    const b = { ...a, ts: "2026-09-01T20:00:09Z", text: "y" };
    expect(toastKey(a)).toBe(toastKey(b));
  });
});

describe("self-chat promotion is not persisted on one coincidence (2.2.0)", () => {
  const dm = (ts: string, from_me: boolean, text: string) =>
    ({ ts, from_me, handle: "+15550002222", name: "B", service: "iMessage", chat: "+15550002222", text } as ImsgMessage);
  test("a single same-second 'ok' pair dedupes for display but does not promote for persistence", () => {
    const pair = [dm("2026-09-01T20:00:05Z", true, "ok"), dm("2026-09-01T20:00:05Z", false, "ok")];
    expect(detectSelfChats(pair)).toEqual(["+15550002222"]);      // display-time dedupe still works
    expect(detectSelfChats(pair, 2)).toEqual([]);                  // persistence needs a second twin
  });
  test("two twins at different seconds do promote", () => {
    const rows = [dm("2026-09-01T20:00:05Z", true, "a"), dm("2026-09-01T20:00:05Z", false, "a"),
                  dm("2026-09-01T20:00:09Z", true, "b"), dm("2026-09-01T20:00:09Z", false, "b")];
    expect(detectSelfChats(rows, 2)).toEqual(["+15550002222"]);
  });
});

describe("failure-toast keys survive the ring normalizer (2.2.0)", () => {
  const { selectFailures } = require("./collector") as typeof import("./collector");
  test("a fail: key is kept verbatim on load, so a failed send toasts once", () => {
    const m = { id: 9, ts: "2026-09-01T20:00:05Z", from_me: true, handle: "h", name: "H", service: "iMessage", chat: "h", text: "x", error: 25 } as ImsgMessage;
    const first = selectFailures([m], [], "2026-09-01T20:05:00Z");
    expect(first).toHaveLength(1);
    const tmp = `${process.env.XDG_CACHE_HOME}/state-${process.pid}.json`;
    saveState({ ...loadState(tmp), toasted: [first[0]!.key] }, tmp);
    const again = selectFailures([m], loadState(tmp).toasted, "2026-09-01T20:05:00Z");
    expect(again).toHaveLength(0);
  });
});

describe("pushing read state back to the Mac", () => {
  const { pushReadArgs, pushReadPolicy, hidesSenders, macUnreadCount } = require("./collector") as typeof import("./collector");
  const conf = (body: string): string => {
    const p = `${process.env.XDG_CACHE_HOME}/push-conf-${process.pid}-${Math.random().toString(36).slice(2)}`;
    writeFileSync(p, body);
    return p;
  };

  test("the default is `all` — the gesture only, because it cannot steal focus", () => {
    expect(pushReadPolicy(conf("host=mac\n"))).toBe("all");
    expect(pushReadPolicy(`${process.env.XDG_CACHE_HOME}/absent-${process.pid}`)).toBe("all");
    expect(pushReadPolicy(conf("host=mac\npush_read=all\n"))).toBe("all");
  });

  test("off and thread are honoured, spelling and case are forgiving", () => {
    expect(pushReadPolicy(conf("push_read=off\n"))).toBe("off");
    expect(pushReadPolicy(conf("push_read = FALSE\n"))).toBe("off");
    expect(pushReadPolicy(conf("push_read=thread\n"))).toBe("thread");
    expect(pushReadPolicy(conf("push_read=chat\n"))).toBe("thread");
  });

  test("the Mac's own unread count: conversations, not messages, and only when it can be known", () => {
    const row = (unread: number) => ({ unread, oldest: unread ? "2026-09-01T10:00:00Z" : "", latest: "2026-09-01T10:00:00Z", aliases: [] });
    expect(macUnreadCount({ a: row(3), b: row(0), c: row(1) }, false)).toBe(2);
    expect(macUnreadCount({ a: row(0) }, false)).toBe(0);
    expect(macUnreadCount({}, false)).toBe(0);
    // no snapshot this poll, or senders the snapshot is silent about: no number, not a zero
    expect(macUnreadCount(null, false)).toBeUndefined();
    expect(macUnreadCount({ a: row(0) }, true)).toBeUndefined();
  });

  test("hide_spam and hide_unknown are read as the shim reads them", () => {
    expect(hidesSenders(conf("host=mac\npush_read=thread\n"))).toBe(false);
    expect(hidesSenders(`${process.env.XDG_CACHE_HOME}/absent-${process.pid}`)).toBe(false);
    expect(hidesSenders(conf("hide_spam=on\n"))).toBe(true);
    expect(hidesSenders(conf("hide_unknown = YES   # no strangers\n"))).toBe(true);
    expect(hidesSenders(conf('hide_unknown="1"\n'))).toBe(true);
    expect(hidesSenders(conf("hide_spam='true'\n"))).toBe(true);
    expect(hidesSenders(conf("hide_spam=off\nhide_unknown=no\n"))).toBe(false);
    // the last line for a key wins, and a commented-out line is no line
    expect(hidesSenders(conf("hide_spam=on\nhide_spam=off\n"))).toBe(false);
    expect(hidesSenders(conf("hide_spam=off\nhide_spam=on\n"))).toBe(true);
    expect(hidesSenders(conf("# hide_spam=on\n"))).toBe(false);
    expect(hidesSenders(conf("hide_spam_extra=on\nxhide_unknown=on\n"))).toBe(false);
  });

  test("mark-all-read pushes --all under every policy but off", () => {
    expect(pushReadArgs("all", { markRead: true, readChat: "" })).toEqual(["--all"]);
    expect(pushReadArgs("thread", { markRead: true, readChat: "" })).toEqual(["--all"]);
    expect(pushReadArgs("off", { markRead: true, readChat: "" })).toBeNull();
  });

  test("opening one conversation pushes only under `thread`", () => {
    expect(pushReadArgs("all", { markRead: false, readChat: "+15550100011" })).toBeNull();
    expect(pushReadArgs("thread", { markRead: false, readChat: "+15550100011" }))
      .toEqual(["--chat", "+15550100011"]);
    expect(pushReadArgs("thread", { markRead: false, readChat: "them@example.com" }))
      .toEqual(["--chat", "them@example.com"]);
  });

  test("group reads carry the opaque chat ID, never the last speaker", () => {
    expect(pushReadArgs("thread", { markRead: false, readChat: "chat900000000000000001" })).toEqual(["--chat", "chat900000000000000001"]);
    expect(pushReadArgs("thread", { markRead: false, readChat: "ce5a593a78af408282d61461ade89135" })).toEqual(["--chat", "ce5a593a78af408282d61461ade89135"]);
    expect(pushReadArgs("thread", { markRead: false, readChat: "" })).toBeNull();
  });

  test("mark-unread pushes --unread for a DM or a group, by its own id", () => {
    expect(pushUnreadArgs("+15550100011")).toEqual(["--unread", "+15550100011"]);
    expect(pushUnreadArgs("them@example.com")).toEqual(["--unread", "them@example.com"]);
    // a group, in both shapes its id comes in: refused until 2026-12-16
    expect(pushUnreadArgs("ce5a593a78af408282d61461ade89135")).toEqual(["--unread", "ce5a593a78af408282d61461ade89135"]);
    expect(pushUnreadArgs("chat900000000000000001")).toEqual(["--unread", "chat900000000000000001"]);
    // a sender that is a name is neither: the Mac has no link that selects it
    expect(pushUnreadArgs("TRAILBANK")).toBeNull();
    expect(pushUnreadArgs("")).toBeNull();
  });

  test("mark-unread waits for the Mac and surfaces a failure", () => {
    const ok = () => ({ status: 0, stdout: "marked\n", stderr: "" }) as never;
    expect(markUnreadOnMac("+15550100011", "$HOME", ok)).toEqual({ ok: true, error: "" });
    const no = () => ({ status: 77, stdout: "", stderr: "imsg-read: Accessibility is not granted.\n" }) as never;
    expect(markUnreadOnMac("+15550100011", "$HOME", no).ok).toBe(false);
    expect(markUnreadOnMac("ce5a593a78af408282d61461ade89135", "$HOME", ok)).toEqual({ ok: true, error: "" });
    expect(markUnreadOnMac("TRAILBANK", "$HOME", ok).error).toContain("cannot be marked unread");
  });

  test("conversationAct marks a conversation known, and never one the Mac cannot select", () => {
    const calls: string[][] = [];
    const runner = (_bin: string, args: string[]) => {
      calls.push(args);
      return { status: 0, stdout: "known\n", stderr: "" } as never;
    };
    for (const id of ["64276", "+15550100011", "chat900000000000000001"])
      expect(conversationAct("known", id, "$HOME", runner)).toEqual({ ok: true, error: "" });
    expect(conversationAct("known", "TRAILBANK", "$HOME", runner).ok).toBe(false);
    expect(calls).toEqual([["--known", "64276"], ["--known", "+15550100011"], ["--known", "chat900000000000000001"]]);
    expect(conversationAct("notspam", "49895", "$HOME", runner)).toEqual({ ok: true, error: "" });
    expect(calls.pop()).toEqual(["--not-spam", "49895"]);
    const no = () => ({ status: 1, stdout: "", stderr: "imsg-read: 'Mark as Known' was not available\n" }) as never;
    expect(conversationAct("known", "64276", "$HOME", no).error).toContain("was not available");
  });

  test("conversationAct maps pin/mute onto imsg-read, for a group under its own id", () => {
    const calls: string[][] = [];
    const runner = (_bin: string, args: string[]) => {
      calls.push(args);
      return { status: 0, stdout: "ok\n", stderr: "" } as never;
    };
    expect(conversationAct("pin", "+15550100011", "$HOME", runner).ok).toBe(true);
    expect(calls[0]).toEqual(["--pin", "+15550100011"]);
    for (const [act, flag] of [["pin", "--pin"], ["unpin", "--unpin"], ["mute", "--mute"], ["unmute", "--unmute"]]) {
      for (const group of ["ce5a593a78af408282d61461ade89135", "chat900000000000000001"]) {
        calls.length = 0;
        expect(conversationAct(act!, group, "$HOME", runner)).toEqual({ ok: true, error: "" });
        expect(calls).toEqual([[flag!, group]]);
      }
    }
    // never a sender the Mac cannot select, and a group is never blocked: Block is a person's
    calls.length = 0;
    expect(conversationAct("mute", "TRAILBANK", "$HOME", runner).ok).toBe(false);
    expect(conversationAct("block", "chat900000000000000001", "$HOME", runner).ok).toBe(false);
    expect(conversationAct("block", "ce5a593a78af408282d61461ade89135", "$HOME", runner).ok).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("mark as unread", () => {
  test("stampBefore is one second earlier", () => {
    expect(stampBefore("2026-08-30T10:00:00Z")).toBe("2026-08-30T09:59:59Z");
  });

  test("lastInboundTs skips outbound and tapbacks", () => {
    expect(lastInboundTs([
      msg({ ts: "2026-08-30T09:00:00Z" }),
      msg({ ts: "2026-08-30T11:00:00Z", from_me: true }),
      msg({ ts: "2026-08-30T12:00:00Z", tapback: true }),
    ], "+15551234567")).toBe("2026-08-30T09:00:00Z");
  });

  test("effectiveMark prefers unreadSince even below the global floor", () => {
    expect(effectiveMark("A", "2026-08-30T10:00:00Z", { A: "2026-08-30T11:00:00Z" }, { A: "2026-08-30T09:00:00Z" }))
      .toBe("2026-08-30T09:00:00Z");
  });

  test("unreadCounts honours unreadSince even when Apple already marked the row read", () => {
    const rows = [msg({ chat: "A", handle: "A", ts: "2026-08-30T09:30:00Z", read: true })];
    expect(unreadCounts(rows, "2026-08-30T10:00:00Z", {}, [], { A: "2026-08-30T09:00:00Z" })).toEqual({ A: 1 });
    expect(unreadCounts(rows, "2026-08-30T10:00:00Z", {}, [])).toEqual({});
  });
});

describe("which service a DM sends on (@lukejmorrison, PR #4)", () => {
  const { normalizeSendService, sendServiceForMessages } =
    require("./collector") as typeof import("./collector");
  const at = (min: number, over: Partial<ImsgMessage> = {}) =>
    msg({ ts: `2026-09-03T10:${String(min).padStart(2, "0")}:00Z`, ...over });

  test("normalizes what chat.db says into what imsg-send accepts", () => {
    expect(normalizeSendService("SMS")).toBe("SMS");
    expect(normalizeSendService("rcs")).toBe("RCS");
    expect(normalizeSendService("iMessage")).toBe("iMessage");
    expect(normalizeSendService("")).toBe("iMessage");
    expect(normalizeSendService(null)).toBe("iMessage");
  });

  test("last INBOUND wins — a failed outbound never flips the thread back", () => {
    expect(sendServiceForMessages([
      at(0, { from_me: false, service: "SMS" }),
      at(1, { from_me: true, service: "iMessage", error: 3 }),
    ])).toBe("SMS");
  });

  test("a newer inbound iMessage beats older SMS history", () => {
    expect(sendServiceForMessages([
      at(0, { from_me: false, service: "SMS" }),
      at(1, { from_me: false, service: "iMessage" }),
    ])).toBe("iMessage");
  });

  test("after a failed iMessage, a contact who texts us on RCS is sent RCS, not SMS", () => {
    // SMS to an RCS contact is what the Mac logged error 4 on (2026-11-12)
    expect(sendServiceForMessages([
      at(0, { from_me: false, service: "RCS" }),
      at(1, { from_me: true, service: "iMessage", error: 22 }),
    ])).toBe("RCS");
    expect(sendServiceForMessages([
      at(0, { from_me: false, service: "SMS" }),
      at(1, { from_me: true, service: "iMessage", error: 22 }),
    ])).toBe("SMS");
  });

  test("a read receipt clears a relayed SMS or RCS in a 1:1, and nothing else", () => {
    const { sendFailed } = require("./collector") as typeof import("./collector");
    const read = "2026-09-03T10:00:06Z";
    expect(sendFailed(at(0, { from_me: true, service: "SMS", error: 4 }))).toBe(true);
    expect(sendFailed(at(0, { from_me: true, service: "SMS", error: 4, read_at: read }))).toBe(false);
    expect(sendFailed(at(0, { from_me: true, service: "RCS", error: 4, read_at: read }))).toBe(false);
    expect(sendFailed(at(0, { from_me: true, service: "SMS", error: 0 }))).toBe(false);
    expect(sendFailed(at(0, { from_me: true, service: "SMS" }))).toBe(false);
    expect(sendFailed(at(0, { from_me: false, service: "SMS", error: 4 }))).toBe(false);
    // #165 review: an iMessage keeps the Mac's verdict (a failed edit of a read
    // message carries both), and so does a group, where one receipt is one member
    expect(sendFailed(at(0, { from_me: true, service: "iMessage", error: 22, read_at: read }))).toBe(true);
    expect(sendFailed(at(0, { chat: "chat900001", from_me: true, service: "SMS", error: 4, read_at: read }))).toBe(true);
  });

  // #165 review blocker: a merged phone + email conversation. The send goes
  // `--to <target>`, so only the target's own rows decide.
  test("only the target's own rows decide: an email is never sent SMS", () => {
    const email = "pat@example.com";
    const phone = "+15551234567";
    const cluster = [
      at(0, { chat: phone, handle: phone, from_me: false, service: "SMS" }),
      at(1, { chat: email, handle: email, from_me: true, service: "iMessage", delivered: true,
              read_at: "2026-09-03T11:00:09Z" }),
    ];
    expect(sendServiceForMessages(cluster, email)).toBe("iMessage");
    // after a failed SMS the old rule saw the same inbound SMS again and looped
    expect(sendServiceForMessages([
      ...cluster, at(2, { chat: email, handle: email, from_me: true, service: "SMS", error: 4 }),
    ], email)).toBe("iMessage");
  });

  test("...and a phone whose person last wrote from their email is not sent iMessage", () => {
    const email = "pat@example.com";
    const phone = "+15551234567";
    expect(sendServiceForMessages([
      at(0, { chat: phone, handle: phone, from_me: false, service: "SMS" }),
      at(1, { chat: email, handle: email, from_me: false, service: "iMessage" }),
    ], phone)).toBe("SMS");
  });

  test("an address that is not a number gets SMS never, and RCS only if it texted us on RCS", () => {
    const email = "pat@example.com";
    expect(sendServiceForMessages([at(0, { chat: email, handle: email, from_me: false, service: "SMS" })], email))
      .toBe("iMessage");
    expect(sendServiceForMessages([at(0, { chat: email, handle: email, from_me: true, service: "RCS" })], email))
      .toBe("iMessage");
    // an RCS business agent replies from an address and is answered on RCS
    const agent = "verify_agent@rbm.goog";
    expect(sendServiceForMessages([at(0, { chat: agent, handle: agent, from_me: false, service: "RCS" })], agent))
      .toBe("RCS");
  });

  // #165 review should-fix 1: a quiet blue DM whose last inbound is an old SMS.
  test("our iMessage that reached them after their last text keeps a DM on iMessage", () => {
    const blue = [
      msg({ ts: "2025-03-01T10:00:00Z", from_me: false, service: "SMS" }),
      msg({ ts: "2026-11-01T10:00:00Z", from_me: true, service: "iMessage", delivered: true }),
      msg({ ts: "2026-11-02T10:00:00Z", from_me: true, service: "iMessage", read_at: "2026-11-02T10:01:00Z" }),
      msg({ ts: "2026-11-03T10:00:00Z", from_me: true, service: "iMessage", delivered: true, read_at: "2026-11-03T10:00:30Z" }),
    ];
    expect(sendServiceForMessages(blue)).toBe("iMessage");
    // an error-22 send is never delivered, so the #151 loop stays closed
    expect(sendServiceForMessages([
      msg({ ts: "2025-03-01T10:00:00Z", from_me: false, service: "SMS" }),
      msg({ ts: "2026-11-01T10:00:00Z", from_me: true, service: "iMessage", error: 22 }),
    ])).toBe("SMS");
    // proof a month older than their last text is not proof of now: they moved to RCS since
    expect(sendServiceForMessages([
      msg({ ts: "2026-10-01T10:00:00Z", from_me: true, service: "iMessage", delivered: true }),
      msg({ ts: "2026-11-01T10:00:00Z", from_me: false, service: "RCS" }),
    ])).toBe("RCS");
    // ...and an RCS of our own that arrived since says nothing against it
    expect(sendServiceForMessages([
      msg({ ts: "2026-10-01T10:00:00Z", from_me: false, service: "RCS" }),
      msg({ ts: "2026-10-02T10:00:00Z", from_me: true, service: "iMessage", delivered: true }),
      msg({ ts: "2026-10-03T10:00:00Z", from_me: true, service: "RCS", delivered: true }),
    ])).toBe("iMessage");
  });

  test("our failed iMessage to a phone, newest, means they are not on iMessage", () => {
    // the case that made a thread stick: retrying iMessage forever
    expect(sendServiceForMessages([
      at(0, { from_me: false, service: "iMessage" }),
      at(1, { from_me: true, service: "iMessage", error: 22 }),
    ])).toBe("SMS");
  });

  test("...but not for an email handle, which can only be iMessage", () => {
    expect(sendServiceForMessages([
      at(1, { chat: "them@example.com", handle: "them@example.com",
              from_me: true, service: "iMessage", error: 22 }),
    ])).toBe("iMessage");
  });

  test("no inbound: the last outbound that SUCCEEDED", () => {
    expect(sendServiceForMessages([at(0, { from_me: true, service: "SMS", error: 0 })])).toBe("SMS");
    expect(sendServiceForMessages([])).toBe("iMessage");
  });

  test("an SMS or RCS from somebody on iMessage is answered with an iMessage", () => {
    for (const service of ["RCS", "SMS"]) {
      expect(sendServiceForMessages([
        at(0, { from_me: false, service: "iMessage" }),
        at(1, { from_me: false, service }),
      ])).toBe("iMessage");
      expect(sendServiceForMessages([
        at(0, { from_me: true, service: "iMessage", error: 0 }),
        at(1, { from_me: false, service }),
        at(2, { from_me: true, service, error: 0 }),
        at(3, { from_me: false, service }),
      ])).toBe("iMessage");
    }
    // ...and somebody who was never on iMessage is answered the way they write
    expect(sendServiceForMessages([
      at(0, { from_me: false, service: "RCS" }),
      at(1, { from_me: true, service: "RCS", error: 0 }),
    ])).toBe("RCS");
  });

  test("a month of nothing but SMS or RCS since the last iMessage: they have left it", () => {
    const day = (n: number, over: Partial<ImsgMessage>) =>
      msg({ ts: new Date(Date.UTC(2026, 8, 1) + n * 86400000).toISOString().slice(0, 19) + "Z", ...over });
    const since = (days: number, mine = false) => sendServiceForMessages([
      day(0, { from_me: mine, service: "iMessage", delivered: mine }),
      day(1, { from_me: false, service: "RCS" }),
      day(days, { from_me: false, service: "RCS" }),
    ]);
    for (const mine of [true, false]) {
      expect(since(30, mine)).toBe("iMessage");
      expect(since(31, mine)).toBe("RCS");
    }
    // a quiet conversation says nothing of the kind, however old it is
    expect(sendServiceForMessages([day(0, { from_me: false, service: "iMessage" }), day(200, { from_me: true, service: "SMS", error: 0 })])).toBe("iMessage");
  });

  /** Six sends one after another to somebody who has left iMessage, each on the service the rows so far say. */
  const sixSends = (rows: ImsgMessage[]): string[] => {
    const all = [...rows];
    return Array.from({ length: 6 }, (_, i) => {
      const service = sendServiceForMessages(all);
      all.push(at(10 + i, { from_me: true, service, error: service === "iMessage" ? 22 : 0 }));
      return service === "iMessage" ? "refused" : service;
    });
  };
  const blue = [
    at(0, { from_me: false, service: "iMessage" }),
    at(1, { from_me: true, service: "iMessage", delivered: true }),
  ];

  test("somebody who left iMessage is sent one iMessage at most, not every other one", () => {
    expect(sixSends([...blue, at(2, { from_me: false, service: "RCS" })])).toEqual(["refused", "RCS", "RCS", "RCS", "RCS", "RCS"]);
    // they have not written since: their last message is still an iMessage
    expect(sixSends(blue)).toEqual(["refused", "SMS", "SMS", "SMS", "SMS", "SMS"]);
    // the way our own last green message went, when they never wrote a green one
    expect(sendServiceForMessages([...blue, at(2, { from_me: true, service: "iMessage", error: 22 }),
      at(3, { from_me: true, service: "RCS", delivered: true })])).toBe("RCS");
  });

  test("...until an iMessage gets through again", () => {
    const left = [...blue, at(2, { from_me: true, service: "iMessage", error: 22 }), at(3, { from_me: true, service: "SMS", error: 0 })];
    expect(sendServiceForMessages(left)).toBe("SMS");
    expect(sendServiceForMessages([...left, at(4, { from_me: true, service: "iMessage", scheduled: true })])).toBe("SMS");
    expect(sendServiceForMessages([...left, at(4, { from_me: true, service: "iMessage", delivered: true })])).toBe("iMessage");
    expect(sendServiceForMessages([...left, at(4, { from_me: false, service: "iMessage" })])).toBe("iMessage");
  });

  test("a send that failed for another reason says nothing about them: the next goes green, then iMessage again", () => {
    const failed = [...blue, at(2, { from_me: true, service: "iMessage", error: 39 })];
    expect(sendServiceForMessages(failed)).toBe("SMS");
    expect(sendServiceForMessages([...failed, at(3, { from_me: true, service: "SMS", error: 0 })])).toBe("iMessage");
  });

  // A phone given up without signing out of iMessage: nothing fails, nothing arrives.
  test("an iMessage that has yet to arrive, and an SMS or RCS since: it does not reach them", () => {
    const silent = [...blue, at(2, { from_me: true, service: "iMessage", undelivered: true })];
    expect(sendServiceForMessages(silent)).toBe("iMessage");                                              // only just sent, or their phone is off
    const answered = at(3, { from_me: false, service: "RCS" });
    const resent = at(3, { from_me: true, service: "SMS", error: 0 });                                    // its words, once more
    expect(sendServiceForMessages([...silent, answered])).toBe("RCS");
    expect(sendServiceForMessages([...silent, resent])).toBe("SMS");
    expect(sendServiceForMessages([...silent, { ...resent, error: 1 }])).toBe("SMS");                     // the way it is to go, though that one failed
    expect(sendServiceForMessages([...silent, resent, at(4, { from_me: true, service: "SMS", error: 0 })])).toBe("SMS");
    for (const since of [answered, resent]) {
      // it was only late; one of theirs came by iMessage; a newer one of ours arrived
      expect(sendServiceForMessages([...blue, { ...silent[2]!, undelivered: undefined, delivered: true }, since])).toBe("iMessage");
      expect(sendServiceForMessages([...silent, since, at(4, { from_me: false, service: "iMessage" })])).toBe("iMessage");
      expect(sendServiceForMessages([...silent, since, at(4, { from_me: true, service: "iMessage", delivered: true })])).toBe("iMessage");
      // the Mac's older tools do not say what has yet to arrive
      expect(sendServiceForMessages([...blue, { ...silent[2]!, undelivered: undefined }, since])).toBe("iMessage");
      // one that has not left the Mac says nothing about them
      expect(sendServiceForMessages([...silent, since, at(4, { from_me: true, service: "iMessage", sending: true })])).toBe(since === answered ? "RCS" : "SMS");
    }
    // an address gets no text, whatever the rows say
    const mail = (rows: ImsgMessage[]) => rows.map((m) => ({ ...m, chat: "pat@example.com", handle: "pat@example.com" }));
    expect(sendServiceForMessages(mail([...silent, resent]))).toBe("iMessage");
  });

  // Messages' own "Send as Text Message" leaves one row, the message's, which is a text from then on.
  test("after a message that Messages made a text of the next one is a text too, until something says otherwise", () => {
    const made = at(3, { from_me: true, service: "SMS", error: 0, as_text: true });
    expect(sendServiceForMessages([...blue, made])).toBe("SMS");
    expect(sendServiceForMessages([...blue, { ...made, error: 4 }])).toBe("SMS");
    expect(sendServiceForMessages([...blue, made, at(4, { from_me: true, service: "SMS", error: 0 })])).toBe("SMS");
    // the message it was arrived after all; or they write by iMessage; or one of ours gets through
    expect(sendServiceForMessages([...blue, { ...made, delivered: true }])).toBe("iMessage");
    expect(sendServiceForMessages([...blue, made, at(4, { from_me: false, service: "iMessage" })])).toBe("iMessage");
    expect(sendServiceForMessages([...blue, made, at(4, { from_me: true, service: "iMessage", delivered: true })])).toBe("iMessage");
    // it was an RCS one: RCS again once they write by it
    const rcs = [at(0, { from_me: false, service: "RCS" }), at(1, { from_me: true, service: "RCS", delivered: true })];
    expect(sendServiceForMessages(rcs)).toBe("RCS");
    expect(sendServiceForMessages([...rcs, made])).toBe("SMS");
    expect(sendServiceForMessages([...rcs, { ...made, delivered: true }])).toBe("RCS");
    expect(sendServiceForMessages([...rcs, made, at(4, { from_me: false, service: "RCS" })])).toBe("RCS");
  });

  test("what a message that has yet to arrive can be sent as", () => {
    const { textInstead } = require("./collector") as typeof import("./collector");
    const as = (over: Partial<ImsgMessage>) => textInstead(at(1, { from_me: true, undelivered: true, ...over }));
    expect([as({ service: "iMessage" }), as({ service: "RCS" })]).toEqual(["Text Message", "SMS"]);
    expect(as({ undelivered: undefined })).toBeUndefined();
    for (const chat of ["pat@example.com", "chat900001"]) expect(as({ chat, handle: chat })).toBeUndefined();   // those get no texts
  });

  test("a refused iMessage and the text that went instead are one message, to look at", () => {
    const { foldResent } = require("./collector") as typeof import("./collector");
    const refused = (min: number, over: Partial<ImsgMessage> = {}) => at(min, { id: min, from_me: true, service: "iMessage", error: 22, text: "on my way", ...over });
    const text = (min: number, over: Partial<ImsgMessage> = {}) => at(min, { id: min, from_me: true, service: "SMS", error: 0, text: "on my way", ...over });
    const shown = (rows: ImsgMessage[], oneChat = false) => foldResent(rows, oneChat).map((m) => `${m.id}${m.as_text ? " as a text" : ""}`);

    expect(shown([at(0, { id: 0 }), refused(1), text(2), at(3, { id: 3 })])).toEqual(["0", "2 as a text", "3"]);
    expect(shown([refused(1), text(2, { service: "RCS", error: 4 })])).toEqual(["2 as a text"]);     // that one failed: still one message
    expect(shown([refused(1), text(1, { id: 2 })])).toEqual(["2 as a text"]);                        // in the same second
    // each text stands for one of them
    expect(shown([refused(1), refused(2), text(3)])).toEqual(["2", "3 as a text"]);
    expect(shown([refused(1), text(2), refused(3), text(4)])).toEqual(["2 as a text", "4 as a text"]);
    // not that message: other words, theirs, another conversation, before it, much later, an iMessage
    for (const other of [text(2, { text: "on my way!" }), text(2, { from_me: false }), text(2, { chat: "+15550100077", handle: "+15550100077" }),
                         text(0), text(17), text(2, { service: "iMessage" })])
      expect(shown([refused(1), other].sort((a, b) => Number(a.id) - Number(b.id)))).toHaveLength(2);
    // a failure of another kind is not folded: it may have arrived
    expect(shown([refused(1, { error: 39 }), text(2)])).toEqual(["1", "2"]);
    // pictures have no words: their names tell them apart
    const file = (name: string) => ({ text: "￼", attachments: [{ id: "1", name, mime: "image/jpeg" }] as never });
    expect(shown([refused(1, file("a.jpg")), text(2, file("a.jpg"))])).toEqual(["2 as a text"]);
    expect(shown([refused(1, file("a.jpg")), text(2, file("b.jpg"))])).toEqual(["1", "2"]);
    // the rows that decide the service are the unfolded ones: they say how the text went
    const both = [...blue, refused(2), text(3, { service: "RCS" })];
    expect([sendServiceForMessages(both), sendServiceForMessages(foldResent(both))]).toEqual(["RCS", "SMS"]);

    // so are one that has yet to arrive and the text with its words, days later too
    const late = refused(1, { error: 0, undelivered: true });
    const later = (days: number, over: Partial<ImsgMessage> = {}) =>
      text(2, { ts: new Date(Date.parse(late.ts) + days * 86_400_000).toISOString().slice(0, 19) + "Z", ...over });
    for (const days of [0, 3, 30]) expect(shown([late, later(days)])).toEqual(["2 as a text"]);
    expect(shown([late, later(31)])).toEqual(["1", "2"]);                                              // no longer offered by then
    expect(shown([late, at(2, { id: 7 }), later(1, { error: 4 })])).toEqual(["7", "2 as a text"]);
    expect(shown([late])).toEqual(["1"]);
    // it did arrive: they have it twice
    expect(shown([{ ...late, undelivered: undefined, delivered: true }, later(1)])).toEqual(["1", "2"]);
    // a message that Messages made a text of stands for itself, and for no other with the same words
    expect(shown([refused(1), text(2, { as_text: true })])).toEqual(["1", "2 as a text"]);
    expect(shown([late, text(2, { as_text: true }), text(3)])).toEqual(["2 as a text", "3 as a text"]);
    expect(shown([refused(1, { service: "SMS", as_text: true })])).toEqual(["1 as a text"]);
    // sent to their address, and the text to their number: one conversation, but not in a list of many
    const mail = { ...late, chat: "pat@example.com", handle: "pat@example.com" };
    expect(shown([mail, text(5)], true)).toEqual(["5 as a text"]);
    expect(shown([mail, text(5)])).toEqual(["1", "5"]);
  });

  test("the list says what the open conversation says about one that has yet to arrive", () => {
    const rows = [...blue, at(2, { from_me: true, service: "iMessage", undelivered: true }), at(3, { from_me: true, service: "SMS", error: 0 })];
    expect(buildThreads(rows)[0]!.service).toBe("SMS");
    expect(buildThreads(rows.slice(0, 3))[0]!.service).toBe("iMessage");
  });

  test("a group keeps the raw service — it sends by chat-id, not by service", () => {
    const threads = buildThreads([
      msg({ chat: "chat900001", handle: "+15550100011", from_me: false, service: "RCS",
            ts: "2026-09-03T10:00:00Z" }),
    ], "2026-09-03T09:00:00Z");
    expect(threads[0]!.service).toBe("RCS");
  });
});

describe("pins survive shallow polls", () => {
  const thread = (chat: string, last_ts: string, extra: Partial<Thread> = {}): Thread => ({
    chat, guid: "", name: chat, handle: chat, service: "iMessage", last_ts, last_text: "",
    last_from_me: false, count: 1, unread: 0, pinned: false, pin_order: null, ...extra,
  });
  const chat = (id: string, pinned: boolean, pin_order: number | null): ChatInfo => ({
    id, name: id, service: "iMessage", last: "2026-09-03T10:00:00Z", last_text: "", last_from_me: false,
    last_handle: id, last_name: null, pinned, pin_order, aliases: [],
  });

  test("pinsFromChats keeps only pinned rows, with their order", () => {
    expect(pinsFromChats([chat("A", true, 1), chat("B", false, null), chat("C", true, null)]))
      .toEqual({ A: 1, C: null });
  });

  test("applyPins re-pins a shallow poll's rows and sorts them first", () => {
    const shallow = [thread("NEW", "2026-09-03T12:00:00Z"), thread("MOM", "2026-09-03T11:00:00Z"), thread("OLD", "2026-09-03T10:00:00Z")];
    const out = applyPins(shallow, { MOM: 0, QUIET: 1 });
    expect(out.map((t) => t.chat)).toEqual(["MOM", "NEW", "OLD"]);
    expect(out[0]).toMatchObject({ pinned: true, pin_order: 0 });
    expect(out[1].pinned).toBe(false);
    // rows are reused when nothing changed (the widget skips identical lists)
    expect(out[1]).toBe(shallow[0]);
  });

  test("applyPins un-pins a row whose pin was removed on the Mac", () => {
    const stale = [thread("X", "2026-09-03T12:00:00Z", { pinned: true, pin_order: 0 }), thread("Y", "2026-09-03T13:00:00Z")];
    expect(applyPins(stale, {}).map((t) => [t.chat, t.pinned])).toEqual([["Y", false], ["X", false]]);
  });

  test("applyPins with nothing pinned anywhere is a no-op", () => {
    const list = [thread("A", "2026-09-03T12:00:00Z")];
    expect(applyPins(list, {})).toBe(list);
  });

  test("validPins drops anything that is not an integer order or null", () => {
    expect(validPins({ A: 0, B: null, C: "1", D: 1.5, "": 2, E: 3 })).toEqual({ A: 0, B: null, E: 3 });
    expect(validPins(undefined)).toEqual({});
    expect(validPins("nope")).toEqual({});
  });
});

describe("mute list", () => {
  // A political fundraising blast, in the shape they actually arrive in: a
  // rotating short code, a body that names the PAC, and the legally required
  // opt-out footer that never changes.
  const blast = (over: Partial<ImsgMessage> = {}) =>
    msg({
      chat: "78462", handle: "78462", name: null,
      text: "The deadline is TONIGHT. Rush $25 now: actblue.com/x Reply STOP2END",
      ...over,
    });

  test("reads a bare-array mute list", () => {
    const p = join(tmp(), "mute.json");
    writeFileSync(p, JSON.stringify(["ActBlue"]));
    expect(loadMutelist(p)).toEqual(["ActBlue"]);
  });

  test("reads a {mute:[...]} mute list", () => {
    const p = join(tmp(), "mute2.json");
    writeFileSync(p, JSON.stringify({ mute: ["Stop2End"], note: "ignored" }));
    expect(loadMutelist(p)).toEqual(["Stop2End"]);
  });

  test("a missing mute list is empty, not an error", () => {
    expect(loadMutelist(join(tmp(), "none.json"))).toEqual([]);
  });

  test("non-string and empty entries are filtered out", () => {
    const p = join(tmp(), "mixed.json");
    writeFileSync(p, JSON.stringify(["ActBlue", "", 42, null]));
    expect(loadMutelist(p)).toEqual(["ActBlue"]);
  });

  test("a phrase matches anywhere in the text, case-insensitively", () => {
    expect(matchesMute(blast(), ["stop2end"])).toBe(true);
    expect(matchesMute(blast(), ["ActBlue"])).toBe(true);
  });

  test("a handle or chat id matches exactly, like the allowlist", () => {
    expect(matchesMute(blast(), ["78462"])).toBe(true);
    // ...and only exactly: a substring of a number is not a number.
    expect(matchesMute(blast({ text: "" }), ["784"])).toBe(false);
  });

  test("a one-character entry cannot mute the world", () => {
    expect(matchesMute(msg({ text: "hello" }), ["h"])).toBe(false);
  });

  test("an empty mute list mutes nothing", () => {
    expect(matchesMute(blast(), [])).toBe(false);
    expect(mutedChats([blast()], [])).toEqual([]);
  });

  test("a chat found muted stays muted when its rows leave the window", () => {
    // The flicker: poll A had no row of the blast in view, so the Mac's unread
    // snapshot (which knows no phrases) badged it; poll B's catch-up fetched its
    // rows and dropped it; poll C, rows gone again, badged it once more.
    const list = ["Stop2End"];
    const a = resolveMuted([msg({ chat: "+15550100002", handle: "+15550100002", text: "lunch?" })], list, {});
    expect(a.muted).toEqual([]);                                   // A: nothing in view yet
    const b = resolveMuted([blast()], list, {});                   // B: catch-up rows arrive
    expect(b.muted).toEqual(["78462"]);
    const c = resolveMuted([], list, { mutedChats: b.muted, muteKey: b.muteKey });
    expect(c.muted).toEqual(["78462"]);                            // C: rows gone, still muted
  });

  test("editing the mute list releases what the old list had muted", () => {
    const b = resolveMuted([blast()], ["Stop2End"], {});
    const edited = resolveMuted([], ["ActBlue"], { mutedChats: b.muted, muteKey: b.muteKey });
    expect(edited.muted).toEqual([]);
    expect(resolveMuted([], [], { mutedChats: b.muted, muteKey: b.muteKey })).toEqual({ muted: [], muteKey: "" });
  });

  test("quoting a muted phrase to a friend does not mute the friend", () => {
    // Outbound only: you forwarding "look what ActBlue sent me" is not spam.
    const mine = msg({ chat: "+15550100002", handle: "+15550100002", from_me: true,
      text: "another ActBlue text, unbelievable" });
    expect(mutedChats([mine], ["ActBlue"])).toEqual([]);
  });

  test("one match mutes the whole conversation, not just that message", () => {
    const window = [
      blast({ ts: "2026-08-30T09:00:00Z" }),
      blast({ ts: "2026-08-30T10:00:00Z", text: "Are you still with us?" }),
      msg({ chat: "+15550100002", handle: "+15550100002", text: "lunch?" }),
    ];
    const muted = mutedChats(window, ["Stop2End"]);
    expect(muted).toEqual(["78462"]);
    const kept = dropMuted(window, muted);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.text).toBe("lunch?");
  });

  test("the chat list drops muted rows too, by id, alias, or preview text", () => {
    const row = (id: string, last_text: string, aliases: string[] = []): ChatInfo => ({
      id, name: id, service: "SMS", last: "2026-08-30T10:00:00Z", last_text,
      last_from_me: false, last_handle: id, last_name: null, pinned: false, pin_order: null, aliases,
    });
    const chats = [
      row("78462", "Rush $25 now. Reply STOP2END"),
      row("+15550100002", "lunch?"),
      row("chat9", "hi", ["78462"]),
    ];
    const out = dropMutedChats(chats, ["Stop2End"], ["78462"])!;
    expect(out.map((c) => c.id)).toEqual(["+15550100002"]);
  });

  test("your own reply keeps a chat row alive", () => {
    const row: ChatInfo = {
      id: "+15550100002", name: "Alex Rivera", service: "iMessage", last: "2026-08-30T10:00:00Z",
      last_text: "ugh, ActBlue again", last_from_me: true, last_handle: "+15550100002",
      last_name: null, pinned: false, pin_order: null, aliases: [],
    };
    expect(dropMutedChats([row], ["ActBlue"], [])).toHaveLength(1);
  });

  test("a shallow poll has no chat list to filter", () => {
    expect(dropMutedChats(null, ["ActBlue"], [])).toBeNull();
  });

  test("a muted conversation never toasts, because it never reaches selectToasts", () => {
    const window = [blast({ ts: "2026-08-30T11:00:00Z" })];
    const kept = dropMuted(window, mutedChats(window, ["ActBlue"]));
    expect(selectToasts(kept, "2026-08-30T10:00:00Z", ["78462"], [])).toEqual([]);
  });
});

describe("capped unread keep vs hidden chats", () => {
  const row = (id: string, aliases: string[] = []): ChatInfo => ({
    id, name: id, service: "SMS", last: "2026-08-30 10:00:00", last_text: "",
    last_from_me: false, last_handle: id, last_name: null, pinned: false, pin_order: null, aliases,
  });

  test("a capped window still keeps an inbox unread the fetch never saw", () => {
    const windowMsgs = [msg({ chat: "A" })];
    const visible = visibleLedgerChats(windowMsgs, [row("A"), row("B")]);
    const kept = keepCappedUnread(
      { A: 1 }, {},
      { A: 1, B: 3 }, { B: "2026-08-01 09:00:00" },
      new Set(["A"]), visible,
    );
    expect(kept.counts).toEqual({ A: 1, B: 3 });
    expect(kept.oldest).toEqual({ B: "2026-08-01 09:00:00" });
  });

  test("Spam missing from imsg chats is not restored onto the badge", () => {
    const windowMsgs = [msg({ chat: "A" })];
    const visible = visibleLedgerChats(windowMsgs, [row("A")]); // hide_spam omitted B
    const kept = keepCappedUnread(
      { A: 1 }, {},
      { A: 1, B: 3 }, { B: "2026-08-01 09:00:00" },
      new Set(["A"]), visible,
    );
    expect(kept.counts).toEqual({ A: 1 });
    expect(kept.oldest).toEqual({});
  });

  test("an alias of a listed chat still counts as visible", () => {
    const visible = visibleLedgerChats([], [row("LIVE", ["OLD"])]);
    expect(visible.has("LIVE")).toBe(true);
    expect(visible.has("OLD")).toBe(true);
  });
});


describe("the mute list can catch a person (documented caveat, #27)", () => {
  const { matchesMute, mutedChats } = require("./collector") as typeof import("./collector");

  test("an inbound message from a PERSON containing the phrase mutes them too", () => {
    // Not a bug — it is what phrase matching means, and why the README says to
    // pick phrases nobody would type at you. Locked so the behaviour is a
    // decision rather than a surprise.
    const friend = msg({ chat: "+15550100011", handle: "+15550100011", from_me: false,
                         text: "I got another ActBlue text today, unbelievable" });
    expect(matchesMute(friend, ["ActBlue"])).toBe(true);
    expect(mutedChats([friend], ["ActBlue"])).toEqual(["+15550100011"]);
  });

  test("quoting it OUTBOUND never mutes the person you said it to", () => {
    const mine = msg({ chat: "+15550100011", handle: "+15550100011", from_me: true,
                       text: "another ActBlue text, unbelievable" });
    expect(mutedChats([mine], ["ActBlue"])).toEqual([]);
  });

  test("an empty or absent list changes nothing at all", () => {
    const m = msg({ from_me: false, text: "rush $25 — Reply STOP2END" });
    expect(mutedChats([m], [])).toEqual([]);
    expect(matchesMute(m, [])).toBe(false);
  });
});

describe("pushRead breadcrumb", () => {
  test("the detached push records its exit code and status text, in a 0600 log", () => {
    const argv = pushReadCommand("/home/u/bin/imsg-read", ["--all"], "/home/u/.local/state/blip/push-read.log");
    expect(argv[0]).toBe("-c");
    expect(argv.slice(2)).toEqual(["sh", "/home/u/.local/state/blip/push-read.log", "/home/u/bin/imsg-read", "--all"]);
    const script = argv[1]!;
    expect(script.startsWith("umask 077")).toBe(true);
    expect(script).toContain('"$bin" "$@" 2>&1');
    expect(script).toContain("exit=");
    expect(script).toContain('${out:0:200}');          // status text only, bounded
    expect(script).toContain("tail -n 100");           // never grows unbounded
    expect(script.trim().endsWith("exit $rc")).toBe(true);
  });
  test("--chat pushes carry the handle through untouched", () => {
    const argv = pushReadCommand("/x/imsg-read", ["--chat", "+15550100011"], "/x/log");
    expect(argv.slice(-2)).toEqual(["--chat", "+15550100011"]);
  });
  test("the log lives beside state.json, never in the cache", () => {
    expect(pushReadLogPath("/home/u")).toBe("/home/u/.local/state/blip/push-read.log");
  });
});

describe("security codes: detect, hold once, never from a group", () => {
  const { extractCode, selectCodes } = require("./collector") as typeof import("./collector");
  const WM = "2026-09-02T12:00:00Z";
  const code = (text: string) => extractCode(text)?.code ?? null;

  test("the usual shapes", () => {
    expect(code("Your verification code is 483920")).toBe("483920");
    expect(code("483920 is your Amazon OTP. Don't share it with anyone.")).toBe("483920");
    expect(code("Your Venmo code: 837-291")).toBe("837291");
    expect(code("Use 123 456 to sign in to Acme")).toBe("123456");
    expect(code("Use code 4821 to log in")).toBe("4821");
    expect(code("Your Uber code: 8271. Expires in 10 minutes.")).toBe("8271");
    expect(code("Enter 482913 in the next 5 minutes to confirm your number")).toBe("482913");
    expect(code("G-482913 is your Google verification code.")).toBe("482913");
    expect(code("Your Apple Account code is: 128 433. Do not share it.")).toBe("128433");
    expect(code("613400 is your Link verification code.")).toBe("613400");
  });

  test("origin-bound codes carry their domain and win outright", () => {
    expect(extractCode("Your code is 111111\n\n@example.com #493857")).toEqual({ code: "493857", domain: "example.com" });
    expect(extractCode("@login.acme.co #AB12-CD")).toEqual({ code: "AB12-CD", domain: "login.acme.co" });
  });

  test("no trigger word, no code", () => {
    expect(code("Order #12345 shipped, arriving 09/04")).toBeNull();
    expect(code("Thank you for your Taco Bell order! Track it at https://t.co/48291034")).toBeNull();
    expect(code("Call me at 555-0100")).toBeNull();
    expect(code("")).toBeNull();
    expect(code(null)).toBeNull();
  });

  test("money, percentages, phone numbers and urls are not codes", () => {
    expect(code("Your security deposit of $1234.56 was charged")).toBeNull();
    expect(code("Verification complete, 100% done and 12345.67 credited")).toBeNull();
    expect(code("To confirm call +1 (555) 010-0199")).toBeNull();
    expect(code("Confirm at https://a.test/verify/48291034")).toBeNull();
  });

  test("the token nearest the trigger word wins; longer breaks a tie", () => {
    expect(code("Your code is 1234. Expires in 10 minutes, ref 987654321")).toBe("1234");
    expect(code("Reservation 20260904: your PIN is 5521")).toBe("5521");
  });

  test("selectCodes: inbound, new, DM only, once", () => {
    const NOW = Date.parse("2026-09-02T12:35:00Z");
    const m = msg({ ts: "2026-09-02T12:30:00Z", from_me: false, chat: "77029", handle: "77029", name: null, text: "Your code is 483920" });
    const out = selectCodes([
      m,
      msg({ ts: "2026-09-02T11:00:00Z", from_me: false, text: "old code 111111" }),                 // before watermark
      msg({ ts: "2026-09-02T12:40:00Z", from_me: true, text: "my code is 222222" }),                 // outbound
      msg({ ts: "2026-09-02T12:45:00Z", from_me: false, chat: "e98633ecd4e84723b69d142cd721b2b9", text: "code 333333" }), // group
      msg({ ts: "2026-09-02T12:50:00Z", from_me: false, chat: "+15550001111", handle: "+15550001111", name: "Eli", text: "Enter passcode 444444" }),
    ], WM, [], [], NOW);
    expect(out.map((c) => [c.code, c.name])).toEqual([["483920", "77029"], ["444444", "Eli"]]);
    expect(out.every((c) => c.key.startsWith("code:"))).toBe(true);
    expect(selectCodes([m], WM, [out[0]!.key], [], NOW)).toEqual([]);   // the ring suppresses a repeat
    expect(selectCodes([m], "", [], [], NOW)).toEqual([]);               // never the first-run backlog
    expect(selectCodes([m], WM, [], ["77029"], NOW)).toEqual([]);       // never the self-thread
    // A long suspend: the message is past the five-minute life of a code, so nothing is offered.
    expect(selectCodes([m], WM, [], [], NOW + 3 * 3600_000)).toEqual([]);
  });

  // #143: outside the US most 2FA arrives from an alphanumeric sender ID.
  // isGroupChat() calls anything that is not a phone/email a group (right for
  // SENDING: an unknown shape must never become a DM target), which silently
  // dropped every one of these. A sender's chat IS its handle; a group's chat
  // is opaque and never equals the speaker's handle.
  test("selectCodes: an alphanumeric sender ID is a sender, not a group (#143)", () => {
    const NOW = Date.parse("2026-09-02T12:35:00Z");
    const from = (id: string, over: Partial<ImsgMessage> = {}) =>
      msg({ ts: "2026-09-02T12:30:00Z", chat: id, handle: id, name: null, text: "Use verification code 123456 for CAA Exchange authentication.", ...over });
    for (const id of ["msverify", "Google", "HSBC", "NatWest", "AMAZON"]) {
      const out = selectCodes([from(id)], WM, [], [], NOW);
      expect(out.map((c) => [c.code, c.name, c.chat])).toEqual([["123456", id, id]]);
    }
    // still never a group: real shapes, even when the speaker's handle looks like a sender ID
    expect(selectCodes([from("e98633ecd4e84723b69d142cd721b2b9", { handle: "msverify" })], WM, [], [], NOW)).toEqual([]);
    expect(selectCodes([from("chat640665907856941413", { handle: "msverify" })], WM, [], [], NOW)).toEqual([]);
    expect(selectCodes([from("chat640665907856941413", { handle: "chat640665907856941413" })], WM, [], [], NOW)).toEqual([]);
    expect(selectCodes([from("e98633ecd4e84723b69d142cd721b2b9", { handle: "e98633ecd4e84723b69d142cd721b2b9" })], WM, [], [], NOW)).toEqual([]);
    // an unknown shape with a DIFFERENT speaker is a group, the safe direction
    expect(selectCodes([from("weird-id", { handle: "+15550001111" })], WM, [], [], NOW)).toEqual([]);
    // and the rest of the gate still holds for a sender ID: self-thread, outbound, ring, backlog
    const m = from("msverify");
    expect(selectCodes([m], WM, [], ["msverify"], NOW)).toEqual([]);
    expect(selectCodes([{ ...m, from_me: true }], WM, [], [], NOW)).toEqual([]);
    expect(selectCodes([m], WM, [selectCodes([m], WM, [], [], NOW)[0]!.key], [], NOW)).toEqual([]);
    expect(selectCodes([m], "", [], [], NOW)).toEqual([]);
    // the send-side guard is untouched
    expect(isGroupChat("msverify")).toBe(true);
  });
});

describe("reads and aliases (Astra #9)", () => {
  test("aliasesOf lists every row folded into a canonical conversation", () => {
    expect(aliasesOf({ a1: "B", a2: "B", x: "Y" }, "B").sort()).toEqual(["a1", "a2"]);
    expect(aliasesOf({ a1: "B" }, "Z")).toEqual([]);
  });
});

describe("security codes: labelled numbers are not the code (Astra #13)", () => {
  const { extractCode } = require("./collector") as typeof import("./collector");
  test("the card number next to the trigger loses to the code", () => {
    expect(extractCode("Your security code for card 1234 is 987654")?.code).toBe("987654");
    expect(extractCode("Your account ending 4821 has a new login. Verification code: 556677")?.code).toBe("556677");
    expect(extractCode("Ref 20260904: your PIN is 5521")?.code).toBe("5521");
  });
  test("an unlabelled code still wins as before", () => {
    expect(extractCode("Use code 4821 to log in")?.code).toBe("4821");
    expect(extractCode("Your Uber code: 8271. Expires in 10 minutes.")?.code).toBe("8271");
  });
});

describe("cached groups are normalised on load (Astra B#6)", () => {
  test("a participants object cannot poison every poll", () => {
    const g = normalizeGroups({ chat123: { name: "", guid: "", participants: {} }, ok: { name: "Trail", guid: "any;+;x", participants: ["+1", 2, "+3"] }, junk: 5 });
    expect(g.chat123).toEqual({ name: "", guid: "", participants: [] });
    expect(g.ok).toEqual({ name: "Trail", guid: "any;+;x", participants: ["+1", "+3"] });
    expect(g.junk).toBeUndefined();
    expect(normalizeGroups(null)).toEqual({});
  });
});

describe("search stdin payload (Astra B#2)", () => {
  const { parseStdinPayload } = require("./search") as typeof import("./search");
  test("legacy array = identities only; object carries the query", () => {
    expect(parseStdinPayload('[{"chat":"+1"}]', true)).toEqual({ query: "", threads: [{ chat: "+1" }] });
    expect(parseStdinPayload('{"query":" hello ","threads":[]}', true)).toEqual({ query: "hello", threads: [] });
    expect(parseStdinPayload('{"query":"x"}', false).query).toBe("");
    expect(parseStdinPayload("garbage", true)).toEqual({ query: "", threads: [] });
  });
});

describe("the read-push policy is reported, not just applied", () => {
  const { pushReadArgs } = require("./collector.ts");
  test("the default pushes only on mark-all, never on opening a conversation", () => {
    // This is why reads did not reach the phone: correct by design, and
    // invisible until collect() started reporting the policy (Fred, 2026-09-08).
    expect(pushReadArgs("all", { markRead: false, readChat: "+15550100001" })).toBeNull();
    expect(pushReadArgs("all", { markRead: true, readChat: "" })).toEqual(["--all"]);
  });
  test("thread pushes DMs and groups on read transitions", () => {
    expect(pushReadArgs("thread", { markRead: false, readChat: "+15550100001" }))
      .toEqual(["--chat", "+15550100001"]);
    expect(pushReadArgs("thread", { markRead: false, readChat: "pat@example.com" }))
      .toEqual(["--chat", "pat@example.com"]);
    // Both known group identifier formats reach the Mac unchanged.
    expect(pushReadArgs("thread", { markRead: false, readChat: "ce5a593a78af408282d61461ade89135" })).toEqual(["--chat", "ce5a593a78af408282d61461ade89135"]);
    expect(pushReadArgs("thread", { markRead: false, readChat: "chat224479848698394295" })).toEqual(["--chat", "chat224479848698394295"]);
  });
  test("the failure path still reports the policy and the guarded arrays", () => {
    // status says read_push=? exactly when something is broken, unless the
    // offline return carries it too — and BlipOutput declares codes/deep
    // required, which that return did not satisfy (found by typechecking,
    // 2026-09-08; the widget's Array.isArray guards meant it never crashed).
    const src = readFileSync(new URL("./collector.ts", import.meta.url), "utf8");
    const offline = src.slice(src.indexOf("if (!fetched.ok) {"), src.indexOf("const highest = maxTs("));
    expect(offline).toContain("readPush: pushReadPolicy()");
    expect(offline).toContain("codes: []");
    expect(offline).toContain("deep: false");
  });

  test("off pushes nothing at all", () => {
    expect(pushReadArgs("off", { markRead: true, readChat: "" })).toBeNull();
  });

  test("a poll that cleared nothing does not re-open the conversation on the Mac", () => {
    // Every poll while a thread is open carries its readChat, so this gate is
    // the difference between one push and one per poll — and each push pulls
    // Messages to the front, because aiming its menu at one conversation means
    // opening it. Measured before the gate: five pushes in a minute, four of
    // them "nothing unread".
    const dm = { markRead: false, readChat: "+15550100001" };
    expect(pushReadArgs("thread", { ...dm, clearedUnread: true })).toEqual(["--chat", "+15550100001"]);
    expect(pushReadArgs("thread", { ...dm, clearedUnread: false })).toBeNull();
    // absent means "caller did not say" — push, so an old caller keeps working
    expect(pushReadArgs("thread", dm)).toEqual(["--chat", "+15550100001"]);
    // mark-all is never gated: it is an explicit gesture, not a side effect
    expect(pushReadArgs("all", { markRead: true, readChat: "", clearedUnread: false })).toEqual(["--all"]);
  });
});

// The dedicated key is confined to blip-dispatch AND, over Tailscale, pinned to
// the enrolling machine's addresses: a leaked private key is useless from
// anywhere else. blip_key_from() runs for real (PATH without tailscale).
describe("blip-setup: the key's from= pin", () => {
  const setup = new URL("./scripts/blip-setup", import.meta.url).pathname;
  const keyFrom = (seen: string) => spawnSync("bash",
    ["-c", 'source <(sed -n "/^blip_key_from()/,/^}/p" "$1"); blip_key_from "$2"', "_", setup, seen],
    { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } }).stdout;
  test("a Tailscale address is pinned, IPv4 and IPv6", () => {
    expect(keyFrom("100.64.7.8")).toBe('from="100.64.7.8",');
    expect(keyFrom("100.127.255.1")).toBe('from="100.127.255.1",');
    expect(keyFrom("fd7a:115c:a1e0::1")).toBe('from="fd7a:115c:a1e0::1",');
  });
  test("anything else is left unpinned rather than stranded", () => {
    for (const seen of ["192.168.1.5", "100.63.1.1", "100.128.0.1", "10.0.0.2", "", "mac.local"]) expect(keyFrom(seen)).toBe("");
  });
  test("a re-run replaces the key's line; the tool count is gone from the prose", () => {
    const src = readFileSync(setup, "utf8");
    expect(src).toContain("install.sh --enroll-key '$pub' '$from_opt'");
    expect(src).not.toContain("five bridge tools");
    expect(src).not.toContain("key_from=");   // no config knob: the pin follows the transport
  });
  test("the remote address read survives a fish login shell on the Mac", () => {
    const src = readFileSync(setup, "utf8");
    expect(src).toContain(`seen="$(ssh -n -- "$host" 'printf %s "$SSH_CONNECTION"')"`);
    expect(src).not.toContain("${SSH_CONNECTION");
  });
});

// blip-setup pauses twice for a `read -r -p`. An ssh that runs a remote command
// inherits the script's stdin and drains it, so with stdin from a pipe or a
// redirect those reads hit EOF and `set -e` kills the script at the "Press
// Enter" prompt — AFTER the Mac install and the key enrolment have already
// run, which is the confusing part. `-n` is what keeps stdin for the prompts;
// the first reachability probe already had it.
describe("blip-setup: ssh never eats the script's stdin", () => {
  const src = readFileSync(new URL("./scripts/blip-setup", import.meta.url), "utf8");
  // Executable lines only: comments and echoed prose mention ssh as text.
  const runnable = src.split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .filter((l) => !/^\s*echo\s/.test(l));

  test("every ssh that runs a remote command passes -n", () => {
    const offenders = runnable.filter((l) => {
      const m = l.match(/(?:^|[;&|(]|\$\()\s*(?:(?:if|elif|while|until|then|else|do)\s+)?!?\s*ssh\s+(.*)$/);
      if (!m) return false;
      const args = m[1];
      if (/^-O\s/.test(args)) return false;        // control command: runs nothing remote
      return !/(^|\s)-n(\s|$)/.test(args);
    });
    expect(offenders).toEqual([]);
  });

  test("the prompts that would starve are still there", () => {
    expect(src).toContain("Press Enter to run the permission check");
    expect(src).toContain("then press Enter to re-check");
  });
});

describe("blip-setup with a synthetic home and no network", () => {
  const wizard = join(import.meta.dir, "scripts", "blip-setup");
  const macInstall = join(import.meta.dir, "bridge/mac/install.sh");
  const publicPart = "ssh-ed25519 " + Buffer.from("synthetic public key").toString("base64");
  const enroll = (home: string, pin: string) =>
    spawnSync("bash", [macInstall, "--enroll-key", publicPart, pin],
      {encoding:"utf8", env:{HOME:home, PATH:"/usr/bin:/bin"}, timeout:5000});

  test("a changed source pin replaces only the bridge entry and preserves other keys", () => {
    const home = mkdtempSync(join(tmpdir(), "blip-key-"));
    mkdirSync(join(home,".ssh"));
    const path = join(home, ".ssh/authorized_keys");
    const other = "# keep this comment\nssh-ed25519 RklYVFVSRQ== comment mentions " + publicPart;
    writeFileSync(path, other + '\ncommand="echo hello" ' + publicPart + ' old'); // no trailing newline
    expect(enroll(home, "").status).toBe(0);
    const pin = 'from="192.0.2.1,2001:db8::1",';
    expect(enroll(home, pin).status).toBe(0);
    expect(enroll(home, pin).status).toBe(0);
    const expected = other + "\n" + pin + 'restrict,command="$HOME/.blip/bin/blip-dispatch" ' + publicPart + "\n";
    expect(readFileSync(path, "utf8")).toBe(expected);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(enroll(home, 'invalid pin').status).not.toBe(0);
    expect(readFileSync(path, "utf8")).toBe(expected);
  });

  test("a failed key read aborts before replacing the original file", () => {
    const home = mkdtempSync(join(tmpdir(), "blip-key-"));
    mkdirSync(join(home, ".ssh"));
    const path = join(home, ".ssh/authorized_keys");
    const other = "ssh-ed25519 RklYVFVSRQ== test\n";
    writeFileSync(path, other);
    const result = spawnSync("bash", ["-c", 'awk() { return 74; }; source "$@"',
      "_", macInstall, "--enroll-key", publicPart, ""],
      {encoding:"utf8", env:{HOME:home, PATH:"/usr/bin:/bin"}, timeout:5000});
    expect(result.status).toBe(74);
    expect(readFileSync(path, "utf8")).toBe(other);
  });

  test("setup refuses a redirected key file and leaves its target alone", () => {
    const home = mkdtempSync(join(tmpdir(), "blip-key-"));
    mkdirSync(join(home,".ssh"));
    const target = join(home, "existing");
    writeFileSync(target, "unchanged");
    symlinkSync(target, join(home, ".ssh/authorized_keys"));
    expect(enroll(home, "").status).not.toBe(0);
    expect(readFileSync(target,"utf8")).toBe("unchanged");
  });
  function probe(name: string, check: string, input = "") {
    const home = mkdtempSync(join(tmpdir(), "blip-wizard-"));
    const script = [
      "set -euo pipefail", 'here="$1"', 'conf="$HOME/bridge.conf"',
      'cat > "$conf"', 'source <(sed -n "/^' + name + '()/,/^}/p" "$2")',
      'type -t ' + name + ' >/dev/null', check,
    ].join("\n");
    const result = spawnSync("bash", ["-c", script, "_", import.meta.dir, wizard],
      {encoding:"utf8", env:{HOME:home, PATH:"/usr/bin:/bin"}, input, timeout:5000});
    return {...result, home};
  }

  test("one upload uses only the installer manifest, including helper modules", () => {
    for (const [host, target] of [["you@your-mac","you@your-mac"], ["you@2001:db8::1", "you@[2001:db8::1]"]]) {
      const r = probe("blip_upload_bridge", `
        scp() { printf '%s\\n' "UPLOAD" "$@"; }
        blip_upload_bridge "${host}"
      `);
      expect(r.status).toBe(0);
      const args = r.stdout.trim().split("\n");
      expect(args.filter(x => x === "UPLOAD")).toHaveLength(1);
      expect(args.at(-1)).toBe(target + ":~/.blip/src/");
      const files = args.slice(1,-1).filter(x => !x.startsWith("-"));
      for (const f of files) {
        expect(f.startsWith(join(import.meta.dir, "bridge/mac/") )).toBe(true);
        expect(statSync(f).isFile()).toBe(true);
        expect(f).not.toMatch(/(?:__pycache__|_test\.py|\/test_|\.upstream|\.md$)/);
      }
      for (const f of ["install.sh","imsg","imsg-send","blip-dispatch","contact-save.js","group_compose.py","read_state.py","findmy_city.py"])
        expect(files).toContain(join(import.meta.dir, "bridge/mac", f));
      expect(existsSync(join(r.home, ".blip"))).toBe(false);
    }
  });

  test("the Mac Python check reports every import even when one exits early", () => {
    const root = mkdtempSync(join(tmpdir(), "blip-mac-python-"));
    const mac = join(root, "bridge", "mac");
    mkdirSync(mac, { recursive: true });
    mkdirSync(join(root, "scripts"));
    const checker = join(root, "scripts", "check-mac-python.py");
    writeFileSync(checker, readFileSync(join(import.meta.dir, "scripts", "check-mac-python.py")));
    writeFileSync(join(mac, "install.sh"), 'test "$1" = --list || exit 64\necho direct later.py env-tool install.sh\n');
    writeFileSync(join(mac, "direct"), "#!/usr/bin/python3\nraise SystemExit(0)\n");
    writeFileSync(join(mac, "later.py"), 'raise ValueError("fixture")\n');
    writeFileSync(join(mac, "env-tool"), "#!/usr/bin/env -S python3 -I\npass\n");

    const result = spawnSync("python3", ["-B", checker], { encoding: "utf8", timeout: 5000 });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("FAIL direct: SystemExit: 0");
    expect(result.stdout).toContain("FAIL later.py: ValueError: fixture");
    expect(result.stdout).toContain("ok   env-tool");
    expect(result.stdout).toContain("1 of 3 load");
  });

  test("the smoke check validates one metadata object and never prints bridge output", () => {
    for (const [sample, ok] of [[JSON.stringify({version:1,chats:[]}),true], ["{}",false],
      ["bad metadata",false], ["",false], ['{"version":1,"chats":[]}\n{}',false]] as const) {
      const r = probe("blip_smoke_check", `
        fake_imsg() { [[ "$*" == "--json read-state" ]] || return 64; cat "$conf"; }
        blip_smoke_check fake_imsg
      `, sample);
      expect(r.status === 0).toBe(ok);
      expect(r.stdout + r.stderr).toBe("");
    }
    const lost = probe("blip_smoke_check", `
      fake_imsg() { echo '{"version":1,"chats":[]}'; echo diagnostic >&2; return 69; }
      blip_smoke_check fake_imsg
    `);
    expect(lost.status).not.toBe(0);
    expect(lost.stdout + lost.stderr).toBe("");
  });
  test("a rerun honors comments, whitespace and the last value like the shims", () => {
    const r = probe("blip_previous_config", `
      blip_previous_config
      printf '%s\\n' "$prev_host" "$prev_automation" "$prev_country" "$prev_bin_dir"
    `, "host=old.invalid\n host = 'you@your-mac' # comment\nautomation=on\n automation = off\n country_code= 27 # note\nbin_dir=/old\nbin_dir='$HOME/tools/' # end");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("you@your-mac\noff\n27\n$HOME/tools/\n");
  });
});

test("group labels prefer short names while participant details retain full names", () => {
 const {groupName,groupParticipants,normalizeGroups,fetchGroups} = require('./collector');
 const info={name:"",guid:"any;+;chat123",participants:["+15551234567"],participantNames:{"+15551234567":"Mary Jane Example"},participantShortNames:{"+15551234567":"Mary Jane"}};
 expect(groupName('chat123',info,new Map())).toBe('Mary Jane');
 expect(groupParticipants(info)[0].name).toBe('Mary Jane Example');
 expect(groupName('chat123',{...info,name:'Custom group'},new Map())).toBe('Custom group');
 expect(normalizeGroups({chat123:info}).chat123).toEqual(info);
 const fetched=fetchGroups(()=>({status:0,stdout:JSON.stringify([{chat:'chat123',name:'',guid:info.guid,participants:info.participants,participant_names:info.participantNames,participant_short_names:info.participantShortNames}])}));
 expect(fetched.chat123).toEqual(info);
 expect(normalizeGroups({chat123:{...info,participantShortNames:[]}}).chat123.participantShortNames).toBeUndefined();
});

test("a group carries who wrote last from the bridge to its row", () => {
 const {normalizeGroups,fetchGroups,buildThreads,mergeChats} = require('./collector');
 const row={chat:'chat123',name:'',guid:'any;+;chat123',participants:['a@example.com','b@example.com'],speakers:['b@example.com','a@example.com']};
 const groups=fetchGroups(()=>({status:0,stdout:JSON.stringify([row])}));
 expect(groups.chat123.speakers).toEqual(row.speakers);
 expect(normalizeGroups(groups).chat123.speakers).toEqual(row.speakers);
 // the row built from messages, and the one that only the chat list knows
 const built=buildThreads([msg({chat:'chat123',handle:'a@example.com',ts:'2026-09-16T15:00:00Z',text:'hi'})],'',{},groups);
 expect(built[0].speakers).toEqual(row.speakers);
 const chat={id:'chat123',name:'',service:'iMessage',last:'2026-09-16T15:00:00Z',last_text:'hi',last_from_me:false};
 expect(mergeChats([],[chat],groups,{})[0].speakers).toEqual(row.speakers);
 expect(mergeChats(built,[chat],groups,{})[0].speakers).toEqual(row.speakers);
 // the people themselves, and so the group's label, keep their order
 expect(mergeChats([],[chat],groups,{})[0].participants.map((p:{handle:string})=>p.handle)).toEqual(row.participants);
 // an older bridge says nothing, and junk is nothing
 for (const speakers of [undefined,[],'b@example.com',[7,null,'']]) {
  const g=fetchGroups(()=>({status:0,stdout:JSON.stringify([{...row,speakers}])}));
  expect('speakers' in g.chat123).toBe(false);
  expect('speakers' in mergeChats([],[chat],g,{})[0]).toBe(false);
 }
});

test("generated group labels join the last short name with an ampersand", () => {
 const {groupName} = require('./collector');
 const info={name:"",guid:"",participants:["a","b","c"],participantShortNames:{a:"Pat",b:"Sam",c:"Alex"}};
 expect(groupName('chat123',info,new Map())).toBe('Pat, Sam & Alex');
 expect(groupName('chat123',{...info,participants:['a','b']},new Map())).toBe('Pat & Sam');
 expect(groupName('chat123',{...info,participants:['a']},new Map())).toBe('Pat');
 expect(groupName('chat123',{...info,name:'Custom, title'},new Map())).toBe('Custom, title');
});

describe("Send Later", () => {
  const queued = { chat: "A", from_me: true, ts: "2099-01-01T18:00:00Z", text: "later", scheduled: true };
  test("a waiting scheduled message is never a thread's newest message", () => {
    const [t] = buildThreads([msg({ chat: "A", ts: "2026-09-16T15:00:00Z", text: "sent" }), msg(queued)], "");
    expect(t!.last_text).toBe("sent");
    expect(t!.last_ts).toBe("2026-09-16T15:00:00Z");
    expect(t!.count).toBe(2);
  });
  test("a thread holding only a scheduled message still has a preview", () => {
    const [t] = buildThreads([msg(queued)], "");
    expect(t!.last_text).toBe("later");
  });
  test("a scheduled message never moves the watermark", () => {
    expect(maxTs([msg({ ts: "2026-09-16T15:00:00Z" }), msg(queued)], "")).toBe("2026-09-16T15:00:00Z");
  });
});

test("Hide Alerts ids survive a shallow poll and clear when the list says so", () => {
  const row = { id: "+15550100001", aliases: ["pat@example.com"], muted: true } as ChatInfo;
  expect(messagesMutedIds(null, ["+15550100001"])).toEqual(["+15550100001"]);
  expect(messagesMutedIds([row], [])).toEqual(["+15550100001", "pat@example.com"]);
  expect(messagesMutedIds([{ ...row, muted: false }], ["+15550100001"])).toEqual([]);
});

describe("Hide Alerts across deep and shallow polls", () => {
  const dm = "+15550100001";
  const deepRow = { id: dm, aliases: ["pat@example.com"], muted: true } as ChatInfo;

  test("a muted thread stays muted when a shallow poll rebuilds it", () => {
    // Deep run: the chat list says Hide Alerts is on.
    const cached = messagesMutedIds([deepRow], []);
    // Shallow run: no chat list, threads come straight from buildThreads.
    const [shallow] = buildThreads([msg({ chat: dm, handle: dm, text: "hi" })], "");
    expect(shallow!.muted).toBe(false);
    const [rendered] = applyAlertsOff([shallow!], messagesMutedIds(null, cached));
    expect(rendered!.muted).toBe(true);
  });

  test("Show Alerts on the Mac unmutes the row at the next chat list", () => {
    const cached = messagesMutedIds([{ ...deepRow, muted: false }], [dm]);
    const [shallow] = buildThreads([msg({ chat: dm, handle: dm, text: "hi" })], "");
    expect(applyAlertsOff([{ ...shallow!, muted: true }], cached)[0]!.muted).toBe(false);
  });

  test("unchanged rows are reused so the widget can skip identical lists", () => {
    const [t] = buildThreads([msg({ chat: dm, handle: dm, text: "hi" })], "");
    const list = [t!];
    expect(applyAlertsOff(list, [])[0]).toBe(t);
  });
});

test("conversationAct surfaces the Mac's reason when a write cannot be verified", () => {
  const runner = () => ({
    status: 75, stdout: "",
    stderr: "imsg-read: Unpin was clicked but Messages' records cannot confirm the conversation is unpinned\n",
  }) as never;
  const r = conversationAct("unpin", "+15550100011", "/home/u", runner);
  expect(r.ok).toBe(false);
  expect(r.error).toContain("cannot confirm");
});

test("buildThreads and foldThreadAliases carry activity_ts when a tapback is newer than last_ts", () => {
  const { foldThreadAliases } = require("./collector") as typeof import("./collector");
  const dm = "+15550100099";
  const alias = "alias@example.com";
  const [plain] = buildThreads([msg({ chat: dm, handle: dm, ts: "2026-12-03T10:00:00Z", text: "hi" })], "");
  expect(plain!.activity_ts).toBeUndefined();

  const [reacted] = buildThreads([
    msg({ chat: dm, handle: dm, ts: "2026-12-03T10:00:00Z", activity_ts: "2026-12-03T10:05:00Z", text: "hi" }),
    msg({ chat: dm, handle: dm, ts: "2026-12-03T10:02:00Z", text: "later" }),
  ], "");
  expect(reacted!.last_ts).toBe("2026-12-03T10:02:00Z");
  expect(reacted!.activity_ts).toBe("2026-12-03T10:05:00Z");

  const folded = foldThreadAliases([
    { ...plain!, chat: dm, last_ts: "2026-12-03T10:02:00Z" },
    { ...plain!, chat: alias, last_ts: "2026-12-03T10:00:00Z", activity_ts: "2026-12-03T10:06:00Z" },
  ], { [alias]: dm });
  expect(folded).toHaveLength(1);
  expect(folded[0]!.last_ts).toBe("2026-12-03T10:02:00Z");
  expect(folded[0]!.activity_ts).toBe("2026-12-03T10:06:00Z");
});

test("canPushChat rejects (filtered) unknown-sender ids while expandFailedMarkAll strips error on passive markers", () => {
  const { canPushChat, expandFailedMarkAll } = require("./collector") as typeof import("./collector");
  expect(canPushChat("+15551234567(filtered)")).toBe(false);
  expect(canPushChat("+15551234567")).toBe(true);

  const oldGroup = "chat6703";
  const newGroup = "chat2244";
  const business = "urn:biz:00000000-0000-0000-0000-000000000000";
  const expanded = expandFailedMarkAll(
    { "*": { unread: false, seen: "2026-09-01T11:00:00Z", attempts: 2, retryAt: 9999, error: "imsg-read: Accessibility is not granted" } },
    {
      [oldGroup]: { unread: 1, oldest: "2026-09-01T10:00:00Z", latest: "2026-09-01T10:00:00Z", aliases: [] },
      [newGroup]: { unread: 0, oldest: "", latest: "2026-09-01T11:00:00Z", aliases: [] },
      [business]: { unread: 1, oldest: "2026-09-01T10:00:00Z", latest: "2026-09-01T10:00:00Z", aliases: [] },
    },
    false,
    { [oldGroup]: newGroup },
  );
  expect(expanded[newGroup]).toEqual({
    unread: false,
    seen: "2026-09-01T11:00:00Z",
    attempts: 2,
    retryAt: 9999,
    error: "imsg-read: Accessibility is not granted",
  });
  expect(expanded[oldGroup]).toBeUndefined();
  expect(expanded["*"]).toEqual({
    unread: false,
    seen: "2026-09-01T11:00:00Z",
    attempts: 2,
    retryAt: 0,
    chats: [business],
  });
});
