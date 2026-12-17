// address-links.ts
var MAX_QUERY = 200;
var GEO = "geo:0,0?q=";
function encode(query) {
  return encodeURIComponent(query).replace(/%2C/g, ",").replace(/%2F/g, "/");
}
function mapHref(query) {
  const q = typeof query === "string" ? query.trim() : "";
  if (q === "" || q.length > MAX_QUERY || /[\u0000-\u001f\u007f]/.test(q))
    return "";
  return GEO + encode(q);
}
function mapQuery(href) {
  const h = typeof href === "string" ? href : "";
  if (!h.startsWith(GEO))
    return "";
  const packed = h.slice(GEO.length);
  if (!/^(?:[A-Za-z0-9_.!~*'(),/-]|%[0-9A-F]{2})+$/.test(packed))
    return "";
  let query;
  try {
    query = decodeURIComponent(packed);
  } catch (_) {
    return "";
  }
  return mapHref(query) === h ? query : "";
}
function isMapLink(href) {
  return mapQuery(href) !== "";
}
function mapWebUrl(href) {
  const query = mapQuery(href);
  return query === "" ? "" : "https://www.openstreetmap.org/search?query=" + encodeURIComponent(query).replace(/'/g, "%27");
}
function mapLinks(html) {
  const out = [];
  const anchors = /<a href="(geo:[^"]*)">/g;
  const markup = typeof html === "string" ? html : "";
  for (let m = anchors.exec(markup);m !== null; m = anchors.exec(markup)) {
    const href = m[1].replace(/&#39;/g, "'");
    if (isMapLink(href) && out.indexOf(href) < 0)
      out.push(href);
  }
  return out;
}
export {
  mapWebUrl,
  mapQuery,
  mapLinks,
  mapHref,
  isMapLink,
  MAX_QUERY
};
