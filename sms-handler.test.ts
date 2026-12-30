import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopEntry } from "./sms-handler";

// Everything runs with a home of its own and an xdg-mime that keeps its answers in a file there.
let home = "";
const entry = () => join(home, "data/applications/blip-sms.desktop");
const conf = () => join(home, ".config/blip/bridge.conf");
const defaults = () => join(home, "defaults");
function tool(name: string, body: string) { writeFileSync(join(home, "bin", name), "#!/bin/bash\n" + body); chmodSync(join(home, "bin", name), 0o755); }
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "blip-sms-handler-"));
  for (const d of ["bin", ".config/blip"]) mkdirSync(join(home, d), { recursive: true });
  tool("xdg-mime", `f="${home}/defaults"; touch "$f"
if [[ $1 == query ]]; then sed -n "s|^$3=||p" "$f" | tail -1; exit; fi
app="$2"; shift 2; for s in "$@"; do echo "$s=$app" >> "$f"; done
`);
  tool("update-desktop-database", "exit 0\n");
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
function run(file: string, args: string[], input = "") {
  const r = spawnSync(process.execPath, [join(import.meta.dir, file), ...args], { input, encoding: "utf8", timeout: 15000,
    env: { PATH: `${home}/bin:/usr/bin:/bin`, HOME: home, XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, ".config") } });
  return { out: r.stdout.trim(), err: r.stderr.trim() };
}
const status = () => JSON.parse(run("sms-handler.ts", ["status"]).out).handler;
const change = (value: string) => JSON.parse(run("settings-store.ts", [], JSON.stringify({ key: "sms_links", value })).out);

describe("the switch for text-message links is the whole of it", () => {
  test("on makes Blip the app for them, off takes it out again", () => {
    expect(status()).toBe("none");
    expect(change("on")).toEqual({ ok: true, handler: "blip" });
    expect(readFileSync(conf(), "utf8")).toBe("sms_links=on\n");
    expect(readFileSync(entry(), "utf8")).toBe(desktopEntry(join(import.meta.dir, "sms-link.ts")));
    expect(status()).toBe("blip");
    expect(change("off")).toEqual({ ok: true, handler: "none" });
    expect(existsSync(entry())).toBe(false);
    expect(status()).toBe("none");
  });
  test("asking changes nothing, and says when another app has them or the entry is an old one", () => {
    writeFileSync(defaults(), "x-scheme-handler/sms=org.example.Phone.desktop\n");
    expect(status()).toBe("other");
    expect(existsSync(entry())).toBe(false);
    expect(change("on")).toEqual({ ok: true, handler: "blip" });              // asked for, so taken over
    writeFileSync(entry(), readFileSync(entry(), "utf8").replace(/Exec=.*/, "Exec=bun /gone/sms-link.ts %u"));
    expect(status()).toBe("none");
    expect(change("on")).toEqual({ ok: true, handler: "blip" });              // on in the file already: set up again
  });
  test("a desktop that will not have it is said, and one that cannot be asked is not complained about", () => {
    tool("xdg-mime", "exit 0\n");
    const said = change("on");
    expect(said.ok).toBe(false);
    expect(said.error).toContain("did not let Blip open these links");
    expect(said.handler).toBe("none");
    rmSync(join(home, "bin/xdg-mime"));
    const alone = spawnSync(process.execPath, [join(import.meta.dir, "sms-handler.ts"), "status"], { encoding: "utf8", env: { PATH: join(home, "bin"), HOME: home } });
    expect(JSON.parse(alone.stdout)).toEqual({ handler: "" });
  });
  test("no other setting touches it", () => {
    expect(JSON.parse(run("settings-store.ts", [], '{"key":"tapbacks","value":"on"}').out)).toEqual({ ok: true });
    expect(existsSync(defaults())).toBe(false);
  });
  test("blip-setup does what the file says", () => {
    writeFileSync(conf(), "sms_links = yes   # mine\n");
    expect(run("sms-handler.ts", ["setup", conf()]).out).toContain("✓ sms: links open in Blip");
    expect(status()).toBe("blip");
    writeFileSync(conf(), "#sms_links=on\n");
    expect(run("sms-handler.ts", ["setup", conf()]).out).toContain("no longer open in Blip");
    expect(existsSync(entry())).toBe(false);
    expect(run("sms-handler.ts", ["setup", conf()])).toEqual({ out: "", err: "" });       // nothing to say when it was never there
  });
  test("the path lands in an Exec= line, so only a plain absolute one may", () => {
    for (const bad of ["", "sms-link.ts", "/a b/sms-link.ts", "/a$HOME/x.ts", '/a"/x.ts', "/a`/x.ts", "/a\nExec=evil"]) expect(desktopEntry(bad)).toBe("");
    expect(desktopEntry("/a/sms-link.ts")).toContain("\nExec=bun /a/sms-link.ts %u\n");
    expect(desktopEntry("/a/sms-link.ts")).toContain("\nMimeType=x-scheme-handler/sms;x-scheme-handler/smsto;\n");
  });
});
