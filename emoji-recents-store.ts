#!/usr/bin/env bun
/**
 * Keeps the composer's lately used emoji across restarts.
 *
 *   bun emoji-recents-store.ts load          prints {"ok":true,"recents":[…]}
 *   bun emoji-recents-store.ts save < list   writes the JSON list on stdin
 *
 * The file holds emoji and how often each was picked, in order of use, and
 * nothing else: no text, no conversation, no time. Both directions pass
 * through `emojiRecents`, which keeps only what is an emoji, so a file somebody
 * edited cannot put a string in front of the picker and nothing but emoji is
 * ever written. The list crosses on stdin, as everything typed in Blip does.
 * It is private (0600) and replaced whole: a save that fails leaves the old
 * file. Deleting it forgets everything; local only, nothing reaches the Mac.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { emojiRecents } from "./emoji-picker";
import type { RecentEmoji } from "./emoji-recents";

export const EMOJI_RECENTS_PATH = join(homedir(), ".local/state/blip/emoji-recents.json");
/** 64 emoji with their counts are a few kilobytes. */
export const MAX_RECENTS_BYTES = 16384;

export interface RecentsReply { ok: boolean; recents: RecentEmoji[]; error?: string }

/** What the file holds. A missing, oversized or unreadable file is an empty list. */
export function loadRecents(path = EMOJI_RECENTS_PATH): RecentEmoji[] {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return []; }
  if (Buffer.byteLength(text) > MAX_RECENTS_BYTES) return [];
  try {
    const raw = JSON.parse(text);
    return emojiRecents(raw && typeof raw === "object" && !Array.isArray(raw) ? raw.recents : raw);
  } catch { return []; }
}

/** Replace the file with `value`, cleaned. Returns what was written. */
export function saveRecents(value: unknown, path = EMOJI_RECENTS_PATH): RecentEmoji[] {
  const recents = emojiRecents(value);
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const fd = openSync(temp, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ version: 1, recents }) + "\n");
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temp, path);
  } catch {
    throw new Error("Could not save the recent emoji; file left unchanged");
  } finally {
    try { unlinkSync(temp); } catch { /* renamed, or never created */ }
  }
  return recents;
}

/** One bounded JSON document from stdin. */
export async function readRecentsInput(input: AsyncIterable<Uint8Array | string>): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_RECENTS_BYTES) throw new Error("The recent emoji list is too large");
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks, size).toString("utf8")); }
  catch { throw new Error("The recent emoji list must be valid JSON"); }
}

if (import.meta.main) {
  const timer = setTimeout(() => {
    process.stdout.write(JSON.stringify({ ok: false, recents: [], error: "timed out" }) + "\n");
    process.exit(1);
  }, 5000);
  let reply: RecentsReply;
  try {
    const action = process.argv[2];
    if (action === "load") reply = { ok: true, recents: loadRecents() };
    else if (action === "save") reply = { ok: true, recents: saveRecents(await readRecentsInput(process.stdin)) };
    else throw new Error("usage: emoji-recents-store.ts load | save");
  } catch (error) {
    reply = { ok: false, recents: [], error: error instanceof Error ? error.message : "failed" };
  }
  clearTimeout(timer);
  process.stdout.write(JSON.stringify(reply) + "\n");
  if (!reply.ok) process.exitCode = 1;
}
