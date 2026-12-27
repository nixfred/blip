#!/usr/bin/env bun
/**
 * The words of a voice message, made on this computer by Voxtype's own Whisper (transcripts=on).
 *
 *   {"url":"file:///…/att/12-orig-x.ogg"} on stdin  →  {ok, text} or {ok:false, error}
 *   --check                                         →  {available}
 *
 * The recording must not leave this machine, and `--engine whisper` does not see to that: with
 * `mode = "remote"` in the owner's voxtype config it uploads the audio to their server (measured, 1.4.1).
 * So voxtype gets a config of ours (their model and language, nothing else), none of their voxtype
 * variables, and a network namespace with nothing in it. Where that cannot be made, nothing runs.
 * The sound goes in on stdin and the words come back on stdout: neither is ever a file.
 */
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { audioDemuxer } from "./audio-metadata";
import { CACHE_DIR } from "./fetch";

type Env = Record<string, string | undefined>;
export interface Transcript { ok: boolean; text?: string; error?: string }

export const RATE = 16000;          // what Whisper listens at
export const MAX_SECONDS = 600;     // as long as Blip plays
const MAX_TEXT = 20000;
/** Whisper writes "you" or "Thank you." for silence. Quieter than this, it is not asked. */
const SILENCE = 200;
const NO_NETWORK = ["--map-current-user", "--net", "--"];

/** The owner's Whisper model and language, from their voxtype config. Nothing else of it is used. */
export function whisperChoice(toml: string): { model: string; language: string | string[] } {
  let w: any = {};
  try { w = (Bun.TOML.parse(toml) as any)?.whisper ?? {}; } catch { /* voxtype's own defaults */ }
  const code = (v: unknown) => typeof v === "string" && /^(auto|[a-z]{2,3})$/.test(v);
  const named = typeof w.model === "string" && (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(w.model) || isAbsolute(w.model));
  const many = Array.isArray(w.language) && w.language.length > 0 && w.language.length <= 20 && w.language.every(code);
  return { model: named ? w.model : "base.en", language: many || code(w.language) ? w.language : "en" };
}

export function localConfig(choice: { model: string; language: string | string[] }): string {
  return `engine = "whisper"\n\n[whisper]\nmode = "local"\nmodel = ${JSON.stringify(choice.model)}\nlanguage = ${JSON.stringify(choice.language)}\n`;
}

const readChoice = (env: Env) => {
  const home = env.HOME || homedir();
  let toml = "";
  try { toml = readFileSync(join(env.XDG_CONFIG_HOME || join(home, ".config"), "voxtype", "config.toml"), "utf8"); } catch { /* none */ }
  return whisperChoice(toml);
};
function modelThere(model: string, env: Env): boolean {
  const data = env.XDG_DATA_HOME || join(env.HOME || homedir(), ".local", "share");
  try { return statSync(isAbsolute(model) ? model : join(data, "voxtype", "models", `ggml-${model}.bin`)).isFile(); } catch { return false; }
}
const onPath = (tool: string, env: Env) => Bun.which(tool, { PATH: env.PATH ?? "" }) !== null;

/** Offered only where it can work: the tools are here, and so is the model (voxtype would only name it). */
export function available(env: Env = process.env): boolean {
  return ["voxtype", "ffmpeg", "unshare"].every((t) => onPath(t, env)) && modelThere(readChoice(env).model, env);
}

/** 16-bit mono PCM with a header that says its length: voxtype refuses the one ffmpeg writes to a pipe. */
export function wavOf(pcm: Buffer): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length, 4); head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

export function silent(pcm: Buffer): boolean {
  for (let i = 0; i + 1 < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > SILENCE) return false;
  return true;
}

/** Voxtype says what it is doing on stdout, before the words, even with -q. null: not an answer we know. */
export function wordsOf(stdout: string): string | null {
  const status = /^Processing \d+ samples.*$/m.exec(stdout);
  if (!status && /^(Loading audio file|Audio format):/m.test(stdout)) return null;
  return (status ? stdout.slice(status.index + status[0].length) : stdout)
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, MAX_TEXT);
}

/** A fetched original in Blip's own cache, and which demuxer reads it; "" for anything else. */
function demuxerOf(path: string, cacheDir: string): string {
  if (dirname(path) !== cacheDir || !/^[0-9]{1,18}-orig-/.test(basename(path))) return "";
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid!()) return "";
    const head = Buffer.alloc(16);
    return audioDemuxer(head.subarray(0, readSync(fd, head, 0, 16, 0)));
  } finally { closeSync(fd); }
}

/** Our config in the private runtime directory: a model's name and a language, never a word of a message. */
function writeConfig(env: Env): string {
  if (!env.XDG_RUNTIME_DIR) throw new Error("no runtime directory");
  const dir = join(env.XDG_RUNTIME_DIR, "blip");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.uid !== process.getuid!() || (st.mode & 0o077) !== 0) throw new Error("runtime directory is not private");
  const path = join(dir, "voxtype.toml"), tmp = `${path}.${process.pid}`;
  writeFileSync(tmp, localConfig(readChoice(env)), { mode: 0o600 });
  renameSync(tmp, path);
  return path;
}

export function transcribe(url: unknown, runner: any = spawnSync, env: Env = process.env, cacheDir = CACHE_DIR): Transcript {
  const no = (error: string): Transcript => ({ ok: false, error });
  try {
    const path = fileURLToPath(String(url));
    const format = demuxerOf(path, cacheDir);
    if (!format) return no("this recording can't be read");
    const made = runner("ffmpeg", ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", format, "-i", path,
      "-map", "0:a:0", "-vn", "-sn", "-dn", "-t", String(MAX_SECONDS + 1), "-ac", "1", "-ar", String(RATE), "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"],
    { timeout: 30000, maxBuffer: RATE * 2 * (MAX_SECONDS + 2) });
    if (made.status !== 0 || !Buffer.isBuffer(made.stdout) || made.stdout.length < 2) return no("this recording can't be read");
    const pcm = made.stdout as Buffer;
    if (pcm.length > RATE * 2 * MAX_SECONDS) return no("longer than ten minutes");
    if (silent(pcm)) return { ok: true, text: "" };
    const clean: Env = {};
    for (const [k, v] of Object.entries(env)) if (!/^VOXTYPE_|_API_KEY/.test(k)) clean[k] = v;
    const said = runner("unshare", [...NO_NETWORK, "voxtype", "-q", "-c", writeConfig(env), "transcribe", "--engine", "whisper", "/dev/stdin"],
      { input: wavOf(pcm), env: clean, encoding: "utf8", timeout: 300000, maxBuffer: 4 << 20 });
    if (said.error?.code === "ETIMEDOUT") return no("it took too long");
    // stderr is voxtype's own and may quote anything: only what it is about gets through
    if (said.status !== 0) return no(/unshare/.test(String(said.stderr)) ? "it can't be kept off the network here" : "Voxtype couldn't do it");
    const text = wordsOf(String(said.stdout));
    return text === null ? no("this Voxtype answers in a way Blip doesn't know") : { ok: true, text };
  } catch { return no("this recording can't be read"); }
}

if (import.meta.main) {
  if (process.argv[2] === "--check") console.log(JSON.stringify({ available: available() }));
  else {
    let url: unknown;
    try { url = JSON.parse(readFileSync(0, "utf8").slice(0, 8192)).url; } catch { /* refused below */ }
    console.log(JSON.stringify(transcribe(url)));
  }
}
