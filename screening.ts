#!/usr/bin/env bun
// Turn Messages' own "Screen unknown senders" on or off on the Mac: `screening.ts on|off` → `imsg-read --screening`.
// The switch stays Messages' own. Blip keeps no copy of it: every poll says how it stands (collector.ts, macScreening).
import { spawnSync } from "node:child_process";
import { shimPath } from "./shim-path";

export interface ScreeningReply { ok: boolean; error?: string }

export function setScreening(want: unknown, runner: typeof spawnSync = spawnSync): ScreeningReply {
  if (want !== "on" && want !== "off") return { ok: false, error: "Say on or off" };
  const done = runner(shimPath("imsg-read"), ["--screening", want], { encoding: "utf8", timeout: 180000 });
  if (done.status === 0) return { ok: true };
  if (done.status === 69 || done.status === 255) return { ok: false, error: "The Mac cannot be reached" };
  const said = String(done.stderr || "").trim().split("\n").pop() || "";
  // An imsg-read from before this release does not know the option.
  if (said.includes("unknown option")) return { ok: false, error: "The Mac's Blip tools need an update: run blip-setup" };
  const why = said.replace(/^imsg-read: (?:not changed: )?/, "").slice(0, 240);
  return { ok: false, error: "Not changed on the Mac: " + (why || "Messages did not answer") };
}

if (import.meta.main) process.stdout.write(JSON.stringify(setScreening(process.argv[2])) + "\n");
