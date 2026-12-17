import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cityIdentity, parseSharedCity, parseSharedPlace, visibleCity, citySubtitle, cityDiagnostics, cityStateLabel, CITY_TTL_MS } from "./city-policy";
import { loadCity, readCityRequest, validCity, validPlace, MAX_CITY_BYTES, MAX_CITY_REQUEST_BYTES } from "./city";

const chat = "+15551234567", now = Date.parse("2026-11-06T12:00:00Z");
const body = { ok: true, handle: chat, city: "Sample City", observedAt: "2026-11-06T11:59:00Z", expiresAt: "2026-11-06T12:04:00Z" };
const record = { ...body, chat };
const enabled = { conf: "shared_city=on", now };
function runner(value: unknown = body, extra = {}): any {
  return (_command: string, args: string[], options: any) => {
    expect(args).toEqual(["--json", "shared-city"]);
    expect(JSON.parse(options.input)).toEqual({ handle: chat });
    expect(args.join(" ")).not.toContain(chat);
    expect(options.timeout).toBe(25000);
    expect(options.maxBuffer).toBe(MAX_CITY_BYTES);
    return { status: 0, stdout: JSON.stringify(value), ...extra };
  };
}

describe("shared city policy", () => {
  test("requires an explicit setting, with parsed comments and optional quotes", () => {
    for (const conf of ["", "shared_city=off", "shared_city=maybe", "other_shared_city=on", "shared_city=on\nshared_city=off"])
      expect(parseSharedCity(conf)).toBe(false);
    for (const value of ["on", "yes", "TRUE", "1", "'on'", '"on"'])
      expect(parseSharedCity(`  shared_city = ${value} # optional\n`)).toBe(true);
  });
  test("matches complete phone identities or exact case-insensitive emails", () => {
    expect(cityIdentity(chat)).toBe(cityIdentity("1 (555) 123-4567"));
    expect(cityIdentity("Person@example.test")).toBe(cityIdentity("person@EXAMPLE.test"));
    expect(cityIdentity("+445551234567")).not.toBe(cityIdentity(chat));
    for (const value of [null, "", "12345", "chat12345678", "a".repeat(32), "+15551234567;other", "x@@example.test", "<x>@example.test", " x@example.test", "x\n@example.test"])
      expect(cityIdentity(value)).toBe("");
  });
  test("accepts locality names without exposing addresses, coordinates or markup", () => {
    for (const city of ["Sample City", "São Paulo", "Saint-Étienne", "Xi’an", "東京", "St. John’s", "City, Region"])
      expect(validCity(city)).toBe(true);
    for (const city of [null, "", " ", "12 Example Road", "Sample City 2", "-74.5, 40.6", "<b>City</b>", "City\nOther", "City\u202eOther", "City\u2066Other", "City\u0000", "City ", "City/Other", "x".repeat(121)])
      expect(validCity(city)).toBe(false);
  });
  test("hides switched, stale, unavailable and future records", () => {
    expect(visibleCity(record, chat, now)).toBe("Sample City");
    expect(visibleCity(record, "1 (555) 123-4567", now)).toBe("Sample City");
    expect(visibleCity(record, "+15551234568", now)).toBe("");
    expect(visibleCity(record, "chat12345678", now)).toBe("");
    expect(visibleCity(record, chat, Date.parse(body.expiresAt))).toBe("");
    expect(visibleCity(record, chat, now - CITY_TTL_MS)).toBe("");
    for (const changes of [{ ok: false }, { city: null }, { observedAt: "2026-11-06T12:00:06Z" },
      { observedAt: "2026-11-05T11:59:59Z" }, { expiresAt: "2026-11-06T12:05:06Z" },
      { expiresAt: body.observedAt }, { expiresAt: "2026-11-06T12:00:00Z" },
      { observedAt: "2026-02-30T11:59:00Z" }, { observedAt: "2026-11-06 11:59:00" },
      { expiresAt: "2026-11-06T12:04:00+00:00" }, { city: "<i>Sample City</i>" }])
      expect(visibleCity({ ...record, ...changes }, chat, now)).toBe("");
  });
  test("labels last-known observations and bounds both snapshot and observation lifetimes", () => {
    expect(citySubtitle(record, chat, now)).toBe("Sample City");
    for (const [observedAt, age] of [["2026-11-06T11:53:00Z", "7 min ago"], ["2026-11-06T10:59:00Z", "1 hr ago"]]) {
      const lastKnown = { ...record, observedAt };
      expect(visibleCity(lastKnown, chat, now)).toBe("Sample City");
      expect(citySubtitle(lastKnown, chat, now)).toBe(`Sample City · ${age}`);
      expect(loadCity({ chat }, runner({ ...body, observedAt }), enabled)).toEqual({
        ok: true, chat, city: body.city, observedAt, expiresAt: body.expiresAt,
      });
      expect(citySubtitle(lastKnown, chat, Date.parse(body.expiresAt))).toBe("");
    }
    expect(citySubtitle({ ...record, observedAt: "2026-11-05T12:00:00Z" }, chat, now)).toBe("");
    const nearLimit = { ...record, observedAt: "2026-11-05T12:01:00Z", expiresAt: "2026-11-06T12:01:00Z" };
    expect(citySubtitle(nearLimit, chat, now)).toBe("Sample City · 23 hr ago");
    expect(citySubtitle({ ...nearLimit, expiresAt: "2026-11-06T12:01:01Z" }, chat, now)).toBe("");
    expect(citySubtitle(nearLimit, "+15551234568", now)).toBe("");
  });
});

describe("shared city loader", () => {
  test("runtime diagnostics explain empty cities without exposing identity or content", () => {
    expect(cityDiagnostics(record, chat, now)).toEqual({ eligible: true, hasRecord: true,
      responseOk: true, hasCity: true, hasPlace: false, visible: true, reason: "available" });
    expect(cityDiagnostics(null, chat, now).reason).toBe("waiting");
    expect(cityDiagnostics(null, "chat12345678", now).reason).toBe("not-direct");
    for (const reason of ["no-match", "disabled", "location-unavailable", "source-unavailable", "unsupported-location", "observation-too-old"]) {
      const empty = loadCity({ chat }, runner({ ...body, city: null, reason }), enabled);
      const status = cityDiagnostics(empty, chat, now);
      expect(status.reason).toBe(reason);
      expect(JSON.stringify(status)).not.toContain(chat);
      expect(JSON.stringify(status)).not.toContain(body.city);
    }
    const untrusted = loadCity({ chat }, runner({ ...body, city: null, reason: "private details" }), enabled);
    expect(cityDiagnostics(untrusted, chat, now).reason).toBe("location-unavailable");
    expect(cityDiagnostics(record, chat, Date.parse(body.expiresAt)).reason).toBe("expired");
  });
  test("only a matched unavailable location has a visible state label", () => {
    const unavailable = { ok: true, chat, city: null, reason: "location-unavailable" };
    expect(cityStateLabel(unavailable, chat, now)).toBe("Location unavailable");
    expect(cityStateLabel(unavailable, "+15551234568", now)).toBe("");
    expect(cityStateLabel(unavailable, "chat12345678", now)).toBe("");
    expect(cityStateLabel({ ...unavailable, ok: false }, chat, now)).toBe("");
    expect(cityStateLabel(record, chat, now)).toBe("");
    for (const reason of ["disabled", "no-match", "source-unavailable", "unsupported-location", "bridge-failed"])
      expect(cityStateLabel({ ...unavailable, reason }, chat, now)).toBe("");
  });
  test("returns only a bounded, validated city over stdin", () => {
    expect(loadCity({ chat }, runner(), enabled)).toEqual({ ok: true, chat, city: body.city, observedAt: body.observedAt, expiresAt: body.expiresAt });
    expect(loadCity({ chat }, runner({ ...body, city: null }), enabled)).toEqual({ ok: true, chat, city: null, reason: "location-unavailable" });
  });
  test("does not spawn for disabled settings, groups or malformed requests", () => {
    const never = (() => { throw new Error("must not spawn"); }) as any;
    expect(loadCity({ chat }, never, { conf: "shared_city=off" })).toEqual({ ok: true, chat, city: null, reason: "disabled" });
    for (const request of [null, [], {}, { chat: "chat12345678" }, { chat: "a".repeat(32) }, { chat: "12345" }])
      expect(loadCity(request, never, enabled).ok).toBe(true);
  });
  test("respects bin_dir and re-reads configuration on each request", () => {
    const home = mkdtempSync(join(tmpdir(), "blip-city-"));
    try {
      const directory = join(home, ".config/blip"); mkdirSync(directory, { recursive: true });
      const conf = join(directory, "bridge.conf");
      writeFileSync(conf, "shared_city=on\nbin_dir=$HOME/bridge\n");
      let calls = 0;
      const run = ((command: string) => { calls++; expect(command).toBe(join(home, "bridge/contacts")); return { status: 0, stdout: JSON.stringify(body) }; }) as any;
      expect(loadCity({ chat }, run, { home, now }).city).toBe(body.city);
      writeFileSync(conf, "shared_city=off\n");
      expect(loadCity({ chat }, run, { home, now }).city).toBeNull();
      expect(calls).toBe(1);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  test("drops wrong identities, stale data, malformed responses and bridge failures", () => {
    for (const value of [null, [], {}, { ...body, ok: false }, { ...body, handle: "+445551234567" },
      { ...body, handle: "+15551234568" }, { ...body, expiresAt: "2026-11-06T11:59:59Z" },
      { ...body, city: "12 Example Road" }, { ...body, city: "x".repeat(121) }])
      expect(loadCity({ chat }, runner(value), enabled)).toEqual({ ok: false, chat, city: null, reason: "bridge-failed" });
    for (const response of [{ status: 1 }, { error: new Error("private transport details") },
      { stdout: "not JSON" }, { stdout: "x".repeat(MAX_CITY_BYTES + 1) }])
      expect(loadCity({ chat }, runner(body, response), enabled)).toEqual({ ok: false, chat, city: null, reason: "bridge-failed" });
    expect(loadCity({ chat }, (() => { throw new Error("private transport details"); }) as any, enabled)).toEqual({ ok: false, chat, city: null, reason: "bridge-failed" });
  });
  test("reads bounded JSON stdin and rejects oversized streams", async () => {
    async function* chunks(text: string) { yield Buffer.from(text.slice(0, 3)); yield Buffer.from(text.slice(3)); }
    expect(await readCityRequest(chunks(JSON.stringify({ chat })))).toEqual({ chat });
    await expect(readCityRequest(chunks("x".repeat(MAX_CITY_REQUEST_BYTES + 1)))).rejects.toThrow("too large");
    await expect(readCityRequest(chunks("{"))).rejects.toThrow();
  });
});

describe("shared place", () => {
  // A place that is no city, as Find My writes one: a named place in a town.
  const venue = "Harbor Hall, Exampleville";
  const placeBody = { ok: true, handle: chat, city: null, place: venue, reason: "available",
    observedAt: body.observedAt, expiresAt: body.expiresAt };
  const placeRecord = { ok: true, chat, city: null, place: venue, observedAt: body.observedAt, expiresAt: body.expiresAt };
  const both = { conf: "shared_city=on\nshared_place=on", now };
  /** A Mac that answers each request in turn and remembers what it was asked. */
  function mac(...answers: any[]) {
    const asked: unknown[] = [];
    const run = ((_command: string, args: string[], options: any) => {
      expect(args).toEqual(["--json", "shared-city"]);
      expect(args.join(" ")).not.toContain(chat);
      asked.push(JSON.parse(options.input));
      const answer = answers[Math.min(asked.length, answers.length) - 1];
      return "status" in answer || "error" in answer ? answer : { status: 0, stdout: JSON.stringify(answer) };
    }) as any;
    return { run, asked };
  }

  test("is its own setting, off unless asked for", () => {
    for (const conf of ["", "shared_city=on", "shared_place=off", "shared_place=maybe", "my_shared_place=on", "shared_place=on\nshared_place=off"])
      expect(parseSharedPlace(conf)).toBe(false);
    for (const value of ["on", "yes", "TRUE", "1", "'on'", '"on"'])
      expect(parseSharedPlace(`  shared_place = ${value} # optional\n`)).toBe(true);
    // One key never answers for the other.
    expect(parseSharedCity("shared_place=on")).toBe(false);
  });
  test("a place is plain words and numbers, never markup", () => {
    for (const place of ["40.6 N, 74.5 W", "Address unavailable", "No location found"]) {
      expect(validPlace(place)).toBe(false);
      expect(visibleCity({ ...placeRecord, place }, chat, now)).toBe("");
    }
    for (const place of [venue, "Home", "Pier 39", "Barnes & Noble", "12 Example Road, Exampleville, MA", "Café Étoile (East)", "Hall #4", "東京タワー"])
      expect(validPlace(place)).toBe(true);
    for (const place of [null, "", " ", "x", "12345", "-74.5, 40.6", "<b>Hall</b>", "Hall\nOther", "Hall\u202eOther", "Hall\u2066Other", "Hall\u0000", "Hall ", "Hall: other", "Hall; other", "Hall \"x\"", "a@b.test", "x".repeat(81)])
      expect(validPlace(place)).toBe(false);
  });
  test("with the setting on, the request asks for places and a place is shown as written", () => {
    const { run, asked } = mac(placeBody);
    expect(loadCity({ chat }, run, both)).toEqual(placeRecord);
    expect(asked).toEqual([{ handle: chat, place: true }]);
    expect(visibleCity(placeRecord, chat, now)).toBe(venue);
    expect(citySubtitle(placeRecord, chat, now)).toBe(venue);
    expect(citySubtitle({ ...placeRecord, observedAt: "2026-11-06T11:53:00Z" }, chat, now)).toBe(`${venue} · 7 min ago`);
    // A city is still a city.
    const city = mac(body);
    expect(loadCity({ chat }, city.run, both)).toEqual({ ok: true, chat, city: body.city, observedAt: body.observedAt, expiresAt: body.expiresAt });
  });
  test("with the setting off, nothing asks for a place and one sent anyway is dropped", () => {
    const { run, asked } = mac(placeBody);
    const answer = loadCity({ chat }, run, enabled);
    expect(asked).toEqual([{ handle: chat }]);
    expect(answer).toEqual({ ok: true, chat, city: null, reason: "unsupported-location" });
    expect(JSON.stringify(answer)).not.toContain("Harbor");
    // shared_place alone does nothing: the feature is shared_city's.
    const never = (() => { throw new Error("must not spawn"); }) as any;
    expect(loadCity({ chat }, never, { conf: "shared_place=on", now })).toEqual({ ok: true, chat, city: null, reason: "disabled" });
  });
  test("a place that is not plain, or out of time, is not shown", () => {
    for (const place of ["<i>Hall</i>", "Hall\u202eOther", "x".repeat(81), "12345", 7, null])
      expect(loadCity({ chat }, mac({ ...placeBody, place }).run, both)).toEqual({ ok: true, chat, city: null, reason: "unsupported-location" });
    expect(loadCity({ chat }, mac({ ...placeBody, expiresAt: "2026-11-06T11:59:59Z" }).run, both)).toEqual({ ok: false, chat, city: null, reason: "bridge-failed" });
    for (const changes of [{ ok: false }, { place: "<i>Hall</i>" }, { place: null }, { city: "<i>x</i>" }, { observedAt: "2026-11-05T11:59:59Z" }, { expiresAt: body.observedAt }])
      expect(visibleCity({ ...placeRecord, ...changes }, chat, now)).toBe("");
    expect(visibleCity(placeRecord, "+15551234568", now)).toBe("");
    expect(visibleCity(placeRecord, chat, Date.parse(body.expiresAt))).toBe("");
  });
  test("a Mac tool from before places is asked the way it knows, once", () => {
    const refusal = { status: 1, stdout: JSON.stringify({ ok: false, error: "Shared city unavailable" }) };
    const old = mac(refusal, body);
    expect(loadCity({ chat }, old.run, both).city).toBe(body.city);
    expect(old.asked).toEqual([{ handle: chat, place: true }, { handle: chat }]);
    // Refused both times: one retry, then the failure.
    const broken = mac(refusal, refusal);
    expect(loadCity({ chat }, broken.run, both)).toEqual({ ok: false, chat, city: null, reason: "bridge-failed" });
    expect(broken.asked.length).toBe(2);
    // A bridge that is down, a timeout, or anything that is not the tool's own refusal is not asked twice.
    for (const failure of [{ status: 69, stdout: "" }, { status: 255, stdout: "" }, { status: 1, stdout: "" },
      { status: 1, stdout: "not JSON" }, { status: null, error: new Error("timed out"), stdout: "" }]) {
      const down = mac(failure, body);
      expect(loadCity({ chat }, down.run, both)).toEqual({ ok: false, chat, city: null, reason: "bridge-failed" });
      expect(down.asked.length).toBe(1);
    }
    // With the setting off a refusal is a failure, as before.
    const off = mac(refusal, body);
    expect(loadCity({ chat }, off.run, enabled).ok).toBe(false);
    expect(off.asked.length).toBe(1);
  });
  test("diagnostics and the state label treat a place as a location, without its text", () => {
    const status = cityDiagnostics(placeRecord, chat, now);
    expect(status).toEqual({ eligible: true, hasRecord: true, responseOk: true, hasCity: false, hasPlace: true, visible: true, reason: "available" });
    expect(JSON.stringify(status)).not.toContain("Harbor");
    expect(cityStateLabel(placeRecord, chat, now)).toBe("");
    // Out of time it is expired, not "Location unavailable".
    const late = Date.parse(body.expiresAt);
    expect(cityDiagnostics(placeRecord, chat, late).reason).toBe("expired");
    expect(cityStateLabel(placeRecord, chat, late)).toBe("");
  });
});
