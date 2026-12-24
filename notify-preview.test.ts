import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { labelToasts, notifyPreview, selectToasts, type ImsgMessage } from "./collector";

const GROUP = "0123456789abcdef0123456789abcdef";
const row = (over: Partial<ImsgMessage>): ImsgMessage => ({ ts: "2026-12-23T10:00:00Z", handle: "+15550100001", chat: "+15550100001",
  name: "Ava Brooks", from_me: false, service: "iMessage", text: "See you at noon", ...over }) as ImsgMessage;
const toasts = (rows: ImsgMessage[]) => selectToasts(rows, "2026-12-23T09:00:00Z", rows.map((m) => String(m.chat)), []);

test("a group's notification is given the group's name, a person's is not", () => {
  const rows = [row({}), row({ chat: GROUP })];
  const out = labelToasts(toasts(rows), [{ chat: "+15550100001", name: "Ava Brooks" }, { chat: GROUP, name: "Trail Crew" }], {}, []);
  expect(out.map((t) => t.group)).toEqual([undefined, "Trail Crew"]);
  expect(out.every((t) => t.preview === undefined && t.text === "New message")).toBe(true);
});

test("an older id of a group is the same group, and a group without a name has none", () => {
  const rows = [row({ chat: "chat100200300" })];
  expect(labelToasts(toasts(rows), [{ chat: GROUP, name: "Trail Crew" }], { chat100200300: GROUP }, [])[0]!.group).toBe("Trail Crew");
  expect(labelToasts(toasts(rows), [{ chat: "chat100200300", name: "chat100200300" }], {}, [])[0]!.group).toBeUndefined();
});

test("what a message says comes along only when it is asked for", () => {
  const rows = [row({}), row({ ts: "2026-12-23T10:01:00Z", text: "\uFFFC", attachments: [{ id: "1", name: "a.heic", mime: "image/heic" }] as never }),
    row({ ts: "2026-12-23T10:02:00Z", text: "x".repeat(900) })];
  const out = labelToasts(toasts(rows), [], {}, rows);
  expect(out.map((t) => t.preview)).toEqual(["See you at noon", "Photo", "x".repeat(300)]);
  expect(JSON.stringify(labelToasts(toasts(rows), [], {}, []))).not.toContain("noon");
  expect(out.some((t) => "keep" in t)).toBe(false);
  expect(labelToasts(toasts(rows), [], {}, rows, true).every((t) => t.keep === true)).toBe(true);
  expect(labelToasts(toasts(rows), [], {}, [], true).some((t) => "keep" in t)).toBe(false);   // a fixed label is no preview
});

test("security codes never appear in notification previews, even in groups or after sleep", () => {
  const rows = [
    row({ ts: "2026-12-23T10:03:00Z", text: "Your verification code is 482913." }),
    row({ ts: "2026-12-23T10:04:00Z", chat: GROUP, text: "Use 918273 to sign in to Example." }),
  ];
  const out = labelToasts(toasts(rows), [{ chat: GROUP, name: "Ops" }], {}, rows, true);
  expect(out.every((t) => t.preview === undefined && t.keep === undefined)).toBe(true);
});

test("notify_preview is off unless bridge.conf says on", () => {
  const home = mkdtempSync(join(tmpdir(), "blip-np-")), conf = join(home, "bridge.conf");
  try {
    for (const [text, want] of [["", "off"], ["notify_preview=on\n", "on"], ["notify_preview = 'ON' # yes\n", "on"],
      ["notify_preview=yes\n", "on"], ["notify_preview=on\nnotify_preview=off\n", "off"],
      ["notify_preview=off\n", "off"], ["notify_preview=keep\n", "keep"], ["notify_preview = Keep # yes\n", "keep"], ["notify_preview=kept\n", "off"],
      ["#notify_preview=on\n", "off"], ["notify=all\n", "off"]] as const) {
      writeFileSync(conf, text);
      expect(notifyPreview(conf)).toBe(want);
    }
    expect(notifyPreview(join(home, "none"))).toBe("off");
  } finally { rmSync(home, { recursive: true, force: true }); }
});
