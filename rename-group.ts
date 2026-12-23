#!/usr/bin/env bun
// Name a group on the Mac: {"chat","name"} on stdin → `imsg-read --rename`, the name on ITS stdin.
// The name is what somebody typed, so it is on no command line, on either machine, and in no log.
import { spawnSync } from "node:child_process";
import { bridgeFor } from "./shim-path";

export const MAX_NAME = 200; // characters, as imsg-read counts them
const GROUP = /^(?:chat[0-9]{1,40}|[a-fA-F0-9]{32})$/;
// Mirrors imsg-read: line breaks, controls and direction overrides are not part of a name.
const UNPRINTABLE = /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

export interface RenameReply { ok: boolean; name?: string; error?: string }

export function renameGroup(request: unknown, runner: typeof spawnSync = spawnSync): RenameReply {
  const r = (request && typeof request === "object" ? request : {}) as Record<string, unknown>;
  const chat = String(r.chat ?? "");
  if (!GROUP.test(chat)) return { ok: false, error: "only a group can be renamed" };
  if (typeof r.name !== "string") return { ok: false, error: "no name was given" };
  const name = r.name.trim();
  if ([...name].length > MAX_NAME) return { ok: false, error: `a group name can be ${MAX_NAME} characters at most` };
  if (UNPRINTABLE.test(name)) return { ok: false, error: "a group name is one line of plain text" };
  const bridge = bridgeFor(chat, "imsg-read");
  const done = runner(bridge.cmd, [...bridge.args, "--rename", chat, "--name-stdin"],
    { input: name, encoding: "utf8", timeout: 180000 });
  if (done.status === 0) return { ok: true, name };
  if (done.status === 69 || done.status === 255) return { ok: false, error: "the Mac cannot be reached" };
  const said = String(done.stderr || "").trim().split("\n").pop() || "";
  // An imsg-read from before this release does not know the option.
  if (said.includes("unknown option")) return { ok: false, error: "the Mac's Blip tools need an update: run blip-setup" };
  return { ok: false, error: said.replace(/^imsg-read: (?:not renamed: )?/, "").slice(0, 240) || "Messages did not rename the group" };
}

if (import.meta.main) {
  (async () => {
    let reply: RenameReply;
    try { reply = renameGroup(JSON.parse((await Bun.stdin.text()).slice(0, 8192))); }
    catch { reply = { ok: false, error: "the rename could not start" }; }
    process.stdout.write(JSON.stringify(reply) + "\n");
  })();
}
