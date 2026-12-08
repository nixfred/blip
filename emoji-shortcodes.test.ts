import { describe, expect, test } from "bun:test";
import { EMOJI_CATALOGUE } from "./emoji-catalogue";
import { EMOJI_SHORTCODES } from "./emoji-shortcode-data";
import {
  SHORTCODE_LIMIT, colonAsksForEmoji, nameCode, searchShortcodes, shortcodeCompletion, shortcodeEmoji, shortcodeSuggest, shortcodeToken,
} from "./emoji-shortcodes";

const emoji = (query: string) => searchShortcodes(query).map((c) => c.emoji);
/** Type `typed` at the end of `before`, one key at a time, as the composer sees it. */
function typeInto(before: string, typed: string): string {
  let text = before;
  for (const ch of typed) {
    const next = text + ch;
    const edit = shortcodeCompletion(text, next, next.length);
    text = edit ? next.slice(0, edit.start) + edit.emoji + next.slice(edit.end) : next;
  }
  return text;
}

describe("the shortcode table", () => {
  test("every row is a catalogue emoji with unique, well-formed codes", () => {
    const glyphs = new Set(EMOJI_CATALOGUE.map((r) => r[0]));
    const seen = new Set<string>();
    expect(EMOJI_SHORTCODES.length).toBeGreaterThan(1800);
    for (const [glyph, codes] of EMOJI_SHORTCODES) {
      expect(glyphs.has(glyph)).toBe(true);
      for (const code of codes.split(" ")) {
        expect(code).toMatch(/^[a-z0-9_+\-]{1,64}$/);
        expect(seen.has(code)).toBe(false);
        seen.add(code);
      }
    }
  });

  test("Slack's names resolve, in either case", () => {
    expect(shortcodeEmoji("smile")).toBe("😄");
    expect(shortcodeEmoji("joy")).toBe("😂");
    expect(shortcodeEmoji("tada")).toBe("🎉");
    expect(shortcodeEmoji("+1")).toBe("👍");
    expect(shortcodeEmoji("thumbsup")).toBe("👍");
    expect(shortcodeEmoji("-1")).toBe("👎");
    expect(shortcodeEmoji("heart")).toBe("❤️");
    expect(shortcodeEmoji("100")).toBe("💯");
    expect(shortcodeEmoji("flag-us")).toBe("🇺🇸");
    expect(shortcodeEmoji("FIRE")).toBe("🔥");
    expect(shortcodeEmoji("nosuchemoji")).toBe("");
    expect(shortcodeEmoji("")).toBe("");
    // the lookup is a plain object: what every object inherits is not a code
    for (const word of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) expect(shortcodeEmoji(word)).toBe("");
  });

  test("an emoji Slack does not name is reached by its Unicode name; Slack wins a clash", () => {
    expect(nameCode("flag: Côte d’Ivoire")).toBe("flag_cote_divoire");
    expect(nameCode("Japanese “here” button")).toBe("japanese_here_button");
    expect(nameCode("flag: São Tomé & Príncipe")).toBe("flag_sao_tome_and_principe");
    expect(shortcodeEmoji("thumbs_up_medium_skin_tone")).toBe("👍🏽");
    expect(shortcodeEmoji("grinning_face_with_smiling_eyes")).toBe("😄");
    // Unicode's "cat" is 🐈; Slack's :cat: is the cat face
    expect(shortcodeEmoji("cat")).toBe("🐱");
    // every catalogue emoji has at least one code that finds it
    for (const row of EMOJI_CATALOGUE) expect(nameCode(row[1]).length).toBeGreaterThan(0);
  });
});

describe("the name being typed", () => {
  test("a colon and a name at the caret", () => {
    expect(shortcodeToken(":smi", 4)).toEqual({ start: 0, end: 4, query: "smi" });
    expect(shortcodeToken("on my way :Smi", 14)).toEqual({ start: 10, end: 14, query: "smi" });
    expect(shortcodeToken("line\n:tada", 10)).toEqual({ start: 5, end: 10, query: "tada" });
    expect(shortcodeToken("(:wave", 6)).toEqual({ start: 1, end: 6, query: "wave" });
    expect(shortcodeToken("nice :+1", 8)).toEqual({ start: 5, end: 8, query: "+1" });
    expect(shortcodeToken(":s", 2)).toEqual({ start: 0, end: 2, query: "s" });
  });

  test("right after an emoji or CJK text, which have no space to give", () => {
    expect(shortcodeToken("😄:tada", 7)).toEqual({ start: 2, end: 7, query: "tada" });
    expect(shortcodeToken("你好:smile", 8)).toEqual({ start: 2, end: 8, query: "smile" });
  });

  test("a closing colon already after the caret is replaced with the name", () => {
    expect(shortcodeToken("a :smile: b", 8)).toEqual({ start: 2, end: 9, query: "smile" });
  });

  test("colons that belong to something else are not names", () => {
    for (const text of ["10:30", "see https://ex", "std::map", "note:this", '{"ok":true', "é:fire", "::fire", "a ::fire",
      "ok :-D", ":-)", "at :-d", "no : smile", "", "smile"]) {
      expect(shortcodeToken(text, text.length)).toBeNull();
    }
  });

  test("a colon with nothing after it yet is a name too, the empty one", () => {
    expect(shortcodeToken(":", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(shortcodeToken("hi :", 4)).toEqual({ start: 3, end: 4, query: "" });
    expect(shortcodeToken("(:", 2)).toEqual({ start: 1, end: 2, query: "" });
    expect(shortcodeToken("😄:", 3)).toEqual({ start: 2, end: 3, query: "" });
    // a closing colon already there goes with it
    expect(shortcodeToken("::", 1)).toEqual({ start: 0, end: 2, query: "" });
    // the same colons that open no name open no empty one
    for (const text of ["10:", "see https:", "note:", "std::", "a::", '{"ok":', "é:"]) expect(shortcodeToken(text, text.length)).toBeNull();
    // and the caret has to be right behind it, with no word following
    expect(shortcodeToken(": ", 2)).toBeNull();
    expect(shortcodeToken(":smile", 1)).toBeNull();
    expect(shortcodeToken("ok :)", 5)).toBeNull();
  });

  test("only at the END of the name: a caret inside a word completes nothing", () => {
    expect(shortcodeToken(":smile", 3)).toBeNull();
    expect(shortcodeToken("hi :smile there", 9)).toEqual({ start: 3, end: 9, query: "smile" });
    expect(shortcodeToken("hi :smile there", 99)).toBeNull();
    expect(shortcodeToken(":smile", -5)).toBeNull();
  });
});

describe("what a name offers", () => {
  test("the exact Slack name is first, then names that start with it, shortest first", () => {
    expect(emoji("smile")[0]).toBe("😄");
    expect(searchShortcodes("smile")[0]).toEqual({ emoji: "😄", name: "grinning face with smiling eyes", kind: "emoji:😄", code: "smile" });
    expect(searchShortcodes("smi").slice(0, 3).map((c) => c.code)).toEqual(["smile", "smirk", "smiley"]);
    expect(searchShortcodes("fir")[0]!.code).toBe("fire");
    expect(searchShortcodes("thu")[0]!.code).toBe("thumbsup");
    expect(emoji("+1")).toEqual(["👍"]);
    expect(emoji("-1")).toEqual(["👎"]);
    expect(emoji("100")).toEqual(["💯"]);
  });

  test("Slack's :cat: leads, Unicode's cat follows", () => {
    expect(emoji("cat").slice(0, 2)).toEqual(["🐱", "🐈"]);
  });

  test("a later word and the middle of a name match too, after the prefixes", () => {
    const codes = searchShortcodes("cake").map((c) => c.code);
    expect(codes[0]).toBe("cake");
    expect(codes).toContain("moon_cake");
    expect(codes).toContain("pancakes");
    expect(codes.indexOf("moon_cake")).toBeLessThan(codes.indexOf("pancakes"));
    // two letters are too few to match the middle of a name
    expect(searchShortcodes("xi")).toEqual([]);
    expect(searchShortcodes("taxi")[0]!.emoji).toBe("🚕");
  });

  test("skin tones are offered after every other match", () => {
    const hits = searchShortcodes("thumbs");
    expect(hits.slice(0, 2).map((c) => c.emoji)).toEqual(["👍", "👎"]);
    const firstTone = hits.findIndex((c) => c.name.includes("skin tone"));
    expect(firstTone).toBeGreaterThan(1);
    expect(hits.slice(firstTone).every((c) => c.name.includes("skin tone"))).toBe(true);
    expect(hits.slice(firstTone, firstTone + 5).map((c) => c.emoji)).toEqual(["👍🏻", "👍🏼", "👍🏽", "👍🏾", "👍🏿"]);
  });

  test("a digit only matches from the start: a time never offers the clocks", () => {
    expect(searchShortcodes("30")).toEqual([]);
    expect(searchShortcodes("12")[0]!.code).toBe("1234");
    expect(searchShortcodes("clock130")[0]!.emoji).toBe("🕜");
  });

  test("bounded, and nothing for what is not a name", () => {
    expect(searchShortcodes("fl").length).toBe(SHORTCODE_LIMIT);
    expect(searchShortcodes("fl", 5).length).toBe(5);
    for (const q of ["", "-d", "_x", "a b", "a;b", "zzzzqq"]) expect(searchShortcodes(q)).toEqual([]);
  });

  test("the colon alone offers every emoji, as the picker lists them", () => {
    const s = shortcodeSuggest("hi :", 4)!;
    expect([s.start, s.end, s.query]).toEqual([3, 4, ""]);
    expect(s.choices.length).toBe(EMOJI_CATALOGUE.length);
    expect(s.choices.map((c) => c.emoji)).toEqual(EMOJI_CATALOGUE.map((r) => r[0]));
    expect(s.choices[0]).toEqual({ emoji: "😀", name: "grinning face", kind: "emoji:😀", code: "grinning" });
    // each can be typed by the name it shows
    for (const c of [s.choices[0]!, s.choices[500]!, s.choices[s.choices.length - 1]!]) expect(shortcodeEmoji(c.code)).not.toBe("");
    expect(s.choices.every((c) => c.code !== "")).toBe(true);
  });

  test("only a colon just typed, or a name deleted back to it, asks for the list", () => {
    // typed
    expect(colonAsksForEmoji("hi ", "hi :", 4)).toBe(true);
    expect(colonAsksForEmoji("", ":", 1)).toBe(true);
    expect(colonAsksForEmoji("(", "(:", 2)).toBe(true);
    expect(colonAsksForEmoji("a  b", "a : b", 3)).toBe(true);           // in the middle of a draft
    // its only letter deleted
    expect(colonAsksForEmoji("hi :s", "hi :", 4)).toBe(true);
    expect(colonAsksForEmoji(":D", ":", 1)).toBe(true);
    // a colon that opens no name
    for (const [b, t] of [["10", "10:"], ["note", "note:"], ["std:", "std::"], ["é", "é:"]]) expect(colonAsksForEmoji(b!, t!, t!.length)).toBe(false);
    // deleted back to, from something that was never a name
    expect(colonAsksForEmoji("so :)", "so :", 4)).toBe(false);
    expect(colonAsksForEmoji("so : ", "so :", 4)).toBe(false);
    expect(colonAsksForEmoji("so :é", "so :", 4)).toBe(false);
    expect(colonAsksForEmoji("so :😀", "so :", 4)).toBe(false);
    // the caret arriving at one that was already there, and text that came whole
    expect(colonAsksForEmoji("a : b", "a : b", 3)).toBe(false);
    expect(colonAsksForEmoji("", "see you :", 9)).toBe(false);
    expect(colonAsksForEmoji("a : b", "a : bc", 3)).toBe(false);        // typed elsewhere, the caret parked at the colon
    expect(colonAsksForEmoji("a :smile b", "a : b", 3)).toBe(false);    // a whole name cut away
    // a name with letters is not this question
    expect(colonAsksForEmoji("hi :", "hi :s", 5)).toBe(false);
    expect(colonAsksForEmoji("hi :sm", "hi :s", 5)).toBe(false);
    expect(colonAsksForEmoji(null as unknown as string, undefined as unknown as string, 0)).toBe(false);
  });

  test("a letter narrows it, and a name nothing matches offers nothing", () => {
    const one = shortcodeSuggest(":s", 2)!;
    expect(one.query).toBe("s");
    expect(one.choices.length).toBe(SHORTCODE_LIMIT);
    expect(one.choices.every((c) => c.code[0] === "s" || c.code.indexOf("_s") > 0 || c.code.indexOf("-s") > 0)).toBe(true);
    expect(shortcodeSuggest("hi :zzzzqq", 10)).toBeNull();
    expect(shortcodeSuggest("see you at :30", 14)).toBeNull();
    expect(shortcodeSuggest("it's 10:30", 10)).toBeNull();
    const s = shortcodeSuggest("hi :smi", 7)!;
    expect([s.start, s.end, s.query]).toEqual([3, 7, "smi"]);
    expect(s.choices[0]!.code).toBe("smile");
  });
});

describe("the closing colon", () => {
  test("an exact name becomes its emoji as the colon is typed", () => {
    expect(typeInto("", ":smile:")).toBe("😄");
    expect(typeInto("on my way ", ":tada: see you")).toBe("on my way 🎉 see you");
    expect(typeInto("", ":+1::tada:")).toBe("👍🎉");
    expect(typeInto("", ":Smile:")).toBe("😄");
    expect(typeInto("", "(:wave:)")).toBe("(👋)");
    expect(shortcodeCompletion("hi :smile", "hi :smile:", 10)).toEqual({ start: 3, end: 10, emoji: "😄" });
  });

  test("typed in the middle of a draft, the text after it stays", () => {
    expect(shortcodeCompletion("a :fire b", "a :fire: b", 8)).toEqual({ start: 2, end: 8, emoji: "🔥" });
  });

  test("an unknown name, a time and a url are left exactly as typed", () => {
    for (const typed of [":nosuchemoji:", "10:30:", "at 10:30:45", "https://example.com:8080:", "std::map:", ":-):", "a::", ": :", "::"]) {
      expect(typeInto("", typed)).toBe(typed);
    }
  });

  test("only the colon keystroke converts: a paste, a restored draft and an undo do not", () => {
    expect(shortcodeCompletion("", ":smile:", 7)).toBeNull();
    expect(shortcodeCompletion("😄", ":smile:", 7)).toBeNull();
    expect(shortcodeCompletion(":smile:", ":smile:", 7)).toBeNull();
    // one character longer, but the new character is not the colon at the caret
    expect(shortcodeCompletion(":smile:", "x:smile:", 8)).toBeNull();
    expect(shortcodeCompletion(":smile", ":smile:", 3)).toBeNull();
    expect(shortcodeCompletion(":smile", ":smile:", 99)).toBeNull();
  });
});

test("the deployed QML module agrees with emoji-shortcodes.ts", async () => {
  const runtime = await import("./EmojiPicker.mjs");
  for (const q of ["smi", "cat", "+1", "thumbs", "30", "fl"]) expect(runtime.searchShortcodes(q)).toEqual(searchShortcodes(q));
  expect(runtime.shortcodeSuggest("hi :smi", 7)).toEqual(shortcodeSuggest("hi :smi", 7));
  expect(runtime.shortcodeToken("😄:tada", 7)).toEqual(shortcodeToken("😄:tada", 7));
  expect(runtime.shortcodeCompletion("hi :smile", "hi :smile:", 10)).toEqual(shortcodeCompletion("hi :smile", "hi :smile:", 10));
  expect(runtime.shortcodeEmoji("tada")).toBe("🎉");
  expect(runtime.searchReactionEmoji("rocket").map((x: { emoji: string }) => x.emoji)).toContain("🚀");
});
