// Incoming typing indicator state & bridge.conf parsing.
// Pure, shared with the QML renderer. Rebuild the QML module:
//   bun build typing-state.ts --target browser --format esm --outfile TypingState.mjs

export const TYPING_TTL_MS = 65_000;
export const MAX_TYPING_CHATS = 16;
export const MAX_CHAT_ID_LEN = 128;
export const MAX_TYPING_LINE_LEN = 4096;

export type TypingMap = Record<string, number>;

export type TypingEvent =
  | { type: "ready" }
  | { type: "hb" }
  | { type: "typing"; chats: string[] };

const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/** Parse a boolean `typing=` key from bridge.conf (last-line-wins, matching blip-shim). */
export function typingOn(conf: string): boolean {
  let v = "";
  for (const raw of String(conf || "").split("\n")) {
    const clean = raw.replace(/#.*$/, "").replace(/\s+/g, "");
    const eq = clean.indexOf("=");
    if (eq <= 0) continue;
    if (clean.slice(0, eq).toLowerCase() !== "typing") continue;
    let val = clean.slice(eq + 1);
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    v = val.toLowerCase();
  }
  return v === "on" || v === "yes" || v === "true" || v === "1";
}

/** Parse one stdout NDJSON line from `imsg-typing`. Rejects malformed or oversized lines. */
export function parseTypingLine(line: string): TypingEvent | null {
  const s = String(line || "").trim();
  if (!s || s.length > MAX_TYPING_LINE_LEN || !s.startsWith("{")) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(s);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  if (rec.type === "ready") return { type: "ready" };
  if (rec.type === "hb") return { type: "hb" };
  if (rec.type === "typing" && Array.isArray(rec.chats)) {
    const chats: string[] = [];
    const seen = new Set<string>();
    for (const raw of rec.chats) {
      if (typeof raw !== "string") continue;
      const cid = raw.trim();
      if (!cid || cid.length > MAX_CHAT_ID_LEN || CONTROL_RE.test(cid)) continue;
      if (seen.has(cid)) continue;
      seen.add(cid);
      chats.push(cid);
      if (chats.length >= MAX_TYPING_CHATS) break;
    }
    return { type: "typing", chats };
  }
  return null;
}

/** Apply a parsed typing event to the active chat -> expiresAtMs map. */
export function applyTypingEvent(
  state: TypingMap | null | undefined,
  event: TypingEvent | null | undefined,
  nowMs: number,
  ttlMs: number = TYPING_TTL_MS,
): TypingMap {
  const cur: TypingMap = state && typeof state === "object" ? state : {};
  if (!event || event.type !== "typing" || !Number.isFinite(nowMs)) return cur;
  const exp = nowMs + (Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : TYPING_TTL_MS);
  const next: TypingMap = {};
  for (const cid of event.chats) {
    next[cid] = exp;
  }
  return next;
}

/** Drop expired typing entries. Returns the original object when nothing changed. */
export function pruneExpiredTyping(state: TypingMap | null | undefined, nowMs: number): TypingMap {
  const cur: TypingMap = state && typeof state === "object" ? state : {};
  if (!Number.isFinite(nowMs)) return cur;
  let changed = false;
  const next: TypingMap = {};
  for (const [cid, exp] of Object.entries(cur)) {
    if (typeof exp === "number" && Number.isFinite(exp) && exp > nowMs) {
      next[cid] = exp;
    } else {
      changed = true;
    }
  }
  return changed ? next : cur;
}

/** True when `chat` (or any of its cluster aliases) has an unexpired typing entry. */
export function isChatTyping(
  state: TypingMap | null | undefined,
  chat: string | null | undefined,
  nowMs: number,
  aliases?: readonly string[] | null,
): boolean {
  if (!state || typeof state !== "object" || !Number.isFinite(nowMs)) return false;
  const primary = String(chat || "").trim();
  if (primary) {
    const exp = state[primary];
    if (typeof exp === "number" && exp > nowMs) return true;
  }
  if (Array.isArray(aliases)) {
    for (const a of aliases) {
      const k = String(a || "").trim();
      if (!k) continue;
      const exp = state[k];
      if (typeof exp === "number" && exp > nowMs) return true;
    }
  }
  return false;
}

/** Remove one chat (and optional aliases) from typing state, e.g. when its real message arrives. */
export function clearChatTyping(
  state: TypingMap | null | undefined,
  chat: string | null | undefined,
  aliases?: readonly string[] | null,
): TypingMap {
  const cur: TypingMap = state && typeof state === "object" ? state : {};
  const drop = new Set<string>();
  const primary = String(chat || "").trim();
  if (primary) drop.add(primary);
  if (Array.isArray(aliases)) {
    for (const a of aliases) {
      const k = String(a || "").trim();
      if (k) drop.add(k);
    }
  }
  if (drop.size === 0) return cur;
  let changed = false;
  const next: TypingMap = {};
  for (const [cid, exp] of Object.entries(cur)) {
    if (drop.has(cid)) changed = true;
    else next[cid] = exp;
  }
  return changed ? next : cur;
}

/** True when at least one unexpired chat is currently typing. */
export function hasAnyTyping(state: TypingMap | null | undefined, nowMs: number): boolean {
  if (!state || typeof state !== "object" || !Number.isFinite(nowMs)) return false;
  for (const exp of Object.values(state)) {
    if (typeof exp === "number" && exp > nowMs) return true;
  }
  return false;
}
