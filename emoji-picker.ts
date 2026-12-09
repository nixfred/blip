import { EMOJI_CATALOGUE } from "./emoji-catalogue";
import { RECENTS_SHOWN, cleanRecents, frequent, recordUse, type RecentEmoji } from "./emoji-recents";
// Rebuild the QML module: bun build emoji-picker.ts --target browser --format esm --outfile EmojiPicker.mjs
// The composer's `:name:` shortcodes ride in the same module, so QML loads the catalogue once.
export { SHORTCODE_MIN_QUERY, colonAsksForEmoji, everyShortcode, searchShortcodes, shortcodeCompletion, shortcodeEmoji, shortcodeSuggest, shortcodeToken } from "./emoji-shortcodes";

export const EMOJI_GROUPS = ["All", "Smileys & Emotion", "People & Body", "Animals & Nature", "Food & Drink", "Travel & Places", "Activities", "Objects", "Symbols", "Flags"];
export interface ReactionChoice { emoji: string; name: string; kind: string }
const EMOJI_CHOICES: ReactionChoice[] = EMOJI_CATALOGUE.map((r) => ({ emoji: r[0], name: r[1], kind: "emoji:" + r[0] }));
const EMOJI_NAMES = new Map(EMOJI_CATALOGUE.map((r) => [r[0], r[1]]));

/** The grid is virtualized in QML; searching and category policy live here.
 *  Pasting a valid sequence always exposes that exact emoji as the first hit. */
export function searchReactionEmoji(query: string, group = "All"): ReactionChoice[] {
  const q = String(query || "").trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const choices = EMOJI_CHOICES.filter((r, i) => (group === "All" || EMOJI_CATALOGUE[i][2] === group)
    && (r.emoji === q || words.every((w) => r.name.toLowerCase().includes(w))));
  if (validReactionEmoji(q) && !choices.some((r) => r.emoji === q)) choices.unshift({ emoji: q, name: EMOJI_NAMES.get(q) || "Custom emoji", kind: "emoji:" + q });
  return choices;
}


/**
 * The picker's list: the emoji used lately lead, in the order `frequentEmoji`
 * gives, and the rest follow as the catalogue has them, without those. With a
 * search or a category only the ones it matches lead. The composer's popup and
 * the reaction picker's grid both show this.
 */
export function composerEmoji(query: string, group = "All", first: readonly string[] = []): ReactionChoice[] {
  const found = searchReactionEmoji(query, group);
  const lead = Array.isArray(first) ? first : [];
  if (lead.length === 0) return found;
  const place: { [emoji: string]: number } = {};
  for (let i = 0; i < lead.length; i++) if (place[lead[i]!] === undefined) place[lead[i]!] = i;
  const head: (ReactionChoice | null)[] = lead.map(() => null);
  const rest: ReactionChoice[] = [];
  for (let i = 0; i < found.length; i++) {
    const at = place[found[i]!.emoji];
    if (at === undefined) rest.push(found[i]!);
    else if (head[at] === null) head[at] = found[i]!;
  }
  // nothing asked for: every one of them leads, a pasted emoji the catalogue lacks too
  const all = String(query || "").trim() === "" && group === "All";
  const out: ReactionChoice[] = [];
  for (let i = 0; i < head.length; i++) {
    const e = lead[i]!;
    if (head[i] !== null) out.push(head[i]!);
    else if (all && place[e] === i && validReactionEmoji(e)) out.push({ emoji: e, name: EMOJI_NAMES.get(e) || "Custom emoji", kind: "emoji:" + e });
  }
  return out.concat(rest);
}

// ---- the emoji used lately (emoji-recents.ts), with what counts as an emoji
export { RECENTS_SHOWN };

/** Up and Down in a grid of emoji `columns` wide that holds `n` cells, from
 *  cell `i` (-1: none marked yet). One rule for every grid: the full picker's,
 *  the tapback picker's and the list a typed `:` opens.
 *
 *  Down is the cell below. Where the last row is short and has no cell there,
 *  it is the last cell, so every row can be reached from every column (a
 *  GridView's own Down stops there). With none marked, Down is the first cell.
 *
 *  GRID_ABOVE and GRID_BELOW say the step leaves the grid: Up from the top row
 *  and Down from the last. What is there is the caller's to say (the search
 *  field above, a menu's rows below, or nothing, and the marker stays). */
export const GRID_ABOVE = -1;
export const GRID_BELOW = -2;
export function stepGrid(i: number, dy: number, n: number, columns: number): number {
  if (!(n > 0) || !(columns > 0)) return dy < 0 ? GRID_ABOVE : GRID_BELOW;
  if (!(i >= 0 && i < n)) return dy > 0 ? 0 : GRID_ABOVE;
  if (dy < 0) return i >= columns ? i - columns : GRID_ABOVE;
  if (i + columns < n) return i + columns;
  return Math.floor(i / columns) < Math.floor((n - 1) / columns) ? n - 1 : GRID_BELOW;
}
/** Whatever was stored or handed over, as a list that holds only emoji. */
export function emojiRecents(value: unknown): RecentEmoji[] {
  return cleanRecents(value, validReactionEmoji);
}
/** The list after `emoji` was used: picked, typed by name, or sent as a tapback.
 *  Anything that is not an emoji changes nothing. */
export function recordEmojiUse(recents: unknown, emoji: string): RecentEmoji[] {
  const list = emojiRecents(recents);
  const used = canonicalEmoji(emoji);
  return used ? recordUse(list, used) : list;
}
let SPELLING: { [bare: string]: string } | null = null;
/** One emoji has more than one spelling: Messages writes a heart with U+FE0F,
 *  an older client without. This is the catalogue's, so the same emoji is
 *  counted once and found in the list; one the catalogue lacks stays as it
 *  came when it is an emoji at all, and "" is everything else. */
export function canonicalEmoji(emoji: string): string {
  if (typeof emoji !== "string" || emoji.length === 0 || emoji.length > 64) return "";
  if (!SPELLING) {
    SPELLING = Object.create(null) as { [bare: string]: string };
    for (let i = 0; i < EMOJI_CATALOGUE.length; i++) SPELLING[EMOJI_CATALOGUE[i]![0].replace(/\uFE0F/g, "")] = EMOJI_CATALOGUE[i]![0];
  }
  return SPELLING[emoji.replace(/\uFE0F/g, "")] || (validReactionEmoji(emoji) ? emoji : "");
}
/** The emoji that lead the picker and the `:name` matches, in their order. */
export function frequentEmoji(recents: unknown): string[] {
  return frequent(emojiRecents(recents));
}

export function validReactionEmoji(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false;
  // QML's Array.from(string) walks UTF-16 units on supported Qt builds;
  // explicitly advance over surrogate pairs instead of relying on it.
  const points: number[] = [];
  for (let i = 0; i < value.length;) {
    const point = value.codePointAt(i)!;
    points.push(point);
    i += point > 0xffff ? 2 : 1;
  }
  if (points.length === 2 && points.every((n) => n >= 0x1f1e6 && n <= 0x1f1ff)) return true;
  if (/^[0-9#*]\uFE0F?\u20E3$/.test(value)) return true;
  const base = (n: number) => (n >= 0x1f000 && n <= 0x1faff && !(n >= 0x1f1e6 && n <= 0x1f1ff)) || (n >= 0x2600 && n <= 0x27bf)
    || [0xa9, 0xae, 0x203c, 0x2049, 0x2122, 0x2139, 0x2194, 0x2195, 0x2196, 0x2197, 0x2198, 0x2199,
      0x21a9, 0x21aa, 0x231a, 0x231b, 0x2328, 0x23cf, 0x23e9, 0x23ea, 0x23eb, 0x23ec, 0x23ed,
      0x23ee, 0x23ef, 0x23f0, 0x23f1, 0x23f2, 0x23f3, 0x23f8, 0x23f9, 0x23fa, 0x24c2,
      0x25aa, 0x25ab, 0x25b6, 0x25c0, 0x25fb, 0x25fc, 0x25fd, 0x25fe, 0x2934, 0x2935,
      0x2b05, 0x2b06, 0x2b07, 0x2b1b, 0x2b1c, 0x2b50, 0x2b55, 0x3030, 0x303d, 0x3297, 0x3299].includes(n);
  let at = 0;
  for (;;) {
    const n = points[at++];
    if (!base(n) || (n >= 0x1f3fb && n <= 0x1f3ff)) return false;
    if (points[at] === 0xfe0f || points[at] === 0xfe0e) at++;
    if (points[at] >= 0x1f3fb && points[at] <= 0x1f3ff) at++;
    // Unicode subdivision flags, e.g. England, finish with CANCEL TAG.
    if (n === 0x1f3f4 && points[at] >= 0xe0020 && points[at] <= 0xe007e) {
      while (points[at] >= 0xe0020 && points[at] <= 0xe007e) at++;
      if (points[at++] !== 0xe007f) return false;
    }
    if (at === points.length) return true;
    if (points[at++] !== 0x200d || at === points.length) return false;
  }
}
