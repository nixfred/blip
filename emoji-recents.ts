// The emoji picked in the composer lately: which lead the picker and the
// `:name` matches, and in what order. Pure, and free of imports, so it rides in
// EmojiPicker.mjs (emoji-picker.ts wraps these with what counts as an emoji).
// emoji-recents-store.ts keeps the list across restarts.

/** How many lead the picker: three full rows of its seven columns. */
export const RECENTS_SHOWN = 21;
/** How many are remembered. More than are shown, so an emoji that slips out of
 *  the first rows for a while comes back with its count. */
export const RECENTS_KEPT = 64;
const COUNT_MAX = 1000000;
const EMOJI_MAX = 64;

/** One remembered emoji and how often it was picked. The list holding these is
 *  ordered by use: the most recently picked first. */
export interface RecentEmoji { emoji: string; count: number }

/**
 * Whatever was handed over, as a list that can be trusted: emoji `valid`
 * accepts, each once, with a whole count of at least one, no more than are
 * kept. Anything else is dropped, never repaired: this is also what reads the
 * file back, and nothing but an emoji and a number may come out of it.
 */
export function cleanRecents(value: unknown, valid: (emoji: string) => boolean): RecentEmoji[] {
  const out: RecentEmoji[] = [];
  if (!Array.isArray(value)) return out;
  const seen: { [emoji: string]: boolean } = {};
  for (let i = 0; i < value.length && out.length < RECENTS_KEPT; i++) {
    const row = value[i];
    if (!row || typeof row !== "object") continue;
    const emoji = (row as RecentEmoji).emoji;
    const count = (row as RecentEmoji).count;
    if (typeof emoji !== "string" || emoji.length === 0 || emoji.length > EMOJI_MAX) continue;
    if (typeof count !== "number" || !(count >= 1) || Math.floor(count) !== count) continue;
    if (seen[emoji] === true || !valid(emoji)) continue;
    seen[emoji] = true;
    out.push({ emoji, count: Math.min(count, COUNT_MAX) });
  }
  return out;
}

/** `emoji` was just picked: it moves to the front and counts once more. The
 *  list handed in is left as it was. */
export function recordUse(recents: readonly RecentEmoji[], emoji: string): RecentEmoji[] {
  let count = 1;
  const rest: RecentEmoji[] = [];
  for (let i = 0; i < recents.length; i++) {
    const r = recents[i]!;
    if (r.emoji === emoji) count = Math.min(r.count + 1, COUNT_MAX);
    else rest.push({ emoji: r.emoji, count: r.count });
  }
  const out = [{ emoji, count }].concat(rest);
  out.length = Math.min(out.length, RECENTS_KEPT);
  return out;
}

/**
 * The emoji that lead the picker: the `shown` most recently used, the most
 * used of those first. Two used equally often keep the order of use, the more
 * recent first (the index breaks the tie, because not every engine this runs
 * in sorts stably).
 */
export function frequent(recents: readonly RecentEmoji[], shown = RECENTS_SHOWN): string[] {
  const rows: { emoji: string; count: number; at: number }[] = [];
  const n = Math.max(0, Math.min(Number(shown) | 0, recents.length));
  for (let i = 0; i < n; i++) rows.push({ emoji: recents[i]!.emoji, count: recents[i]!.count, at: i });
  rows.sort((a, b) => b.count - a.count || a.at - b.at);
  return rows.map((r) => r.emoji);
}
