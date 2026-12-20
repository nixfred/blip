import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  browserArgs, canStartFaceTime, FACETIME_NOT_STARTED, facetimeFailure,
  facetimeOn, facetimeStatusLabel, isFaceTimeUrl,
} from "./facetime-actions";
import { pickBrowser, profileDir } from "./facetime-launch";

const SAMPLE_URL = "https://facetime.apple.com/join#v=1&p=abc123_XYZ-456&k=789";

describe("blip-shim: facetime=on gates imsg-facetime", () => {
  const shim = new URL("./bridge/linux/blip-shim", import.meta.url).pathname;

  function run(tool: string, conf: string, args: string[] = ["create"]) {
    const dir = mkdtempSync(join(tmpdir(), "blip-facetime-"));
    copyFileSync(shim, join(dir, tool));
    chmodSync(join(dir, tool), 0o755);
    writeFileSync(join(dir, "ssh"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${dir}/ssh.log"\n`);
    chmodSync(join(dir, "ssh"), 0o755);
    writeFileSync(join(dir, "bridge.conf"), `host=mac.example\nkey=${dir}/no-key\n${conf}`);
    const r = spawnSync(join(dir, tool), args, {
      encoding: "utf8",
      env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, BLIP_BRIDGE_CONF: join(dir, "bridge.conf") },
    });
    const log = existsSync(join(dir, "ssh.log")) ? readFileSync(join(dir, "ssh.log"), "utf8") : "";
    rmSync(dir, { recursive: true, force: true });
    return { code: r.status, err: r.stderr, log };
  }

  test("off by default and independent of tapbacks/replies", () => {
    for (const conf of ["", "facetime=off\n", "tapbacks=on\n", "replies=on\n", "facetime=maybe\n"]) {
      const r = run("imsg-facetime", conf);
      expect(r.code).toBe(78);
      expect(r.err).toContain("facetime=on");
      expect(r.log).toBe("");
    }
  });

  test("facetime=on passes through and matches facetimeOn() parser", () => {
    for (const conf of [
      "facetime=on\n", "facetime = 'YES' # comment\n", "facetime=1\n",
      "facetime=on\nfacetime=off\n", "facetime=off\nfacetime=true\n",
      "# facetime=on\n", "facetime=onward\n", "face time=on\n",
    ]) {
      expect({ conf, on: run("imsg-facetime", conf).code === 0 }).toEqual({ conf, on: facetimeOn(conf) });
    }
  });

  test("host subcommand disables ControlMaster mux so EOF/signals reach Mac immediately", () => {
    const hostRun = run("imsg-facetime", "facetime=on\n", ["host", "--url-stdin", "--yes"]);
    expect(hostRun.code).toBe(0);
    expect(hostRun.log).toContain("ControlMaster=no");
    expect(hostRun.log).toContain("ControlPath=none");
    const createRun = run("imsg-facetime", "facetime=on\n", ["create", "--yes"]);
    expect(createRun.code).toBe(0);
    expect(createRun.log).not.toContain("ControlMaster=no");
  });

  test("dispatch, Mac install.sh, and blip-setup all register imsg-facetime", () => {
    const dispatch = readFileSync(new URL("./bridge/mac/blip-dispatch", import.meta.url), "utf8");
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"imsg-facetime"/);
    const install = readFileSync(new URL("./bridge/mac/install.sh", import.meta.url), "utf8");
    expect(install).toMatch(/for t in [^;]*\bimsg-facetime\b/);
    const setup = readFileSync(new URL("./scripts/blip-setup", import.meta.url), "utf8");
    expect(setup).toMatch(/for t in [^;]*\bimsg-facetime\b/);
  });
});

describe("facetime-actions: URL validation, browser args, and errors", () => {
  test("accepts official facetime.apple.com join links and rejects everything else", () => {
    expect(isFaceTimeUrl(SAMPLE_URL)).toBe(true);
    for (const bad of [
      "",
      "http://facetime.apple.com/join#v=1&p=abc",
      "https://facetime.apple.com/",
      "https://facetime.apple.com/join",
      "https://facetime.apple.com/join#",
      "https://evil.example/join#v=1&p=abc",
      "https://facetime.apple.com.evil.example/join#v=1&p=abc",
      "https://facetime.apple.com/join#v=1&p=abc;rm -rf /",
      "https://facetime.apple.com/join#v=1&p=abc\nfoo",
      "https://facetime.apple.com/join#" + "a".repeat(500),
    ]) {
      expect(isFaceTimeUrl(bad)).toBe(false);
    }
  });

  test("canStartFaceTime allows online sendable DMs and groups", () => {
    expect(canStartFaceTime({ chat: "+15551234567" }, true, true)).toBe(true);
    expect(canStartFaceTime({ chat: "chat900", guid: "any;+;chat900" }, true, true)).toBe(true);
    expect(canStartFaceTime({ chat: "chat900" }, true, false)).toBe(false);
    expect(canStartFaceTime({ chat: "+15551234567" }, false, true)).toBe(false);
    expect(canStartFaceTime(null, true, true)).toBe(false);
    expect(canStartFaceTime({ chat: "  " }, true, true)).toBe(false);
  });

  test("browserArgs builds dedicated app-window flags for Chromium-family browsers", () => {
    expect(browserArgs("chromium", SAMPLE_URL, "/tmp/prof")).toEqual([
      "--app=" + SAMPLE_URL,
      "--user-data-dir=/tmp/prof",
      "--class=blip-facetime",
      "--no-first-run",
      "--no-default-browser-check",
    ]);
    expect(browserArgs("/usr/bin/brave", SAMPLE_URL, "/tmp/prof")[0]).toBe("--app=" + SAMPLE_URL);
    expect(browserArgs("xdg-open", SAMPLE_URL, "/tmp/prof")).toEqual([SAMPLE_URL]);
    expect(browserArgs("chromium", "https://example.com", "/tmp/prof")).toEqual([]);
  });

  test("facetimeFailure distinguishes Mac transport unreachable from tool errors", () => {
    expect(facetimeFailure(255, "ssh: connect")).toBe("facetime: Mac unreachable");
    expect(facetimeFailure(69, "imsg-facetime: you@your-mac unreachable — the iMessage bridge is offline.\n"))
      .toBe("facetime: Mac unreachable");
    expect(facetimeFailure(69, "imsg-facetime: the Mac's screen is locked\n"))
      .toBe("facetime: the Mac's screen is locked");
    expect(facetimeFailure(75, "imsg-facetime: FaceTime 'Create Link' button did not appear\n"))
      .toBe("facetime: FaceTime 'Create Link' button did not appear");
    expect(facetimeFailure(1, "imsg-send: AppleEvent timed out\n"))
      .toBe("facetime: AppleEvent timed out");
    expect(FACETIME_NOT_STARTED.startsWith("facetime: ")).toBe(true);
  });

  test("deployed FaceTimeActions.mjs bundle matches facetime-actions.ts", async () => {
    const runtime = await import("./FaceTimeActions.mjs");
    expect(runtime.facetimeOn("facetime=on\n")).toBe(true);
    expect(runtime.facetimeOn("facetime=on\nfacetime=off\n")).toBe(false);
    expect(runtime.isFaceTimeUrl(SAMPLE_URL)).toBe(true);
    expect(runtime.isFaceTimeUrl("https://example.com")).toBe(false);
    expect(runtime.canStartFaceTime({ chat: "chat900" }, true, true)).toBe(true);
    expect(runtime.facetimeStatusLabel("approved")).toBe(facetimeStatusLabel("approved"));
    expect(runtime.facetimeFailure(69, "imsg-facetime: locked\n")).toBe("facetime: locked");
    expect(runtime.FACETIME_NOT_STARTED).toBe(FACETIME_NOT_STARTED);
  });

  test("launcher browser selection and profile dir helpers", () => {
    expect(pickBrowser((n) => (n === "brave" ? "/usr/bin/brave" : null))).toBe("brave");
    expect(pickBrowser(() => null)).toBe("xdg-open");
    expect(profileDir({ XDG_CACHE_HOME: "/tmp/c", HOME: "/home/u" })).toBe("/tmp/c/blip/facetime-browser");
    expect(profileDir({ HOME: "/home/u" })).toBe("/home/u/.cache/blip/facetime-browser");
  });
});

describe("QML wiring: FaceTime button, banner, and incoming link handler", () => {
  const widget = readFileSync(new URL("./BarWidget.qml", import.meta.url), "utf8");
  const view = readFileSync(new URL("./BlipView.qml", import.meta.url), "utf8");

  test("BarWidget reads facetime=on, owns facetimeProc, and exposes status", () => {
    expect(widget).toContain('import "FaceTimeActions.mjs" as FaceTimeActions');
    expect(widget).toContain("property bool facetime: false");
    expect(widget).toContain("root.facetime = FaceTimeActions.facetimeOn(t)");
    expect(widget).toContain("root.facetime = false;");
    expect(widget).toContain('+ (root.facetime ? " facetime=on" : "")');
    expect(widget).toContain("id: facetimeProc");
    expect(widget).toContain("function startFaceTime(chat, targetArgs)");
    expect(widget).toContain("function stopFaceTime()");
    expect(widget).toContain("function openFaceTimeLink(url)");
  });

  test("BlipView wires header button, active banner, and incoming facetime.apple.com links", () => {
    expect(view).toContain('import "FaceTimeActions.mjs" as FaceTimeActions');
    expect(view).toContain('objectName: "blipFaceTimeButton"');
    expect(view).toContain('objectName: "blipFaceTimeBanner"');
    expect(view).toContain("if (FaceTimeActions.isFaceTimeUrl(u) && hostWidget && hostWidget.openFaceTimeLink(u)) return");
    expect(existsSync(new URL("./icons/facetime.svg", import.meta.url))).toBe(true);
    expect(existsSync(new URL("./icons/facetime-active.svg", import.meta.url))).toBe(true);
    // Older Omarchy shells omit PanelActionButton.iconSource; keep BlipView portable.
    expect(view).not.toContain("iconSource:");
  });
});

describe("facetime-launch --start: browser exit handling", () => {
  const launcher = new URL("./facetime-launch.ts", import.meta.url).pathname;

  function makeFakeEnv(browserScript: string) {
    const dir = mkdtempSync(join(tmpdir(), "blip-ft-launch-"));
    const writeExe = (name: string, content: string) => {
      const p = join(dir, name);
      writeFileSync(p, content);
      chmodSync(p, 0o755);
    };
    writeExe(
      "imsg-facetime",
      `#!/bin/sh
if [ "$1" = "create" ]; then
  printf '{"url":"%s"}\\n' '${SAMPLE_URL}'
  exit 0
fi
if [ "$1" = "host" ]; then
  IFS= read -r _url_line || true
  printf '{"event":"joined"}\\n'
  while IFS= read -r line; do
    case "$line" in
      *leave*) exit 0 ;;
    esac
  done
  exit 0
fi
exit 1
`,
    );
    writeExe("imsg-send", "#!/bin/sh\ncat >/dev/null\nexit 0\n");
    writeExe("chromium", browserScript);
    return dir;
  }

  test("reports non-zero browser crash on stderr and exits non-zero", async () => {
    const dir = makeFakeEnv("#!/bin/sh\nexit 42\n");
    try {
      const proc = Bun.spawn([process.execPath, launcher, "--start"], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PATH: `${dir}:/usr/bin:/bin`,
          HOME: dir,
          XDG_CACHE_HOME: join(dir, "cache"),
        },
      });
      proc.stdin.write(
        JSON.stringify({
          chat: "+15551234567",
          targetArgs: ["--to", "+15551234567"],
          binDir: dir,
        }) + "\n",
      );
      proc.stdin.flush();
      // Keep stdin open so EOF does not trigger an intentional leave.
      const code = await Promise.race([
        proc.exited,
        Bun.sleep(5000).then(() => -999),
      ]);
      try { proc.stdin.end(); } catch {}
      if (code === -999) {
        proc.kill("SIGKILL");
        await proc.exited;
      }
      const stderr = await new Response(proc.stderr).text();
      expect(code).toBe(42);
      expect(stderr).toContain("facetime: browser exited with code 42");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("intentional leave suppresses browser non-zero exit error and exits 0", async () => {
    const dir = makeFakeEnv("#!/bin/sh\nsleep 30\n");
    try {
      const proc = Bun.spawn([process.execPath, launcher, "--start"], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PATH: `${dir}:/usr/bin:/bin`,
          HOME: dir,
          XDG_CACHE_HOME: join(dir, "cache"),
        },
      });
      proc.stdin.write(
        JSON.stringify({
          chat: "+15551234567",
          targetArgs: ["--to", "+15551234567"],
          binDir: dir,
        }) + "\n",
      );
      proc.stdin.flush();

      // Wait until the browser is opened, then send an intentional leave.
      const decoder = new TextDecoder();
      let stdoutText = "";
      const reader = proc.stdout.getReader();
      let sentLeave = false;
      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          stdoutText += decoder.decode(value, { stream: true });
          if (!sentLeave && stdoutText.includes('"event":"opening"')) {
            sentLeave = true;
            proc.stdin.write("leave\n");
            proc.stdin.flush();
          }
        }
        if (done) break;
      }
      const code = await Promise.race([
        proc.exited,
        Bun.sleep(5000).then(() => -999),
      ]);
      try { proc.stdin.end(); } catch {}
      const stderr = await new Response(proc.stderr).text();
      expect(code).toBe(0);
      expect(stderr).not.toContain("browser exited with code");
      expect(stdoutText).toContain('"event":"ended"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
