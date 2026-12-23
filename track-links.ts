// Which parcel numbers a message holds, and the `blip-track:` link each becomes → TrackLinks.mjs.
// Rebuild the QML module: bun build track-links.ts --target browser --format esm --outfile TrackLinks.mjs
//
// A number is taken only when its carrier's own check digit fits it, and where a number of that length
// could be anything (an order, an account, a phone) only in a message that also says whose it is. A miss
// leaves plain text; a wrong hit underlines a number that is no parcel. The formats and their sample
// numbers are the tracking_number_data project's.
//
// Keep this to what QML's JavaScript engine reads (no \p{…}, no `catch` without a binding).

export interface Tracking { carrier: string; name: string; number: string }
export interface FoundTracking extends Tracking { start: number; end: number }

const NAMES: { [carrier: string]: string } = { ups: "UPS", usps: "USPS", fedex: "FedEx", dhl: "DHL", amazon: "Amazon" };
const PAGES: { [carrier: string]: string } = {
  ups: "https://www.ups.com/track?tracknum=",
  usps: "https://tools.usps.com/go/TrackConfirmAction?tLabels=",
  fedex: "https://www.fedex.com/fedextrack/?trknbr=",
  dhl: "https://www.dhl.com/en/express/tracking.html?brand=DHL&AWB=",
  amazon: "https://track.amazon.com/tracking/",
};

/** Sum of the digits before the last, weighted in turn from the one beside the last. */
function mod10(digits: string, nearest: number, next: number): boolean {
  let sum = 0;
  for (let i = digits.length - 2, odd = true; i >= 0; i--, odd = !odd) sum += Number(digits.charAt(i)) * (odd ? nearest : next);
  return (10 - (sum % 10)) % 10 === Number(digits.charAt(digits.length - 1));
}

function upsFits(number: string): boolean {
  let digits = "";
  for (let i = 2; i < number.length; i++) {
    const c = number.charCodeAt(i);
    digits += c > 64 ? String((c - 63) % 10) : number.charAt(i);
  }
  return mod10(digits, 1, 2);
}

function fedex12Fits(number: string): boolean {
  const weights = [3, 1, 7];
  let sum = 0;
  for (let i = 0; i < 11; i++) sum += Number(number.charAt(i)) * weights[i % 3]!;
  return (sum % 11) % 10 === Number(number.charAt(11));
}

/** The two letters, eight digits, check digit and country of the postal union's own numbers. */
function postalFits(number: string): boolean {
  const weights = [8, 6, 4, 2, 3, 5, 9, 7];
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(number.charAt(2 + i)) * weights[i]!;
  const check = 11 - (sum % 11);
  return (check === 10 ? 0 : check === 11 ? 5 : check) === Number(number.charAt(10));
}

/** Whose number this is, "" when nobody's. `says` is the message it is in. */
function carrierOf(number: string, says: string): string {
  if (/^1Z[A-Z0-9]{15}[0-9]$/.test(number)) return upsFits(number) ? "ups" : "";
  if (/^TB[ACM][0-9]{12}$/.test(number)) return "amazon";
  if (/^[A-Z]{2}[0-9]{9}US$/.test(number)) return postalFits(number) ? "usps" : "";
  if (!/^[0-9]+$/.test(number)) return "";
  if (/^9[1-5]/.test(number) && number.length === 22) return mod10(number, 3, 1) ? "usps" : "";
  if (/^96/.test(number) && number.length === 22) return mod10(number.slice(7), 3, 1) ? "fedex" : "";
  const fedex = /\bfed\s?ex\b/i.test(says);
  if (number.length === 20 && /\busps\b|\bcertified\b|\bpost(?:al| office)\b/i.test(says)) return mod10(number, 3, 1) ? "usps" : "";
  if (number.length === 15 && fedex) return mod10(number, 3, 1) ? "fedex" : "";
  if (/\bdhl\b/i.test(says) && (number.length === 10 || number.length === 11))
    return Number(number.slice(0, -1)) % 7 === Number(number.slice(-1)) ? "dhl" : "";
  if (number.length === 12 && (fedex || /\btrack(?:ing)?\b/i.test(says) && !/\b(?:ups|usps|dhl)\b/i.test(says))) return fedex12Fits(number) ? "fedex" : "";
  return "";
}

/** The parcel numbers in a message, in order. A number may be written in groups ("9400 1000 …"). */
export function findTracking(text: unknown): FoundTracking[] {
  const t = typeof text === "string" ? text : "";
  const out: FoundTracking[] = [];
  // Letters may lead, never end in the middle of a word; groups are parted by one space or hyphen.
  const shapes = /1[ -]?Z(?:[ -]?[A-Z0-9]){16}|TB[ACM][0-9]{12}|[A-Z]{2} ?[0-9]{3} ?[0-9]{3} ?[0-9]{3} ?US|[0-9](?:[ -]?[0-9]){9,33}/gi;
  for (let m = shapes.exec(t); m !== null; m = shapes.exec(t)) {
    let start = m.index;
    const end = start + m[0].length;
    if (/[A-Za-z0-9_+$€£.,@/=-]/.test(t.charAt(start - 1)) && !/\s/.test(t.charAt(start - 1))) continue;
    if (/[A-Za-z0-9_@/]/.test(t.charAt(end)) || /^[.,:-][0-9]/.test(t.slice(end, end + 2))) continue;
    let number = m[0].replace(/[ -]/g, "").toUpperCase();
    // a label's bar code starts with where it is going: 420 and the ZIP, which is no part of the number
    const routed = /^420(?:[0-9]{5}|[0-9]{9})(9[1-5][0-9]{20})$/.exec(number);
    if (routed) {
      for (let skip = number.length - 22; skip > 0; start++) if (/[0-9]/.test(t.charAt(start))) skip--;
      while (/[ -]/.test(t.charAt(start))) start++;
      number = routed[1]!;
    }
    const carrier = carrierOf(number, t);
    if (carrier !== "") out.push({ carrier, name: NAMES[carrier]!, number, start, end });
  }
  return out;
}

const LINK = /^blip-track:(ups|usps|fedex|dhl|amazon):([A-Z0-9]{10,22})$/;

export function trackHref(found: { carrier: string; number: string }): string {
  const href = "blip-track:" + found.carrier + ":" + found.number;
  return LINK.test(href) ? href : "";
}

/** What a tracking link is for, null when it is not a link trackHref made. */
export function trackOf(href: unknown): Tracking | null {
  const m = LINK.exec(typeof href === "string" ? href : "");
  return m ? { carrier: m[1]!, name: NAMES[m[1]!]!, number: m[2]! } : null;
}

export function isTrackLink(href: unknown): boolean { return trackOf(href) !== null; }

/** The carrier's own page for a tracking link, "" for anything else. */
export function trackPage(href: unknown): string {
  const t = trackOf(href);
  return t ? PAGES[t.carrier]! + t.number : "";
}

/** The tracking links in a bubble's markup, in order. */
export function trackLinks(html: unknown): string[] {
  const out: string[] = [];
  const anchors = /<a href="(blip-track:[^"]*)">/g;
  const markup = typeof html === "string" ? html : "";
  for (let m = anchors.exec(markup); m !== null; m = anchors.exec(markup))
    if (isTrackLink(m[1]) && out.indexOf(m[1]!) < 0) out.push(m[1]!);
  return out;
}

/** A row of the list that chooses between several: the carrier, and the end of the number. */
export function trackLabel(href: unknown): string {
  const t = trackOf(href);
  return t ? t.name + "  …" + t.number.slice(-6) : "";
}
