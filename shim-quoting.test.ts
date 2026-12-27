import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The shim hands the Mac one command line; blip-dispatch (and a login shell on
// the general-key path) splits it with shlex. `${*@Q}` rendered an argument that
// held a control character as $'a\tb', which shlex does not understand, so the
// argument was garbled and one that also held an apostrophe injected extra
// arguments into imsg-send. A fake ssh records the line; python's shlex is the
// parser the Mac uses.
describe("blip-shim: every argument survives the remote shlex.split intact", () => {
  const shim = new URL("./bridge/linux/blip-shim", import.meta.url).pathname;

  function remoteArgs(args: string[]): string[] {
    const dir = mkdtempSync(join(tmpdir(), "blip-quoting-"));
    copyFileSync(shim, join(dir, "imsg-send"));
    chmodSync(join(dir, "imsg-send"), 0o755);
    writeFileSync(join(dir, "ssh"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${dir}/ssh.log"\n`);
    chmodSync(join(dir, "ssh"), 0o755);
    writeFileSync(join(dir, "bridge.conf"), `host=mac.example\nkey=${dir}/no-key\n`);
    spawnSync(join(dir, "imsg-send"), args, {
      encoding: "utf8",
      env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, BLIP_BRIDGE_CONF: join(dir, "bridge.conf") },
    });
    const log = existsSync(join(dir, "ssh.log")) ? readFileSync(join(dir, "ssh.log"), "utf8") : "";
    rmSync(dir, { recursive: true, force: true });
    const py = spawnSync("python3", ["-I", "-c",
      "import shlex,sys,json; t=shlex.split(sys.stdin.read()); "
      + "i=max(k for k,v in enumerate(t) if v.endswith('/imsg-send')); print(json.dumps(t[i+1:]))"],
      { input: log, encoding: "utf8" });
    return JSON.parse(py.stdout);
  }

  test.each([
    ["a tab", "a\tb.png"],
    ["a newline", "x\ny.png"],
    ["an apostrophe", "it's.png"],
    ["an injected option after an apostrophe", "q' --to +15550100001 '.png"],
    ["a leading dash", "-scan.png"],
    ["shell metacharacters", 'a"b$c`d;e|f.png'],
    ["an empty value", ""],
  ])("%s", (_label, name) => {
    expect(remoteArgs(["--file-stdin", "--name", name])).toEqual(["--file-stdin", "--name", name]);
  });

  test("no arguments is no arguments", () => {
    expect(remoteArgs([])).toEqual([]);
  });
});

describe("blip-shim: one-shot stdin preservation and signal forwarding", () => {
  const shim = new URL("./bridge/linux/blip-shim", import.meta.url).pathname;

  test("piped binary stdin reaches ssh untouched on one-shot calls", () => {
    const dir = mkdtempSync(join(tmpdir(), "blip-stdin-"));
    try {
      copyFileSync(shim, join(dir, "imsg-send"));
      chmodSync(join(dir, "imsg-send"), 0o755);
      writeFileSync(join(dir, "ssh"), `#!/bin/sh\ncat > "${dir}/stdin.bin"\n`);
      chmodSync(join(dir, "ssh"), 0o755);
      writeFileSync(join(dir, "bridge.conf"), `host=mac.example\nkey=${dir}/no-key\n`);
      const payload = Buffer.from([0x00, 0x01, 0x68, 0x69, 0x0a, 0xff, 0x00, 0x42]);
      const res = spawnSync(join(dir, "imsg-send"), ["--file-stdin"], {
        input: payload,
        env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, BLIP_BRIDGE_CONF: join(dir, "bridge.conf") },
      });
      expect(res.status).toBe(0);
      expect(readFileSync(join(dir, "stdin.bin"))).toEqual(payload);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("exit 255 still maps to 69 and non-255 codes pass through", () => {
    const dir = mkdtempSync(join(tmpdir(), "blip-rc-"));
    try {
      copyFileSync(shim, join(dir, "imsg"));
      chmodSync(join(dir, "imsg"), 0o755);
      writeFileSync(join(dir, "bridge.conf"), `host=mac.example\nkey=${dir}/no-key\n`);
      const env = { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, BLIP_BRIDGE_CONF: join(dir, "bridge.conf") };
      writeFileSync(join(dir, "ssh"), "#!/bin/sh\nexit 255\n");
      chmodSync(join(dir, "ssh"), 0o755);
      const offline = spawnSync(join(dir, "imsg"), ["recent"], { encoding: "utf8", env });
      expect(offline.status).toBe(69);
      expect(offline.stderr).toContain("unreachable");
      writeFileSync(join(dir, "ssh"), "#!/bin/sh\nexit 2\n");
      chmodSync(join(dir, "ssh"), 0o755);
      const usage = spawnSync(join(dir, "imsg"), ["recent"], { encoding: "utf8", env });
      expect(usage.status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("SIGTERM to a hung one-shot shim terminates its ssh child instead of orphaning it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "blip-sig-"));
    let sshPid = 0;
    try {
      copyFileSync(shim, join(dir, "imsg"));
      chmodSync(join(dir, "imsg"), 0o755);
      // Fake ssh records its PID and blocks until terminated, mirroring a wedged Mac call.
      writeFileSync(
        join(dir, "ssh"),
        `#!/bin/sh\necho "$$" > "${dir}/ssh.pid"\nexec sleep 30\n`,
      );
      chmodSync(join(dir, "ssh"), 0o755);
      writeFileSync(join(dir, "bridge.conf"), `host=mac.example\nkey=${dir}/no-key\n`);

      const child = spawn(join(dir, "imsg"), ["recent", "150"], {
        env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, BLIP_BRIDGE_CONF: join(dir, "bridge.conf") },
      });
      const deadline = Date.now() + 3000;
      while (!existsSync(join(dir, "ssh.pid")) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(existsSync(join(dir, "ssh.pid"))).toBe(true);
      sshPid = Number(readFileSync(join(dir, "ssh.pid"), "utf8").trim());
      expect(sshPid).toBeGreaterThan(0);

      child.kill("SIGTERM");
      const signal = await new Promise<NodeJS.Signals | null>((resolve) => {
        child.once("exit", (_code, sig) => resolve(sig));
      });
      expect(signal).toBe("SIGTERM");

      // The fake ssh child must be gone too, never orphaned to init.
      const alive = () => {
        try { process.kill(sshPid, 0); return true; } catch { return false; }
      };
      const reapDeadline = Date.now() + 1000;
      while (alive() && Date.now() < reapDeadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(alive()).toBe(false);
    } finally {
      if (sshPid > 0) {
        try { process.kill(sshPid, "SIGKILL"); } catch { /* already gone */ }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
