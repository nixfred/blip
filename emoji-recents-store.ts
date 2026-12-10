#!/usr/bin/env bun
/**
 * Keeps the composer's lately used emoji across restarts.
 *
 *   bun emoji-recents-store.ts load          prints {"ok":true,"recents":[…]}
 *   bun emoji-recents-store.ts save < list   writes the JSON list on stdin
 *   bun emoji-recents-store.ts history       prints the list as the Mac's messages give it
 *
 * The file holds emoji and how often each was used, in order of use, and
 * nothing else: no text, no conversation, no time. Both directions pass
 * through `emojiRecents`, which keeps only what is an emoji, so a file somebody
 * edited cannot put a string in front of the picker and nothing but emoji is
 * ever written. The list crosses on stdin, as everything typed in Blip does.
 * It is private (0600) and replaced whole: a save that fails leaves the old
 * file. Nothing here writes to the Mac.
 *
 * `history` is where the list starts from (Jon, 2026-12-07: a list that begins
 * empty on every machine is not "the ones I use"). It reads the newest
 * messages through the same read-only bridge call the collector makes, counts
 * the emoji in what YOU sent and the tapbacks YOU gave, and prints emoji and
 * numbers: those first, then what the file holds that the messages do not. It
 * writes nothing itself; the widget takes the answer and saves it as any other
 * list. The text it read is gone when the process exits; nothing is cached.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { bridgeRun } from "./collector";
import { canonicalEmoji, emojiRecents } from "./emoji-picker";
import { RECENTS_KEPT, type RecentEmoji } from "./emoji-recents";
import { emojiEnd, emojiRuns } from "./emoji-text";

export const EMOJI_RECENTS_PATH = join(homedir(), ".local/state/blip/emoji-recents.json");
/** 64 emoji with their counts are a few kilobytes. */
export const MAX_RECENTS_BYTES = 16384;

/** How far back the Mac is asked: this many of the newest messages, every
 *  conversation together and both directions (roughly a third are yours). */
export const HISTORY_ROWS = 3000;

export interface RecentsReply { ok: boolean; recents: RecentEmoji[]; error?: string }

/** The emoji in one text, in the order written, each in the catalogue's
 *  spelling. What is an emoji is emoji-text.ts' answer, the one the bubbles
 *  draw by: a bare heart or a copyright sign is text. */
export function emojiIn(text: unknown): string[] {
  const t = typeof text === "string" ? text : "";
  const out: string[] = [];
  const runs = emojiRuns(t);
  for (let r = 0; r < runs.length; r += 2) {
    for (let i = runs[r]!; i < runs[r + 1]!; ) {
      const end = emojiEnd(t, i);
      if (end === i) break;
      const emoji = canonicalEmoji(t.slice(i, end));
      if (emoji) out.push(emoji);
      i = end;
    }
  }
  return out;
}

/**
 * Your own use, counted from messages as `imsg --json --rich recent` returns
 * them: the emoji in what you sent, and the tapbacks you gave (on anybody's
 * message). The most recently used first, each with how often it occurs in
 * the window, no more than the list keeps. What other people wrote is never
 * counted, and a reaction's own row (non-rich output has those) is skipped:
 * its text quotes the message it is on.
 */
export function historyRecents(rows: unknown): RecentEmoji[] {
  const uses: { at: string; n: number; emoji: string }[] = [];
  const list = Array.isArray(rows) ? rows : [];
  for (let n = 0; n < list.length; n++) {
    const row = list[n] as { from_me?: unknown; text?: unknown; ts?: unknown; activity_ts?: unknown; tapback?: unknown; tapbacks?: unknown };
    if (!row || typeof row !== "object") continue;
    const ts = typeof row.ts === "string" ? row.ts : "";
    if (row.from_me === true && row.tapback !== true) for (const emoji of emojiIn(row.text)) uses.push({ at: ts, n, emoji });
    if (!Array.isArray(row.tapbacks)) continue;
    // the newest reaction on the message when the bridge says, else the message's own time
    const at = typeof row.activity_ts === "string" && row.activity_ts > ts ? row.activity_ts : ts;
    for (const t of row.tapbacks as { emoji?: unknown; from_me?: unknown }[]) {
      const emoji = t && t.from_me === true && typeof t.emoji === "string" ? canonicalEmoji(t.emoji) : "";
      if (emoji) uses.push({ at, n, emoji });
    }
  }
  // newest first; rows that share a second keep the order the bridge gave
  uses.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.n - b.n));
  const count = new Map<string, number>();
  for (const u of uses) count.set(u.emoji, (count.get(u.emoji) || 0) + 1);
  const out: RecentEmoji[] = [];
  for (const [emoji, c] of count) {
    if (out.length >= RECENTS_KEPT) break;
    out.push({ emoji, count: c });
  }
  return emojiRecents(out);
}

/** Ask the Mac and count. Offline, an old bridge or a reply that is not rows
 *  is "not now": the caller keeps the list it has and asks again later. */
export function fetchHistory(runner: typeof spawnSync = spawnSync): RecentsReply {
  const res = bridgeRun(["--json", "--rich", "--no-names", "recent", String(HISTORY_ROWS)], runner, { timeout: 20000 });
  if (res.error || res.status !== 0) {
    const offline = !!res.error || res.status === null || res.status === 69 || res.status === 255;
    return { ok: false, recents: [], error: offline ? "the Mac is unreachable" : "the bridge refused the history read" };
  }
  try {
    const rows = JSON.parse(res.stdout);
    if (!Array.isArray(rows)) throw new Error("not rows");
    return { ok: true, recents: historyRecents(rows) };
  } catch {
    return { ok: false, recents: [], error: "the history reply was not readable" };
  }
}

/**
 * The list once the Mac has answered: what its messages say, in their order,
 * then what was used on this machine and is in none of them (picked and not
 * sent yet, or sent longer ago than the read reaches). So a Mac with little
 * history takes nothing away, and one with plenty decides.
 */
export function withHistory(history: unknown, local: unknown): RecentEmoji[] {
  return emojiRecents([...emojiRecents(history), ...emojiRecents(local)]);
}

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
  (async () => {
    const action = process.argv[2];
    const timer = setTimeout(() => {
      process.stdout.write(JSON.stringify({ ok: false, recents: [], error: "timed out" }) + "\n");
      process.exit(1);
    }, action === "history" ? 30000 : 5000);
    let reply: RecentsReply;
    try {
      if (action === "load") reply = { ok: true, recents: loadRecents() };
      else if (action === "save") reply = { ok: true, recents: saveRecents(await readRecentsInput(process.stdin)) };
      else if (action === "history") {
        reply = fetchHistory();
        if (reply.ok) reply.recents = withHistory(reply.recents, loadRecents());
      }
      else throw new Error("usage: emoji-recents-store.ts load | save | history");
    } catch (error) {
      reply = { ok: false, recents: [], error: error instanceof Error ? error.message : "failed" };
    }
    clearTimeout(timer);
    process.stdout.write(JSON.stringify(reply) + "\n");
    if (!reply.ok) process.exitCode = 1;
  })();
}
