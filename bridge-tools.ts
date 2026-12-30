#!/usr/bin/env bun
/**
 * Which Mac tools this copy of Blip came with: {digest, setup} for the Mac connection sheet.
 *
 * `digest` is what `imsg session --health` works out over the tools installed on the Mac, so the two are equal
 * exactly when `blip-setup` has been run from this version. install.sh holds the one list of files.
 * A copy without bridge/ or scripts/ has nothing to compare or run, and says so with empty strings.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, readFileSync } from "node:fs";
import { join } from "node:path";

/** Every tool's name and SHA-256, in name order: `toolset_digest` in bridge/mac/imsg is the same rule. */
export function toolsDigest(folder: string, names: string[]): string {
  const all = createHash("sha256");
  for (const name of [...names].sort())
    all.update(`${name} ${createHash("sha256").update(readFileSync(join(folder, name))).digest("hex")}\n`);
  return all.digest("hex").slice(0, 16);
}

export function shippedTools(root: string): { digest: string; setup: string } {
  let digest = "", setup = "";
  try {
    const mac = join(root, "bridge/mac");
    const list = spawnSync("bash", [join(mac, "install.sh"), "--list"], { encoding: "utf8", timeout: 5000 });
    const names = list.status === 0 ? list.stdout.split("\n").filter(n => n && n !== "install.sh") : [];
    if (names.length) digest = toolsDigest(mac, names);
  } catch (_) { /* no Mac tools beside this copy */ }
  try {
    const path = join(root, "scripts/blip-setup");
    accessSync(path, constants.X_OK);
    if (digest) setup = path;
  } catch (_) { /* no wizard beside this copy */ }
  return { digest, setup };
}

if (import.meta.main) console.log(JSON.stringify(shippedTools(import.meta.dir)));
