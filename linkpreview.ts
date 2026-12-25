#!/usr/bin/env bun
/**
 * Blip link previews — the card Messages did not make.
 *
 * Messages decorates a URL with an LPLinkMetadata balloon and Blip renders
 * that (thread.ts `link`). But most links never get one: a link inside a
 * sentence, an SMS/RCS message, anything sent from Android. On Fred's Mac 20
 * of 27 recent URL messages were bare. This fetches the page itself and
 * builds the same card from its Open Graph tags.
 *
 *   bun linkpreview.ts <url>
 *     → {"ok":true,"title":"…","summary":"…","host":"…","image":"file://…"}
 *
 * The fetch happens HERE, on the Linux box, not on the Mac: the Mac's job
 * is chat.db and AppleScript. The one exception is opt-in: with `mac_link_cards=on`
 * a link the reader sent, and a post on X, is asked of the Mac first (`macCard`).
 * It contacts the site directly — the same thing
 * Messages.app does when it builds a preview — so it is off by default for
 * nobody, and off entirely with `link_previews=off` in bridge.conf.
 *
 * Hardening, because the URL comes from a message a stranger can send:
 *   - http(s) only, no redirects to anything else, at most 3 hops;
 *   - the host must resolve to a PUBLIC address (no localhost, no 10./192.168,
 *     no 169.254 metadata service) — checked on every hop, so a redirect
 *     cannot walk us into the LAN;
 *   - HTML read up to 1 MB (prefix kept), image up to 5 MB, whole thing under ~10 s;
 *   - no cookies, no redirect credentials, no JS;
 *   - the image is content-sniffed (PNG/JPEG/GIF/WebP) before it is cached,
 *     and the cache extension follows the SNIFF, never the URL (war room #49).
 */
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import * as http from "node:http";
import * as https from "node:https";
import { isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import {
  closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync,
  renameSync, utimesSync, writeSync,
} from "node:fs";
import { join } from "node:path";
import { sweepStale } from "./avatar";
import { pathToFileURL } from "node:url";
import { shimPath } from "./shim-path";

const HOME = process.env.HOME ?? homedir();
export const PREVIEW_DIR = join(process.env.XDG_CACHE_HOME ?? join(HOME, ".cache"), "blip", "linkpreview");
export const CONF_PATH = `${HOME}/.config/blip/bridge.conf`;
/** A page's own card is stable; a week matches the attachment cache. */
export const PREVIEW_TTL_MS = 7 * 24 * 3600 * 1000;
/** "This page has no card" is only worth remembering briefly so transient errors recover. */
export const PREVIEW_NONE_TTL_MS = 30 * 60 * 1000;
export const HTML_MAX_BYTES = 1024 * 1024;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 8000;
export const MAX_HOPS = 6;
/** Sent so a site can identify Blip first. */
export const UA = "Mozilla/5.0 (X11; Linux x86_64) Blip/2.9 (+https://github.com/nixfred/blip) like Gecko";
/** Fallback preview-crawler UA (matching standard link-preview fetchers) when a site
 *  refuses or omits Open Graph metadata for the primary UA. */
export const PREVIEW_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

export interface Preview {
  ok: boolean;
  url: string;
  host: string;
  title: string;
  summary: string;
  image: string;   // file:// url, "" when the page has no usable image
  error: string;
  icon?: boolean;  // the image is the page's icon or a post's author: drawn small
  badge?: string;  // file:// url of the icon beside a picture: a post's card has both
  post?: boolean;  // a post on X: the summary is what it says, the title who wrote it
}

const fail = (url: string, error: string): Preview =>
  ({ ok: false, url, host: hostOf(url), title: "", summary: "", image: "", error });

export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./i, "").toLowerCase(); } catch { return ""; }
}

export function previewKey(url: string): string {
  return createHash("sha256").update(url.trim()).digest("hex").slice(0, 32);
}

function isPrivateIPv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;   // CGNAT / tailnet
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;                            // multicast + reserved
  return false;
}

function parseIPv6Hextets(raw: string): number[] | null {
  let s = raw.toLowerCase().replace(/^\[|\]$/g, "");
  if (s === "" || s.includes("%")) return null;
  const parts = s.split("::");
  if (parts.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok.includes(".")) {
        if (i !== tokens.length - 1 || isIP(tok) !== 4) return null;
        const oct = tok.split(".").map(Number);
        if (oct.length !== 4 || oct.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        out.push(((oct[0]! << 8) | oct[1]!) >>> 0, ((oct[2]! << 8) | oct[3]!) >>> 0);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };
  const left = parseSide(parts[0]!);
  if (!left) return null;
  if (parts.length === 1) return left.length === 8 ? left : null;
  const right = parseSide(parts[1]!);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

/**
 * True when this address must never be fetched. Blocks loopback, private,
 * link-local (169.254.169.254 is the cloud metadata service), unique-local,
 * multicast, transition prefixes (NAT64/6to4/Teredo/IPv4-compatible) and
 * unspecified ranges — an incoming message must not make Blip probe the
 * LAN it runs on.
 */
export function isPrivateAddress(ip: string): boolean {
  const bare = String(ip || "").replace(/^\[|\]$/g, "");
  const v = isIP(bare);
  if (v === 4) {
    const p = bare.split(".").map(Number);
    if (p.length !== 4) return true;
    return isPrivateIPv4Octets(p[0]!, p[1]!, p[2]!, p[3]!);
  }
  if (v === 6) {
    const h = parseIPv6Hextets(bare);
    if (!h) return true;
    const z04 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
    if (z04 && h[5] === 0) return true;                                     // ::/96 (::, ::1, deprecated IPv4-compat)
    if (z04 && h[5] === 0xffff) {                                           // ::ffff:0:0/96 IPv4-mapped
      return isPrivateIPv4Octets((h[6]! >> 8) & 0xff, h[6]! & 0xff, (h[7]! >> 8) & 0xff, h[7]! & 0xff);
    }
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) return true; // ::ffff:0:0:0/96
    if (h[0] === 0x0064 && h[1] === 0xff9b && ((h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) || h[2] === 0x0001)) return true; // NAT64 64:ff9b::/96 & 64:ff9b:1::/48
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
    if (h[0] === 0x2001 && (h[1] === 0 || h[1] === 0x0db8 || (h[1]! & 0xfff0) === 0x0010 || (h[1]! & 0xfff0) === 0x0020)) return true; // Teredo, doc, ORCHID
    if (h[0] === 0x2002) return true;                                       // 6to4 2002::/16
    if ((h[0]! & 0xfe00) === 0xfc00) return true;                           // fc00::/7 ULA
    if ((h[0]! & 0xffc0) === 0xfe80) return true;                           // fe80::/10 link-local
    if ((h[0]! & 0xffc0) === 0xfec0) return true;                           // fec0::/10 site-local
    if ((h[0]! & 0xff00) === 0xff00) return true;                           // ff00::/8 multicast
    return false;
  }
  return true;   // not an IP at all
}

export interface PinnedAddress { address: string; family: 4 | 6 }

/** Validate URL syntax, protocol, credentials, private hostnames, and DNS
 *  resolution, returning the exact vetted address list so the HTTP client can
 *  pin its socket directly without a second DNS lookup (blocks DNS rebinding). */
export async function resolveSafeUrl(
  raw: string,
  resolver = lookup,
  isPrivate: (ip: string) => boolean = isPrivateAddress,
): Promise<{ error: string; url?: URL; host?: string; pinned?: PinnedAddress[] }> {
  let u: URL;
  try { u = new URL(raw); } catch { return { error: "not a url" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { error: "only http(s)" };
  if (u.username || u.password) return { error: "credentials in url" };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) return { error: "private host" };
  const literalFamily = isIP(host);
  if (literalFamily === 4 || literalFamily === 6) {
    if (isPrivate(host)) return { error: "private address" };
    return { error: "", url: u, host, pinned: [{ address: host, family: literalFamily }] };
  }
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) return { error: "private host" };
  try {
    const all = await resolver(host, { all: true, verbatim: true } as never) as unknown as Array<{ address: string; family?: number }>;
    const list = Array.isArray(all) ? all : [all as unknown as { address: string; family?: number }];
    if (list.length === 0) return { error: "does not resolve" };
    const pinned: PinnedAddress[] = [];
    for (const a of list) {
      const addr = String(a?.address ?? "").replace(/^\[|\]$/g, "");
      const fam = isIP(addr);
      if ((fam !== 4 && fam !== 6) || isPrivate(addr)) return { error: "private address" };
      pinned.push({ address: addr, family: fam });
    }
    return { error: "", url: u, host, pinned };
  } catch { return { error: "does not resolve" }; }
}

/** http(s), a resolvable PUBLIC host, no credentials in the URL. */
export async function safeUrl(raw: string, resolver = lookup): Promise<string> {
  return (await resolveSafeUrl(raw, resolver)).error;
}

function meta(html: string, keys: string[]): string {
  for (const key of keys) {
    const k = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `<meta[^>]+(?:property|name)\\s*=\\s*["']${k}["'][^>]*>`,
      "gi",
    );
    for (const m of html.matchAll(re)) {
      const tag = m[0];
      const v = /content\s*=\s*"([^"]*)"/i.exec(tag)?.[1]
        ?? /content\s*=\s*'([^']*)'/i.exec(tag)?.[1]
        ?? /content\s*=\s*([^\s>]+)/i.exec(tag)?.[1];
      if (v && v.trim()) return decodeEntities(v.trim());
    }
  }
  return "";
}

function safeCodePoint(cp: number): string {
  if (!Number.isInteger(cp) || cp < 0x20 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return " ";
  return String.fromCodePoint(cp);
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp|#39);/gi, (m, e: string) => {
      const l = e.toLowerCase();
      if (l === "amp") return "&";
      if (l === "lt") return "<";
      if (l === "gt") return ">";
      if (l === "quot") return '"';
      if (l === "apos" || l === "#39") return "'";
      if (l === "nbsp") return " ";
      if (l.startsWith("#x")) return safeCodePoint(parseInt(l.slice(2), 16));
      if (l.startsWith("#")) return safeCodePoint(parseInt(l.slice(1), 10));
      return m;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Open Graph first, then Twitter cards, then the plain document. */
export function parseCard(html: string, base: string): { title: string; summary: string; image: string } {
  const title = meta(html, ["og:title", "twitter:title"])
    || decodeEntities((/<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(html)?.[1] ?? ""));
  const summary = meta(html, ["og:description", "twitter:description", "description"]);
  const rawImg = meta(html, ["og:image:secure_url", "og:image:url", "og:image", "twitter:image", "twitter:image:src"]);
  let image = "";
  if (rawImg) {
    try { image = new URL(rawImg, base).href; } catch { image = ""; }
    if (image && !/^https?:/i.test(image)) image = "";
  }
  return { title: title.slice(0, 200), summary: summary.slice(0, 400), image };
}

/** A post on X → what X's own public embed service says about it. The page itself is an empty shell titled "X" for
 *  anything but a browser that runs scripts. Only the post's number and author go along, never the rest of the link. */
export function postEmbedUrl(url: string): string {
  const m = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,20})\/status\/(\d{1,20})(?:[/?#]|$)/i.exec(url.trim());
  return m ? `https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(`https://x.com/${m[1]}/status/${m[2]}`)}` : "";
}

/** The post itself, without what the sharer's app hung on the link. */
export function postUrl(url: string): string {
  const embed = postEmbedUrl(url);
  return embed ? new URL(embed).searchParams.get("url") ?? "" : "";
}

export const MAC_TIMEOUT_MS = 30000;
const MAC_MAX_BYTES = 8 * 1024 * 1024;

/** The card Messages itself would have made, from the Mac's `link-card`: Apple's own framework, which sites answer in
 *  full (X gives it the author's photo and the picture). null when the Mac has none, is away, or is older than the tool.
 *  Opt-in (`mac_link_cards=on`), and not for any address: link-card holds every host and redirect to the rules above, but
 *  what a page's own scripts do there cannot be watched, so fetchPreview asks only about links the reader sent, and posts on X. The address goes on stdin. */
export function macCard(url: string, cmd = shimPath("link-card"), timeout = MAC_TIMEOUT_MS):
  Promise<{ title: string; summary: string; bytes: Uint8Array | null; ext: string; icon: boolean; badge: Uint8Array | null } | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const child = spawn(cmd, [], { stdio: ["pipe", "pipe", "ignore"] });
    const timer = setTimeout(() => { child.kill(); resolve(null); }, timeout);
    const none = () => { clearTimeout(timer); resolve(null); };
    child.on("error", none);
    child.stdin.on("error", () => {});
    child.stdout.on("data", (c: Buffer) => {
      total += c.length;
      if (total > MAC_MAX_BYTES) { child.kill(); none(); } else chunks.push(c);
    });
    child.on("close", (code) => {
      if (code !== 0) return none();
      clearTimeout(timer);
      try {
        const d = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        const tidy = (v: unknown, most: number) => String(v ?? "").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ")
          .replace(/ *\n */g, "\n").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, most);
        let bytes: Uint8Array | null = null, ext = "", icon = false, badge: Uint8Array | null = null;
        for (const key of ["image", "icon"]) {
          const b = Buffer.from(String(d[key] ?? ""), "base64");
          const kind = b.length > IMAGE_MAX_BYTES ? "" : sniffImage(b);
          if (kind && bytes) badge = b;
          else if (kind) { bytes = b; ext = kind; icon = key === "icon"; }
        }
        const title = tidy(d.title, 300), summary = tidy(d.summary, 800);
        resolve(d.ok === true && (title || summary) ? { title, summary, bytes, ext, icon, badge } : null);
      } catch { resolve(null); }
    });
    child.stdin.end(url);
  });
}

/** That answer as a card: the words, their line breaks kept, and "Name (@handle)" as Messages writes it. */
export function parsePost(json: string): { title: string; summary: string; image: string } | null {
  let d: { author_name?: unknown; author_url?: unknown; html?: unknown } | null;
  try { d = JSON.parse(json); } catch { return null; }
  if (!d || typeof d !== "object" || typeof d.html !== "string") return null;
  const handle = /^https:\/\/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,20})$/i.exec(String(d.author_url ?? ""))?.[1] ?? "";
  const name = String(d.author_name ?? "").replace(/\s+/g, " ").trim();
  if (!handle && !name) return null;
  const words = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(d.html)?.[1] ?? "";
  const summary = words.split(/<br\s*\/?>/i)
    .map((line) => decodeEntities(line.replace(/<[^>]*>/g, "")))
    .join("\n")
    // the post's own picture, or a page it links to, is a bare short link at the end
    .replace(/(?:\s*(?:pic\.(?:x|twitter)\.com|https:\/\/t\.co)\/\w+)+\s*$/i, "")
    .trim();
  return { title: (name && handle ? `${name} (@${handle})` : name || `@${handle}`).slice(0, 200), summary: summary.slice(0, 600), image: "" };
}

/** X's empty page: a card that says only "X" says nothing. */
export function emptyShell(url: string, card: { title: string; summary: string }): boolean {
  return /^(?:mobile\.)?(?:x|twitter)\.com$/.test(hostOf(url)) && /^(?:x|twitter)?$/i.test(card.title.trim()) && !card.summary;
}

/** PNG / JPEG / GIF / WebP → its extension. "" for anything else. */
export function sniffImage(b: Uint8Array): string {
  if (b.length < 12) return "";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "webp";
  return "";
}

/** `link_previews=off` in bridge.conf turns this off. Parsed, never sourced. */
export function previewsEnabled(path = CONF_PATH): boolean {
  return switchOn("link_previews", true, path);
}

/** `mac_link_cards=on` lets the Mac make the cards `macCard` is about. The shim refuses the tool without it too. */
export function macCardsEnabled(path = CONF_PATH): boolean {
  return switchOn("mac_link_cards", false, path);
}

function switchOn(key: string, fallback: boolean, path: string): boolean {
  let enabled = fallback;
  try {
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, "");
      const m = /^\s*([a-z_]+)\s*=\s*['"]?([A-Za-z0-9]+)['"]?\s*$/.exec(line);
      if (m && m[1] === key) enabled = fallback ? !/^(off|no|false|0)$/i.test(m[2]!) : /^(on|yes|true|1)$/i.test(m[2]!);
    }
  } catch { /* no conf: as it comes */ }
  return enabled;
}

function fresh(path: string, ttl: number): boolean {
  try {
    const st = lstatSync(path);
    return st.isFile() && Date.now() - st.mtimeMs < ttl;
  } catch { return false; }
}

function writeAtomic(path: string, bytes: Uint8Array | string): void {
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const buf = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes;
  const fd = openSync(tmp, "wx", 0o600);
  let moved = false;
  try {
    try {
      let off = 0;
      while (off < buf.length) {
        const n = writeSync(fd, buf, off, buf.length - off);
        if (n <= 0) throw new Error("short write");
        off += n;
      }
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
    moved = true;
  } finally {
    if (!moved) {
      try { unlinkSync(tmp); } catch {}
    }
  }
}

export interface PinnedResponse {
  status: number;
  url: string;
  contentType: string;
  body: Uint8Array;
}

/** Fetch a URL over node:http/https with DNS pinned on every redirect hop to
 *  the exact IP list vetted by resolveSafeUrl(). Enforces both redirect hop
 *  limit and byte cap under a single per-hop deadline. */
export async function fetchPinned(
  url: string,
  opts: {
    timeout?: number;
    cap: number;
    truncate?: boolean;
    userAgent?: string;
    acceptContentType?: (ctype: string) => boolean;
    resolver?: typeof lookup;
    isPrivate?: (ip: string) => boolean;
  },
): Promise<PinnedResponse | null> {
  const timeout = opts.timeout ?? FETCH_TIMEOUT_MS;
  const resolver = opts.resolver ?? lookup;
  const isPrivate = opts.isPrivate ?? isPrivateAddress;
  const truncate = opts.truncate === true;
  const userAgent = opts.userAgent ?? UA;
  let current = url;

  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const vetted = await resolveSafeUrl(current, resolver, isPrivate);
    if (vetted.error || !vetted.url || !vetted.pinned?.length) return null;
    const u = vetted.url;
    const pinned = vetted.pinned;
    const sniHost = isIP(vetted.host ?? "") ? undefined : vetted.host;

    const step = await new Promise<
      | { kind: "redirect"; location: string }
      | { kind: "ok"; res: PinnedResponse }
      | { kind: "fail" }
    >((resolve) => {
      let settled = false;
      const finish = (v: { kind: "redirect"; location: string } | { kind: "ok"; res: PinnedResponse } | { kind: "fail" }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(v);
      };

      const mod = u.protocol === "https:" ? https : http;
      const req = mod.request(u, {
        method: "GET",
        headers: {
          "user-agent": userAgent,
          accept: "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5",
          "accept-language": "en-US,en;q=0.9",
          "accept-encoding": "gzip, deflate, br",
        },
        ...(u.protocol === "https:" && sniHost ? { servername: sniHost } : {}),
        lookup: (_hostname, lookupOpts, cb) => {
          if ((lookupOpts as { all?: boolean } | undefined)?.all) {
            (cb as (err: null, addresses: PinnedAddress[]) => void)(null, pinned);
          } else {
            (cb as (err: null, address: string, family: number) => void)(null, pinned[0]!.address, pinned[0]!.family);
          }
        },
      }, (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          const rawLoc = res.headers.location;
          const loc = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
          res.destroy();
          if (!loc) return finish({ kind: "fail" });
          return finish({ kind: "redirect", location: loc });
        }
        if (status < 200 || status >= 300) {
          res.destroy();
          return finish({ kind: "fail" });
        }
        const rawCt = res.headers["content-type"];
        const contentType = (Array.isArray(rawCt) ? rawCt[0] : rawCt ?? "").toLowerCase();
        if (opts.acceptContentType && !opts.acceptContentType(contentType)) {
          res.destroy();
          return finish({ kind: "fail" });
        }
        const rawLen = res.headers["content-length"];
        const len = Number(Array.isArray(rawLen) ? rawLen[0] : rawLen ?? "0");
        if (!truncate && Number.isFinite(len) && len > opts.cap) {
          res.destroy();
          return finish({ kind: "fail" });
        }
        const rawEnc = res.headers["content-encoding"];
        const enc = (Array.isArray(rawEnc) ? rawEnc[0] : rawEnc ?? "").toLowerCase().trim();
        let stream: NodeJS.ReadableStream = res;
        let decoder: ReturnType<typeof createGunzip> | ReturnType<typeof createInflate> | ReturnType<typeof createBrotliDecompress> | null = null;
        if (enc === "gzip" || enc === "x-gzip") decoder = createGunzip();
        else if (enc === "deflate") decoder = createInflate();
        else if (enc === "br") decoder = createBrotliDecompress();
        if (decoder) {
          res.pipe(decoder);
          stream = decoder;
        }
        const chunks: Uint8Array[] = [];
        let total = 0;
        let truncated = false;
        const finishOk = () => {
          const body = new Uint8Array(total);
          let at = 0;
          for (const c of chunks) { body.set(c, at); at += c.length; }
          finish({ kind: "ok", res: { status, url: current, contentType, body } });
        };
        stream.on("data", (chunk: Buffer | Uint8Array | string) => {
          if (settled) return;
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          if (total + buf.length > opts.cap) {
            if (truncate) {
              const take = opts.cap - total;
              if (take > 0) {
                chunks.push(buf.subarray(0, take));
                total += take;
              }
              truncated = true;
              decoder?.destroy();
              res.destroy();
              req.destroy();
              return finishOk();
            }
            decoder?.destroy();
            res.destroy();
            req.destroy();
            return finish({ kind: "fail" });
          }
          total += buf.length;
          chunks.push(buf);
        });
        stream.on("end", () => {
          if (!truncated && !decoder && !res.complete) return finish({ kind: "fail" });
          finishOk();
        });
        stream.on("error", () => { if (!truncated) finish({ kind: "fail" }); });
        res.on("error", () => { if (!truncated) finish({ kind: "fail" }); });
        res.on("aborted", () => { if (!truncated) finish({ kind: "fail" }); });
      });

      // The deadline stays armed until the BODY is consumed: a server that sends
      // headers promptly and then holds the stream open used to park this process
      // forever, and the widget's preview queue behind it (Astra #20).
      const timer = setTimeout(() => {
        req.destroy(new Error("timeout"));
        finish({ kind: "fail" });
      }, timeout);
      req.on("error", () => finish({ kind: "fail" }));
      req.end();
    });

    if (step.kind === "redirect") {
      try { current = new URL(step.location, current).href; } catch { return null; }
      continue;                       // re-checked against the private ranges next loop
    }
    return step.kind === "ok" ? step.res : null;
  }
  return null;
}

/** `mine`: the reader sent this link. */
export async function fetchPreview(url: string, mine = false): Promise<Preview> {
  let u = url.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(u) && /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]|$)/i.test(u)) {
    u = `https://${u}`;
  }
  if (!previewsEnabled()) return fail(u, "link previews are off (bridge.conf)");
  const why = postUrl(u) ? "" : await safeUrl(u);   // (a post is asked of X by name, never of an address)
  if (why) return fail(u, why);
  const mac = macCardsEnabled() ? postUrl(u) || (mine ? u : "") : "";   // what the Mac is asked for

  mkdirSync(PREVIEW_DIR, { recursive: true, mode: 0o700 });
  const base = join(PREVIEW_DIR, previewKey(u));
  const metaFile = `${base}.json`;
  const noneFile = `${base}.none`;
  if (fresh(metaFile, PREVIEW_TTL_MS)) {
    try {
      const kept = JSON.parse(readFileSync(metaFile, "utf8")) as Preview;
      // A post without a picture came from the embed service while the Mac was away: ask again before long.
      const whole = !mac || !kept.post || !!kept.image || fresh(metaFile, PREVIEW_NONE_TTL_MS);
      if (whole && !emptyShell(u, kept)) return { ...kept, url: u, error: "" };
    } catch { /* refetch */ }
  }
  if (fresh(noneFile, PREVIEW_NONE_TTL_MS)) return fail(u, "no card");

  const keep = (made: { title: string; summary: string }, picture: string, extra: Partial<Preview>): Preview => {
    const out: Preview = { ok: true, url: u, host: hostOf(u), title: made.title, summary: made.summary, image: picture, error: "", ...extra };
    // The URL came out of a message; the cache file is named by its hash so the
    // URL itself never lands on disk. The caller re-attaches it (Astra #6).
    writeAtomic(metaFile, JSON.stringify({ ...out, url: "" }));
    sweepStale(PREVIEW_DIR, PREVIEW_TTL_MS * 2);   // bounded: expired cards, images and markers go (Astra B#8)
    const now = new Date();
    utimesSync(metaFile, now, now);
    return out;
  };

  const made = mac ? await macCard(mac) : null;
  if (made && !emptyShell(u, made)) {
    let picture = "";
    if (made.bytes) {
      writeAtomic(`${base}.${made.ext}`, made.bytes);
      picture = pathToFileURL(`${base}.${made.ext}`).href;
    }
    let badge = "";
    if (made.badge && postUrl(u)) {
      const file = `${base}-icon.${sniffImage(made.badge)}`;
      writeAtomic(file, made.badge);
      badge = pathToFileURL(file).href;
    }
    return keep(made, picture, { ...(badge ? { badge } : {}), ...(postUrl(u) ? { post: true } : {}), ...(made.icon ? { icon: true } : {}) });
  }

  const htmlOpts = {
    timeout: FETCH_TIMEOUT_MS,
    cap: HTML_MAX_BYTES,
    truncate: true,
    acceptContentType: (ct: string) => /^(text\/html|application\/xhtml)/.test(ct),
  };
  const embed = postEmbedUrl(u);
  const said = embed ? await fetchPinned(embed, {
    timeout: FETCH_TIMEOUT_MS, cap: HTML_MAX_BYTES, userAgent: UA,
    acceptContentType: (ct) => ct.startsWith("application/json"),
  }) : null;
  const post = said ? parsePost(new TextDecoder("utf-8", { fatal: false }).decode(said.body)) : null;
  let got = said && post ? said : await fetchPinned(u, { ...htmlOpts, userAgent: UA });
  let card = post ? post : got ? parseCard(new TextDecoder("utf-8", { fatal: false }).decode(got.body), got.url || u) : null;
  if (!card || (!card.title && !card.summary && !card.image)) {
    const retry = await fetchPinned(u, { ...htmlOpts, userAgent: PREVIEW_UA });
    if (retry) {
      got = retry;
      card = parseCard(new TextDecoder("utf-8", { fatal: false }).decode(retry.body), retry.url || u);
    }
  }
  if (!got || !card || (!post && emptyShell(u, card))) {
    writeAtomic(noneFile, "");
    return fail(u, "no card");
  }

  let image = "";
  if (card.image) {
    const igot = await fetchPinned(card.image, {
      timeout: FETCH_TIMEOUT_MS,
      cap: IMAGE_MAX_BYTES,
      userAgent: PREVIEW_UA,
      acceptContentType: (ct) => ct.startsWith("image/"),
    });
    if (igot) {
      const ext = sniffImage(igot.body);
      if (ext) {
        const file = `${base}.${ext}`;
        writeAtomic(file, igot.body);
        image = pathToFileURL(file).href;
      }
    }
  }
  if (!card.title && !card.summary && !image) {
    writeAtomic(noneFile, "");
    return fail(u, "no card");
  }
  return keep(card, image, post ? { post: true } : {});
}

if (import.meta.main) {
  (async () => {
    try {
      // `--stdin`: the URL is message content and never rides argv (BlipView).
      const arg = process.argv[2] ?? "";
      // A second line, "mine", says the reader sent the link.
      const [url = "", whose = ""] = arg === "--stdin" ? (await Bun.stdin.text()).split("\n") : [arg];
      console.log(JSON.stringify(await fetchPreview(url.trim(), whose.trim() === "mine")));
    } catch (e) {
      console.log(JSON.stringify(fail(process.argv[2] ?? "", String(e))));
    }
  })();
}
