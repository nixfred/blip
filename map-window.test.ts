import { describe, expect, test } from "bun:test";
import {
  FRACTION, GAP, MIN_WIDTH, MOST, NARROWEST, NOT_HERE, OPENED, OSM_TEMPLATE, RULE_NAME,
  mapHandoff, avoidFor, avoidRect, classPart, classStem, entryPaths, handlerKind, openMapWindow, pageUrl, placeWindow, queryTemplate, ruleLua, windowBox, workArea,
  type Desktop,
} from "./map-window";
import { MAP_RULE, MAP_RULE_OFF, mapAvoidLine, mapCarries, mapClassStem, mapHref, mapPlace, mapQuery, mapWebUrl, mapWindowEvent, mapWindowWanted } from "./address-links";

// The Exec lines kguiaddons ships (read from /usr/share/applications, 2026-12-16).
const GOOGLE = 'Exec=kde-geo-uri-handler --coordinate-template "https://www.google.com/maps/@<LAT>,<LON>,<Z>z" --query-template "https://www.google.com/maps/search/<Q>" --fallback "https://www.google.com/maps/" %u';
const OSM = 'Exec=kde-geo-uri-handler --coordinate-template "https://www.openstreetmap.org/#map=<Z>/<LAT>/<LON>" --query-template "https://www.openstreetmap.org/search?query=<Q>" --fallback "https://www.openstreetmap.org" %u';
const WHEELMAP = 'Exec=kde-geo-uri-handler --coordinate-template "https://wheelmap.org/?lat=<LAT>&lon=<LON>" --query-template "https://wheelmap.org/search?q=<Q>" --fallback "https://wheelmap.org" %u';
const CARTES = 'Exec=kde-geo-uri-handler --coordinate-template "https://cartes.app/?geo=<URI>" --query-template "https://cartes.app/?geo=<URI>" --fallback "https://cartes.app" %u';
const entry = (exec: string) => `[Desktop Entry]\nName=Map\n${exec}\nType=Application\nMimeType=x-scheme-handler/geo;\n`;
const ADDRESS = "418 W Juniper Hl, Eau Claire, WI 54701";
/** What the class of the window for ADDRESS carries, on Google's page and on OpenStreetMap's. */
const GOOGLE_STEM = "www.google.com__maps_search_418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701";
const OSM_STEM = "www.openstreetmap.org__search";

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

  test("what the window for one launch carries: the whole path, the address too where the page has it there", () => {
    expect(classStem(pageUrl("https://www.google.com/maps/search/<Q>", ADDRESS))).toBe(GOOGLE_STEM);
    expect(`chrome-${GOOGLE_STEM}-Default`).toBe("chrome-www.google.com__maps_search_418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701-Default");
    // a page with the address in its query: the query is no part of a class, so every map of it has this one
    expect(classStem(pageUrl(OSM_TEMPLATE, ADDRESS))).toBe(OSM_STEM);
    expect(classStem(pageUrl(OSM_TEMPLATE, "1 Other St, Troy, NY 12180"))).toBe(OSM_STEM);
    expect(classStem(pageUrl("https://wheelmap.org/search?q=<Q>", ADDRESS))).toBe("wheelmap.org__search");
    // the rule's part is where every launch's stem starts
    for (const t of ["https://www.google.com/maps/search/<Q>", OSM_TEMPLATE]) expect(classStem(pageUrl(t, ADDRESS))).toStartWith(classPart(t));
    // a slash in the address is encoded, so it never makes a "_" of its own
    expect(classStem(pageUrl("https://www.google.com/maps/search/<Q>", "1 A St/B Ave"))).toBe("www.google.com__maps_search_1%20A%20St%2FB%20Ave");
    expect(classStem(pageUrl("https://www.google.com/maps/search/<Q>", "東京都千代田区1-1")))
      .toBe("www.google.com__maps_search_%E6%9D%B1%E4%BA%AC%E9%83%BD%E5%8D%83%E4%BB%A3%E7%94%B0%E5%8C%BA1-1");
    for (const bad of ["", "not a page", "http://www.google.com/maps/search/x", "https://www.google.com", "https://a b/x"]) expect(classStem(bad)).toBe("");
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
    expect(lua).toBe(`hl.window_rule({ name = "${RULE_NAME}", enabled = true, match = { class = "^.*www\\\\.google\\\\.com__maps_search_.*$" }, `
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

describe("keeping clear of the popout's card", () => {
  // The display this was first seen on: 3072x1728 in layout pixels with a 26 px bar on top, the popout's
  // card 500 wide and nearly the display's height under an icon right of centre. The centred map, 1536
  // wide, ran 58 px under the card, and the card is a layer above every window.
  const mon = (over: object = {}) => ({ width: 6144, height: 3456, scale: 2, transform: 0, focused: true, reserved: [0, 26, 0, 0], ...over });
  const area = { x: 0, y: 26, w: 3072, h: 1702 }, box = { w: 1536, h: 864 };
  const card = { x: 2246, y: 33, w: 500, h: 1382 };
  const overlaps = (p: { x?: number; y?: number; w: number; h: number }, a: typeof area, r: typeof card) => {
    const x = p.x ?? a.x + Math.round((a.w - p.w) / 2), y = p.y ?? a.y + Math.round((a.h - p.h) / 2);
    return x < r.x + r.w && x + p.w > r.x && y < r.y + r.h && y + p.h > r.y;
  };

  test("the usable part of the display is its layout size less what the bar reserves", () => {
    expect(workArea([mon()])).toEqual(area);
    expect(workArea([mon({ reserved: [0, 0, 0, 26] })])).toEqual({ x: 0, y: 0, w: 3072, h: 1702 });
    expect(workArea([mon({ reserved: [40, 0, 0, 0] })])).toEqual({ x: 40, y: 0, w: 3032, h: 1728 });
    expect(workArea([mon({ reserved: undefined })])).toEqual({ x: 0, y: 0, w: 3072, h: 1728 });
    expect(workArea([mon({ reserved: ["x", -5, null] })])).toEqual({ x: 0, y: 0, w: 3072, h: 1728 });
    expect(workArea([mon({ transform: 1 })])).toEqual({ x: 0, y: 26, w: 1728, h: 3046 });
    expect(workArea([mon({ focused: false }), mon({ width: 2560, height: 1440, scale: 1, reserved: [0, 0, 0, 0] })])).toEqual({ x: 0, y: 0, w: 2560, h: 1440 });
    for (const bad of [null, [], [{}], "x", [mon({ width: 0 })]]) expect(workArea(bad)).toBeNull();
  });

  test("with no card, or one out of the way, the map is centred and the rule says so", () => {
    expect(placeWindow(area, box, null)).toEqual(box);
    expect(placeWindow(area, box, { x: 2500, y: 33, w: 500, h: 1382 })).toEqual(box);      // clear by more than the gap
    expect(placeWindow(area, box, { x: 100, y: 33, w: 500, h: 380 })).toEqual(box);        // ends above the map
    expect(ruleLua("www.openstreetmap.org__search", placeWindow(area, box, null))).toContain("float = true, center = true, size = { 1536, 864 } })");
  });

  test("a card in the way: the map is beside it, at its size, as near the centre as that allows", () => {
    const place = placeWindow(area, box, card);
    // 58 px under the card became a gap beside it: 74 px left of centre, the same size
    expect(place).toEqual({ w: 1536, h: 864, x: 2246 - GAP - 1536, y: 445 });
    expect(place.x).toBe(694);
    expect(overlaps(place, area, card)).toBe(false);
    expect(overlaps(box, area, card)).toBe(true);                                          // what it was
    expect(ruleLua("www.google.com__maps_search_", place))
      .toBe(`hl.window_rule({ name = "${RULE_NAME}", enabled = true, match = { class = "^.*www\\\\.google\\\\.com__maps_search_.*$" }, `
        + "float = true, center = false, size = { 1536, 864 }, move = { 694, 445 } })");
    // a card on the other side: the map goes right of it
    const left = placeWindow(area, box, { x: 330, y: 33, w: 500, h: 1382 });
    expect(left).toEqual({ w: 1536, h: 864, x: 330 + 500 + GAP, y: 445 });
    // a short card hanging from the bar in the middle: the map goes under it, still centred across
    const middle = placeWindow(area, box, { x: 1286, y: 33, w: 500, h: 500 });
    expect(middle).toEqual({ w: 1536, h: 864, x: 768, y: 33 + 500 + GAP });
    // a card that only just reaches into the gap counts as in the way
    expect(placeWindow(area, box, { x: 2304 + GAP - 1, y: 33, w: 500, h: 1382 }).x).toBe(2304 - 1 - 1536);
    expect(placeWindow(area, box, { x: 2304 + GAP, y: 33, w: 500, h: 1382 })).toEqual(box);
  });

  test("the nearest way is taken, and never off the display", () => {
    // a tall card just left of centre: right of it is nearer than left of it, when both fit
    const small = { w: 800, h: 450 };
    const near = placeWindow(area, small, { x: 1100, y: 33, w: 300, h: 1382 });
    expect(near).toEqual({ w: 800, h: 450, x: 1100 + 300 + GAP, y: 652 });
    for (const r of [card, { x: 0, y: 33, w: 900, h: 1382 }, { x: 1286, y: 33, w: 500, h: 900 }, { x: 900, y: 600, w: 1200, h: 500 }]) {
      const p = placeWindow(area, box, r);
      const x = p.x ?? 768, y = p.y ?? 445;
      expect(x).toBeGreaterThanOrEqual(area.x);
      expect(y).toBeGreaterThanOrEqual(area.y);
      expect(x + p.w).toBeLessThanOrEqual(area.x + area.w);
      expect(y + p.h).toBeLessThanOrEqual(area.y + area.h);
    }
  });

  test("with no room for it whole, it is narrower beside the card, in its shape; with no room at all, centred", () => {
    // a wide card in the middle of the display, top to bottom: 1036 px free on the left, 900 on the right
    const wide = { x: 1052, y: 33, w: 1104, h: 1690 };
    const place = placeWindow(area, box, wide);
    expect(place.w).toBe(1052 - GAP);
    expect(place.h).toBe(Math.round(864 * (1036 / 1536)));
    expect(place.x).toBe(0);
    expect(place.y).toBe(26 + Math.round((1702 - place.h) / 2));
    expect(place.w / place.h).toBeCloseTo(1536 / 864, 1);
    expect(overlaps(place, area, wide)).toBe(false);
    // a card that leaves less than a usable map on either side: centred, as before there was a rule
    expect(NARROWEST).toBe(480);
    expect(placeWindow(area, box, { x: 400, y: 33, w: 2300, h: 1690 })).toEqual(box);
  });

  test("a card counts only on the display the map opens on", () => {
    const here = mon({ name: "DP-5" }), other = mon({ name: "DP-6", focused: false });
    const said = { monitor: "DP-5", avoid: card };
    expect(avoidFor([here, other], said)).toEqual(card);
    expect(avoidFor([{ ...here, focused: false }, { ...other, focused: true }], said)).toBeNull();
    expect(avoidFor([here], { avoid: card })).toBeNull();
    expect(avoidFor([here], { monitor: 5, avoid: card })).toBeNull();
    expect(avoidFor([here], { monitor: "DP-5" })).toBeNull();
    expect(avoidFor([mon()], { monitor: "DP-5", avoid: card })).toBeNull();               // a monitor with no name
    for (const bad of [null, undefined, "x", 7, []]) expect(avoidFor([here], bad)).toBeNull();
    expect(avoidFor(null, said)).toBeNull();
  });

  test("only a rectangle on a display is a card", () => {
    expect(avoidRect({ x: 2246, y: 33, w: 500, h: 1382 })).toEqual(card);
    expect(avoidRect({ x: "2246.4", y: 32.6, w: 500, h: 1382, more: 1 })).toEqual(card);
    for (const bad of [null, undefined, 7, "x", [], {}, { x: 1, y: 2, w: 0, h: 5 }, { x: 1, y: 2, w: 5, h: -1 },
      { x: NaN, y: 0, w: 5, h: 5 }, { x: 1e9, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: "wide", h: 5 }])
      expect(avoidRect(bad)).toBeNull();
  });
});

describe("what the popout hands the helper", () => {
  test("its card on its display, as one line", async () => {
    expect(mapAvoidLine("DP-5", { x: 2246, y: 33, width: 500, height: 1382 })).toBe('{"monitor":"DP-5","avoid":{"x":2246,"y":33,"w":500,"h":1382}}');
    expect(mapAvoidLine("DP-5", { x: 2246.4, y: 32.6, width: 500, height: 1381.7 })).toBe('{"monitor":"DP-5","avoid":{"x":2246,"y":33,"w":500,"h":1382}}');
    expect(mapAvoidLine("DP-5", { x: 0, y: 0, width: 5, height: 5 })).not.toContain("\n");
    // and what it says is what the helper reads
    const said = JSON.parse(mapAvoidLine("DP-5", { x: 2246, y: 33, width: 500, height: 1382 }));
    expect(avoidFor([{ name: "DP-5", width: 6144, height: 3456, scale: 2, focused: true }], said)).toEqual({ x: 2246, y: 33, w: 500, h: 1382 });
    for (const [monitor, rect] of [["", { x: 0, y: 0, width: 5, height: 5 }], [null, { x: 0, y: 0, width: 5, height: 5 }],
      ["DP-5", null], ["DP-5", undefined], ["DP-5", {}], ["DP-5", { x: 0, y: 0, width: 0, height: 5 }],
      ["DP-5", { x: NaN, y: 0, width: 5, height: 5 }], ["x".repeat(101), { x: 0, y: 0, width: 5, height: 5 }]] as const)
      expect(mapAvoidLine(monitor, rect)).toBe("");
  });

  // mapHref refuses a control character, so mapQuery does: the helper's second line cannot come from a link.
  test("an address is one line: a link holding a line break is not a map link", async () => {
    expect(mapQuery(mapHref(ADDRESS))).toBe(ADDRESS);
    for (const hidden of ["%0A", "%0D", "%00", "%09", "%7F"])
      expect(mapQuery("geo:0,0?q=88%20Alder%20Ct" + hidden + "%7B%22monitor%22%3A%22DP-5%22%7D")).toBe("");
  });

  test("the built module says the same", async () => {
    const built = await import("./AddressLinks.mjs");
    expect(built.mapAvoidLine("DP-5", { x: 2246, y: 33, width: 500, height: 1382 })).toBe('{"monitor":"DP-5","avoid":{"x":2246,"y":33,"w":500,"h":1382}}');
    expect(built.mapAvoidLine("", { x: 0, y: 0, width: 5, height: 5 })).toBe("");
  });
});

describe("opening it", () => {
  test("one local navigation may consume the link, both launch paths hide the address", async () => {
    const target = pageUrl(queryTemplate(GOOGLE), ADDRESS);
    const h = mapHandoff(target);
    try {
      expect((await fetch(h.link + "bad")).status).toBe(404);
      expect((await fetch(h.link, {method:"POST"})).status).toBe(404);
      const reply = await fetch(h.link, {redirect:"manual"});
      expect(reply.headers.get("location")).toBe(target);
      expect(reply.headers.get("cache-control")).toBe("no-store");
      expect(await h.received).toBe(true);
      expect((await fetch(h.link)).status).toBe(404);
    } finally { h.close(); }
    const expired = mapHandoff(target, 10);
    expect(await expired.received).toBe(false);
    const { d, calls } = desktop();
    await openMapWindow(ADDRESS, d, undefined, null, true);
    expect(calls.started).toEqual([["xdg-open", "http://127.0.0.1:1234/blip/abc"]]);
  });
  interface Calls { asked: string[][]; started: string[][]; read: string[] }
  function desktop(over: Partial<{ handler: string; entries: Record<string, string>; monitors: string; rule: { status: number | null; stdout: string }; start: boolean; mime: number | null }> = {}) {
    const calls: Calls = { asked: [], started: [], read: [] };
    const d: Desktop = {
      handoff(url) {
        return { link: "http://127.0.0.1:1234/blip/abc", stem: "127.0.0.1__blip_abc",
          received: Promise.resolve(true), close() {} };
      },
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
    expect(out).toEqual({ status: OPENED, part: "127.0.0.1__blip_abc" });
    expect(told).toEqual([["127.0.0.1__blip_abc", 3, 0]]);
    expect(calls.started).toEqual([["omarchy-launch-webapp", "http://127.0.0.1:1234/blip/abc"]]);
    const order = calls.asked.map((c) => c.slice(0, 2).join(" "));
    expect(order).toEqual(["xdg-mime query", "hyprctl monitors", "hyprctl eval"]);
    expect(calls.asked[2]![2]).toBe(ruleLua("127.0.0.1__blip_abc", { w: 1536, h: 864 }));
    // The placement rule and launcher both see just the opaque path.
    for (const c of calls.asked) expect(c.join(" ")).not.toMatch(/Juniper|54701/);
  });

  test("a parcel's number opens its carrier's page in the same window, whatever the desktop's map is", async () => {
    for (const handler of ["google-maps-geo-handler.desktop", "org.gnome.Maps.desktop"]) {
      const { d, calls } = desktop({ handler });
      const pages: string[] = [], made = d.handoff;
      d.handoff = ((url: string) => { pages.push(url); return made(url); }) as Desktop["handoff"];
      expect((await openMapWindow("blip-track:ups:1Z5R89390357567127", d)).status).toBe(OPENED);
      expect(pages).toEqual(["https://www.ups.com/track?tracknum=1Z5R89390357567127"]);
      expect(calls.started).toEqual([["omarchy-launch-webapp", "http://127.0.0.1:1234/blip/abc"]]);
      expect(calls.asked.map((c) => c.slice(0, 2).join(" "))).toEqual(["hyprctl monitors", "hyprctl eval"]);
      expect(JSON.stringify(calls)).not.toContain("1Z5R");             // no command has the number
    }
  });

  test("told where the popout's card is, the rule puts the window beside it", async () => {
    const monitors = JSON.stringify([{ name: "DP-5", width: 6144, height: 3456, scale: 2, transform: 0, focused: true, reserved: [0, 26, 0, 0] }]);
    const { d, calls } = desktop({ monitors });
    const said: unknown[] = [];
    expect((await openMapWindow(ADDRESS, d, (part, at) => { said.push(part, at); }, { monitor: "DP-5", avoid: { x: 2246, y: 33, w: 500, h: 1382 } })).status).toBe(OPENED);
    expect(calls.asked[2]![2]).toContain("center = false, size = { 1536, 864 }, move = { 694, 445 } })");
    // and says where that is, for the host to put the window there again when it appears
    expect(said).toEqual(["127.0.0.1__blip_abc", [694, 445]]);
    // on a display that is not the layout's first, the rule counts from the display and the host from the layout
    const second = desktop({ monitors: JSON.stringify([{ name: "DP-5", x: 3072, y: -200, width: 6144, height: 3456, scale: 2, transform: 0, focused: true, reserved: [0, 26, 0, 0] }]) });
    const there: unknown[] = [];
    await openMapWindow(ADDRESS, second.d, (part, at) => { there.push(at); }, { monitor: "DP-5", avoid: { x: 2246, y: 33, w: 500, h: 1382 } });
    expect(second.calls.asked[2]![2]).toContain("move = { 694, 445 } })");
    expect(there).toEqual([[3072 + 694, -200 + 445]]);
    // and told nothing, or about a card out of the way, it is centred
    const plain = desktop({ monitors });
    const centred: unknown[] = [];
    await openMapWindow(ADDRESS, plain.d, (part, at) => { centred.push(at); });
    expect(plain.calls.asked[2]![2]).toContain("center = true, size = { 1536, 864 } })");
    expect(centred).toEqual([null]);                                  // a centred map is not moved by anybody
    const clear = desktop({ monitors });
    await openMapWindow(ADDRESS, clear.d, () => {}, { monitor: "DP-5", avoid: { x: 2600, y: 33, w: 400, h: 1382 } });
    expect(clear.calls.asked[2]![2]).toContain("center = true, size = { 1536, 864 } })");
    // a popout on another display is in nobody's way
    const elsewhere = desktop({ monitors });
    await openMapWindow(ADDRESS, elsewhere.d, () => {}, { monitor: "DP-6", avoid: { x: 2246, y: 33, w: 500, h: 1382 } });
    expect(elsewhere.calls.asked[2]![2]).toContain("center = true, size = { 1536, 864 } })");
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
    expect((await openMapWindow(ADDRESS, d)).part).toBe("127.0.0.1__blip_abc");
    expect(calls.started[0]![1]).toBe("http://127.0.0.1:1234/blip/abc");
  });

  test("no map set up: OpenStreetMap, as in the browser", async () => {
    const { d, calls } = desktop({ handler: "" });
    expect(await openMapWindow(ADDRESS, d)).toEqual({ status: OPENED, part: "127.0.0.1__blip_abc" });
    expect(calls.started[0]![1]).toBe("http://127.0.0.1:1234/blip/abc");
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
    expect(told).toEqual(["127.0.0.1__blip_abc"]);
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

  test("the helper itself, with stand-ins for the desktop's tools: the browser sees only the opaque link", () => {
    const { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync, mkdirSync } = require("node:fs");
    const dir = mkdtempSync(`${require("node:os").tmpdir()}/blip-map-window-`);
    try {
      const bin = `${dir}/bin`, apps = `${dir}/share/applications`;
      mkdirSync(bin); mkdirSync(apps, { recursive: true });
      const tool = (name: string, body: string) => { writeFileSync(`${bin}/${name}`, `#!/bin/sh\n${body}\n`); chmodSync(`${bin}/${name}`, 0o755); };
      tool("xdg-mime", 'echo google-maps-geo-handler.desktop');
      tool("hyprctl", `printf '%s\\n' "$*" >> ${dir}/hyprctl.log; case "$1" in monitors) echo '[{"name":"DP-1","width":2560,"height":1440,"scale":1,"transform":0,"focused":true}]';; eval) echo ok;; esac`);
      tool("omarchy-launch-webapp", `printf '%s\\n' "$@" > ${dir}/launched; curl --noproxy "*" -s -o /dev/null "$1"`);
      writeFileSync(`${apps}/google-maps-geo-handler.desktop`, entry(GOOGLE));
      const r = Bun.spawnSync([process.execPath, new URL("./map-window.ts", import.meta.url).pathname], {
        stdin: Buffer.from(ADDRESS + "\n"),
        env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: dir, XDG_DATA_HOME: `${dir}/none`, XDG_DATA_DIRS: `${dir}/share` },
      });
      expect(r.exitCode).toBe(OPENED);
      const opaque = readFileSync(dir + "/launched", "utf8").trim();
      expect(opaque).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/blip\/[a-f0-9]{32}$/);
      expect(JSON.parse(r.stdout.toString()).class).toBe("127.0.0.1__blip_" + opaque.split("/").pop());
      const asked = readFileSync(`${dir}/hyprctl.log`, "utf8");
      expect(asked).toContain("monitors -j");
      expect(asked).toContain("size = { 1280, 720 }");
      expect(asked).not.toMatch(/Juniper|54701/);
      // the popout's card on a second line of stdin: the window is put beside it
      const helper = (stdin: string) => Bun.spawnSync([process.execPath, new URL("./map-window.ts", import.meta.url).pathname], {
        stdin: Buffer.from(stdin),
        env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: dir, XDG_DATA_HOME: `${dir}/none`, XDG_DATA_DIRS: `${dir}/share` },
      });
      writeFileSync(`${dir}/hyprctl.log`, "");
      const beside = helper(ADDRESS + '\n{"monitor":"DP-1","avoid":{"x":1700,"y":7,"w":500,"h":1300}}\n');
      expect(beside.exitCode).toBe(OPENED);
      expect(readFileSync(`${dir}/hyprctl.log`, "utf8")).toContain("center = false, size = { 1280, 720 }, move = { 404, 360 } })");
      // and its line says where, for the host to put the window there again when it appears
      expect(JSON.parse(beside.stdout.toString()).at).toEqual([404, 360]);
      // the same card on a display the map does not open on: centred
      writeFileSync(`${dir}/hyprctl.log`, "");
      expect(helper(ADDRESS + '\n{"monitor":"DP-2","avoid":{"x":1700,"y":7,"w":500,"h":1300}}\n').exitCode).toBe(OPENED);
      expect(readFileSync(`${dir}/hyprctl.log`, "utf8")).toContain("center = true, size = { 1280, 720 } })");
      // a second line that is not that is no card: centred, and the map still opens
      for (const junk of ["not json\n", '{"monitor":"DP-1","avoid":"everything"}\n', '{"monitor":"DP-1","avoid":{"x":1,"y":2,"w":0,"h":0}}\n', "[]\n"]) {
        writeFileSync(`${dir}/hyprctl.log`, "");
        expect(helper(ADDRESS + "\n" + junk).exitCode).toBe(OPENED);
        expect(readFileSync(`${dir}/hyprctl.log`, "utf8")).toContain("center = true, size = { 1280, 720 } })");
      }
      // a launcher that says it cannot (no Chromium-family browser): the line was printed, the status takes it back
      tool("omarchy-launch-webapp", "exit 1");
      const failed = Bun.spawnSync([process.execPath, new URL("./map-window.ts", import.meta.url).pathname], {
        stdin: Buffer.from(ADDRESS + "\n"),
        env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: dir, XDG_DATA_HOME: `${dir}/none`, XDG_DATA_DIRS: `${dir}/share` },
      });
      expect(failed.exitCode).toBe(NOT_HERE);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 25000);
});

describe("what the shell makes of it (AddressLinks.mjs)", () => {
  const STEM = GOOGLE_STEM;
  const CLASS = `chrome-${GOOGLE_STEM}-Default`;
  const none = { awaited: "", address: "" };
  /** A page on the local port the measurements used, which no map is: what its window's class would carry. */
  const local = (address: string) => classStem(pageUrl("https://127.0.0.1/maps/search/<Q>", address));

  test("the window is the default, and only a value that says no turns it off", () => {
    for (const on of ["", "on", "window", "yes", "ON", "anything else", undefined, null, 7]) expect(mapWindowWanted(on)).toBe(true);
    for (const off of ["off", "OFF", " off ", "browser", "Browser", "no", "false", "0"]) expect(mapWindowWanted(off)).toBe(false);
  });

  test("the stem the helper prints is taken only as the helper makes it", () => {
    expect(mapClassStem(STEM)).toBe(STEM);
    expect(mapClassStem(OSM_STEM)).toBe(OSM_STEM);
    expect(mapClassStem(local("1 Rue de l'Église!*~()"))).toBe(local("1 Rue de l'Église!*~()"));
    expect(mapClassStem(local("9 Long Rd " + "x".repeat(190)))).not.toBe("");
    expect(mapClassStem(local("東".repeat(200)))).not.toBe("");                // the longest address there can be
    for (const bad of ["", " ", "a b", 'x" })', "a,b", "a\nb", "x".repeat(2401), null, {}, 3]) expect(mapClassStem(bad)).toBe("");
  });

  test("a window is a launch's map only when its class is that launch's page", () => {
    // the classes Chromium 159 gave app windows in a private Hyprland, 2026-12-19, for pages on a local
    // port: the host and path exactly, but an asterisk, written as "_"
    const measured: [string, string][] = [
      ["418 W Juniper Hl, Eau Claire, WI 54701", "chrome-127.0.0.1__maps_search_418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701-Default"],
      ["1 Rue de l'Église!*~()", "chrome-127.0.0.1__maps_search_1%20Rue%20de%20l%27%C3%89glise!_~()-Default"],
      ["12 Main St #4 & Co; Suite 5", "chrome-127.0.0.1__maps_search_12%20Main%20St%20%234%20%26%20Co%3B%20Suite%205-Default"],
      ["東京都千代田区1-1", "chrome-127.0.0.1__maps_search_%E6%9D%B1%E4%BA%AC%E9%83%BD%E5%8D%83%E4%BB%A3%E7%94%B0%E5%8C%BA1-1-Default"],
      ["1 A St/B Ave", "chrome-127.0.0.1__maps_search_1%20A%20St%2FB%20Ave-Default"],
    ];
    for (const [address, cls] of measured) {
      expect([address, mapCarries(cls, local(address))]).toEqual([address, true]);
      for (const [other] of measured) if (other !== address) expect([address, other, mapCarries(cls, local(other))]).toEqual([address, other, false]);
    }
    // an address that is another one and a little more is another page
    for (const [mine, theirs] of [["1 Main St", "1 Main Street"], ["1 Main St", "1 Main St-B"], ["1 Main St", "1 Main St."], ["1 Main St", "1 Main St (rear)"]]) {
      expect([mine, theirs, mapCarries(`chrome-${local(theirs)}-Default`, local(mine))]).toEqual([mine, theirs, false]);
      expect([theirs, mine, mapCarries(`chrome-${local(mine)}-Default`, local(theirs))]).toEqual([theirs, mine, false]);
    }
    // any Chromium-family browser, any profile
    expect(mapCarries(`brave-${STEM}-Default`, STEM)).toBe(true);
    expect(mapCarries(`chrome-${STEM}-Profile 1`, STEM)).toBe(true);
    // the page's part, which every map of the page shares, is not a launch's page where the address is in the path
    expect(mapCarries(CLASS, "www.google.com__maps_search_")).toBe(false);
    // where it is in the query, every map of the page has the one class (the host waits for one launch at a time)
    expect(mapCarries("chrome-www.openstreetmap.org__search-Default", OSM_STEM)).toBe(true);
    expect(mapCarries("chrome-www.openstreetmap.org__search_more-Default", OSM_STEM)).toBe(false);
    expect(mapCarries("www.openstreetmap.org__search", OSM_STEM)).toBe(false);
    for (const [cls, stem] of [[CLASS, ""], [CLASS, 'x" })'], [null, STEM], [3, STEM], ["chrome--Default", STEM], ["", STEM]] as [unknown, unknown][])
      expect(mapCarries(cls, stem)).toBe(false);
  });

  test("the rule the helper sets is the one the host switches off", () => {
    expect(RULE_NAME).toBe(MAP_RULE);
    expect(MAP_RULE_OFF).toBe('hl.window_rule({ name = "blip-map", enabled = false })');
    expect(ruleLua(classPart(OSM_TEMPLATE), { w: 960, h: 675 })).toStartWith(`hl.window_rule({ name = "${MAP_RULE}", enabled = true, `);
  });

  test("the window that was asked for is the map, and it gets the keyboard", () => {
    const waiting = { awaited: STEM, address: "" };
    expect(mapWindowEvent(waiting, "openwindow", `55d0c0a0b0c0,2,${CLASS},418 W Juniper Hl - Google Maps`))
      .toEqual({ awaited: "", address: "55d0c0a0b0c0", place: null, close: "", focus: "55d0c0a0b0c0", move: null });
    // a comma in the title is the title's
    expect(mapWindowEvent(waiting, "openwindow", `0x55D0C0A0B0C0,2,${CLASS},Eau Claire, WI - Google Maps`)!.address).toBe("55d0c0a0b0c0");
  });

  test("two maps opening together: a map of another address is never taken for this launch's", () => {
    // Blip waits for this launch's window; a map of another address opens first (somebody else's, or
    // a launch that is no longer waited for). It is not the map: not focused, not moved, and not the
    // window closed when the next map opens.
    const other = `chrome-${classStem(pageUrl("https://www.google.com/maps/search/<Q>", "1 Other St, Troy, NY 12180"))}-Default`;
    const waiting = { awaited: STEM, address: "", place: { x: 694, y: 445 } };
    expect(mapWindowEvent(waiting, "openwindow", `aaaa1111,2,${other},Maps`)).toBeNull();
    const mine = mapWindowEvent(waiting, "openwindow", `bbbb2222,2,${CLASS},Maps`)!;
    expect(mine).toEqual({ awaited: "", address: "bbbb2222", place: null, close: "", focus: "bbbb2222", move: { x: 694, y: 445 } });
    // the next launch's window closes this one, the one Blip opened, and not the other
    const next = `chrome-${classStem(pageUrl("https://www.google.com/maps/search/<Q>", "2 Next St, Troy, NY 12180"))}-Default`;
    const after = mapWindowEvent({ awaited: classStem(pageUrl("https://www.google.com/maps/search/<Q>", "2 Next St, Troy, NY 12180")), address: mine.address }, "openwindow", `cccc3333,2,${next},Maps`)!;
    expect(after.close).toBe("bbbb2222");
    expect(after.focus).toBe("cccc3333");
    // and the other one closing is nothing to Blip
    expect(mapWindowEvent({ awaited: "", address: "cccc3333" }, "closewindow", "aaaa1111")).toBeNull();
  });

  test("a map put beside the card is put there again when it appears, once", () => {
    // the helper's rule has placed it; in a private Hyprland the rule's position was ignored in about
    // half the sessions (a terminal and a browser alike) and the window opened centred, under the card
    const waiting = { awaited: STEM, address: "", place: { x: 694, y: 445 } };
    const step = mapWindowEvent(waiting, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`)!;
    expect(step.move).toEqual({ x: 694, y: 445 });
    expect(step.focus).toBe("55d0c0a0b0c0");
    expect(step.place).toBeNull();                                   // used: the next window is not moved by it
    expect(mapWindowEvent({ awaited: step.awaited, address: step.address, place: step.place }, "openwindow", `66e0c0a0b0c0,2,${CLASS},Maps`)).toBeNull();
    // a centred map has no place and is not moved
    expect(mapWindowEvent({ awaited: STEM, address: "", place: null }, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`)!.move).toBeNull();
    // the first map closing while the second is waited for does not lose the second's place
    const next = mapWindowEvent({ awaited: STEM, address: "aaaa1111", place: { x: 10, y: 20 } }, "closewindow", "aaaa1111")!;
    expect(next.place).toEqual({ x: 10, y: 20 });
    expect(next.move).toBeNull();
    // somebody else's window is never moved
    expect(mapWindowEvent(waiting, "openwindow", "55d0c0a0b0c0,2,google-chrome,Maps")).toBeNull();
  });

  test("a place is two whole numbers on a display, or nothing", () => {
    expect(mapPlace([694, 445])).toEqual({ x: 694, y: 445 });
    expect(mapPlace([693.6, 445.2])).toEqual({ x: 694, y: 445 });
    expect(mapPlace([-1280, 0])).toEqual({ x: -1280, y: 0 });        // a display left of the first
    for (const bad of [null, undefined, "694,445", [694], [694, 445, 1], ["694", "445"], [NaN, 1], [1e9, 1], [1, Infinity],
      { x: 1, y: 2 }, ['1 }) os.exit(', 2]])
      expect(mapPlace(bad)).toBeNull();
    // and a place that is not numbers never reaches the step
    expect(mapWindowEvent({ awaited: STEM, address: "", place: { x: "1 })" as any, y: 2 } }, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`)!.move).toBeNull();
  });

  test("no window Blip did not ask for is the map", () => {
    // nothing waited for: the same class is somebody else's window
    expect(mapWindowEvent(none, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`)).toBeNull();
    const waiting = { awaited: STEM, address: "" };
    expect(mapWindowEvent(waiting, "openwindow", `55d0c0a0b0c0,2,google-chrome,${STEM} in a title`)).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", "55d0c0a0b0c0,2,chrome-maps.google.com__-Default,Google Maps")).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", "55d0c0a0b0c0,2,chrome-www.google.com__maps_search_-Default,Google Maps")).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", "55d0c0a0b0c0,2")).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", `not-hex,2,${CLASS},Maps`)).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", `55d0" }) os.exit(,2,${CLASS},Maps`)).toBeNull();
    expect(mapWindowEvent({ awaited: 'x" })', address: "" }, "openwindow", `55d0c0a0b0c0,2,chrome-x" })-Default,Maps`)).toBeNull();
    expect(mapWindowEvent(waiting, "activewindow", `55d0c0a0b0c0,2,${CLASS},Maps`)).toBeNull();
    expect(mapWindowEvent(waiting, "openwindow", undefined)).toBeNull();
  });

  test("a second address takes the place of the first map: one window, not a pile", () => {
    const open = { awaited: STEM, address: "aaaa1111" };
    expect(mapWindowEvent(open, "openwindow", `bbbb2222,2,${CLASS},Maps`))
      .toEqual({ awaited: "", address: "bbbb2222", place: null, close: "aaaa1111", focus: "bbbb2222", move: null });
    // the first one closing afterwards is not the map closing
    expect(mapWindowEvent({ awaited: "", address: "bbbb2222" }, "closewindow", "aaaa1111")).toBeNull();
  });

  test("the map closing is noticed, and waiting for the next one is not ended by it", () => {
    expect(mapWindowEvent({ awaited: "", address: "bbbb2222" }, "closewindow", "bbbb2222")).toEqual({ awaited: "", address: "", place: null, close: "", focus: "", move: null });
    expect(mapWindowEvent({ awaited: "", address: "bbbb2222" }, "closewindow", "0xBBBB2222\n".trim())).not.toBeNull();
    expect(mapWindowEvent({ awaited: STEM, address: "bbbb2222" }, "closewindow", "bbbb2222")).toEqual({ awaited: STEM, address: "", place: null, close: "", focus: "", move: null });
    expect(mapWindowEvent(none, "closewindow", "bbbb2222")).toBeNull();
    expect(mapWindowEvent(none, "closewindow", "")).toBeNull();
  });

  test("the built module says the same, and the helper's stem is one it takes", async () => {
    const built = await import("./AddressLinks.mjs");
    expect(built.mapWindowWanted("browser")).toBe(false);
    expect(built.mapWindowWanted("")).toBe(true);
    expect(built.MAP_RULE_OFF).toBe(MAP_RULE_OFF);
    for (const template of ["https://www.google.com/maps/search/<Q>", OSM_TEMPLATE, "https://wheelmap.org/search?q=<Q>"])
      for (const address of [ADDRESS, "1 Rue de l'Église!*~()", "東".repeat(200)]) {
        const stem = classStem(pageUrl(template, address));
        expect(built.mapClassStem(stem)).toBe(stem);
        expect(built.mapCarries(`chrome-${stem.replace(/\*/g, "_")}-Default`, stem)).toBe(true);
      }
    expect(built.mapWindowEvent({ awaited: STEM, address: "" }, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`))
      .toEqual(mapWindowEvent({ awaited: STEM, address: "" }, "openwindow", `55d0c0a0b0c0,2,${CLASS},Maps`));
  });
});
