// card-color.ts
var NEAR = 32 * 32;
function mainColor(data) {
  const at = {};
  const found = [];
  for (let i = 0;i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128)
      continue;
    const key = `${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`;
    if (at[key] === undefined) {
      at[key] = found.length;
      found.push([0, 0, 0, 0]);
    }
    const f = found[at[key]];
    f[0]++;
    f[1] += data[i];
    f[2] += data[i + 1];
    f[3] += data[i + 2];
  }
  if (!found.length)
    return null;
  const means = found.map((f) => [f[0], f[1] / f[0], f[2] / f[0], f[3] / f[0]]);
  let best = [0, 0, 0, 0];
  for (const m of means) {
    const sum = [0, 0, 0, 0];
    for (const o of means) {
      const r = o[1] - m[1], g = o[2] - m[2], b = o[3] - m[3];
      if (r * r + g * g + b * b >= NEAR)
        continue;
      sum[0] += o[0];
      sum[1] += o[0] * o[1];
      sum[2] += o[0] * o[2];
      sum[3] += o[0] * o[3];
    }
    if (sum[0] > best[0])
      best = sum;
  }
  return [Math.round(best[1] / best[0]), Math.round(best[2] / best[0]), Math.round(best[3] / best[0])];
}
function stripColor(c) {
  const top = Math.max(c[0], c[1], c[2]);
  if (top < 1)
    return [30, 30, 30];
  const to = top < 126 ? top + 21 : top - (28 - 8 * (top - 126) / 129);
  return [Math.min(255, Math.round(c[0] * to / top)), Math.min(255, Math.round(c[1] * to / top)), Math.min(255, Math.round(c[2] * to / top))];
}
function luminance(c) {
  const part = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * part(c[0]) + 0.7152 * part(c[1]) + 0.0722 * part(c[2]);
}
var hex = (c) => "#" + c.map((v) => (v < 16 ? "0" : "") + v.toString(16)).join("");
function cardColors(main, post, dark) {
  if (!post && !main)
    return null;
  const fill = post ? dark ? [0, 52, 80] : [239, 249, 255] : stripColor(main);
  return { fill: hex(fill), text: luminance(fill) > 0.455 ? "#050505" : "#fcfcfc" };
}
function cardWidth(whole, w, h, post) {
  return !post && w > 0 && h > w * 1.1 ? Math.round(whole * 0.76) : whole;
}
export {
  stripColor,
  mainColor,
  cardWidth,
  cardColors
};
