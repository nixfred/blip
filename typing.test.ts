import { describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  applyTypingEvent,
  clearChatTyping,
  hasAnyTyping,
  isChatTyping,
  MAX_TYPING_CHATS,
  parseTypingLine,
  pruneExpiredTyping,
  TYPING_TTL_MS,
  typingOn,
} from "./typing-state";

describe("typing-state pure logic", () => {
  test("typing= is off by default and follows last-line-wins like blip-shim", () => {
    expect(typingOn("")).toBe(false);
    expect(typingOn("tapbacks=on\nfacetime=on\nunsend=on\n")).toBe(false);
    expect(typingOn("# typing=on\n")).toBe(false);
    expect(typingOn("typing=on")).toBe(true);
    expect(typingOn("typing = 'YES' # enabled\n")).toBe(true);
    expect(typingOn('typing="1"\n')).toBe(true);
    expect(typingOn("typing=on\ntyping=off\n")).toBe(false);
  });

  test("parseTypingLine accepts ready, hb, and bounded typing chat lists", () => {
    expect(parseTypingLine('{"type":"ready"}')).toEqual({ type: "ready" });
    expect(parseTypingLine('{"type":"hb"}')).toEqual({ type: "hb" });
    expect(parseTypingLine('{"type":"typing","chats":["+15551234567","chat99","+15551234567"]}')).toEqual({
      type: "typing",
      chats: ["+15551234567", "chat99"],
    });
    expect(parseTypingLine('{"type":"typing","chats":[]}')).toEqual({ type: "typing", chats: [] });
    // Rejects malformed, oversized, unknown, or control-character chat ids
    expect(parseTypingLine("")).toBeNull();
    expect(parseTypingLine("not json")).toBeNull();
    expect(parseTypingLine('{"type":"unknown"}')).toBeNull();
    expect(parseTypingLine("{" + " ".repeat(5000) + "}")).toBeNull();
    expect(parseTypingLine('{"type":"typing","chats":["ok","bad\\nline",""]}')).toEqual({
      type: "typing",
      chats: ["ok"],
    });
    const many = Array.from({ length: 30 }, (_, i) => `+1555000${String(i).padStart(4, "0")}`);
    const parsed = parseTypingLine(JSON.stringify({ type: "typing", chats: many }));
    expect(parsed && parsed.type === "typing" ? parsed.chats.length : 0).toBe(MAX_TYPING_CHATS);
  });

  test("apply, query (with aliases), clear on message arrival, and TTL prune", () => {
    const t0 = 1_000_000;
    const s1 = applyTypingEvent({}, { type: "typing", chats: ["+15551234567"] }, t0);
    expect(isChatTyping(s1, "+15551234567", t0 + 1000)).toBe(true);
    expect(isChatTyping(s1, "alias@example.com", t0 + 1000, ["+15551234567"])).toBe(true);
    expect(isChatTyping(s1, "+15559999999", t0 + 1000)).toBe(false);
    expect(hasAnyTyping(s1, t0 + 1000)).toBe(true);

    // Clearing when real message lands returns new state; clearing absent chat returns same ref
    expect(clearChatTyping(s1, "+15559999999")).toBe(s1);
    const sCleared = clearChatTyping(s1, "alias@example.com", ["+15551234567"]);
    expect(hasAnyTyping(sCleared, t0 + 1000)).toBe(false);

    // Prune returns same reference before expiry, drops cleanly after TTL
    expect(pruneExpiredTyping(s1, t0 + 1000)).toBe(s1);
    const sExpired = pruneExpiredTyping(s1, t0 + TYPING_TTL_MS + 1);
    expect(hasAnyTyping(sExpired, t0 + TYPING_TTL_MS + 1)).toBe(false);
    expect(Object.keys(sExpired)).toEqual([]);

    // Empty typing event clears immediately
    const sEmpty = applyTypingEvent(s1, { type: "typing", chats: [] }, t0 + 2000);
    expect(Object.keys(sEmpty)).toEqual([]);
  });

  test("the deployed QML bundle TypingState.mjs agrees with typing-state.ts", async () => {
    const src = readFileSync(new URL("./TypingState.mjs", import.meta.url), "utf8");
    expect(src).not.toMatch(/\bcatch\s*\{/);
    const runtime = await import("./TypingState.mjs");
    expect(runtime.typingOn("typing=on")).toBe(true);
    expect(runtime.typingOn("tapbacks=on")).toBe(false);
    expect(runtime.parseTypingLine('{"type":"typing","chats":["+15551234567"]}')).toEqual({
      type: "typing",
      chats: ["+15551234567"],
    });
    const s = runtime.applyTypingEvent({}, { type: "typing", chats: ["+15551234567"] }, 1000);
    expect(runtime.isChatTyping(s, "+15551234567", 2000)).toBe(true);
    expect(runtime.hasAnyTyping(s, 2000)).toBe(true);
  });
});

describe("blip-shim: typing=on gates imsg-typing and disables ControlMaster for streaming", () => {
  function runShim(conf: string, args: string[] = []) {
    const dir = mkdtempSync(join(tmpdir(), "blip-typing-shim-"));
    try {
      const bin = join(dir, "bin");
      const confFile = join(dir, "bridge.conf");
      const logFile = join(dir, "ssh.log");
      spawnSync("mkdir", ["-p", bin]);
      copyFileSync(new URL("./bridge/linux/blip-shim", import.meta.url), join(bin, "imsg-typing"));
      chmodSync(join(bin, "imsg-typing"), 0o755);
      // Fake ssh recording full argv
      writeFileSync(
        join(bin, "ssh"),
        `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${logFile}"\n`,
        { mode: 0o755 },
      );
      writeFileSync(confFile, `host=you@your-mac\nkey=${dir}/no-such-key\n${conf}`);
      const r = spawnSync(join(bin, "imsg-typing"), args, {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BLIP_BRIDGE_CONF: confFile },
        encoding: "utf8",
      });
      const log = (() => {
        try { return readFileSync(logFile, "utf8"); } catch { return ""; }
      })();
      return { code: r.status ?? -1, err: r.stderr, log };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("refuses imsg-typing with exit 78 unless typing=on", () => {
    for (const conf of ["", "typing=off\n", "tapbacks=on\n", "facetime=on\n"]) {
      const r = runShim(conf);
      expect(r.code).toBe(78);
      expect(r.err).toContain("typing=on");
      expect(r.log).toBe("");
    }
  });

  test("streaming imsg-typing uses ControlMaster=no and ControlPath=none; --once keeps warm mux", () => {
    const stream = runShim("typing=on\n");
    expect(stream.code).toBe(0);
    expect(stream.log).toContain("ControlMaster=no");
    expect(stream.log).toContain("ControlPath=none");
    expect(stream.log).toContain("imsg-typing");

    const once = runShim("typing=on\n", ["--once"]);
    expect(once.code).toBe(0);
    expect(once.log).not.toContain("ControlMaster=no");
    expect(once.log).toContain("imsg-typing");
  });

  test("Mac dispatch, installer, and blip-setup all register imsg-typing", () => {
    const dispatch = readFileSync(new URL("./bridge/mac/blip-dispatch", import.meta.url), "utf8");
    const install = readFileSync(new URL("./bridge/mac/install.sh", import.meta.url), "utf8");
    const setup = readFileSync(new URL("./scripts/blip-setup", import.meta.url), "utf8");
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"imsg-typing"/);
    expect(install).toMatch(/for t in [^;]*\bimsg-typing\b/);
    expect(setup).toMatch(/for t in [^;]*\bimsg-typing\b/);
  });
});

describe("QML wiring: incoming typing indicator", () => {
  test("BarWidget supervises typingProc under typing=on and BlipView renders typing bubble & sidebar", () => {
    const widget = readFileSync(new URL("./BarWidget.qml", import.meta.url), "utf8");
    const view = readFileSync(new URL("./BlipView.qml", import.meta.url), "utf8");
    expect(widget).toContain('import "TypingState.mjs" as TypingState');
    expect(widget).toContain("property bool typing: false");
    expect(widget).toContain("property var typingState: ({})");
    expect(widget).toContain("root.typing = TypingState.typingOn(t)");
    expect(widget).toContain("root.typing = false;");
    expect(widget).toContain('id: typingProc');
    expect(widget).toContain('root.binDir + "/imsg-typing"');
    expect(widget).toContain('root.typing ? " typing=on" : ""');
    expect(view).toContain('import "TypingState.mjs" as TypingState');
    expect(view).toContain("id: typingBubbleRow");
    expect(view).toContain("Layout.preferredWidth: typingDotsRow.implicitWidth + Style.space(24)");
    expect(view).toContain("Layout.preferredHeight: Style.space(32)");
    expect(view).toContain("root.activeChatTyping");
    expect(view).toContain("root.isChatTyping(");
  });
});
