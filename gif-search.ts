#!/usr/bin/env bun
/**
 * Blip GIF search & staging helper.
 *
 * Supports three searchable sources:
 *   - Online: KLIPY v2 (api.klipy.com) and GIPHY v1 (api.giphy.com) with
 *     bring-your-own free API key in ~/.config/blip/gif.conf (0600) or env
 *     (KLIPY_API_KEY / GIPHY_API_KEY). Tenor was shut down June 30, 2026.
 *   - Recent: last 24 GIFs staged on this machine (~/.local/state/blip/gif-recents.json).
 *   - Local:  local .gif library (~/Pictures/GIFs and ~/.local/share/blip/gifs),
 *     searchable by filename with zero API key or network traffic.
 *
 * Security & privacy invariants:
 *   - Search queries, API keys, and GIF URLs arrive ONLY on stdin JSON, never argv.
 *   - API keys are stored 0600 atomically and never echoed to stdout or error messages.
 *   - Every online API & CDN hop requires HTTPS, a strict provider host allowlist
 *     (*.klipy.com / *.giphy.com), and public-IP DNS pinning via resolveSafeUrl().
 *   - Downloaded GIFs are magic-byte verified (GIF87a / GIF89a), capped at 15 MB
 *     (automatically falling back to a smaller variant when needed), and staged
 *     0600 in $XDG_RUNTIME_DIR/blip/draft-*.gif (auto-GC'd by paste.ts).
 */

import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import * as https from "node:https";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { isPrivateAddress, resolveSafeUrl, type PinnedAddress } from "./linkpreview";
import { DRAFT_DIR, gcDrafts } from "./paste";

const HOME = process.env.HOME ?? homedir();
export const GIF_CONF_PATH = join(process.env.XDG_CONFIG_HOME ?? join(HOME, ".config"), "blip", "gif.conf");
export const BRIDGE_CONF_PATH = join(process.env.XDG_CONFIG_HOME ?? join(HOME, ".config"), "blip", "bridge.conf");
export const GIF_RECENTS_PATH = join(process.env.XDG_STATE_HOME ?? join(HOME, ".local", "state"), "blip", "gif-recents.json");
export const DEFAULT_LOCAL_GIF_DIRS = [
  join(HOME, "Pictures", "GIFs"),
  join(process.env.XDG_DATA_HOME ?? join(HOME, ".local", "share"), "blip", "gifs"),
];

export const SEARCH_TIMEOUT_MS = 8_000;
export const DOWNLOAD_TIMEOUT_MS = 15_000;
export const SEARCH_MAX_BYTES = 2 * 1024 * 1024;
export const GIF_MAX_BYTES = 15 * 1024 * 1024;
export const LOCAL_GIF_MAX_BYTES = 25 * 1024 * 1024;
export const MAX_GIF_HOPS = 3;
export const MAX_RESULTS = 24;
export const MAX_RECENTS = 24;
export const MAX_LOCAL_GIFS = 200;
export const GIF_UA = "Blip/3.7 (+https://github.com/nixfred/blip)";

export type GifProvider = "klipy" | "giphy";
export type GifSource = GifProvider | "local";
export type GifPreference = "auto" | GifSource;
export type GifRating = "g" | "pg" | "pg-13" | "r";
export type GifTab = "online" | "recent" | "local";

export interface GifConfig {
  provider: GifPreference;
  klipyKey: string;
  giphyKey: string;
  rating: GifRating;
  localDirs: string[];
}

export interface GifItem {
  id: string;
  title: string;
  provider: GifSource;
  previewUrl: string;
  sendUrl: string;
  fallbackUrl?: string;
  localPath?: string;
  width: number;
  height: number;
}

export interface GifRecent extends GifItem {
  usedAt: number;
}

export interface GifStatus {
  ok: true;
  activeProvider: GifProvider | "none";
  preferredProvider: GifPreference;
  hasKlipyKey: boolean;
  hasGiphyKey: boolean;
  rating: GifRating;
  localDirs: string[];
  localCount: number;
  recentCount: number;
}

export interface GifSearchResult {
  ok: boolean;
  tab: GifTab;
  provider: GifSource | "none";
  items: GifItem[];
  nextCursor: string;
  hasKey: boolean;
  error: string;
}

export interface GifDownloadResult {
  ok: boolean;
  path: string;
  label: string;
  bytes: number;
  width: number;
  height: number;
  error: string;
}

export interface AllowedFetchResponse {
  status: number;
  url: string;
  contentType: string;
  body: Uint8Array;
}

export type GifFetcher = (
  url: string,
  provider: GifProvider,
  opts: { timeout: number; maxBytes: number; accept: string },
) => Promise<AllowedFetchResponse | { error: string }>;

const KEY_RE = /^[A-Za-z0-9._~-]{8,256}$/;
const WHITESPACE_CONTROL_RE = /[\r\n\t]+/g;
const CONTROL_AND_BIDI_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

/** Strip control and bidi characters from external titles before display. */
export function cleanTitle(raw: unknown, fallback = "GIF"): string {
  const s = String(raw ?? "")
    .replace(WHITESPACE_CONTROL_RE, " ")
    .replace(CONTROL_AND_BIDI_RE, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return s || fallback;
}

/** Friendly ASCII filename label for a staged GIF chip (always ends in .gif). */
export function gifDraftLabel(title: string, fallbackName = ""): string {
  const rawBase = title.trim() || fallbackName.replace(/\.gif$/i, "").trim();
  const slug = rawBase
    .replace(CONTROL_AND_BIDI_RE, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${slug || "animation"}.gif`;
}

/** True when `bytes` starts with GIF87a or GIF89a magic bytes. */
export function isGifBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false;
  return (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  );
}

/** Read width and height from a GIF logical screen descriptor (bytes 6..9). */
export function gifDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (!isGifBytes(bytes) || bytes.length < 10) return { width: 200, height: 150 };
  const width = bytes[6]! | (bytes[7]! << 8);
  const height = bytes[8]! | (bytes[9]! << 8);
  if (width < 1 || height < 1 || width > 16384 || height > 16384) return { width: 200, height: 150 };
  return { width, height };
}

/**
 * Strict HTTPS + provider host allowlist for both API calls and CDN media URLs.
 * Blocks HTTP downgrades, credentials, non-443 ports, IP literals, and lookalike suffixes.
 */
export function isAllowedGifUrl(raw: string, provider: GifProvider): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  if (u.port !== "" && u.port !== "443") return false;
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host || isIP(host) !== 0) return false;
  if (provider === "klipy") return host === "klipy.com" || host.endsWith(".klipy.com");
  if (provider === "giphy") return host === "giphy.com" || host.endsWith(".giphy.com");
  return false;
}

function expandHome(p: string, homeDir = HOME): string {
  const trimmed = p.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/")) return join(homeDir, trimmed.slice(2));
  return trimmed;
}

function parseKeyValueFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  let text = "";
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > 64 * 1024) return out;
    text = readFileSync(path, "utf8");
  } catch {
    return out;
  }
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    if (!/^[a-z0-9_]+$/.test(key)) continue;
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    } else {
      val = val.replace(/\s+#.*$/, "").trim();
    }
    out[key] = val;
  }
  return out;
}

function parsePreference(raw: string | undefined): GifPreference {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "klipy" || v === "giphy" || v === "local" || v === "auto") return v;
  return "auto";
}

function parseRating(raw: string | undefined): GifRating {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "g" || v === "pg" || v === "pg-13" || v === "r") return v;
  return "pg";
}

function normalizeKey(raw: string | undefined): string {
  const v = String(raw ?? "").trim();
  return KEY_RE.test(v) ? v : "";
}

/** Load GIF provider configuration from env, gif.conf, and bridge.conf fallback. */
export function loadGifConfig(opts?: {
  gifConfPath?: string;
  bridgeConfPath?: string;
  env?: Record<string, string | undefined>;
  defaultLocalDirs?: string[];
  homeDir?: string;
}): GifConfig {
  const env = opts?.env ?? process.env;
  const homeDir = opts?.homeDir ?? HOME;
  const bridge = parseKeyValueFile(opts?.bridgeConfPath ?? BRIDGE_CONF_PATH);
  const gif = parseKeyValueFile(opts?.gifConfPath ?? GIF_CONF_PATH);

  const klipyKey = normalizeKey(env.KLIPY_API_KEY) || normalizeKey(gif.klipy_key) || normalizeKey(bridge.klipy_key);
  const giphyKey = normalizeKey(env.GIPHY_API_KEY) || normalizeKey(gif.giphy_key) || normalizeKey(bridge.giphy_key);
  const provider = parsePreference(env.BLIP_GIF_PROVIDER || gif.provider || bridge.gif_provider);
  const rating = parseRating(env.BLIP_GIF_RATING || gif.rating || bridge.gif_rating);

  const rawDirs: string[] = [];
  for (const cand of [env.BLIP_GIF_DIR, gif.local_dir, bridge.gif_dir]) {
    if (cand && cand.trim()) {
      for (const part of cand.split(":")) {
        const expanded = expandHome(part, homeDir);
        if (expanded.startsWith("/")) rawDirs.push(resolve(expanded));
      }
    }
  }
  for (const d of opts?.defaultLocalDirs ?? DEFAULT_LOCAL_GIF_DIRS) {
    if (d.startsWith("/")) rawDirs.push(resolve(d));
  }
  const localDirs = [...new Set(rawDirs)];

  return { provider, klipyKey, giphyKey, rating, localDirs };
}

/** Pick the active online provider given config and an optional explicit request override. */
export function resolveOnlineProvider(config: GifConfig, requested?: string): GifProvider | "none" {
  const req = String(requested ?? "").trim().toLowerCase();
  if (req === "klipy") return config.klipyKey ? "klipy" : "none";
  if (req === "giphy") return config.giphyKey ? "giphy" : "none";
  if (config.provider === "klipy") return config.klipyKey ? "klipy" : config.giphyKey ? "giphy" : "none";
  if (config.provider === "giphy") return config.giphyKey ? "giphy" : config.klipyKey ? "klipy" : "none";
  if (config.klipyKey) return "klipy";
  if (config.giphyKey) return "giphy";
  return "none";
}

function writeAtomicPrivate(path: string, content: string): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
  const buf = Buffer.from(content, "utf8");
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
      try { unlinkSync(tmp); } catch { /* ignore */ }
    }
  }
}

/** Validate and save (or clear) a provider API key atomically in ~/.config/blip/gif.conf (0600). */
export function saveGifKey(
  provider: string,
  rawKey: string,
  confPath = GIF_CONF_PATH,
): { ok: boolean; error: string } {
  const p = String(provider ?? "").trim().toLowerCase();
  if (p !== "klipy" && p !== "giphy") {
    return { ok: false, error: "Provider must be klipy or giphy" };
  }
  const key = String(rawKey ?? "").trim();
  if (key !== "" && !KEY_RE.test(key)) {
    return { ok: false, error: "API key must be 8-256 characters (letters, numbers, . _ ~ -)" };
  }

  const existing = parseKeyValueFile(confPath);
  const next: Record<string, string> = { ...existing };
  const field = p === "klipy" ? "klipy_key" : "giphy_key";
  if (key === "") {
    delete next[field];
    if (next.provider === p) delete next.provider;
  } else {
    next[field] = key;
    next.provider = p;
  }

  const order = ["provider", "rating", "local_dir", "klipy_key", "giphy_key"];
  const lines = [
    "# Blip GIF search configuration (0600, managed by gif-search.ts)",
  ];
  const emitted = new Set<string>();
  for (const k of order) {
    if (next[k]) {
      lines.push(`${k}=${next[k]}`);
      emitted.add(k);
    }
  }
  for (const [k, v] of Object.entries(next)) {
    if (!emitted.has(k) && v) lines.push(`${k}=${v}`);
  }
  lines.push("");

  try {
    writeAtomicPrivate(confPath, lines.join("\n"));
    return { ok: true, error: "" };
  } catch (e) {
    return { ok: false, error: `Could not save GIF settings: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Fetch an HTTPS URL over node:https with:
 *   - strict provider host allowlist checked on EVERY hop,
 *   - DNS resolution vetted against private/LAN/metadata IPs and pinned on the socket,
 *   - redirect cap (MAX_GIF_HOPS), timeout, and decompressed byte cap.
 */
export async function fetchAllowedHttps(
  url: string,
  provider: GifProvider,
  opts: {
    timeout: number;
    maxBytes: number;
    accept: string;
    resolver?: typeof lookup;
    isPrivate?: (ip: string) => boolean;
  },
): Promise<AllowedFetchResponse | { error: string }> {
  const resolver = opts.resolver ?? lookup;
  const isPrivate = opts.isPrivate ?? isPrivateAddress;
  let current = url;

  for (let hop = 0; hop <= MAX_GIF_HOPS; hop++) {
    if (!isAllowedGifUrl(current, provider)) {
      return { error: "Blocked disallowed GIF host or scheme" };
    }
    const vetted = await resolveSafeUrl(current, resolver, isPrivate);
    if (vetted.error || !vetted.url || !vetted.pinned?.length) {
      return { error: `Blocked GIF host: ${vetted.error || "invalid host"}` };
    }
    const u = vetted.url;
    const pinned = vetted.pinned;
    const sniHost = vetted.host;

    const step = await new Promise<
      | { kind: "redirect"; location: string }
      | { kind: "ok"; res: AllowedFetchResponse }
      | { kind: "fail"; error: string }
    >((resolveStep) => {
      let settled = false;
      const finish = (
        v:
          | { kind: "redirect"; location: string }
          | { kind: "ok"; res: AllowedFetchResponse }
          | { kind: "fail"; error: string },
      ) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveStep(v);
      };

      const req = https.request(
        u,
        {
          method: "GET",
          headers: {
            "user-agent": GIF_UA,
            accept: opts.accept,
            "accept-encoding": "gzip, deflate, br",
          },
          ...(sniHost ? { servername: sniHost } : {}),
          lookup: (_hostname, lookupOpts, cb) => {
            if ((lookupOpts as { all?: boolean } | undefined)?.all) {
              (cb as (err: null, addresses: PinnedAddress[]) => void)(null, pinned);
            } else {
              (cb as (err: null, address: string, family: number) => void)(
                null,
                pinned[0]!.address,
                pinned[0]!.family,
              );
            }
          },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            const rawLoc = res.headers.location;
            const loc = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
            res.destroy();
            if (!loc) return finish({ kind: "fail", error: "Redirect without location" });
            return finish({ kind: "redirect", location: loc });
          }

          const rawCt = res.headers["content-type"];
          const contentType = (Array.isArray(rawCt) ? rawCt[0] : rawCt ?? "").toLowerCase();
          const isOkStatus = status >= 200 && status < 300;
          const cap = isOkStatus ? opts.maxBytes : Math.min(opts.maxBytes, 64 * 1024);

          const rawLen = res.headers["content-length"];
          const len = Number(Array.isArray(rawLen) ? rawLen[0] : rawLen ?? "0");
          if (isOkStatus && Number.isFinite(len) && len > cap) {
            res.destroy();
            return finish({ kind: "fail", error: `Response exceeds ${Math.round(cap / (1024 * 1024))} MB limit` });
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
          let truncatedErr = false;

          const finishOk = () => {
            const body = new Uint8Array(total);
            let at = 0;
            for (const c of chunks) {
              body.set(c, at);
              at += c.length;
            }
            finish({ kind: "ok", res: { status, url: current, contentType, body } });
          };

          stream.on("data", (chunk: Buffer | Uint8Array | string) => {
            if (settled) return;
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
            if (total + buf.length > cap) {
              if (!isOkStatus) {
                const take = cap - total;
                if (take > 0) {
                  chunks.push(buf.subarray(0, take));
                  total += take;
                }
                truncatedErr = true;
                decoder?.destroy();
                res.destroy();
                req.destroy();
                return finishOk();
              }
              decoder?.destroy();
              res.destroy();
              req.destroy();
              return finish({ kind: "fail", error: `Response exceeds ${Math.round(cap / (1024 * 1024))} MB limit` });
            }
            total += buf.length;
            chunks.push(buf);
          });
          stream.on("end", () => {
            if (!truncatedErr && !decoder && !res.complete) {
              return finish({ kind: "fail", error: "Truncated network response" });
            }
            finishOk();
          });
          stream.on("error", () => {
            if (!truncatedErr) finish({ kind: "fail", error: "Network read error" });
          });
          res.on("error", () => {
            if (!truncatedErr) finish({ kind: "fail", error: "Network response error" });
          });
          res.on("aborted", () => {
            if (!truncatedErr) finish({ kind: "fail", error: "Network connection aborted" });
          });
        },
      );

      const timer = setTimeout(() => {
        req.destroy(new Error("timeout"));
        finish({ kind: "fail", error: "Request timed out" });
      }, opts.timeout);

      req.on("error", () => finish({ kind: "fail", error: "Could not reach GIF provider" }));
      req.end();
    });

    if (step.kind === "redirect") {
      try {
        current = new URL(step.location, current).href;
      } catch {
        return { error: "Invalid redirect URL" };
      }
      continue;
    }
    if (step.kind === "fail") return { error: step.error };
    return step.res;
  }

  return { error: "Too many redirects" };
}

function positiveDim(raw: unknown, fallback: number): number {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= 16384 ? n : fallback;
}

interface KlipyMediaVariant {
  url?: unknown;
  dims?: unknown;
  width?: unknown;
  height?: unknown;
  size?: unknown;
}

function extractKlipyVariant(v: KlipyMediaVariant | undefined): { url: string; width: number; height: number; size: number } | null {
  if (!v || typeof v !== "object") return null;
  const url = typeof v.url === "string" ? v.url.trim() : "";
  if (!url || !isAllowedGifUrl(url, "klipy")) return null;
  const dims = Array.isArray(v.dims) ? v.dims : [];
  const width = positiveDim(dims[0] ?? v.width, 200);
  const height = positiveDim(dims[1] ?? v.height, 150);
  const size = Number.isFinite(Number(v.size)) && Number(v.size) > 0 ? Number(v.size) : 0;
  return { url, width, height, size };
}

/** Parse a KLIPY v2 /search or /featured JSON response into validated GifItems. */
export function parseKlipyResults(rawJson: string): { items: GifItem[]; nextCursor: string; apiError: string } {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    return { items: [], nextCursor: "", apiError: "Invalid JSON from KLIPY" };
  }
  if (d.result === false) {
    const errs = d.errors as Record<string, unknown> | undefined;
    const msgs = Array.isArray(errs?.message) ? errs!.message.map(String).join("; ") : "";
    if (/invalid|key|unauthorized|forbidden/i.test(msgs)) {
      return { items: [], nextCursor: "", apiError: "KLIPY API key was rejected — check your key in GIF settings" };
    }
    return { items: [], nextCursor: "", apiError: cleanTitle(msgs, "KLIPY request failed") };
  }

  const list = Array.isArray(d.results) ? d.results : [];
  const items: GifItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    const formats = (r.media_formats && typeof r.media_formats === "object"
      ? r.media_formats
      : {}) as Record<string, KlipyMediaVariant | undefined>;

    const tiny = extractKlipyVariant(formats.tinygif);
    const nano = extractKlipyVariant(formats.nanogif);
    const medium = extractKlipyVariant(formats.mediumgif);
    const full = extractKlipyVariant(formats.gif);

    const preview = tiny ?? nano ?? medium ?? full;
    const primary = full && (full.size === 0 || full.size <= GIF_MAX_BYTES)
      ? full
      : (medium && (medium.size === 0 || medium.size <= GIF_MAX_BYTES) ? medium : (tiny ?? full));
    const fallback = primary === full
      ? (medium ?? tiny ?? nano)
      : primary === medium
        ? (tiny ?? nano)
        : undefined;

    if (!preview || !primary) continue;
    const id = String(r.id ?? "").trim() || `klipy-${items.length}`;
    const title = cleanTitle(r.content_description || r.title || r.h1_title, "GIF");
    items.push({
      id,
      title,
      provider: "klipy",
      previewUrl: preview.url,
      sendUrl: primary.url,
      ...(fallback && fallback.url !== primary.url ? { fallbackUrl: fallback.url } : {}),
      width: preview.width,
      height: preview.height,
    });
  }

  const rawNext = String(d.next ?? "").trim();
  const nextCursor = rawNext && rawNext !== "0" ? rawNext.slice(0, 128) : "";
  return { items, nextCursor, apiError: "" };
}

interface GiphyImageVariant {
  url?: unknown;
  width?: unknown;
  height?: unknown;
  size?: unknown;
}

function extractGiphyVariant(v: GiphyImageVariant | undefined): { url: string; width: number; height: number; size: number } | null {
  if (!v || typeof v !== "object") return null;
  const url = typeof v.url === "string" ? v.url.trim() : "";
  if (!url || !isAllowedGifUrl(url, "giphy")) return null;
  const width = positiveDim(v.width, 200);
  const height = positiveDim(v.height, 150);
  const size = Number.isFinite(Number(v.size)) && Number(v.size) > 0 ? Number(v.size) : 0;
  return { url, width, height, size };
}

/** Parse a GIPHY v1 /gifs/search or /gifs/trending JSON response into validated GifItems. */
export function parseGiphyResults(rawJson: string): { items: GifItem[]; nextCursor: string; apiError: string } {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    return { items: [], nextCursor: "", apiError: "Invalid JSON from GIPHY" };
  }
  const meta = (d.meta && typeof d.meta === "object" ? d.meta : {}) as Record<string, unknown>;
  const metaStatus = Number(meta.status ?? 200);
  if (metaStatus === 401 || metaStatus === 403) {
    return { items: [], nextCursor: "", apiError: "GIPHY API key was rejected — check your key in GIF settings" };
  }
  if (metaStatus === 429) {
    return { items: [], nextCursor: "", apiError: "GIPHY rate limit reached — try again in a moment" };
  }
  if (metaStatus >= 400) {
    return { items: [], nextCursor: "", apiError: cleanTitle(meta.msg, `GIPHY error (${metaStatus})`) };
  }

  const list = Array.isArray(d.data) ? d.data : [];
  const items: GifItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    const images = (r.images && typeof r.images === "object"
      ? r.images
      : {}) as Record<string, GiphyImageVariant | undefined>;

    const fixedWidth = extractGiphyVariant(images.fixed_width);
    const fixedHeight = extractGiphyVariant(images.fixed_height);
    const previewGif = extractGiphyVariant(images.preview_gif);
    const downsized = extractGiphyVariant(images.downsized);
    const downsizedMedium = extractGiphyVariant(images.downsized_medium);
    const downsizedLarge = extractGiphyVariant(images.downsized_large);
    const original = extractGiphyVariant(images.original);

    const preview = fixedWidth ?? fixedHeight ?? previewGif ?? downsized ?? original;
    const candidates = [original, downsizedLarge, downsizedMedium, downsized, fixedWidth, fixedHeight].filter(
      (c): c is NonNullable<typeof c> => c !== null,
    );
    const primary = candidates.find((c) => c.size === 0 || c.size <= GIF_MAX_BYTES) ?? candidates[0] ?? preview;
    const fallback = [downsizedMedium, downsized, fixedWidth, previewGif].find(
      (c): c is NonNullable<typeof c> => c !== null && c.url !== primary?.url,
    );

    if (!preview || !primary) continue;
    const id = String(r.id ?? "").trim() || `giphy-${items.length}`;
    const title = cleanTitle(r.title || r.alt_text, "GIF");
    items.push({
      id,
      title,
      provider: "giphy",
      previewUrl: preview.url,
      sendUrl: primary.url,
      ...(fallback ? { fallbackUrl: fallback.url } : {}),
      width: preview.width,
      height: preview.height,
    });
  }

  const pagination = (d.pagination && typeof d.pagination === "object"
    ? d.pagination
    : {}) as Record<string, unknown>;
  const offset = Math.max(0, Math.round(Number(pagination.offset ?? 0) || 0));
  const count = Math.max(0, Math.round(Number(pagination.count ?? items.length) || 0));
  const total = Math.max(0, Math.round(Number(pagination.total_count ?? 0) || 0));
  const nextOffset = offset + count;
  const nextCursor = count > 0 && nextOffset < total && nextOffset < 480 ? String(nextOffset) : "";
  return { items, nextCursor, apiError: "" };
}

function klipyContentFilter(rating: GifRating): string {
  if (rating === "g") return "high";
  if (rating === "pg") return "medium";
  if (rating === "pg-13") return "low";
  return "off";
}

function buildSearchUrl(provider: GifProvider, key: string, query: string, cursor: string, rating: GifRating): string {
  const q = query.trim().slice(0, 120);
  if (provider === "klipy") {
    const endpoint = q ? "https://api.klipy.com/v2/search" : "https://api.klipy.com/v2/featured";
    const params = new URLSearchParams({
      key,
      media_filter: "gif,mediumgif,tinygif",
      limit: String(MAX_RESULTS),
      contentfilter: klipyContentFilter(rating),
    });
    if (q) params.set("q", q);
    if (cursor && cursor.length <= 128) params.set("pos", cursor);
    return `${endpoint}?${params.toString()}`;
  }
  const endpoint = q ? "https://api.giphy.com/v1/gifs/search" : "https://api.giphy.com/v1/gifs/trending";
  const offset = /^\d{1,5}$/.test(cursor) ? cursor : "0";
  const params = new URLSearchParams({
    api_key: key,
    limit: String(MAX_RESULTS),
    rating,
    offset,
  });
  if (q) params.set("q", q);
  return `${endpoint}?${params.toString()}`;
}

function readHeader(path: string, len = 10): Uint8Array | null {
  let fd = -1;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.alloc(len);
    const n = readSync(fd, buf, 0, len, 0);
    return n >= 6 ? buf.subarray(0, n) : null;
  } catch {
    return null;
  } finally {
    if (fd >= 0) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function matchesQuery(text: string, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const hay = text.toLowerCase().replace(/[-_]+/g, " ");
  return tokens.every((tok) => hay.includes(tok));
}

/** Scan local GIF directories (regular .gif files with valid GIF magic bytes only). */
export function scanLocalGifs(dirs: string[], query = ""): GifItem[] {
  const found: Array<{ item: GifItem; mtimeMs: number }> = [];
  const seenPaths = new Set<string>();

  for (const dir of dirs) {
    let realDir = "";
    try {
      const dst = lstatSync(dir);
      if (!dst.isDirectory()) continue;
      realDir = realpathSync(dir);
    } catch {
      continue;
    }

    let entries: string[];
    try {
      entries = readdirSync(realDir);
    } catch {
      continue;
    }

    for (const name of entries) {
      if (!/\.gif$/i.test(name)) continue;
      const full = join(realDir, name);
      if (seenPaths.has(full)) continue;
      try {
        const st = lstatSync(full);
        if (!st.isFile() || st.size < 6 || st.size > LOCAL_GIF_MAX_BYTES) continue;
        const real = realpathSync(full);
        if (real !== full || !real.startsWith(realDir + sep)) continue;
        const head = readHeader(real, 10);
        if (!head || !isGifBytes(head)) continue;
        const title = cleanTitle(name.replace(/\.gif$/i, "").replace(/[-_]+/g, " "), name);
        if (!matchesQuery(title, query) && !matchesQuery(name, query)) continue;
        const dims = gifDimensions(head);
        const url = pathToFileURL(real).href;
        seenPaths.add(real);
        found.push({
          mtimeMs: st.mtimeMs,
          item: {
            id: `local:${real}`,
            title,
            provider: "local",
            previewUrl: url,
            sendUrl: url,
            localPath: real,
            width: dims.width,
            height: dims.height,
          },
        });
      } catch {
        continue;
      }
      if (found.length >= MAX_LOCAL_GIFS * 2) break;
    }
  }

  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, MAX_LOCAL_GIFS).map((f) => f.item);
}

function isValidLocalGifInDirs(rawPath: string, dirs: string[]): string {
  if (!rawPath || !rawPath.startsWith("/") || rawPath.includes("\0")) return "";
  try {
    const st = lstatSync(rawPath);
    if (!st.isFile() || st.size < 6 || st.size > LOCAL_GIF_MAX_BYTES) return "";
    const real = realpathSync(rawPath);
    if (real !== rawPath) return "";
    const inAllowedDir = dirs.some((d) => {
      try {
        const rd = realpathSync(d);
        return real.startsWith(rd + sep);
      } catch {
        return false;
      }
    });
    if (!inAllowedDir) return "";
    const head = readHeader(real, 10);
    return head && isGifBytes(head) ? real : "";
  } catch {
    return "";
  }
}

function sanitizeStoredGif(entry: unknown, localDirs: string[]): GifRecent | null {
  if (!entry || typeof entry !== "object") return null;
  const r = entry as Record<string, unknown>;
  const provider = r.provider === "klipy" || r.provider === "giphy" || r.provider === "local" ? r.provider : null;
  if (!provider) return null;
  const id = String(r.id ?? "").trim().slice(0, 200);
  if (!id) return null;
  const title = cleanTitle(r.title, "GIF");
  const width = positiveDim(r.width, 200);
  const height = positiveDim(r.height, 150);
  const usedAt = Number.isFinite(Number(r.usedAt)) ? Number(r.usedAt) : 0;

  if (provider === "local") {
    const real = isValidLocalGifInDirs(String(r.localPath ?? ""), localDirs);
    if (!real) return null;
    const url = pathToFileURL(real).href;
    return { id: `local:${real}`, title, provider, previewUrl: url, sendUrl: url, localPath: real, width, height, usedAt };
  }

  const previewUrl = String(r.previewUrl ?? "").trim();
  const sendUrl = String(r.sendUrl ?? "").trim();
  const fallbackUrl = String(r.fallbackUrl ?? "").trim();
  if (!isAllowedGifUrl(previewUrl, provider) || !isAllowedGifUrl(sendUrl, provider)) return null;
  return {
    id,
    title,
    provider,
    previewUrl,
    sendUrl,
    ...(fallbackUrl && isAllowedGifUrl(fallbackUrl, provider) ? { fallbackUrl } : {}),
    width,
    height,
    usedAt,
  };
}

/** Load validated recent GIFs in MRU order (newest first). */
export function loadGifRecents(recentsPath = GIF_RECENTS_PATH, localDirs = DEFAULT_LOCAL_GIF_DIRS): GifRecent[] {
  try {
    const st = lstatSync(recentsPath);
    if (!st.isFile() || st.size > 256 * 1024) return [];
    const parsed = JSON.parse(readFileSync(recentsPath, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: GifRecent[] = [];
    const seen = new Set<string>();
    for (const raw of parsed) {
      const clean = sanitizeStoredGif(raw, localDirs);
      if (!clean) continue;
      const key = `${clean.provider}:${clean.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= MAX_RECENTS) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Record a staged GIF at the front of recents (0600 atomic write, capped at MAX_RECENTS). */
export function recordGifRecent(
  item: GifItem,
  recentsPath = GIF_RECENTS_PATH,
  localDirs = DEFAULT_LOCAL_GIF_DIRS,
  now = Date.now(),
): GifRecent[] {
  const fresh = sanitizeStoredGif({ ...item, usedAt: now }, localDirs);
  const existing = loadGifRecents(recentsPath, localDirs);
  if (!fresh) return existing;
  const key = `${fresh.provider}:${fresh.id}`;
  const merged = [fresh, ...existing.filter((e) => `${e.provider}:${e.id}` !== key)].slice(0, MAX_RECENTS);
  try {
    writeAtomicPrivate(recentsPath, JSON.stringify(merged, null, 2) + "\n");
  } catch {
    // Non-fatal: staging still succeeded even if state dir is read-only.
  }
  return merged;
}

export function filterGifRecents(recents: GifRecent[], query = ""): GifItem[] {
  return recents
    .filter((item) => matchesQuery(item.title, query))
    .map(({ usedAt: _usedAt, ...rest }) => rest);
}

/** Compute status metadata without revealing any API key values. */
export function getGifStatus(opts?: {
  gifConfPath?: string;
  bridgeConfPath?: string;
  recentsPath?: string;
  env?: Record<string, string | undefined>;
  defaultLocalDirs?: string[];
  homeDir?: string;
}): GifStatus {
  const cfg = loadGifConfig(opts);
  const activeProvider = resolveOnlineProvider(cfg);
  const localCount = scanLocalGifs(cfg.localDirs).length;
  const recentCount = loadGifRecents(opts?.recentsPath ?? GIF_RECENTS_PATH, cfg.localDirs).length;
  return {
    ok: true,
    activeProvider,
    preferredProvider: cfg.provider,
    hasKlipyKey: cfg.klipyKey !== "",
    hasGiphyKey: cfg.giphyKey !== "",
    rating: cfg.rating,
    localDirs: cfg.localDirs,
    localCount,
    recentCount,
  };
}

/** Search Online (KLIPY / GIPHY), Recent, or Local GIFs. */
export async function searchGifs(
  req: { tab?: string; query?: string; cursor?: string; provider?: string },
  opts?: {
    config?: GifConfig;
    recentsPath?: string;
    fetcher?: GifFetcher;
  },
): Promise<GifSearchResult> {
  const cfg = opts?.config ?? loadGifConfig();
  const tab: GifTab = req.tab === "recent" || req.tab === "local" ? req.tab : "online";
  const query = String(req.query ?? "").replace(CONTROL_AND_BIDI_RE, " ").trim().slice(0, 120);
  const cursor = String(req.cursor ?? "").trim().slice(0, 128);

  if (tab === "local") {
    return {
      ok: true,
      tab: "local",
      provider: "local",
      items: scanLocalGifs(cfg.localDirs, query),
      nextCursor: "",
      hasKey: true,
      error: "",
    };
  }

  if (tab === "recent") {
    const recents = loadGifRecents(opts?.recentsPath ?? GIF_RECENTS_PATH, cfg.localDirs);
    return {
      ok: true,
      tab: "recent",
      provider: "local",
      items: filterGifRecents(recents, query),
      nextCursor: "",
      hasKey: true,
      error: "",
    };
  }

  const provider = resolveOnlineProvider(cfg, req.provider);
  if (provider === "none") {
    return {
      ok: false,
      tab: "online",
      provider: "none",
      items: [],
      nextCursor: "",
      hasKey: false,
      error: "Add a free KLIPY or GIPHY API key to search online GIFs, or use Local / Recent.",
    };
  }

  const key = provider === "klipy" ? cfg.klipyKey : cfg.giphyKey;
  const url = buildSearchUrl(provider, key, query, cursor, cfg.rating);
  const fetcher: GifFetcher = opts?.fetcher ?? ((u, p, fo) => fetchAllowedHttps(u, p, fo));
  const resp = await fetcher(url, provider, {
    timeout: SEARCH_TIMEOUT_MS,
    maxBytes: SEARCH_MAX_BYTES,
    accept: "application/json",
  });

  if ("error" in resp) {
    return { ok: false, tab: "online", provider, items: [], nextCursor: "", hasKey: true, error: resp.error };
  }

  const text = new TextDecoder("utf-8", { fatal: false }).decode(resp.body);
  if (resp.status === 401 || resp.status === 403 || (provider === "klipy" && resp.status === 404)) {
    const parsed = provider === "klipy" ? parseKlipyResults(text) : parseGiphyResults(text);
    const label = provider === "klipy" ? "KLIPY" : "GIPHY";
    return {
      ok: false,
      tab: "online",
      provider,
      items: [],
      nextCursor: "",
      hasKey: true,
      error: parsed.apiError || `${label} API key was rejected — check your key in GIF settings`,
    };
  }
  if (resp.status === 429) {
    const label = provider === "klipy" ? "KLIPY" : "GIPHY";
    return {
      ok: false,
      tab: "online",
      provider,
      items: [],
      nextCursor: "",
      hasKey: true,
      error: `${label} rate limit reached — try again in a moment`,
    };
  }
  if (resp.status < 200 || resp.status >= 300) {
    const label = provider === "klipy" ? "KLIPY" : "GIPHY";
    return {
      ok: false,
      tab: "online",
      provider,
      items: [],
      nextCursor: "",
      hasKey: true,
      error: `${label} returned HTTP ${resp.status}`,
    };
  }

  const parsed = provider === "klipy" ? parseKlipyResults(text) : parseGiphyResults(text);
  if (parsed.apiError) {
    return { ok: false, tab: "online", provider, items: [], nextCursor: "", hasKey: true, error: parsed.apiError };
  }
  return {
    ok: true,
    tab: "online",
    provider,
    items: parsed.items,
    nextCursor: parsed.nextCursor,
    hasKey: true,
    error: "",
  };
}

function ensurePrivateDraftDir(dir: string): boolean {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory()) return false;
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) return false;
  if ((st.mode & 0o077) !== 0) return false;
  return true;
}

/** Download (or validate local) a selected GIF and stage it for Blip's compose draft. */
export async function downloadGif(
  item: GifItem,
  opts?: {
    config?: GifConfig;
    draftDir?: string;
    recentsPath?: string;
    fetcher?: GifFetcher;
  },
): Promise<GifDownloadResult> {
  const fail = (error: string): GifDownloadResult => ({
    ok: false,
    path: "",
    label: "",
    bytes: 0,
    width: 0,
    height: 0,
    error,
  });

  if (!item || typeof item !== "object") return fail("No GIF selected");
  const cfg = opts?.config ?? loadGifConfig();
  const draftDir = opts?.draftDir ?? DRAFT_DIR;
  const recentsPath = opts?.recentsPath ?? GIF_RECENTS_PATH;
  gcDrafts(draftDir);

  if (item.provider === "local") {
    const real = isValidLocalGifInDirs(String(item.localPath ?? ""), cfg.localDirs);
    if (!real) return fail("Local GIF file is missing or outside your GIF folders");
    const st = lstatSync(real);
    const head = readHeader(real, 10);
    const dims = head ? gifDimensions(head) : { width: 200, height: 150 };
    const label = gifDraftLabel(item.title, basename(real));
    recordGifRecent({ ...item, localPath: real, width: dims.width, height: dims.height }, recentsPath, cfg.localDirs);
    return { ok: true, path: real, label, bytes: st.size, width: dims.width, height: dims.height, error: "" };
  }

  if (item.provider !== "klipy" && item.provider !== "giphy") {
    return fail("Unsupported GIF provider");
  }

  const urls: string[] = [];
  if (typeof item.sendUrl === "string" && isAllowedGifUrl(item.sendUrl, item.provider)) {
    urls.push(item.sendUrl);
  }
  if (
    typeof item.fallbackUrl === "string" &&
    isAllowedGifUrl(item.fallbackUrl, item.provider) &&
    !urls.includes(item.fallbackUrl)
  ) {
    urls.push(item.fallbackUrl);
  }
  if (urls.length === 0) return fail("Blocked disallowed GIF media URL");

  const fetcher: GifFetcher = opts?.fetcher ?? ((u, p, fo) => fetchAllowedHttps(u, p, fo));
  let lastError = "Could not download GIF";
  let gotBytes: Uint8Array | null = null;

  for (const candidate of urls) {
    const resp = await fetcher(candidate, item.provider, {
      timeout: DOWNLOAD_TIMEOUT_MS,
      maxBytes: GIF_MAX_BYTES,
      accept: "image/gif,image/*;q=0.8",
    });
    if ("error" in resp) {
      lastError = resp.error;
      continue;
    }
    if (resp.status < 200 || resp.status >= 300) {
      lastError = `GIF download failed (HTTP ${resp.status})`;
      continue;
    }
    if (!isGifBytes(resp.body)) {
      lastError = "Downloaded file was not a valid GIF";
      continue;
    }
    gotBytes = resp.body;
    break;
  }

  if (!gotBytes) return fail(lastError);
  if (!ensurePrivateDraftDir(draftDir)) {
    return fail("Draft directory permissions are unsafe");
  }

  const dims = gifDimensions(gotBytes);
  const path = join(draftDir, `draft-${Date.now()}-${process.pid}-${randomUUID().slice(0, 8)}.gif`);
  writeFileSync(path, gotBytes, { mode: 0o600, flag: "wx" });
  const label = gifDraftLabel(item.title);
  recordGifRecent({ ...item, width: dims.width, height: dims.height }, recentsPath, cfg.localDirs);

  return {
    ok: true,
    path,
    label,
    bytes: gotBytes.length,
    width: dims.width,
    height: dims.height,
    error: "",
  };
}

if (import.meta.main) {
  (async () => {
    const cmd = process.argv[2] ?? "status";
    try {
      if (cmd === "status") {
        console.log(JSON.stringify(getGifStatus()));
        return;
      }
      const raw = (await Bun.stdin.text()).trim();
      const payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      if (cmd === "search") {
        const res = await searchGifs({
          tab: typeof payload.tab === "string" ? payload.tab : "online",
          query: typeof payload.query === "string" ? payload.query : "",
          cursor: typeof payload.cursor === "string" ? payload.cursor : "",
          provider: typeof payload.provider === "string" ? payload.provider : "",
        });
        console.log(JSON.stringify(res));
        return;
      }
      if (cmd === "download") {
        const res = await downloadGif(payload.item as GifItem);
        console.log(JSON.stringify(res));
        return;
      }
      if (cmd === "save-key") {
        const saved = saveGifKey(String(payload.provider ?? ""), String(payload.key ?? ""));
        console.log(JSON.stringify({ ok: saved.ok, error: saved.error, status: getGifStatus() }));
        return;
      }
      console.log(JSON.stringify({ ok: false, error: `Unknown command: ${cmd}` }));
    } catch (e) {
      console.log(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    }
  })();
}
