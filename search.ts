#!/usr/bin/env bun
/**
 * Blip search — conversations by name, then full-text messages.
 *
 *   bun search.ts <query> [limit]   →  {ok, online, error, results}
 *
 * Message hits come from `imsg search` (LIKE over text + attributedBody
 * bytes on the Mac). Conversation hits are matched in-process against the
 * sidebar thread list (name/handle/chat id only; never message bodies).
 */

import { shimPath } from "./shim-path";
import { homedir } from "node:os";
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { savedRows, changeSaved, markDue, validId, type Saved } from "./inbox";
import { spawnSync } from "node:child_process";
import { chatKey, dedupeSelfEcho, isBlockedChatId, isGroupChat, loadState, type ImsgMessage } from "./collector";
import { buildBlockedSet, isBlockedHandle, isGroupIdentifier, loadBlocklist } from "./blocklist";
import { fuzzyScore } from "./contact-search";

const HOME = process.env.HOME ?? homedir();

export interface SearchHit {
  guid?: string;
  attachments?: ImsgMessage["attachments"];
  links?: string[];
  chat: string;
  name: string;
  handle: string;
  service: string;
  ts: string;
  from_me: boolean;
  text: string;
  group: boolean;
  /** conversation = sidebar person/thread; message = full-text hit. */
  kind?: "conversation" | "message";
}

export interface SearchOutput {
  ok: boolean;
  online: boolean;
  error: string;
  results: SearchHit[];
  /** A gallery page: where the next one ends (ms), 0 at the beginning of the conversation. */
  older?: number;
}

/** Trim a long body to ~96 chars CENTERED on the first match so the reason
 *  this row exists is actually visible. Case-insensitive, like the query. */
export function snippet(text: string, query: string, width = 96): string {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= width) return t;
  const at = t.toLowerCase().indexOf(String(query || "").toLowerCase());
  if (at < 0) return t.slice(0, width - 1) + "…";
  const start = Math.max(0, Math.min(at - Math.floor(width / 3), t.length - width));
  return (start > 0 ? "…" : "") + t.slice(start, start + width - 1).trim() + "…";
}

/** True when `query` (already lowercased) is a whole word at `at` in `text`.
 *  Letters and digits count as word characters, including Swedish åäö. */
function isWholeWordAt(text: string, at: number, queryLen: number): boolean {
  const left = at === 0 ? "" : text[at - 1]!;
  const right = at + queryLen >= text.length ? "" : text[at + queryLen]!;
  const wordChar = (c: string) => c !== "" && /[\p{L}\p{N}]/u.test(c);
  return !wordChar(left) && !wordChar(right);
}

/** 2 = case-insensitive whole word, 1 = substring, 0 = no match. */
export function messageMatchScore(query: string, text: string): number {
  const q = String(query || "").trim().toLowerCase();
  const t = String(text || "").toLowerCase();
  if (q === "" || t === "") return 0;
  let best = 0;
  let from = 0;
  while (from <= t.length - q.length) {
    const at = t.indexOf(q, from);
    if (at < 0) break;
    const score = isWholeWordAt(t, at, q.length) ? 2 : 1;
    if (score > best) best = score;
    if (best === 2) return 2;
    from = at + 1;
  }
  return best;
}

/** Whole-word hits first (case-insensitive), then substring hits. Within a
 *  tier, newer MESSAGE time first — not the thread's last_ts. Attachment-only
 *  rows are dropped. Self-thread echo twins collapse to one hit. */
export function shapeResults(raw: ImsgMessage[], query: string, limit: number, context = ""): SearchHit[] {
  const out: (SearchHit & { score: number })[] = [];
  // Use the thread loader's sender-aware echo rules before discarding empty
  // bodies: an empty outgoing self row can identify its decoded incoming twin.
  // Outgoing rows lead. `imsg search` answers newest first, and a self-thread
  // message that Messages in iCloud re-synced has SEVERAL incoming copies;
  // dedupeSelfEcho folds a copy only into a row of the opposite direction, so
  // two copies ahead of the sent row left one behind as an incoming hit.
  // When two halves of a self echo share the same stamp, keep the exact
  // GUID the search returned, then put the context back in database order.
  const rows = [...raw].sort((a,b) => context
    ? Number(b.guid === context) - Number(a.guid === context)
    : Number(b.from_me === true) - Number(a.from_me === true));
  const unique = dedupeSelfEcho(rows);
  if (context) {
    const order = new Map(raw.map((m,i) => [m.guid, i]));
    unique.sort((a,b) => (order.get(a.guid) ?? 0) - (order.get(b.guid) ?? 0));
  }
  for (const m of unique) {
    const body = (m.text ?? "").replace(/\uFFFC/g, "").trim();
    const files = m.retracted ? [] : (m.attachments || []);
    if (m.retracted || (!body && !files.length && !m.link?.url)) continue;
    out.push({
      chat: chatKey(m),
      name: m.name ?? m.handle ?? chatKey(m),
      handle: String(m.handle || ""),
      service: String(m.service || ""),
      ts: m.ts,
      from_me: m.from_me === true,
      guid: m.guid || "",
      attachments: files,
      ...(m.link?.url && /^https?:\/\//i.test(m.link.url) ? {links:[m.link.url]} : {}),
      text: context ? (body || m.link?.url || "") : snippet(body || m.link?.url || files[0]?.name || "Attachment", query),
      group: isGroupChat(chatKey(m)),
      kind: "message",
      score: messageMatchScore(query, body),
    });
  }
  if (context) return out.map(({score, ...hit}) => hit);
  out.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.ts === b.ts) return 0;
    return a.ts < b.ts ? 1 : -1;
  });
  return out.slice(0, limit).map(({ score: _score, ...hit }) => hit);
}

/** Name, handle, and chat id only. Message bodies are a different search. */
export function conversationHaystack(t: {
  chat?: string; name?: string; handle?: string;
}): string {
  return [t.name, t.handle, t.chat].filter(Boolean).join(" ");
}

export function matchConversations(
  threads: {
    chat?: string; name?: string; handle?: string; service?: string;
    last_ts?: string; last_text?: string; last_from_me?: boolean;
  }[],
  query: string,
  limit = 8,
): SearchHit[] {
  const q = String(query || "").trim();
  if (q === "") return [];
  const scored: { score: number; t: (typeof threads)[number] }[] = [];
  for (const t of threads) {
    const score = fuzzyScore(q, conversationHaystack(t));
    if (score <= 0) continue;
    scored.push({ score, t });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ t }) => {
    const chat = String(t.chat || "");
    return {
      chat,
      name: String(t.name || t.handle || chat),
      handle: String(t.handle || ""),
      service: String(t.service || ""),
      ts: String(t.last_ts || ""),
      from_me: t.last_from_me === true,
      text: String(t.last_text || ""),
      group: isGroupChat(chat),
      kind: "conversation" as const,
    };
  });
}

export function mergeSearchResults(conversations: SearchHit[], messages: SearchHit[]): SearchHit[] {
  return conversations.map((h) => ({ ...h, kind: "conversation" as const }))
    .concat(messages.map((h) => ({ ...h, kind: h.kind ?? "message" })));
}

const savedDir = HOME + "/.local/state/blip";
const savedPath = savedDir + "/saved.json";
function loadSaved() {
  try {
    const data = JSON.parse(readFileSync(savedPath, "utf8"));
    if (!Array.isArray(data)) throw new Error("Invalid saved messages");
    return savedRows(data);
  } catch (e: any) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}

// The elected bar widget serializes updates from both surfaces. No snippets,
// names, handles or URLs enter the file or the notification.
function updateSaved(action: string, guid: string) {
  const previous = loadSaved();
  const changed = changeSaved(previous, guid, action, Date.now());
  const rows = markDue(changed, Date.now());
  if (JSON.stringify(previous) !== JSON.stringify(rows)) {
    mkdirSync(savedDir, {recursive:true, mode:0o700});
    const temp = savedPath + "." + crypto.randomUUID();
    writeFileSync(temp, JSON.stringify(rows), {mode:0o600, flag:"wx"});
    renameSync(temp, savedPath);
  }
  return {rows, notify:rows.some((row, i) => row !== changed[i])};
}

export function parseFilters(value: string, saved: Saved[] = []) {
  const filters: {sender?: string; since?: number; until?: number; has?: string; ids?: string[]; around?: string} = {};
  let error = "";
  const query = value.replace(/(?:^|\s)(from|on|after|before|has|is):(?:"([^"]+)"|(\S+))/gi,
    (whole, key, quoted, word) => {
      const v = String(quoted || word).trim();
      switch (key.toLowerCase()) {
        case "from": filters.sender = v; break;
        case "has":
          if (!/^(photo|file|attachment|link)$/.test(v)) return whole;
          filters.has = v; break;
        case "is":
          if (v !== "saved" && v !== "reminder") return whole;
          filters.ids = saved.filter(r => v === "saved" ? r.starred : r.due > 0).map(r => r.guid);
          break;
        default: {
          const start = new Date(v + "T00:00:00");
          if (!/^\d{4}-\d\d-\d\d$/.test(v) || !Number.isFinite(+start) || start.getDate() !== Number(v.slice(-2))) {
            error = "Use YYYY-MM-DD for dates"; break;
          }
          const next = new Date(+start);
          next.setDate(next.getDate() + 1);
          if (key.toLowerCase() === "on") { filters.since = +start; filters.until = +next; }
          else if (key.toLowerCase() === "before") filters.until = +start;
          else filters.since = +next;
        }
      }
      return " ";
    }).trim();
  return {query, filters, error};
}

export function runSearch(
  query: string,
  limit: number,
  runner = spawnSync,
  threads: Parameters<typeof matchConversations>[0] = [],
  blockedEntries?: string[],
  chat = "",
  around = "", saved?: Saved[],
  page?: { section: string; until: number },
): SearchOutput {
  const fail = (error: string, online = true): SearchOutput =>
    ({ ok: false, online, error, results: [] });
  const spec = parseFilters(around ? "" : String(query || "").trim(), saved ?? (/\bis:(saved|reminder)\b/i.test(query) ? loadSaved() : []));
  const {query:q, filters} = spec;
  if (spec.error) return fail(spec.error);
  if (around) {
    if (!validId(around) || !chat) return fail("Invalid message location");
    filters.around = around;
  }
  if (page) {
    if (!chat) return fail("Invalid message location");
    if (page.until > 0) filters.until = page.until;
  }
  if (filters.ids && !filters.ids.length) return {ok:true, online:true, error:"", results:[]};
  const advanced = Object.keys(filters).length > 0;
  if (!q && !advanced) return fail("empty query");
  const scopedChat = String(chat || "").trim();
  if (scopedChat !== "" && (scopedChat.startsWith("-") || /[\x00-\x1f\x7f]/.test(scopedChat))) {
    return fail("invalid chat filter");
  }

  // The query is message text the moment someone pastes a sentence into the
  // box: stdin to the bridge, never argv on either machine (Astra B#2).
  const baseArgs = ["--json", "--rich", "search", "--stdin"];
  if (advanced) baseArgs.push("--filters");
  const args = scopedChat !== ""
    ? [...baseArgs, "--chat", scopedChat, String(page ? limit : limit * 2)]
    : [...baseArgs, String(limit * 2)];
  let res = runner(shimPath("imsg"), args, {
    encoding: "utf8",
    timeout: 20000,
    input: advanced ? JSON.stringify({query:q, ...filters}) : q,
  });
  // Graceful fallback for older Mac bridges that do not accept `search --chat`.
  if (!advanced && scopedChat !== "" && res.status !== 0 && /unrecognized arguments:.*--chat/i.test(String(res.stderr ?? ""))) {
    res = runner(shimPath("imsg"), [...baseArgs, String(limit * 2)], {
      encoding: "utf8",
      timeout: 20000,
      input: q,
    });
  }
  if (res.error || res.status === null || res.status === 69 || res.status === 255) return fail("Mac unreachable", false);
  if (res.status !== 0) {
    if (advanced) return fail("Check Mac tools under Mac connection in the ⋯ menu");
    const err = (res.stderr || "").toString().trim().split("\n")[0] || `imsg exit ${res.status}`;
    return fail(err);
  }
  try {
    const parsed = JSON.parse(res.stdout as string);
    if (!Array.isArray(parsed)) throw new Error("not an array");
    const blocked = buildBlockedSet(blockedEntries ?? loadBlocklist());
    const aliases = (blocked.size > 0 || scopedChat !== "") ? (loadState().chatAliases ?? {}) : {};
    const scopedMsgs = scopedChat !== ""
      ? parsed.filter((m: ImsgMessage) => {
          const c = chatKey(m);
          return c === scopedChat || aliases[c] === scopedChat || aliases[scopedChat] === c;
        })
      : parsed;
    const visibleMsgs = blocked.size > 0
      ? scopedMsgs.filter((m: ImsgMessage) => {
          const c = chatKey(m);
          if (isGroupIdentifier(c)) return true;
          return !isBlockedChatId(c, blocked, aliases) && !isBlockedHandle(m.handle, blocked);
        })
      : scopedMsgs;
    const visibleThreads = scopedChat !== ""
      ? []
      : blocked.size > 0
      ? threads.filter((t) => {
          const c = String(t.chat || "");
          if (isGroupIdentifier(c)) return true;
          const tAliases = Array.isArray((t as { aliases?: unknown }).aliases)
            ? ((t as { aliases: unknown[] }).aliases.filter((a): a is string => typeof a === "string"))
            : [];
          return !isBlockedChatId(c, blocked, aliases)
            && !isBlockedHandle(t.handle, blocked)
            && !tAliases.some((a) => isBlockedHandle(a, blocked));
        })
      : threads;
    const messages = shapeResults(visibleMsgs, q, limit, around);
    if (page) return { ok: true, online: true, error: "", results: ofSection(page.section, messages), older: olderThan(parsed, page.until, limit) };
    if (filters.has === "photo" || filters.has === "file") {
      for (const m of messages) {
        m.attachments = (m.attachments || []).filter(a => String(a.mime || "").startsWith("image/") === (filters.has === "photo"));
        if (m.text === m.attachments[0]?.name) m.text = "";
      }
    }
    return {
      ok: true, online: true, error: "",
      results: advanced ? messages : mergeSearchResults(matchConversations(visibleThreads, q), messages),
    };
  } catch (e) {
    return fail(`bad JSON from imsg: ${e}`);
  }
}

/** What a gallery section shows of these messages. A video belongs with the photos, and a sticker is neither. */
export function ofSection(section: string, hits: SearchHit[]): SearchHit[] {
  if (section === "Links") return hits;
  const out: SearchHit[] = [];
  for (const hit of hits) {
    const files = (hit.attachments || []).filter((a) => !a.sticker && /^(image|video)\//i.test(String(a.mime || "")) === (section === "Photos"));
    if (files.length) out.push({ ...hit, attachments: files, text: files.some((a) => a.name === hit.text) ? "" : hit.text });
  }
  return out;
}

/** Where the page before this one ends. A stamp is cut to its second, so that second is read again (the panel
 *  leaves out what it has), unless a page held nothing else: then it is stepped over, or it would come for ever. */
export function olderThan(rows: ImsgMessage[], until: number, limit: number): number {
  let oldest = Infinity;
  for (const m of rows) { const at = Date.parse(m.ts); if (at < oldest) oldest = at; }
  if (!Number.isFinite(oldest)) return 0;
  if (!until || oldest + 1000 < until) return oldest + 1000;
  return rows.length < limit ? 0 : oldest;
}

/** One page of a conversation's photos, files or links, newest first. Attachments are asked for whole and sorted
 *  out here: the Mac's own `has:photo` knows no videos, and an older one would answer a new word with everything. */
export function runGallery(section: string, chat: string, until: number, limit: number, runner = spawnSync, blockedEntries?: string[]): SearchOutput {
  const query = section === "Links" ? "has:link" : section === "Photos" || section === "Files" ? "has:attachment" : "";
  if (!query) return { ok: false, online: true, error: "unknown section", results: [] };
  return runSearch(query, limit, runner, [], blockedEntries, chat, "", undefined, { section, until: Number.isSafeInteger(until) && until > 0 ? until : 0 });
}

/** ONE stdin payload: either the legacy array of sidebar identities, or
 *  `{ query, threads, chat? }` — the query is message text the moment a sentence is
 *  pasted into the box, so with `--stdin` it travels here, never argv
 *  (Astra B#2). Read exactly once. */
export function parseStdinPayload(raw: string, wantQuery: boolean): { query: string; chat?: string; threads: Parameters<typeof matchConversations>[0] } {
  try {
    const parsed = JSON.parse(raw.trim() || "null") as unknown;
    if (Array.isArray(parsed)) return { query: "", threads: parsed as Parameters<typeof matchConversations>[0] };
    if (parsed && typeof parsed === "object") {
      const o = parsed as { query?: unknown; chat?: unknown; threads?: unknown };
      const chat = String(o.chat ?? "").trim();
      return {
        query: wantQuery ? String(o.query ?? "").trim() : "",
        ...(chat ? { chat } : {}),
        threads: Array.isArray(o.threads) ? o.threads as Parameters<typeof matchConversations>[0] : [],
      };
    }
  } catch { /* not ours */ }
  return { query: "", threads: [] };
}

if (import.meta.main) {
  const arg = process.argv[2] ?? "";
  if (arg === "--saved") {
    try {
      const {action, guid} = JSON.parse(readFileSync(0, "utf8"));
      writeFileSync(1, JSON.stringify(updateSaved(action, guid)));
    } catch { process.exit(1); }
    process.exit(0);
  }
  const limit = Number(process.argv[3] ?? 40) || 40;
  const input = process.stdin.isTTY ? "" : readFileSync(0, "utf8");
  if (arg === "--page") {
    let out: SearchOutput;
    try {
      const { section, chat, until } = JSON.parse(input);
      out = runGallery(String(section), String(chat || ""), Number(until) || 0, limit);
    } catch (e) { out = { ok: false, online: true, error: String(e), results: [] }; }
    console.log(JSON.stringify(out));
    process.exit(0);
  }
  const payload = parseStdinPayload(input, arg === "--stdin");
  const query = arg === "--stdin" ? payload.query : arg;
  try {
    console.log(JSON.stringify(runSearch(query, limit, spawnSync, payload.threads, undefined, payload.chat ?? "", arg === "--context" ? JSON.parse(input).guid : "")));
  } catch (e) {
    console.log(JSON.stringify({ ok: false, online: true, error: String(e), results: [] }));
  }
}
