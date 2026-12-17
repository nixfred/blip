// list-keys.ts
var LIST_ABOVE = -1;
function whole(value, least) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(least, Math.trunc(value)) : least;
}
function step(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.sign(value) : 0;
}
function leadingPins(threads) {
  if (!Array.isArray(threads))
    return 0;
  let n = 0;
  while (n < threads.length && threads[n] && threads[n].pinned === true)
    n++;
  return n;
}
function columnOf(cursor, pins, columns) {
  const at = whole(cursor, -1);
  return at >= 0 && at < whole(pins, 0) ? at % whole(columns, 1) : 0;
}
function stepList(cursor, dx, dy, total, pins, columns, goal) {
  const n = whole(total, 0);
  const at = whole(cursor, -1);
  if (n === 0)
    return at;
  const tiles = Math.min(whole(pins, 0), n);
  const wide = whole(columns, 1);
  const across = step(dx), down = step(dy);
  if (across !== 0) {
    if (at < 0 || at >= tiles)
      return at;
    const column = at % wide;
    if (across > 0)
      return column + 1 < wide && at + 1 < tiles ? at + 1 : at;
    return column > 0 ? at - 1 : at;
  }
  if (down === 0)
    return at;
  const want = typeof goal === "number" && Number.isInteger(goal) && goal >= 0 && goal < wide ? goal : columnOf(at, tiles, wide);
  const lastRow = tiles > 0 ? Math.floor((tiles - 1) / wide) : -1;
  const tile = (row2) => Math.min(row2 * wide + want, tiles - 1);
  if (down < 0) {
    if (at < 0)
      return LIST_ABOVE;
    if (at >= n)
      return n - 1;
    if (at < tiles)
      return at >= wide ? tile(Math.floor(at / wide) - 1) : LIST_ABOVE;
    if (at > tiles)
      return at - 1;
    return tiles > 0 ? tile(lastRow) : LIST_ABOVE;
  }
  if (at < 0)
    return 0;
  if (at >= tiles)
    return Math.min(n - 1, at + 1);
  const row = Math.floor(at / wide);
  if (row < lastRow)
    return tile(row + 1);
  return tiles < n ? tiles : at;
}
export {
  stepList,
  leadingPins,
  columnOf,
  LIST_ABOVE
};
