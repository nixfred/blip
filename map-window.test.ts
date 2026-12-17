import { describe, expect, test } from "bun:test";
import {
  FRACTION, MIN_WIDTH, MOST, NOT_HERE, OPENED, OSM_TEMPLATE, RULE_NAME,
  classPart, entryPaths, handlerKind, openMapWindow, pageUrl, queryTemplate, ruleLua, windowBox,
  type Desktop,
} from "./map-window";
import { mapClassPart, mapHref, mapQuery, mapWebUrl, mapWindowEvent, mapWindowWanted } from "./address-links";

// The Exec lines kguiaddons ships (read from /usr/share/applications, 2026-12-16).
const GOOGLE = 'Exec=kde-geo-uri-handler --coordinate-template "https://www.google.com/maps/@<LAT>,<LON>,<Z>z" --query-template "https://www.google.com/maps/search/<Q>" --fallback "https://www.google.com/maps/" %u';
const OSM = 'Exec=kde-geo-uri-handler --coordinate-template "https://www.openstreetmap.org/#map=<Z>/<LAT>/<LON>" --query-template "https://www.openstreetmap.org/search?query=<Q>" --fallback "https://www.openstreetmap.org" %u';
const WHEELMAP = 'Exec=kde-geo-uri-handler --coordinate-template "https://wheelmap.org/?lat=<LAT>&lon=<LON>" --query-template "https://wheelmap.org/search?q=<Q>" --fallback "https://wheelmap.org" %u';
const CARTES = 'Exec=kde-geo-uri-handler --coordinate-template "https://cartes.app/?geo=<URI>" --query-template "https://cartes.app/?geo=<URI>" --fallback "https://cartes.app" %u';
const entry = (exec: string) => `[Desktop Entry]\nName=Map\n${exec}\nType=Application\nMimeType=x-scheme-handler/geo;\n`;
const ADDRESS = "418 W Juniper Hl, Eau Claire, WI 54701";

describe("which map the desktop has", () => {
  test("none, a web map, or a map application", () => {
    expect(handlerKind("")).toBe("none");
    expect(handlerKind("  \n")).toBe("none");
    for (const h of ["google-maps-geo-handler", "openstreetmap-geo-handler", "wheelmap-geo-handler", "cartes-geo-handler"])
      expect(handlerKind(h)).toBe("web");
    // an application has a window of its own: it is opened the desktop's way, never in a browser
    for (const h of ["org.gnome.Maps", "marble_geo", "org.kde.marble", "my geo-handler", "x-geo-handler;rm"])
      expect(handlerKind(h)).toBe("app");
  });

  test("the page a handler searches is read from its own entry", () => {
    expect(queryTemplate(entry(GOOGLE))).toBe("https://www.google.com/maps/search/<Q>");
    expect(queryTemplate(entry(OSM))).toBe("https://www.openstreetmap.org/search?query=<Q>");
    expect(queryTemplate(entry(WHEELMAP))).toBe("https://wheelmap.org/search?q=<Q>");
    expect(queryTemplate(entry("Exec=handler --query-template=https://maps.example/find/<Q> %u"))).toBe("https://maps.example/find/<Q>");
    expect(queryTemplate(entry("Exec=handler --query-template 'https://maps.example/find/<Q>' %u"))).toBe("https://maps.example/find/<Q>");
  });

  test("an entry it cannot fill in is not guessed at", () => {
    expect(queryTemplate(entry(CARTES))).toBe("");                       // takes the whole link, not the address
    expect(queryTemplate(entry("Exec=marble %u"))).toBe("");
    expect(queryTemplate("[Desktop Entry]\nName=Map\n")).toBe("");
    for (const bad of [
      "http://maps.example/find/<Q>",                                   // not https
      "https://maps.example/find/<Q>/<Q>",                              // two places
      "https://maps.example/find/<Q>?z=<Z>",                            // a place this does not fill
      "file:///etc/passwd#<Q>",
      "https:///find/<Q>",
      "https://maps.example/find",                                      // no place at all
    ]) expect(queryTemplate(entry(`Exec=handler --query-template "${bad}" %u`))).toBe("");
    // the option's name in the middle of another argument's word is not the option
    expect(queryTemplate(entry('Exec=handler --fallback "https://x.example/--query-template=https://other.example/<Q>" %u'))).toBe("");
  });
});

describe("the page and what its window is called", () => {
  test("the address is percent-encoded into the page, whole", () => {
    expect(pageUrl("https://www.google.com/maps/search/<Q>", ADDRESS))
      .toBe("https://www.google.com/maps/search/418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701");
    expect(pageUrl(OSM_TEMPLATE, ADDRESS)).toBe(mapWebUrl(mapHref(ADDRESS)));   // the page the browser way opens with no handler
    expect(pageUrl(OSM_TEMPLATE, "12 O'Neil Rd #4, Troy, NY 12180"))
      .toBe("https://www.openstreetmap.org/search?query=12%20O%27Neil%20Rd%20%234%2C%20Troy%2C%20NY%2012180");
    // nothing in an address ends the page's address or starts another part of it
    const odd = pageUrl("https://www.google.com/maps/search/<Q>", "1 A St/../..?x=1&y=2#z, Troy, NY 12180");
    expect(odd.slice("https://www.google.com/maps/search/".length)).not.toMatch(/[/?&#]/);
  });

  test("only an address a map link is made for becomes a page", () => {
    expect(pageUrl(OSM_TEMPLATE, "")).toBe("");
    expect(pageUrl(OSM_TEMPLATE, "x".repeat(201))).toBe("");
    expect(pageUrl(OSM_TEMPLATE, "1 Main St\nTroy")).toBe("");
    expect(pageUrl("https://maps.example/find", ADDRESS)).toBe("");
    expect(mapQuery(mapHref(ADDRESS))).toBe(ADDRESS);
  });

  test("the window's class holds the host and the path, as the browser names an app window", () => {
    // measured with Chrome in a private Hyprland, 2026-12-16:
    //   chrome-www.google.com__maps_search_418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701-Default
    //   chrome-www.openstreetmap.org__search-Default
    expect(classPart("https://www.google.com/maps/search/<Q>")).toBe("www.google.com__maps_search_");
    expect(classPart(OSM_TEMPLATE)).toBe("www.openstreetmap.org__search");
    expect(classPart("https://wheelmap.org/search?q=<Q>")).toBe("wheelmap.org__search");
    expect("chrome-www.google.com__maps_search_418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701-Default")
      .toContain(classPart("https://www.google.com/maps/search/<Q>"));
    expect("chrome-www.openstreetmap.org__search-Default").toContain(classPart(OSM_TEMPLATE));
    // the address is never part of it, wherever the page puts it
    for (const t of ["https://www.google.com/maps/search/<Q>", OSM_TEMPLATE])
      expect(classPart(t)).toBe(classPart(t.replace("<Q>", "<Q>")));
    // a path a pattern would have to escape is not floated at all
    expect(classPart("https://maps.example/a(b)/<Q>")).toBe("");
    expect(classPart("https://maps.example/a%20b/<Q>")).toBe("");
    expect(classPart("not a page")).toBe("");
  });
});

describe("where the window goes", () => {
  const mon = (over: object = {}) => ({ name: "DP-1", width: 3840, height: 2160, scale: 1, transform: 0, focused: true, ...over });

  test("half the display each way: a quarter of the screen, in the screen's shape", () => {
    expect(FRACTION).toBe(0.5);
    expect(windowBox([mon()])).toEqual({ w: 1920, h: 1080 });
    // layout pixels: the monitor's own over its scale
    expect(windowBox([mon({ width: 6144, height: 3456, scale: 2 })])).toEqual({ w: 1536, h: 864 });
    expect(windowBox([mon({ width: 2880, height: 1800, scale: 1.5 })])).toEqual({ w: 960, h: 600 });
    const box = windowBox([mon({ width: 5120, height: 1440 })])!;
    expect(box.w / box.h).toBeCloseTo(5120 / 1440, 2);
  });

  test("the display that has the keyboard, and a turned one the way it is turned", () => {
    expect(windowBox([mon({ focused: false, width: 1920, height: 1080 }), mon({ width: 2560, height: 1440 })])).toEqual({ w: 1280, h: 720 });
    expect(windowBox([mon({ focused: false, width: 2560, height: 1440 })])).toEqual({ w: 1280, h: 720 });   // none says so: the first
    expect(windowBox([mon({ width: 2560, height: 1440, transform: 1 })])).toEqual({ w: 960, h: Math.round(2560 * (960 / 1440)) });
  });

  test("a small display gives the map more of itself, never all of it", () => {
    // half of 1280 is mostly the map's own side panel
    expect(windowBox([mon({ width: 1280, height: 800 })])).toEqual({ w: MIN_WIDTH, h: 600 });
    expect(windowBox([mon({ width: 1920, height: 1080 })])).toEqual({ w: 960, h: 540 });
    const tiny = windowBox([mon({ width: 1000, height: 700 })])!;
    expect(tiny).toEqual({ w: Math.round(1000 * MOST), h: Math.round(700 * MOST) });
  });

  test("an answer with no usable monitor is no place at all", () => {
    for (const bad of [null, {}, [], [{}], [mon({ width: 0 })], [mon({ scale: 0 })], "[]", [mon({ width: 200, height: 150 })]])
      expect(windowBox(bad)).toBeNull();
  });

  test("the rule names the page's part of the class and nothing of the address", () => {
    const lua = ruleLua("www.google.com__maps_search_", { w: 1536, h: 864 });
    expect(lua).toBe(`hl.window_rule({ name = "${RULE_NAME}", match = { class = "^.*www\\\\.google\\\\.com__maps_search_.*$" }, `
      + "float = true, center = true, size = { 1536, 864 } })");
    // a rule's class is matched against the WHOLE class: without both ends open it never applied (measured)
    expect(lua).toContain('class = "^.*');
    expect(lua).toContain('.*$"');
    // what Hyprland compiles, after Lua has read the string
    const pattern = new RegExp(/class = "([^"]*)"/.exec(lua)![1]!.replace(/\\\\/g, "\\"));
    expect(pattern.test("chrome-www.google.com__maps_search_418%20W%20Juniper%20Hl-Default")).toBe(true);
    expect(pattern.test("brave-www.google.com__maps_search_x-Default")).toBe(true);
    expect(pattern.test("chrome-wwwXgoogle.com__maps_search_x-Default")).toBe(false);   // a dot is a dot
    expect(pattern.test("chrome-maps.google.com__-Default")).toBe(false);               // the reader's own Maps app
    expect(pattern.test("chrome-www.google.com__-Default")).toBe(false);
  });
});

describe("opening it", () => {
  interface Calls { asked: string[][]; started: string[][]; read: string[] }
  function desktop(over: Partial<{ handler: string; entries: Record<string, string>; monitors: string; rule: { status: number | null; stdout: string }; start: boolean; mime: number | null }> = {}) {
    const calls: Calls = { asked: [], started: [], read: [] };
    const d: Desktop = {
      ask(cmd, args) {
        calls.asked.push([cmd, ...args]);
        if (cmd === "xdg-mime") return { status: over.mime === undefined ? 0 : over.mime, stdout: (over.handler ?? "google-maps-geo-handler.desktop") + "\n" };
        if (cmd === "hyprctl" && args[0] === "monitors") return { status: 0, stdout: over.monitors ?? JSON.stringify([{ width: 6144, height: 3456, scale: 2, transform: 0, focused: true }]) };
        if (cmd === "hyprctl" && args[0] === "eval") return over.rule ?? { status: 0, stdout: "ok\n" };
        return { status: null, stdout: "" };
      },
      read(path) { calls.read.push(path); return (over.entries ?? { "/usr/share/applications/google-maps-geo-handler.desktop": entry(GOOGLE) })[path] ?? null; },
      start(cmd, args) { calls.started.push([cmd, ...args]); return Promise.resolve(over.start ?? true); },
      env: { HOME: "/home/u", XDG_DATA_DIRS: "/usr/local/share:/usr/share" },
    };
    return { d, calls };
  }

  test("the desktop's web map opens in a window, placed before the browser starts", async () => {
    const { d, calls } = desktop();
    // the shell is told what the window's class holds while nothing has been started: a running browser
    // has the window up before a line printed afterwards would be read
    const told: [string, number, number][] = [];
    const out = await openMapWindow(ADDRESS, d, (part) => told.push([part, calls.asked.length, calls.started.length]));
    expect(out).toEqual({ status: OPENED, part: "www.google.com__maps_search_" });
    expect(told).toEqual([["www.google.com__maps_search_", 3, 0]]);
    expect(calls.started).toEqual([["omarchy-launch-webapp", "https://www.google.com/maps/search/418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701"]]);
    const order = calls.asked.map((c) => c.slice(0, 2).join(" "));
    expect(order).toEqual(["xdg-mime query", "hyprctl monitors", "hyprctl eval"]);
    expect(calls.asked[2]![2]).toBe(ruleLua("www.google.com__maps_search_", { w: 1536, h: 864 }));
    // the address reaches one command, the browser's page, and no other
    for (const c of calls.asked) expect(c.join(" ")).not.toMatch(/Juniper|54701/);
  });

  test("the reader's own entry for a handler comes before the system's", async () => {
    expect(entryPaths("osm-geo-handler", { HOME: "/home/u" })).toEqual([
      "/home/u/.local/share/applications/osm-geo-handler.desktop",
      "/usr/local/share/applications/osm-geo-handler.desktop",
      "/usr/share/applications/osm-geo-handler.desktop",
    ]);
    expect(entryPaths("x-geo-handler", { XDG_DATA_HOME: "/d/", XDG_DATA_DIRS: "/a:/b/" })).toEqual([
      "/d/applications/x-geo-handler.desktop", "/a/applications/x-geo-handler.desktop", "/b/applications/x-geo-handler.desktop",
    ]);
    const { d, calls } = desktop({ entries: {
      "/home/u/.local/share/applications/google-maps-geo-handler.desktop": entry(OSM),
      "/usr/share/applications/google-maps-geo-handler.desktop": entry(GOOGLE),
    } });
    expect((await openMapWindow(ADDRESS, d)).part).toBe("www.openstreetmap.org__search");
    expect(calls.started[0]![1]).toStartWith("https://www.openstreetmap.org/search?query=418%20W");
  });

  test("no map set up: OpenStreetMap, as in the browser", async () => {
    const { d, calls } = desktop({ handler: "" });
    expect(await openMapWindow(ADDRESS, d)).toEqual({ status: OPENED, part: "www.openstreetmap.org__search" });
    expect(calls.started[0]![1]).toBe(mapWebUrl(mapHref(ADDRESS)));
    expect(calls.read).toEqual([]);
    // xdg-mime that cannot be run is no handler, not a failure
    const none = desktop({ mime: null });
    expect((await openMapWindow(ADDRESS, none.d)).status).toBe(OPENED);
  });

  test("everything it cannot do is left to the desktop, with nothing started", async () => {
    const cases: [string, Parameters<typeof desktop>[0]][] = [
      ["a map application", { handler: "org.gnome.Maps.desktop" }],
      ["a handler whose entry is not found", { entries: {} }],
      ["a handler that takes the whole link", { handler: "cartes-geo-handler.desktop", entries: { "/usr/share/applications/cartes-geo-handler.desktop": entry(CARTES) } }],
      ["no Hyprland", { monitors: "" }],
      ["a monitor list that is not one", { monitors: "{}" }],
      ["a Hyprland without Lua rules", { rule: { status: 0, stdout: "unknown request\n" } }],
      ["hyprctl missing", { rule: { status: null, stdout: "" } }],
    ];
    for (const [name, over] of cases) {
      const { d, calls } = desktop(over);
      const told: string[] = [];
      expect([name, await openMapWindow(ADDRESS, d, (part) => told.push(part))]).toEqual([name, { status: NOT_HERE, part: "" }]);
      expect([name, calls.started, told]).toEqual([name, [], []]);
    }
    // a launcher that is missing or fails at once: the desktop's way opens it instead, and the
    // class that was announced is taken back by the exit status
    const failed = desktop({ start: false });
    const told: string[] = [];
    expect((await openMapWindow(ADDRESS, failed.d, (part) => told.push(part))).status).toBe(NOT_HERE);
    expect(told).toEqual(["www.google.com__maps_search_"]);
    // and what is not an address asks nothing at all
    const junk = desktop();
    expect((await openMapWindow("", junk.d)).status).toBe(NOT_HERE);
    expect((await openMapWindow("1 Main St\u0007", junk.d)).status).toBe(NOT_HERE);
    expect(junk.calls.asked).toEqual([]);
  });

  test("the helper reads the address on stdin and prints only the class part", () => {
    const run = (stdin: string, path: string) => Bun.spawnSync([process.execPath, new URL("./map-window.ts", import.meta.url).pathname],
      { stdin: Buffer.from(stdin), env: { ...process.env, PATH: path, HOME: "/nonexistent", XDG_DATA_HOME: "/nonexistent", XDG_DATA_DIRS: "/nonexistent" } });
    // with no desktop tools on PATH there is nothing to float a window with: left to the desktop
    const r = run(ADDRESS + "\n", "/nonexistent");
    expect(r.exitCode).toBe(NOT_HERE);
    expect(r.stdout.toString()).toBe("");
    expect(run("\n", "/nonexistent").exitCode).toBe(NOT_HERE);
  });

  test("the helper itself, with stand-ins for the desktop's tools: one line, then the page on the browser's argv", () => {
    const { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync, mkdirSync } = require("node:fs");
    const dir = mkdtempSync(`${require("node:os").tmpdir()}/blip-map-window-`);
    try {
      const bin = `${dir}/bin`, apps = `${dir}/share/applications`;
      mkdirSync(bin); mkdirSync(apps, { recursive: true });
      const tool = (name: string, body: string) => { writeFileSync(`${bin}/${name}`, `#!/bin/sh\n${body}\n`); chmodSync(`${bin}/${name}`, 0o755); };
      tool("xdg-mime", 'echo google-maps-geo-handler.desktop');
      tool("hyprctl", `printf '%s\\n' "$*" >> ${dir}/hyprctl.log; case "$1" in monitors) echo '[{"width":2560,"height":1440,"scale":1,"transform":0,"focused":true}]';; eval) echo ok;; esac`);
      tool("omarchy-launch-webapp", `printf '%s\\n' "$@" > ${dir}/launched; exit 0`);
      writeFileSync(`${apps}/google-maps-geo-handler.desktop`, entry(GOOGLE));
      const r = Bun.spawnSync([process.execPath, new URL("./map-window.ts", import.meta.url).pathname], {
        stdin: Buffer.from(ADDRESS + "\n"),
        env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: dir, XDG_DATA_HOME: `${dir}/none`, XDG_DATA_DIRS: `${dir}/share` },
      });
      expect(r.exitCode).toBe(OPENED);
      expect(r.stdout.toString()).toBe('{"class":"www.google.com__maps_search_"}\n');
      expect(readFileSync(`${dir}/launched`, "utf8")).toBe("https://www.google.com/maps/search/418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701\n");
      const asked = readFileSync(`${dir}/hyprctl.log`, "utf8");
      expect(asked).toContain("monitors -j");
      expect(asked).toContain("size = { 1280, 720 }");
      expect(asked).not.toMatch(/Juniper|54701/);     // the address is on one argv only: the page's
      // a launcher that says it cannot (no Chromium-family browser): the line was printed, the status takes it back
      tool("omarchy-launch-webapp", "exit 1");
      const failed = Bun.spawnSync([process.execPath, new URL("./map-window.ts", import.meta.url).pathname], {
        stdin: Buffer.from(ADDRESS + "\n"),
        env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: dir, XDG_DATA_HOME: `${dir}/none`, XDG_DATA_DIRS: `${dir}/share` },
      });
      expect(failed.exitCode).toBe(NOT_HERE);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("what the shell makes of it (AddressLinks.mjs)", () => {
  const PART = "www.google.com__maps_search_";
  const CLASS = "chrome-www.google.com__maps_search_418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701-Default";
  const none = { awaited: "", address: "" };

  test("the window is the default, and only a value that says no turns it off", () => {
    for (const on of ["", "on", "window", "yes", "ON", "anything else", undefined, null, 7]) expect(mapWindowWanted(on)).toBe(true);
    for (const off of ["off", "OFF", " off ", "browser", "Browser", "no", "false", "0"]) expect(mapWindowWanted(off)).toBe(false);
  });

  test("the class part the helper prints is taken only as the helper makes it", () => {
    expect(mapClassPart(PART)).toBe(PART);
    expect(mapClassPart("www.openstreetmap.org__search")).toBe("www.openstreetmap.org__search");
    for (const bad of ["", " ", "a b", 'x" })', "a,b", "x".repeat(201), null, {}, 3]) expect(mapClassPart(bad)).toBe("");
  });

  test("the window that was asked for is the map, and it gets the keyboard", () => {
    const waiting = { awaited: PART, address: "" };
    expect(mapWindowEvent(waiting, "openwindow", `55d0c0a0b0c0,2,${CLASS},418 W Juniper Hl - Google Maps`))
      .toEqual({ awaited: "", address: "55d0c0a0b0c0", close: "", focus: "55d0c0a0b0c0" });
    // a comma in the title is the title's
    expect(mapWindowEvent(waiting, "openwindow", `0x55D0C0A0B0C0,2,${CLASS},Eau Claire, WI - Google Maps`)!.address).toBe("55d0c0a0b0c0");
  });

  test("no window Blip did not ask for is the map", () => {
    // nothing waited for: the same class is somebody else's window
    expect(mapWindowEvent(none, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`)).toBeNull();
    const waiting = { awaited: PART, address: "" };
    expect(mapWindowEvent(waiting, "openwindow", "55d0c0a0b0c0,2,google-chrome,www.google.com__maps_search_ in a title")).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", "55d0c0a0b0c0,2,chrome-maps.google.com__-Default,Google Maps")).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", "55d0c0a0b0c0,2")).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", `not-hex,2,${CLASS},Maps`)).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", `55d0" }) os.exit(,2,${CLASS},Maps`)).toBeNull();
    expect(mapWindowEvent({ awaited: 'x" })', address: "" }, "openwindow", `55d0c0a0b0c0,2,chrome-x" })-Default,Maps`)).toBeNull();
    expect(mapWindowEvent(waiting, "activewindow", `55d0c0a0b0c0,2,${CLASS},Maps`)).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", undefined)).toBeNull();
  });

  test("a second address takes the place of the first map: one window, not a pile", () => {
    const open = { awaited: PART, address: "aaaa1111" };
    expect(mapWindowEvent(open, "openwindow", `bbbb2222,2,${CLASS},Maps`))
      .toEqual({ awaited: "", address: "bbbb2222", close: "aaaa1111", focus: "bbbb2222" });
    // the first one closing afterwards is not the map closing
    expect(mapWindowEvent({ awaited: "", address: "bbbb2222" }, "closewindow", "aaaa1111")).toBeNull();
  });

  test("the map closing is noticed, and waiting for the next one is not ended by it", () => {
    expect(mapWindowEvent({ awaited: "", address: "bbbb2222" }, "closewindow", "bbbb2222")).toEqual({ awaited: "", address: "", close: "", focus: "" });
    expect(mapWindowEvent({ awaited: "", address: "bbbb2222" }, "closewindow", "0xBBBB2222\n".trim())).not.toBeNull();
    expect(mapWindowEvent({ awaited: PART, address: "bbbb2222" }, "closewindow", "bbbb2222")).toEqual({ awaited: PART, address: "", close: "", focus: "" });
    expect(mapWindowEvent(none, "closewindow", "bbbb2222")).toBeNull();
    expect(mapWindowEvent(none, "closewindow", "")).toBeNull();
  });

  test("the built module says the same, and the helper's class part is one it takes", async () => {
    const built = await import("./AddressLinks.mjs");
    expect(built.mapWindowWanted("browser")).toBe(false);
    expect(built.mapWindowWanted("")).toBe(true);
    for (const template of ["https://www.google.com/maps/search/<Q>", OSM_TEMPLATE, "https://wheelmap.org/search?q=<Q>"])
      expect(built.mapClassPart(classPart(template))).toBe(classPart(template));
    expect(built.mapWindowEvent({ awaited: PART, address: "" }, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`))
      .toEqual(mapWindowEvent({ awaited: PART, address: "" }, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`));
  });
});
