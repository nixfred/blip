#!/usr/bin/env bun
/** Local Blip blocklist store (~/.config/blip/blocklist.json) + normalization helpers.
 *
 *  Hides blocked 1:1 senders immediately across sidebar, badge, toasts, search,
 *  and typing indicators — even while the Mac is locked/offline or for sender
 *  types Apple Messages will not block. Mirrors toast-allowlist.ts: bounded JSON
 *  stdin, atomic 0600 temp+rename writes, refuses to overwrite malformed files.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

const HOME = process.env.HOME ?? homedir();

/** Handles whose 1:1 conversations Blip hides completely (0600, atomic). */
export const BLOCKLIST_PATH = `${HOME}/.config/blip/blocklist.json`;
export const MAX_BLOCK_REQUEST_BYTES = 8192;

export interface BlocklistReply {
  ok: boolean;
  block: string[];
  error?: string;
}

type BlocklistDocument = unknown[] | { block: unknown[]; [key: string]: unknown };

/** True only for group chat identifiers (32-hex GUID, chat<digits>, or new-group:). */
export function isGroupIdentifier(chat: string): boolean {
  const clean = stripFiltered(chat);
  if (!clean) return false;
  return /^[0-9a-f]{32}$/i.test(clean) || /^chat[0-9]+$/i.test(clean) || /^new-group:/i.test(clean);
}

/** Strip Messages' trailing "(filtered)" marker from unknown-sender chat ids. */
export function stripFiltered(id: string): string {
  return String(id ?? "").trim().replace(/\(filtered\)$/i, "").trim();
}

/** Canonical comparison key matching bridge/mac/imsg.normalize_block_id:
 *  strips "(filtered)", lowercases emails, aligns 10-digit US numbers with +1
 *  E.164, and keeps short codes (3-6 digits) exact so they never collide. */
export function normalizeBlockId(raw: string): string {
  const s = stripFiltered(raw);
  if (!s) return "";
  if (s.includes("@")) return s.toLowerCase();
  const digits = s.replace(/\D/g, "");
  if (!digits) return s.toLowerCase();
  if (s.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits;
}

/** Build a Set of normalized block keys from a raw handle list. */
export function buildBlockedSet(entries: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const entry of entries) {
    const norm = normalizeBlockId(entry);
    if (norm) out.add(norm);
  }
  return out;
}

/** True when a non-group identifier matches the normalized blocked set. */
export function isBlockedHandle(id: string | null | undefined, blocked: Set<string>): boolean {
  if (!id || blocked.size === 0) return false;
  if (isGroupIdentifier(id)) return false;
  const norm = normalizeBlockId(id);
  return norm !== "" && blocked.has(norm);
}

/** Silent poll-time reader (matches loadAllowlist / loadMutelist). */
export function loadBlocklist(path = BLOCKLIST_PATH): string[] {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    const list = Array.isArray(raw) ? raw : raw?.block;
    return Array.isArray(list)
      ? list.filter((h: unknown): h is string => typeof h === "string" && h.trim() !== "")
      : [];
  } catch {
    return [];
  }
}

function readDocument(path: string): BlocklistDocument {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { block: [] };
    throw new Error("Could not read the Blip blocklist");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Blip blocklist is not valid JSON; file left unchanged");
  }
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).block))
    return raw as BlocklistDocument;
  throw new Error("Blip blocklist must be an array or an object with a block array; file left unchanged");
}

function writeDocument(path: string, document: BlocklistDocument): void {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const fd = openSync(temp, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(document, null, 2) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
  } catch {
    throw new Error("Could not save the Blip blocklist; file left unchanged");
  } finally {
    try { unlinkSync(temp); } catch { /* Renamed or never created. */ }
  }
}

function validKey(value: unknown, label: string, optional = false): string {
  if ((value === undefined || value === null || value === "") && optional) return "";
  if (typeof value !== "string" || value.length > 320 || /[\x00-\x1f\x7f]/.test(value))
    throw new Error(`Invalid ${label}`);
  return value.trim();
}

function collectTargets(request: Record<string, unknown>, requireDm: boolean): string[] {
  const chat = validKey(request.chat, "chat");
  const handle = validKey(request.handle, "handle", true);
  if (!chat) throw new Error("chat is required");
  if (requireDm && isGroupIdentifier(chat))
    throw new Error("Blocking is only available for direct phone or email conversations");
  const rawAliases = Array.isArray(request.aliases) ? request.aliases : [];
  if (rawAliases.length > 32) throw new Error("Too many aliases");
  const targets: string[] = [];
  const seenNorm = new Set<string>();
  const add = (candidate: string) => {
    const clean = stripFiltered(candidate);
    if (!clean) return;
    if (requireDm && isGroupIdentifier(clean)) return;
    const norm = normalizeBlockId(clean);
    if (!norm || seenNorm.has(norm)) return;
    seenNorm.add(norm);
    targets.push(clean);
  };
  add(chat);
  if (handle) add(handle);
  for (const a of rawAliases) {
    const k = validKey(a, "alias", true);
    if (k) add(k);
  }
  if (targets.length === 0) throw new Error("No valid handle to update");
  return targets;
}

/** Each request re-reads disk. The host serializes mutations. */
export function blocklistRequest(value: unknown, path = BLOCKLIST_PATH): BlocklistReply {
  let block: string[] = [];
  try {
    const document = readDocument(path);
    const current = Array.isArray(document) ? document : document.block;
    block = current.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Blocklist request must be a JSON object");
    const request = value as Record<string, unknown>;
    if (request.action === "load") return { ok: true, block };
    if (request.action !== "block" && request.action !== "unblock")
      throw new Error("Unknown blocklist action");

    const targets = collectTargets(request, request.action === "block");
    const targetNorms = buildBlockedSet(targets);
    let next: unknown[];
    let changed = false;

    if (request.action === "block") {
      const existingNorms = buildBlockedSet(block);
      const toAdd = targets.filter((t) => !existingNorms.has(normalizeBlockId(t)));
      next = toAdd.length > 0 ? [...current, ...toAdd] : current;
      changed = toAdd.length > 0;
    } else {
      next = current.filter((entry) => {
        if (typeof entry !== "string") return true;
        return !targetNorms.has(normalizeBlockId(entry));
      });
      changed = next.length !== current.length;
    }

    if (changed) {
      const updated: BlocklistDocument = Array.isArray(document) ? next : { ...document, block: next };
      writeDocument(path, updated);
      block = next.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
    }
    return { ok: true, block };
  } catch (error) {
    return { ok: false, block, error: error instanceof Error ? error.message : "Blocklist request failed" };
  }
}

/** One bounded JSON document on stdin, never argv. */
export async function readBlockRequest(input: AsyncIterable<Uint8Array | string>): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_BLOCK_REQUEST_BYTES) throw new Error("Blocklist request is too large");
    chunks.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    throw new Error("Blocklist request must be valid JSON");
  }
}

if (import.meta.main) {
  (async () => {
    const timer = setTimeout(() => {
      process.stdout.write(JSON.stringify({ ok: false, block: [], error: "Blocklist request timed out" }) + "\n");
      process.exit(1);
    }, 5000);
    let reply: BlocklistReply;
    try {
      reply = blocklistRequest(await readBlockRequest(process.stdin));
    } catch (error) {
      reply = { ok: false, block: [], error: error instanceof Error ? error.message : "Blocklist request failed" };
    }
    clearTimeout(timer);
    process.stdout.write(JSON.stringify(reply) + "\n");
    if (!reply.ok) process.exitCode = 1;
  })();
}
