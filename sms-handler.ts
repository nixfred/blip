#!/usr/bin/env bun
/** Which app this desktop opens `sms:` links with, and making it Blip or not. The Settings sheet's switch
 *  (settings-store.ts) and scripts/blip-setup both come here, so `sms_links=` in bridge.conf is all there is to turn.
 *  Links run sms-link.ts from the installed plugin, never a copy that could go stale.
 *
 *    sms-handler.ts status            {"handler": "blip" | "other" | "none" | ""}, and changes nothing
 *    sms-handler.ts setup <conf>      what blip-setup runs: does what that file says, in words */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { settingValue } from "./settings";

const ENTRY = "blip-sms.desktop";
const SCHEMES = ["x-scheme-handler/sms", "x-scheme-handler/smsto"];
/** "" when the desktop cannot be asked: not knowing is no reason to say something is wrong. */
export type Handler = "blip" | "other" | "none" | "";

const appsDir = () => join(process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "applications");
function script(): string {
  const installed = join(homedir(), ".config/omarchy/plugins/nixfred.blip/sms-link.ts");
  return existsSync(installed) ? installed : join(import.meta.dir, "sms-link.ts");
}
/** The path goes into an Exec= line, where quotes, $, ` and \ are syntax: only a plain absolute one may. */
export function desktopEntry(path: string): string {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(path)) return "";
  return ["[Desktop Entry]", "Type=Application", "Name=Blip", "Comment=Open sms: links in Blip", `Exec=bun ${path} %u`,
    "Terminal=false", "NoDisplay=true", `MimeType=${SCHEMES.join(";")};`, ""].join("\n");
}
const run = (command: string, args: string[]) => spawnSync(command, args, { encoding: "utf8", timeout: 5000 });
const refresh = () => { run("update-desktop-database", ["-q", appsDir()]); };     // not on every desktop, and not needed on most

export function smsHandler(): Handler {
  const said = SCHEMES.map((scheme) => run("xdg-mime", ["query", "default", scheme]));
  if (said.some((r) => r.error || r.status === null)) return "";
  const apps = said.map((r) => r.stdout.trim());
  if (apps.some((app) => app !== "" && app !== ENTRY)) return "other";
  let written = "";
  try { written = readFileSync(join(appsDir(), ENTRY), "utf8"); } catch { /* there is none */ }
  return apps.every((app) => app === ENTRY) && written !== "" && written === desktopEntry(script()) ? "blip" : "none";
}

/** Makes Blip the app for these links, or takes it out again. "" or what went wrong. */
export function setSmsHandler(on: boolean): string {
  const file = join(appsDir(), ENTRY);
  try {
    if (!on) {
      if (existsSync(file)) { rmSync(file); refresh(); }
      return "";
    }
    const entry = desktopEntry(script());
    if (entry === "") return "Blip is installed under a path that a link cannot name";
    mkdirSync(appsDir(), { recursive: true });
    writeFileSync(file + ".tmp", entry);
    renameSync(file + ".tmp", file);
  } catch { return "Could not write to " + appsDir().replace(homedir(), "~"); }
  refresh();
  run("xdg-mime", ["default", ENTRY, ...SCHEMES]);
  return smsHandler() === "blip" ? "" : "This computer did not let Blip open these links (xdg-mime)";
}

if (import.meta.main) {
  if (process.argv[2] === "status") console.log(JSON.stringify({ handler: smsHandler() }));
  else if (process.argv[2] === "setup") {
    let conf = "";
    try { conf = readFileSync(process.argv[3] ?? "", "utf8"); } catch { /* no file is no key */ }
    const on = settingValue(conf, "sms_links") === "on", had = existsSync(join(appsDir(), ENTRY));
    const wrong = setSmsHandler(on);
    if (wrong) console.error(`• sms: links are not set up: ${wrong}`);
    else if (on) console.log("✓ sms: links open in Blip");
    else if (had) console.log("• sms_links is not on — sms: links no longer open in Blip");
  } else process.exitCode = 64;
}
