// Which parts of a message are emoji, for the two sizes BlipView draws them at.
// Rebuild the QML module: bun build emoji-text.ts --target browser --format esm --outfile EmojiText.mjs
//
// An emoji comes out of the emoji font at the size of the words around it, which
// reads small: Messages draws one about 1.3 times its text, and a message that is
// nothing but one to three emoji three times as large and without a bubble. Qt has
// no size per glyph, so the view needs to know WHERE the emoji are. That is all
// this file decides. It walks code points by hand because QML's engine has neither
// Intl.Segmenter nor \p{...} in a regular expression.
//
// The three tables are Unicode Emoji 18.0, the version emoji-catalogue.ts was
// generated from; emoji-text.test.ts fails when a catalogue entry is not exactly
// one emoji here, so a new catalogue cannot drift away from them unnoticed.

/** Messages enlarges a message of up to this many emoji and nothing else. */
export const JUMBO_MAX = 3;

// Below U+10000, [first, last] pairs. Emoji whether or not U+FE0F follows.
const EMOJI_DEFAULT = [
  0x231a, 0x231b, 0x23e9, 0x23ec, 0x23f0, 0x23f0, 0x23f3, 0x23f3, 0x25fd, 0x25fe, 0x2614, 0x2615,
  0x2648, 0x2653, 0x267f, 0x267f, 0x2693, 0x2693, 0x26a1, 0x26a1, 0x26aa, 0x26ab, 0x26bd, 0x26be,
  0x26c4, 0x26c5, 0x26ce, 0x26ce, 0x26d4, 0x26d4, 0x26ea, 0x26ea, 0x26f2, 0x26f3, 0x26f5, 0x26f5,
  0x26fa, 0x26fa, 0x26fd, 0x26fd, 0x2705, 0x2705, 0x270a, 0x270b, 0x2728, 0x2728, 0x274c, 0x274c,
  0x274e, 0x274e, 0x2753, 0x2755, 0x2757, 0x2757, 0x2795, 0x2797, 0x27b0, 0x27b0, 0x27bf, 0x27bf,
  0x2b1b, 0x2b1c, 0x2b50, 0x2b50, 0x2b55, 0x2b55,
];
// Below U+10000, a text character by default (a copyright sign, an arrow, a card
// suit): an emoji only when U+FE0F or a skin tone asks for it, or inside a joined
// sequence. The theme font often has its own glyph for these, and a bare one is
// drawn with that.
const TEXT_DEFAULT = [
  0xa9, 0xa9, 0xae, 0xae, 0x203c, 0x203c, 0x2049, 0x2049, 0x2122, 0x2122, 0x2139, 0x2139,
  0x2194, 0x2199, 0x21a9, 0x21aa, 0x2328, 0x2328, 0x23cf, 0x23cf, 0x23ed, 0x23ef, 0x23f1, 0x23f2,
  0x23f8, 0x23fa, 0x24c2, 0x24c2, 0x25aa, 0x25ab, 0x25b6, 0x25b6, 0x25c0, 0x25c0, 0x25fb, 0x25fc,
  0x2600, 0x2604, 0x260e, 0x260e, 0x2611, 0x2611, 0x2618, 0x2618, 0x261d, 0x261d, 0x2620, 0x2620,
  0x2622, 0x2623, 0x2626, 0x2626, 0x262a, 0x262a, 0x262e, 0x262f, 0x2638, 0x263a, 0x2640, 0x2640,
  0x2642, 0x2642, 0x265f, 0x2660, 0x2663, 0x2663, 0x2665, 0x2666, 0x2668, 0x2668, 0x267b, 0x267b,
  0x267e, 0x267e, 0x2692, 0x2692, 0x2694, 0x2697, 0x2699, 0x2699, 0x269b, 0x269c, 0x26a0, 0x26a0,
  0x26a7, 0x26a7, 0x26b0, 0x26b1, 0x26c8, 0x26c8, 0x26cf, 0x26cf, 0x26d1, 0x26d1, 0x26d3, 0x26d3,
  0x26e9, 0x26e9, 0x26f0, 0x26f1, 0x26f4, 0x26f4, 0x26f7, 0x26f9, 0x2702, 0x2702, 0x2708, 0x2709,
  0x270c, 0x270d, 0x270f, 0x270f, 0x2712, 0x2712, 0x2714, 0x2714, 0x2716, 0x2716, 0x271d, 0x271d,
  0x2721, 0x2721, 0x2733, 0x2734, 0x2744, 0x2744, 0x2747, 0x2747, 0x2763, 0x2764, 0x27a1, 0x27a1,
  0x2934, 0x2935, 0x2b05, 0x2b07, 0x3030, 0x3030, 0x303d, 0x303d, 0x3297, 0x3297, 0x3299, 0x3299,
];
// From U+10000 up. The three wide blocks are taken whole, as Unicode reserves them
// (Extended_Pictographic), so an emoji newer than the catalogue still counts.
// Regional indicators (flags) are handled on their own.
const ASTRAL = [
  0x1f004, 0x1f004, 0x1f0cf, 0x1f0cf, 0x1f170, 0x1f171, 0x1f17e, 0x1f17f, 0x1f18e, 0x1f18e,
  0x1f191, 0x1f19a, 0x1f201, 0x1f202, 0x1f21a, 0x1f21a, 0x1f22f, 0x1f22f, 0x1f232, 0x1f23a,
  0x1f250, 0x1f251, 0x1f300, 0x1f64f, 0x1f680, 0x1f6ff, 0x1f7e0, 0x1f7eb, 0x1f7f0, 0x1f7f0,
  0x1f900, 0x1faff,
];

// Anything that can begin or end an emoji. One test of this spares the walk for
// every message without one, which is nearly all of them.
const MAYBE = /[\u00a9\u00ae\u203c-\u3299\ud83c-\ud83e]/;
const str = (v: unknown): string => (v === undefined || v === null ? "" : String(v));

function within(table: readonly number[], cp: number): boolean {
  for (let i = 0; i < table.length; i += 2) {
    if (cp < table[i]!) return false;
    if (cp <= table[i + 1]!) return true;
  }
  return false;
}

/** The code point at i, a surrogate pair read as one; -1 past the end. */
function at(t: string, i: number): number {
  const a = t.charCodeAt(i);
  if (!(a >= 0)) return -1;
  if (a >= 0xd800 && a <= 0xdbff) {
    const b = t.charCodeAt(i + 1);
    if (b >= 0xdc00 && b <= 0xdfff) return ((a - 0xd800) << 10) + (b - 0xdc00) + 0x10000;
  }
  return a;
}
const isFlagLetter = (cp: number) => cp >= 0x1f1e6 && cp <= 0x1f1ff;
const isTone = (cp: number) => cp >= 0x1f3fb && cp <= 0x1f3ff;
const isTag = (cp: number) => cp >= 0xe0020 && cp <= 0xe007f;

/** One pictograph with what belongs to it (U+FE0F, a skin tone, a subdivision
 *  flag's tags): where it ends, or i when none starts here. `joined` is the part
 *  after a zero-width joiner, where a text-default character needs no U+FE0F. */
function pictograph(t: string, i: number, joined: boolean): number {
  const cp = at(t, i);
  if (cp < 0xa9) return i;
  let j = i + (cp >= 0x10000 ? 2 : 1);
  const mark = t.charCodeAt(j);
  if (mark === 0xfe0e) return i;                    // the sender asked for the text glyph
  const toned = isTone(at(t, j));
  if (cp >= 0x10000) {
    if (!within(ASTRAL, cp)) return i;
  } else if (within(TEXT_DEFAULT, cp)) {
    if (!joined && mark !== 0xfe0f && !toned) return i;
  } else if (!within(EMOJI_DEFAULT, cp)) return i;
  if (mark === 0xfe0f) j++;
  else if (toned) j += 2;
  while (isTag(at(t, j))) j += 2;
  return j;
}

/** Where the emoji starting at i ends, or i when no emoji starts there. A flag, a
 *  keycap and a joined family are each ONE emoji, as they are one glyph. */
export function emojiEnd(text: string, i: number): number {
  const t = str(text);
  const cp = at(t, i);
  if (cp < 0x23) return i;
  if (cp < 0x80) {
    // "1", "#" and "*" are emoji only as keycaps: the character, then U+20E3.
    if (cp !== 0x23 && cp !== 0x2a && (cp < 0x30 || cp > 0x39)) return i;
    const j = t.charCodeAt(i + 1) === 0xfe0f ? i + 2 : i + 1;
    return t.charCodeAt(j) === 0x20e3 ? j + 1 : i;
  }
  if (isFlagLetter(cp)) return isFlagLetter(at(t, i + 2)) ? i + 4 : i;
  let j = pictograph(t, i, false);
  if (j === i) return i;
  while (t.charCodeAt(j) === 0x200d) {
    const next = pictograph(t, j + 1, true);
    if (next === j + 1) break;                      // a joiner with nothing to join
    j = next;
  }
  return j;
}

/** How many emoji the message is, when it is one to JUMBO_MAX of them and NOTHING
 *  else; 0 for every other message. Space around them is ignored (a message is
 *  trimmed anyway); space BETWEEN them makes it ordinary text, as in Messages. */
export function jumboEmoji(text: string): number {
  const t = str(text).trim();
  if (t === "" || t.length > 96) return 0;
  let n = 0;
  for (let i = 0; i < t.length; ) {
    const j = emojiEnd(t, i);
    if (j === i || ++n > JUMBO_MAX) return 0;
    i = j;
  }
  return n;
}

/** [start, end, start, end, …]: every run of adjacent emoji in the text. */
export function emojiRuns(text: string): number[] {
  const t = str(text);
  const runs: number[] = [];
  if (!MAYBE.test(t)) return runs;
  for (let i = 0; i < t.length; ) {
    let j = emojiEnd(t, i);
    if (j === i) { i++; continue; }
    for (let next = emojiEnd(t, j); next !== j; next = emojiEnd(t, j)) j = next;
    runs.push(i, j);
    i = j;
  }
  return runs;
}

/** Is position i inside one of the runs? */
function inRuns(runs: readonly number[], i: number): boolean {
  for (let r = 0; r < runs.length; r += 2) {
    if (i < runs[r]!) return false;
    if (i < runs[r + 1]!) return true;
  }
  return false;
}

/** Stretches of a draft to resize, as flat [start, end, …] lists, and where the
 *  next plain keystroke needs nothing (`settled`, -1 when nowhere). */
export interface SizeEdits { big: number[]; plain: number[]; settled: number }

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** One stretch per character of t[from, to): emoji to `big`, the rest to `plain`. */
function eachCharacter(t: string, runs: readonly number[], from: number, to: number, plainToo: boolean, out: SizeEdits): void {
  for (let i = from; i < to; ) {
    const j = isHigh(t.charCodeAt(i)) && i + 1 < to && isLow(t.charCodeAt(i + 1)) ? i + 2 : i + 1;
    if (inRuns(runs, i)) out.big.push(i, j);
    else if (plainToo) out.plain.push(i, j);
    i = j;
  }
}

/**
 * Every character of the draft on its own. For when nothing is known about
 * what size each has: after the font changed, or after an edit that cannot be
 * placed. `sized` false means nothing has ever been made large, so only the
 * emoji need anything.
 */
export function sizeAll(text: string, sized: boolean): SizeEdits {
  const t = str(text);
  const out: SizeEdits = { big: [], plain: [], settled: -1 };
  const runs = emojiRuns(t);
  if (sized || runs.length > 0) eachCharacter(t, runs, 0, t.length, sized, out);
  return out;
}

/**
 * The DRAFT is an editable field, and there a size is a property of the document:
 * it has to be put on each stretch of text, and text typed afterwards takes the
 * size the caret carries. After an edit turned `prev` into `next`, this says
 * which stretches of `next` to make emoji-sized (`big`) and which word-sized
 * (`plain`). Every emoji of `prev` is taken to be emoji-sized and nothing else,
 * which the caller keeps true by applying each answer.
 *
 * `fresh`: the text was assigned whole. It arrives in ONE size, and not always
 * the size of words: Qt gives a newly assigned text the size the caret carried,
 * so a draft restored after one that ended in an emoji arrives large throughout.
 * `sized`: something in this field has ever been emoji-sized. Until then every
 * character is word-sized, and only new emoji need anything.
 * `selStart`/`selEnd`: the selection (the caret, when they are equal) BEFORE the
 * edit, and `caret` the caret after it. They place the edit. The texts alone do
 * not: an "a" typed between an emoji and an "a" looks like one typed after it.
 * This rests on every edit being made at the caret or over the selection, as
 * every edit Blip makes is (keys, paste, the picker, a `:name:`). One made
 * somewhere else that moves the caret exactly as typing would cannot be told
 * from typing.
 * `settled`: what the last answer returned.
 *
 * What Qt does, all of it measured in QtTest, and what each rule is for:
 *   - It applies a size to a selection only when the selection's LAST character
 *     lacks it. So every stretch returned is uniform: text the edit put in is
 *     never in one stretch with text that was there. Text typed at the caret
 *     arrives with one size and is split only into emoji and the rest. Anything
 *     over a selection goes character by character, because Blip's paste inserts
 *     at the caret and leaves a selection standing.
 *   - New text takes the caret's size, which is the size of the character before
 *     it only while the caret has been moved or typed since. After a deletion
 *     the caret keeps the size of what was deleted (Backspace an emoji, type a
 *     letter: a large letter), and at the start of a line it takes after what
 *     follows. So new text is always set, with one exception that saves a
 *     selection per keystroke: typing on from where the last typed text ended
 *     (`settled`), behind a character that is not an emoji.
 *   - Setting a size a character already has is free: no undo step.
 *   - An emptied field is no exception: the caret still carries a size into it.
 * An edit that cannot be placed sets every character.
 */
export function sizeEdits(
  prev: string, next: string, sized: boolean, fresh: boolean,
  selStart = -1, selEnd = -1, caret = -1, settled = -1,
): SizeEdits {
  const a = str(prev);
  const b = str(next);
  const out: SizeEdits = { big: [], plain: [], settled: -1 };
  const now = emojiRuns(b);
  if (!sized && now.length === 0) return out;
  if (fresh) {
    out.big = now;
    if (sized) for (let r = 0, at = 0; r <= now.length; r += 2) {
      const end = r < now.length ? now[r]! : b.length;
      if (end > at) out.plain.push(at, end);
      at = r < now.length ? now[r + 1]! : end;
    }
    return out;
  }
  if (a === b) return out;
  const shift = b.length - a.length;
  // "`cut` characters at `at` became `put` characters" accounts for the whole change,
  // and cuts no surrogate pair in half: a selection never does, so a claim that
  // does only happens to fit, and would give half an emoji a size of its own.
  const halves = (t: string, i: number) => i > 0 && i < t.length && isLow(t.charCodeAt(i)) && isHigh(t.charCodeAt(i - 1));
  const fits = (at: number, cut: number, put: number) =>
    at >= 0 && cut >= 0 && put >= 0 && at + cut <= a.length && at + put <= b.length &&
    !halves(a, at) && !halves(a, at + cut) && !halves(b, at) && !halves(b, at + put) &&
    a.slice(0, at) === b.slice(0, at) && a.slice(at + cut) === b.slice(at + put);
  let p = -1;
  let q = -1;
  let typed = false;                               // put in at a bare caret: one size throughout
  if (selEnd > selStart) {
    if (fits(selStart, selEnd - selStart, shift + selEnd - selStart)) { p = selStart; q = selEnd + shift; }
  } else if (selStart >= 0 && selEnd === selStart) {
    if (shift > 0 && caret === selStart + shift && fits(selStart, 0, shift)) { p = selStart; q = caret; typed = true; }
    // Backspace takes what lies between the new caret and the old, Delete what follows a caret that stays
    else if (shift < 0 && (caret === selStart || selStart - caret === -shift) && fits(caret, -shift, 0)) p = q = caret;
  }
  if (p < 0) return sizeAll(b, sized);
  const was = sized ? emojiRuns(a) : [];
  const typingOn = typed && settled === p && p > 0 && b.charCodeAt(p - 1) !== 0x0a && !inRuns(was, p - 1);
  if (typed) out.settled = q;
  else eachCharacter(b, now, p, q, sized, out);
  let start = 0;
  let kind = 0;                                    // 0 leave, 1 big, 2 plain
  let zone = 0;
  for (let i = 0; i <= b.length; i++) {
    let k = 0;
    const z = i < p ? 0 : i < q ? 1 : 2;
    if (i < b.length) {
      const want = inRuns(now, i);
      if (z === 1) k = !typed ? 0 : want ? 1 : sized && !typingOn ? 2 : 0;
      else if (inRuns(was, z === 0 ? i : i - shift) !== want) k = want ? 1 : 2;
    }
    if (k !== kind || z !== zone || i === b.length) {
      if (kind === 1) out.big.push(start, i);
      else if (kind === 2) out.plain.push(start, i);
      start = i;
      kind = k;
      zone = z;
    }
  }
  return out;
}

const ESCAPES: { [c: string]: string } = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** thread.ts's escapeHtml, which this file cannot import (it would drag the
 *  collector into the QML module); the test holds the two equal. */
function escapeText(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]!).replace(/\n/g, "<br>");
}

/** `t` with each run of adjacent emoji inside open…close, or null without any. */
function wrapRuns(t: string, open: string, close: string, escape: boolean): string | null {
  if (!MAYBE.test(t)) return null;
  let out = "";
  let plain = 0;
  let any = false;
  for (let i = 0; i < t.length; ) {
    let j = emojiEnd(t, i);
    if (j === i) { i++; continue; }
    for (let next = emojiEnd(t, j); next !== j; next = emojiEnd(t, j)) j = next;
    const before = t.slice(plain, i);
    out += (escape ? escapeText(before) : before) + open + t.slice(i, j) + close;
    plain = i = j;
    any = true;
  }
  if (!any) return null;
  const rest = t.slice(plain);
  return out + (escape ? escapeText(rest) : rest);
}

/**
 * Rich text for a bubble, its emoji `px` tall while the words keep the bubble's
 * own size; "" when the message has no emoji, so the caller keeps the plain-text
 * path it already had.
 *
 * `html` is thread.ts's linkify() output when the message carries a link, already
 * escaped: only its text is touched, never a tag, so an emoji inside an href stays
 * an address. Without it the text is escaped here, which makes this the second
 * place untrusted text becomes markup: nothing a sender types may survive as a tag.
 * white-space:pre-wrap keeps runs of spaces as the plain path draws them.
 */
export function emojiHtml(text: string, html: string, px: number): string {
  const size = Math.round(Number(px));
  if (!(size >= 1 && size <= 512)) return "";
  const open = '<span style="font-size:' + size + 'px">';
  const close = "</span>";
  const linked = str(html);
  if (linked === "") {
    const body = wrapRuns(str(text), open, close, true);
    return body === null ? "" : '<span style="white-space:pre-wrap">' + body + "</span>";
  }
  if (!MAYBE.test(linked)) return "";
  const parts = linked.split(/(<[^>]*>)/);
  let out = "";
  let any = false;
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p]!;
    // split() with a capture puts the tags at the odd indexes
    const sized = p % 2 === 1 ? null : wrapRuns(part, open, close, false);
    if (sized === null) out += part;
    else { out += sized; any = true; }
  }
  return any ? out : "";
}
