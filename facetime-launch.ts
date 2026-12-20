#!/usr/bin/env bun
// Linux-side coordinator for FaceTime Web Links in Blip.
//
// Two modes (URLs and chat targets always travel on stdin, never argv):
//   bun facetime-launch.ts --open-stdin
//     Reads one FaceTime join URL from stdin and opens it in a standalone
//     Chromium/Brave --app window (focused on Hyprland), then exits. Works
//     even when facetime=off because it touches nothing on the Mac.
//
//   bun facetime-launch.ts --start
//     Reads one JSON object on stdin:
//       { chat, targetArgs, sendService?, binDir }
//     1. Calls `<binDir>/imsg-facetime create --yes` on the Mac.
//     2. Sends the official facetime.apple.com link into the thread via
//        `<binDir>/imsg-send ... --yes --text-stdin --keep-dashes`.
//     3. Opens the dedicated Chromium/Brave --app=<url> window on Linux.
//     4. Starts `<binDir>/imsg-facetime host --url-stdin --yes` so the Mac
//        silently joins cam-off/mic-muted, approves the Linux guest, and holds
//        the room alive until the Linux call window closes (or Blip sends
//        `leave\n` / SIGTERM).
//     Emits single-line JSON progress events on stdout for BarWidget.qml.

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { browserArgs, isFaceTimeUrl } from "./facetime-actions";
import { bridgeArgv } from "./source-id";

const BROWSER_CANDIDATES = [
  "chromium",
  "brave",
  "brave-browser",
  "google-chrome-stable",
  "google-chrome",
  "vivaldi",
  "microsoft-edge",
];

function emit(obj: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function fail(msg: string, code = 1): never {
  process.stderr.write(`facetime: ${msg}\n`);
  process.exit(code);
}

export function profileDir(env: Record<string, string | undefined> = process.env): string {
  const base = env.XDG_CACHE_HOME || join(env.HOME || homedir(), ".cache");
  return join(base, "blip", "facetime-browser");
}

export function pickBrowser(which: (name: string) => string | null = (n) => Bun.which(n)): string {
  for (const name of BROWSER_CANDIDATES) {
    const found = which(name);
    if (found) return name;
  }
  return "xdg-open";
}

async function readStdinAll(limit = 8192): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of Bun.stdin.stream()) {
    total += chunk.byteLength;
    if (total > limit) fail("stdin payload too large", 64);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readFirstLine(limit = 8192): Promise<{ first: string; rest: AsyncGenerator<string> }> {
  const decoder = new TextDecoder();
  let buf = "";
  const stream = Bun.stdin.stream();
  const reader = stream.getReader();

  let first = "";
  while (true) {
    const { value, done } = await reader.read();
    if (value) {
      buf += decoder.decode(value, { stream: true });
      if (buf.length > limit) fail("request line too large", 64);
      const nl = buf.indexOf("\n");
      if (nl >= 0) {
        first = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        break;
      }
    }
    if (done) {
      first = buf;
      buf = "";
      break;
    }
  }

  async function* rest(): AsyncGenerator<string> {
    while (true) {
      let nl = buf.indexOf("\n");
      while (nl >= 0) {
        yield buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        nl = buf.indexOf("\n");
      }
      const { value, done } = await reader.read();
      if (done) {
        if (buf.trim()) yield buf;
        return;
      }
      if (value) buf += decoder.decode(value, { stream: true });
    }
  }

  return { first, rest: rest() };
}

/** Focus the Blip FaceTime Chromium window on Hyprland (Omarchy sets
 *  focus_on_activate=false so newly spawned windows can open unfocused). */
function focusFaceTimeWindow(maxAttempts = 20): Promise<void> {
  const hyprctl = Bun.which("hyprctl");
  if (!hyprctl) return Promise.resolve();
  return (async () => {
    for (let i = 0; i < maxAttempts; i++) {
      await Bun.sleep(250);
      try {
        const p = Bun.spawn([hyprctl, "clients", "-j"], { stdout: "pipe", stderr: "ignore" });
        const out = await new Response(p.stdout).text();
        if ((await p.exited) !== 0) continue;
        const clients = JSON.parse(out) as { address?: string; class?: string; initialClass?: string; title?: string }[];
        const hit = clients.find((c) => {
          const cls = `${c.class || ""} ${c.initialClass || ""}`.toLowerCase();
          const title = String(c.title || "").toLowerCase();
          return cls.includes("blip-facetime") || cls.includes("facetime.apple.com") || title === "facetime";
        });
        if (hit?.address && /^0x[0-9a-fA-F]+$/.test(hit.address)) {
          const f = Bun.spawn([hyprctl, "dispatch", "focuswindow", `address:${hit.address}`], {
            stdout: "ignore",
            stderr: "ignore",
          });
          await f.exited;
          return;
        }
      } catch {
        // best-effort focus helper only
      }
    }
  })();
}

async function openOnly(): Promise<number> {
  const url = (await readStdinAll(2048)).trim();
  if (!isFaceTimeUrl(url)) fail("expected a valid https://facetime.apple.com/join#... URL", 64);
  const browser = pickBrowser();
  const prof = profileDir();
  if (browser !== "xdg-open") mkdirSync(prof, { recursive: true, mode: 0o700 });
  const args = browserArgs(browser, url, prof);
  const child = Bun.spawn([browser, ...args], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
  child.unref();
  await Promise.race([focusFaceTimeWindow(16), Bun.sleep(4500)]);
  return 0;
}

interface StartRequest {
  chat: string;
  targetArgs: string[];
  sendService?: string;
  binDir: string;
}

function validateTargetArgs(args: unknown): string[] {
  if (!Array.isArray(args) || args.length < 2 || args.length > 4) {
    fail("invalid targetArgs", 64);
  }
  const out = args.map((x) => String(x));
  if (out[0] !== "--to" && out[0] !== "--chat-id") fail("targetArgs must start with --to or --chat-id", 64);
  if (!out[1] || out[1].startsWith("-") || /[\r\n\x00]/.test(out[1])) fail("invalid recipient target", 64);
  if (out.length === 4 && (out[2] !== "--service" || !/^(iMessage|SMS|RCS)$/i.test(out[3]))) {
    fail("invalid --service argument", 64);
  }
  if (out.length === 3) fail("malformed targetArgs", 64);
  return out;
}

async function runStart(): Promise<number> {
  const { first, rest } = await readFirstLine(8192);
  let req: StartRequest;
  try {
    req = JSON.parse(first) as StartRequest;
  } catch {
    fail("expected JSON start request on stdin", 64);
  }
  const chat = String(req?.chat || "").trim();
  const binDir = String(req?.binDir || "").trim();
  if (!chat || !binDir || !/^\/[A-Za-z0-9._\/-]+$/.test(binDir) || /(^|\/)\.\.(\/|$)/.test(binDir)) {
    fail("missing chat or valid absolute binDir", 64);
  }
  const targetArgs = validateTargetArgs(req.targetArgs);

  let ending = false;
  let createProc: ReturnType<typeof Bun.spawn> | null = null;
  let sendProc: ReturnType<typeof Bun.spawn> | null = null;
  let browserProc: ReturnType<typeof Bun.spawn> | null = null;
  let hostProc: ReturnType<typeof Bun.spawn> | null = null;
  let killTimer: ReturnType<typeof setTimeout> | null = null;

  const stopAll = async (killBrowser: boolean) => {
    if (ending) return;
    ending = true;
    emit({ event: "ending" });
    if (createProc) {
      try { createProc.kill(); } catch {}
    }
    if (sendProc) {
      try { sendProc.kill(); } catch {}
    }
    if (hostProc) {
      try {
        hostProc.stdin?.write(JSON.stringify({ cmd: "leave" }) + "\n");
        hostProc.stdin?.end();
      } catch {
        // already closed
      }
      if (!killTimer) {
        const hp = hostProc;
        killTimer = setTimeout(() => {
          try { hp.kill("SIGTERM"); } catch {}
          setTimeout(() => { try { hp.kill("SIGKILL"); } catch {} }, 3000);
        }, 10000);
      }
    }
    if (killBrowser && browserProc) {
      try {
        browserProc.kill();
      } catch {
        // already exited
      }
    }
  };

  process.on("SIGTERM", () => { void stopAll(true); });
  process.on("SIGINT", () => { void stopAll(true); });
  process.on("SIGHUP", () => { void stopAll(true); });

  // Watch parent stdin immediately for explicit "leave" OR parent death (EOF).
  const controlTask = (async () => {
    try {
      for await (const line of rest) {
        const trimmed = line.trim().toLowerCase();
        if (trimmed === "leave" || trimmed === "stop" || trimmed.includes('"leave"')) {
          await stopAll(true);
          return;
        }
      }
      // Parent closed stdin (shell/widget exited): clean up host + browser.
      await stopAll(true);
    } catch {
      await stopAll(true);
    }
  })();

  // 1. Create the official FaceTime link on the Mac.
  emit({ event: "creating" });
  const createCmd = bridgeArgv(chat, "imsg-facetime", binDir).concat(["create", "--yes"]);
  createProc = Bun.spawn(createCmd, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const [createOut, createErr, createCode] = await Promise.all([
    new Response(createProc.stdout).text(),
    new Response(createProc.stderr).text(),
    createProc.exited,
  ]);
  createProc = null;
  if (ending) {
    emit({ event: "ended" });
    return 0;
  }
  if (createCode !== 0) {
    if (createErr.trim()) process.stderr.write(createErr);
    return createCode;
  }
  let url = "";
  try {
    const parsed = JSON.parse(createOut.trim().split("\n").pop() || "{}");
    url = String(parsed.url || "");
  } catch {
    url = "";
  }
  if (!isFaceTimeUrl(url)) {
    fail("Mac did not return a valid FaceTime link", 75);
  }
  if (ending) {
    emit({ event: "ended" });
    return 0;
  }

  // 2. Start the silent Mac host BEFORE sending the link so the room is anchored
  //    and ready to approve the moment anyone clicks Join (and a failed host never
  //    sends a dead link to the recipient).
  emit({ event: "hosting" });
  const hostCmd = bridgeArgv(chat, "imsg-facetime", binDir).concat(["host", "--url-stdin", "--yes"]);
  hostProc = Bun.spawn(hostCmd, { stdout: "pipe", stderr: "pipe", stdin: "pipe" });
  hostProc.stdin.write(JSON.stringify({ url, approveLimit: 1, approveSeconds: 90 }) + "\n");
  hostProc.stdin.flush();

  let hostErrText = "";
  let resolveJoined: (() => void) | null = null;
  const hostJoined = new Promise<void>((res) => { resolveJoined = res; });

  const hostStdoutTask = (async () => {
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of hostProc!.stdout as ReadableStream<Uint8Array>) {
      buf += decoder.decode(chunk, { stream: true });
      let nl = buf.indexOf("\n");
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) {
          try {
            const ev = JSON.parse(line);
            if (ev && typeof ev.event === "string") {
              if (ev.event === "joined" && resolveJoined) {
                resolveJoined();
                resolveJoined = null;
              }
              emit({ event: ev.event });
            }
          } catch {
            // ignore non-JSON noise
          }
        }
        nl = buf.indexOf("\n");
      }
    }
  })();

  const hostStderrTask = (async () => {
    hostErrText = await new Response(hostProc!.stderr as ReadableStream<Uint8Array>).text();
  })();

  if (ending) {
    try {
      hostProc.stdin.write(JSON.stringify({ cmd: "leave" }) + "\n");
      hostProc.stdin.end();
    } catch {}
    emit({ event: "ended" });
    return 0;
  }

  const joinOrExit = await Promise.race([
    hostJoined.then(() => ({ kind: "joined" as const })),
    hostProc.exited.then((code) => ({ kind: "exited" as const, code })),
  ]);
  if (joinOrExit.kind === "exited") {
    await Promise.allSettled([hostStdoutTask, hostStderrTask]);
    if (ending) {
      emit({ event: "ended" });
      return 0;
    }
    if (hostErrText.trim()) process.stderr.write(hostErrText);
    return joinOrExit.code || 75;
  }

  // 3. Send the FaceTime link into the active conversation via imsg-send (--text-stdin).
  emit({ event: "sending" });
  const sendCmd = bridgeArgv(chat, "imsg-send", binDir)
    .concat(targetArgs)
    .concat(["--yes", "--text-stdin", "--text-stdin-bytes", String(Buffer.byteLength(url)), "--keep-dashes"]);
  sendProc = Bun.spawn(sendCmd, { stdout: "pipe", stderr: "pipe", stdin: "pipe" });
  sendProc.stdin.write(url);
  sendProc.stdin.end();
  const [, sendErr, sendCode] = await Promise.all([
    new Response(sendProc.stdout).text(),
    new Response(sendProc.stderr).text(),
    sendProc.exited,
  ]);
  sendProc = null;
  if (ending) {
    await stopAll(false);
    await Promise.race([hostProc.exited, Bun.sleep(5000)]);
    emit({ event: "ended" });
    return 0;
  }
  if (sendCode !== 0) {
    await stopAll(false);
    await Promise.race([hostProc.exited, Bun.sleep(5000)]);
    if (sendErr.trim()) process.stderr.write(sendErr);
    else process.stderr.write(`imsg-send: could not send FaceTime link (exit ${sendCode})\n`);
    return sendCode;
  }

  // 4. Open the standalone Chromium/Brave --app window on Linux.
  emit({ event: "opening" });
  const browser = pickBrowser();
  const prof = profileDir();
  if (browser !== "xdg-open") mkdirSync(prof, { recursive: true, mode: 0o700 });
  const bArgs = browserArgs(browser, url, prof);
  const browserStartedAt = Date.now();
  browserProc = Bun.spawn([browser, ...bArgs], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
  void focusFaceTimeWindow();

  // Wait for EITHER the dedicated Linux call window to close OR the Mac host to exit.
  // If Chromium hands off to an already-running browser instance it exits 0 in <2 s;
  // treat that fast hand-off as untracked so we don't immediately tear down the call.
  const trackedBrowser = browser !== "xdg-open";
  const browserClosed = trackedBrowser
    ? browserProc.exited.then((code) => {
        if (code === 0 && Date.now() - browserStartedAt < 2000) {
          return new Promise<never>(() => {}); // fast hand-off to existing Chromium profile
        }
        return { who: "browser" as const, code };
      })
    : new Promise<never>(() => {});

  const firstDone = await Promise.race([
    browserClosed,
    hostProc.exited.then((code) => ({ who: "host" as const, code })),
  ]);

  if (firstDone.who === "browser") {
    const wasEnding = ending;
    await stopAll(false);
    // Give the Mac up to 10 s to press leaveButton cleanly.
    const hostDone = await Promise.race([
      hostProc.exited,
      Bun.sleep(10000).then(() => -1),
    ]);
    if (hostDone === -1) {
      try { hostProc.kill("SIGTERM"); } catch {}
      await Promise.race([hostProc.exited, Bun.sleep(3000)]);
      try { hostProc.kill("SIGKILL"); } catch {}
    }
    if (killTimer) clearTimeout(killTimer);
    await Promise.allSettled([hostStdoutTask, hostStderrTask]);
    if (firstDone.code !== 0 && !wasEnding) {
      process.stderr.write(`facetime: browser exited with code ${firstDone.code}\n`);
      return firstDone.code;
    }
    emit({ event: "ended" });
    return 0;
  }

  // Mac host exited first (either an error or FaceTime closed on the Mac).
  if (killTimer) clearTimeout(killTimer);
  await Promise.allSettled([hostStdoutTask, hostStderrTask]);
  if (firstDone.code !== 0 && !ending) {
    try { browserProc.kill(); } catch {}
    if (hostErrText.trim()) process.stderr.write(hostErrText);
    return firstDone.code;
  }
  await Promise.race([browserProc.exited, Bun.sleep(1000)]);
  emit({ event: "ended" });
  return 0;
}

if (import.meta.main) {
  (async () => {
    const mode = process.argv[2];
    if (mode === "--open-stdin") {
      process.exit(await openOnly());
    } else if (mode === "--start") {
      process.exit(await runStart());
    } else {
      fail("usage: facetime-launch.ts --open-stdin | --start", 64);
    }
  })();
}
