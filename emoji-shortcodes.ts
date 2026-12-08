// Slack-style `:name:` emoji for the composer: which `:name` is being typed at
// the caret, what it could become, and what typing the closing colon replaces.
// Pure, no I/O. Bundled into EmojiPicker.mjs through emoji-picker.ts, so after
// a change here rebuild that module:
//   bun build emoji-picker.ts --target browser --format esm --outfile EmojiPicker.mjs
import { EMOJI_CATALOGUE } from "./emoji-catalogue";
import { EMOJI_SHORTCODES } from "./emoji-shortcode-data";

export interface ShortcodeChoice { emoji: string; name: string; kind: string; code: string }
/** `start`..`end` is what a chosen emoji replaces: the colon, the name, and a
 *  closing colon when one already follows the caret. */
export interface ShortcodeToken { start: number; end: number; query: string }
export interface ShortcodeSuggest extends ShortcodeToken { choices: ShortcodeChoice[] }
export interface ShortcodeEdit { start: number; end: number; emoji: string }

/** The list opens on the colon itself, with the emoji used lately in front
 *  (Jon, 2026-12-07). Slack waits for two letters, so that `:D` and `:P` stay
 *  emoticons; here Esc or a space keeps them, and Enter takes the first match. */
export const SHORTCODE_MIN_QUERY = 0;
/** A match in the middle of a name takes three letters: two are too few. */
const INSIDE_MIN = 3;
export const SHORTCODE_LIMIT = 70;
/** The longest name-derived code is 80 characters; nothing longer is a code. */
const SHORTCODE_MAX = 96;

interface Entry { emoji: string; name: string; codes: string[]; slack: number; toned: boolean }
type Dict = { [key: string]: string };
let ENTRIES: Entry[] | null = null;
let EXACT: Dict | null = null;

const FOLD: { [ch: string]: string } = { "å": "a", "ã": "a", "ç": "c", "é": "e", "í": "i", "ñ": "n", "ô": "o", "ü": "u" };

/** "flag: Côte d’Ivoire" → `flag_cote_divoire`. Emoji the Slack data does not
 *  name (newer Unicode, and every skin tone) are reached by this code.
 *  Regular expressions, not a character loop: this runs once per catalogue
 *  row on the first search, inside QML's interpreter, where the loop made
 *  the first `:sm` wait a tenth of a second. */
export function nameCode(name: string): string {
  return String(name || "").toLowerCase()
    .replace(/[’'.“”]/g, "")
    .replace(/&/g, " and ")
    .replace(/[åãçéíñôü]/g, (ch) => FOLD[ch]!)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Built on first use: the module is imported by more than one QML file and
 *  most of them never search. The lookups are prototype-less objects, not
 *  Maps: in QML's engine six thousand Map.set calls took 60 ms of the first
 *  keystroke's 90; as plain keys the whole build is a quarter of that. */
function entries(): Entry[] {
  if (ENTRIES) return ENTRIES;
  const slack: Dict = Object.create(null);
  for (const row of EMOJI_SHORTCODES) slack[row[0]] = row[1];
  const built: Entry[] = EMOJI_CATALOGUE.map((row) => {
    const codes = (slack[row[0]] || "").split(" ").filter(Boolean);
    const named = codes.length;
    const derived = nameCode(row[1]);
    if (derived && codes.indexOf(derived) < 0) codes.push(derived);
    return { emoji: row[0], name: row[1], codes, slack: named, toned: row[1].indexOf("skin tone") >= 0 };
  });
  // Slack's names win an exact `:name:`: `:cat:` is Slack's cat face, though
  // Unicode calls a different emoji "cat".
  const exact: Dict = Object.create(null);
  for (const e of built) for (let i = 0; i < e.slack; i++) exact[e.codes[i]!] = e.emoji;
  for (const e of built) for (let i = e.slack; i < e.codes.length; i++) if (exact[e.codes[i]!] === undefined) exact[e.codes[i]!] = e.emoji;
  ENTRIES = built;
  EXACT = exact;
  return built;
}

function codeChar(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 43 || c === 45;
}

/** A name starts with a letter or digit, or is Slack's `+1` / `-1`. A leading
 *  dash would turn the `:-D` emoticon into a search for "-d". */
function validQuery(q: string): boolean {
  return /^(?:[a-z0-9][a-z0-9_+\-]*|[+\-]1?)$/.test(q);
}

/** May the colon at `colon` open a name? Only at the start, after white space
 *  or `(`, or after a character that is neither ASCII nor a cased letter (an
 *  emoji just completed, CJK text). `10:30`, `https://`, `std::map` and
 *  `"key":true` are colons inside something else. */
function opensName(s: string, colon: number): boolean {
  if (colon === 0) return true;
  const ch = s[colon - 1]!;
  if (ch === " " || ch === "\n" || ch === "\t" || ch === "\r" || ch === " " || ch === "(") return true;
  if (ch.charCodeAt(0) < 128) return false;
  return ch.toLowerCase() === ch.toUpperCase();
}

/** The `:name` that ends at the caret, or null. The caret must sit at the end
 *  of the name: in the middle of a word nothing is being completed. A colon
 *  with nothing after it yet is a name too, the empty one. */
export function shortcodeToken(text: string, cursor: number): ShortcodeToken | null {
  const s = String(text || "");
  const at = Math.max(0, Math.min(Number(cursor) | 0, s.length));
  let i = at;
  while (i > 0 && at - i < SHORTCODE_MAX && codeChar(s.charCodeAt(i - 1))) i--;
  if (i === 0 || s[i - 1] !== ":" || !opensName(s, i - 1)) return null;
  if (at < s.length && codeChar(s.charCodeAt(at))) return null;
  const query = s.slice(i, at).toLowerCase();
  if (query !== "" && !validQuery(query)) return null;
  return { start: i - 1, end: at + (s[at] === ":" ? 1 : 0), query };
}

/** The emoji an exact code names, or "". */
export function shortcodeEmoji(code: string): string {
  entries();
  return EXACT![String(code || "").toLowerCase()] || "";
}

/** Closest first: Slack's exact name, an exact Unicode name, names that start
 *  with the query (shortest first), then a later word, then anywhere inside.
 *  Skin tones follow everything else, light to dark as the catalogue has
 *  them. A query that starts with a digit or a sign only matches from the
 *  start of a name: `:30` must not offer the half-hour clocks to someone
 *  writing a time.
 *  `first` is the emoji used lately, in the order the picker shows them: the
 *  ones that match lead in that order, ahead of every other match but one. A
 *  name typed out exactly stays on top, so Enter still gives what was typed. */
export function searchShortcodes(query: string, limit = SHORTCODE_LIMIT, first: readonly string[] = []): ShortcodeChoice[] {
  const q = String(query || "").toLowerCase();
  if (!validQuery(q)) return [];
  const lead = Array.isArray(first) ? first : [];
  const place: { [emoji: string]: number } = {};
  for (let i = 0; i < lead.length; i++) if (place[lead[i]!] === undefined) place[lead[i]!] = i;
  const loose = q[0]! >= "a" && q[0]! <= "z";
  const list = entries();
  const hits: { lead: number; rank: number; size: number; at: number; code: string }[] = [];
  for (let at = 0; at < list.length; at++) {
    const e = list[at]!;
    let best = 99;
    let code = "";
    for (let i = 0; i < e.codes.length; i++) {
      const c = e.codes[i]!;
      const derived = i >= e.slack;
      let rank = 99;
      if (c === q) rank = derived ? 1 : 0;
      else if (c.indexOf(q) === 0) rank = derived ? 3 : 2;
      else if (loose && (c.indexOf("_" + q) > 0 || c.indexOf("-" + q) > 0)) rank = 4;
      else if (loose && q.length >= INSIDE_MIN && c.indexOf(q) > 0) rank = 5;
      if (rank < best) { best = rank; code = c; }
    }
    if (best === 99) continue;
    const rank = best + (e.toned ? 10 : 0);
    const used = place[e.emoji];
    hits.push({ lead: rank <= 1 ? -1 : used === undefined ? lead.length : used, rank, size: e.toned ? 0 : code.length, at, code });
  }
  hits.sort((a, b) => a.lead - b.lead || a.rank - b.rank || a.size - b.size || a.at - b.at);
  const max = Math.max(0, Math.min(Number(limit) | 0, hits.length));
  const out: ShortcodeChoice[] = [];
  for (let i = 0; i < max; i++) {
    const e = list[hits[i]!.at]!;
    out.push({ emoji: e.emoji, name: e.name, kind: "emoji:" + e.emoji, code: hits[i]!.code });
  }
  return out;
}

/**
 * Whether the key that turned `before` into `text` asks for the whole list: a
 * colon that opens a name was just typed, or Backspace took the only letter of
 * a `:x` and the name is empty again. Nothing else does. The caret walking
 * past a colon, a `:)` deleted back to its colon, and a draft that arrived
 * whole all leave a colon at the caret without anybody asking for an emoji.
 */
export function colonAsksForEmoji(before: string, text: string, cursor: number): boolean {
  const was = String(before || "");
  const now = String(text || "");
  const token = shortcodeToken(now, cursor);
  if (!token || token.query !== "") return false;
  const at = token.start;
  // the one character that came is this colon
  if (now.length === was.length + 1) return now.slice(0, at) + now.slice(at + 1) === was;
  // the one character that went is the letter behind it
  if (was.length !== now.length + 1 || was.slice(0, at + 1) + was.slice(at + 2) !== now) return false;
  const old = shortcodeToken(was, at + 2);
  return old !== null && old.start === at && old.query.length === 1;
}

let EVERY_KEY: string | null = null;
let EVERY: ShortcodeChoice[] = [];
/** Before a letter is typed there is nothing to match: the list is the
 *  picker's own, the emoji used lately in `first`'s order and then the rest as
 *  the catalogue has them. Each carries the name that types it. An emoji the
 *  catalogue lacks has no name and is not here. The same `first` gives the same
 *  array back, so a caret blink does not hand QML four thousand new rows. */
export function everyShortcode(first: readonly string[] = []): ShortcodeChoice[] {
  const lead = Array.isArray(first) ? first : [];
  const key = lead.join("\u0001");
  if (key === EVERY_KEY) return EVERY;
  const place: { [emoji: string]: number } = {};
  for (let i = 0; i < lead.length; i++) if (place[lead[i]!] === undefined) place[lead[i]!] = i;
  const head: (ShortcodeChoice | null)[] = lead.map(() => null);
  const rest: ShortcodeChoice[] = [];
  const list = entries();
  for (let at = 0; at < list.length; at++) {
    const e = list[at]!;
    const row = { emoji: e.emoji, name: e.name, kind: "emoji:" + e.emoji, code: e.codes[0] || "" };
    const used = place[e.emoji];
    if (used === undefined) rest.push(row);
    else if (head[used] === null) head[used] = row;
  }
  const out: ShortcodeChoice[] = [];
  for (let i = 0; i < head.length; i++) if (head[i] !== null) out.push(head[i]!);
  EVERY_KEY = key;
  EVERY = out.concat(rest);
  return EVERY;
}

/** What the composer shows while a name is being typed: the token and its
 *  matches, or null when there is nothing to offer. The colon alone offers
 *  everything, the emoji used lately first. */
export function shortcodeSuggest(text: string, cursor: number, first: readonly string[] = []): ShortcodeSuggest | null {
  const token = shortcodeToken(text, cursor);
  if (!token || token.query.length < SHORTCODE_MIN_QUERY) return null;
  const choices = token.query === "" ? everyShortcode(first) : searchShortcodes(token.query, SHORTCODE_LIMIT, first);
  if (choices.length === 0) return null;
  return { start: token.start, end: token.end, query: token.query, choices };
}

/** The edit asked for by typing the closing colon of an exact `:name:`.
 *  Only that one keystroke counts: `next` must be `prev` plus a colon just
 *  before the caret. A paste, a restored draft and an undo (which puts
 *  `:name:` back) are left as written. */
export function shortcodeCompletion(prev: string, next: string, cursor: number): ShortcodeEdit | null {
  const before = String(prev || "");
  const after = String(next || "");
  const at = Number(cursor) | 0;
  if (after.length !== before.length + 1 || at < 3 || at > after.length || after[at - 1] !== ":") return null;
  if (after.slice(0, at - 1) + after.slice(at) !== before) return null;
  const token = shortcodeToken(after, at - 1);
  if (!token) return null;
  const emoji = shortcodeEmoji(token.query);
  return emoji ? { start: token.start, end: at, emoji } : null;
}
