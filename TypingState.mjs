// typing-state.ts
var TYPING_TTL_MS = 65000;
var MAX_TYPING_CHATS = 16;
var MAX_CHAT_ID_LEN = 128;
var MAX_TYPING_LINE_LEN = 4096;
var CONTROL_RE = /[\u0000-\u001f\u007f]/;
function typingOn(conf) {
  let v = "";
  for (const raw of String(conf || "").split(`
`)) {
    const clean = raw.replace(/#.*$/, "").replace(/\s+/g, "");
    const eq = clean.indexOf("=");
    if (eq <= 0)
      continue;
    if (clean.slice(0, eq).toLowerCase() !== "typing")
      continue;
    let val = clean.slice(eq + 1);
    if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
      val = val.slice(1, -1);
    }
    v = val.toLowerCase();
  }
  return v === "on" || v === "yes" || v === "true" || v === "1";
}
function parseTypingLine(line) {
  const s = String(line || "").trim();
  if (!s || s.length > MAX_TYPING_LINE_LEN || !s.startsWith("{"))
    return null;
  let obj;
  try {
    obj = JSON.parse(s);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj))
    return null;
  const rec = obj;
  if (rec.type === "ready")
    return { type: "ready" };
  if (rec.type === "hb")
    return { type: "hb" };
  if (rec.type === "typing" && Array.isArray(rec.chats)) {
    const chats = [];
    const seen = new Set;
    for (const raw of rec.chats) {
      if (typeof raw !== "string")
        continue;
      const cid = raw.trim();
      if (!cid || cid.length > MAX_CHAT_ID_LEN || CONTROL_RE.test(cid))
        continue;
      if (seen.has(cid))
        continue;
      seen.add(cid);
      chats.push(cid);
      if (chats.length >= MAX_TYPING_CHATS)
        break;
    }
    return { type: "typing", chats };
  }
  return null;
}
function applyTypingEvent(state, event, nowMs, ttlMs = TYPING_TTL_MS) {
  const cur = state && typeof state === "object" ? state : {};
  if (!event || event.type !== "typing" || !Number.isFinite(nowMs))
    return cur;
  const exp = nowMs + (Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : TYPING_TTL_MS);
  const next = {};
  for (const cid of event.chats) {
    next[cid] = exp;
  }
  return next;
}
function pruneExpiredTyping(state, nowMs) {
  const cur = state && typeof state === "object" ? state : {};
  if (!Number.isFinite(nowMs))
    return cur;
  let changed = false;
  const next = {};
  for (const [cid, exp] of Object.entries(cur)) {
    if (typeof exp === "number" && Number.isFinite(exp) && exp > nowMs) {
      next[cid] = exp;
    } else {
      changed = true;
    }
  }
  return changed ? next : cur;
}
function isChatTyping(state, chat, nowMs, aliases) {
  if (!state || typeof state !== "object" || !Number.isFinite(nowMs))
    return false;
  const primary = String(chat || "").trim();
  if (primary) {
    const exp = state[primary];
    if (typeof exp === "number" && exp > nowMs)
      return true;
  }
  if (Array.isArray(aliases)) {
    for (const a of aliases) {
      const k = String(a || "").trim();
      if (!k)
        continue;
      const exp = state[k];
      if (typeof exp === "number" && exp > nowMs)
        return true;
    }
  }
  return false;
}
function clearChatTyping(state, chat, aliases) {
  const cur = state && typeof state === "object" ? state : {};
  const drop = new Set;
  const primary = String(chat || "").trim();
  if (primary)
    drop.add(primary);
  if (Array.isArray(aliases)) {
    for (const a of aliases) {
      const k = String(a || "").trim();
      if (k)
        drop.add(k);
    }
  }
  if (drop.size === 0)
    return cur;
  let changed = false;
  const next = {};
  for (const [cid, exp] of Object.entries(cur)) {
    if (drop.has(cid))
      changed = true;
    else
      next[cid] = exp;
  }
  return changed ? next : cur;
}
function hasAnyTyping(state, nowMs) {
  if (!state || typeof state !== "object" || !Number.isFinite(nowMs))
    return false;
  for (const exp of Object.values(state)) {
    if (typeof exp === "number" && exp > nowMs)
      return true;
  }
  return false;
}
export {
  MAX_CHAT_ID_LEN,
  MAX_TYPING_CHATS,
  MAX_TYPING_LINE_LEN,
  TYPING_TTL_MS,
  applyTypingEvent,
  clearChatTyping,
  hasAnyTyping,
  isChatTyping,
  parseTypingLine,
  pruneExpiredTyping,
  typingOn
};
