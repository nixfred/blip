import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addEvent, eventRequest, fold, icsFor } from "./calendar-event";

const event = { title: "Practice; for Sam", place: "1 Other St, Troy, NY 12180", day: "20261230", start: "1700", endDay: "20261230", end: "1750" };

function desk(handler: string) {
  const home = mkdtempSync(join(tmpdir(), "blip-event-"));
  const run = join(home, "run"), apps = join(home, "share/applications"), down = join(home, "Downloads");
  mkdirSync(run, { mode: 0o700 }); mkdirSync(apps, { recursive: true }); mkdirSync(down);
  writeFileSync(join(apps, "agenda.desktop"), "[Desktop Entry]\nName=Agenda\nStartupWMClass=agenda-app\n");
  const started: string[][] = [];
  const spawnSync = ((cmd: string) => ({ status: 0, stdout: cmd === "xdg-mime" ? handler : down + "\n" })) as never;
  const spawn = ((cmd: string, args: string[]) => { started.push([cmd, ...args]); return { on() {}, unref() {} }; }) as never;
  return { home, run, down, started, add: (v: unknown) => addEvent(v, spawnSync, spawn, { HOME: home, XDG_RUNTIME_DIR: run, XDG_DATA_HOME: join(home, "share"), XDG_DATA_DIRS: "" }) };
}

test("the file says when in UTC, a whole day as a day, and escapes what was typed", () => {
  const text = icsFor(eventRequest(event)!, "u@blip", new Date("2026-12-22T00:00:00Z"));
  expect(text).toContain("DTSTART:20261230T170000Z\r\nDTEND:20261230T175000Z\r\nSUMMARY:Practice\\; for Sam\r\nLOCATION:1 Other St\\, Troy\\, NY 12180\r\n");
  const day = icsFor(eventRequest({ ...event, day: "20261231", start: "", endDay: "", end: "" })!, "u@blip", new Date());
  expect(day).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n");
  // no line of a message can become a line of the file
  expect(icsFor(eventRequest({ ...event, title: "a\r\nATTENDEE:mailto:x@example.com" })!, "u", new Date())).toContain("SUMMARY:a ATTENDEE:mailto:x@example.com\r\n");
  for (const l of fold("é".repeat(200)).split("\r\n")) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75);
  expect(eventRequest({ ...event, title: " " })).toBeNull();
  expect(eventRequest({ ...event, end: "1600" })).toBeNull();
});

test("the desktop's calendar gets a private file, and its words are on no command line", () => {
  const d = desk("agenda.desktop\n");
  try {
    expect(d.add(event)).toEqual({ ok: true, app: "Agenda", wmClass: "agenda-app" });
    expect(d.started.length).toBe(1);
    const [cmd, path] = d.started[0]!;
    expect(cmd).toBe("xdg-open");
    expect(path).toMatch(/\/run\/blip\/events\/event-[0-9a-f-]{36}\.ics$/);
    expect(statSync(path!).mode & 0o777).toBe(0o600);
    expect(readFileSync(path!, "utf8")).toContain("Practice");
    // it stays for the calendar to read again, and goes another day
    utimesSync(path!, 1, 1);
    d.add(event);
    expect(existsSync(path!)).toBe(false);
    expect(readdirSync(join(d.run, "blip/events")).length).toBe(1);
  } finally { rmSync(d.home, { recursive: true, force: true }); }
});

test("with no calendar the file is saved, and never over another", () => {
  const d = desk("");
  try {
    expect(d.add({ ...event, title: "../Lunch / tea" })).toEqual({ ok: true, saved: "Lunch tea.ics" });
    expect(d.add({ ...event, title: "../Lunch / tea" })).toEqual({ ok: true, saved: "Lunch tea (2).ics" });
    expect(d.started).toEqual([]);
    expect(readdirSync(d.down).sort()).toEqual(["Lunch tea (2).ics", "Lunch tea.ics"]);
  } finally { rmSync(d.home, { recursive: true, force: true }); }
});
