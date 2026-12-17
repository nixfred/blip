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

/** `map_window=` in bridge.conf: the window is the default, and only a value that says no turns it off
 *  (`off`, as the other keys spell it, or `browser`, which is where the map then opens). */
export function mapWindowWanted(value: unknown): boolean {
  return !/^(?:off|no|false|0|browser)$/i.test(typeof value === "string" ? value.trim() : "");
}

/** What a map window's class may hold: the page's host and path, as map-window.ts's classPart makes it. */
export function mapClassPart(part: unknown): string {
  return typeof part === "string" && /^[A-Za-z0-9._-]{1,200}$/.test(part) ? part : "";
}

export interface MapWindow {
  /** What the class of the window being waited for holds, "" when none was asked for. */
  awaited: string;
  /** Hyprland's address of the map window that is open, bare hex, "" when there is none. */
  address: string;
}
export interface MapWindowStep extends MapWindow {
  /** A window to close: the map that was open when another address was opened. One map, not a pile. */
  close: string;
  /** A window to give the keyboard: the map that just opened. */
  focus: string;
}

/** What one Hyprland event (`openwindow>>address,workspace,class,title`, `closewindow>>address`) makes of
 *  the map window, or null when it changes nothing. A window is the map only while one is waited for and
 *  only by its class, so no window Blip did not ask for is ever closed, focused or stepped aside for. */
export function mapWindowEvent(state: MapWindow, name: unknown, data: unknown): MapWindowStep | null {
  const fields = (typeof data === "string" ? data : "").split(",");
  const address = (fields[0] || "").trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{1,16}$/.test(address)) return null;
  if (name === "openwindow") {
    const part = mapClassPart(state.awaited);
    if (part === "" || fields.length < 3 || fields[2]!.indexOf(part) < 0) return null;
    return { awaited: "", address, close: state.address !== address ? state.address : "", focus: address };
  }
  if (name === "closewindow" && state.address !== "" && address === state.address)
    return { awaited: state.awaited, address: "", close: "", focus: "" };
  return null;
}
