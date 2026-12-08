import { describe, expect, test } from "bun:test";
import { bridgeArgv, EXTRA_SOURCES, IMESSAGE, sourceFor } from "./source-id";
import { WALKIE, WALKIE_PROGRAM } from "./walkie-source";

const DIR = "/home/u/bin";
const ADDR = "123e4567-e89b-42d3-a456-426614174000";
const WID = "walkie:" + ADDR;
// Every id shape the Mac hands out (same census as source-id.test.ts).
const MAC_IDS = ["+15551234567", "15551234567", "someone@example.com", "0123456789abcdef0123456789abcdef", "chat123456789", "Vhi"];

describe("the walkie source, unregistered (as shipped)", () => {
  test("stock Blip is untouched: EXTRA_SOURCES stays empty", () => {
    expect(EXTRA_SOURCES).toHaveLength(0);
  });

  test("stock resolution sends even walkie ids to the Mac, byte-identically", () => {
    expect(sourceFor(WID)).toBe(IMESSAGE);
    expect(bridgeArgv(WID, "imsg", DIR)).toEqual([`${DIR}/imsg`]);
  });
});

describe("the walkie source, registered by a seat", () => {
  const extra = [WALKIE];

  test("it owns exactly the walkie:<uuid> shape", () => {
    expect(WALKIE.id).toBe("walkie");
    expect(WALKIE.owns(WID)).toBe(true);
    expect(WALKIE.owns("walkie:")).toBe(false);
    expect(WALKIE.owns("walkie:seat-a")).toBe(false);
    expect(WALKIE.owns("WALKIE:" + ADDR)).toBe(false);
    for (const id of MAC_IDS) expect(WALKIE.owns(id)).toBe(false);
  });

  test("walkie ids route to the seat's adapter program", () => {
    expect(sourceFor(WID, extra)).toBe(WALKIE);
    expect(bridgeArgv(WID, "imsg-send", DIR, extra)).toEqual([`${DIR}/${WALKIE_PROGRAM}`, "imsg-send"]);
    expect(bridgeArgv(WID, "imsg-facetime", DIR, extra)).toEqual([`${DIR}/${WALKIE_PROGRAM}`, "imsg-facetime"]);
  });

  test("every Mac id still resolves byte-identically to the shim", () => {
    for (const id of MAC_IDS) {
      expect(sourceFor(id, extra)).toBe(IMESSAGE);
      expect(bridgeArgv(id, "imsg", DIR, extra)).toEqual(bridgeArgv(id, "imsg", DIR));
      expect(bridgeArgv(id, "imsg-send", DIR, extra)).toEqual([`${DIR}/imsg-send`]);
    }
  });
});
