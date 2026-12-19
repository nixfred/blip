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
var MAP_RULE = "blip-map";
var MAP_RULE_OFF = `hl.window_rule({ name = "${MAP_RULE}", enabled = false })`;
function mapClassStem(stem) {
  return typeof stem === "string" && /^[A-Za-z0-9._~!*'()%-]{1,2400}$/.test(stem) ? stem : "";
}
function mapCarries(cls, stem) {
  const s = mapClassStem(stem);
  if (s === "" || typeof cls !== "string")
    return false;
  const first = cls.indexOf("-"), last = cls.lastIndexOf("-");
  return first > 0 && last > first + 1 && cls.slice(first + 1, last) === s.replace(/\*/g, "_");
}
function mapAvoidLine(monitor, rect) {
  const r = rect;
  if (typeof monitor !== "string" || monitor === "" || monitor.length > 100 || !r)
    return "";
  const n = [r.x, r.y, r.width, r.height].map(Number);
  if (!n.every((k) => isFinite(k) && Math.abs(k) < 1e5) || n[2] <= 0 || n[3] <= 0)
    return "";
  return JSON.stringify({ monitor, avoid: { x: Math.round(n[0]), y: Math.round(n[1]), w: Math.round(n[2]), h: Math.round(n[3]) } });
}
function mapPlace(at) {
  if (!Array.isArray(at) || at.length !== 2 || typeof at[0] !== "number" || typeof at[1] !== "number")
    return null;
  if (!isFinite(at[0]) || !isFinite(at[1]) || Math.abs(at[0]) > 1e5 || Math.abs(at[1]) > 1e5)
    return null;
  return { x: Math.round(at[0]), y: Math.round(at[1]) };
}
function mapWindowEvent(state, name, data) {
  const fields = (typeof data === "string" ? data : "").split(",");
  const address = (fields[0] || "").trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{1,16}$/.test(address))
    return null;
  if (name === "openwindow") {
    if (fields.length < 3 || !mapCarries(fields[2], state.awaited))
      return null;
    return {
      awaited: "",
      address,
      place: null,
      close: state.address !== address ? state.address : "",
      focus: address,
      move: mapPlace(state.place ? [state.place.x, state.place.y] : null)
    };
  }
  if (name === "closewindow" && state.address !== "" && address === state.address)
    return { awaited: state.awaited, address: "", place: state.place || null, close: "", focus: "", move: null };
  return null;
}
export {
  mapWindowWanted,
  mapWindowEvent,
  mapWebUrl,
  mapQuery,
  mapPlace,
  mapLinks,
  mapHref,
  mapClassStem,
  mapCarries,
  mapAvoidLine,
  isMapLink,
  MAX_QUERY,
  MAP_RULE_OFF,
  MAP_RULE
};
