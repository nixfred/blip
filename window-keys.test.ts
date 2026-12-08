import { describe, expect, test } from "bun:test";
import { composePlaceholder, typedText, windowListKey, TYPE_TO_REPLY_HINT } from "./window-keys";

const SHIFT = 0x02000000, CTRL = 0x04000000, ALT = 0x08000000, META = 0x10000000, KEYPAD = 0x20000000, ALTGR = 0x40000000;
const K = { slash: 0x2f, question: 0x3f, n: 0x4e, u: 0x55, five: 0x35, a: 0x41, space: 0x20, backspace: 0x01000003, up: 0x01000013, f5: 0x01000034 };
const type = (text: string) => ({ action: "type", text });
const none = { action: "", text: "" };

describe("typedText", () => {
  test("letters, digits, punctuation, emoji and composed characters are typing", () => {
    for (const t of ["a", "N", "5", "?", ":", "é", "ß", "你", "👍", "🧑🏿‍🦽‍➡️"]) expect(typedText(t)).toBe(t);
  });
  test("control characters are not: Backspace, Tab, Enter, Esc, Delete, Ctrl+letter", () => {
    for (const t of ["\b", "\t", "\r", "\n", "\u001b", "\u007f", "\u000e", "\u0015", "\u0085"]) expect(typedText(t)).toBe("");
  });
  test("white space alone is not the start of a reply", () => {
    for (const t of [" ", "  ", " ", "　"]) expect(typedText(t)).toBe("");
  });
  test("nothing, and things that are not text", () => {
    for (const t of ["", null, undefined, 5, {}]) expect(typedText(t)).toBe("");
  });
});

describe("windowListKey", () => {
  test("the letters that used to be shortcuts are replies now", () => {
    expect(windowListKey(K.n, "n", 0)).toEqual(type("n"));          // "no", not New Message
    expect(windowListKey(K.u, "u", 0)).toEqual(type("u"));          // "u up?", not Mark as Unread
    expect(windowListKey(K.five, "5", 0)).toEqual(type("5"));       // "5 min", not the fifth conversation
    expect(windowListKey(K.n, "N", SHIFT)).toEqual(type("N"));
    expect(windowListKey(K.five, "5", KEYPAD)).toEqual(type("5"));
  });
  test("New Message and Mark as Unread are on Ctrl", () => {
    expect(windowListKey(K.n, "\u000e", CTRL)).toEqual({ action: "new", text: "" });
    expect(windowListKey(K.u, "\u0015", CTRL)).toEqual({ action: "unread", text: "" });
  });
  test("a shortcut the compositor passes on has no text, and still counts", () => {
    expect(windowListKey(K.n, "", CTRL)).toEqual({ action: "new", text: "" });
    expect(windowListKey(K.u, "", CTRL)).toEqual({ action: "unread", text: "" });
  });
  test("only Ctrl alone: no Shift, Alt or Super with it, and no other letter", () => {
    expect(windowListKey(K.n, "", CTRL | SHIFT)).toEqual(none);
    expect(windowListKey(K.n, "", CTRL | ALT)).toEqual(none);
    expect(windowListKey(K.u, "", CTRL | META)).toEqual(none);
    expect(windowListKey(K.a, "\u0001", CTRL)).toEqual(none);
  });
  test("the slash searches, typed or by key", () => {
    expect(windowListKey(K.slash, "/", 0)).toEqual({ action: "search", text: "" });
    expect(windowListKey(K.slash, "", 0)).toEqual({ action: "search", text: "" });
    expect(windowListKey(K.slash, "/", KEYPAD)).toEqual({ action: "search", text: "" });
  });
  test("a question mark is typing, also on a layout that reports it as Shift+slash", () => {
    expect(windowListKey(K.question, "?", SHIFT)).toEqual(type("?"));
    expect(windowListKey(K.slash, "?", SHIFT)).toEqual(type("?"));
    expect(windowListKey(K.slash, "", SHIFT)).toEqual(none);
  });
  test("Alt and Super chords are never typing; AltGr is", () => {
    expect(windowListKey(K.a, "a", ALT)).toEqual(none);
    expect(windowListKey(K.a, "a", META)).toEqual(none);
    expect(windowListKey(K.a, "æ", ALTGR)).toEqual(type("æ"));
  });
  test("keys that type nothing do nothing here", () => {
    expect(windowListKey(K.space, " ", 0)).toEqual(none);
    expect(windowListKey(K.backspace, "\b", 0)).toEqual(none);
    expect(windowListKey(K.up, "", 0)).toEqual(none);
    expect(windowListKey(K.f5, "", 0)).toEqual(none);
    expect(windowListKey(K.five, "", 0)).toEqual(none);   // a digit with no text is not a jump any more
    expect(windowListKey(K.n, "", 0)).toEqual(none);
  });
  test("junk in, nothing out", () => {
    expect(windowListKey(undefined, undefined, undefined)).toEqual(none);
    expect(windowListKey("n", 5, "ctrl")).toEqual(none);
  });
});

describe("composePlaceholder", () => {
  test("the hint only where typing in the list would land in the draft", () => {
    expect(composePlaceholder(0, true, true)).toBe("Start typing to focus and reply");
    expect(TYPE_TO_REPLY_HINT).toBe("Start typing to focus and reply");
    expect(composePlaceholder(0, true, false)).toBe("iMessage");
  });
  test("a queued file and a conversation that cannot be sent to keep their own words", () => {
    expect(composePlaceholder(1, true, true)).toBe("caption (optional) — Enter sends the file");
    expect(composePlaceholder(0, false, true)).toBe("Read-only — group id unknown");
    expect(composePlaceholder(0, undefined, true)).toBe("Read-only — group id unknown");
  });
});

test("the deployed QML module agrees with window-keys.ts", async () => {
  const runtime = await import("./WindowKeys.mjs");
  const cases: Array<[number, string, number]> = [
    [K.n, "n", 0], [K.n, "", CTRL], [K.u, "\u0015", CTRL], [K.slash, "/", 0], [K.slash, "", SHIFT], [K.a, "a", ALT],
    [K.space, " ", 0], [K.question, "?", SHIFT], [K.five, "5", KEYPAD], [K.a, "é", 0],
  ];
  for (const [key, text, mods] of cases) expect(runtime.windowListKey(key, text, mods)).toEqual(windowListKey(key, text, mods));
  for (const args of [[0, true, true], [0, true, false], [2, true, true], [0, false, false]] as const)
    expect(runtime.composePlaceholder(...args)).toBe(composePlaceholder(...args));
});
