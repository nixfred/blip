import { describe, expect, test } from "bun:test";
import {
  addressOf, endpointOk, formatPin, isUuid, isWalkieId, normalizeAddress,
  parseSeatCard, pinOf, verifyCard, walkieId, type SeatCard,
} from "./walkie-address";

// Synthetic card: the RFC 4122 example UUID, a TEST-NET-1 endpoint, and a
// throwaway "key" whose bytes are the ASCII of its own warning label. The
// pin is SHA-384 of those bytes, computed once and pinned here so the
// test fails if the derivation ever drifts.
const PUB = "77616c6b69652074657374207075626b65792c206e6f742061207265616c206b6579";
const PIN = "e25ae66be78aa235c71d8df8d7d71e2eb4a0696ca4998b6c447772d59a676af0ba32cbaa4626d2786c0d4ac890ac08c8";
const ADDR = "123e4567-e89b-42d3-a456-426614174000";

const CARD: SeatCard = {
  address: ADDR,
  seat_id: "seat-a",
  endpoint: "192.0.2.10:8799",
  hybrid_pub: PUB,
  pin: PIN,
};

describe("walkie addresses", () => {
  test("uuid shape and normalization", () => {
    expect(isUuid(ADDR)).toBe(true);
    expect(isUuid(ADDR.toUpperCase())).toBe(true);
    expect(isUuid("123e4567e89b42d3a456426614174000")).toBe(false);
    expect(isUuid("")).toBe(false);
    expect(normalizeAddress("  " + ADDR.toUpperCase() + " ")).toBe(ADDR);
    expect(normalizeAddress("seat-a")).toBe("");
  });

  test("conversation ids round-trip", () => {
    expect(walkieId(ADDR)).toBe("walkie:" + ADDR);
    expect(walkieId("nope")).toBe("");
    expect(isWalkieId("walkie:" + ADDR)).toBe(true);
    expect(isWalkieId(ADDR)).toBe(false);
    expect(isWalkieId("walkie:")).toBe(false);
    expect(isWalkieId("walkie:seat-a")).toBe(false);
    expect(addressOf("walkie:" + ADDR)).toBe(ADDR);
    expect(addressOf("+15551234567")).toBe("");
  });

  test("endpoints are host:port and nothing fancier", () => {
    expect(endpointOk("192.0.2.10:8799")).toBe(true);
    expect(endpointOk("seat.example:8799")).toBe(true);
    expect(endpointOk("192.0.2.10")).toBe(false);
    expect(endpointOk("192.0.2.10:0")).toBe(false);
    expect(endpointOk("192.0.2.10:65536")).toBe(false);
    expect(endpointOk("192.0.2.10:abc")).toBe(false);
    expect(endpointOk("has space:8799")).toBe(false);
    expect(endpointOk(":8799")).toBe(false);
  });
});

describe("seat cards and pins", () => {
  test("the pin is the SHA-384 of the public key bytes", () => {
    expect(pinOf(PUB)).toBe(PIN);
    expect(pinOf(PUB.toUpperCase())).toBe(PIN);
    expect(pinOf("zz")).toBe("");
    expect(pinOf("abc")).toBe(""); // odd-length hex is not bytes
    expect(formatPin(PIN).split(" ")).toHaveLength(12);
    expect(formatPin("abcd")).toBe("");
  });

  test("a card verifies only when its pin recomputes from its key", () => {
    expect(verifyCard(CARD)).toBe(true);
    expect(verifyCard({ ...CARD, pin: "0".repeat(96) })).toBe(false);
    expect(verifyCard({ ...CARD, hybrid_pub: "abcd" })).toBe(false);
    expect(verifyCard({ ...CARD, address: "seat-a" })).toBe(false);
    expect(verifyCard({ ...CARD, seat_id: "" })).toBe(false);
    expect(verifyCard({ ...CARD, endpoint: "192.0.2.10" })).toBe(false);
    expect(verifyCard(null)).toBe(false);
  });

  test("parseSeatCard accepts the daemon's shape and ignores its extras", () => {
    const daemonCard = JSON.stringify({
      ...CARD,
      dsa_pk: "abcd",
      factors: [{ kind: "org", value: "example" }],
    });
    expect(parseSeatCard(daemonCard)).toEqual(CARD);
  });

  test("parseSeatCard refuses claims, junk, and oversize input", () => {
    expect(parseSeatCard(JSON.stringify({ ...CARD, pin: "f".repeat(96) }))).toBeNull();
    expect(parseSeatCard(JSON.stringify({ seat_id: "seat-a" }))).toBeNull();
    expect(parseSeatCard("not json")).toBeNull();
    expect(parseSeatCard("[]")).toBeNull();
    expect(parseSeatCard("")).toBeNull();
    expect(parseSeatCard("x".repeat(20000))).toBeNull();
    // Non-string fields and weird host/port values must be rejected
    expect(parseSeatCard(JSON.stringify({ ...CARD, seat_id: 123 }))).toBeNull();
    expect(endpointOk("192.0.2.10:08799")).toBe(false);
    expect(endpointOk("-bad.host:8799")).toBe(false);
    expect(endpointOk("host;rm:8799")).toBe(false);
  });
});
