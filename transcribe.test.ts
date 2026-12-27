import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { available, localConfig, MAX_SECONDS, RATE, silent, transcribe, wavOf, whisperChoice, wordsOf } from "./transcribe";

let dir: string, cache: string, run: string, env: Record<string, string>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "blip-words-"));
  cache = join(dir, "att"); run = join(dir, "run");
  mkdirSync(cache); mkdirSync(run, { mode: 0o700 });
  env = { HOME: dir, XDG_RUNTIME_DIR: run, PATH: process.env.PATH! };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const tone = Buffer.alloc(RATE * 2);
for (let i = 0; i < RATE; i++) tone.writeInt16LE(Math.round(9000 * Math.sin(i / 8)), i * 2);
const HEAD = 'Loading audio file: "/dev/stdin"\nAudio format: 16000 Hz, 1 channel(s), Int\nProcessing 16000 samples (1.00s)...\n';
function voice(name = "12-orig-voice.wav", pcm = tone): string {
  writeFileSync(join(cache, name), wavOf(pcm));
  return pathToFileURL(join(cache, name)).href;
}
/** ffmpeg answers `pcm`; whatever voxtype is asked is kept. */
function fake(answer: any = { status: 0, stdout: HEAD + "\nSynthetic words.\n" }, pcm = tone) {
  const calls: any[] = [];
  const runner = (cmd: string, args: string[], opts: any) => {
    calls.push({ cmd, args, opts });
    return cmd === "ffmpeg" ? { status: 0, stdout: pcm } : answer;
  };
  return { calls, runner };
}

test("the owner's model and language are taken, and nothing that could send the sound away", () => {
  const conf = 'engine = "soniox"\n[whisper]\nmode = "remote"\nremote_endpoint = "https://example.invalid"\nremote_api_key = "k"\nmodel = "small"\nlanguage = ["en", "nb"]\n';
  expect(whisperChoice(conf)).toEqual({ model: "small", language: ["en", "nb"] });
  const ours = localConfig(whisperChoice(conf));
  expect(Bun.TOML.parse(ours)).toEqual({ engine: "whisper", whisper: { mode: "local", model: "small", language: ["en", "nb"] } });
  for (const bad of ["", "not toml [", '[whisper]\nmodel = "../x"\nlanguage = "english"', "[whisper]\nmodel = 3\nlanguage = []"])
    expect(whisperChoice(bad)).toEqual({ model: "base.en", language: "en" });
});

test("only what was said comes out of what voxtype prints", () => {
  expect(wordsOf(HEAD + "\nHello.\nProcessing 3 samples is what I do.\n")).toBe("Hello.\nProcessing 3 samples is what I do.");
  expect(wordsOf(HEAD + "\n\n")).toBe("");
  expect(wordsOf("Hello.\n")).toBe("Hello.");
  expect(wordsOf('Loading audio file: "x"\nSomething new\n\nHello.')).toBeNull();
  expect(wordsOf(HEAD + "a\u202eb\u0007c")).toBe("abc");
});

test("voxtype is run without a network, on our config, with the sound on stdin and no variables of its own", () => {
  const { calls, runner } = fake();
  const secret = { ...env, VOXTYPE_REMOTE_ENDPOINT: "https://example.invalid", OPENAI_API_KEY: "k" };
  expect(transcribe(voice(), runner, secret, cache)).toEqual({ ok: true, text: "Synthetic words." });
  const [ffmpeg, vox] = calls;
  expect(ffmpeg.args.slice(0, 7)).toEqual(["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-f", "wav"]);
  expect(vox.cmd).toBe("unshare");
  const conf = join(run, "blip", "voxtype.toml");
  expect(vox.args).toEqual(["--map-current-user", "--net", "--", "voxtype", "-q", "-c", conf, "transcribe", "--engine", "whisper", "/dev/stdin"]);
  expect(vox.opts.input).toEqual(wavOf(tone));
  expect(Object.keys(vox.opts.env).sort()).toEqual(["HOME", "PATH", "XDG_RUNTIME_DIR"]);
  expect(statSync(conf).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(run, "blip"))).toEqual(["voxtype.toml"]);
  expect(readFileSync(conf, "utf8")).not.toContain("Synthetic");
});

test("silence is not sent to a model that would write \"you\" for it", () => {
  const { calls, runner } = fake(undefined, Buffer.alloc(RATE * 2).fill(Buffer.from([100, 0])));
  expect(transcribe(voice(), runner, env, cache)).toEqual({ ok: true, text: "" });
  expect(calls.length).toBe(1);
  expect([silent(Buffer.alloc(100)), silent(tone)]).toEqual([true, false]);
});

test("only a recording in Blip's own cache is read, and a refusal is in our words", () => {
  const { calls, runner } = fake();
  writeFileSync(join(dir, "12-orig-voice.wav"), wavOf(tone));
  symlinkSync(join(dir, "12-orig-voice.wav"), join(cache, "13-orig-link.wav"));
  writeFileSync(join(cache, "14-orig-list.m3u"), "#EXTM3U\nhttp://example.invalid/a.mp3\n");
  for (const url of [pathToFileURL(join(dir, "12-orig-voice.wav")).href, pathToFileURL(join(cache, "13-orig-link.wav")).href,
    pathToFileURL(join(cache, "14-orig-list.m3u")).href, voice("voice.wav"), "https://example.invalid/12-orig-a.wav", "", null, {}])
    expect(transcribe(url, runner, env, cache).ok).toBe(false);
  expect(calls.length).toBe(0);
  const why = (a: any, pcm?: Buffer) => transcribe(voice(), fake(a, pcm).runner, env, cache).error;
  expect(why({ status: 1, stderr: "Error: private words" })).toBe("Voxtype couldn't do it");
  expect(why({ status: 1, stderr: "unshare: unshare failed: Operation not permitted" })).toBe("it can't be kept off the network here");
  expect(why({ status: null, error: { code: "ETIMEDOUT" } })).toBe("it took too long");
  expect(why({ status: 0, stdout: 'Loading audio file: "x"\nnew\n' })).toContain("doesn't know");
  expect(why({}, Buffer.alloc(RATE * 2 * MAX_SECONDS + 2, 40))).toBe("longer than ten minutes");
  chmodSync(run, 0o700); mkdirSync(join(run, "blip"), { recursive: true }); chmodSync(join(run, "blip"), 0o755);
  expect(transcribe(voice(), runner, env, cache).ok).toBe(false);
});

test("it is offered only with the tools and the model there", () => {
  const bin = join(dir, "bin"), models = join(dir, ".local/share/voxtype/models");
  mkdirSync(bin); mkdirSync(models, { recursive: true });
  const here = { HOME: dir, PATH: bin };
  for (const tool of ["voxtype", "ffmpeg", "unshare"]) { expect(available(here)).toBe(false); writeFileSync(join(bin, tool), "#!/bin/sh\n", { mode: 0o755 }); }
  expect(available(here)).toBe(false);
  writeFileSync(join(models, "ggml-base.en.bin"), "x");
  expect(available(here)).toBe(true);
  mkdirSync(join(dir, ".config/voxtype"), { recursive: true });
  writeFileSync(join(dir, ".config/voxtype/config.toml"), '[whisper]\nmodel = "small"\n');
  expect(available(here)).toBe(false);
});

const real = spawnSync("unshare", ["--map-current-user", "--net", "--", "true"]).status === 0 && !!Bun.which("ffmpeg");
test.skipIf(!real)("for real: a voxtype that tries to call out reaches nobody", async () => {
  let reached = 0;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => { reached++; return new Response("x"); } });
  const bin = join(dir, "bin");
  mkdirSync(bin);
  // stands in for voxtype: takes the sound, then tries the server
  writeFileSync(join(bin, "voxtype"), `#!/bin/bash\nn=$(wc -c < /dev/stdin)\nif (exec 3<>/dev/tcp/127.0.0.1/${server.port}) 2>/dev/null; then net=open; else net=closed; fi\nprintf 'Processing 1 samples (1s)...\\n\\n%s %s\\n' "$n" "$net"\n`, { mode: 0o755 });
  try {
    // the way out is there without the namespace, so "closed" means the namespace
    expect(spawnSync("bash", ["-c", `exec 3<>/dev/tcp/127.0.0.1/${server.port}`]).status).toBe(0);
    const withIt = { ...env, PATH: `${bin}:${env.PATH}` };
    const runner: any = (cmd: string, args: string[], opts: any) => spawnSync(cmd, args, opts);
    expect(transcribe(voice(), runner, withIt, cache)).toEqual({ ok: true, text: `${wavOf(tone).length} closed` });
    expect(reached).toBe(0);
  } finally { server.stop(true); }
});
