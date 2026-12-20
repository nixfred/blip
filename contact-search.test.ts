import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { searchContacts } from "./contact-search";

const SAMPLE_CONTACTS = [
  { name: "Alex Example", phones: [{ number: "+15551234567", label: "mobile" }] },
];

const VICTIM_CONTACTS = [
  { name: "Victim Entry", phones: [{ number: "+15559990000", label: "mobile" }] },
];

function makeRunner(contacts = SAMPLE_CONTACTS) {
  let calls = 0;
  const runner = ((() => {
    calls += 1;
    return {
      status: 0,
      stdout: JSON.stringify(contacts),
      stderr: "",
      pid: 1,
      output: [],
      signal: null,
    };
  }) as unknown) as typeof spawnSync;
  return { runner, getCalls: () => calls };
}

function withRuntimeDir(fn: (runtimeDir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "blip-cs-test-"));
  const prev = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = dir;
  try {
    fn(dir);
  } finally {
    if (prev === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("contact-search cache hardening", () => {
  test("writes cache atomically with 0600 permissions and reuses it on hit", () => {
    withRuntimeDir((runtimeDir) => {
      const { runner, getCalls } = makeRunner();
      const first = searchContacts("Alex", runner);
      expect(first.ok).toBe(true);
      expect(first.results.length).toBe(1);
      expect(first.results[0]?.handle).toBe("+15551234567");
      expect(getCalls()).toBe(1);

      const cacheDir = join(runtimeDir, "blip");
      const cachePath = join(cacheDir, "contacts-dump.json");
      const dirStat = lstatSync(cacheDir);
      expect(dirStat.isDirectory()).toBe(true);
      expect(dirStat.mode & 0o077).toBe(0);

      const fileStat = lstatSync(cachePath);
      expect(fileStat.isFile()).toBe(true);
      expect(fileStat.mode & 0o077).toBe(0);
      expect(readdirSync(cacheDir)).toEqual(["contacts-dump.json"]);

      // Second query reads from cache without spawning contacts again.
      const second = searchContacts("Alex", runner);
      expect(second.ok).toBe(true);
      expect(second.results[0]?.handle).toBe("+15551234567");
      expect(getCalls()).toBe(1);
    });
  });

  test("refuses symlinked cache file on read and replaces it atomically without touching target", () => {
    withRuntimeDir((runtimeDir) => {
      const cacheDir = join(runtimeDir, "blip");
      mkdirSync(cacheDir, { mode: 0o700 });
      const victimPath = join(runtimeDir, "victim.json");
      const victimOriginal = JSON.stringify(VICTIM_CONTACTS);
      writeFileSync(victimPath, victimOriginal, { mode: 0o600 });
      const cachePath = join(cacheDir, "contacts-dump.json");
      symlinkSync(victimPath, cachePath);

      const { runner, getCalls } = makeRunner();
      const out = searchContacts("Alex", runner);
      expect(out.ok).toBe(true);
      expect(getCalls()).toBe(1);
      expect(out.results[0]?.handle).toBe("+15551234567");

      // Victim target was neither read as cache nor overwritten through the symlink.
      expect(readFileSync(victimPath, "utf8")).toBe(victimOriginal);
      const st = lstatSync(cachePath);
      expect(st.isSymbolicLink()).toBe(false);
      expect(st.isFile()).toBe(true);
      expect(st.mode & 0o077).toBe(0);
      expect(readdirSync(cacheDir)).toEqual(["contacts-dump.json"]);
    });
  });

  test("refuses symlinked cache directory for both read and write", () => {
    withRuntimeDir((runtimeDir) => {
      const targetDir = join(runtimeDir, "real-target");
      mkdirSync(targetDir, { mode: 0o700 });
      writeFileSync(join(targetDir, "contacts-dump.json"), JSON.stringify(VICTIM_CONTACTS), { mode: 0o600 });
      const cacheDir = join(runtimeDir, "blip");
      symlinkSync(targetDir, cacheDir);

      const { runner, getCalls } = makeRunner();
      const out = searchContacts("Alex", runner);
      expect(out.ok).toBe(true);
      expect(getCalls()).toBe(1);
      expect(out.results[0]?.handle).toBe("+15551234567");

      // Neither read nor overwritten inside targetDir; symlink itself stays untouched.
      expect(JSON.parse(readFileSync(join(targetDir, "contacts-dump.json"), "utf8"))).toEqual(VICTIM_CONTACTS);
      expect(readdirSync(targetDir)).toEqual(["contacts-dump.json"]);
    });
  });

  test("refuses group/world-accessible cache directory and cache file", () => {
    withRuntimeDir((runtimeDir) => {
      const cacheDir = join(runtimeDir, "blip");
      mkdirSync(cacheDir, { mode: 0o700 });
      chmodSync(cacheDir, 0o755);
      const cachePath = join(cacheDir, "contacts-dump.json");
      writeFileSync(cachePath, JSON.stringify(VICTIM_CONTACTS), { mode: 0o600 });

      const { runner, getCalls } = makeRunner();
      const res1 = searchContacts("Alex", runner);
      expect(res1.ok).toBe(true);
      expect(getCalls()).toBe(1);
      // Bad dir permissions also prevent writing to that untrusted dir.
      expect(JSON.parse(readFileSync(cachePath, "utf8"))).toEqual(VICTIM_CONTACTS);

      // Tighten dir to 0700, loosen file to 0644: read must refuse the 0644 file,
      // then atomic write replaces it with a 0600 file.
      chmodSync(cacheDir, 0o700);
      chmodSync(cachePath, 0o644);
      const res2 = searchContacts("Alex", runner);
      expect(res2.ok).toBe(true);
      expect(getCalls()).toBe(2);
      expect(lstatSync(cachePath).mode & 0o077).toBe(0);
    });
  });

  test("refuses a FIFO at cachePath without blocking", () => {
    withRuntimeDir((runtimeDir) => {
      const cacheDir = join(runtimeDir, "blip");
      mkdirSync(cacheDir, { mode: 0o700 });
      const cachePath = join(cacheDir, "contacts-dump.json");
      const mk = spawnSync("mkfifo", ["-m", "600", cachePath], { encoding: "utf8" });
      if (mk.status !== 0 || !existsSync(cachePath)) return;

      const { runner, getCalls } = makeRunner();
      const out = searchContacts("Alex", runner);
      expect(out.ok).toBe(true);
      expect(getCalls()).toBe(1);
      expect(lstatSync(cachePath).isFile()).toBe(true);
    });
  });
});
