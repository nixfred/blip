// emoji-text.ts
var JUMBO_MAX = 3;
var EMOJI_DEFAULT = [
  8986,
  8987,
  9193,
  9196,
  9200,
  9200,
  9203,
  9203,
  9725,
  9726,
  9748,
  9749,
  9800,
  9811,
  9855,
  9855,
  9875,
  9875,
  9889,
  9889,
  9898,
  9899,
  9917,
  9918,
  9924,
  9925,
  9934,
  9934,
  9940,
  9940,
  9962,
  9962,
  9970,
  9971,
  9973,
  9973,
  9978,
  9978,
  9981,
  9981,
  9989,
  9989,
  9994,
  9995,
  10024,
  10024,
  10060,
  10060,
  10062,
  10062,
  10067,
  10069,
  10071,
  10071,
  10133,
  10135,
  10160,
  10160,
  10175,
  10175,
  11035,
  11036,
  11088,
  11088,
  11093,
  11093
];
var TEXT_DEFAULT = [
  169,
  169,
  174,
  174,
  8252,
  8252,
  8265,
  8265,
  8482,
  8482,
  8505,
  8505,
  8596,
  8601,
  8617,
  8618,
  9000,
  9000,
  9167,
  9167,
  9197,
  9199,
  9201,
  9202,
  9208,
  9210,
  9410,
  9410,
  9642,
  9643,
  9654,
  9654,
  9664,
  9664,
  9723,
  9724,
  9728,
  9732,
  9742,
  9742,
  9745,
  9745,
  9752,
  9752,
  9757,
  9757,
  9760,
  9760,
  9762,
  9763,
  9766,
  9766,
  9770,
  9770,
  9774,
  9775,
  9784,
  9786,
  9792,
  9792,
  9794,
  9794,
  9823,
  9824,
  9827,
  9827,
  9829,
  9830,
  9832,
  9832,
  9851,
  9851,
  9854,
  9854,
  9874,
  9874,
  9876,
  9879,
  9881,
  9881,
  9883,
  9884,
  9888,
  9888,
  9895,
  9895,
  9904,
  9905,
  9928,
  9928,
  9935,
  9935,
  9937,
  9937,
  9939,
  9939,
  9961,
  9961,
  9968,
  9969,
  9972,
  9972,
  9975,
  9977,
  9986,
  9986,
  9992,
  9993,
  9996,
  9997,
  9999,
  9999,
  10002,
  10002,
  10004,
  10004,
  10006,
  10006,
  10013,
  10013,
  10017,
  10017,
  10035,
  10036,
  10052,
  10052,
  10055,
  10055,
  10083,
  10084,
  10145,
  10145,
  10548,
  10549,
  11013,
  11015,
  12336,
  12336,
  12349,
  12349,
  12951,
  12951,
  12953,
  12953
];
var ASTRAL = [
  126980,
  126980,
  127183,
  127183,
  127344,
  127345,
  127358,
  127359,
  127374,
  127374,
  127377,
  127386,
  127489,
  127490,
  127514,
  127514,
  127535,
  127535,
  127538,
  127546,
  127568,
  127569,
  127744,
  128591,
  128640,
  128767,
  128992,
  129003,
  129008,
  129008,
  129280,
  129791
];
var MAYBE = /[\u00a9\u00ae\u203c-\u3299\ud83c-\ud83e]/;
var str = (v) => v === undefined || v === null ? "" : String(v);
function within(table, cp) {
  for (let i = 0;i < table.length; i += 2) {
    if (cp < table[i])
      return false;
    if (cp <= table[i + 1])
      return true;
  }
  return false;
}
function at(t, i) {
  const a = t.charCodeAt(i);
  if (!(a >= 0))
    return -1;
  if (a >= 55296 && a <= 56319) {
    const b = t.charCodeAt(i + 1);
    if (b >= 56320 && b <= 57343)
      return (a - 55296 << 10) + (b - 56320) + 65536;
  }
  return a;
}
var isFlagLetter = (cp) => cp >= 127462 && cp <= 127487;
var isTone = (cp) => cp >= 127995 && cp <= 127999;
var isTag = (cp) => cp >= 917536 && cp <= 917631;
function pictograph(t, i, joined) {
  const cp = at(t, i);
  if (cp < 169)
    return i;
  let j = i + (cp >= 65536 ? 2 : 1);
  const mark = t.charCodeAt(j);
  if (mark === 65038)
    return i;
  const toned = isTone(at(t, j));
  if (cp >= 65536) {
    if (!within(ASTRAL, cp))
      return i;
  } else if (within(TEXT_DEFAULT, cp)) {
    if (!joined && mark !== 65039 && !toned)
      return i;
  } else if (!within(EMOJI_DEFAULT, cp))
    return i;
  if (mark === 65039)
    j++;
  else if (toned)
    j += 2;
  while (isTag(at(t, j)))
    j += 2;
  return j;
}
function emojiEnd(text, i) {
  const t = str(text);
  const cp = at(t, i);
  if (cp < 35)
    return i;
  if (cp < 128) {
    if (cp !== 35 && cp !== 42 && (cp < 48 || cp > 57))
      return i;
    const j2 = t.charCodeAt(i + 1) === 65039 ? i + 2 : i + 1;
    return t.charCodeAt(j2) === 8419 ? j2 + 1 : i;
  }
  if (isFlagLetter(cp))
    return isFlagLetter(at(t, i + 2)) ? i + 4 : i;
  let j = pictograph(t, i, false);
  if (j === i)
    return i;
  while (t.charCodeAt(j) === 8205) {
    const next = pictograph(t, j + 1, true);
    if (next === j + 1)
      break;
    j = next;
  }
  return j;
}
function jumboEmoji(text) {
  const t = str(text).trim();
  if (t === "" || t.length > 96)
    return 0;
  let n = 0;
  for (let i = 0;i < t.length; ) {
    const j = emojiEnd(t, i);
    if (j === i || ++n > JUMBO_MAX)
      return 0;
    i = j;
  }
  return n;
}
function emojiRuns(text) {
  const t = str(text);
  const runs = [];
  if (!MAYBE.test(t))
    return runs;
  for (let i = 0;i < t.length; ) {
    let j = emojiEnd(t, i);
    if (j === i) {
      i++;
      continue;
    }
    for (let next = emojiEnd(t, j);next !== j; next = emojiEnd(t, j))
      j = next;
    runs.push(i, j);
    i = j;
  }
  return runs;
}
function inRuns(runs, i) {
  for (let r = 0;r < runs.length; r += 2) {
    if (i < runs[r])
      return false;
    if (i < runs[r + 1])
      return true;
  }
  return false;
}
var isHigh = (c) => c >= 55296 && c <= 56319;
var isLow = (c) => c >= 56320 && c <= 57343;
function eachCharacter(t, runs, from, to, plainToo, out) {
  for (let i = from;i < to; ) {
    const j = isHigh(t.charCodeAt(i)) && i + 1 < to && isLow(t.charCodeAt(i + 1)) ? i + 2 : i + 1;
    if (inRuns(runs, i))
      out.big.push(i, j);
    else if (plainToo)
      out.plain.push(i, j);
    i = j;
  }
}
function sizeAll(text, sized) {
  const t = str(text);
  const out = { big: [], plain: [], settled: -1 };
  const runs = emojiRuns(t);
  if (sized || runs.length > 0)
    eachCharacter(t, runs, 0, t.length, sized, out);
  return out;
}
function sizeEdits(prev, next, sized, fresh, selStart = -1, selEnd = -1, caret = -1, settled = -1) {
  const a = str(prev);
  const b = str(next);
  const out = { big: [], plain: [], settled: -1 };
  const now = emojiRuns(b);
  if (!sized && now.length === 0)
    return out;
  if (fresh) {
    out.big = now;
    if (sized)
      for (let r = 0, at2 = 0;r <= now.length; r += 2) {
        const end = r < now.length ? now[r] : b.length;
        if (end > at2)
          out.plain.push(at2, end);
        at2 = r < now.length ? now[r + 1] : end;
      }
    return out;
  }
  if (a === b)
    return out;
  const shift = b.length - a.length;
  const halves = (t, i) => i > 0 && i < t.length && isLow(t.charCodeAt(i)) && isHigh(t.charCodeAt(i - 1));
  const fits = (at2, cut, put) => at2 >= 0 && cut >= 0 && put >= 0 && at2 + cut <= a.length && at2 + put <= b.length && !halves(a, at2) && !halves(a, at2 + cut) && !halves(b, at2) && !halves(b, at2 + put) && a.slice(0, at2) === b.slice(0, at2) && a.slice(at2 + cut) === b.slice(at2 + put);
  let p = -1;
  let q = -1;
  let typed = false;
  if (selEnd > selStart) {
    if (fits(selStart, selEnd - selStart, shift + selEnd - selStart)) {
      p = selStart;
      q = selEnd + shift;
    }
  } else if (selStart >= 0 && selEnd === selStart) {
    if (shift > 0 && caret === selStart + shift && fits(selStart, 0, shift)) {
      p = selStart;
      q = caret;
      typed = true;
    } else if (shift < 0 && (caret === selStart || selStart - caret === -shift) && fits(caret, -shift, 0))
      p = q = caret;
  }
  if (p < 0)
    return sizeAll(b, sized);
  const was = sized ? emojiRuns(a) : [];
  const typingOn = typed && settled === p && p > 0 && b.charCodeAt(p - 1) !== 10 && !inRuns(was, p - 1);
  if (typed)
    out.settled = q;
  else
    eachCharacter(b, now, p, q, sized, out);
  let start = 0;
  let kind = 0;
  let zone = 0;
  for (let i = 0;i <= b.length; i++) {
    let k = 0;
    const z = i < p ? 0 : i < q ? 1 : 2;
    if (i < b.length) {
      const want = inRuns(now, i);
      if (z === 1)
        k = !typed ? 0 : want ? 1 : sized && !typingOn ? 2 : 0;
      else if (inRuns(was, z === 0 ? i : i - shift) !== want)
        k = want ? 1 : 2;
    }
    if (k !== kind || z !== zone || i === b.length) {
      if (kind === 1)
        out.big.push(start, i);
      else if (kind === 2)
        out.plain.push(start, i);
      start = i;
      kind = k;
      zone = z;
    }
  }
  return out;
}
var ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function escapeText(s) {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]).replace(/\n/g, "<br>");
}
function wrapRuns(t, open, close, escape) {
  if (!MAYBE.test(t))
    return null;
  let out = "";
  let plain = 0;
  let any = false;
  for (let i = 0;i < t.length; ) {
    let j = emojiEnd(t, i);
    if (j === i) {
      i++;
      continue;
    }
    for (let next = emojiEnd(t, j);next !== j; next = emojiEnd(t, j))
      j = next;
    const before = t.slice(plain, i);
    out += (escape ? escapeText(before) : before) + open + t.slice(i, j) + close;
    plain = i = j;
    any = true;
  }
  if (!any)
    return null;
  const rest = t.slice(plain);
  return out + (escape ? escapeText(rest) : rest);
}
function emojiHtml(text, html, px) {
  const size = Math.round(Number(px));
  if (!(size >= 1 && size <= 512))
    return "";
  const open = '<span style="font-size:' + size + 'px">';
  const close = "</span>";
  const linked = str(html);
  if (linked === "") {
    const body = wrapRuns(str(text), open, close, true);
    return body === null ? "" : '<span style="white-space:pre-wrap">' + body + "</span>";
  }
  if (!MAYBE.test(linked))
    return "";
  const parts = linked.split(/(<[^>]*>)/);
  let out = "";
  let any = false;
  for (let p = 0;p < parts.length; p++) {
    const part = parts[p];
    const sized = p % 2 === 1 ? null : wrapRuns(part, open, close, false);
    if (sized === null)
      out += part;
    else {
      out += sized;
      any = true;
    }
  }
  return any ? out : "";
}
export {
  sizeEdits,
  sizeAll,
  jumboEmoji,
  emojiRuns,
  emojiHtml,
  emojiEnd,
  JUMBO_MAX
};
