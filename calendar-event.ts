#!/usr/bin/env bun
// An event for the desktop's calendar: {"title","place","day","start","endDay","end"} on stdin becomes an
// .ics file, and whatever this desktop opens those with gets it (`text/calendar`). The calendar asks which
// of its calendars to put it in. With none set up the file goes to Downloads, where any web calendar can
// import it from. `--app` only says which application that is,
// and whether the card may look places up (place-search.ts).
//
// The words come from a message: they are in the file (0600, in the session's own memory-backed folder)
// and on no command line. Bun only.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { validWhen, type When } from "./event-links";
import { placeSearchOn } from "./place-search";

export interface EventRequest extends When { title: string; place: string }
export interface CalendarApp { id: string; name: string; wmClass: string }
export interface EventReply { ok: boolean; app?: string; wmClass?: string; saved?: string; error?: string }

const DAY_MS = 86400000;
const line = (v: unknown, most: number) => (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, most);

export function eventRequest(value: unknown): EventRequest | null {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const when = { day: v.day, start: v.start, endDay: v.endDay, end: v.end } as When;
  const title = line(v.title, 200);
  return title !== "" && validWhen(when) ? { ...when, title, place: line(v.place, 300) } : null;
}

const escaped = (v: string) => v.replace(/[\\;,]/g, "\\$&");
/** No line is longer than 75 bytes; the next one starts with a space (RFC 5545, 3.1). */
export function fold(text: string): string {
  let out = "", used = 0;
  for (const c of text) {
    const size = Buffer.byteLength(c);
    if (used + size > 74) { out += "\r\n "; used = 1; }
    out += c; used += size;
  }
  return out;
}
const utc = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, "");
const moment = (day: string, clock: string) =>
  new Date(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6)), Number(clock.slice(0, 2)), Number(clock.slice(2)));

export function icsFor(e: EventRequest, uid: string, now: Date): string {
  const next = new Date(Number(e.day.slice(0, 4)), Number(e.day.slice(4, 6)) - 1, Number(e.day.slice(6)) + 1);
  const dayAfter = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, "0")}${String(next.getDate()).padStart(2, "0")}`;
  const times = e.start === ""
    ? [`DTSTART;VALUE=DATE:${e.day}`, `DTEND;VALUE=DATE:${dayAfter}`]
    : [`DTSTART:${utc(moment(e.day, e.start))}`, `DTEND:${utc(e.end ? moment(e.endDay, e.end) : new Date(moment(e.day, e.start).getTime() + 3600000))}`];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Blip//Blip//EN", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${utc(now)}`,
    ...times, `SUMMARY:${escaped(e.title)}`, ...(e.place ? [`LOCATION:${escaped(e.place)}`] : []), "END:VEVENT", "END:VCALENDAR", ""].map(fold).join("\r\n");
}

/** What opens .ics files here, null when nothing does (a stock Omarchy). */
export function calendarApp(run: typeof spawnSync = spawnSync, env = process.env): CalendarApp | null {
  const id = String(run("xdg-mime", ["query", "default", "text/calendar"], { encoding: "utf8", timeout: 5000 }).stdout ?? "").trim();
  if (!/^[A-Za-z0-9._ -]+\.desktop$/.test(id)) return null;
  const roots = [env.XDG_DATA_HOME || join(env.HOME || homedir(), ".local/share"), ...(env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":")];
  for (const root of roots) {
    let entry: string;
    try { entry = readFileSync(join(root, "applications", id), "utf8"); } catch { continue; }
    const value = (key: string) => new RegExp(`^${key}=(.*)$`, "m").exec(entry)?.[1]?.trim() ?? "";
    const wmClass = value("StartupWMClass") || id.replace(/\.desktop$/, "");
    return { id, name: line(value("Name"), 60) || "your calendar", wmClass: /^[A-Za-z0-9._-]+$/.test(wmClass) ? wmClass : "" };
  }
  return null;
}

/** A folder of ours alone, and what an earlier day left in it gone. The file itself has to stay a while:
 *  the calendar reads it again when its own question is answered. */
function eventFolder(base: string): string {
  const own = (path: string) => {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    const s = lstatSync(path);
    if (!s.isDirectory() || s.uid !== process.getuid!() || (s.mode & 0o077) !== 0) throw new Error("untrusted folder");
  };
  own(join(base, "blip"));
  const folder = join(base, "blip", "events");
  own(folder);
  for (const name of readdirSync(folder)) {
    if (!/^event-[0-9a-f-]{36}\.ics$/.test(name)) continue;
    const path = join(folder, name);
    try {
      if (Date.now() - lstatSync(path).mtimeMs > DAY_MS) rmSync(path, { force: true });
    } catch {}
  }
  return folder;
}

/** "Name.ics", or "Name (2).ics": nothing is ever replaced. */
export function saveIn(folder: string, title: string, text: string): string {
  const stem = title.replace(/[/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "").trim().slice(0, 80) || "Event";
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? `${stem}.ics` : `${stem} (${n}).ics`;
    try { writeFileSync(join(folder, name), text, { flag: "wx", mode: 0o600 }); return name; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  throw new Error("too many files of that name");
}

export function addEvent(value: unknown, run: typeof spawnSync = spawnSync, start: typeof spawn = spawn, env = process.env): EventReply {
  const e = eventRequest(value);
  if (!e) return { ok: false, error: "The event needs a title and a time" };
  const uid = randomUUID();
  const text = icsFor(e, `${uid}@blip`, new Date());
  const app = calendarApp(run, env);
  if (!app) {
    const said = String(run("xdg-user-dir", ["DOWNLOAD"], { encoding: "utf8", timeout: 5000 }).stdout ?? "").trim();
    const folder = said !== "" && existsSync(said) ? said : join(env.HOME || homedir(), "Downloads");
    mkdirSync(folder, { recursive: true });
    return { ok: true, saved: saveIn(folder, e.title, text) };
  }
  const runtime = env.XDG_RUNTIME_DIR;
  if (!runtime) return { ok: false, error: "There is no session folder for the event" };
  const path = join(eventFolder(runtime), `event-${uid}.ics`);
  writeFileSync(path, text, { flag: "wx", mode: 0o600 });
  const child = start("xdg-open", [path], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
  return { ok: true, app: app.name, wmClass: app.wmClass };
}

if (import.meta.main) {
  (async () => {
    let reply: unknown;
    try {
      reply = process.argv[2] === "--app" ? { app: calendarApp()?.name ?? "", places: placeSearchOn() } : addEvent(JSON.parse((await Bun.stdin.text()).slice(0, 8192)));
    } catch { reply = { ok: false, error: "The event could not be made" }; }
    process.stdout.write(JSON.stringify(reply) + "\n");
  })();
}
