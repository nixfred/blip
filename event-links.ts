// The link a day or a time in a message becomes, and the event made of it → EventLinks.mjs.
// Rebuild the QML module: bun build event-links.ts --target browser --format esm --outfile EventLinks.mjs
//
// `blip-event:20261230T1700-20261230T1750`: the reader's own clock, as the message means it. Nothing
// but Blip reads it: it is made here, read back here, and never leaves for the desktop.
//
// Finding it is date-find.ts, bun only. Keep this file to what QML's engine reads (address-links.ts
// says what that leaves out).

/** `day` and `endDay` are yyyymmdd, `start` and `end` hhmm. No `start` is a whole day. */
export interface When { day: string; start: string; endDay: string; end: string }

const LINK = /^blip-event:(\d{8})(?:T(\d{4})(?:-(\d{8})T(\d{4}))?)?$/;
const isDay = (d: string) => {
  const m = /^(\d{4})(\d\d)(\d\d)$/.exec(d);
  if (!m) return false;
  const back = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return back.getMonth() + 1 === Number(m[2]) && back.getDate() === Number(m[3]);
};
const isClock = (c: string) => /^(?:[01]\d|2[0-3])[0-5]\d$/.test(c);

export function validWhen(w: unknown): w is When {
  const v = w as When;
  if (!v || typeof v !== "object" || !isDay(String(v.day))) return false;
  if (v.start === "") return v.end === "" && v.endDay === "";
  if (!isClock(String(v.start))) return false;
  if (v.end === "") return v.endDay === "";
  return isClock(String(v.end)) && isDay(String(v.endDay)) && v.endDay + v.end > v.day + v.start;
}

export function eventHref(w: When): string {
  if (!validWhen(w)) return "";
  return "blip-event:" + w.day + (w.start ? "T" + w.start : "") + (w.end ? "-" + w.endDay + "T" + w.end : "");
}

export function eventWhen(href: unknown): When | null {
  const m = LINK.exec(typeof href === "string" ? href : "");
  const w = m ? { day: m[1]!, start: m[2] || "", endDay: m[3] || "", end: m[4] || "" } : null;
  return validWhen(w) ? w : null;
}
export function isEventLink(href: unknown): boolean { return eventWhen(href) !== null; }

/** The event links in a bubble's markup, in order. */
export function eventLinks(html: unknown): string[] {
  const out: string[] = [];
  const anchors = /<a href="(blip-event:[^"]*)">/g;
  const markup = typeof html === "string" ? html : "";
  for (let m = anchors.exec(markup); m !== null; m = anchors.exec(markup)) if (isEventLink(m[1]) && out.indexOf(m[1]!) < 0) out.push(m[1]!);
  return out;
}

/** Which of a message's events the card starts on when none was clicked: the first that is not over, or
 *  the first. A whole day is over when it ends; a time with no end, an hour after it. */
export function firstAhead(links: string[], now: number): number {
  for (let i = 0; i < links.length; i++) {
    const w = eventWhen(links[i]);
    if (!w) continue;
    const end = w.start === "" ? w : whenFrom(w.day, w.start, w.end)!;
    const last = w.start === "" ? shiftDay(w.day, 1) + "0000" : end.endDay + end.end;
    if (new Date(Number(last.slice(0, 4)), Number(last.slice(4, 6)) - 1, Number(last.slice(6, 8)), Number(last.slice(8, 10)), Number(last.slice(10))).getTime() <= now) continue;
    // "Saturday, doors open 5:30pm" is both the day and the time on it: the time says more
    for (let j = 0; w.start === "" && j < links.length; j++) if (links[j]!.indexOf("blip-event:" + w.day + "T") === 0) return j;
    return i;
  }
  return 0;
}

// what people say around the thing itself
const ASIDE = /^(?:(?:hey|hi|ok(?:ay)?|so|and|also|but|yes|yeah|sure|sounds good|fyi|just|please|reminder|don'?t forget(?: about)?|remember|are you|you|we|i|i'm|we're|we are|i am|there'?s|there is|it'?s|can|could|should|shall|would|will|do|does|did|want to|wanna|would like to|need to|have to|like to|let'?s|lets|how about|what about|any (?:concerns|thoughts|objections|issues|problems?) (?:with|about|on|to)|is|are|if|that|adding|scheduling|having|doing|setting up|set up|schedule|add|have|free|available|a|an|the|our|my|for)(?=[\s,:!-]|$)[\s,:!-]*)+/i;
const TRAILS = /(?:[\s,;:.!?(–—-]|\b(?:on|at|from|by|for|is|are|the|this|next|to|and|of|starting|around|between|until|in)\b)+$/i;

/** A first guess at what the event is, from the words before the first day or time in its sentence;
 *  "Event with …" when they say nothing. It is typed over in the card, so near is good enough. */
export function eventTitle(html: unknown, name: unknown): string {
  const plain = String(html || "")
    .replace(/<a href="blip-event:[^"]*">[\s\S]*?<\/a>/g, "\u0001").replace(/<br>/g, "\n").replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  const line = plain.split(/\n|(?:[.!?]\s+)/).filter((l) => l.indexOf("\u0001") >= 0)[0] || "";
  const pieces = line.split("\u0001").map((p) => p.replace(/’/g, "'").replace(/^[\s,;:.!?)–—-]+/, "").replace(TRAILS, "").replace(ASIDE, "").replace(TRAILS, "").trim());
  const said = pieces.filter((p) => /[a-z\u00c0-\uffff]{3}/i.test(p))[0] || "";
  if (said === "") return String(name || "").trim() === "" ? "" : "Event with " + String(name).trim().slice(0, 80);
  const short = said.length <= 60 ? said : said.slice(0, 60).replace(/\s+\S*$/, "");
  return short.charAt(0).toUpperCase() + short.slice(1);
}

/** "5", "5:30p", "17:30", "9 am" → hhmm, "" for anything else. A bare hour is read as in a message. */
export function parseClock(text: unknown): string {
  const m = /^\s*(\d{1,2})(?:[:.]?(\d\d))?\s*(?:([ap])\.?m?\.?)?\s*$/i.exec(String(text === undefined || text === null ? "" : text));
  if (!m) return "";
  let h = Number(m[1]);
  const side = (m[3] || "").toLowerCase();
  if (side !== "" && (h < 1 || h > 12)) return "";
  if (side === "p") h = h % 12 + 12;
  else if (side === "a") h = h % 12;
  else if (h >= 1 && h < 8 && m[1]!.length === 1) h += 12;
  const out = (h < 10 ? "0" : "") + h + (m[2] || "00");
  return isClock(out) ? out : "";
}
export function clockText(c: string, twelve: boolean): string {
  if (!isClock(c)) return "";
  const h = Number(c.slice(0, 2));
  return twelve ? (h % 12 || 12) + ":" + c.slice(2) + (h < 12 ? " AM" : " PM") : c.slice(0, 2) + ":" + c.slice(2);
}
export function shiftDay(day: string, by: number): string {
  if (!isDay(day)) return "";
  const d = new Date(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6)) + by);
  const two = (n: number) => (n < 10 ? "0" : "") + n;
  return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate());
}
/** An hour long unless said otherwise; an end before the start is the next day's. */
export function whenFrom(day: string, start: string, end: string): When | null {
  let w: When;
  if (start === "") w = { day, start: "", endDay: "", end: "" };
  else {
    const last = end !== "" ? end : (Number(start.slice(0, 2)) + 1) % 24 < 10 ? "0" + (Number(start.slice(0, 2)) + 1) % 24 + start.slice(2) : (Number(start.slice(0, 2)) + 1) + start.slice(2);
    w = { day, start, endDay: last > start ? day : shiftDay(day, 1), end: last };
  }
  return validWhen(w) ? w : null;
}
