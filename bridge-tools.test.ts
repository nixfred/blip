import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shippedTools } from "./bridge-tools";

const digestOnMac = (folder: string) => spawnSync("python3", ["-c", `
import sys
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
sys.dont_write_bytecode = True
loader = SourceFileLoader("imsg_digest", sys.argv[1])
mod = module_from_spec(spec_from_loader(loader.name, loader)); sys.modules[loader.name] = mod
loader.exec_module(mod)
print(mod.toolset_digest(sys.argv[2]))`, join(import.meta.dir, "bridge/mac/imsg"), folder], { encoding: "utf8" }).stdout.trim();

test("the Mac and this computer work out the same digest over what install.sh installs", () => {
  const shipped = shippedTools(import.meta.dir);
  expect(shipped.digest).toMatch(/^[0-9a-f]{16}$/);
  expect(shipped.setup).toBe(join(import.meta.dir, "scripts/blip-setup"));
  // an installed folder: exactly install.sh's list, plus something of the owner's
  const home = mkdtempSync(join(tmpdir(), "blip-tools-"));
  const names = spawnSync("bash", [join(import.meta.dir, "bridge/mac/install.sh"), "--list"], { encoding: "utf8" })
    .stdout.trim().split("\n").filter(n => n !== "install.sh");
  for (const name of names) cpSync(join(import.meta.dir, "bridge/mac", name), join(home, name));
  writeFileSync(join(home, "unrelated"), "x");
  expect(digestOnMac(home)).toBe(shipped.digest);
  // one tool left behind is seen, whatever version anybody calls it
  for (const name of names) {
    const was = readFileSync(join(home, name));
    writeFileSync(join(home, name), was + "\n# old\n");
    if (name === "link_send.py" || name === "imsg") expect(digestOnMac(home)).not.toBe(shipped.digest);
    writeFileSync(join(home, name), was);
  }
  expect(digestOnMac(home)).toBe(shipped.digest);
});

test("a copy without the Mac tools has nothing to compare and offers no wizard", () => {
  const bare = mkdtempSync(join(tmpdir(), "blip-bare-"));
  expect(shippedTools(bare)).toEqual({ digest: "", setup: "" });
  expect(digestOnMac(bare)).toBe("");
});

test("blip-setup --update names the saved Mac and changes nothing until Enter", () => {
  const home = mkdtempSync(join(tmpdir(), "blip-update-"));
  const conf = join(home, ".config/blip/bridge.conf");
  mkdirSync(join(home, ".config/blip"), { recursive: true });
  writeFileSync(conf, "host=demo-mac\n");
  const bin = join(home, "stubs");   // the wizard's own prerequisites, none of which may run here
  mkdirSync(bin);
  for (const tool of ["ssh", "scp", "bun", "jq", "notify-send", "wl-copy", "xdg-open"])
    writeFileSync(join(bin, tool), `#!/bin/sh\necho ${tool} >> ${home}/ran\n`, { mode: 0o755 });
  const run = spawnSync("bash", [join(import.meta.dir, "scripts/blip-setup"), "--update"],
    { encoding: "utf8", input: "", timeout: 20000, env: { ...process.env, HOME: home, BLIP_BIN_DIR: "", PATH: `${bin}:/usr/bin:/bin` } });
  expect(run.stdout).toContain("Blip's tools on demo-mac");
  expect(run.status).toBe(1);
  expect(readFileSync(conf, "utf8")).toBe("host=demo-mac\n");
  expect(existsSync(join(home, "ran"))).toBe(false);
});

test("Bridge health colours what asks for something, and nothing else", () => {
  const panel = readFileSync(join(import.meta.dir, "InboxPanel.qml"), "utf8");
  expect(panel).toContain("panel.host.bridgeHealth.stale) ? view.urgent : view.foreground");
  expect(panel).toMatch(/text: "Update Mac tools"; visible: !!\(panel\.host && panel\.host\.canUpdateMac\)/);
  const bar = readFileSync(join(import.meta.dir, "BarWidget.qml"), "utf8");
  expect(bar).toContain('execDetached(["omarchy-launch-floating-terminal-with-presentation", quoted + " --update"])');
});
