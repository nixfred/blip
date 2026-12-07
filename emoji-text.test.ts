import { describe, expect, test } from "bun:test";
import { EMOJI_CATALOGUE } from "./emoji-catalogue";
import { JUMBO_MAX, emojiEnd, emojiHtml, jumboEmoji } from "./emoji-text";
import { escapeHtml, linkify } from "./thread";

const VS16 = "️";
const span = (s: string, px = 14) => `<span style="font-size:${px}px">${s}</span>`;
const pre = (s: string) => `<span style="white-space:pre-wrap">${s}</span>`;

describe("what is one emoji", () => {
  test("every emoji in the catalogue is exactly one, alone and in a row", () => {
    const wrong = EMOJI_CATALOGUE.filter(([g]) => emojiEnd(g, 0) !== g.length || jumboEmoji(g) !== 1);
    expect(wrong.map(([g, name]) => `${g} ${name}`)).toEqual([]);
    for (let i = 0; i + 3 <= EMOJI_CATALOGUE.length; i += 97) {
      const three = EMOJI_CATALOGUE.slice(i, i + 3).map(([g]) => g).join("");
      expect(jumboEmoji(three)).toBe(3);
    }
  });

  test("a joined sequence without its U+FE0F is still one", () => {
    const joined = EMOJI_CATALOGUE.map(([g]) => g).filter((g) => g.includes("‍") && g.includes(VS16));
    expect(joined.length).toBeGreaterThan(200);
    // keep the first selector when the sequence BEGINS with a text-default character
    const bare = joined.map((g) => g.slice(0, 2) + g.slice(2).split(VS16).join(""));
    expect(bare.filter((g) => jumboEmoji(g) !== 1)).toEqual([]);
  });

  test("flags, keycaps, skin tones, families and subdivision flags are one each", () => {
    for (const one of ["🇺🇸", "1️⃣", "#⃣", "👍🏽", "✌🏻", "👨‍👩‍👧‍👦", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "🏳️‍🌈", "❤️‍🔥", "🐈‍⬛"]) {
      expect([one, jumboEmoji(one)]).toEqual([one, 1]);
    }
    expect(jumboEmoji("🇺🇸🇨🇦🇲🇽")).toBe(3);
  });

  test("an emoji newer than the catalogue still counts", () => {
    expect(jumboEmoji(String.fromCodePoint(0x1fafe))).toBe(1);
    expect(jumboEmoji("😀‍" + String.fromCodePoint(0x1fafe))).toBe(1);
  });

  test("characters that are text unless asked otherwise stay text", () => {
    for (const text of ["©", "®", "™", "↔", "▶", "♠", "✔", "❤", "☺", "‼"]) {
      expect([text, jumboEmoji(text)]).toEqual([text, 0]);
      expect([text, jumboEmoji(text + VS16)]).toEqual([text, 1]);
      expect(emojiHtml("a " + text + " b", "", 14)).toBe("");
    }
    expect(jumboEmoji("☺︎")).toBe(0);            // the text glyph, asked for by name
    expect(jumboEmoji("😀︎")).toBe(0);
  });

  test("digits, a lone flag letter and a dangling joiner are not emoji", () => {
    for (const text of ["1", "#", "*", "123", "10:30", "🇺", "😀‍", "‍😀", "⃣", VS16]) {
      expect([text, jumboEmoji(text)]).toEqual([text, 0]);
    }
    expect(emojiEnd("1", 0)).toBe(0);
    expect(emojiEnd("", 0)).toBe(0);
    expect(emojiEnd("😀", 5)).toBe(5);
    expect(emojiEnd("a😀b", 1)).toBe(3);
  });
});

describe("the message that is only emoji", () => {
  test("one to three and nothing else", () => {
    expect(JUMBO_MAX).toBe(3);
    expect(jumboEmoji("🥹")).toBe(1);
    expect(jumboEmoji("🥹😂")).toBe(2);
    expect(jumboEmoji("🥹😂🎉")).toBe(3);
    expect(jumboEmoji("🥹😂🎉👍")).toBe(0);
    expect(jumboEmoji("  🥹\n")).toBe(1);
  });

  test("anything else in it makes it ordinary text", () => {
    for (const text of ["", "   ", "ok", "ok 🥹", "🥹 ok", "🥹.", "🥹 😂", "🥹\n😂", "haha 😂😂😂", "🥹​"]) {
      expect([text, jumboEmoji(text)]).toEqual([text, 0]);
    }
    expect(jumboEmoji("👨‍👩‍👧‍👦".repeat(9))).toBe(0);
    expect(jumboEmoji(undefined as unknown as string)).toBe(0);
  });
});

describe("emoji drawn larger than the words", () => {
  test("a message without emoji keeps its plain path", () => {
    for (const text of ["", "haha, ok", "10:30 at #3 * 2", "price ≤ 5 € — très bien", "日本語"]) {
      expect(emojiHtml(text, "", 14)).toBe("");
    }
    expect(emojiHtml("see https://example.com", linkify("see https://example.com"), 14)).toBe("");
  });

  test("each run of emoji gets the size, the words do not", () => {
    expect(emojiHtml("😥 face", "", 14)).toBe(pre(span("😥") + " face"));
    expect(emojiHtml("on my way 🎉🎉 see you 👍", "", 15)).toBe(pre("on my way " + span("🎉🎉", 15) + " see you " + span("👍", 15)));
    expect(emojiHtml("a 🇺🇸1️⃣👨‍👩‍👧‍👦 b", "", 14)).toBe(pre("a " + span("🇺🇸1️⃣👨‍👩‍👧‍👦") + " b"));
    expect(emojiHtml("🥹😂🎉👍", "", 14)).toBe(pre(span("🥹😂🎉👍")));
    expect(emojiHtml("room 1 😀 2", "", 14)).toBe(pre("room 1 " + span("😀") + " 2"));
  });

  test("spaces and line breaks survive", () => {
    expect(emojiHtml("a   b 😀\n  c", "", 14)).toBe(pre("a   b " + span("😀") + "<br>  c"));
  });

  test("nothing a sender types becomes a tag", () => {
    const nasty = `<img src=x onerror="a()"> & 'q' </span><a href="x">😀</a>`;
    const out = emojiHtml(nasty, "", 14);
    expect(out).toBe(pre(escapeHtml(nasty).replace("😀", span("😀"))));
    expect(out.replace(/<\/?span[^>]*>/g, "")).not.toMatch(/[<>]/);
    expect(out.split("<span").length).toBe(out.split("</span>").length);
  });

  test("a linked message keeps its tags and its address", () => {
    const text = "look 😀 https://example.com/a?b=1&c=😀 & more 🎉";
    const html = linkify(text);
    const out = emojiHtml(text, html, 14);
    expect(out).toBe(
      "look " + span("😀") + ' <a href="https://example.com/a?b=1&amp;c=😀">https://example.com/a?b=1&amp;c=' + span("😀") + "</a> &amp; more " + span("🎉"),
    );
    expect(out.replace(/<span style="font-size:14px">|<\/span>/g, "")).toBe(html);
  });

  test("a size that is not a size draws nothing new", () => {
    for (const px of [0, -3, NaN, 9999, Infinity, "big" as unknown as number, undefined as unknown as number]) {
      expect(emojiHtml("a 😀", "", px)).toBe("");
    }
    expect(emojiHtml("a 😀", "", 14.4)).toBe(pre("a " + span("😀")));
  });
});

test("the deployed QML module agrees with emoji-text.ts", async () => {
  const runtime = await import("./EmojiText.mjs");
  const samples = ["", "ok", "🥹", "🥹😂🎉", "🥹😂🎉👍", "a 😀 b", "☺", "☺️", "1️⃣", "🇺🇸", "<b>😀</b> & x\ny", "👨‍👩‍👧‍👦 home"];
  for (const s of samples) {
    expect(runtime.jumboEmoji(s)).toBe(jumboEmoji(s));
    expect(runtime.emojiHtml(s, "", 14)).toBe(emojiHtml(s, "", 14));
    expect(runtime.emojiHtml(s, linkify(s + " https://example.com"), 14)).toBe(emojiHtml(s, linkify(s + " https://example.com"), 14));
  }
  expect(runtime.JUMBO_MAX).toBe(JUMBO_MAX);
});
