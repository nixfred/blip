#!/usr/bin/env bun
/**
 * Blip file sender — ships one local file (plus optional caption) to a chat
 * through `imsg-send --file-stdin` on the Mac. Prints {ok, error} JSON.
 *
 *   bun send-file.ts <chat> <path> [caption...]
 *
 * Target resolution is centralized HERE, not re-derived in QML: a group chat
 * sends via its full AppleScript GUID from the collector's group cache and is
 * REFUSED when the guid is unknown — never a fallback to the handle (a
 * group's handle is whichever member spoke last; sending to it DMs one
 * person). The file crosses to the Mac on stdin: imsg-send accepts no Mac
 * filesystem paths, so a remote caller can never exfiltrate Mac files.
 */

import { bridgeFor } from "./shim-path";
import { constants, fstatSync, openSync, readSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { isGroupChat, loadState } from "./collector";

const HOME = process.env.HOME ?? homedir();
export const SEND_MAX_BYTES = 100 * 1024 * 1024;
export const CAPTION_MAX_BYTES = 64 * 1024;

export interface SendTarget { args: string[]; error: string }

/** ["--chat-id", guid] for a known group, ["--to", chat] for a DM. */
export function resolveTarget(
  chat: string,
  groups: Record<string, { guid?: string } | undefined>,
): SendTarget {
  const clean = String(chat ?? "").trim();
  if (!clean || clean.startsWith("-") || /[\x00-\x1f\x7f]/.test(clean)) {
    return { args: [], error: "invalid recipient" };
  }
  if (isGroupChat(clean)) {
    const guid = groups[clean]?.guid ?? "";
    if (!guid || guid.startsWith("-") || /[\x00-\x1f\x7f]/.test(guid)) {
      return { args: [], error: "group id unknown — refusing to send" };
    }
    return { args: ["--chat-id", guid], error: "" };
  }
  return { args: ["--to", clean], error: "" };
}

export interface SendFileResult { ok: boolean; online: boolean; error: string }

export function sendFile(
  chat: string,
  path: string,
  caption: string,
  runner = spawnSync,
  service = "",
): SendFileResult {
  const fail = (error: string, online = true): SendFileResult => ({ ok: false, online, error });

  const target = resolveTarget(chat, loadState().groups ?? {});
  if (target.error) return fail(target.error);

  // Open non-blocking and inspect the open fd (avoid TOCTOU + FIFO hangs).
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    return fail(`no such file: ${path}`);
  }
  let buf: Buffer;
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return fail("not a regular file");
    if (st.size === 0) return fail("file is empty");
    if (st.size > SEND_MAX_BYTES) return fail(`file exceeds ${SEND_MAX_BYTES} bytes`);
    buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) {
      const n = readSync(fd, buf, off, st.size - off, off);
      if (n <= 0) break;
      off += n;
    }
    if (off !== st.size) return fail("short read — file changed mid-send");
  } finally {
    closeSync(fd);
  }

  // Caption rides on stdin ahead of the file bytes (--text-stdin-bytes N), so
  // message text never appears in any process's argv on either machine.
  const cap = Buffer.from(caption.trim(), "utf8");
  const args = [
    ...target.args,
    // green-bubble threads go out on their own service, never silently as iMessage
    ...(!target.args.includes("--chat-id") && /^(SMS|RCS)$/i.test(service) ? ["--service", service.toUpperCase()] : []),
    "--file-stdin",
    "--name", basename(path),
    "--yes",
    "--file-bytes", String(buf.length),      // the Mac refuses a short stream (cut ssh) instead of sending a truncated file
    "--keep-dashes",                          // users' punctuation is theirs
    ...(cap.length > 0 ? ["--text-stdin-bytes", String(cap.length)] : []),
  ];
  const bridge = bridgeFor(chat, "imsg-send");
  const res = runner(bridge.cmd, [...bridge.args, ...args], { input: cap.length > 0 ? Buffer.concat([cap, buf]) : buf, timeout: 180000 });
  if (res.status === 69 || res.status === 255) return fail("Mac unreachable", false);
  if (res.status !== 0) {
    const err = (res.stderr || "").toString().trim().split("\n").pop() || `imsg-send exit ${res.status}`;
    return fail(err);
  }
  return { ok: true, online: true, error: "" };
}

function readBoundedStdin(maxBytes = CAPTION_MAX_BYTES): string {
  const chunks: Buffer[] = [];
  const scratch = Buffer.allocUnsafe(4096);
  let total = 0;
  while (true) {
    let n = 0;
    try {
      n = readSync(0, scratch, 0, scratch.length, null);
    } catch (e: any) {
      if (e?.code === "EAGAIN") continue;
      throw e;
    }
    if (n <= 0) break;
    total += n;
    if (total > maxBytes) throw new Error(`caption exceeds ${maxBytes} bytes`);
    chunks.push(Buffer.from(scratch.subarray(0, n)));
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

export function parseSendFileCli(argv: string[]): { chat: string; path: string; service: string; captionStdin: boolean; captionArgs: string[] } {
  const chat = argv[0] ?? "";
  const path = argv[1] ?? "";
  let service = "";
  let captionStdin = false;
  const captionArgs: string[] = [];
  for (let i = 2; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "--service") {
      service = String(argv[i + 1] ?? "");
      i++;
    } else if (tok === "--caption-stdin") {
      captionStdin = true;
    } else {
      captionArgs.push(tok);
    }
  }
  return { chat, path, service, captionStdin, captionArgs };
}

if (import.meta.main) {
  try {
    const parsed = parseSendFileCli(process.argv.slice(2));
    // Caption arrives on stdin (--caption-stdin) so it never sits in this process's argv.
    const caption = parsed.captionStdin ? readBoundedStdin() : parsed.captionArgs.join(" ");
    console.log(JSON.stringify(sendFile(parsed.chat, parsed.path, caption, undefined, parsed.service)));
  } catch (e) {
    console.log(JSON.stringify({ ok: false, online: true, error: String(e) }));
  }
}
