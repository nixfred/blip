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
function mapWindowWanted(value) {
  return !/^(?:off|no|false|0|browser)$/i.test(typeof value === "string" ? value.trim() : "");
}
function mapClassPart(part) {
  return typeof part === "string" && /^[A-Za-z0-9._-]{1,200}$/.test(part) ? part : "";
}
function mapWindowEvent(state, name, data) {
  const fields = (typeof data === "string" ? data : "").split(",");
  const address = (fields[0] || "").trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{1,16}$/.test(address))
    return null;
  if (name === "openwindow") {
    const part = mapClassPart(state.awaited);
    if (part === "" || fields.length < 3 || fields[2].indexOf(part) < 0)
      return null;
    return { awaited: "", address, close: state.address !== address ? state.address : "", focus: address };
  }
  if (name === "closewindow" && state.address !== "" && address === state.address)
    return { awaited: state.awaited, address: "", close: "", focus: "" };
  return null;
}
export {
  mapWindowWanted,
  mapWindowEvent,
  mapWebUrl,
  mapQuery,
  mapLinks,
  mapHref,
  mapClassPart,
  isMapLink,
  MAX_QUERY
};
