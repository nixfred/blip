// A day or a time in a message: where it is, and which one it means.
//
// Messages underlines them and a click offers an event. linkify() in thread.ts asks here, and anchors
// each as an event link (event-links.ts). Bun only, like address-find.ts.
//
// It guesses as narrowly as the address finder: English words, and numbers only where something
// beside them says what they are. "24/7", "3/4 cup", "5 people" and "John 3:16" stay words. What is
// `weak` below counts only right beside the other half: "sat" is a verb, "sat at 5" is a day.

import type { When } from "./event-links";

export interface DateSpan { start: number; end: number; when: When }

const MAX_TEXT = 20000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const DAY = "(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)";
const MONTH = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)";
const NTH = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(?:,?\\s+(20\\d\\d)(?![\\d:]))?";
const PART = "(?:\\s+(morning|afternoon|evening|night))?";
const EDGE = "(?<![\\w/.:$#@'’-])";
const STOP = "(?![\\w%$]|[/:.-]\\d|['’]\\w)";
const re = (body: string) => new RegExp(EDGE + body + STOP, "gi");

const NUMERIC = "(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?";
const DATE_NUMERIC = re(`(?:${DAY}\\.?,?\\s+)?${NUMERIC}`);
const DATE_MONTH = re(`(?:${DAY}\\.?,?\\s+)?${MONTH}\\.?\\s+${NTH}${YEAR}`);
const DATE_MONTH_AFTER = re(`(?:${DAY}\\.?,?\\s+)?${NTH}\\s+(?:of\\s+)?${MONTH}${YEAR}`);
const DATE_ISO = re("(20\\d\\d)-(\\d\\d)-(\\d\\d)");
const DATE_WEEKDAY = re(`(?:(this|next)\\s+)?${DAY}${PART}`);
const DATE_NEAR = re(`(today|tonight|tomorrow|tmrw)${PART}`);

const MERIDIEM = "([ap])(?:\\.m\\.|\\.?m\\b)";
const CLOCK = `(?:(noon|midnight)|(\\d{1,2})(?::(\\d\\d))?(?:\\s?${MERIDIEM})?)`;
const TIME_RANGE = re(`(?:(from|between)\\s+)?${CLOCK}\\s*(?:-|–|—|\\bto\\b|\\buntil\\b|\\btill?\\b|\\band\\b)\\s*${CLOCK}`);
const TIME_ONE = re(`(?:(at|around|by|before|after|until|til|from|starting)\\s+|(@)\\s*)?${CLOCK}`);

interface Day { y: number; m: number; d: number }
interface Clock { h: number; min: number; half: "a" | "p" | ""; bare: boolean }
interface Piece { start: number; end: number; weak: boolean }
/** `verb`: "sat at 5" and "wed" in small letters are words, unless the time beside them is a plain one. */
interface DatePiece extends Piece { day: Day; hint: "a" | "p" | ""; verb?: boolean }
interface TimePiece extends Piece { from: Clock; to: Clock | null }

const at = (day: Day) => new Date(day.y, day.m - 1, day.d);
const dayOf = (date: Date): Day => ({ y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() });
const plus = (day: Day, n: number): Day => dayOf(new Date(day.y, day.m - 1, day.d + n));
const real = (day: Day) => { const back = dayOf(at(day)); return back.m === day.m && back.d === day.d; };
const packDay = (day: Day) => `${day.y}${String(day.m).padStart(2, "0")}${String(day.d).padStart(2, "0")}`;
const packClock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}${String(minutes % 60).padStart(2, "0")}`;

/** The year nobody wrote: the one that puts the day nearest, up to four months back or eight ahead. */
function yearFor(m: number, d: number, sent: Day): Day {
  for (const y of [sent.y - 1, sent.y, sent.y + 1]) {
    const days = (at({ y, m, d }).getTime() - at(sent).getTime()) / 86400000;
    if (days >= -122 && days < 244) return { y, m, d };
  }
  return { y: sent.y, m, d };
}

function dated(m: number, d: number, year: string | undefined, sent: Day): Day | null {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const day = year ? { y: Number(year.length === 2 ? "20" + year : year), m, d } : yearFor(m, d, sent);
  return real(day) ? day : null;
}

const half = (part: string | undefined): "a" | "p" | "" => !part ? "" : /morning/i.test(part) ? "a" : "p";
const monthOf = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

function findDates(text: string, sent: Day, dayFirst: boolean): DatePiece[] {
  const out: DatePiece[] = [];
  const add = (m: RegExpMatchArray, day: Day | null, weak: boolean, hint: "a" | "p" | "" = "") => {
    const start = m.index!, end = start + m[0].length;
    if (day && !out.some((p) => start < p.end && p.start < end)) out.push({ start, end, day, weak, hint });
  };
  for (const m of text.matchAll(DATE_ISO)) add(m, dated(Number(m[2]), Number(m[3]), m[1], sent), false);
  for (const m of text.matchAll(DATE_MONTH)) {
    // "may 5 of us come", "mar 3": those are words until they are written as names
    if (/^(?:may|mar|march)$/i.test(m[2]!) && !/^[A-Z]/.test(m[2]!)) continue;
    if (/^\s+(?:of us|people|or|more)\b/i.test(text.slice(m.index! + m[0].length))) continue;
    add(m, dated(monthOf(m[2]!), Number(m[3]), m[4], sent), false);
  }
  for (const m of text.matchAll(DATE_MONTH_AFTER)) {
    if (!/^[A-Z]/.test(m[3]!)) continue;
    add(m, dated(monthOf(m[3]!), Number(m[2]), m[4], sent), false);
  }
  for (const m of text.matchAll(DATE_NUMERIC)) {
    const [month, day] = dayFirst ? [m[3], m[2]] : [m[2], m[3]];
    const said = !!m[1] || !!m[4] || /\b(?:on|by|until|till?|before|after|since|starting|through|thru)\s+$/i.test(text.slice(Math.max(0, m.index! - 12), m.index!));
    add(m, dated(Number(month), Number(day), m[4], sent), !said);
  }
  for (const m of text.matchAll(DATE_WEEKDAY)) {
    if (/\b(?:last|past|every|each)\s+$/i.test(text.slice(Math.max(0, m.index! - 8), m.index!))) continue;
    const today = at(sent).getDay();
    const wanted = WEEKDAYS.findIndex((w) => w.startsWith(m[2]!.slice(0, 3).toLowerCase()));
    let ahead = (wanted - today + 7) % 7 || 7;
    // "next Friday" on a Monday is not this week's
    if (/^next$/i.test(m[1] ?? "") && ((today + 6) % 7) + ahead < 7) ahead += 7;
    add(m, plus(sent, ahead), m[2]!.length < 6 && !m[1] && !m[3], half(m[3]));
    const last = out[out.length - 1];
    if (last && last.start === m.index && /^(?:sat|sun|wed)$/.test(m[2]!)) last.verb = true;
  }
  for (const m of text.matchAll(DATE_NEAR)) {
    const word = m[1]!.toLowerCase();
    const later = word === "tomorrow" || word === "tmrw";
    add(m, plus(sent, later ? 1 : 0), !later, word === "tonight" ? "p" : half(m[2]));
  }
  return out;
}

function clock(m: RegExpMatchArray, i: number): Clock | null {
  if (m[i]) return { h: 12, min: 0, half: /noon/i.test(m[i]!) ? "p" : "a", bare: false };
  const h = Number(m[i + 1]), min = m[i + 2] === undefined ? 0 : Number(m[i + 2]);
  const said = (m[i + 3] ?? "").toLowerCase() as "a" | "p" | "";
  if (min > 59 || h > 23 || (said !== "" && (h < 1 || h > 12))) return null;
  return { h, min, half: said, bare: m[i + 2] === undefined && said === "" };
}

function findTimes(text: string): TimePiece[] {
  const out: TimePiece[] = [];
  const closed = (end: number) => /^\s*(?:$|[.,!?;)\n])/.test(text.slice(end));
  for (const m of text.matchAll(TIME_RANGE)) {
    const from = clock(m, 2), to = clock(m, 6);
    if (!from || !to) continue;
    const joinedByAnd = /\band\b/i.test(m[0]);
    if (joinedByAnd && !/^between$/i.test(m[1] ?? "")) continue;
    if ((from.bare && from.h === 0) || (to.bare && to.h === 0)) continue;
    // "we won 5-4 Friday": two bare hours are a stretch of up to ten
    if (from.bare && to.bare && (to.h - from.h + 12) % 12 > 10) continue;
    const start = m.index!, end = start + m[0].length;
    // "from 5 to 6" at the end of what is said; "5-6" only beside a day
    const weak = from.bare && to.bare && !(m[1] && closed(end) && from.h <= 12 && to.h <= 12);
    out.push({ start, end, from, to, weak });
  }
  for (const m of text.matchAll(TIME_ONE)) {
    const from = clock(m, 3);
    const start = m.index!, end = start + m[0].length;
    if (!from || out.some((p) => start < p.end && p.start < end)) continue;
    const lead = m[1] ?? m[2];
    if (from.bare && (!lead || from.h === 0 || from.h > 12)) continue;
    const weak = from.bare ? !(/^(?:at|@)$/i.test(lead!) && closed(end))
      : from.half === "" && !lead && from.min % 5 !== 0;            // a verse, a ratio, a score
    out.push({ start, end, from, to: null, weak });
  }
  return out;
}

/** Minutes past midnight. Nobody says which half of the day when it is plain: 5 is the afternoon, 9 the morning. */
function minutes(c: Clock, hint: "a" | "p" | ""): number {
  const side = c.half || (c.h > 12 || c.h === 0 ? "" : hint || (c.h >= 8 && c.h < 12 ? "a" : "p"));
  const h = side === "p" ? c.h % 12 + 12 : side === "a" ? c.h % 12 : c.h;
  return h * 60 + c.min;
}

function whenOf(day: Day, time: TimePiece | null, hint: "a" | "p" | ""): When {
  if (!time) return { day: packDay(day), start: "", endDay: "", end: "" };
  let from = minutes(time.from, hint);
  if (!time.to) return { day: packDay(day), start: packClock(from), endDay: "", end: "" };
  let to = minutes(time.to, hint);
  if (time.from.half === "" && time.to.half !== "" && time.from.h <= 12 && time.from.h > 0) {
    // "5-6pm" is 5pm, "11-1pm" is 11am
    from = minutes({ ...time.from, half: time.to.half }, "");
    if (from >= to) from = (from + 720) % 1440;
  } else if (time.to.half === "" && time.to.h <= 12 && time.to.h > 0) {
    // the next one after it starts: "9-5"
    to = (time.to.h % 12) * 60 + time.to.min;
    while (to <= from) to += 720;
  }
  if (to <= from) to += 1440;
  return { day: packDay(day), start: packClock(from), endDay: packDay(to >= 1440 ? plus(day, 1) : day), end: packClock(to % 1440) };
}

const JOIN = /^(?:[\s,]*|[\s,]*(?:[-–—@]|\b(?:at|on|from|around|by|starting)\b)[\s,]*)$/i;

/** Every day and time in a message sent at `ts`, in order. A day and a time that stand apart are one
 *  event when there is one day to choose from: "Wednesday 12/30, at the rink from 5-5:50". */
export function findWhens(text: string, ts: string, dayFirst = false): DateSpan[] {
  const sentAt = new Date(ts);
  if (Number.isNaN(sentAt.getTime()) || !text || text.length > MAX_TEXT || !/\d|day|noon|night|tomorrow|tmrw|mon|tue|wed|thu|fri|sat|sun/i.test(text)) return [];
  const sent = dayOf(sentAt);
  let dates = findDates(text, sent, dayFirst);
  let times = findTimes(text).filter((t) => !dates.some((d) => t.start < d.end && d.start < t.end));
  const out: DateSpan[] = [];
  const joined: { date: DatePiece; time: TimePiece }[] = [];
  for (const date of dates) {
    const time = times.find((t) => !joined.some((j) => j.time === t) && !(date.verb && t.from.bare && !t.to)
      && JOIN.test(t.start >= date.end ? text.slice(date.end, t.start) : t.end <= date.start ? text.slice(t.end, date.start) : "x"));
    if (time) joined.push({ date, time });
  }
  for (const { date, time } of joined)
    out.push({ start: Math.min(date.start, time.start), end: Math.max(date.end, time.end), when: whenOf(date.day, time, date.hint) });
  dates = dates.filter((d) => !d.weak || joined.some((j) => j.date === d));
  times = times.filter((t) => !t.weak && !joined.some((j) => j.time === t));
  for (const date of dates) {
    if (joined.some((j) => j.date === date)) continue;
    out.push({ start: date.start, end: date.end, when: whenOf(date.day, dates.length === 1 && times.length === 1 ? times[0]! : null, date.hint) });
  }
  for (const time of times) {
    const before = dates.filter((d) => d.end <= time.start).sort((a, b) => b.end - a.end)[0] ?? dates[0];
    out.push({ start: time.start, end: time.end, when: whenOf(before ? before.day : sent, time, before ? before.hint : "") });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Whether 5/12 is the fifth of December here, from the locale's region. */
export function dayComesFirst(env: Record<string, string | undefined> = process.env): boolean {
  const region = /^[a-z]+[_-]([A-Z]{2})/.exec(env.LC_ALL || env.LC_TIME || env.LANG || "")?.[1] ?? "US";
  return !["US", "CA", "PH"].includes(region);
}
