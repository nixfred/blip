// The map link a street address becomes → AddressLinks.mjs.
// Rebuild the QML module: bun build address-links.ts --target browser --format esm --outfile AddressLinks.mjs
//
// `geo:0,0?q=<address>` is the form every map takes a search in (RFC 5870 has
// only coordinates; the query is Android's, and what desktop handlers read).
// The link is built here and read back here, so the one thing the view hands
// to xdg-open is a link this file made: one query, percent-encoded throughout.
//
// Finding the address is address-find.ts, which runs under bun only. Keep this
// file to what QML's JavaScript engine reads: it has no Unicode property escapes
// in a pattern and no `catch` without a binding, and one of either makes the
// whole module, and the view that imports it, fail to load.

/** An address longer than this is not one, and a link is never made for it. */
export const MAX_QUERY = 200;

const GEO = "geo:0,0?q=";

/** The query, percent-encoded as a `geo:` link carries it: a space is %20, and a comma, a slash and an
 *  apostrophe stay as they are. KDE's handlers, which every desktop with kguiaddons has, decode the query
 *  only part of the way and encode the result again, so an encoded comma reached the map as the five
 *  characters "%252C" (measured with the Google Maps and OpenStreetMap handlers, 2026-12-16). Every other
 *  reader decodes either form. A "#" has to be encoded, and that one they do read. */
function encode(query: string): string {
  return encodeURIComponent(query).replace(/%2C/g, ",").replace(/%2F/g, "/");
}

/** The link for an address, "" for anything a map could not be asked. */
export function mapHref(query: unknown): string {
  const q = typeof query === "string" ? query.trim() : "";
  if (q === "" || q.length > MAX_QUERY || /[\u0000-\u001f\u007f]/.test(q)) return "";
  return GEO + encode(q);
}

/** The address a map link is for, "" when it is not a link mapHref made. */
export function mapQuery(href: unknown): string {
  const h = typeof href === "string" ? href : "";
  if (!h.startsWith(GEO)) return "";
  const packed = h.slice(GEO.length);
  if (!/^(?:[A-Za-z0-9_.!~*'(),/-]|%[0-9A-F]{2})+$/.test(packed)) return "";
  let query: string;
  try { query = decodeURIComponent(packed); } catch (_) { return ""; }
  return mapHref(query) === h ? query : "";
}

export function isMapLink(href: unknown): boolean { return mapQuery(href) !== ""; }

/** Where the address opens when the desktop has no map set up for `geo:` links: OpenStreetMap, in the browser. */
export function mapWebUrl(href: unknown): string {
  const query = mapQuery(href);
  return query === "" ? "" : "https://www.openstreetmap.org/search?query=" + encodeURIComponent(query).replace(/'/g, "%27");
}

/** The map links in a bubble's markup, in order: what Enter on the bubble can open. An apostrophe is the
 *  one character of a link that the markup escapes. */
export function mapLinks(html: unknown): string[] {
  const out: string[] = [];
  const anchors = /<a href="(geo:[^"]*)">/g;
  const markup = typeof html === "string" ? html : "";
  for (let m = anchors.exec(markup); m !== null; m = anchors.exec(markup)) {
    const href = m[1]!.replace(/&#39;/g, "'");
    if (isMapLink(href) && out.indexOf(href) < 0) out.push(href);
  }
  return out;
}

// ------------------------------------------------------------ the map's own window
// An address clicked in Blip opens in a window of its own (map-window.ts starts it, and says what its
// class will hold). What follows is the part QML runs: the key that turns the window off, and what
// Hyprland's window events mean for the one map window Blip keeps track of.

/** `map_window=` in bridge.conf, and `track_window=` for a parcel's page: the window is the default, and only a value that says no turns it off
 *  (`off`, as the other keys spell it, or `browser`, which is where the map then opens). */
export function mapWindowWanted(value: unknown): boolean {
  return !/^(?:off|no|false|0|browser)$/i.test(typeof value === "string" ? value.trim() : "");
}

/** The one window rule the map's helper sets (map-window.ts), by name. */
export const MAP_RULE = "blip-map";
/** That rule, switched off: what the host runs when no map is waited for any more, so the rule floats
 *  nothing after the window it was set for (it names only the page's part, so while a launch waits it
 *  also floats a window of that page that something else opens). A named rule declared again with
 *  `enabled = false` stops applying,
 *  a window it placed keeps its float, size and place, and declaring off a rule nobody set answers "ok"
 *  (measured in a private Hyprland 0.57.2). */
export const MAP_RULE_OFF = `hl.window_rule({ name = "${MAP_RULE}", enabled = false })`;

/** What the class of the window one launch opens carries, as the helper works it out (map-window.ts,
 *  classStem): the page's host and path, the address included where the page has it in its path. ""
 *  for anything else. It is only ever compared (mapCarries), never put in a command. */
export function mapClassStem(stem: unknown): string {
  return typeof stem === "string" && /^[A-Za-z0-9._~!*'()%-]{1,2400}$/.test(stem) ? stem : "";
}

/** Whether a window's class is the one a launch's page gives it. A Chromium-family browser calls an app
 *  window `<browser>-<host>_<path with _ for />-<profile>`, and of what a page's address can hold here it
 *  writes only an asterisk differently, as "_" (measured with Chromium 159: letters, digits, "%", "-",
 *  ".", "!", "~", "(" and ")" kept). So the stem must be the whole of what lies between the browser's
 *  name and the profile's: the page for "1 Main St" is not the page for "1 Main St-B" or "1 Main Street". */
export function mapCarries(cls: unknown, stem: unknown): boolean {
  const s = mapClassStem(stem);
  if (s === "" || typeof cls !== "string") return false;
  const first = cls.indexOf("-"), last = cls.lastIndexOf("-");
  return first > 0 && last > first + 1 && cls.slice(first + 1, last) === s.replace(/\*/g, "_");
}

/** What the popout tells the map's helper to keep clear of: its card on its display, as one line of
 *  JSON, or "" for nothing. `rect` is the panel's own (x, y, width, height on the screen). The popout
 *  is a layer, drawn over every window, so a map that reached under the card was covered by it. */
export function mapAvoidLine(monitor: unknown, rect: unknown): string {
  const r = rect as any;
  if (typeof monitor !== "string" || monitor === "" || monitor.length > 100 || !r) return "";
  const n = [r.x, r.y, r.width, r.height].map(Number);
  if (!n.every((k) => isFinite(k) && Math.abs(k) < 100000) || n[2]! <= 0 || n[3]! <= 0) return "";
  return JSON.stringify({ monitor: monitor, avoid: { x: Math.round(n[0]!), y: Math.round(n[1]!), w: Math.round(n[2]!), h: Math.round(n[3]!) } });
}

/** Where the helper put a map that is not centred (beside the popout's card): the window's corner in
 *  the layout's pixels, as the helper printed it (`[x, y]`), or null. */
export function mapPlace(at: unknown): { x: number; y: number } | null {
  if (!Array.isArray(at) || at.length !== 2 || typeof at[0] !== "number" || typeof at[1] !== "number") return null;
  if (!isFinite(at[0]) || !isFinite(at[1]) || Math.abs(at[0]) > 100000 || Math.abs(at[1]) > 100000) return null;
  return { x: Math.round(at[0]), y: Math.round(at[1]) };
}

export interface MapWindow {
  /** What the class of the window being waited for carries (mapClassStem), "" when none is. One launch
   *  is waited for at a time (the host's mapBegin), so there is never a second to give a window to. */
  awaited: string;
  /** Hyprland's address of the map window that is open, bare hex, "" when there is none. */
  address: string;
  /** Where the window being waited for belongs when it is not centred (mapPlace), else null. */
  place?: { x: number; y: number } | null;
}
export interface MapWindowStep extends MapWindow {
  /** A window to close: the map that was open when another address was opened. One map, not a pile. */
  close: string;
  /** A window to give the keyboard: the map that just opened. */
  focus: string;
  /** Where to put the window that just opened, or null: the helper's rule has already placed it, and
   *  this puts it there again. In a private Hyprland 0.57.2 a rule's `move` was ignored in about half
   *  the sessions, for a terminal and a browser alike, and the window opened centred, under the card. */
  move: { x: number; y: number } | null;
}

/** What one Hyprland event (`openwindow>>address,workspace,class,title`, `closewindow>>address`) makes of
 *  the map window, or null when it changes nothing. A window is the map only while a launch waits for it
 *  and only when its class is that launch's page (mapCarries), so Blip never closes, moves, focuses or
 *  steps aside for a window it did not open, and the map that is closed when another opens is always one
 *  Blip opened. */
export function mapWindowEvent(state: MapWindow, name: unknown, data: unknown): MapWindowStep | null {
  const fields = (typeof data === "string" ? data : "").split(",");
  const address = (fields[0] || "").trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{1,16}$/.test(address)) return null;
  if (name === "openwindow") {
    if (fields.length < 3 || !mapCarries(fields[2], state.awaited)) return null;
    return { awaited: "", address, place: null, close: state.address !== address ? state.address : "", focus: address,
      move: mapPlace(state.place ? [state.place.x, state.place.y] : null) };
  }
  if (name === "closewindow" && state.address !== "" && address === state.address)
    return { awaited: state.awaited, address: "", place: state.place || null, close: "", focus: "", move: null };
  return null;
}
