#!/usr/bin/env bun
/** One change from the Settings sheet, written to bridge.conf: {key, value} on stdin, {ok, error?} out. */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { acceptSetting, settingValue, withSetting } from "./settings";
import { setSmsHandler, smsHandler, type Handler } from "./sms-handler";

export const MAX_SETTING_BYTES = 1024;
export interface SettingReply { ok: boolean; error?: string; handler?: Handler }

export function saveSetting(request: unknown, path = join(homedir(), ".config/blip/bridge.conf")): SettingReply {
  const { key, value } = (request && typeof request === "object" ? request : {}) as { key?: string; value?: unknown };
  const accepted = acceptSetting(key, value);
  if (accepted === null) return { ok: false, error: "That value cannot be used here" };
  let target = path;
  let conf = "";
  try {
    target = realpathSync(path);          // a link into somebody's dotfiles stays a link
    conf = readFileSync(target, "utf8");  // read again for every change: an editor may have saved since
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { ok: false, error: "Could not read bridge.conf" };
  }
  const next = withSetting(conf, key!, accepted);
  if (next === conf) return { ok: true };
  if (settingValue(next, key!) !== accepted) return { ok: false, error: "bridge.conf has a line for this that Blip cannot change" };
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    const fd = openSync(temp, "wx", 0o600);
    try { writeFileSync(fd, next); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, target);
    return { ok: true };
  } catch {
    try { unlinkSync(temp); } catch { /* never made */ }
    return { ok: false, error: "Could not save bridge.conf; it is unchanged" };
  }
}

if (import.meta.main) {
  (async () => {
    let reply: SettingReply = { ok: false, error: "Could not read the change" };
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > MAX_SETTING_BYTES) throw new Error("too large");
        chunks.push(Buffer.from(chunk));
      }
      const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      reply = saveSetting(request);
      // This one is also the desktop's to know: which app opens the links. Asked for again, it is set up again.
      if (reply.ok && request.key === "sms_links") {
        const wrong = setSmsHandler(acceptSetting(request.key, request.value) === "on");
        reply = { ...(wrong ? { ok: false, error: wrong } : reply), handler: smsHandler() };
      }
    } catch { /* the reply says so */ }
    process.stdout.write(JSON.stringify(reply) + "\n");
    if (!reply.ok) process.exitCode = 1;
  })();
}
