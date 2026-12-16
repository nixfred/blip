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
