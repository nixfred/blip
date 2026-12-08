import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMOJI_CATALOGUE } from "./emoji-catalogue";
import { RECENTS_KEPT, RECENTS_SHOWN, cleanRecents, frequent, recordUse, type RecentEmoji } from "./emoji-recents";
import { canonicalEmoji, composerEmoji, emojiRecents, frequentEmoji, recordEmojiUse, searchReactionEmoji } from "./emoji-picker";
import { SHORTCODE_LIMIT, colonAsksForEmoji, everyShortcode, searchShortcodes, shortcodeSuggest } from "./emoji-shortcodes";
import { HISTORY_ROWS, MAX_RECENTS_BYTES, emojiIn, fetchHistory, historyRecents, loadRecents, saveRecents, withHistory } from "./emoji-recents-store";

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

describe("one emoji, one entry", () => {
  const bare = "\u2764";              // a heart as an older client writes it
  const heart = "\u2764\uFE0F";      // and as Messages and the catalogue do

  test("an emoji is counted under the catalogue's spelling", () => {
    expect(catalogue).toContain(heart);
    expect(canonicalEmoji(bare)).toBe(heart);
    expect(canonicalEmoji(heart)).toBe(heart);
    expect(canonicalEmoji(heart + "\uFE0F")).toBe(heart);
    expect(canonicalEmoji("👍")).toBe("👍");
    for (const e of catalogue) if (canonicalEmoji(e) !== e) throw new Error("respelled " + e);
    // one the catalogue lacks stays as it came; anything else is nothing
    const custom = "🐈‍🚀";            // a cat joined to a rocket: an emoji sequence no catalogue lists
    expect(catalogue).not.toContain(custom);
    expect(canonicalEmoji(custom)).toBe(custom);
    for (const no of ["", "a", "hello", "<b>", ":", "👍 ", "😀".repeat(40)]) expect(canonicalEmoji(no)).toBe("");
    expect(canonicalEmoji(7 as unknown as string)).toBe("");
  });

  test("a tapback's heart and a typed heart are the same use", () => {
    let list = recordEmojiUse([], heart);
    list = recordEmojiUse(list, bare);
    expect(list).toEqual([{ emoji: heart, count: 2 }]);
    expect(composerEmoji("", "All", frequentEmoji(list)).filter((c) => c.emoji.replace(/\uFE0F/g, "") === bare).length).toBe(1);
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

describe("the list a colon alone opens", () => {
  const first = ["🎉", "🦀", "😀"];

  test("the ones used lately lead, then every other emoji once, each with the name that types it", () => {
    const list = everyShortcode(first);
    expect(list.slice(0, 3).map((c) => c.emoji)).toEqual(first);
    expect(list.slice(3).map((c) => c.emoji)).toEqual(catalogue.filter((e) => !first.includes(e)));
    expect(new Set(list.map((c) => c.emoji)).size).toBe(list.length);
    expect(list[0]).toEqual({ emoji: "🎉", name: "party popper", kind: "emoji:🎉", code: "tada" });
    // the picker shows the same emoji in the same order
    expect(list.map((c) => c.emoji)).toEqual(composerEmoji("", "All", first).map((c) => c.emoji));
    expect(everyShortcode([]).map((c) => c.emoji)).toEqual(catalogue);
    expect(everyShortcode().length).toBe(catalogue.length);
  });

  test("the same order gives the same list back, not four thousand new rows", () => {
    const list = everyShortcode(first);
    expect(everyShortcode(first.slice())).toBe(list);
    expect(shortcodeSuggest("hi :", 4, first.slice())!.choices).toBe(list);
    expect(everyShortcode(["🦀"])).not.toBe(list);
    expect(everyShortcode(["🦀"])[0]!.emoji).toBe("🦀");
    expect(everyShortcode(first)).toEqual(list);
  });

  test("what the catalogue lacks, twice the same, and what is no emoji lead nothing", () => {
    const list = everyShortcode(["🐈‍🚀", "😀", "nope", "😀", "🎉"]);
    expect(list.slice(0, 2).map((c) => c.emoji)).toEqual(["😀", "🎉"]);
    expect(list.length).toBe(catalogue.length);
    expect(everyShortcode("😀" as unknown as string[]).map((c) => c.emoji)).toEqual(catalogue);
  });

  test("a letter after the colon narrows to the matches, the ones used lately still first", () => {
    const all = shortcodeSuggest(":", 1, ["🔥"])!;
    expect(all.choices[0]!.emoji).toBe("🔥");
    expect(all.choices.length).toBe(catalogue.length);
    const some = shortcodeSuggest(":f", 2, ["🔥"])!;
    expect(some.choices[0]!.emoji).toBe("🔥");
    expect(some.choices.length).toBeLessThanOrEqual(SHORTCODE_LIMIT);
  });
});

describe("where the list starts: your own messages on the Mac", () => {
  const heart = "\u2764\uFE0F";
  /** Rows as `imsg --json --rich recent` gives them, oldest first. */
  const rows = [
    { ts: "2026-12-01T10:00:00Z", from_me: true, text: "on my way 🎉🎉 see you 😀", chat: "+15550100001" },
    { ts: "2026-12-01T10:01:00Z", from_me: false, text: "🦀🦀🦀 theirs, never counted", chat: "+15550100001" },
    { ts: "2026-12-01T10:02:00Z", from_me: false, text: "dinner?", chat: "+15550100001", activity_ts: "2026-12-03T09:00:00Z",
      tapbacks: [{ emoji: "👍", from_me: true, by: null }, { emoji: "😂", from_me: false, by: "+15550100001" }] },
    { ts: "2026-12-02T08:00:00Z", from_me: true, text: "love it \u2764 (c) \u00A9 -> \u2192", chat: "+15550100002" },
    { ts: "2026-12-02T09:00:00Z", from_me: true, text: "ok 😀", chat: "+15550100002",
      tapbacks: [{ emoji: "🔥", from_me: false, by: "+15550100002" }] },
    { ts: "2026-12-02T09:30:00Z", from_me: true, tapback: true, text: "Loved \u201csee you 🦀\u201d", chat: "+15550100002" },
    { ts: "2026-12-02T10:00:00Z", from_me: false, text: "photo", chat: "+15550100002",
      tapbacks: [{ emoji: heart, from_me: true, by: null, kind: "emoji" }] },
  ];

  test("the emoji in a text, in order, each as the catalogue spells it", () => {
    expect(emojiIn("on my way 🎉🎉 see you 😀")).toEqual(["🎉", "🎉", "😀"]);
    expect(emojiIn("👍🏽 and 👨‍👩‍👧 and 🇨🇦")).toEqual(["👍🏽", "👨‍👩‍👧", "🇨🇦"]);
    expect(emojiIn("a heart " + heart)).toEqual([heart]);
    // text by default without U+FE0F: the theme font draws these, they are not emoji
    expect(emojiIn("love it \u2764 (c) \u00A9 -> \u2192 #1 5*")).toEqual([]);
    for (const none of ["", "plain words", ":smile:", "10:30", null, undefined, 7, {}, ["😀"]]) expect(emojiIn(none)).toEqual([]);
  });

  test("what you sent and the tapbacks you gave, the most recent first, with how often", () => {
    expect(historyRecents(rows)).toEqual([
      { emoji: "👍", count: 1 },     // the tapback: the newest thing on its message is 3 Dec
      { emoji: heart, count: 1 },    // the tapback of 2 Dec 10:00
      { emoji: "😀", count: 2 },     // 2 Dec 09:00 and 1 Dec
      { emoji: "🎉", count: 2 },
    ]);
    // the order shown: the most used of them first, the more recent ahead on a tie
    expect(frequentEmoji(historyRecents(rows))).toEqual(["😀", "🎉", "👍", heart]);
  });

  test("other people's words and reactions never count, nor a reaction's own row", () => {
    const got = historyRecents(rows).map((r) => r.emoji);
    expect(got).not.toContain("🦀");
    expect(got).not.toContain("😂");
    expect(got).not.toContain("🔥");
    expect(historyRecents(rows.map((r) => ({ ...r, from_me: false, tapbacks: undefined })))).toEqual([]);
  });

  test("no more than the list keeps, and nothing that is not rows", () => {
    const many = catalogue.slice(0, RECENTS_KEPT + 30).map((e, i) => ({ ts: `2026-12-01T10:${String(i % 60).padStart(2, "0")}:00Z`, from_me: true, text: e }));
    const kept = historyRecents(many);
    expect(kept.length).toBe(RECENTS_KEPT);
    expect(emojiRecents(kept)).toEqual(kept);
    for (const junk of [null, undefined, "rows", 7, {}, [null, 7, "x", [], { from_me: true }, { from_me: true, text: 9 }, { from_me: "true", text: "😀" }, { tapbacks: "👍" }, { tapbacks: [null, { emoji: 7, from_me: true }, { emoji: "👍" }, { emoji: "words", from_me: true }] }]]) {
      expect(historyRecents(junk)).toEqual([]);
    }
    // rows without a time still count, after the ones that have one
    expect(historyRecents([{ from_me: true, text: "😀" }, { from_me: true, text: "🎉", ts: "2026-12-01T10:00:00Z" }]).map((r) => r.emoji)).toEqual(["🎉", "😀"]);
  });

  test("the Mac's emoji go in front of what was used here, and take nothing away", () => {
    const mac = historyRecents(rows);
    const here = [{ emoji: "🚀", count: 4 }, { emoji: "😀", count: 9 }, { emoji: "🦀", count: 1 }];
    expect(withHistory(mac, here)).toEqual([...mac, { emoji: "🚀", count: 4 }, { emoji: "🦀", count: 1 }]);   // 😀 once, with the Mac's count
    expect(withHistory([], here)).toEqual(here);                  // a Mac with no emoji in reach changes nothing
    expect(withHistory(mac, [])).toEqual(mac);
    expect(withHistory(mac, mac)).toEqual(mac);                   // read twice, the same list
    expect(withHistory("junk", [{ emoji: "words", count: 1 }, ...here])).toEqual(here);
    // never more than the list keeps, the Mac's first
    const many = catalogue.slice(0, RECENTS_KEPT).map((e) => ({ emoji: e, count: 1 }));
    const full = withHistory(mac, many);
    expect(full.length).toBe(RECENTS_KEPT);
    expect(full.slice(0, mac.length)).toEqual(mac);
  });

  test("one read-only call, no names, nothing typed on its argv", () => {
    const calls: { cmd: string; args: string[]; opts: { input?: unknown; timeout?: number } }[] = [];
    const runner = ((cmd: string, args: string[], opts: { input?: unknown; timeout?: number }) => {
      calls.push({ cmd, args, opts });
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as unknown as typeof import("node:child_process").spawnSync;
    expect(fetchHistory(runner)).toEqual({ ok: true, recents: historyRecents(rows) });
    expect(calls.length).toBe(1);
    expect(calls[0]!.cmd.endsWith("/imsg")).toBe(true);
    expect(calls[0]!.args).toEqual(["--json", "--rich", "--no-names", "recent", String(HISTORY_ROWS)]);
    expect(calls[0]!.opts.input).toBeUndefined();
    expect(calls[0]!.opts.timeout).toBe(20000);
  });

  test("a Mac that does not answer, or answers something else, is 'not now'", () => {
    const answer = (res: object) => fetchHistory((() => res) as unknown as typeof import("node:child_process").spawnSync);
    for (const res of [
      { status: 69, stdout: "", stderr: "unreachable" }, { status: 255, stdout: "", stderr: "" },
      { status: null, stdout: "", stderr: "", error: new Error("ETIMEDOUT") }, { status: null, stdout: "", stderr: "" },
    ]) expect(answer(res)).toEqual({ ok: false, recents: [], error: "the Mac is unreachable" });
    expect(answer({ status: 64, stdout: "", stderr: "usage" })).toEqual({ ok: false, recents: [], error: "the bridge refused the history read" });
    for (const stdout of ["", "not json", "{}", '"rows"', "null"]) {
      expect(answer({ status: 0, stdout, stderr: "" })).toEqual({ ok: false, recents: [], error: "the history reply was not readable" });
    }
    // no messages at all is an answer: an empty list, which the caller does not take over its own
    expect(answer({ status: 0, stdout: "[]", stderr: "" })).toEqual({ ok: true, recents: [] });
    // the error never carries what the bridge printed
    expect(JSON.stringify(answer({ status: 1, stdout: "secret words", stderr: "more secret words" }))).not.toContain("secret");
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

  test("the history helper with no Mac says so and leaves the file alone", () => {
    const home = dir();
    const bin = join(home, "bin");
    mkdirSync(bin);
    // the shim's own answer for an unreachable Mac
    writeFileSync(join(bin, "imsg"), "#!/bin/sh\necho 'imsg: unreachable' >&2\nexit 69\n", { mode: 0o755 });
    const env = { ...process.env, HOME: home, XDG_RUNTIME_DIR: join(home, "run") };
    const run = (action: string, stdin?: string) => Bun.spawnSync([process.execPath, join(import.meta.dir, "emoji-recents-store.ts"), action], {
      env, stdin: stdin === undefined ? undefined : Buffer.from(stdin),
    });
    const list = picked("🦀", "🎉");
    expect(run("save", JSON.stringify(list)).exitCode).toBe(0);
    const r = run("history");
    expect(r.exitCode).toBe(1);
    expect(JSON.parse(r.stdout.toString())).toEqual({ ok: false, recents: [], error: "the Mac is unreachable" });
    expect(JSON.parse(run("load").stdout.toString()).recents).toEqual(list);
  });

  test("the history helper counts what a bridge answers and writes nothing", () => {
    const home = dir();
    const bin = join(home, "bin");
    mkdirSync(bin);
    const rows = [{ ts: "2026-12-01T10:00:00Z", from_me: true, text: "words that stay on the Mac 🎉" }];
    writeFileSync(join(bin, "imsg"), `#!/bin/sh\ncat <<'ROWS'\n${JSON.stringify(rows)}\nROWS\n`, { mode: 0o755 });
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "emoji-recents-store.ts"), "history"], {
      env: { ...process.env, HOME: home, XDG_RUNTIME_DIR: join(home, "run") },
    });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).not.toContain("words");
    expect(JSON.parse(r.stdout.toString())).toEqual({ ok: true, recents: [{ emoji: "🎉", count: 1 }] });
    expect(existsSync(join(home, ".local"))).toBe(false);
  });

  test("the history helper answers with the saved list behind the Mac's, and leaves the file as it was", () => {
    const home = dir();
    const bin = join(home, "bin");
    mkdirSync(bin);
    const rows = [{ ts: "2026-12-01T10:00:00Z", from_me: true, text: "🎉 and 🔥" }];
    writeFileSync(join(bin, "imsg"), `#!/bin/sh\ncat <<'ROWS'\n${JSON.stringify(rows)}\nROWS\n`, { mode: 0o755 });
    const env = { ...process.env, HOME: home, XDG_RUNTIME_DIR: join(home, "run") };
    const run = (action: string, stdin?: string) => Bun.spawnSync([process.execPath, join(import.meta.dir, "emoji-recents-store.ts"), action], {
      env, stdin: stdin === undefined ? undefined : Buffer.from(stdin),
    });
    const list = picked("🦀", "🎉", "🎉");
    expect(run("save", JSON.stringify(list)).exitCode).toBe(0);
    const path = join(home, ".local/state/blip/emoji-recents.json");
    const before = readFileSync(path, "utf8");
    expect(JSON.parse(run("history").stdout.toString())).toEqual({
      ok: true, recents: [{ emoji: "🎉", count: 1 }, { emoji: "🔥", count: 1 }, { emoji: "🦀", count: 1 }],
    });
    expect(readFileSync(path, "utf8")).toBe(before);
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
  expect(runtime.SHORTCODE_MIN_QUERY).toBe(0);
  for (const [b, t, c] of [["hi ", "hi :", 4], ["hi :s", "hi :", 4], ["so :)", "so :", 4], ["a : b", "a : b", 3]] as const) {
    expect(runtime.colonAsksForEmoji(b, t, c)).toBe(colonAsksForEmoji(b, t, c));
  }
  expect(runtime.canonicalEmoji("\u2764")).toBe(canonicalEmoji("\u2764"));
  expect(runtime.recordEmojiUse(list, "\u2764")).toEqual(recordEmojiUse(list, "\u2764"));
  expect(runtime.everyShortcode(first)).toEqual(everyShortcode(first));
  expect(runtime.everyShortcode(first)).toBe(runtime.everyShortcode(first.slice()));
  expect(runtime.shortcodeSuggest("so :", 4, first)).toEqual(shortcodeSuggest("so :", 4, first));
  expect(runtime.shortcodeSuggest(":s", 2, first)).toEqual(shortcodeSuggest(":s", 2, first));
});
