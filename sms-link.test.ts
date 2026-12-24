import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_LINK_CHARS, openSmsLink, parseSmsLink, refusalNote, showInBlip, type Runner } from "./sms-link";

const ok = (handle: string) => ({ ok: true, handle, digits: handle.replace(/^\+/, "") });
const no = (reason: string) => ({ ok: false, reason });

describe("an sms: link names exactly one phone number", () => {
  test("the forms a link arrives in all reach the same number", () => {
    for (const url of [
      "sms:+15551234567",
      "SMS:+15551234567",
      "sms://+15551234567",
      "sms:%2B15551234567",
      "sms:+1-555-123-4567",
      "sms:+1%20(555)%20123-4567",
      "sms:+15551234567?body=hello%20there",
      "sms:+15551234567&body=hello",          // iOS 8 and later
      "sms:+15551234567;body=hello",          // iOS before that
      "sms:+15551234567?&body=hello",
      "sms:/open?addresses=+15551234567&body=hello",
      "sms://open?body=hello&addresses=%2B15551234567",
      "smsto:+15551234567",
      "SMSTO:+15551234567:hello there",       // the QR-code form
      "  sms:+15551234567\n",
    ]) expect(parseSmsLink(url, "1")).toEqual(ok("+15551234567"));
  });

  test("a national number gets the country code New Conversation would give it", () => {
    expect(parseSmsLink("sms:5551234567", "1")).toEqual(ok("+15551234567"));
    expect(parseSmsLink("sms:(555)%20123-4567", "1")).toEqual(ok("+15551234567"));
    expect(parseSmsLink("sms:15551234567", "1")).toEqual(ok("+15551234567"));
    expect(parseSmsLink("sms:07700900123", "44")).toEqual(ok("+447700900123"));
    // Seven to nine digits under +1 could be several numbers. Never guess.
    expect(parseSmsLink("sms:5551234", "1")).toEqual(no("not-a-number"));
    expect(parseSmsLink("sms:123456789", "1")).toEqual(no("not-a-number"));
  });

  test("a short code is its own chat id and never gets a country code", () => {
    expect(parseSmsLink("sms:99123", "1")).toEqual(ok("99123"));
    expect(parseSmsLink("sms:611", "1")).toEqual(ok("611"));
    expect(parseSmsLink("sms:262966?body=STOP", "1")).toEqual(ok("262966"));
  });

  test("a number written with its + is taken as written, whatever the local code", () => {
    expect(parseSmsLink("sms:+298123456", "1")).toEqual(ok("+298123456"));   // nine digits, a real length
    expect(parseSmsLink("sms:+4712345678", "1")).toEqual(ok("+4712345678"));
    expect(parseSmsLink("sms:+123456", "1")).toEqual(no("not-a-number"));    // too short to be anyone
    expect(parseSmsLink("sms:+1234567890123456", "1")).toEqual(no("not-a-number"));
  });

  test("several recipients are refused, never narrowed to the first", () => {
    expect(parseSmsLink("sms:+15551234567,+15557654321", "1")).toEqual(no("several-recipients"));
    expect(parseSmsLink("sms:/open?addresses=+15551234567,+15557654321", "1")).toEqual(no("several-recipients"));
    expect(parseSmsLink("sms:+15551234567%2C+15557654321?body=hi", "1")).toEqual(no("several-recipients"));
  });

  test("a parameter that changes the destination is refused, not dropped", () => {
    // Dropping ";ext=89" would open a different number's conversation.
    expect(parseSmsLink("sms:+15551234567;ext=89", "1")).toEqual(no("not-a-number"));
    expect(parseSmsLink("sms:5551234;phone-context=+1555", "1")).toEqual(no("not-a-number"));
    expect(parseSmsLink("sms:5551234567 x89", "1")).toEqual(no("not-a-number"));
  });

  test("Apple links never discard a second address or extension after a semicolon", () => {
    const one = "sms:/open?addresses=+15551234567";
    for (const extra of [";ext=89", ";phone-context=+1", ";+15557654321", ";addresses=+15557654321"]) {
      expect(parseSmsLink(one + extra + "&body=hello", "1")).toEqual(no("not-a-number"));
    }
    expect(parseSmsLink(one + ";body=hello", "1")).toEqual(ok("+15551234567"));
  });

  test("anything that is not a phone number opens nothing", () => {
    expect(parseSmsLink("tel:+15551234567", "1")).toEqual(no("not-sms"));
    expect(parseSmsLink("https://example.com/sms:+15551234567", "1")).toEqual(no("not-sms"));
    expect(parseSmsLink("", "1")).toEqual(no("not-sms"));
    expect(parseSmsLink(undefined, "1")).toEqual(no("not-sms"));
    expect(parseSmsLink("sms:", "1")).toEqual(no("no-recipient"));
    expect(parseSmsLink("sms:?body=hello", "1")).toEqual(no("no-recipient"));
    expect(parseSmsLink("sms:/open?body=hello", "1")).toEqual(no("no-recipient"));
    expect(parseSmsLink("sms:someone@example.com", "1")).toEqual(no("not-a-number"));
    expect(parseSmsLink("sms:any;+;0123456789abcdef0123456789abcdef", "1")).toEqual(no("not-a-number"));
    expect(parseSmsLink("sms:+1555%ZZ1234567", "1")).toEqual(no("not-a-number"));      // not percent-encoding
    expect(parseSmsLink("sms:+1555123%0A4567", "1")).toEqual(no("not-a-number"));      // a newline inside
    expect(parseSmsLink("sms:$(id)", "1")).toEqual(no("not-a-number"));
    expect(parseSmsLink("sms:--help", "1")).toEqual(no("not-a-number"));
    expect(parseSmsLink("sms:+15551234567" + "?body=" + "a".repeat(MAX_LINK_CHARS), "1")).toEqual(no("too-long"));
  });
});

describe("the launcher asks the bar and says why when nothing opened", () => {
  type Call = { cmd: string; args: string[] };
  const recorder = (answers: Record<string, ReturnType<Runner>>) => {
    const calls: Call[] = [];
    const runner: Runner = (cmd, args) => { calls.push({ cmd, args }); return answers[cmd] ?? { status: 1 }; };
    return { calls, runner };
  };

  test("the number crosses as bare digits in its own argument, and the body never crosses", () => {
    const { calls, runner } = recorder({ "omarchy-shell": { status: 0, stdout: "shown\n" } });
    const notes: string[] = [];
    expect(openSmsLink("sms:+15551234567?body=meet%20at%20noon", runner, n => notes.push(n), "1")).toBe(0);
    expect(calls).toEqual([{ cmd: "omarchy-shell", args: ["nixfred.blip", "smslink", "15551234567"] }]);
    expect(JSON.stringify(calls)).not.toContain("noon");
    expect(notes).toEqual([]);
  });

  test("without omarchy-shell it calls qs on the shell Omarchy runs", () => {
    const missing = { status: null, error: Object.assign(new Error("spawn"), { code: "ENOENT" }) };
    const { calls, runner } = recorder({ "omarchy-shell": missing, qs: { status: 0, stdout: "shown" } });
    expect(showInBlip("99123", runner, { OMARCHY_PATH: "/opt/omarchy" })).toBe("shown");
    expect(calls[1]).toEqual({ cmd: "qs", args: ["-p", "/opt/omarchy/shell", "ipc", "call", "nixfred.blip", "smslink", "99123"] });
    const stock = recorder({ "omarchy-shell": missing, qs: { status: 0, stdout: "shown" } });
    showInBlip("99123", stock.runner, {});
    expect(stock.calls[1]!.args.slice(0, 2)).toEqual(["-p", "/usr/share/omarchy/shell"]);
  });

  test("a call that timed out is not repeated through qs", () => {
    const timedOut = { status: null, error: Object.assign(new Error("spawn"), { code: "ETIMEDOUT" }) };
    const { calls, runner } = recorder({ "omarchy-shell": timedOut, qs: { status: 0, stdout: "shown" } });
    expect(showInBlip("15551234567", runner, {})).toBe("");
    expect(calls.length).toBe(1);
  });

  test("only digits are ever handed to a command", () => {
    const { calls, runner } = recorder({ "omarchy-shell": { status: 0, stdout: "shown" } });
    for (const bad of ["+15551234567", "1555 1234567", "--help", "15551234567; id", "", "12", "1".repeat(16)])
      expect(showInBlip(bad, runner, {})).toBe("");
    expect(calls).toEqual([]);
  });

  test("a refused link runs nothing and the note never repeats the link", () => {
    const { calls, runner } = recorder({ "omarchy-shell": { status: 0, stdout: "shown" } });
    const notes: string[] = [];
    const secret = "sms:+15551234567,+15557654321?body=the%20door%20code%20is%204821";
    expect(openSmsLink(secret, runner, n => notes.push(n), "1")).toBe(64);
    expect(openSmsLink("sms:someone@example.com", runner, n => notes.push(n), "1")).toBe(64);
    expect(calls).toEqual([]);
    expect(notes).toEqual([refusalNote("several-recipients"), refusalNote("not-a-number")]);
    for (const n of notes) expect(n).not.toMatch(/555|4821|example|door/);
  });

  test("sms_links=off and a bar that does not answer are told apart", () => {
    const off = recorder({ "omarchy-shell": { status: 0, stdout: "blip: sms_links=off — set sms_links=on in ~/.config/blip/bridge.conf to open sms: links" } });
    const notes: string[] = [];
    expect(openSmsLink("sms:+15551234567", off.runner, n => notes.push(n), "1")).toBe(77);
    const down = recorder({ "omarchy-shell": { status: 1, stdout: "" } });
    expect(openSmsLink("sms:+15551234567", down.runner, n => notes.push(n), "1")).toBe(69);
    expect(notes).toEqual([refusalNote("off"), refusalNote("unreachable")]);
  });
});

describe("the bar opens an sms: link only when asked to, and only a conversation", () => {
  const widget = readFileSync(join(import.meta.dir, "BarWidget.qml"), "utf8");
  const setup = readFileSync(join(import.meta.dir, "scripts", "blip-setup"), "utf8");
  const fn = widget.slice(widget.indexOf("  function openSmsLink("), widget.indexOf("\n  }", widget.indexOf("  function openSmsLink(")));

  test("the IPC is one call into a function that checks sms_links first", () => {
    expect(widget).toContain("function smslink(number: string): string { return root.openSmsLink(number) }");
    expect(widget).toContain('root.smsLinks = TapbackActions.confOn(t, "sms_links")');
    expect(widget).toContain("root.smsLinks = false;");   // an unreadable bridge.conf turns it off
    const lines = fn.split("\n").filter(l => /^\s+(if|var|for|return|panelLoader)/.test(l));
    expect(lines[0]).toContain("if (!root.smsLinks) return root.smsLinksOff");
    // Digits only, before anything is opened: no group guid, no email, no text.
    expect(fn.indexOf("/^[0-9]{3,15}$/.test(digits)")).toBeGreaterThan(0);
    expect(fn.indexOf("/^[0-9]{3,15}$/.test(digits)")).toBeLessThan(fn.indexOf("panelLoader.item.open()"));
  });

  test("it shows a conversation and does nothing else", () => {
    // The same answer whether or not the conversation exists.
    expect(fn.match(/return "[^"]*"/g)).toEqual(['return "not a phone number"', 'return "no panel"', 'return "shown"']);
    expect(fn).not.toMatch(/composeField|composeAndSend|send\(|markAllRead|refresh\(/);
    // A full number gets its "+" back; a short code is its own chat id.
    expect(fn).toContain('digits.length > 6 ? "+" + digits : digits');
  });

  test("blip-setup registers the handler only with sms_links=on, and removes it otherwise", () => {
    const step = setup.slice(setup.indexOf("# 3b. sms: links"), setup.indexOf("blip_key_from() {"));
    expect(step).toContain('$1=="sms_links"{v=tolower($2)} END{print v}');
    expect(step).toContain('[[ "$sms_links_val" =~ ^(on|yes|true|1)$ ]]');
    expect(step).toContain('echo "Exec=bun $plugin_dir/sms-link.ts %u"');
    expect(step).toContain('echo "MimeType=x-scheme-handler/sms;x-scheme-handler/smsto;"');
    // The path lands in an Exec= line: only a plain absolute path may.
    expect(step).toContain('[[ "$plugin_dir" =~ ^/[A-Za-z0-9._/-]+$ ]]');
    expect(step.indexOf("elif [[ -e \"$sms_desktop\" ]]")).toBeGreaterThan(step.indexOf("xdg-mime default"));
    expect(step).toContain('rm -f -- "$sms_desktop"');
  });
});
