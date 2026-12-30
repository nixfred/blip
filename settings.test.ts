import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mapWindowWanted } from "./address-links";
import { parseSharedCity, parseSharedPlace } from "./city-policy";
import { notifyAll, notifyPreview, pushReadPolicy } from "./collector";
import { facetimeOn } from "./facetime-actions";
import { macCardsEnabled, previewsEnabled } from "./linkpreview";
import { saveSetting } from "./settings-store";
import { acceptSetting, askUnknownSenders, nextStop, SECTIONS, settingFor, settingValue, unknownSenders, withSetting, type Setting } from "./settings";
import { dictionaries } from "./spellcheck";
import { confOn, confValue, icloudAttachmentsOn, linkCardSendOn, deleteOn, editOn, repliesOn, tapbacksOn, unsendOn } from "./tapback-actions";
import { typingOn } from "./typing-state";
import { notifyStay } from "./collector";

let dir: string;
let path: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "blip-settings-")); path = join(dir, "bridge.conf"); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const rows = SECTIONS.flatMap((s) => s.rows).map((r) => r.key === "unknown_senders" ? settingFor("hide_unknown")! : r);   // the half of it that is a line of the file
const onOff = (b: boolean) => (b ? "on" : "off");

describe("the sheet says what each key's own reader does", () => {
  const read: Record<string, (conf: string, file: string) => string> = {
    notify: (_, f) => (notifyAll(f) ? "all" : "allowed"),
    notify_preview: (_, f) => notifyPreview(f),
    notify_stay: (_, f) => onOff(notifyStay(f)),
    push_read: (_, f) => pushReadPolicy(f),
    link_previews: (_, f) => onOff(previewsEnabled(f)),
    mac_link_cards: (_, f) => onOff(macCardsEnabled(f)),
    spell: (_, f) => dictionaries(f).join(",") || "off",
    otp_autofill: (c) => onOff(confOn(c, "otp_autofill")),
    tapbacks: (c) => onOff(tapbacksOn(c)),
    replies: (c) => onOff(repliesOn(c)),
    unsend: (c) => onOff(unsendOn(c)),
    edit: (c) => onOff(editOn(c)),
    delete: (c) => onOff(deleteOn(c)),
    icloud_attachments: (c) => onOff(icloudAttachmentsOn(c)),
    place_search: (c) => onOff(confOn(c, "place_search")),
    link_card_send: (c) => onOff(linkCardSendOn(c)),
    facetime: (c) => onOff(facetimeOn(c)),
    typing: (c) => onOff(typingOn(c)),
    shared_city: (c) => onOff(parseSharedCity(c)),
    shared_place: (c) => onOff(parseSharedPlace(c)),
    map_window: (c) => onOff(mapWindowWanted(confValue(c, "map_window"))),
    track_window: (c) => onOff(mapWindowWanted(confValue(c, "track_window"))),
    smooth_scroll: (c) => onOff(confOn(c, "smooth_scroll")),
    touchpad_momentum: (c) => onOff(confOn(c, "touchpad_momentum")),
    auto_share_links: (c) => onOff(confOn(c, "auto_share_links")),
    sms_links: (c) => onOff(confOn(c, "sms_links")),
  };
  const values = ["on", "off", "ON", "keep", "yes", "no", "true", "false", "1", "0", "all", "allowed", "thread", "chat", "browser", "nonsense", ""];
  for (const [key, reader] of Object.entries(read)) test(key, () => {
    const texts = ["host=example\n", ...values.flatMap((v) => [`${key}=${v}\n`, `  ${key} = ${v}   # why\n`, `#${key}=${v}\n`]),
      `${key}=on\n${key}=off\n`, `${key}=off\n${key}=on\n`];
    if (key !== "spell") texts.push(`${key}="off"\n`, `${key}='on'\n`);
    for (const text of texts) {
      writeFileSync(path, text);
      expect([text, settingValue(text, key)]).toEqual([text, reader(text, path)]);
    }
  });
  test("every switch and choice has a reader above, or is the bridge shim's own", () => {
    const shim = readFileSync(new URL("./bridge/linux/blip-shim", import.meta.url), "utf8");
    for (const row of rows.filter((r) => r.kind === "switch" || r.kind === "choice")) {
      if (read[row.key]) continue;
      if (row.key === "ui_font" || /^bar_/.test(row.key)) continue;   // read through settingValue itself
      expect(shim).toContain(`case "\${${row.key},,}" in on|yes|true|1)`);
    }
  });
});

test("numbers are read as the view reads them, and a press goes to the next stop", () => {
  expect(settingValue("scroll_gain=.5", "scroll_gain")).toBe("0.5");
  expect(settingValue("scroll_gain=99", "scroll_gain")).toBe("10");
  expect(settingValue("scroll_gain=-1", "scroll_gain")).toBe("1");
  expect(settingValue("scroll_accel=0.5", "scroll_accel")).toBe("1");
  expect(settingValue("ui_font_size=40", "ui_font_size")).toBe("24");
  expect(settingValue("", "ui_font_size")).toBe("0");
  expect(nextStop("scroll_gain", "0.33", 1)).toBe("0.4");
  expect(nextStop("scroll_gain", "0.33", -1)).toBe("0.3");
  expect(nextStop("scroll_gain", "10", 1)).toBe("10");
  expect(nextStop("ui_font_size", "0", 1)).toBe("13");
  expect(nextStop("ui_font_size", "0", -1)).toBe("11");
  for (const row of rows) if (row.stops) for (const n of row.stops) expect(acceptSetting(row.key, String(n))).toBe(String(n));
});

describe("changing one key", () => {
  const conf = "# mine\nhost=me@example\nkey='/x y'   # keep\n\nscroll_gain = 0.25  # slow\r\nfuture_key=7\nno newline";
  test("leaves every other byte alone", () => {
    expect(withSetting(conf, "scroll_gain", "0.5")).toBe(conf.replace("0.25", "0.5"));
    expect(withSetting(conf, "notify", "all")).toBe(conf + "\nnotify=all\n");
    expect(withSetting("", "notify", "all")).toBe("notify=all\n");
    expect(withSetting("#notify=allowed\nnotify=allowed\nnotify=x\n", "notify", "all")).toBe("#notify=allowed\nnotify=all\nnotify=all\n");
  });
  test("every value the sheet can write reads back as itself", () => {
    for (const row of rows) {
      const values = row.kind === "switch" ? ["on", "off"] : row.choices?.map((c) => c.value)
        ?? row.stops?.map(String).concat(row.fallback) ?? (row.key === "spell" ? ["off", "en_US,nb_NO"] : ["1", "44"]);
      for (const value of values) for (const before of ["", conf, `${row.key}=on # x\n${row.key}="off"\n`]) {
        expect(acceptSetting(row.key, value)).toBe(value);
        expect([row.key, settingValue(withSetting(before, row.key, value), row.key)]).toEqual([row.key, value]);
      }
    }
  });
  test("nothing else is ever written", () => {
    for (const [key, value] of [["host", "evil"], ["remote_bin", "/x"], ["key", "/x"], ["bin_dir", "/x"], ["__proto__", "on"],
      ["notify", "all\nhost=evil"], ["tapbacks", "maybe"], ["scroll_gain", "7.7"], ["spell", "en_US;rm"], ["spell", "en\nhost=x"],
      ["country_code", "1234"], ["notify", 1], [null, "on"]] as const) {
      writeFileSync(path, conf);
      expect(saveSetting({ key, value }, path).ok).toBe(false);
      expect(readFileSync(path, "utf8")).toBe(conf);
    }
    for (const request of [null, [], "x"]) expect(saveSetting(request, path).ok).toBe(false);
  });
});

test("saves privately and whole, through a link, and writes nothing when nothing changes", () => {
  const real = join(dir, "dotfiles.conf");
  writeFileSync(real, "host=a\n");
  symlinkSync(real, path);
  expect(saveSetting({ key: "tapbacks", value: "on" }, path)).toEqual({ ok: true });
  expect(lstatSync(path).isSymbolicLink()).toBe(true);
  expect(readFileSync(real, "utf8")).toBe("host=a\ntapbacks=on\n");
  expect(statSync(real).mode & 0o777).toBe(0o600);
  const before = statSync(real).ino;
  expect(saveSetting({ key: "tapbacks", value: "on" }, path)).toEqual({ ok: true });
  expect(statSync(real).ino).toBe(before);
  expect(readdirSync(dir).sort()).toEqual(["bridge.conf", "dotfiles.conf"]);
});

test("the command takes one change on stdin", () => {
  const conf = join(dir, ".config/blip/bridge.conf");
  mkdirSync(join(dir, ".config/blip"), { recursive: true });
  const run = (input: string) => spawnSync(process.execPath, [join(import.meta.dir, "settings-store.ts")],
    { env: { ...process.env, HOME: dir }, input, encoding: "utf8", timeout: 10000 });
  expect(JSON.parse(run('{"key":"notify","value":"all"}').stdout)).toEqual({ ok: true });
  expect(readFileSync(conf, "utf8")).toBe("notify=all\n");
  for (const bad of ["{", "", " ".repeat(2000)]) expect(JSON.parse(run(bad).stdout).ok).toBe(false);
  expect(existsSync(conf)).toBe(true);
});

test("the sheet speaks of what a setting does, not of I, me or you", () => {
  const said = SECTIONS.flatMap((section) => [section.title, ...section.rows.flatMap((row) => [row.label, row.hint ?? "", ...(row.choices ?? []).flatMap((c) => [c.label, c.hint ?? ""])])]);
  expect(said.length).toBeGreaterThan(60);
  expect(said.filter((text) => /\b(I|me|my|you|your|yours)\b/.test(text))).toEqual([]);
});

test("the built module is this one", async () => {
  const built = await import("./Settings.mjs");
  expect(built.SECTIONS).toEqual(SECTIONS);
  expect(built.settingValue("notify=all", "notify")).toBe("all");
  expect(settingFor("host")).toBeNull();
});

test("the bar icon's buttons do what they always did unless the file says otherwise, each by itself", () => {
  for (const [conf, right, middle] of [["", "read", "refresh"], ["bar_right_click=app\n", "app", "refresh"], ["bar_middle_click = MENU # yes\n", "read", "menu"],
    ["bar_right_click=off\nbar_middle_click=read\n", "off", "read"], ["bar_right_click=nonsense\n", "read", "refresh"],
    // the one key there was before
    ["bar_clicks=menu\n", "menu", "app"], ["bar_clicks = MENU # yes\n", "menu", "app"], ["bar_clicks=read\n", "read", "refresh"], ["#bar_clicks=menu\n", "read", "refresh"],
    ["bar_clicks=menu\nbar_right_click=read\n", "read", "app"], ["bar_middle_click=refresh\nbar_clicks=menu\n", "menu", "refresh"]])
    expect([conf, settingValue(conf!, "bar_right_click"), settingValue(conf!, "bar_middle_click")]).toEqual([conf, right, middle]);
  expect(acceptSetting("bar_clicks", "menu")).toBeNull();      // read, and never written again
});
test("automation is left to the file: the sheet neither shows it nor writes it", () => {
  expect(settingFor("automation")).toBeNull();
  expect(acceptSetting("automation", "on")).toBeNull();
});
describe("unknown senders: one answer out of two switches", () => {
  test("keeping them out of Blip rules, whatever Messages does", () => {
    for (const [hidden, screening, want] of [["off", "off", "everyone"], ["off", "on", "list"], ["on", "on", "out"], ["on", "off", "out"], ["on", "", "out"],
      ["off", "", ""]] as const) expect([hidden, screening, unknownSenders(hidden, screening)]).toEqual([hidden, screening, want]);
  });
  test("each answer asks for just what makes it so, and reads back as itself", () => {
    for (const { value } of SECTIONS.flatMap((s) => s.rows).find((r) => r.key === "unknown_senders")!.choices!) for (const was of ["on", "off"]) {
      const ask = askUnknownSenders(value)!;
      expect(unknownSenders(ask.hide, ask.screening || was)).toBe(value);
    }
    expect(askUnknownSenders("out")).toEqual({ hide: "on", screening: "" });       // the Mac's switch stays as it is
    for (const bad of ["", "on", "nonsense"]) expect(askUnknownSenders(bad)).toBeNull();
  });
  test("what needs Accessibility on the Mac is together on one tab, or says so itself", () => {
    // What the Mac tools press or read in Messages, FaceTime and Find My. (shared_place does nothing without shared_city.)
    const tab = SECTIONS.find((s) => s.title === "Messages")!;
    expect(tab.note).toBe("All of these need Accessibility for Blip on the Mac.");
    expect(tab.rows.map((r) => r.key)).toEqual(["push_read", "tapbacks", "replies", "unsend", "edit", "delete", "icloud_attachments", "facetime", "link_card_send"]);
    const said = (r: Setting) => [r.hint, ...(r.choices ?? []).map((c) => c.hint)].join(" ");
    expect(SECTIONS.flatMap((s) => s.rows).filter((r) => /Accessibility/.test(said(r))).map((r) => r.key)).toEqual(["unknown_senders", "typing", "shared_city"]);
  });
  test("a choice explains every one of its answers, or none", () => {
    for (const r of SECTIONS.flatMap((s) => s.rows).filter((r) => r.choices)) {
      const told = r.choices!.filter((c) => c.hint).length;
      expect([0, r.choices!.length], r.key).toContain(told);
      if (r.kind === "choice" && told) expect(r.hint, r.key).toBeUndefined();     // the file always has an answer, so its own would never show
    }
  });
  test("only hide_unknown is a line of the file: the answer itself is never written", () => {
    expect(SECTIONS.flatMap((s) => s.rows).filter((r) => r.kind === "mac").map((r) => r.key)).toEqual(["unknown_senders"]);
    expect(settingFor("unknown_senders")).toBeNull();
    for (const value of ["everyone", "list", "out", "on"]) expect(acceptSetting("unknown_senders", value)).toBeNull();
    expect(acceptSetting("hide_unknown", "on")).toBe("on");
  });
});
