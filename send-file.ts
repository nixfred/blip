#!/usr/bin/env bun
/**
 * Blip file sender — ships one local file (plus optional caption) to a chat
 * through `imsg-send --file-stdin` on the Mac. Prints {ok, error} JSON.
 *
 *   bun send-file.ts <chat> <path> [--caption-stdin] [--service SMS|RCS] [--group-guid GUID]
 *                    [--reply-guid GUID]   a native reply that carries the file (imsg-reply, replies=on)
 *
 * Target resolution is shared with text sends in send-state.ts: a group chat
 * sends via its full AppleScript GUID from the collector's group cache and is
 * REFUSED when the guid is unknown — never a fallback to the handle (a
 * group's handle is whichever member spoke last; sending to it DMs one
 * person). The file crosses to the Mac on stdin: imsg-send accepts no Mac
 * filesystem paths, so a remote caller can never exfiltrate Mac files.
 */

import { bridgeFor } from "./shim-path";
import { constants, fstatSync, openSync, readSync, closeSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { aliasesOf, loadState } from "./collector";
import { readStdinBounded } from "./contact-review";
import { sentFileName } from "./message-actions";
import { isGroupChat, messageBytes, replyCanRestore, resolveSendTarget, type SendTarget } from "./send-state";
export type { SendTarget } from "./send-state";

export const SEND_MAX_BYTES = 100 * 1024 * 1024;
export const CAPTION_MAX_BYTES = 64 * 1024;

/** Resolve against the latest local cache. Never switch the group GUID
 *  underneath a batch, even when another poll refreshes the cache. */
export function resolveTarget(
  chat: string,
  groups: Record<string, { guid?: string } | undefined>,
  service = "",
  chatAliases: Record<string, string> = {},
  expectedGuid = "",
): SendTarget {
  if (!chat || typeof chat !== "string" || !isGroupChat(chat)) {
    return expectedGuid ? { args: [], error: "unexpected group id" } : resolveSendTarget(chat, "", service);
  }
  const aliases = aliasesOf(chatAliases, chat);
  const info = groups[chat] ?? aliases.map((id) => groups[id]).find((row) => row !== undefined);
  const guid = info?.guid ?? "";
  if (expectedGuid && expectedGuid !== guid) {
    return { args: [], error: "group changed, reopen the conversation before sending" };
  }
  return resolveSendTarget(chat, guid, service, aliases);
}

export interface SendFileResult {
  ok: boolean; online: boolean; error: string;
  fileSent?: boolean; captionSent?: boolean; uncertain?: boolean;
}

export function sendFile(
  chat: string,
  path: string,
  caption: string,
  runner = spawnSync,
  service = "",
  expectedGuid = "",
  replyGuid = "",
): SendFileResult {
  const fail = (error: string, online = true): SendFileResult => ({ ok: false, online, error });

  if (Buffer.byteLength(caption) > CAPTION_MAX_BYTES) return fail(`caption exceeds ${CAPTION_MAX_BYTES} bytes`);
  if (messageBytes(caption.trim()) < 0) return fail("invalid caption or more than 4000 characters");
  const state = loadState();
  const target = resolveTarget(chat, state.groups, service, state.chatAliases, expectedGuid);
  if (target.error) return fail(target.error);
  if (replyGuid && (isGroupChat(chat) || !/^[A-Za-z0-9:/_-]{1,128}$/.test(replyGuid))) return fail("a reply with a file needs a direct conversation");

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
    ...(replyGuid ? ["--guid", replyGuid] : target.args),
    "--file-stdin",
    "--name=" + sentFileName(basename(path)),
    "--yes",
    "--file-bytes", String(buf.length),      // the Mac refuses a short stream (cut ssh) instead of sending a truncated file
    ...(replyGuid ? [] : ["--keep-dashes"]),  // users' punctuation is theirs; imsg-reply never touches it
    ...(cap.length > 0 ? ["--text-stdin-bytes", String(cap.length)] : []),
  ];
  const bridge = bridgeFor(chat, replyGuid ? "imsg-reply" : "imsg-send");
  const res = runner(bridge.cmd, [...bridge.args, ...args], { input: cap.length > 0 ? Buffer.concat([cap, buf]) : buf, timeout: 180000 });
  if (replyGuid) return replyResult(res, cap.length > 0);
  // A caption and its file are separate AppleEvents. Trust only the Mac's
  // exact receipts, including the older bridge's caption-only success.
  const lines = String(res.stdout || "").split(/\r?\n/);
  // A legacy "staged copy retained" line could also mean no row appeared.
  const fileSent = lines.includes("file: sent.");
  const captionSent = cap.length > 0 && lines.includes("text: sent.");
  const online = res.status !== 69 && res.status !== 255 && res.status !== null && !res.error && !res.signal;
  const complete = fileSent && (cap.length === 0 || captionSent);
  if (online && res.status === 0 && complete) return { ok: true, online: true, error: "" };
  const detail = String(res.stderr || "");
  const refused = /^(?:error: |send failed: (?:file|text) \(|Messages is blocked |No Messages service |osascript error: )/im.test(detail);
  const uncertain = !online || res.status === 0 || !refused || /-1712|timed out|Messages did not answer/i.test(detail);
  // Raw diagnostics can quote the AppleScript source, including the caption.
  const error = complete ? "The Mac accepted this attachment. The batch stopped before the next file."
    : fileSent ? "File sent. Check Messages for the caption before trying again."
    : captionSent ? "Caption sent. Check Messages for the file before trying again."
    : uncertain ? "File delivery unconfirmed. Check Messages before sending again."
    : "File send failed. Check the Mac and try again.";
  return { ok: false, online, error, fileSent, captionSent, uncertain };
}

/** imsg-reply sends the file and its caption with one Return, so they arrive or fail together. */
function replyResult(res: { status: number | null; stdout?: unknown; stderr?: unknown; error?: Error; signal?: unknown }, captioned: boolean): SendFileResult {
  const code = res.status ?? -1;
  const online = code !== 69 && code !== 255 && code !== -1 && !res.error && !res.signal;
  let sent = false;
  try { const d = JSON.parse(String(res.stdout || "")); sent = d?.ok === true && d.result === "sent"; } catch (_) { sent = false; }
  if (online && code === 0 && sent) return { ok: true, online: true, error: "" };
  const refused = online && replyCanRestore(code);
  const said = String(res.stderr || "");
  const why = /unrecognized arguments/.test(said) ? "The Mac's reply tool is older than this Blip. Run blip-setup."
    : (/^imsg-reply: (.{1,240})$/m.exec(said)?.[1] ?? "The reply was not sent.");
  return { ok: false, online, error: refused ? why : "Reply unconfirmed. Check Messages before sending again.",
    fileSent: false, captionSent: false, uncertain: !refused };
}

export function parseSendFileCli(argv: string[]) {
  const chat = argv[0] ?? "";
  const path = argv[1] ?? "";
  if (!chat || !path) throw new Error("usage: send-file <chat> <path> [--caption-stdin]");
  let service = "";
  let captionStdin = false;
  let groupGuid = "";
  let replyGuid = "";
  for (let i = 2; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "--service" && !service && /^(?:iMessage|SMS|RCS)$/i.test(argv[i + 1] ?? "")) {
      service = argv[++i]!;
    } else if (tok === "--group-guid" && !groupGuid && argv[i + 1] && !argv[i + 1]!.startsWith("-")) {
      groupGuid = argv[++i]!;
    } else if (tok === "--reply-guid" && !replyGuid && argv[i + 1] && !argv[i + 1]!.startsWith("-")) {
      replyGuid = argv[++i]!;
    } else if (tok === "--caption-stdin" && !captionStdin) {
      captionStdin = true;
    } else {
      throw new Error("invalid file send options, use --caption-stdin for captions");
    }
  }
  return { chat, path, service, captionStdin, groupGuid, ...(replyGuid ? { replyGuid } : {}) };
}

async function main(): Promise<void> {
  try {
    const parsed = parseSendFileCli(process.argv.slice(2));
    // Caption arrives on stdin (--caption-stdin) so it never sits in this process's argv.
    const caption = parsed.captionStdin ? await readStdinBounded(process.stdin, CAPTION_MAX_BYTES, "caption") : "";
    console.log(JSON.stringify(sendFile(parsed.chat, parsed.path, caption, undefined, parsed.service, parsed.groupGuid, parsed.replyGuid)));
  } catch (e) {
    console.log(JSON.stringify({ ok: false, online: true, error: String(e) }));
  }
}

if (import.meta.main) void main();
