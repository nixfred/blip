#!/usr/bin/env bun
/**
 * A voice message, recorded for the draft (`voice_messages=on`).
 *
 *   bun voice-record.ts    stdin: "stop" keeps it, "cancel" or the end of stdin drops it
 *                          stdout, a line each: {level, ms} while it records, then
 *                          {done:true, path, ms} | {done:true, cancelled:true} | {done:true, error}
 *
 * The microphone is open from the start of this process to its end, never longer: the view going away closes
 * stdin. The sound stays in memory until it is kept. Then it is an M4A among the drafts (paste.ts), which
 * Messages sends as an audio file: it can only be marked as a voice message by Messages' own recorder.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DRAFT_DIR, gcDrafts, ownDraftDir } from "./paste";

export const RATE = 48000;
export const MAX_SECONDS = 600;
export const MIN_MS = 300;
const TICK = RATE / 10 * 2;   // a tenth of a second of 16-bit sound

export const RECORDER = ["pw-record", "--raw", "--format", "s16", "--rate", String(RATE), "--channels", "1", "-"];

export const msOf = (bytes: number): number => Math.floor(bytes / 2 / RATE * 1000);

/** How loud a stretch is, 0 to 1 over the 50 dB speech is in. */
export function levelOf(pcm: Buffer): number {
  const n = pcm.length >> 1;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += pcm.readInt16LE(i * 2) ** 2;
  const db = 20 * Math.log10(Math.max(1, Math.sqrt(sum / n)) / 32768);
  return Math.round(Math.max(0, Math.min(1, (db + 60) / 50)) * 100) / 100;
}

export const encoder = (path: string): string[] => ["ffmpeg", "-v", "error", "-nostdin", "-y",
  "-f", "s16le", "-ar", String(RATE), "-ac", "1", "-i", "pipe:0",
  "-c:a", "aac", "-b:a", "64k", "-map_metadata", "-1", "-movflags", "+faststart", "-f", "ipod", path];

export type Ended = { done: true; path?: string; ms?: number; cancelled?: true; error?: string };

/** The sound as a draft file. An empty one is made first, so nobody else can read it at any moment. */
export function keep(pcm: Buffer, dir = DRAFT_DIR, runner: any = spawnSync): Ended {
  const ms = msOf(pcm.length);
  if (ms < MIN_MS) return { done: true, error: "That was too short to keep" };
  if (!ownDraftDir(dir)) return { done: true, error: "The draft folder is not private" };
  gcDrafts(dir);
  const path = join(dir, `draft-${Date.now()}-${process.pid}-${randomUUID().slice(0, 8)}.m4a`);
  closeSync(openSync(path, "wx", 0o600));
  const [cmd, ...args] = encoder(path);
  const r = runner(cmd, args, { input: pcm, timeout: 60000, stdio: ["pipe", "ignore", "ignore"] });
  if (r.status === 0) return { done: true, path, ms };
  try { unlinkSync(path); } catch { /* gone already */ }
  return { done: true, error: r.error?.code === "ENOENT" ? "Recording needs ffmpeg" : "The recording could not be saved" };
}

type Io = { stdin: NodeJS.ReadableStream; say: (line: object) => void; dir?: string; recorder?: string[]; maxSeconds?: number };

export function record({ stdin, say, dir, recorder = RECORDER, maxSeconds = MAX_SECONDS }: Io): Promise<Ended> {
  return new Promise((resolve) => {
    const mic = spawn(recorder[0]!, recorder.slice(1), { stdio: ["ignore", "pipe", "ignore"] });
    const most = maxSeconds * RATE * 2;
    let chunks: Buffer[] = [], size = 0, tick = Buffer.alloc(0), over = false;
    const end = (answer: () => Ended) => {
      if (over) return;
      over = true;
      mic.kill("SIGTERM");
      resolve(answer());
      chunks = [];
    };
    const kept = () => keep(Buffer.concat(chunks).subarray(0, most), dir);
    mic.on("error", (e: NodeJS.ErrnoException) =>
      end(() => ({ done: true, error: e.code === "ENOENT" ? "Recording needs pw-record, from PipeWire" : "The microphone could not be opened" })));
    // it ended by itself: what there is of it is kept
    mic.on("close", () => end(() => (size === 0 ? { done: true, error: "The microphone could not be opened" } : kept())));
    mic.stdout!.on("data", (chunk: Buffer) => {
      if (over) return;
      chunks.push(chunk);
      size += chunk.length;
      tick = Buffer.concat([tick, chunk]);
      while (tick.length >= TICK) {
        say({ level: levelOf(tick.subarray(0, TICK)), ms: msOf(size - tick.length + TICK) });
        tick = tick.subarray(TICK);
      }
      if (size >= most) end(kept);
    });
    let words = "";
    stdin.on("data", (d) => {
      words = (words + String(d)).slice(-64);
      if (/^cancel$/m.test(words)) end(() => ({ done: true, cancelled: true }));
      else if (/^stop$/m.test(words)) end(kept);
    });
    stdin.on("end", () => end(() => ({ done: true, cancelled: true })));
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(signal, () => end(() => ({ done: true, cancelled: true })));
  });
}

if (import.meta.main) {
  const say = (line: object) => { process.stdout.write(JSON.stringify(line) + "\n"); };
  process.stdout.on("error", () => process.exit(0));
  void record({ stdin: process.stdin, say }).then((end) => { say(end); process.exit(0); });
}
