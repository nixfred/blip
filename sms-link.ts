#!/usr/bin/env bun
/**
 * Blip sms: links — `xdg-open sms:+15551234567` shows that conversation.
 *
 *   bun sms-link.ts <url>      what blip-sms.desktop runs, with %u
 *
 * Reads ONE phone number out of the link and asks the running bar to show
 * that conversation (IPC `smslink`, which answers only with `sms_links=on` in
 * bridge.conf). That is all the number-only path can do: nothing is sent, nothing is read
 * back, and the bar's answer is the same whether or not the conversation
 * exists.
 *
 * By default the body is dropped. With the private draft socket enabled, a
 * valid body is sent only through that socket, never to qs or another argv.
 *
 * Several recipients are refused, never narrowed to the first one: a link
 * meant for a group must not open a 1:1 with whoever happened to be listed
 * first.
 */

import { defaultCountryCode, normalizeHandle } from "./contact-search";
import { spawnSync } from "node:child_process";
import { extractSmsBody, normalizeSmsUri } from "./sms-draft";
import { draftSocketPath, deliverSmsDraft } from "./sms-draft-socket";

/** Longer than any real sms: link; a bound on what gets parsed at all. */
export const MAX_LINK_CHARS = 2048;

export type SmsLinkRefusal = "not-sms" | "too-long" | "no-recipient" | "several-recipients" | "not-a-number";

export type SmsLink =
  /** `handle` is the chat id (`+15551234567`, or a short code as it is);
   *  `digits` is the same without the "+", which is what crosses IPC. */
  | { ok: true; handle: string; digits: string }
  | { ok: false; reason: SmsLinkRefusal };

const refuse = (reason: SmsLinkRefusal): SmsLink => ({ ok: false, reason });

/** The recipient part of the link, still percent-encoded, or null when the
 *  link carries a parameter that would change who it reaches. */
function recipientPart(scheme: string, rest: string): string | null {
  // Apple's form: sms:/open?addresses=+15551234567,+15557654321&body=…
  const open = /^\/?open\?(.*)$/i.exec(rest);
  if (open) {
    const found: string[] = [];
    // Only the legacy ;body= separator can safely end an address.
    // Splitting arbitrary semicolons can silently discard a recipient or extension.
    if (/;(?!body=)/i.test(open[1]!)) return null;
    for (const pair of open[1]!.split(/[&;]/)) {
      const eq = pair.indexOf("=");
      if (eq > 0 && pair.slice(0, eq).toLowerCase() === "addresses") found.push(pair.slice(eq + 1));
    }
    if (found.length > 1) return null;
    return found[0] ?? "";
  }
  // SMSTO:<number>:<message>, the QR-code form.
  if (scheme === "smsto") rest = rest.split(":")[0]!;
  // sms:<number>?body=…, and iOS's older "&body=" and ";body=".
  const addr = rest.split(/[?&]/)[0]!;
  const semi = addr.indexOf(";");
  if (semi < 0) return addr;
  // ";body=" is a message. Any other parameter (";ext=", ";phone-context=")
  // names a DIFFERENT destination, and dropping it would dial another number.
  return /^;body=/i.test(addr.slice(semi)) ? addr.slice(0, semi) : null;
}

/** Parse an sms: / smsto: link to exactly one phone number. Pure. */
export function parseSmsLink(url: unknown, cc: string = defaultCountryCode()): SmsLink {
  const raw = String(url ?? "").trim();
  if (raw.length > MAX_LINK_CHARS) return refuse("too-long");
  const m = /^(sms|smsto):(.*)$/is.exec(normalizeSmsUri(raw));
  if (!m) return refuse("not-sms");
  const part = recipientPart(m[1]!.toLowerCase(), m[2]!.replace(/^\/\//, ""));
  if (part === null) return refuse("not-a-number");
  let decoded: string;
  try { decoded = decodeURIComponent(part); } catch { return refuse("not-a-number"); }
  const recipients = decoded.split(",").map(r => r.trim()).filter(r => r !== "");
  if (recipients.length === 0) return refuse("no-recipient");
  if (recipients.length > 1) return refuse("several-recipients");
  const one = recipients[0]!;
  // Digits and the separators people write numbers with. No letters: an
  // address that is not a phone number is not an sms: destination.
  if (!/^\+?[0-9(][0-9(). -]{1,30}$/.test(one)) return refuse("not-a-number");
  const digits = one.replace(/\D/g, "");
  if (one.startsWith("+")) {
    return digits.length >= 7 && digits.length <= 15 ? { ok: true, handle: "+" + digits, digits } : refuse("not-a-number");
  }
  // A short code (99123) is its own chat id and never gets a country code.
  if (digits.length >= 3 && digits.length <= 6) return { ok: true, handle: digits, digits };
  // A national number: the same rule as a number typed into New Conversation,
  // which returns "" rather than guess at an ambiguous one.
  const handle = normalizeHandle(one, cc);
  const normDigits = handle.startsWith("+") ? handle.slice(1) : "";
  return normDigits.length >= 7 && normDigits.length <= 15
    ? { ok: true, handle, digits: normDigits }
    : refuse("not-a-number");
}

export type Runner = (cmd: string, args: string[]) => { status: number | null; stdout?: string | Buffer | null; error?: unknown };

const MODULE = "nixfred.blip";

/** Ask the bar to show the conversation. `omarchy-shell` is Omarchy's own
 *  path to the shell that is actually running; `qs` is the fallback where it
 *  is missing. The number is its own argv element and nothing but digits. */
export function showInBlip(digits: string, runner: Runner, env: Record<string, string | undefined> = process.env): string {
  if (!/^[0-9]{3,15}$/.test(digits)) return "";
  let r = runner("omarchy-shell", [MODULE, "smslink", digits]);
  // Only when omarchy-shell is not installed. After a timeout the call may
  // already have run, and a second one would only repeat it.
  if ((r.error as { code?: string } | undefined)?.code === "ENOENT") {
    r = runner("qs", ["-p", (env.OMARCHY_PATH || "/usr/share/omarchy") + "/shell", "ipc", "call", MODULE, "smslink", digits]);
  }
  return r.error || r.status !== 0 ? "" : String(r.stdout ?? "").trim();
}

/** What the user is told when a link opens nothing. Never the link or any
 *  part of it: Omarchy's notification daemon writes toast bodies to disk. */
export function refusalNote(reason: SmsLinkRefusal | "off" | "unreachable"): string {
  switch (reason) {
    case "off": return "sms: links are off. Set sms_links=on in ~/.config/blip/bridge.conf.";
    case "unreachable": return "Blip is not running, so the sms: link was not opened.";
    case "several-recipients": return "That sms: link names several people. Blip opens links to one number.";
    case "too-long": return "That sms: link is too long to be a phone number.";
    default: return "That sms: link does not name a phone number Blip can open.";
  }
}

/** The whole launcher. Returns the exit status: 0 shown, 64 not a usable
 *  link, 77 sms_links is off, 69 the bar did not answer. */
export function openSmsLink(url: unknown, runner: Runner, notify: (note: string) => void,
                            cc: string = defaultCountryCode(), env: Record<string, string | undefined> = process.env): number {
  const link = parseSmsLink(url, cc);
  if (!link.ok) { notify(refusalNote(link.reason)); return 64; }
  const answer = showInBlip(link.digits, runner, env);
  if (answer === "shown") return 0;
  if (/sms_links=off/.test(answer)) { notify(refusalNote("off")); return 77; }
  notify(refusalNote("unreachable"));
  return 69;
}

async function main() {
  const run: Runner = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
  const notify = (note: string) => { spawnSync("notify-send", ["-a", "Blip", "--", "Blip", note], { stdio: "ignore", timeout: 3000 }); };
  // Exactly one argument, the %u. More than one is not what the handler passes.
  if (process.argv.length !== 3) process.exit(64);
  const url = process.argv[2]!;
  const link = parseSmsLink(url);
  const body = link.ok ? extractSmsBody(url) : null;
  const path = body !== null ? draftSocketPath() : null;
  if (link.ok && body !== null && path) {
    const result = await deliverSmsDraft(path, { digits: link.digits, body });
    if (result === "shown") process.exit(0);
    if (result === "kept") {
      notify("SMS draft not inserted. An existing draft or conversation is being kept.");
      process.exit(77);
    }
    if (result === "uncertain") {
      notify("Blip did not confirm the SMS draft. Check the composer before trying again.");
      process.exit(69);
    }
  }
  process.exit(openSmsLink(url, run, notify));
}

if (import.meta.main) void main().catch(() => { process.exit(69); });
