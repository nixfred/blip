#!/usr/bin/env bun
/** Atomic 0600 writer for `avatar_size=` in ~/.config/blip/bridge.conf. */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { clampAvatarSize, updateAvatarSizeConf } from "./avatar-size.ts";

export function writeAvatarSizeConf(confPath: string, size: number): number {
  const clamped = clampAvatarSize(size);
  const target = existsSync(confPath) ? realpathSync(confPath) : confPath;
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const before = existsSync(target) ? readFileSync(target, "utf8") : "";
  const after = updateAvatarSizeConf(before, clamped);
  const tmp = join(dirname(target), `.bridge.conf.avatar.${process.pid}.${Date.now()}.tmp`);
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeSync(fd, after, undefined, "utf8");
    fsyncSync(fd);
  } catch (err) {
    try { closeSync(fd); } catch {}
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
  closeSync(fd);
  renameSync(tmp, target);
  return clamped;
}

if (import.meta.main) {
  const arg = process.argv[2];
  if (arg === undefined || !/^\d+$/.test(arg.trim())) {
    process.stderr.write("usage: avatar-size-store.ts <32..88>\n");
    process.exit(2);
  }
  const confPath = process.env.BLIP_BRIDGE_CONF || join(homedir(), ".config", "blip", "bridge.conf");
  const saved = writeAvatarSizeConf(confPath, Number(arg.trim()));
  process.stdout.write(`${saved}\n`);
}
