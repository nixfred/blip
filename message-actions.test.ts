import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MIME_EXT } from "./fetch";
import { messageBytes } from "./send-state";
import { attachmentActions, bubbleIndexByGuid, canDelete, canEdit, canReply, canUnsend, forwardOf, isLate, openableMime, quotedDraft, quoteLabel, quoteText, replyCounts, replyJoined, replyTarget, replyThread, SAFE_ATTACHMENT_MIMES, saveableMime, sentFileName, sendAsText, threadBreak, threadLine } from "./message-actions";

test("quote an older message without replacing or normalizing the draft", () => {
  expect(quotedDraft({ text: "An older\nmessage" }, "My reply\n  in progress"))
    .toBe("> An older message\n\nMy reply\n  in progress");
});
test("an empty composer is ready to type beneath the quote", () => {
  expect(quotedDraft({ text: "Hello" }, "")).toBe("> Hello\n\n");
});
test("link-only messages can be quoted", () => {
  expect(quotedDraft({ link: { url: "https://example.com/video" } }, "Yes"))
    .toBe("> https://example.com/video\n\nYes");
});
test("empty and withdrawn messages leave drafts alone", () => {
  for (const message of [{}, { text: "  " }, { text: "Withdrawn", retracted: true }]) {
    expect(quoteText(message)).toBe("");
    expect(quotedDraft(message, "Keep this")).toBe("Keep this");
  }
});
test("long quotations show truncation without splitting an emoji", async () => {
  expect(quotedDraft({ text: "🙂".repeat(201) }, "Draft"))
    .toBe("> " + "🙂".repeat(200) + "…\n\nDraft");
  // Astral emoji straddling UTF-16 boundary 199-200 must stay whole (no lone surrogates)
  // so messageBytes() accepts the resulting draft in both TS and rebuilt QML .mjs.
  const runtime = await import("./MessageActions.mjs");
  const boundaryOverflow = "a".repeat(199) + "🚀" + "b";
  const boundaryExact = "a".repeat(199) + "🚀";
  for (const fn of [quotedDraft, runtime.quotedDraft]) {
    const truncated = fn({ text: boundaryOverflow }, "Draft");
    expect(truncated).toBe("> " + "a".repeat(199) + "🚀…\n\nDraft");
    expect(messageBytes(truncated)).toBeGreaterThan(0);
    const exact = fn({ text: boundaryExact }, "Draft");
    expect(exact).toBe("> " + "a".repeat(199) + "🚀\n\nDraft");
    expect(messageBytes(exact)).toBeGreaterThan(0);
  }
  expect(readFileSync(join(import.meta.dir, "MessageActions.mjs"), "utf8")).not.toContain("Array.from(");
});

test("the selected bubble is found again by guid after a reload renumbers the rows", async () => {
  const rows = [{ guid: "A" }, { guid: "" }, { guid: "B" }];
  expect(bubbleIndexByGuid(rows, "B")).toBe(2);
  expect(bubbleIndexByGuid(rows, "C")).toBe(-1);
  expect(bubbleIndexByGuid(rows, "")).toBe(-1);
  expect(bubbleIndexByGuid([], "A")).toBe(-1);
  // the QML module is rebuilt from this file
  const runtime = await import("./MessageActions.mjs");
  expect(runtime.bubbleIndexByGuid(rows, "B")).toBe(2);
});

test("a right-clicked picture offers open, copy and save; a document open and save", async () => {
  expect(attachmentActions({ id: "7", mime: "image/heic" }))
    .toEqual({ open: true, copy: true, save: true, saveLabel: "Save image…" });
  expect(attachmentActions({ id: "8", mime: "application/pdf" }))
    .toEqual({ open: true, copy: false, save: true, saveLabel: "Save…" });
  expect(attachmentActions({ id: "9", mime: "video/quicktime" }).save).toBe(true);
  // anything openableMime would not hand to xdg-open is not written out either
  for (const mime of [
    "application/x-desktop", "application/octet-stream", "text/x-shellscript",
    "image/svg+xml", "image/x-custom", "video/webm", "audio/x-evil", "",
  ]) {
    expect(saveableMime(mime)).toBe(false);
    expect(openableMime(mime)).toBe(false);
    expect(attachmentActions({ id: "10", mime })).toEqual({ open: true, copy: false, save: false, saveLabel: "Save…" });
  }
  for (const att of [null, undefined, {}, { id: "", mime: "image/png" }])
    expect(attachmentActions(att as any)).toEqual({ open: false, copy: false, save: false, saveLabel: "" });
  expect(saveableMime("IMAGE/PNG")).toBe(true);
  expect(openableMime("IMAGE/PNG")).toBe(true);
  // single source of truth: every allowlisted MIME matches fetch.ts MIME_EXT (no .bin fallback)
  expect([...SAFE_ATTACHMENT_MIMES].sort()).toEqual(Object.keys(MIME_EXT).sort());
  const runtime = await import("./MessageActions.mjs");
  expect(runtime.attachmentActions({ id: "7", mime: "image/png" }).copy).toBe(true);
  expect(runtime.openableMime("image/svg+xml")).toBe(false);
  expect(runtime.openableMime("image/png")).toBe(true);
});

test("replies are offered only where imsg-react's sibling tool has been proven", () => {
  const text = { guid: "G", text: "hello" };
  const picture = { guid: "G", text: "", attachments: [{ id: "1", mime: "image/heic" }] };
  expect(canReply(text, false)).toBe(true);
  expect(canReply(picture, false)).toBe(true);
  expect(canReply(text, true)).toBe(true);
  expect(canReply(null, false)).toBe(false);
  expect(canReply({ text: "no guid" }, false)).toBe(false);
  expect(canReply({ guid: "G", text: "see https://example.com" }, false)).toBe(true);
  expect(canReply({ guid: "G", text: "", link: { url: "https://example.com" } }, false)).toBe(true);
  expect(canReply({ guid: "G", text: "", link: { url: "https://example.com" } }, true)).toBe(true);
  expect(canReply({ ...picture, text: "see https://example.com" }, false)).toBe(false);   // the Mac refuses it
  for (const flag of ["retracted", "audio", "pending", "failed", "scheduled"])
    expect(canReply({ ...text, [flag]: true }, false)).toBe(false);
  expect(canReply({ ...picture, text: "caption" }, false)).toBe(true);
  expect(canReply({ guid: "G", attachments: [{ mime: "image/png" }, { mime: "image/png" }] }, false)).toBe(false);
  expect(canReply({ guid: "G", attachments: [{ mime: "video/mp4" }] }, false)).toBe(false);
  expect(canReply({ guid: "G", attachments: [{ mime: "image/png", sticker: {} }] }, false)).toBe(false);
});

test("a reply target carries what the banner and the pending bubble show", () => {
  expect(replyTarget({ guid: "G", text: "hello  there", from_me: true, name: "" }))
    .toEqual({ guid: "G", text: "hello there", mine: true, name: "", attachment: null });
  const file = { id: "7", mime: "image/png" };
  expect(replyTarget({ guid: "G", text: "", name: "Ann", attachments: [file] }))
    .toEqual({ guid: "G", text: "Photo", mine: false, name: "Ann", attachment: file });
});

test("Delete is for one message of one part, whoever wrote it", () => {
  const words = { guid: "G", text: "hello", from_me: false }, pic = { mime: "image/png" };
  expect([canDelete(words), canDelete({ ...words, from_me: true }), canDelete({ guid: "G", link: { url: "https://example.com" } }),
    canDelete({ guid: "G", text: "\uFFFC", attachments: [pic] })]).toEqual([true, true, true, true]);
  for (const no of [null, { text: "hello" }, { guid: "G", text: "" }, { ...words, attachments: [pic] }, { guid: "G", attachments: [pic, pic] },
    { guid: "G", attachments: [{ mime: "image/heic", sticker: {} as never }] }, { ...words, retracted: true }, { ...words, pending: true },
    { ...words, failed: true }, { ...words, scheduled: true }]) expect(canDelete(no)).toBe(false);
});

test("a quotation of nothing but a link names the page", () => {
  const url = "https://www.example.com/a/b?c=1";
  expect(quoteLabel(url, { link: { url, title: "The Lake Trail\n12 likes" } })).toBe("The Lake Trail");
  expect(quoteLabel(url)).toBe("example.com");
  expect(quoteLabel("see " + url, { link: { url, title: "The Lake Trail" } })).toBe("see " + url);
  expect(quoteLabel("hello")).toBe("hello");
  expect(replyTarget({ guid: "G", text: url, link: { url, title: "The Lake Trail" } }).text).toBe("The Lake Trail");
});

test("a reply is joined to what it answers only when nothing else is between them", () => {
  const a = { guid: "A", from_me: true }, r = { guid: "R", replyGuid: "A", from_me: true }, r2 = { ...r, guid: "S" };
  expect([replyJoined([a, r, r2], 0), replyJoined([a, r, r2], 1), replyJoined([a, r, r2], 2)]).toEqual([false, true, true]);
  expect(replyJoined([a, { guid: "X", from_me: true }, r], 2)).toBe(false);
  expect(replyJoined([{ ...a, from_me: false }, r], 1)).toBe(true);
  expect(replyCounts([a, r])).toEqual({});
  expect(replyCounts([a, r, r2])).toEqual({ A: { n: 2, last: "S" } });
  expect(replyCounts([a, r, { guid: "X" }, r2])).toEqual({ A: { n: 2, last: "S" } });
  expect(replyJoined([a, { ...r, day: "Today" }], 1)).toBe(false);
  expect(replyJoined([r], 0)).toBe(false);
});

test("a thread is set apart from what is before and after it, and not inside", () => {
  const a = { guid: "A" }, r = { guid: "R", replyGuid: "A" }, s = { guid: "S", replyGuid: "A" }, x = { guid: "X" }, y = { guid: "Y" };
  const breaks = (...b: any[]) => b.map((_, i) => threadBreak(b, i));
  expect(breaks(x, a, r, s, y)).toEqual([false, true, false, true, false]);
  expect(breaks(x, r, s)).toEqual([true, false, false]);                       // quoted above R
  expect(breaks(a, r, { ...s, day: "Today" })).toEqual([true, true, false]);   // quoted again
});

test("the line of a thread starts and ends where it is told to, at any height", () => {
  expect(threadLine(10, 14, "", "", 1)).toBe("M 14 0 L 14 10");
  for (const h of [4, 30, 300]) for (const start of ["", "bend", "loop"] as const) for (const end of ["", "bend", "loop"] as const) {
    const path = threadLine(h, 14, start, end, 1);
    expect(path).not.toContain("NaN");
    expect(path.startsWith(start === "bend" ? "M 41 0" : start === "loop" ? "M 16.75 0" : "M 14 0")).toBe(true);
    const down = path.replace(/ a .*/, "").split(/[MLC] /).filter(Boolean).flatMap((p) => p.trim().split(" ").map(Number).filter((_, i) => i % 2));
    expect(down).toEqual([...down].sort((p, q) => p - q));       // it never turns back up
    expect(down.at(-1)).toBe(h);
  }
});

test("a forward takes the words, or a card's address, and every file, or is not offered", () => {
  const png = { id: "7", mime: "image/png", name: "a.png" };
  expect(forwardOf({ guid: "G", text: " see \uFFFC this ", attachments: [png] })).toEqual({ text: "see  this", files: [png] });
  expect(forwardOf({ guid: "G", text: "", link: { url: "https://example.com/a" } })).toEqual({ text: "https://example.com/a", files: [] });
  for (const no of [null, {}, { guid: "G" }, { guid: "G", text: "x", retracted: true }, { guid: "G", text: "x", pending: true },
    { guid: "G", text: "x", attachments: [{ id: "7", mime: "image/svg+xml" }] }, { guid: "G", text: "x", attachments: [{ ...png, sticker: {} }] },
    { guid: "G", attachments: [{ mime: "image/png" }] }]) expect(forwardOf(no as any)).toBeNull();
  expect(["123-orig-a.png", "9-jpg-b.jpg", "2024-orig.png", "notes.txt"].map(sentFileName)).toEqual(["a.png", "b.jpg", "2024-orig.png", "notes.txt"]);
  expect(["draft-1798000000000-42-0a1b2c3d.m4a", "draft-1-2-ab.png", "my draft-1-2-ab.m4a"].map(sentFileName))
    .toEqual(["Audio Message.m4a", "draft-1-2-ab.png", "my draft-1-2-ab.m4a"]);
});

test("a message that has not arrived says so after three minutes, and can go as a text from the start", () => {
  const sent = Date.parse("2026-12-26T09:00:00Z"), min = 60_000, day = 24 * 60 * min;
  const m = { guid: "G", from_me: true, text: "see you at 7", ts: "2026-12-26T09:00:00Z", undelivered: true, textAs: "Text Message" };
  const late = (after: number, more = {}) => isLate({ ...m, ...more }, sent + after);
  expect([0, 2.9 * min, 3 * min, day, 29 * day, 30 * day, -min].map((t) => late(t))).toEqual([false, false, true, true, true, false, false]);
  for (const no of [{ undelivered: undefined }, { retracted: true }, { ts: "" }, { ts: undefined }]) expect(late(day, no)).toBe(false);
  expect(isLate(null, sent)).toBe(false);

  const as = (more = {}, after = 5 * min) => sendAsText({ ...m, ...more } as any, sent + after);
  expect([as(), as({ textAs: "SMS" })]).toEqual(["Send as Text Message", "Send as SMS"]);
  // from the moment it has left (the Mac's clock may be a little ahead), for as long as it says so
  expect([-2 * min, 0, min, 29 * day, 30 * day].map((t) => as({}, t) !== "")).toEqual([true, true, true, true, false]);
  expect(as({ text: "", attachments: [{ id: "7", mime: "image/png", name: "a.png" }] })).toBe("Send as Text Message");     // a picture goes too
  for (const no of [{ textAs: undefined }, { undelivered: undefined }, { retracted: true }, { guid: "" }]) expect(as(no)).toBe("");
  expect(sendAsText(null, sent)).toBe("");
});

test("the QML runtime's reply rules are the same build", async () => {
  const runtime = await import("./MessageActions.mjs");
  expect(runtime.canReply({ guid: "G", text: "hello" }, false)).toBe(true);
  expect(runtime.replyTarget({ guid: "G", text: "x" }).guid).toBe("G");
});

test("undo send is offered only for your own recent plain text", async () => {
  const now = Date.parse("2026-11-27T18:00:00Z");
  const mine = { guid: "G", from_me: true, text: "hello", ts: "2026-11-27T17:59:00Z" };
  expect(canUnsend(mine, now)).toBe(true);
  expect(canUnsend({ ...mine, from_me: false }, now)).toBe(false);
  expect(canUnsend({ ...mine, guid: "" }, now)).toBe(false);
  expect(canUnsend(null, now)).toBe(false);
  expect(canUnsend({ ...mine, text: "see https://example.com" }, now)).toBe(false);
  expect(canUnsend({ ...mine, text: "www.example.com" }, now)).toBe(false);
  expect(canUnsend({ ...mine, link: { url: "https://example.com" } }, now)).toBe(false);
  expect(canUnsend({ ...mine, text: "\uFFFC" }, now)).toBe(false);
  expect(canUnsend({ ...mine, text: "  \uFFFC hello  " }, now)).toBe(true);
  for (const flag of ["retracted", "audio", "pending", "failed", "scheduled"])
    expect(canUnsend({ ...mine, [flag]: true }, now)).toBe(false);
  expect(canUnsend({ ...mine, attachments: [{ mime: "image/png" }] }, now)).toBe(false);
  expect(canUnsend({ ...mine, ts: "" }, now)).toBe(false);
  expect(canUnsend({ ...mine, ts: "not-a-stamp" }, now)).toBe(false);
  expect(canUnsend(mine, Number.NaN)).toBe(false);
  // exactly two minutes is too old; a minute of future skew is still inside
  expect(canUnsend({ ...mine, ts: "2026-11-27T17:58:00Z" }, now)).toBe(false);
  expect(canUnsend({ ...mine, ts: "2026-11-27T17:58:00.001Z" }, now)).toBe(true);
  expect(canUnsend({ ...mine, ts: "2026-11-27T18:01:00Z" }, now)).toBe(false);
  expect(canUnsend({ ...mine, ts: "2026-11-27T18:00:59.999Z" }, now)).toBe(true);
  const runtime = await import("./MessageActions.mjs");
  expect(runtime.canUnsend(mine, now)).toBe(canUnsend(mine, now));
  expect(runtime.canUnsend({ ...mine, ts: "2026-11-27T17:58:00Z" }, now)).toBe(false);
});

test("a reply keeps its message and the rest of the thread in focus", () => {
  const list = [{ guid: "A" }, { guid: "B" }, { guid: "C", replyGuid: "A" }, { guid: "" }, { guid: "D", replyGuid: "A" }, { guid: "E", replyGuid: "gone" }];
  expect(replyThread(list, "A")).toEqual([0, 2, 4]);
  expect(replyThread(list, "D")).toEqual([0, 2, 4]);
  expect(replyThread(list, "B")).toEqual([1]);
  expect(replyThread(list, "E")).toEqual([5]);
  expect(replyThread(list, "missing")).toEqual([]);
  expect(replyThread(list, "")).toEqual([]);
});

test("edit is offered on the messages Undo Send is, for fifteen minutes", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const at = (s: number) => ({ guid: "A", text: "hello", from_me: true, ts: new Date(now - s * 1000).toISOString() }) as any;
  expect([0, 119, 121, 899].map((s) => canEdit(at(s), now))).toEqual([true, true, true, true]);
  expect(canUnsend(at(121), now)).toBe(false);
  expect(canEdit(at(900), now)).toBe(false);
  expect(canEdit({ ...at(5), from_me: false }, now)).toBe(false);
  expect(canEdit({ ...at(5), text: "https://example.com" }, now)).toBe(false);
});
