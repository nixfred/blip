// track-links.ts
var NAMES = { ups: "UPS", usps: "USPS", fedex: "FedEx", dhl: "DHL", amazon: "Amazon" };
var PAGES = {
  ups: "https://www.ups.com/track?tracknum=",
  usps: "https://tools.usps.com/go/TrackConfirmAction?tLabels=",
  fedex: "https://www.fedex.com/fedextrack/?trknbr=",
  dhl: "https://www.dhl.com/en/express/tracking.html?brand=DHL&AWB=",
  amazon: "https://track.amazon.com/tracking/"
};
function mod10(digits, nearest, next) {
  let sum = 0;
  for (let i = digits.length - 2, odd = true;i >= 0; i--, odd = !odd)
    sum += Number(digits.charAt(i)) * (odd ? nearest : next);
  return (10 - sum % 10) % 10 === Number(digits.charAt(digits.length - 1));
}
function upsFits(number) {
  let digits = "";
  for (let i = 2;i < number.length; i++) {
    const c = number.charCodeAt(i);
    digits += c > 64 ? String((c - 63) % 10) : number.charAt(i);
  }
  return mod10(digits, 1, 2);
}
function fedex12Fits(number) {
  const weights = [3, 1, 7];
  let sum = 0;
  for (let i = 0;i < 11; i++)
    sum += Number(number.charAt(i)) * weights[i % 3];
  return sum % 11 % 10 === Number(number.charAt(11));
}
function postalFits(number) {
  const weights = [8, 6, 4, 2, 3, 5, 9, 7];
  let sum = 0;
  for (let i = 0;i < 8; i++)
    sum += Number(number.charAt(2 + i)) * weights[i];
  const check = 11 - sum % 11;
  return (check === 10 ? 0 : check === 11 ? 5 : check) === Number(number.charAt(10));
}
function carrierOf(number, says) {
  if (/^1Z[A-Z0-9]{15}[0-9]$/.test(number))
    return upsFits(number) ? "ups" : "";
  if (/^TB[ACM][0-9]{12}$/.test(number))
    return "amazon";
  if (/^[A-Z]{2}[0-9]{9}US$/.test(number))
    return postalFits(number) ? "usps" : "";
  if (!/^[0-9]+$/.test(number))
    return "";
  if (/^9[1-5]/.test(number) && number.length === 22)
    return mod10(number, 3, 1) ? "usps" : "";
  if (/^96/.test(number) && number.length === 22)
    return mod10(number.slice(7), 3, 1) ? "fedex" : "";
  const fedex = /\bfed\s?ex\b/i.test(says);
  if (number.length === 20 && /\busps\b|\bcertified\b|\bpost(?:al| office)\b/i.test(says))
    return mod10(number, 3, 1) ? "usps" : "";
  if (number.length === 15 && fedex)
    return mod10(number, 3, 1) ? "fedex" : "";
  if (/\bdhl\b/i.test(says) && (number.length === 10 || number.length === 11))
    return Number(number.slice(0, -1)) % 7 === Number(number.slice(-1)) ? "dhl" : "";
  if (number.length === 12 && (fedex || /\btrack(?:ing)?\b/i.test(says) && !/\b(?:ups|usps|dhl)\b/i.test(says)))
    return fedex12Fits(number) ? "fedex" : "";
  return "";
}
function findTracking(text) {
  const t = typeof text === "string" ? text : "";
  const out = [];
  const shapes = /1[ -]?Z(?:[ -]?[A-Z0-9]){16}|TB[ACM][0-9]{12}|[A-Z]{2} ?[0-9]{3} ?[0-9]{3} ?[0-9]{3} ?US|[0-9](?:[ -]?[0-9]){9,33}/gi;
  for (let m = shapes.exec(t);m !== null; m = shapes.exec(t)) {
    let start = m.index;
    const end = start + m[0].length;
    if (/[A-Za-z0-9_+$€£.,@/=-]/.test(t.charAt(start - 1)) && !/\s/.test(t.charAt(start - 1)))
      continue;
    if (/[A-Za-z0-9_@/]/.test(t.charAt(end)) || /^[.,:-][0-9]/.test(t.slice(end, end + 2)))
      continue;
    let number = m[0].replace(/[ -]/g, "").toUpperCase();
    const routed = /^420(?:[0-9]{5}|[0-9]{9})(9[1-5][0-9]{20})$/.exec(number);
    if (routed) {
      for (let skip = number.length - 22;skip > 0; start++)
        if (/[0-9]/.test(t.charAt(start)))
          skip--;
      while (/[ -]/.test(t.charAt(start)))
        start++;
      number = routed[1];
    }
    const carrier = carrierOf(number, t);
    if (carrier !== "")
      out.push({ carrier, name: NAMES[carrier], number, start, end });
  }
  return out;
}
var LINK = /^blip-track:(ups|usps|fedex|dhl|amazon):([A-Z0-9]{10,22})$/;
function trackHref(found) {
  const href = "blip-track:" + found.carrier + ":" + found.number;
  return LINK.test(href) ? href : "";
}
function trackOf(href) {
  const m = LINK.exec(typeof href === "string" ? href : "");
  return m ? { carrier: m[1], name: NAMES[m[1]], number: m[2] } : null;
}
function isTrackLink(href) {
  return trackOf(href) !== null;
}
function trackPage(href) {
  const t = trackOf(href);
  return t ? PAGES[t.carrier] + t.number : "";
}
function trackLinks(html) {
  const out = [];
  const anchors = /<a href="(blip-track:[^"]*)">/g;
  const markup = typeof html === "string" ? html : "";
  for (let m = anchors.exec(markup);m !== null; m = anchors.exec(markup))
    if (isTrackLink(m[1]) && out.indexOf(m[1]) < 0)
      out.push(m[1]);
  return out;
}
function trackLabel(href) {
  const t = trackOf(href);
  return t ? t.name + "  …" + t.number.slice(-6) : "";
}
export {
  trackPage,
  trackOf,
  trackLinks,
  trackLabel,
  trackHref,
  isTrackLink,
  findTracking
};
