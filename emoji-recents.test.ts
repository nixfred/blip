import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMOJI_CATALOGUE } from "./emoji-catalogue";
import { RECENTS_KEPT, RECENTS_SHOWN, cleanRecents, frequent, recordUse, type RecentEmoji } from "./emoji-recents";
import { composerEmoji, emojiRecents, frequentEmoji, recordEmojiUse, searchReactionEmoji } from "./emoji-picker";
import { SHORTCODE_LIMIT, searchShortcodes, shortcodeSuggest } from "./emoji-shortcodes";
import { MAX_RECENTS_BYTES, loadRecents, saveRecents } from "./emoji-recents-store";

const any = () => true;
/** Pick these in order, the last one most recently. */
function picked(...emoji: string[]): RecentEmoji[] {
  let list: RecentEmoji[] = [];
  for (const e of emoji) list = recordUse(list, e);
  return list;
}
const catalogue = EMOJI_CATALOGUE.map((r) => r[0]);

describe("which emoji were used lately", () => {
  test("a pick moves the emoji to the front and counts it", () => {
    expect(picked("😀")).toEqual([{ emoji: "😀", count: 1 }]);
    expect(picked("😀", "🎉", "😀")).toEqual([{ emoji: "😀", count: 2 }, { emoji: "🎉", count: 1 }]);
    const before = picked("😀", "🎉");
    recordUse(before, "😀");
    expect(before).toEqual([{ emoji: "🎉", count: 1 }, { emoji: "😀", count: 1 }]);   // the list handed in is not touched
  });

  test("only so many are remembered, the least recently used forgotten first", () => {
    const list = picked(...catalogue.slice(0, RECENTS_KEPT + 10));
    expect(list.length).toBe(RECENTS_KEPT);
    expect(list[0]!.emoji).toBe(catalogue[RECENTS_KEPT + 9]!);
    expect(list.some((r) => r.emoji === catalogue[0])).toBe(false);
  });

  test("three rows of seven lead the picker", () => {
    expect(RECENTS_SHOWN).toBe(21);
    expect(RECENTS_SHOWN % 7).toBe(0);
    expect(RECENTS_KEPT).toBeGreaterThan(RECENTS_SHOWN);
  });

  test("the most recently used are shown, the most used of them first", () => {
    // 🎉 three times, 😀 twice, then 🔥 and 👍 once each, 👍 last
    const list = picked("🎉", "😀", "🎉", "😀", "🎉", "🔥", "👍");
    expect(frequent(list)).toEqual(["🎉", "😀", "👍", "🔥"]);        // equal counts: the more recent first
    expect(frequent(list, 2)).toEqual(["👍", "🔥"]);                 // the two most recent, then by use
    expect(frequent([])).toEqual([]);
  });

  test("an emoji used a hundred times long ago gives way to the twenty-one used since", () => {
    let list: RecentEmoji[] = [];
    for (let i = 0; i < 100; i++) list = recordUse(list, "🦀");
    for (const e of catalogue.slice(0, RECENTS_SHOWN)) list = recordUse(list, e);
    expect(frequent(list)).not.toContain("🦀");
    expect(frequent(list).length).toBe(RECENTS_SHOWN);
    // ...and comes back on top the next time it is used, its count kept
    list = recordUse(list, "🦀");
    expect(frequent(list)[0]).toBe("🦀");
    expect(list[0]).toEqual({ emoji: "🦀", count: 101 });
  });

  test("nothing but emoji and whole counts survives cleaning", () => {
    const junk = [
      { emoji: "😀", count: 2 }, { emoji: "😀", count: 9 },              // once each: the first stands
      { emoji: "not an emoji", count: 1 }, { emoji: "<b>", count: 1 }, { emoji: "", count: 1 },
      { emoji: "🎉", count: 0 }, { emoji: "🎉", count: 1.5 }, { emoji: "🎉", count: "3" }, { emoji: "🎉", count: NaN },
      { emoji: 7, count: 1 }, null, "😀", ["😀", 1], { emoji: "🔥", count: 5e9 },
    ];
    expect(emojiRecents(junk)).toEqual([{ emoji: "😀", count: 2 }, { emoji: "🔥", count: 1000000 }]);
    expect(emojiRecents("😀")).toEqual([]);
    expect(emojiRecents({ emoji: "😀", count: 1 })).toEqual([]);
    expect(emojiRecents(undefined)).toEqual([]);
    expect(cleanRecents(new Array(200).fill(0).map((_, i) => ({ emoji: "e" + i, count: 1 })), any).length).toBe(RECENTS_KEPT);
  });

  test("a pick that is not an emoji records nothing", () => {
    const list = picked("😀");
    expect(recordEmojiUse(list, "hello")).toEqual(list);
    expect(recordEmojiUse(list, "")).toEqual(list);
    expect(recordEmojiUse("garbage", "🎉")).toEqual([{ emoji: "🎉", count: 1 }]);
    expect(frequentEmoji(recordEmojiUse(list, "🎉"))).toEqual(["🎉", "😀"]);
  });
});

describe("the picker's list", () => {
  const first = ["🎉", "🦀", "😀"];

  test("the emoji used lately lead, then the rest of the catalogue without them", () => {
    const list = composerEmoji("", "All", first).map((c) => c.emoji);
    expect(list.slice(0, 3)).toEqual(first);
    expect(list.length).toBe(catalogue.length);
    expect(list.slice(3)).toEqual(catalogue.filter((e) => !first.includes(e)));
    expect(composerEmoji("", "All", first)[0]).toEqual({ emoji: "🎉", name: "party popper", kind: "emoji:🎉" });
  });

  test("with none it is the list it always was", () => {
    expect(composerEmoji("", "All", [])).toEqual(searchReactionEmoji("", "All"));
    expect(composerEmoji("cat", "Animals & Nature")).toEqual(searchReactionEmoji("cat", "Animals & Nature"));
  });

  test("a search or a category keeps only the matching ones in front", () => {
    const smileys = composerEmoji("", "Smileys & Emotion", first).map((c) => c.emoji);
    expect(smileys[0]).toBe("😀");
    expect(smileys).not.toContain("🦀");
    expect(smileys.filter((e) => e === "😀").length).toBe(1);
    const found = composerEmoji("face", "All", ["🎉", "😎", "😀"]).map((c) => c.emoji);
    expect(found.slice(0, 2)).toEqual(["😎", "😀"]);
    expect(found).not.toContain("🎉");
    expect(found.slice().sort()).toEqual(searchReactionEmoji("face").map((c) => c.emoji).sort());
  });

  test("a pasted emoji the catalogue lacks still leads, and nothing that is not an emoji does", () => {
    const custom = "🧑🏿‍🦽‍➡️";
    const list = composerEmoji("", "All", [custom, "😀", "nope", "😀"]);
    expect(list[0]!.emoji).toBe(custom);
    expect(list[1]!.emoji).toBe("😀");
    expect(list.filter((c) => c.emoji === "😀").length).toBe(1);
    expect(list.some((c) => c.emoji === "nope")).toBe(false);
  });
});

describe("the matches for a typed :name", () => {
  const emoji = (q: string, first: string[]) => searchShortcodes(q, SHORTCODE_LIMIT, first).map((c) => c.emoji);

  test("the ones used lately lead, in the picker's order", () => {
    expect(searchShortcodes("smi").slice(0, 3).map((c) => c.code)).toEqual(["smile", "smirk", "smiley"]);
    const smiley = searchShortcodes("smiley")[0]!.emoji;
    const smirk = searchShortcodes("smirk")[0]!.emoji;
    expect(emoji("smi", [smiley, smirk]).slice(0, 3)).toEqual([smiley, smirk, "😄"]);
    expect(emoji("smi", [smirk, smiley]).slice(0, 2)).toEqual([smirk, smiley]);
    // an emoji used lately that does not match is not offered
    expect(emoji("smi", ["🎉", smiley])[0]).toBe(smiley);
    expect(emoji("smi", ["🎉"])).toEqual(emoji("smi", []));
  });

  test("a name typed out exactly stays on top", () => {
    const smirk = searchShortcodes("smirk")[0]!.emoji;
    expect(emoji("smile", [smirk, "😃"])[0]).toBe("😄");
    expect(shortcodeSuggest("ok :smile", 9, ["😃"])!.choices[0]!.code).toBe("smile");
    // short of the whole name, the one used lately is first
    expect(shortcodeSuggest("ok :smil", 8, ["😃"])!.choices[0]!.emoji).toBe("😃");
  });

  test("one used lately is brought in from past the limit", () => {
    const every = searchShortcodes("fl", 100000).map((c) => c.emoji);
    expect(every.length).toBeGreaterThan(SHORTCODE_LIMIT + 5);
    const far = every[SHORTCODE_LIMIT + 5]!;
    expect(searchShortcodes("fl").map((c) => c.emoji)).not.toContain(far);
    const led = emoji("fl", [far]);
    expect(led.length).toBe(SHORTCODE_LIMIT);
    expect(led.indexOf(far)).toBeLessThanOrEqual(1);              // behind an exact name at most
  });

  test("with none the matches are what they always were", () => {
    for (const q of ["smi", "cat", "+1", "thumbs", "30", "fl", "tada"]) {
      expect(searchShortcodes(q, SHORTCODE_LIMIT, [])).toEqual(searchShortcodes(q));
      expect(searchShortcodes(q, SHORTCODE_LIMIT, ["🫥🫥"])).toEqual(searchShortcodes(q));
    }
    expect(shortcodeSuggest("hi :smi", 7, [])).toEqual(shortcodeSuggest("hi :smi", 7));
  });
});

describe("the file that remembers them", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "blip-recents-"));

  test("what is saved is what loads, private and whole", () => {
    const path = join(dir(), "state", "emoji-recents.json");
    const list = picked("😀", "🎉", "😀");
    expect(loadRecents(path)).toEqual([]);                           // no file yet
    expect(saveRecents(list, path)).toEqual(list);
    expect(loadRecents(path)).toEqual(list);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ version: 1, recents: list });
    expect(readdirSync(join(path, "..")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("only emoji are ever written, and only emoji are ever read", () => {
    const path = join(dir(), "emoji-recents.json");
    saveRecents([{ emoji: "😀", count: 1 }, { emoji: "the text of a message", count: 4 }], path);
    expect(readFileSync(path, "utf8")).not.toContain("message");
    writeFileSync(path, JSON.stringify({ version: 1, recents: [{ emoji: "<img src=x>", count: 1 }, { emoji: "🎉", count: 2 }] }));
    expect(loadRecents(path)).toEqual([{ emoji: "🎉", count: 2 }]);
    writeFileSync(path, "not json");
    expect(loadRecents(path)).toEqual([]);
    writeFileSync(path, JSON.stringify([{ emoji: "🎉", count: 2 }]));
    expect(loadRecents(path)).toEqual([{ emoji: "🎉", count: 2 }]);    // a bare list reads too
    writeFileSync(path, " ".repeat(MAX_RECENTS_BYTES + 1));
    expect(loadRecents(path)).toEqual([]);
  });

  test("the helper takes the list on stdin and answers in JSON", () => {
    const home = dir();
    const run = (action: string, stdin?: string) => Bun.spawnSync([process.execPath, join(import.meta.dir, "emoji-recents-store.ts"), action], {
      env: { ...process.env, HOME: home }, stdin: stdin === undefined ? undefined : Buffer.from(stdin),
    });
    const reply = (r: ReturnType<typeof run>) => JSON.parse(r.stdout.toString());
    expect(reply(run("load"))).toEqual({ ok: true, recents: [] });
    const list = picked("🦀", "🎉");
    const saved = run("save", JSON.stringify(list));
    expect(saved.exitCode).toBe(0);
    expect(reply(saved)).toEqual({ ok: true, recents: list });
    expect(reply(run("load"))).toEqual({ ok: true, recents: list });
    const path = join(home, ".local/state/blip/emoji-recents.json");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    // a list too large, or not JSON, changes nothing
    for (const bad of ["x".repeat(MAX_RECENTS_BYTES + 1), "{", ""]) {
      const r = run("save", bad);
      expect(r.exitCode).toBe(1);
      expect(reply(r).ok).toBe(false);
    }
    expect(run("forget").exitCode).toBe(1);
    expect(reply(run("load")).recents).toEqual(list);
  });
});

test("the deployed QML module agrees with the TypeScript", async () => {
  const runtime = await import("./EmojiPicker.mjs");
  const list = picked("🎉", "😀", "🎉", "🔥");
  expect(runtime.RECENTS_SHOWN).toBe(RECENTS_SHOWN);
  expect(runtime.recordEmojiUse(list, "😀")).toEqual(recordEmojiUse(list, "😀"));
  expect(runtime.frequentEmoji(list)).toEqual(frequentEmoji(list));
  expect(runtime.emojiRecents([{ emoji: "x", count: 1 }, { emoji: "🎉", count: 2 }])).toEqual([{ emoji: "🎉", count: 2 }]);
  const first = frequentEmoji(list);
  expect(runtime.composerEmoji("", "All", first).slice(0, 5)).toEqual(composerEmoji("", "All", first).slice(0, 5));
  expect(runtime.searchShortcodes("fi", SHORTCODE_LIMIT, first)).toEqual(searchShortcodes("fi", SHORTCODE_LIMIT, first));
  expect(runtime.shortcodeSuggest("so :fi", 6, first)).toEqual(shortcodeSuggest("so :fi", 6, first));
});
