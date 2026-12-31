import { expect, test } from "bun:test";
import { sidebarDraftKeys, sidebarDraftPreview, sidebarDraftRows, setDraft } from "./inbox";

test("drafts keep exact compose text and a compact plain-text preview", () => {
  const host = { draftCache: {} as Record<string, string> };
  const text = "  <b>hello</b>\n  there ";
  setDraft(host, "a", text);
  const cache = host.draftCache;
  expect(cache.a).toBe(text);
  expect(sidebarDraftPreview(cache, "a")).toBe("<b>hello</b> there");
  setDraft(host, "a", text);
  expect(host.draftCache).toBe(cache);
  setDraft(host, "a", "changed");
  expect(host.draftCache).not.toBe(cache);
  expect(sidebarDraftKeys(cache)).toBe(sidebarDraftKeys(host.draftCache));
  setDraft(host, "a", "  \n");
  expect(sidebarDraftKeys(host.draftCache)).toBe("[]");
  setDraft(host, "a", "");
  expect(host.draftCache).toEqual({});
});

test("drafts preserve folder boundaries, pin order, unread counts and original previews", () => {
  const rows = [{ chat: "pin", pinned: true, unread: 1, last_text: "received" }, { chat: "b" },
    { chat: "a" }, { chat: "other", folder: "unknown" }, { chat: "junk", folder: "spam" }];
  const keys = sidebarDraftKeys({ a: "x", pin: "y", other: "z", junk: "w", missing: "u" });
  expect(sidebarDraftRows(rows, keys, "")).toEqual([rows[0], rows[2]]);
  expect(sidebarDraftRows(rows, keys, "unknown")).toEqual([rows[3]]);
  expect(sidebarDraftRows(rows, keys, "spam")).toEqual([rows[4]]);
  expect(rows[0]).toEqual({ chat: "pin", pinned: true, unread: 1, last_text: "received" });
});

test("creating a group moves a newer draft to the live chat in one update", () => {
  const host = { draftCache: { temporary: "next", other: "kept" } };
  setDraft(host, "live", "next", "temporary");
  expect(host.draftCache).toEqual({ live: "next", other: "kept" });
});
