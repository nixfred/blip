import { describe, expect, test } from "bun:test";
import { EMOJI_CATALOGUE } from "./emoji-catalogue";
import { JUMBO_MAX, emojiEnd, emojiHtml, emojiRuns, jumboEmoji, sizeAll, sizeEdits } from "./emoji-text";
import { escapeHtml, linkify } from "./thread";

const VS16 = "\ufe0f";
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
    const joined = EMOJI_CATALOGUE.map(([g]) => g).filter((g) => g.includes("\u200d") && g.includes(VS16));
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
    expect(jumboEmoji("😀\u200d" + String.fromCodePoint(0x1fafe))).toBe(1);
  });

  test("characters that are text unless asked otherwise stay text", () => {
    for (const text of ["©", "®", "™", "↔", "▶", "♠", "✔", "❤", "☺", "‼"]) {
      expect([text, jumboEmoji(text)]).toEqual([text, 0]);
      expect([text, jumboEmoji(text + VS16)]).toEqual([text, 1]);
      expect(emojiHtml("a " + text + " b", "", 14)).toBe("");
    }
    expect(jumboEmoji("☺\ufe0e")).toBe(0);            // the text glyph, asked for by name
    expect(jumboEmoji("😀\ufe0e")).toBe(0);
  });

  test("digits, a lone flag letter and a dangling joiner are not emoji", () => {
    for (const text of ["1", "#", "*", "123", "10:30", "🇺", "😀\u200d", "\u200d😀", "\u20e3", VS16]) {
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
    for (const text of ["", "   ", "ok", "ok 🥹", "🥹 ok", "🥹.", "🥹 😂", "🥹\n😂", "haha 😂😂😂", "🥹\u200b"]) {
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

describe("emoji sized in the draft", () => {
  const none = { big: [], plain: [], settled: -1 };
  /** `put` typed or pasted at the caret `at`. */
  const typed = (prev: string, at: number, put: string, sized = true, settled = -1) =>
    sizeEdits(prev, prev.slice(0, at) + put + prev.slice(at), sized, false, at, at, at + put.length, settled);
  /** `put` typed or pasted over the selection [from, to). */
  const over = (prev: string, from: number, to: number, put: string, sized = true) =>
    sizeEdits(prev, prev.slice(0, from) + put + prev.slice(to), sized, false, from, to, from + put.length);
  /** Backspace from the caret `at`, n code units. */
  const back = (prev: string, at: number, n: number, sized = true) =>
    sizeEdits(prev, prev.slice(0, at - n) + prev.slice(at), sized, false, at, at, at - n);

  test("the runs of emoji in a text", () => {
    expect(emojiRuns("")).toEqual([]);
    expect(emojiRuns("no emoji at 10:30")).toEqual([]);
    expect(emojiRuns("a😀🎉b👍")).toEqual([1, 5, 6, 8]);
    expect(emojiRuns("1️⃣x 🇺🇸")).toEqual([0, 3, 5, 9]);
  });

  test("a draft that arrives whole has its emoji sized", () => {
    expect(sizeEdits("", "hi 😀 x 🎉🎉", false, true)).toEqual({ big: [3, 5, 8, 12], plain: [], settled: -1 });
    expect(sizeEdits("", "plain words", false, true)).toEqual(none);
  });

  test("...and its words too, once the field has held an emoji: it arrives in the size the caret carried", () => {
    expect(sizeEdits("old 😀", "plain words", true, true)).toEqual({ big: [], plain: [0, 11], settled: -1 });
    expect(sizeEdits("old 😀", "hi 😀 x 🎉🎉", true, true)).toEqual({ big: [3, 5, 8, 12], plain: [0, 3, 5, 8], settled: -1 });
    expect(sizeEdits("old 😀", "😀 x", true, true)).toEqual({ big: [0, 2], plain: [2, 4], settled: -1 });
    expect(sizeEdits("old 😀", "", true, true)).toEqual(none);
    // the same text assigned again still arrives in one size
    expect(sizeEdits("a 😀", "a 😀", true, true)).toEqual({ big: [2, 4], plain: [0, 2], settled: -1 });
  });

  test("a draft that never held an emoji costs nothing", () => {
    expect(typed("hell", 4, "o", false)).toEqual(none);
    expect(typed("", 0, "h", false)).toEqual(none);
    expect(back("a b", 3, 2, false)).toEqual(none);
    expect(over("hello", 0, 5, "x", false)).toEqual(none);
    expect(sizeEdits("hello", "jello", false, false)).toEqual(none);
  });

  test("an emoji that arrives is sized, by key, picker or :name:", () => {
    expect(typed("hi ", 3, "😀", false)).toEqual({ big: [3, 5], plain: [], settled: 5 });
    expect(typed("😀", 2, "🎉")).toEqual({ big: [2, 4], plain: [], settled: 4 });
    expect(typed("x", 1, "a😀b")).toEqual({ big: [2, 4], plain: [1, 2, 4, 5], settled: 5 });
    // :tada: is the name removed (a Backspace as far as the text goes), then the emoji put in
    expect(back("on :tada", 8, 5, false)).toEqual(none);
    expect(typed("on ", 3, "🎉", false)).toEqual({ big: [3, 5], plain: [], settled: 5 });
  });

  test("the word after an emoji goes back to the size of words, and typing on from there is free", () => {
    const first = typed("hi 😀", 5, "x", true, 5);
    expect(first).toEqual({ big: [], plain: [5, 6], settled: 6 });           // behind an emoji: it arrived large
    expect(typed("hi 😀x", 6, "y", true, first.settled)).toEqual({ big: [], plain: [], settled: 7 });
    expect(typed("hi 😀xy", 7, "😁", true, 7)).toEqual({ big: [7, 9], plain: [], settled: 9 });
    expect(typed("hi 😀 there", 11, "!", true, 11)).toEqual({ big: [], plain: [], settled: 12 });
  });

  test("anywhere the caret may carry another size, the new text is set", () => {
    // the caret came from somewhere else: after a Backspace it still carries the size of what it deleted
    expect(typed("hi 😀 there", 11, "!", true, -1)).toEqual({ big: [], plain: [11, 12], settled: 12 });
    expect(typed("hi 😀 there", 11, "!", true, 3)).toEqual({ big: [], plain: [11, 12], settled: 12 });
    // the start of a line takes after what follows it
    expect(typed("😀", 0, "a", true, 0)).toEqual({ big: [], plain: [0, 1], settled: 1 });
    expect(typed("😀\n", 3, "a", true, 3)).toEqual({ big: [], plain: [3, 4], settled: 4 });
    expect(typed("", 0, "a", true, 0)).toEqual({ big: [], plain: [0, 1], settled: 1 });   // an emptied draft
  });

  test("the caret says where, when the text alone cannot", () => {
    // an "a" typed between the emoji and an "a" arrives large; one typed after that "a" does not
    expect(typed("😀aa", 2, "a", true, 2)).toEqual({ big: [], plain: [2, 3], settled: 3 });
    expect(typed("😀aa", 4, "a", true, 4)).toEqual({ big: [], plain: [], settled: 5 });
  });

  test("text over a selection is set one character at a time", () => {
    expect(over("ok 😀", 0, 5, "o")).toEqual({ big: [], plain: [0, 1], settled: -1 });
    expect(over("ok 😀 yes", 0, 5, "a😁b")).toEqual({ big: [1, 3], plain: [0, 1, 3, 4], settled: -1 });
    expect(over("x😀y", 1, 3, "")).toEqual(none);                             // cut, or Backspace over it
    // Blip's paste inserts at the caret and leaves the selection standing: old and new text in one zone
    expect(sizeEdits("ab😀", "abZZ😀", true, false, 0, 2, 4)).toEqual({ big: [], plain: [0, 1, 1, 2, 2, 3, 3, 4], settled: -1 });
  });

  test("text that stops or starts being an emoji changes size with it", () => {
    expect(back("a❤️", 3, 1)).toEqual({ big: [], plain: [1, 2], settled: -1 });          // the selector was deleted
    expect(typed("a❤", 2, "\ufe0f", false)).toEqual({ big: [1, 2, 2, 3], plain: [], settled: 3 });   // ...or added: old and new apart
    expect(back("a😀b", 3, 2)).toEqual(none);
    expect(back("🇺🇸🇺🇸", 2, 2)).toEqual({ big: [], plain: [4, 6], settled: -1 });         // the flags pair up again
  });

  test("an edit that cannot be placed sets every character", () => {
    expect(sizeEdits("hi 😀x", "hi 😀xy", true, false)).toEqual({ big: [3, 5], plain: [0, 1, 1, 2, 2, 3, 5, 6, 6, 7], settled: -1 });
    expect(sizeEdits("😀", "😁", true, false, 0, 0, 0)).toEqual({ big: [0, 2], plain: [], settled: -1 });   // never half of a pair
    expect(sizeEdits("ab", "a😀", false, false, 9, 9, 9)).toEqual({ big: [1, 3], plain: [], settled: -1 });
    // a selection that only fits by cutting an emoji in half places nothing
    expect(sizeEdits("a🎉", "a🎉🎉", true, false, 1, 2, 0)).toEqual({ big: [1, 3, 3, 5], plain: [0, 1], settled: -1 });
    // nor does a caret that neither stayed (Delete) nor moved by what went (Backspace): which heart is left?
    expect(sizeEdits("❤️❤", "❤", true, false, 1, 1, 0)).toEqual({ big: [], plain: [0, 1], settled: -1 });
    // placed, the answer is exact: Backspace from the end leaves the heart that WAS an emoji, Delete from
    // the start leaves the one that never was
    expect(sizeEdits("❤️❤", "❤", true, false, 3, 3, 1)).toEqual({ big: [], plain: [0, 1], settled: -1 });
    expect(sizeEdits("❤️❤", "❤", true, false, 0, 0, 0)).toEqual(none);
    expect(sizeAll("a😀", true)).toEqual({ big: [1, 3], plain: [0, 1], settled: -1 });
    expect(sizeAll("a😀", false)).toEqual({ big: [1, 3], plain: [], settled: -1 });
    expect(sizeAll("words", false)).toEqual(none);
  });

  // The whole point of sizeEdits, checked against what Qt was measured to do.
  // Every character carries a size. The caret carries one too: new text takes
  // it. It follows the character before the caret after a move or after typing,
  // takes after the next character at the start of a line, and after a deletion
  // or over a selection it may be either, and a text assigned whole takes it
  // throughout. A size reaches a stretch only when the
  // stretch's LAST character lacks it. After any edit and its answer, the emoji
  // and only the emoji must be large.
  test("after any run of edits exactly the emoji are large", () => {
    const pieces = ["a", "b", " ", "\n", "😀", "🎉", "❤️", "❤", "👍🏽", "1️⃣", "🇺🇸", "\ufe0f", ":"];
    let seed = 20261207;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const boundary = (s: string, i: number) => (i > 0 && i < s.length && s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff ? i - 1 : i);
    const kinds = [0, 0, 0, 0, 0, 0];
    let free = 0;
    let assigned = 0;
    for (let round = 0; round < 500; round++) {
      let text = "";
      let big: boolean[] = [];
      let sized = false;
      let settled = -1;
      let caret = 0;
      let carried: boolean | null = null;          // null: follows the text around the caret
      for (let step = 0; step < 40; step++) {
        const either = () => sized && rnd(2) === 0;
        const follow = (at: number) =>
          at > 0 && text[at - 1] !== "\n" ? big[at - 1]! : at < text.length && text[at] !== "\n" ? big[at]! : either();
        const some = () => pieces[rnd(pieces.length)]! + (rnd(4) === 0 ? pieces[rnd(pieces.length)]! : "");
        const kind = rnd(11);
        let at = caret;
        let cut = 0;
        let put = "";
        let size = false;
        let sel: [number, number, number];
        if (kind === 10) {                          // assigned whole: one size throughout, the one the caret carried
          let whole = "";
          for (let n = rnd(6); n > 0; n--) whole += some();
          const size = carried === null ? follow(caret) : carried;
          const sizes: boolean[] = new Array(whole.length).fill(size);
          const answer = sizeEdits(text, whole, sized, true, caret, caret, 0, settled);
          const set = (ranges: number[], value: boolean) => {
            for (let r = 0; r < ranges.length; r += 2) if (sizes[ranges[r + 1]! - 1] !== value) sizes.fill(value, ranges[r]!, ranges[r + 1]!);
          };
          set(answer.plain, false);
          set(answer.big, true);
          const runs = emojiRuns(whole);
          const want: boolean[] = new Array(whole.length).fill(false);
          for (let r = 0; r < runs.length; r += 2) want.fill(true, runs[r]!, runs[r + 1]!);
          if (sizes.join() !== want.join()) throw new Error(`round ${round} step ${step} assigned ${JSON.stringify(whole)} carried ${size}: ${sizes.map(Number).join("")} want ${want.map(Number).join("")} answer ${JSON.stringify(answer)}`);
          if (answer.big.length > 0) sized = true;
          settled = answer.settled;
          text = whole;
          big = sizes;
          caret = boundary(text, rnd(text.length + 1));
          carried = answer.big.length + answer.plain.length > 0 ? null : size;
          assigned++;
          continue;
        }
        if (kind < 5) {                             // typed or pasted at the caret, which half the time has not moved
          if (rnd(2) === 0) { at = boundary(text, rnd(text.length + 1)); carried = null; }
          put = some();
          size = carried === null ? follow(at) : carried;
          sel = [at, at, at + put.length];
          kinds[0]++;
        } else {
          at = boundary(text, rnd(text.length + 1));
          cut = boundary(text, Math.min(text.length, at + 1 + rnd(5))) - at;
          if (cut === 0 && kind !== 9) continue;    // nothing there to select or delete
          if (kind === 5) {                         // typed or pasted over a selection
            put = some(); size = either(); sel = [at, at + cut, at + put.length]; kinds[1]++;
          } else if (kind === 6) {                  // a selection deleted
            sel = [at, at + cut, at]; kinds[2]++;
          } else if (kind === 7) {                  // Backspace, or Delete (the caret stays)
            sel = rnd(2) === 0 ? [at + cut, at + cut, at] : [at, at, at]; kinds[3]++;
          } else if (kind === 8) {                  // pasted at the caret with the selection left standing
            const front = rnd(2) === 0;
            put = some(); size = either();
            sel = [at, at + cut, (front ? at : at + cut) + put.length];
            at = front ? at : at + cut; cut = 0; kinds[4]++;
          } else {                                  // an edit with no selection on record
            put = rnd(3) === 0 ? "" : some(); size = either();
            sel = [-1, -1, rnd(text.length + 1)]; kinds[5]++;
          }
        }
        const next = text.slice(0, at) + put + text.slice(at + cut);
        if (next === text) continue;
        const sizes = big.slice(0, at).concat(new Array(put.length).fill(size), big.slice(at + cut));
        const answer = sizeEdits(text, next, sized, false, sel[0], sel[1], sel[2], settled);
        const apply = (ranges: number[], value: boolean) => {
          for (let r = 0; r < ranges.length; r += 2) {
            expect(ranges[r + 1]!).toBeGreaterThan(ranges[r]!);
            if (sizes[ranges[r + 1]! - 1] !== value) sizes.fill(value, ranges[r]!, ranges[r + 1]!);
          }
        };
        apply(answer.plain, false);
        apply(answer.big, true);
        const touched = answer.big.length + answer.plain.length > 0;
        if (!touched && put !== "") free++;
        if (answer.big.length > 0) sized = true;
        settled = answer.settled;
        const runs = emojiRuns(next);
        const want: boolean[] = new Array(next.length).fill(false);
        for (let r = 0; r < runs.length; r += 2) want.fill(true, runs[r]!, runs[r + 1]!);
        if (sizes.join() !== want.join()) {
          throw new Error(`round ${round} step ${step} kind ${kind}: ${JSON.stringify(text)} -> ${JSON.stringify(next)} (sel ${sel}, settled in) sized ${sizes.map(Number).join("")} want ${want.map(Number).join("")} answer ${JSON.stringify(answer)}`);
        }
        text = next;
        big = sizes;
        // The caret ends where the edit left it. A selection made and dropped to set a size makes it
        // follow the text again; otherwise it carries the size of what was put in, or after a deletion
        // (and after an edit nothing reported) possibly either.
        caret = kind === 9 ? boundary(text, rnd(text.length + 1)) : sel[2];
        carried = touched ? null : put !== "" && kind !== 9 ? size : either();
      }
    }
    for (const n of kinds) expect(n).toBeGreaterThan(500);
    expect(assigned).toBeGreaterThan(500);
    expect(free).toBeGreaterThan(500);             // typing on really is left alone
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
  expect(runtime.emojiRuns("a😀🎉b👍")).toEqual(emojiRuns("a😀🎉b👍"));
  expect(runtime.sizeEdits("hi 😀", "hi 😀x", true, false, 5, 5, 6, 5)).toEqual(sizeEdits("hi 😀", "hi 😀x", true, false, 5, 5, 6, 5));
  expect(runtime.sizeEdits("ok 😀", "o", true, false, 0, 5, 1)).toEqual(sizeEdits("ok 😀", "o", true, false, 0, 5, 1));
  expect(runtime.sizeEdits("", "a 😀", false, true)).toEqual(sizeEdits("", "a 😀", false, true));
  expect(runtime.sizeAll("a 😀", true)).toEqual(sizeAll("a 😀", true));
});
