// Walkie seat addressing: a seat is addressed by its identity, not by a
// directory lookup. A seat publishes a CARD — its address (a UUID), its
// endpoint, and its public key — and the card carries its own verification:
// the pin is the SHA-384 of the public key, printed on the card, checked
// before the card is trusted (pin-before-trust). Whoever holds a verified
// card can address the seat; there is no server to ask and no directory to
// poison. The conversation id for a seat is `walkie:<address>`, which is
// what walkie-source.ts routes on.
//
// The card shape mirrors the seat daemon's card.json field for field
// (seat_id / endpoint / hybrid_pub / pin) plus the address; the daemon's
// card carries further ceremony fields this layer never reads. Cards are
// public by design — the private seeds never leave the seat — so a card is
// safe to copy, post, or hand over on paper.
//
// TypeScript side only (node:crypto): pins are verified where cards are
// enrolled, never in QML, so there is no .mjs mirror. Pure functions; the
// spawner that enrolls cards lives with the daemon. See docs/WALKIE.md.

import { createHash } from "node:crypto";

/** Conversation-id prefix for walkie seats: `walkie:<uuid>`. */
export const WALKIE_PREFIX = "walkie:";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PIN_RE = /^[0-9a-f]{96}$/;
const HEX_RE = /^(?:[0-9a-f]{2})+$/;
const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/;
const PORT_RE = /^[1-9]\d{0,4}$/;
const MIN_PUB_HEX = 64;   // >= 32 bytes
const MAX_PUB_HEX = 8192; // <= 4096 bytes
const MAX_CARD_LEN = 16384;
const MAX_SEAT_ID_LEN = 64;

export interface SeatCard {
  /** The seat's identity address: a UUID, lowercase. This IS the address;
   *  the endpoint is just where the identity currently answers. */
  address: string;
  /** Human-chosen seat name, e.g. "seat-a". Display only. */
  seat_id: string;
  /** host:port the seat serves on. Reachability, not identity. */
  endpoint: string;
  /** Hybrid public key, hex. Public by design. */
  hybrid_pub: string;
  /** SHA-384 of the hybrid_pub bytes, 96 lowercase hex chars. A card whose
   *  pin does not recompute from its key is a claim, not a card. */
  pin: string;
}

/** Canonical UUID text (any version), case-insensitive on input. */
export function isUuid(s: string): boolean {
  return UUID_RE.test(String(s || "").toLowerCase());
}

/** The lowercase UUID, or "" when the input is not one. */
export function normalizeAddress(s: string): string {
  const v = String(s || "").trim().toLowerCase();
  return UUID_RE.test(v) ? v : "";
}

/** The conversation id for a seat address, or "" for a non-address. */
export function walkieId(address: string): string {
  const a = normalizeAddress(address);
  return a ? WALKIE_PREFIX + a : "";
}

/** True when a conversation id addresses a walkie seat. */
export function isWalkieId(id: string): boolean {
  const s = String(id || "");
  return s.startsWith(WALKIE_PREFIX) && isUuid(s.slice(WALKIE_PREFIX.length));
}

/** The seat address inside a walkie conversation id, or "". */
export function addressOf(id: string): string {
  const s = String(id || "");
  if (!isWalkieId(s)) return "";
  return s.slice(WALKIE_PREFIX.length).toLowerCase();
}

/** host:port with a strict hostname/IPv4 token and a port in 1..65535. The
 *  walkie serves on plain endpoints; anything fancier is not an endpoint
 *  a card may carry. */
export function endpointOk(endpoint: string): boolean {
  const s = String(endpoint || "");
  const colon = s.lastIndexOf(":");
  if (colon <= 0 || colon === s.length - 1) return false;
  const host = s.slice(0, colon);
  const port = s.slice(colon + 1);
  if (host.length > 253 || !HOST_RE.test(host)) return false;
  if (!PORT_RE.test(port)) return false;
  const n = Number(port);
  return n >= 1 && n <= 65535;
}

/** SHA-384 of the public-key bytes, as the card's pin. "" for non-hex. */
export function pinOf(hybridPubHex: string): string {
  const hex = String(hybridPubHex || "").toLowerCase();
  if (!HEX_RE.test(hex)) return "";
  return createHash("sha384").update(Buffer.from(hex, "hex")).digest("hex");
}

/** The pin grouped for eyeball comparison (8-char groups). */
export function formatPin(pin: string): string {
  const p = String(pin || "").toLowerCase();
  if (!PIN_RE.test(p)) return "";
  return p.replace(/(.{8})(?=.)/g, "$1 ");
}

/** Full card check: every field in shape AND the pin recomputing from the
 *  public key. This is the enrollment gate — a card that fails it is never
 *  enrolled, and the failure says nothing about which field failed. */
export function verifyCard(card: SeatCard | null): boolean {
  if (!card) return false;
  if (!isUuid(card.address)) return false;
  const seat = String(card.seat_id || "");
  if (!seat || seat.length > MAX_SEAT_ID_LEN || /[\u0000-\u001f\u007f]/.test(seat)) return false;
  if (!endpointOk(card.endpoint)) return false;
  const pub = String(card.hybrid_pub || "").toLowerCase();
  if (pub.length < MIN_PUB_HEX || pub.length > MAX_PUB_HEX || !HEX_RE.test(pub)) return false;
  const pin = String(card.pin || "").toLowerCase();
  if (!PIN_RE.test(pin)) return false;
  return pinOf(pub) === pin;
}

/** Parse a seat card from its JSON text. Strict on purpose: unknown fields
 *  are ignored (the daemon's card carries ceremony fields), but every
 *  addressing field must be present, in shape, and pin-verified, or the
 *  result is null. Bounded like every other stdin/JSON reader in Blip. */
export function parseSeatCard(json: string): SeatCard | null {
  const text = String(json || "");
  if (!text || text.length > MAX_CARD_LEN) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  for (const k of ["address", "seat_id", "endpoint", "hybrid_pub", "pin"] as const) {
    if (typeof r[k] !== "string") return null;
  }
  const card: SeatCard = {
    address: normalizeAddress(r.address as string),
    seat_id: r.seat_id as string,
    endpoint: r.endpoint as string,
    hybrid_pub: (r.hybrid_pub as string).toLowerCase(),
    pin: (r.pin as string).toLowerCase(),
  };
  return verifyCard(card) ? card : null;
}
