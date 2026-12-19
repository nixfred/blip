#!/usr/bin/env bun
// A street address clicked in Blip opens as a window of its own: the desktop's web map in a browser
// app window (no tabs, no address bar), floating, centred on the display, half its width and half its
// height. Run by BlipView.openMap with the address on stdin; `map_window=off` in bridge.conf turns
// it off and the map opens the way the desktop opens any `geo:` link.
//
// Stdin is the address on one line and then, from the popout, one line of JSON: `{"monitor": name,
// "avoid": {x, y, w, h}}`, its card on its display in layout pixels. The popout is a layer above every window, so a
// map that reaches under the card is covered by it and nothing can raise it ("the map window isn't
// above the blip window", Jon, 2026-12-16: his card is 500 wide under an icon right of centre, and the
// centred map ran 58 px under it). So the map keeps clear instead: centred when the card is out of
// its way, and otherwise as near the centre as it can be beside the card (`placeWindow`).
//
// This helper answers one question and does one thing. The question: is the desktop's map a web page
// this can open in a window? Exit 3 says no, and the view opens the map the desktop's way instead, as it
// did before this file: a map APPLICATION (a `geo:` handler that is not one of KDE's `*-geo-handler`
// entries) has a window of its own, a handler entry it cannot read is not guessed at, and with no
// Hyprland, no Lua `hl.window_rule`, or no `omarchy-launch-webapp` there is nothing to float a window
// with. The thing it does: name the page, tell Hyprland how a window of that page is to be placed, print
// `{"class": …}` (what the window's class will hold, which is how the shell knows the window when it
// opens), start the browser, and exit 0. The line is printed BEFORE the browser starts: a running
// browser has the window up in a fraction of a second, and a shell told afterwards would have missed
// it. It does not wait for the window. Exit 3 after the line means the browser did not start.
//
// The window is placed by a RULE set before the browser starts, not moved after it appears: a browser
// that is already running opens the page in a window of its own process, so `exec` rules by pid never
// see it, and a window floated after it mapped has first been tiled among the reader's windows.
// Measured in a private Hyprland 0.57.2 with Chrome (2026-12-16): the rule floats, sizes and centres the
// window as it maps; a rule's `class` must match the WHOLE class, so the pattern is `^.*<part>.*$`;
// declaring the rule again under the same name is what a second open with another size got; and a size
// in percent was not understood (1050x880 for "50%" of 1280x900), so the size is worked out here.
// A rule's `move` is in the monitor's own pixels, from its corner (measured with two outputs: {100, 200}
// on an output at 1280 in the layout put the window at 1380, 200), which is also how the card is given;
// and the rule declared again with `center` after one with `move` centred the window, so one name serves.
//
// The class is the browser's: `chrome-<host>_<path with / as _>-<profile>`, the query left out. For
// Google's template the address is in the PATH, so it is in the class (`chrome-www.google.com__maps_
// search_418%20W…-Default`). The rule names only the part before it (classPart), which every map of
// that page shares. The line printed for the shell names the whole of it (classStem), because that is
// what tells the window this launch opens from a map of another address; for a page with the address
// in its query (OpenStreetMap's) the two are the same, and the shell's rule that one launch is waited
// for at a time is what keeps two of Blip's apart (address-links.ts). The address reaches no command
// but the browser's, in the page's address on its argv, the documented exception for a link the
// reader clicked; the line goes to the view over a pipe and is held in memory until the window
// appears. Nothing here logs or keeps it.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeSync } from "node:fs";
import { MAP_RULE, MAX_QUERY, mapHref } from "./address-links";

/** Of the display's width, and of its height: a quarter of the screen, in the screen's own shape. */
export const FRACTION = 0.5;
/** A map narrower than this is mostly its own side panel, so a small display gives it more of itself. */
export const MIN_WIDTH = 960;
/** Never more of the display than this, each way. */
export const MOST = 0.9;
export const RULE_NAME = MAP_RULE;
/** Where an address opens when the desktop has no map set up: OpenStreetMap's search (mapWebUrl's page). */
export const OSM_TEMPLATE = "https://www.openstreetmap.org/search?query=<Q>";
export const OPENED = 0;
export const NOT_HERE = 3;

/** What answers `geo:` links here: nothing, a web map (KDE's handlers, which pass the address on to a
 *  page), or a map application. `handler` is `xdg-mime query default`'s answer less its `.desktop`. */
export function handlerKind(handler: string): "none" | "web" | "app" {
  const h = handler.trim();
  if (h === "") return "none";
  return /^[A-Za-z0-9._-]+-geo-handler$/.test(h) ? "web" : "app";
}

/** The page a KDE geo handler opens for a search, `<Q>` where the address goes: the argument after
 *  `--query-template` on its Exec line. "" for an entry that has none, or one this cannot fill in
 *  (cartes.app's takes the whole link, `<URI>`). */
export function queryTemplate(desktopEntry: string): string {
  const exec = /^Exec=(.*)$/m.exec(desktopEntry);
  if (!exec) return "";
  const arg = /(?:^|\s)--query-template[ =](?:"([^"]*)"|'([^']*)'|(\S+))/.exec(exec[1]!);
  const template = arg ? (arg[1] ?? arg[2] ?? arg[3] ?? "") : "";
  return validTemplate(template) ? template : "";
}

function validTemplate(template: string): boolean {
  if (!/^https:\/\/[A-Za-z0-9.-]+\//.test(template) || /[\s"'\\\u0000-\u001f\u007f]/.test(template)) return false;
  return template.split("<Q>").length === 2 && !/[<>]/.test(template.replace("<Q>", ""));
}

/** The page for an address. "" for an address a map link is never made for (mapHref's rule). */
export function pageUrl(template: string, address: string): string {
  if (!validTemplate(template) || address.length > MAX_QUERY || mapHref(address) === "") return "";
  return template.replace("<Q>", encodeURIComponent(address.trim()).replace(/'/g, "%27"));
}

/** What the class of a browser's app window for this page holds, up to where the address starts:
 *  host, `_`, and the path with `_` for each `/`. "" when it holds anything a rule's pattern would
 *  have to escape beyond a dot, which no known map's does. */
export function classPart(template: string): string {
  if (!validTemplate(template)) return "";
  const head = template.split("<Q>")[0]!;
  const rest = head.slice("https://".length);
  const slash = rest.indexOf("/");
  const host = rest.slice(0, slash);
  const path = rest.slice(slash).split(/[?#]/)[0]!;
  const part = host + "_" + path.replace(/\//g, "_");
  return /^[A-Za-z0-9._-]+$/.test(part) ? part : "";
}

/** What the class of the app window for this very page carries: host, `_`, and the whole path with `_`
 *  for each `/`, the address included where the page has it in its path (measured with Chromium 159:
 *  the class was exactly this for addresses with accents, CJK, "#", "&", ";", "/" and 190 characters,
 *  but for an asterisk, written as "_", which mapCarries allows for). "" for a page it cannot name. */
export function classStem(page: string): string {
  const m = /^https:\/\/([A-Za-z0-9.-]+)(\/[^?#]*)/.exec(page);
  if (!m) return "";
  const stem = m[1]!.toLowerCase() + "_" + m[2]!.replace(/\//g, "_");
  return /^[A-Za-z0-9._~!*'()%-]{1,2400}$/.test(stem) ? stem : "";
}

export interface Box { w: number; h: number }
export interface Rect extends Box { x: number; y: number }
/** Where the window goes: its size, and its corner on the monitor when it is not simply centred. */
export interface Place extends Box { x?: number; y?: number }
/** Kept between the map and the card it stays clear of. */
export const GAP = 16;
/** A map narrower than this beside the card is not worth making: it is centred, under the card's edge. */
export const NARROWEST = 480;

/** The window's size on the display that has the keyboard, from `hyprctl monitors -j`: FRACTION of it
 *  each way, in layout pixels (the monitor's own pixels over its scale; a turned monitor is its other
 *  way round). null for an answer with no usable monitor. */
export function windowBox(monitors: unknown): Box | null {
  const m = focusedMonitor(monitors);
  if (!m) return null;
  let width = Number(m.width) / Number(m.scale), height = Number(m.height) / Number(m.scale);
  if (Number(m.transform) % 2 === 1) [width, height] = [height, width];
  const share = Math.min(MOST, Math.max(FRACTION, MIN_WIDTH / width));
  const w = Math.round(width * share), h = Math.round(height * share);
  return w >= 200 && h >= 150 ? { w, h } : null;
}

function focusedMonitor(monitors: unknown): any {
  if (!Array.isArray(monitors)) return null;
  const usable = monitors.filter((m) => m && typeof m === "object"
    && Number((m as any).width) > 0 && Number((m as any).height) > 0 && Number((m as any).scale) > 0);
  return usable.find((x: any) => x.focused === true) ?? usable[0] ?? null;
}

/** The part of that display windows have: its layout size less what the bar and its like reserve
 *  (`reserved` is left, top, right, bottom), in the monitor's own pixels. */
export function workArea(monitors: unknown): Rect | null {
  const m = focusedMonitor(monitors);
  if (!m) return null;
  let width = Number(m.width) / Number(m.scale), height = Number(m.height) / Number(m.scale);
  if (Number(m.transform) % 2 === 1) [width, height] = [height, width];
  const r = Array.isArray(m.reserved) ? m.reserved.map((n: unknown) => (Number(n) > 0 ? Number(n) : 0)) : [];
  const left = r[0] || 0, top = r[1] || 0, right = r[2] || 0, bottom = r[3] || 0;
  const area = { x: Math.round(left), y: Math.round(top), w: Math.round(width - left - right), h: Math.round(height - top - bottom) };
  return area.w >= 200 && area.h >= 150 ? area : null;
}

/** That display's corner in the layout, which a window's own position is counted from. */
export function monitorOrigin(monitors: unknown): { x: number; y: number } {
  const m = focusedMonitor(monitors);
  return { x: m && isFinite(Number(m.x)) ? Math.round(Number(m.x)) : 0, y: m && isFinite(Number(m.y)) ? Math.round(Number(m.y)) : 0 };
}

/** What the popout said to keep clear of, when it is a rectangle on a display. */
export function avoidRect(value: unknown): Rect | null {
  const v = value as any;
  if (!v || typeof v !== "object") return null;
  const n = [v.x, v.y, v.w, v.h].map(Number);
  if (!n.every((k) => Number.isFinite(k) && Math.abs(k) < 100000) || n[2]! <= 0 || n[3]! <= 0) return null;
  return { x: Math.round(n[0]!), y: Math.round(n[1]!), w: Math.round(n[2]!), h: Math.round(n[3]!) };
}

/** The card to keep clear of: what the popout said (`{monitor, avoid}`), when that is the display the
 *  map opens on. A popout on another display is in nobody's way. */
export function avoidFor(monitors: unknown, said: unknown): Rect | null {
  const s = said as any, m = focusedMonitor(monitors);
  if (!s || typeof s !== "object" || !m || typeof s.monitor !== "string" || s.monitor !== m.name) return null;
  return avoidRect(s.avoid);
}

/** Where the window goes in `area`. Centred, unless that reaches under `avoid` (with GAP around it):
 *  then at its size beside the card, above it or below it, whichever is the least way from the centre
 *  and still on the display; where none of those fits, narrower beside the card on the roomier side,
 *  in the same shape; and where even that is under NARROWEST, centred after all. */
export function placeWindow(area: Rect, box: Box, avoid: Rect | null): Place {
  const centred = { w: box.w, h: box.h };
  const cx = area.x + Math.round((area.w - box.w) / 2), cy = area.y + Math.round((area.h - box.h) / 2);
  if (!avoid) return centred;
  const card = { x: avoid.x - GAP, y: avoid.y - GAP, w: avoid.w + 2 * GAP, h: avoid.h + 2 * GAP };
  const under = (x: number, y: number, w: number, h: number) =>
    x < card.x + card.w && x + w > card.x && y < card.y + card.h && y + h > card.y;
  if (!under(cx, cy, box.w, box.h)) return centred;
  const within = (x: number, y: number, w: number, h: number) =>
    x >= area.x && y >= area.y && x + w <= area.x + area.w && y + h <= area.y + area.h;
  const moved = [
    { x: card.x - box.w, y: cy }, { x: card.x + card.w, y: cy },
    { x: cx, y: card.y - box.h }, { x: cx, y: card.y + card.h },
  ].filter((p) => within(p.x, p.y, box.w, box.h))
    .sort((a, b) => (Math.abs(a.x - cx) + Math.abs(a.y - cy)) - (Math.abs(b.x - cx) + Math.abs(b.y - cy)));
  if (moved.length > 0) return { ...centred, x: moved[0]!.x, y: moved[0]!.y };
  const leftRoom = card.x - area.x, rightRoom = area.x + area.w - (card.x + card.w);
  const room = Math.max(leftRoom, rightRoom);
  if (room < NARROWEST) return centred;
  const w = Math.min(box.w, room), h = Math.min(area.h, Math.round(box.h * (w / box.w)));
  return { w, h, x: leftRoom >= rightRoom ? card.x - w : card.x + card.w, y: area.y + Math.round((area.h - h) / 2) };
}

/** The rule, as the Lua `hyprctl eval` runs. Only a dot of the class needs escaping (classPart). It says
 *  `enabled = true` because the shell switches it off when the window it was for has appeared
 *  (MAP_RULE_OFF), and a rule declared again does not otherwise say it is on. */
export function ruleLua(part: string, place: Place): string {
  const pattern = "^.*" + part.replace(/\./g, "\\\\.") + ".*$";
  const where = place.x === undefined || place.y === undefined
    ? `center = true, size = { ${place.w}, ${place.h} }`
    : `center = false, size = { ${place.w}, ${place.h} }, move = { ${place.x}, ${place.y} }`;
  return `hl.window_rule({ name = "${RULE_NAME}", enabled = true, match = { class = "${pattern}" }, float = true, ${where} })`;
}

/** The handler's own entry, from the folders a desktop entry is looked for in, nearest first. */
export function entryPaths(handler: string, env: Record<string, string | undefined>): string[] {
  const home = env.XDG_DATA_HOME || (env.HOME ? `${env.HOME}/.local/share` : "");
  const dirs = [home, ...(env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":")].filter(Boolean);
  return dirs.map((d) => `${d.replace(/\/+$/, "")}/applications/${handler}.desktop`);
}

export interface Desktop {
  /** A command's exit status and what it printed; status null when it could not be run. */
  ask(cmd: string, args: string[]): { status: number | null; stdout: string };
  read(path: string): string | null;
  /** Start the browser and leave it running: false when the launcher is missing or fails at once. */
  start(cmd: string, args: string[]): Promise<boolean>;
  env: Record<string, string | undefined>;
}

/** Open `address` in the map's own window. Resolves to OPENED with the class part, or NOT_HERE.
 *  `announce` is told what this launch's window will carry in its class (classStem) once the window's
 *  place is set and before the browser starts, and with it where the window was put when that is not
 *  the centre (its corner in the layout's pixels): the host puts it there again when it appears,
 *  because the rule alone did not always (address-links.ts).
 *  `card` is what the popout said about its card (`avoidFor`), which the window keeps clear of. */
export async function openMapWindow(address: string, d: Desktop,
                                    announce: (stem: string, at: [number, number] | null) => void = () => {},
                                    card: unknown = null): Promise<{ status: number; part: string }> {
  const no = { status: NOT_HERE, part: "" };
  if (mapHref(address) === "") return no;
  const asked = d.ask("xdg-mime", ["query", "default", "x-scheme-handler/geo"]);
  const handler = asked.status === 0 ? asked.stdout.trim().replace(/\.desktop$/, "") : "";
  const kind = handlerKind(handler);
  if (kind === "app") return no;
  let template = OSM_TEMPLATE;
  if (kind === "web") {
    const entry = entryPaths(handler, d.env).map((p) => d.read(p)).find((text) => text !== null);
    template = entry ? queryTemplate(entry) : "";
  }
  const url = pageUrl(template, address), part = classPart(template), stem = classStem(url);
  if (url === "" || part === "" || stem === "") return no;
  const monitors = d.ask("hyprctl", ["monitors", "-j"]);
  let box: Box | null = null, area: Rect | null = null, avoid: Rect | null = null, origin = { x: 0, y: 0 };
  try {
    const list = monitors.status === 0 ? JSON.parse(monitors.stdout) : null;
    box = windowBox(list); area = workArea(list); avoid = avoidFor(list, card); origin = monitorOrigin(list);
  } catch (_) { box = null; }
  if (!box) return no;
  const place: Place = area ? placeWindow(area, box, avoid) : box;
  const at: [number, number] | null = place.x === undefined || place.y === undefined ? null : [origin.x + place.x, origin.y + place.y];
  const rule = d.ask("hyprctl", ["eval", ruleLua(part, place)]);
  if (rule.status !== 0 || rule.stdout.trim() !== "ok") return no;
  announce(stem, at);
  return (await d.start("omarchy-launch-webapp", [url])) ? { status: OPENED, part } : no;
}

const real: Desktop = {
  ask(cmd, args) {
    try {
      const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 4000 });
      return { status: r.error ? null : r.status, stdout: String(r.stdout || "") };
    } catch (_) { return { status: null, stdout: "" }; }
  },
  read(path) { try { return readFileSync(path, "utf8"); } catch (_) { return null; } },
  start(cmd, args) {
    // The launcher either hands the page to a running browser and exits, or becomes the browser. One
    // that fails says so within a moment (no Chromium-family browser: exit 1); after a second it is
    // taken to be the browser and left alone.
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => { if (!settled) { settled = true; resolve(ok); } };
      try {
        const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
        child.on("error", () => done(false));
        child.on("exit", (code) => done(code === 0));
        setTimeout(() => { child.unref(); done(true); }, 1000);
      } catch (_) { done(false); }
    });
  },
  env: process.env,
};

if (import.meta.main) {
  (async () => {
    const lines = (await Bun.stdin.text()).slice(0, MAX_QUERY * 4 + 400).split("\n");
    const address = lines[0]!.trim();
    let card: unknown = null;
    try { card = lines[1] && lines[1].trim() !== "" ? JSON.parse(lines[1]) : null; } catch (_) { card = null; }
    const out = await openMapWindow(address, real,
      (stem, at) => { writeSync(1, JSON.stringify(at ? { class: stem, at } : { class: stem }) + "\n"); }, card);
    process.exit(out.status);
  })().catch(() => process.exit(NOT_HERE));
}
