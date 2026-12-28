import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { sentFileName } from "./message-actions";
import { encoder, keep, levelOf, msOf, RATE, record } from "./voice-record";

const top = mkdtempSync(join(tmpdir(), "blip-voice-"));
afterAll(() => rmSync(top, { recursive: true, force: true }));
const folder = () => mkdtempSync(join(top, "d-"));
const tone = (seconds: number, loud = 8000) => {
  const pcm = Buffer.alloc(Math.round(seconds * RATE) * 2);
  for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(loud * Math.sin(i * 0.06)), i * 2);
  return pcm;
};
/** A stand-in microphone: says its bytes, then stays open like the real one. */
const mic = (pcm: Buffer, then = "exec sleep 30") => {
  const file = join(folder(), "pcm");
  writeFileSync(file, pcm);
  return ["sh", "-c", `cat "$1"; ${then}`, "sh", file];
};
const run = (recorder: string[], dir: string, maxSeconds?: number) => {
  const stdin = new PassThrough(), said: any[] = [];
  let heard = () => {};
  const first = new Promise<void>((r) => { heard = r; });
  const end = record({ stdin, dir, recorder, maxSeconds, say: (l) => { said.push(l); if (said.length === 5) heard(); } });
  return { stdin, said, first, end };
};
const ok = (() => ({ status: 0 })) as any;

describe("the recording", () => {
  test("stop keeps it: a private draft, sent under the name Messages gives one", async () => {
    const dir = folder(), r = run(mic(tone(0.5)), dir);
    await r.first;
    r.stdin.write("stop\n");
    const end = await r.end;
    expect(end).toMatchObject({ done: true, ms: 500 });
    expect(statSync(end.path!).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toHaveLength(1);
    expect(sentFileName(end.path!.split("/").pop()!)).toBe("Audio Message.m4a");
    expect(readFileSync(end.path!).subarray(4, 11).toString()).toBe("ftypM4A");
    const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,channels:format=duration", "-of", "csv=p=0", end.path!], { encoding: "utf8" });
    expect(probe.stdout).toMatch(/^aac,1\n0\.5/);
    expect(r.said.map((l) => l.ms)).toEqual([100, 200, 300, 400, 500]);
    expect(r.said.every((l) => l.level > 0.5 && l.level <= 1)).toBe(true);
  });
  test("cancel, and the view going away, leave nothing", async () => {
    for (const leave of [(s: PassThrough) => { s.write("cancel\n"); }, (s: PassThrough) => { s.end(); }]) {
      const dir = folder(), r = run(mic(tone(0.5)), dir);
      await r.first;
      leave(r.stdin);
      expect(await r.end).toEqual({ done: true, cancelled: true });
      expect(readdirSync(dir)).toEqual([]);
    }
  });
  test("it ends by itself at the longest, and keeps what a lost microphone gave", async () => {
    expect(await run(mic(tone(2)), folder(), 1).end).toMatchObject({ ms: 1000 });
    expect(await run(mic(tone(0.5), "exit 1"), folder()).end).toMatchObject({ ms: 500 });
  });
  test("no recorder, no microphone and no ffmpeg are said in words", async () => {
    expect((await run(["/nonexistent/pw-record"], folder()).end).error).toContain("pw-record");
    expect((await run(["false"], folder()).end).error).toBe("The microphone could not be opened");
    const dir = folder();
    expect(keep(tone(1), dir, (() => ({ status: null, error: { code: "ENOENT" } })) as any).error).toBe("Recording needs ffmpeg");
    expect(readdirSync(dir)).toEqual([]);   // not an empty file either
  });
});

test("a slip of the key is not a message, and a folder others can read is refused", () => {
  const dir = folder();
  expect(keep(tone(0.2), dir, ok).error).toContain("too short");
  chmodSync(dir, 0o755);
  expect(keep(tone(1), dir, ok).error).toContain("not private");
  expect(readdirSync(dir)).toEqual([]);
});

test("levels run from silence to a shout, and the sound is on stdin", () => {
  expect(levelOf(Buffer.alloc(960))).toBe(0);
  expect(levelOf(Buffer.alloc(0))).toBe(0);
  expect(levelOf(tone(0.1, 60))).toBeLessThan(0.12);
  expect(levelOf(tone(0.1, 32000))).toBe(1);
  expect(msOf(RATE * 2)).toBe(1000);
  expect(encoder("/x/y.m4a").slice(-1)).toEqual(["/x/y.m4a"]);
  expect(encoder("/x/y.m4a")).toContain("pipe:0");
});
