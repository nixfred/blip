#!/usr/bin/env bun
// Places for the event card's Location, as it is typed: the words on stdin, one JSON line out.
//
// Off until `place_search=on` in bridge.conf, because what is typed goes to a stranger: Photon, komoot's
// free search over OpenStreetMap (photon.komoot.io). It asks for light use, so the card waits for a pause
// in the typing and never asks twice for the same words. Beside the words it is told which part of the
// world to look in first: the city the system's time zone is named for, in whole degrees, which says no
// more than the zone does. Bun only.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Place { name: string; detail: string; value: string }
export interface Region { country: string; lat: number; lon: number }

const CONF = join(homedir(), ".config/blip/bridge.conf");
const MOST = 5;
const MAX_REPLY = 200_000;

export function placeSearchOn(path = CONF): boolean {
  let on = false;
  try {
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = /^\s*place_search\s*=\s*['"]?([A-Za-z0-9]+)['"]?\s*$/.exec(raw.replace(/#.*$/, ""));
      if (m) on = /^(on|yes|true|1)$/i.test(m[1]!);
    }
  } catch { /* no conf: off */ }
  return on;
}

/** What may be asked: a few words. Not a link (a meeting's holds its key), and nothing long enough to be a message. */
export function placeQuery(text: unknown): string {
  const q = String(text ?? "").replace(/\s+/g, " ").trim();
  return q.length < 3 || q.length > 120 || /:\/\/|\bwww\.|@/i.test(q) ? "" : q;
}

/** `US +415100-0873900 America/Chicago` in the system's own table of zones. */
export function regionOf(zone: string, table: string): Region | null {
  for (const line of table.split("\n")) {
    const [country, where, name] = line.split("\t");
    const m = name?.trim() === zone ? /^([+-]\d\d)(\d\d)(?:\d\d)?([+-]\d{3})(\d\d)(?:\d\d)?$/.exec(where ?? "") : null;
    if (m) return { country: country!, lat: Math.round(Number(m[1]) + Math.sign(Number(m[1] + "1")) * Number(m[2]) / 60), lon: Math.round(Number(m[3]) + Math.sign(Number(m[3] + "1")) * Number(m[4]) / 60) };
  }
  return null;
}

export function searchUrl(q: string, region: Region | null): string {
  const near = region ? `&lat=${region.lat}&lon=${region.lon}&zoom=5` : "";
  return `https://photon.komoot.io/api?q=${encodeURIComponent(q)}&limit=${MOST + 3}&lang=en${near}`;
}

/** Photon's answer as rows: a place's name over its address, and both on one line for the event. The
 *  country is said only when it is another one. */
export function placesFrom(body: string, home: string): Place[] {
  let features: unknown;
  try { features = JSON.parse(body)?.features; } catch { return []; }
  const out: Place[] = [];
  for (const f of Array.isArray(features) ? features : []) {
    const p = (f as { properties?: Record<string, unknown> })?.properties ?? {};
    const say = (key: string) => (typeof p[key] === "string" ? (p[key] as string) : "").replace(/[\u0000-\u001f\u007f\u2028-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 100);
    const street = [say("housenumber"), say("street")].filter(Boolean).join(" ");
    const name = say("name") || street;
    const detail = [name === street ? "" : street, say("city") === name ? "" : say("city"), [say("state"), say("postcode")].filter(Boolean).join(" "),
      home !== "" && say("countrycode") === home ? "" : say("country")].filter((part) => part !== "" && part !== name).join(", ");
    const value = [name, detail].filter(Boolean).join(", ");
    if (name !== "" && !out.some((o) => o.value === value)) out.push({ name, detail, value });
  }
  return out.slice(0, MOST);
}

async function search(text: string): Promise<Place[]> {
  const q = placeQuery(text);
  if (q === "" || !placeSearchOn()) return [];
  let region: Region | null = null;
  try { region = regionOf(Intl.DateTimeFormat().resolvedOptions().timeZone, readFileSync("/usr/share/zoneinfo/zone.tab", "utf8")); } catch { /* no table: the whole world */ }
  const reply = await fetch(searchUrl(q, region), { headers: { "user-agent": "place-search/1", "accept": "application/json" }, redirect: "error", signal: AbortSignal.timeout(4000) });
  const body = reply.ok ? await reply.text() : "";
  return body.length > MAX_REPLY ? [] : placesFrom(body, region?.country ?? "");
}

if (import.meta.main) {
  (async () => {
    let places: Place[] = [];
    try { places = await search((await Bun.stdin.text()).slice(0, 1000)); } catch { /* no answer: no list */ }
    process.stdout.write(JSON.stringify({ places }) + "\n");
  })();
}
