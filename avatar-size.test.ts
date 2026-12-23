import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AVATAR_SIZE_STEP,
  DEFAULT_AVATAR_SIZE,
  MAX_AVATAR_SIZE,
  MIN_AVATAR_SIZE,
  avatarSizes,
  clampAvatarSize,
  parseAvatarSize,
  updateAvatarSizeConf,
} from "./avatar-size.ts";
import { writeAvatarSizeConf } from "./avatar-size-store.ts";
import * as Mjs from "./AvatarSize.mjs";

describe("avatar-size", () => {
  test("clamps values into 32..88 with default 56", () => {
    expect(DEFAULT_AVATAR_SIZE).toBe(56);
    expect(MIN_AVATAR_SIZE).toBe(32);
    expect(MAX_AVATAR_SIZE).toBe(88);
    expect(AVATAR_SIZE_STEP).toBe(4);
    expect(clampAvatarSize(undefined)).toBe(56);
    expect(clampAvatarSize("")).toBe(56);
    expect(clampAvatarSize("abc")).toBe(56);
    expect(clampAvatarSize(0)).toBe(56);
    expect(clampAvatarSize(-10)).toBe(56);
    expect(clampAvatarSize(12)).toBe(32);
    expect(clampAvatarSize(48)).toBe(48);
    expect(clampAvatarSize(55.6)).toBe(56);
    expect(clampAvatarSize(120)).toBe(88);
  });

  test("parses avatar_size from bridge.conf (comments, quotes, last line wins)", () => {
    expect(parseAvatarSize("")).toBe(56);
    expect(parseAvatarSize("# avatar_size=40\nhost=you@your-mac\n")).toBe(56);
    expect(parseAvatarSize("avatar_size=44\n")).toBe(44);
    expect(parseAvatarSize('avatar_size = "72" # custom\n')).toBe(72);
    expect(parseAvatarSize("avatar_size=40\navatar_size=64\n")).toBe(64);
    expect(parseAvatarSize("avatar_size=999\n")).toBe(88);
    expect(parseAvatarSize("avatar_size=10\n")).toBe(32);
    expect(parseAvatarSize("avatar_size=big\n")).toBe(56);
  });

  test("scales row and sender sizes proportionally from pin size", () => {
    expect(avatarSizes(56)).toEqual({ pin: 56, row: 36, sender: 28 });
    expect(avatarSizes(32)).toEqual({ pin: 32, row: 28, sender: 22 });
    expect(avatarSizes(88)).toEqual({ pin: 88, row: 44, sender: 28 });
  });

  test("MJS mirror matches TS behavior", () => {
    for (const v of [undefined, "", 10, 32, 48, 56, 72, 88, 120]) {
      expect(Mjs.clampAvatarSize(v)).toBe(clampAvatarSize(v));
      expect(Mjs.avatarSizes(v)).toEqual(avatarSizes(v));
    }
    for (const conf of ["", "avatar_size=48\n", "# avatar_size=40\navatar_size=64 # ok\n"]) {
      expect(Mjs.parseAvatarSize(conf)).toBe(parseAvatarSize(conf));
    }
  });

  test("updateAvatarSizeConf updates in place while preserving comments and other keys", () => {
    const before = "# Blip config\nhost=you@your-mac\navatar_size=56 # my size\ntapbacks=on\n";
    expect(updateAvatarSizeConf(before, 44)).toBe(
      "# Blip config\nhost=you@your-mac\navatar_size=44 # my size\ntapbacks=on\n",
    );
    expect(updateAvatarSizeConf("host=you@your-mac\n", 48)).toBe(
      "host=you@your-mac\navatar_size=48\n",
    );
    expect(updateAvatarSizeConf("", 120)).toBe("avatar_size=88\n");
  });

  test("writeAvatarSizeConf writes 0600 atomically and preserves symlinks", () => {
    const dir = mkdtempSync(join(tmpdir(), "blip-avatar-size-"));
    try {
      const real = join(dir, "real-bridge.conf");
      const link = join(dir, "bridge.conf");
      writeFileSync(real, "host=you@your-mac\n", { mode: 0o600 });
      symlinkSync(real, link);
      expect(writeAvatarSizeConf(link, 44)).toBe(44);
      expect(readFileSync(real, "utf8")).toBe("host=you@your-mac\navatar_size=44\n");
      expect(statSync(real).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
