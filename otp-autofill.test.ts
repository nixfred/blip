import { test, expect } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Frames } from "./otp-autofill";

test("private-pipe frames survive partial reads and several messages per read", () => {
  const frames = new Frames(), received: unknown[] = [];
  const first = { type: "focus", label: "Código" };
  for (const byte of Buffer.from(JSON.stringify(first) + "\n"))
    frames.feed(Buffer.from([byte]), event => received.push(event));
  frames.feed(Buffer.from('{"type":"ready"}\n{"type":"hide"}\n'), event => received.push(event));
  expect(received).toEqual([first, { type: "ready" }, { type: "hide" }]);
});

test("oversized complete and unfinished frames refuse before reaching the handler", () => {
  for (const data of [Buffer.alloc(4097, 32), Buffer.from(" ".repeat(4097) + "\n")]) {
    const received: unknown[] = [];
    expect(() => new Frames().feed(data, event => received.push(event))).toThrow();
    expect(received).toEqual([]);
  }
  const frames = new Frames();
  frames.feed(Buffer.alloc(4096, 32), () => {});
  expect(() => frames.feed(Buffer.from(" "), () => {})).toThrow();
  expect(() => new Frames().feed(Buffer.from("invalid\n"), () => {})).toThrow();
});

test("exits promptly instead of hanging when python binary is missing (spawn error)", async () => {
  const modPath = new URL("./otp-autofill.ts", import.meta.url).pathname;
  const proc = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { runOtpAutofill } from ${JSON.stringify(modPath)}; runOtpAutofill("/nonexistent/blip-python3", "/nonexistent/otp-desktop.py");`,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  // Keep stdin open on purpose: if stop() fails to exit on spawn error,
  // process.stdin keeps the child alive forever.
  const code = await Promise.race([
    proc.exited,
    Bun.sleep(3000).then(() => "TIMEOUT" as const),
  ]);
  if (code === "TIMEOUT") {
    proc.kill("SIGKILL");
    await proc.exited;
  }
  expect(code).toBe(0);
});

test("exits promptly when otp-desktop.py script path is missing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blip-otp-missing-"));
  try {
    copyFileSync(new URL("./otp-autofill.ts", import.meta.url).pathname, join(dir, "otp-autofill.ts"));
    copyFileSync(new URL("./otp-policy.ts", import.meta.url).pathname, join(dir, "otp-policy.ts"));
    const proc = Bun.spawn([process.execPath, join(dir, "otp-autofill.ts")], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const code = await Promise.race([
      proc.exited,
      Bun.sleep(3000).then(() => "TIMEOUT" as const),
    ]);
    if (code === "TIMEOUT") {
      proc.kill("SIGKILL");
      await proc.exited;
    }
    expect(code).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
