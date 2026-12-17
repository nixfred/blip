#!/usr/bin/env bun
// A street address clicked in Blip opens as a window of its own: the desktop's web map in a browser
// app window (no tabs, no address bar), floating, centred on the display, half its width and half its
// height. Run by BlipView.openMap with the address on stdin; `map_window=browser` in bridge.conf turns
// it off and the map opens the way the desktop opens any `geo:` link.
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
//
// The class is the browser's: `chrome-<host>_<path with / as _>-<profile>`, the query left out. For
// Google's template the address is in the PATH, so it is in the class (`chrome-www.google.com__maps_
// search_418%20W…-Default`); the rule names only the part before it. Nothing here prints, logs or keeps
// the address: it arrives on stdin and leaves once, in the page's address on the browser's argv, which is
// the documented exception for a link the reader clicked.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeSync } from "node:fs";
import { MAX_QUERY, mapHref } from "./address-links";

/** Of the display's width, and of its height: a quarter of the screen, in the screen's own shape. */
export const FRACTION = 0.5;
/** A map narrower than this is mostly its own side panel, so a small display gives it more of itself. */
export const MIN_WIDTH = 960;
/** Never more of the display than this, each way. */
export const MOST = 0.9;
export const RULE_NAME = "blip-map";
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

export interface Box { w: number; h: number }

/** The window's size on the display that has the keyboard, from `hyprctl monitors -j`: FRACTION of it
 *  each way, in layout pixels (the monitor's own pixels over its scale; a turned monitor is its other
 *  way round). null for an answer with no usable monitor. */
export function windowBox(monitors: unknown): Box | null {
  if (!Array.isArray(monitors)) return null;
  const usable = monitors.filter((m) => m && typeof m === "object"
    && Number((m as any).width) > 0 && Number((m as any).height) > 0 && Number((m as any).scale) > 0);
  const m: any = usable.find((x: any) => x.focused === true) ?? usable[0];
  if (!m) return null;
  let width = Number(m.width) / Number(m.scale), height = Number(m.height) / Number(m.scale);
  if (Number(m.transform) % 2 === 1) [width, height] = [height, width];
  const share = Math.min(MOST, Math.max(FRACTION, MIN_WIDTH / width));
  const w = Math.round(width * share), h = Math.round(height * share);
  return w >= 200 && h >= 150 ? { w, h } : null;
}

/** The rule, as the Lua `hyprctl eval` runs. Only a dot of the class needs escaping (classPart). */
export function ruleLua(part: string, box: Box): string {
  const pattern = "^.*" + part.replace(/\./g, "\\\\.") + ".*$";
  return `hl.window_rule({ name = "${RULE_NAME}", match = { class = "${pattern}" }, float = true, center = true, `
    + `size = { ${box.w}, ${box.h} } })`;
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
 *  `announce` is told the class part once the window's place is set and before the browser starts. */
export async function openMapWindow(address: string, d: Desktop, announce: (part: string) => void = () => {}): Promise<{ status: number; part: string }> {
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
  const url = pageUrl(template, address), part = classPart(template);
  if (url === "" || part === "") return no;
  const monitors = d.ask("hyprctl", ["monitors", "-j"]);
  let box: Box | null = null;
  try { box = monitors.status === 0 ? windowBox(JSON.parse(monitors.stdout)) : null; } catch (_) { box = null; }
  if (!box) return no;
  const rule = d.ask("hyprctl", ["eval", ruleLua(part, box)]);
  if (rule.status !== 0 || rule.stdout.trim() !== "ok") return no;
  announce(part);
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
    const address = (await Bun.stdin.text()).slice(0, MAX_QUERY * 4).split("\n")[0]!.trim();
    const out = await openMapWindow(address, real, (part) => { writeSync(1, JSON.stringify({ class: part }) + "\n"); });
    process.exit(out.status);
  })().catch(() => process.exit(NOT_HERE));
}
