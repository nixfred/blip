// Rebuild the QML module: bun build list-keys.ts --target browser --format esm --outfile ListKeys.mjs
/**
 * Where an arrow key takes the conversation list's cursor (Jon, 2026-12-16).
 *
 * The list is the pinned conversations, drawn as a grid of tiles, and under
 * them one row per conversation. The cursor is one index over both, pins
 * first. A key used to be "one index on": Down walked the tiles left to
 * right, row after row, and nothing went to the tile above, below or beside
 * the one marked. The tiles are a grid to the keys now, as they are to the
 * eye, and the rows under them a list as before.
 *
 * Up and Down among the tiles are the emoji grids' rule (`stepGrid` in
 * emoji-picker.ts; the test holds the two to each other): the tile above or
 * below, and the last tile where a short last row has none below.
 *
 * `goal` is the column the reader chose: the one the cursor was last PUT in,
 * by Left or Right, a click, or where an open landed it. Up and Down aim for
 * it and do not change it, as a caret keeps its column through a short line.
 * So the way in is the way out: Down from the third tile onto a last row of
 * two and Up again is the third tile, and Down off the tiles onto the first
 * row and Up again is the tile it left.
 */

/** Up from the top of the list. What is there is the caller's: the search field. */
export const LIST_ABOVE = -1;

function whole(value: unknown, least: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(least, Math.trunc(value)) : least;
}

/** A key's step: 1, -1, or 0 for anything that is no step. */
function step(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.sign(value) : 0;
}

/** How many conversations at the head of the list are pinned: the tiles, which
 *  the cursor's first indexes address. Only the leading run counts, because a
 *  tile's place in the grid is its index only while the pins come first. */
export function leadingPins(threads: unknown): number {
  if (!Array.isArray(threads)) return 0;
  let n = 0;
  while (n < threads.length && threads[n] && (threads[n] as { pinned?: unknown }).pinned === true) n++;
  return n;
}

/** The column the cursor is in: a tile's, and 0 for a row, which has none. */
export function columnOf(cursor: unknown, pins: unknown, columns: unknown): number {
  const at = whole(cursor, -1);
  return at >= 0 && at < whole(pins, 0) ? at % whole(columns, 1) : 0;
}

/** The cursor after one key: `dx` is a step along a row of tiles (1 forward,
 *  -1 back), otherwise `dy` is a step down (1) or up (-1). `total` is every
 *  conversation in the list and `pins` how many of them lead it as tiles,
 *  `columns` to a row.
 *
 *  The answer is an index, LIST_ABOVE, or `cursor` itself when there is
 *  nothing that way: no tile beside this one (a row has none at all), or the
 *  end of the list. The cursor stops at the ends, it does not wrap. */
export function stepList(cursor: unknown, dx: unknown, dy: unknown, total: unknown, pins: unknown,
    columns: unknown, goal: unknown): number {
  const n = whole(total, 0);
  const at = whole(cursor, -1);
  if (n === 0) return at;
  const tiles = Math.min(whole(pins, 0), n);
  const wide = whole(columns, 1);
  const across = step(dx), down = step(dy);
  if (across !== 0) {
    if (at < 0 || at >= tiles) return at;
    const column = at % wide;
    if (across > 0) return column + 1 < wide && at + 1 < tiles ? at + 1 : at;
    return column > 0 ? at - 1 : at;
  }
  if (down === 0) return at;
  // (a goal that is no column of this grid is the cursor's own column)
  const want = typeof goal === "number" && Number.isInteger(goal) && goal >= 0 && goal < wide
    ? goal : columnOf(at, tiles, wide);
  const lastRow = tiles > 0 ? Math.floor((tiles - 1) / wide) : -1;
  /** The tile in `row` nearest the goal column: a short last row ends early. */
  const tile = (row: number) => Math.min(row * wide + want, tiles - 1);
  if (down < 0) {
    if (at < 0) return LIST_ABOVE;
    if (at >= n) return n - 1;
    if (at < tiles) return at >= wide ? tile(Math.floor(at / wide) - 1) : LIST_ABOVE;
    if (at > tiles) return at - 1;
    return tiles > 0 ? tile(lastRow) : LIST_ABOVE;
  }
  if (at < 0) return 0;
  if (at >= tiles) return Math.min(n - 1, at + 1);
  const row = Math.floor(at / wide);
  if (row < lastRow) return tile(row + 1);
  return tiles < n ? tiles : at;
}
