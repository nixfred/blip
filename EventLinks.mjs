// event-links.ts
var LINK = /^blip-event:(\d{8})(?:T(\d{4})(?:-(\d{8})T(\d{4}))?)?$/;
var isDay = (d) => {
  const m = /^(\d{4})(\d\d)(\d\d)$/.exec(d);
  if (!m)
    return false;
  const back = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return back.getMonth() + 1 === Number(m[2]) && back.getDate() === Number(m[3]);
};
var isClock = (c) => /^(?:[01]\d|2[0-3])[0-5]\d$/.test(c);
function validWhen(w) {
  const v = w;
  if (!v || typeof v !== "object" || !isDay(String(v.day)))
    return false;
  if (v.start === "")
    return v.end === "" && v.endDay === "";
  if (!isClock(String(v.start)))
    return false;
  if (v.end === "")
    return v.endDay === "";
  return isClock(String(v.end)) && isDay(String(v.endDay)) && v.endDay + v.end > v.day + v.start;
}
function eventHref(w) {
  if (!validWhen(w))
    return "";
  return "blip-event:" + w.day + (w.start ? "T" + w.start : "") + (w.end ? "-" + w.endDay + "T" + w.end : "");
}
function eventWhen(href) {
  const m = LINK.exec(typeof href === "string" ? href : "");
  const w = m ? { day: m[1], start: m[2] || "", endDay: m[3] || "", end: m[4] || "" } : null;
  return validWhen(w) ? w : null;
}
function isEventLink(href) {
  return eventWhen(href) !== null;
}
function eventLinks(html) {
  const out = [];
  const anchors = /<a href="(blip-event:[^"]*)">/g;
  const markup = typeof html === "string" ? html : "";
  for (let m = anchors.exec(markup);m !== null; m = anchors.exec(markup))
    if (isEventLink(m[1]) && out.indexOf(m[1]) < 0)
      out.push(m[1]);
  return out;
}
function firstAhead(links, now) {
  for (let i = 0;i < links.length; i++) {
    const w = eventWhen(links[i]);
    if (!w)
      continue;
    const end = w.start === "" ? w : whenFrom(w.day, w.start, w.end);
    const last = w.start === "" ? shiftDay(w.day, 1) + "0000" : end.endDay + end.end;
    if (new Date(Number(last.slice(0, 4)), Number(last.slice(4, 6)) - 1, Number(last.slice(6, 8)), Number(last.slice(8, 10)), Number(last.slice(10))).getTime() <= now)
      continue;
    for (let j = 0;w.start === "" && j < links.length; j++)
      if (links[j].indexOf("blip-event:" + w.day + "T") === 0)
        return j;
    return i;
  }
  return 0;
}
var ASIDE = /^(?:(?:hey|hi|ok(?:ay)?|so|and|also|but|yes|yeah|sure|sounds good|fyi|just|please|reminder|don'?t forget(?: about)?|remember|are you|you|we|i|i'm|we're|we are|i am|there'?s|there is|it'?s|can|could|should|shall|would|will|do|does|did|want to|wanna|would like to|need to|have to|like to|let'?s|lets|how about|what about|any (?:concerns|thoughts|objections|issues|problems?) (?:with|about|on|to)|is|are|if|that|adding|scheduling|having|doing|setting up|set up|schedule|add|have|free|available|a|an|the|our|my|for)(?=[\s,:!-]|$)[\s,:!-]*)+/i;
var TRAILS = /(?:[\s,;:.!?(–—-]|\b(?:on|at|from|by|for|is|are|the|this|next|to|and|of|starting|around|between|until|in)\b)+$/i;
function eventTitle(html, name) {
  const plain = String(html || "").replace(/<a href="blip-event:[^"]*">[\s\S]*?<\/a>/g, "\x01").replace(/<br>/g, `
`).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  const line = plain.split(/\n|(?:[.!?]\s+)/).filter((l) => l.indexOf("\x01") >= 0)[0] || "";
  const pieces = line.split("\x01").map((p) => p.replace(/’/g, "'").replace(/^[\s,;:.!?)–—-]+/, "").replace(TRAILS, "").replace(ASIDE, "").replace(TRAILS, "").trim());
  const said = pieces.filter((p) => /[a-z\u00c0-\uffff]{3}/i.test(p))[0] || "";
  if (said === "")
    return String(name || "").trim() === "" ? "" : "Event with " + String(name).trim().slice(0, 80);
  const short = said.length <= 60 ? said : said.slice(0, 60).replace(/\s+\S*$/, "");
  return short.charAt(0).toUpperCase() + short.slice(1);
}
function parseClock(text) {
  const m = /^\s*(\d{1,2})(?:[:.]?(\d\d))?\s*(?:([ap])\.?m?\.?)?\s*$/i.exec(String(text === undefined || text === null ? "" : text));
  if (!m)
    return "";
  let h = Number(m[1]);
  const side = (m[3] || "").toLowerCase();
  if (side !== "" && (h < 1 || h > 12))
    return "";
  if (side === "p")
    h = h % 12 + 12;
  else if (side === "a")
    h = h % 12;
  else if (h >= 1 && h < 8 && m[1].length === 1)
    h += 12;
  const out = (h < 10 ? "0" : "") + h + (m[2] || "00");
  return isClock(out) ? out : "";
}
function clockText(c, twelve) {
  if (!isClock(c))
    return "";
  const h = Number(c.slice(0, 2));
  return twelve ? (h % 12 || 12) + ":" + c.slice(2) + (h < 12 ? " AM" : " PM") : c.slice(0, 2) + ":" + c.slice(2);
}
function shiftDay(day, by) {
  if (!isDay(day))
    return "";
  const d = new Date(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6)) + by);
  const two = (n) => (n < 10 ? "0" : "") + n;
  return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate());
}
function whenFrom(day, start, end) {
  let w;
  if (start === "")
    w = { day, start: "", endDay: "", end: "" };
  else {
    const last = end !== "" ? end : (Number(start.slice(0, 2)) + 1) % 24 < 10 ? "0" + (Number(start.slice(0, 2)) + 1) % 24 + start.slice(2) : Number(start.slice(0, 2)) + 1 + start.slice(2);
    w = { day, start, endDay: last > start ? day : shiftDay(day, 1), end: last };
  }
  return validWhen(w) ? w : null;
}
export {
  whenFrom,
  validWhen,
  shiftDay,
  parseClock,
  isEventLink,
  firstAhead,
  eventWhen,
  eventTitle,
  eventLinks,
  eventHref,
  clockText
};
