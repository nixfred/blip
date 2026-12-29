import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  besidePill, canTapback, clampTapbackCursor, tapbackPeople, tapbackSentence, confOn, confValue, initialTapbackCursor, moveTapbackCursor, moveTapbackCursorRows, stepTapbackRow, TAPBACK_STRIP, myTapback, tapbackForKey, shownTapbacks, TAPBACKS, tapbackArgs, tapbackFailure, tapbackKind, TAPBACK_NOT_STARTED,
  tapbacksOn, unsendFailure, unsendOn, deleteFailure, deleteOn, downloadFailure, icloudAttachmentsOn, editFailure, editOn, UNSEND_NOT_STARTED, validReactionEmoji, emojiKind, reactionEmoji, tapbackRequest, searchReactionEmoji,
} from "./tapback-actions";
import { EMOJI_CATALOGUE } from "./emoji-catalogue";

const text = { guid: "ABC-123", text: "see you at eight", attachments: [], link: null };

test("the six classic tapbacks, named as imsg-react names them", () => {
  expect(TAPBACKS.map((t) => t.kind)).toEqual(["love", "like", "dislike", "laugh", "emphasize", "question"]);
  const tool = Bun.file(new URL("./bridge/mac/imsg-react", import.meta.url));
  return tool.text().then((src) => {
    for (const { kind } of TAPBACKS) expect(src).toContain(`"${kind}": (`);
  });
});

test("the emoji imsg reports map back to a kind, with or without the variation selector", () => {
  expect(tapbackKind("❤️")).toBe("love");
  expect(tapbackKind("❤")).toBe("love");
  expect(tapbackKind("‼")).toBe("emphasize");
  expect(tapbackKind("😂")).toBe("laugh");
  expect(tapbackKind("🚀")).toBe("");
});

test("yours preserves classic/custom identity and ignores others", () => {
  expect(myTapback(null)).toBe("");
  expect(myTapback({ tapbacks: [{ emoji: "👍", from_me: false }] })).toBe("");
  expect(myTapback({ tapbacks: [{ emoji: "👍", from_me: false }, { emoji: "😂", from_me: true }] })).toBe("laugh");
  expect(myTapback({ tapbacks: [{ emoji: "🚀", from_me: true }] })).toBe("emoji:🚀");
  expect(myTapback({ tapbacks: [{ emoji: "👍", from_me: true, kind: "emoji" }] })).toBe("emoji:👍");
  expect(myTapback({ tapbacks: [{ emoji: "⭐", from_me: true, kind: "sticker" }] })).toBe("");
});

test("single-emoji grammar accepts the full catalogue and rejects prose/multiple emoji", () => {
  expect(EMOJI_CATALOGUE.length).toBeGreaterThan(3900);
  for (const [emoji] of EMOJI_CATALOGUE) expect(validReactionEmoji(emoji)).toBe(true);
  for (const value of ["", "hello", "日本語", "🚀🚀", "hello🚀", "🚀\n", "🇺", "🏽", "\u200d🚀", "🚀\u200d", "a".repeat(65)])
    expect(validReactionEmoji(value)).toBe(false);
  for (const emoji of ["👩🏽‍💻", "👨‍👩‍👧‍👦", "🇬🇧", "1️⃣", "❤️"])
    expect(reactionEmoji(emojiKind(emoji))).toBe(emoji);
});

test("custom emoji, including search metadata, travels only on stdin", () => {
  const request = tapbackRequest("G", "emoji:🚀", "emoji:🚀")!;
  expect(request.args).toEqual(["--guid", "G", "--emoji-stdin", "--remove", "--yes"]);
  expect(JSON.parse(request.stdin)).toEqual({ emoji: "🚀", name: "rocket" });
  expect(request.args.join(" ")).not.toContain("🚀");
  expect(tapbackRequest("G", "emoji:👍", "like")!.args).not.toContain("--remove");
  expect(tapbackRequest("G", "love", "love")).toEqual({args: ["--guid", "G", "love", "--remove", "--yes"], stdin: ""});
  expect(tapbackRequest("G;bad", "love", "")).toBeNull();
  expect(tapbackRequest("G", "emoji:hello", "")).toBeNull();
  expect(tapbackArgs("G", "emoji:🚀", "")).toEqual([]);
});

test("search supports categories, compound names, skin tones, and direct paste", () => {
  expect(searchReactionEmoji("rocket")[0].emoji).toBe("🚀");
  expect(searchReactionEmoji("rocket", "Animals & Nature")).toEqual([]);
  expect(searchReactionEmoji("woman technologist medium skin").some((r) => r.emoji === "👩🏽‍💻")).toBe(true);
  expect(searchReactionEmoji("👩🏽‍💻")[0].kind).toBe("emoji:👩🏽‍💻");
  expect(searchReactionEmoji("not-a-real-emoji-name")).toEqual([]);
});

test("offered on every delivered message with a GUID (text, link, card, attachment, audio, app card)", () => {
  expect(canTapback(text, false)).toBe(true);
  expect(canTapback(text, true)).toBe(true);
  for (const ok of [
    { link: { url: "https://example.com" }, text: "" },
    { link: { url: "https://example.com" }, text: "https://example.com" },
    { text: "look at https://example.com" },
    { text: "www.example.com" },
    { text: "  " },
    { attachments: [{ name: "a.png" }] },
    { text: "caption", attachments: [{ name: "a.png" }] },
    { audio: true, text: "" },
  ]) {
    expect(canTapback({ ...text, ...ok }, false)).toBe(true);
    expect(canTapback({ ...text, ...ok }, true)).toBe(true);
  }
  expect(canTapback(null, false)).toBe(false);
  expect(canTapback(null, true)).toBe(false);
  for (const over of [
    { guid: "" }, { retracted: true }, { pending: true }, { failed: true }, { scheduled: true },
  ]) {
    expect(canTapback({ ...text, ...over }, false)).toBe(false);
    expect(canTapback({ ...text, ...over }, true)).toBe(false);
  }
});

test("choosing the tapback you have removes it; any other adds (and replaces)", () => {
  expect(tapbackArgs("G", "love", "")).toEqual(["--guid", "G", "love", "--yes"]);
  expect(tapbackArgs("G", "love", "love")).toEqual(["--guid", "G", "love", "--remove", "--yes"]);
  expect(tapbackArgs("G", "laugh", "love")).toEqual(["--guid", "G", "laugh", "--yes"]);
});

test("a failure is one line: the tool's own reason, or why the Mac did not answer", () => {
  expect(tapbackFailure(69, "")).toBe("tapback: Mac unreachable");
  expect(tapbackFailure(255, "ssh: connect")).toBe("tapback: Mac unreachable");
  expect(tapbackFailure(1, "{…}\nimsg-react: the bubble does not offer 'Heart'; nothing was done\n"))
    .toBe("tapback: the bubble does not offer 'Heart'; nothing was done");
  expect(tapbackFailure(75, "")).toBe("tapback: imsg-react exit 75");
  // a stray did send, on another message: the prefix must not say otherwise
  expect(tapbackFailure(75, "imsg-react: a tapback of yours changed on another message; check it in Messages\n"))
    .toBe("tapback: a tapback of yours changed on another message; check it in Messages");
  // the tool never started: same prefix, so the next tapback clears it too
  expect(TAPBACK_NOT_STARTED.indexOf("tapback: ")).toBe(0);
});

test("a 69 from imsg-react itself says its reason, not 'Mac unreachable'", () => {
  // the locked-gateway report (2026-11-09): the Mac answered ssh; the tool
  // exited 69 saying the screen was locked, and the status line claimed the
  // Mac was unreachable while sends through the same bridge worked.
  expect(tapbackFailure(69, '{ok:false}\nimsg-react: the Mac\'s screen is locked, so System Events can reach no window; unlock it\n'))
    .toBe("tapback: the Mac's screen is locked, so System Events can reach no window; unlock it");
  expect(tapbackFailure(69, "imsg-react: Messages has no accessible window; log in and open Messages on the Mac\n"))
    .toBe("tapback: Messages has no accessible window; log in and open Messages on the Mac");
  // 69 WITH the shim's own translation marker stays a transport failure —
  // the marker line itself starts "imsg-react:", so the reason rule must not
  // read it as the tool's, and must not echo the host either.
  expect(tapbackFailure(69, "ssh: connect to host timed out\nimsg-react: you@your-mac unreachable — the iMessage bridge is offline.\n"))
    .toBe("tapback: Mac unreachable");
});

test("unsend= is its own key, off unless it says on/yes/true/1", () => {
  expect(unsendOn("")).toBe(false);
  expect(unsendOn("tapbacks=on\nreplies=on\n")).toBe(false);
  expect(unsendOn("unsend=on")).toBe(true);
  expect(unsendOn("unsend = 'YES'  # enabled\n")).toBe(true);
  expect(unsendOn("unsend=on\nunsend=off\n")).toBe(false);
  expect(unsendOn("# unsend=on\n")).toBe(false);
  expect(unsendFailure(-1, "")).toBe(UNSEND_NOT_STARTED);
  expect(unsendFailure(255, "")).toBe("unsend: Mac unreachable");
  expect(unsendFailure(69, "ssh failed\nimsg-unsend: you@your-mac unreachable — the iMessage bridge is offline.\n"))
    .toBe("unsend: Mac unreachable");
  expect(unsendFailure(69, "")).toBe("unsend: Mac unreachable");
  expect(unsendFailure(69, "imsg-unsend: the Mac's screen is locked\n"))
    .toBe("unsend: the Mac's screen is locked");
  expect(unsendFailure(65, "imsg-unsend: too-old\n")).toBe("unsend: too-old");
  expect(unsendFailure(75, "")).toBe("unsend: imsg-unsend exit 75");
});

test("tapbacks= is off unless it says on/yes/true/1", () => {
  expect(tapbacksOn("")).toBe(false);
  expect(tapbacksOn("host=mac\n")).toBe(false);
  expect(tapbacksOn("tapbacks=on")).toBe(true);
  expect(tapbacksOn("tapbacks = 'YES'  # enabled\n")).toBe(true);
  expect(tapbacksOn("tapbacks=onward")).toBe(false);
  expect(tapbacksOn("tapbacks=on\ntapbacks=off\n")).toBe(false);
  expect(tapbacksOn("# tapbacks=on\n")).toBe(false);
});

test("bridge.conf helpers apply last-line-wins and strip inline # comments", async () => {
  expect(confOn("automation=on\nautomation=off\n", "automation")).toBe(false);
  expect(confOn("automation=off\nautomation=on # temporary\n", "automation")).toBe(true);
  expect(confOn("# automation=on\n", "automation")).toBe(false);
  expect(confOn("otp_autofill=on # inline comment\n", "otp_autofill")).toBe(true);
  expect(confOn("otp_autofill=on\notp_autofill=off\n", "otp_autofill")).toBe(false);
  expect(confOn("smooth_scroll=on\nsmooth_scroll=off\n", "smooth_scroll")).toBe(false);
  expect(confValue("ui_font=theme\nui_font=sf\n", "ui_font")).toBe("sf");
  expect(confValue("ui_font = 'theme' # comment\n", "ui_font")).toBe("theme");
  const runtime = await import("./TapbackActions.mjs");
  expect(runtime.confOn("automation=on\nautomation=off\n", "automation")).toBe(false);
  expect(runtime.confValue("ui_font=theme\nui_font=sf\n", "ui_font")).toBe("sf");
});

test("the deployed QML module agrees with tapback-actions.ts", async () => {
  const runtime = await import("./TapbackActions.mjs");
  expect(runtime.TAPBACKS).toEqual(TAPBACKS);
  for (const conf of ["tapbacks=on", "tapbacks=off", "tapbacks=\"1\" # x"]) expect(runtime.tapbacksOn(conf)).toBe(tapbacksOn(conf));
  expect(runtime.canTapback(text, false)).toBe(true);
  expect(runtime.canTapback(text, true)).toBe(true);
  expect(runtime.tapbackArgs("G", "love", "love")).toEqual(tapbackArgs("G", "love", "love"));
  expect(runtime.myTapback({ tapbacks: [{ emoji: "❤", from_me: true }] })).toBe("love");
  expect(runtime.tapbackFailure(1, "imsg-react: x")).toBe(tapbackFailure(1, "imsg-react: x"));
  expect(runtime.TAPBACK_NOT_STARTED).toBe(TAPBACK_NOT_STARTED);
  expect(runtime.unsendOn("unsend=on")).toBe(true);
  expect(runtime.unsendOn("tapbacks=on")).toBe(false);
  expect(runtime.unsendFailure(65, "imsg-unsend: too-old")).toBe(unsendFailure(65, "imsg-unsend: too-old"));
  expect(runtime.UNSEND_NOT_STARTED).toBe(UNSEND_NOT_STARTED);
});

describe("a tapback on its way", () => {
  const theirs = { emoji: "👍", from_me: false };
  const bubble = (tapbacks: { emoji: string; from_me: boolean }[]) => ({ ...text, tapbacks });
  test("is drawn at once in place of yours, or gone at once; theirs stay", () => {
    const both = bubble([theirs, { emoji: "❤️", from_me: true }]);
    expect(shownTapbacks(both, { want: "laugh" })).toEqual([theirs, { emoji: "😂", from_me: true }]);
    expect(shownTapbacks(both, { want: "" })).toEqual([theirs]);
    expect(shownTapbacks(both, { want: "love" })).toBe(both.tapbacks);
    expect(shownTapbacks(both, null)).toBe(both.tapbacks);
  });
  test("an emoji that looks like a classic is read back as the emoji it is", () => {
    expect(myTapback(bubble(shownTapbacks(bubble([]), { want: "emoji:👍" })))).toBe("emoji:👍");
    expect(myTapback(bubble(shownTapbacks(bubble([]), { want: "like" })))).toBe("like");
  });
});

// bun build --target browser leaves object spread and rest in the bundle, and
// QML's JS engine cannot parse them: one `{ ...p }` in a module the widget
// imports takes the whole plugin down at load. Array spread is fine.
test("no QML module uses object spread or rest", () => {
  const dir = new URL(".", import.meta.url).pathname;
  const offenders: string[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".mjs"))) {
    const src = readFileSync(join(dir, name), "utf8");
    for (let at = src.indexOf("..."); at >= 0; at = src.indexOf("...", at + 3)) {
      let depth = 0;
      for (let i = at - 1; i >= 0; i--) {
        const c = src[i];
        if (c === ")" || c === "]" || c === "}") depth++;
        else if (c === "(" || c === "[" || c === "{") {
          if (depth > 0) { depth--; continue; }
          if (c === "{") offenders.push(`${name}:${src.slice(0, at).split("\n").length}`);
          break;
        }
      }
    }
  }
  expect(offenders).toEqual([]);
});

test("TapbackActions.mjs declares TAPBACK_STRIP before initialTapbackCursor (no QML usedbeforedeclared warning)", () => {
  const src = readFileSync(new URL("./TapbackActions.mjs", import.meta.url), "utf8");
  const decl = src.indexOf("var TAPBACK_STRIP =");
  const fn = src.indexOf("function initialTapbackCursor(");
  expect(decl).toBeGreaterThan(-1);
  expect(fn).toBeGreaterThan(decl);
});

test("1–6 pick the tapbacks in the row's order; nothing else is one", () => {
  expect(["1", "2", "3", "4", "5", "6"].map(tapbackForKey)).toEqual(TAPBACKS.map((t) => t.kind));
  for (const k of ["", "0", "7", "12", "a", " ", "\r"]) expect(tapbackForKey(k)).toBe("");
});

test("Left/Right go round the row; from no selection, Right is the first and Left the last", () => {
  expect(moveTapbackCursor(-1, 1)).toBe(0);
  expect(moveTapbackCursor(-1, -1)).toBe(5);
  expect(moveTapbackCursor(0, 1)).toBe(1);
  expect(moveTapbackCursor(5, 1)).toBe(0);
  expect(moveTapbackCursor(0, -1)).toBe(5);
  expect(moveTapbackCursor(3, -1)).toBe(2);
  expect(moveTapbackCursor(9, 1)).toBe(0);
  expect(moveTapbackCursor(0, 1, 0)).toBe(-1);
});

test("the marker starts on yours; with none, on the first from the keyboard, nowhere from the mouse", () => {
  expect(initialTapbackCursor("laugh", true)).toBe(3);
  expect(initialTapbackCursor("laugh", false)).toBe(3);
  expect(initialTapbackCursor("", true)).toBe(0);
  expect(initialTapbackCursor("", false)).toBe(-1);
  // yours can be an emoji in the row under the strip: the marker starts there, by key or by mouse
  const row = ["emoji:🚀", "emoji:🎉"];
  expect(initialTapbackCursor("emoji:🎉", true, row)).toBe(TAPBACK_STRIP + 1);
  expect(initialTapbackCursor("emoji:🎉", false, row)).toBe(TAPBACK_STRIP + 1);
  expect(initialTapbackCursor("emoji:🦀", true, row)).toBe(0);
  expect(initialTapbackCursor("emoji:🦀", false, row)).toBe(-1);
  expect(initialTapbackCursor("laugh", true, row)).toBe(3);
  expect(initialTapbackCursor("", false, ["", ""])).toBe(-1);
});

test("the strip is the six tapbacks and the button for more", () => {
  expect(TAPBACK_STRIP).toBe(7);
});

test("Down from the strip is the row of emoji used lately, Up comes back, and past either the key is the menu's", () => {
  // seven under seven: the column is kept
  for (let c = 0; c < 7; c++) {
    expect(stepTapbackRow(c, 1, 7)).toBe(7 + c);
    expect(stepTapbackRow(7 + c, -1, 7)).toBe(c);
  }
  // a shorter row takes its last cell, and Up from it is the cell above
  expect(stepTapbackRow(0, 1, 2)).toBe(7);
  expect(stepTapbackRow(1, 1, 2)).toBe(8);
  expect(stepTapbackRow(5, 1, 2)).toBe(8);
  expect(stepTapbackRow(6, 1, 1)).toBe(7);
  expect(stepTapbackRow(8, -1, 2)).toBe(1);
  // not the picker's key: below the lower row, above the strip, no lower row, no marker
  expect(stepTapbackRow(7, 1, 7)).toBeNull();
  expect(stepTapbackRow(13, 1, 7)).toBeNull();
  expect(stepTapbackRow(0, -1, 7)).toBeNull();
  expect(stepTapbackRow(6, -1, 7)).toBeNull();
  expect(stepTapbackRow(3, 1, 0)).toBeNull();
  expect(stepTapbackRow(3, -1, 0)).toBeNull();
  expect(stepTapbackRow(-1, 1, 7)).toBeNull();
  expect(stepTapbackRow(-1, -1, 7)).toBeNull();
  expect(stepTapbackRow(9, -1, 2)).toBeNull();   // a marker on a cell that is not there
});

test("Left/Right stay in the row the marker is on", () => {
  // the strip, as before
  expect(moveTapbackCursorRows(-1, 1, 3)).toBe(0);
  expect(moveTapbackCursorRows(-1, -1, 3)).toBe(6);
  expect(moveTapbackCursorRows(6, 1, 3)).toBe(0);
  expect(moveTapbackCursorRows(0, -1, 3)).toBe(6);
  expect(moveTapbackCursorRows(2, 1, 0)).toBe(3);
  // the lower row, round at its own ends
  expect(moveTapbackCursorRows(7, 1, 3)).toBe(8);
  expect(moveTapbackCursorRows(9, 1, 3)).toBe(7);
  expect(moveTapbackCursorRows(7, -1, 3)).toBe(9);
  expect(moveTapbackCursorRows(7, 1, 1)).toBe(7);
  // a marker past the row is no selection: back onto the strip
  expect(moveTapbackCursorRows(12, 1, 3)).toBe(0);
});

test("a cell that goes hands the marker on, and a marker on the strip is left alone", () => {
  for (let c = -1; c < 7; c++) expect(clampTapbackCursor(c, 0)).toBe(c);
  expect(clampTapbackCursor(8, 3)).toBe(8);
  expect(clampTapbackCursor(9, 3)).toBe(9);
  expect(clampTapbackCursor(10, 3)).toBe(9);    // the row got shorter: its last cell
  expect(clampTapbackCursor(8, 0)).toBe(6);     // the row went (the grid opened): the end of the strip
  expect(clampTapbackCursor(13, 0)).toBe(6);
});

test("edit= is its own key, and its failures name the edit", () => {
  expect([editOn(""), editOn("unsend=on\n"), editOn("edit=yes\n")]).toEqual([false, false, true]);
  expect(editFailure(-1, "")).toBe("edit: imsg-edit did not start; re-run blip-setup");
  expect(editFailure(255, "")).toBe("edit: Mac unreachable");
  expect(editFailure(69, "imsg-edit: the Mac's screen is locked\n")).toBe("edit: the Mac's screen is locked");
  expect(editFailure(75, "")).toBe("edit: imsg-edit exit 75");
  expect([deleteOn(""), deleteOn("edit=on\n"), deleteOn("delete=on\n")]).toEqual([false, false, true]);
  expect(deleteFailure(75, "imsg-delete: another message looks just like that one; nothing was done\n")).toBe("delete: another message looks just like that one; nothing was done");
});

test("icloud_attachments= is its own key, and its failures say why the file did not come", () => {
  expect([icloudAttachmentsOn(""), icloudAttachmentsOn("tapbacks=on\n"), icloudAttachmentsOn("icloud_attachments=1\n")]).toEqual([false, false, true]);
  expect(downloadFailure(-1, "")).toBe("download: imsg-download did not start; re-run blip-setup");
  expect(downloadFailure(69, "imsg-download: mac.example unreachable — the iMessage bridge is offline.\n")).toBe("download: Mac unreachable");
  expect(downloadFailure(75, "imsg-download: iCloud did not deliver that file\n")).toBe("download: iCloud did not deliver that file");
});

describe("whose tapback is whose", () => {
  const crew = [{ handle: "+15550100001", name: "Ava Brooks" }, { handle: "+15550100002", name: "Dev Shah" }, { handle: "+15550100003", name: "+15550100003" }];

  test("one line for each emoji of the pill, in the pill's order, with the member's handle for the photo", () => {
    expect(tapbackPeople([
      { emoji: "👍", from_me: false, by: "Dev Shah" }, { emoji: "👍", from_me: true, by: null }, { emoji: "❤️", from_me: false, by: "Ava Brooks" },
    ], crew)).toEqual([
      { emoji: "👍", name: "Dev Shah", handle: "+15550100002", mine: false },
      { emoji: "👍", name: "You", handle: "", mine: true },
      { emoji: "❤️", name: "Ava Brooks", handle: "+15550100001", mine: false },
    ]);
  });
  test("somebody without a contact is their number, and found by it", () => {
    expect(tapbackPeople([{ emoji: "😂", from_me: false, by: "+15550100003" }], crew))
      .toEqual([{ emoji: "😂", name: "+15550100003", handle: "+15550100003", mine: false }]);
  });
  test("nobody gets another person's photo: two of one name, or one who has left", () => {
    const twins = [{ handle: "+15550100004", name: "Sam Lee" }, { handle: "+15550100005", name: "Sam Lee" }];
    expect(tapbackPeople([{ emoji: "👍", from_me: false, by: "Sam Lee" }], twins)[0]).toEqual({ emoji: "👍", name: "Sam Lee", handle: "", mine: false });
    expect(tapbackPeople([{ emoji: "👍", from_me: false, by: "Gone Away" }], crew)[0]).toEqual({ emoji: "👍", name: "Gone Away", handle: "", mine: false });
  });
  test("with one person it is them, whichever address they reacted from", () => {
    const one = [{ handle: "+15550100001", name: "Ava Brooks" }];
    expect(tapbackPeople([{ emoji: "👍", from_me: false, by: "ava@example.com" }], one)[0]!.handle).toBe("+15550100001");
    expect(tapbackPeople([{ emoji: "👍", from_me: false, by: null }], one)[0]!.name).toBe("Ava Brooks");
  });
  test("what the bridge does not say is not made up", () => {
    expect(tapbackPeople([{ emoji: "👍", from_me: false, by: null }], crew)).toEqual([{ emoji: "👍", name: "Someone", handle: "", mine: false }]);
    expect(tapbackPeople(null, null)).toEqual([]);
    // yours, drawn while it is on its way to the Mac
    expect(tapbackPeople(shownTapbacks({ ...text, tapbacks: [] }, { want: "love" }), crew)).toEqual([{ emoji: "❤️", name: "You", handle: "", mine: true }]);
  });
  test("read out in one line", () => {
    expect(tapbackSentence(tapbackPeople([{ emoji: "👍", from_me: false, by: "Dev Shah" }, { emoji: "❤️", from_me: true }], crew))).toBe("👍 Dev Shah, ❤️ You");
  });
  test("the card stands over its pill, under it at the top of the view, and always inside", () => {
    const view = { width: 400, height: 600 }, card = { width: 200, height: 100 };
    expect(besidePill({ x: 180, y: 300, width: 40, height: 28 }, card, view, 6)).toEqual({ x: 100, y: 194 });
    expect(besidePill({ x: 180, y: 60, width: 40, height: 28 }, card, view, 6)).toEqual({ x: 100, y: 94 });
    expect(besidePill({ x: 370, y: 300, width: 40, height: 28 }, card, view, 6).x).toBe(194);
    expect(besidePill({ x: -10, y: 300, width: 40, height: 28 }, card, view, 6).x).toBe(6);
    // no room on either side: inside the view all the same
    expect(besidePill({ x: 180, y: 300, width: 40, height: 28 }, { width: 200, height: 580 }, view, 6).y).toBe(14);
  });
});
