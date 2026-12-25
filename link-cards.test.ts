import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { macCard, postUrl } from "./linkpreview";

const POST = "https://x.com/avabrooks/status/2134000000000000001";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(20)]).toString("base64");
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20)]).toString("base64");

/** A Mac that answers `reply`, writes down what it was asked, and nothing else. */
function mac(reply: string, code = 0, conf = "mac_link_cards=on\n") {
  const home = mkdtempSync(join(tmpdir(), "blip-card-"));
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "reply"), reply);
  mkdirSync(join(home, ".config", "blip"), { recursive: true });
  writeFileSync(join(home, ".config", "blip", "bridge.conf"), conf);
  writeFileSync(join(home, "bin", "link-card"), `#!/bin/sh\ncat > "${home}/asked"\nprintf %s "$#" > "${home}/args"\ncat "${home}/reply"\nexit ${code}\n`);
  chmodSync(join(home, "bin", "link-card"), 0o755);
  const run = (input: string) => {
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "linkpreview.ts"), "--stdin"], {
      stdin: Buffer.from(input), env: { ...process.env, HOME: home, XDG_CACHE_HOME: join(home, "cache") } });
    return JSON.parse(r.stdout.toString());
  };
  return { home, run, tool: join(home, "bin", "link-card"), asked: () => readFileSync(join(home, "asked"), "utf8"), done: () => rmSync(home, { recursive: true }) };
}

describe("a card made by the Mac", () => {
  test("a post is asked for without the sharer's additions, by stdin, and kept", () => {
    const m = mac(JSON.stringify({ ok: true, title: "Ava Brooks (@avabrooks)\n110 likes · 6 replies", summary: "Snow.", image: "", icon: PNG }));
    try {
      const card = m.run(`${POST}?a=secret`);
      expect(card).toMatchObject({ ok: true, title: "Ava Brooks (@avabrooks)\n110 likes · 6 replies", summary: "Snow.", icon: true, post: true });
      expect(m.asked()).toBe(POST);
      expect(readFileSync(join(m.home, "args"), "utf8")).toBe("0");
      expect(card.image).toEndWith(".png");
      const kept = join(m.home, "cache", "blip", "linkpreview");
      for (const f of readdirSync(kept)) {
        expect(statSync(join(kept, f)).mode & 0o777).toBe(0o600);
        expect(readFileSync(join(kept, f), "latin1")).not.toContain("secret");
      }
      writeFileSync(join(m.home, "reply"), "gone");
      expect(m.run(`${POST}?a=secret`)).toEqual(card);
    } finally { m.done(); }
  });
  test("the picture comes before the icon, and what is no picture is dropped", async () => {
    const m = mac(JSON.stringify({ ok: true, title: "T", summary: "", image: JPG, icon: PNG }));
    try {
      expect(await macCard(POST, m.tool)).toMatchObject({ ext: "jpg", icon: false, badge: Buffer.from(PNG, "base64") });
      writeFileSync(join(m.home, "reply"), JSON.stringify({ ok: true, title: "T\u202e", summary: "", image: "AAAA", icon: "" }));
      expect(await macCard(POST, m.tool)).toMatchObject({ title: "T", bytes: null, ext: "" });
    } finally { m.done(); }
  });
  test("a Mac without the tool, away, or saying no is no card", async () => {
    const m = mac('{"ok":true,"title":"T"}', 69);
    try {
      expect(await macCard(POST, m.tool)).toBeNull();
      expect(await macCard(POST, join(m.home, "bin", "none"))).toBeNull();
    } finally { m.done(); }
  });
  test("an address on this network is refused before the Mac is asked, also in the reader's own link", () => {
    const m = mac('{"ok":true,"title":"T"}');
    try {
      expect(m.run("http://192.168.1.1/\nmine").ok).toBe(false);
      expect(() => m.asked()).toThrow();
    } finally { m.done(); }
  });
  test("without mac_link_cards=on the Mac is not asked, not even for a link the reader sent", () => {
    for (const conf of ["", "mac_link_cards=off\n", "mac_link_cards=on\nlink_previews=off\n"]) {
      const m = mac('{"ok":true,"title":"T"}', 0, conf);
      try {
        // (an address nobody answers at, so nothing is fetched here either)
        m.run("https://blip-test.invalid/\nmine");
        expect(() => m.asked()).toThrow();
      } finally { m.done(); }
    }
  }, 60000);
  test("somebody else's link never reaches the Mac, unless it is a post", () => {
    expect(postUrl("https://x.com.evil.example/a/status/1")).toBe("");
    expect(postUrl(`${POST}?s=42`)).toBe(POST);
    const src = readFileSync(join(import.meta.dir, "linkpreview.ts"), "utf8");
    expect(src).toContain('macCardsEnabled() ? postUrl(u) || (mine ? u : "") : ""');
  });
});
