// Shared-city display policy. No filesystem, network, coordinates or messages.
// Rebuild QML module: bun build city-policy.ts --target browser --format esm --outfile City.mjs

export const CITY_TTL_MS = 5 * 60 * 1000;
export const CITY_MAX_LOCATION_AGE_MS = 24 * 60 * 60 * 1000;
export const CITY_CLOCK_SKEW_MS = 5000;

export interface CityRecord {
  ok: boolean;
  chat: string;
  city: string | null;
  /** A place that is no city, as Find My wrote it. Only with shared_place=on. */
  place?: string | null;
  observedAt?: string;
  expiresAt?: string;
  reason?: string;
}

const CITY_REASONS = ["available", "disabled", "not-direct", "no-match", "location-unavailable",
  "source-unavailable", "unsupported-location", "observation-too-old", "bridge-failed", "invalid-response"];

export function cityReason(value: unknown): string {
  return typeof value === "string" && CITY_REASONS.indexOf(value) >= 0 ? value : "";
}

/** Exact identity only: a shared national-number suffix is not identity. */
export function cityIdentity(value: unknown): string {
  if (typeof value !== "string" || value.length > 254 || value !== value.trim()) return "";
  if (/^[^@\s<>\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+@[^@\s<>\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+$/.test(value))
    return "email:" + value.toLowerCase();
  if (value.length > 64 || !/^\+?[0-9][0-9 ().-]*$/.test(value)) return "";
  const digits = value.replace(/[^0-9]/g, "");
  return /^[1-9][0-9]{6,14}$/.test(digits) ? "phone:" + digits : "";
}

/** Parsed as data, with the shim's comments and optional quotes. */
function confSwitch(conf: string, key: string): boolean {
  let enabled = false;
  for (const raw of String(conf || "").split("\n")) {
    const line = raw.split("#", 1)[0]!;
    const match = /^\s*([a-z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || match[1] !== key) continue;
    const value = match[2]!.replace(/^(['"])(.*)\1$/, "$2").toLowerCase();
    enabled = /^(on|yes|true|1)$/.test(value);
  }
  return enabled;
}

export function parseSharedCity(conf: string): boolean { return confSwitch(conf, "shared_city"); }

/** shared_place=on: a place that is no city (a named place, a label, a street)
 * is shown as Find My writes it. Off, only a city ever leaves the Mac. It adds
 * to shared_city and does nothing without it. */
export function parseSharedPlace(conf: string): boolean { return confSwitch(conf, "shared_place"); }

/** Final plain-text guard for a city already validated by city.ts. Keep this
 * portable: Qt's JavaScript engine lacks Unicode property regex escapes. */
function plainCity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 120
    && value === value.trim()
    && !/[\x00-\x1f\x21-\x26\x28-\x2b\x2f-\x40\x5b-\x60\x7b-\x9f\u2028-\u202e\u2066-\u2069]/.test(value)
    && /[^ .,'’ʼ\-]/.test(value);
}

/** The same guard for a place: it may also hold digits and the marks of a name
 * or an address ("Pier 39", "Barnes & Noble", "12 Example Road"). No markup, no
 * control or direction characters, and something that is not a digit or a mark. */
export function plainPlace(value: unknown): value is string {
  return typeof value === "string" && value.length >= 2 && value.length <= 80
    && value === value.trim()
    && !/\b(?:unavailable|no location|not found)\b|[0-9]\.[0-9].*[0-9]\.[0-9]/i.test(value)
    && !/[\x00-\x1f\x21\x22\x24\x25\x2a\x2b\x3a-\x40\x5b-\x60\x7b-\x9f\u2028-\u202e\u2066-\u2069]/.test(value)
    && /[^ .,'’ʼ\-0-9&\/()#]/.test(value);
}

/** What a record has to show: its city, or else its place. */
function shownText(data: CityRecord): string {
  if (plainCity(data.city)) return data.city;
  return (data.city === null || data.city === undefined) && plainPlace(data.place) ? data.place : "";
}

function utcMillis(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return NaN;
  const stamp = Date.parse(value);
  // Date.parse normalizes impossible dates; those must not extend freshness.
  return Number.isFinite(stamp) && new Date(stamp).toISOString().replace(/\.000Z$/, "Z") === value.replace(/\.000Z$/, "Z")
    ? stamp : NaN;
}

/** Called on every UI clock tick so stale data disappears without a reply.
 * The city, or the place of a record that has one (shared_place=on). */
export function visibleCity(record: unknown, chat: unknown, now = Date.now()): string {
  if (!record || typeof record !== "object" || Array.isArray(record) || !Number.isFinite(now)) return "";
  const data = record as CityRecord;
  const identity = cityIdentity(chat);
  const text = shownText(data);
  if (!identity || data.ok !== true || cityIdentity(data.chat) !== identity || !text) return "";
  const observed = utcMillis(data.observedAt), expires = utcMillis(data.expiresAt);
  if (!Number.isFinite(observed) || !Number.isFinite(expires)
    || observed > now + CITY_CLOCK_SKEW_MS || now - observed >= CITY_MAX_LOCATION_AGE_MS
    || expires <= now || expires <= observed
    || expires > now + CITY_TTL_MS + CITY_CLOCK_SKEW_MS
    || expires > observed + CITY_MAX_LOCATION_AGE_MS) return "";
  return text;
}

/** Keep an older Find My observation useful without presenting it as live. */
export function citySubtitle(record: unknown, chat: unknown, now = Date.now()): string {
  const city = visibleCity(record, chat, now);
  if (!city) return "";
  const minutes = Math.max(0, Math.floor((now - utcMillis((record as CityRecord).observedAt)) / 60000));
  if (minutes < 5) return city;
  const age = minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} hr ago`;
  return `${city} · ${age}`;
}

/** Safe for status IPC: no handles, names, city text, or message metadata. */
export function cityDiagnostics(record: unknown, chat: unknown, now = Date.now()) {
  const data = record && typeof record === "object" && !Array.isArray(record) ? record as CityRecord : null;
  const eligible = !!cityIdentity(chat);
  const visible = !!visibleCity(data, chat, now);
  let reason = eligible ? "waiting" : "not-direct";
  if (data) {
    if (!eligible || cityIdentity(data.chat) !== cityIdentity(chat)) reason = "invalid-response";
    else if (visible) reason = "available";
    else if (!data.ok) reason = cityReason(data.reason) || "bridge-failed";
    else if (!data.city && !data.place) reason = cityReason(data.reason) || "location-unavailable";
    else if (utcMillis(data.expiresAt) <= now) reason = "expired";
    else reason = "invalid-response";
  }
  return { eligible, hasRecord: !!data, responseOk: data?.ok === true,
    hasCity: typeof data?.city === "string" && data.city.length > 0,
    hasPlace: typeof data?.place === "string" && data.place.length > 0, visible, reason };
}

/** A matched Find My person without a location is different from no match. */
export function cityStateLabel(record: unknown, chat: unknown, now = Date.now()): string {
  const status = cityDiagnostics(record, chat, now);
  return status.eligible && status.responseOk && !status.hasCity && !status.hasPlace
    && status.reason === "location-unavailable" ? "Location unavailable" : "";
}
