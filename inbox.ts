// Pure policy shared by both views. Qt's JS engine does not support object spread.
export type Saved = {guid: string; starred: boolean; due: number; notified: boolean};
export function validId(id: unknown): boolean {
  return typeof id === "string" && /^[a-z0-9][a-z0-9:._+-]{0,159}$/i.test(id);
}

export function savedRows(input: unknown): Saved[] {
  const out: Saved[] = [];
  if (!Array.isArray(input)) return out;
  for (const item of input) {
    if (!item || !validId(item.guid) || out.some(r => r.guid === item.guid)) continue;
    const due = Number.isSafeInteger(item.due) && item.due > 0 && item.due < 8640000000000000 ? item.due : 0;
    if (item.starred === true || due) out.push({guid:item.guid, starred:item.starred === true,
      due, notified: !!due && item.notified === true});
  }
  return out;
}

export function changeSaved(rows: Saved[], guid: string, action: string, now: number): Saved[] {
  if (!validId(guid)) return rows;
  const old = rows.find(r => r.guid === guid) || {guid, starred:false, due:0, notified:false};
  const next = {guid, starred:old.starred, due:old.due, notified:old.notified};
  if (action === "star") next.starred = !old.starred;
  else if (action === "hour" || action === "day" || action === "clear") {
    next.due = action === "clear" ? 0 : now + (action === "hour" ? 3600000 : 86400000);
    next.notified = false;
  } else return rows;
  const rest = rows.filter(r => r.guid !== guid);
  return next.starred || next.due ? [next].concat(rest) : rest;
}

export function markDue(rows: Saved[], now: number): Saved[] {
  return rows.map(r => r.due && r.due <= now && !r.notified
    ? {guid:r.guid, starred:r.starred, due:r.due, notified:true} : r);
}

export function sectionQuery(section: string, text: string) {
  switch (section) {
    case "Find": return text.trim();
    case "Photos": return "has:photo";
    case "Files": return "has:file";
    case "Links": return "has:link";
    case "Saved": return "is:saved";
    case "Reminders": return "is:reminder";
    default: return "";
  }
}

export function matches(rows: any[], index: number, direction: number): number {
  for (let i = index + direction; i >= 0 && i < rows.length; i += direction) {
    if (rows[i].kind === "message" && validId(rows[i].guid)) return i;
    if (!direction) break;
  }
  return -1;
}

// Both surfaces bind to the same in-memory cache. Replace it only for a
// real edit, so restoring a draft on open doesn't wake the other surface.
type Drafts = Record<string, string>;
export function setDraft(host: { draftCache: Drafts }, chat: string, text: string, previous = chat) {
  const cache = host.draftCache;
  if (previous === chat && (cache[chat] || "") === text) return;
  const next = Object.assign({}, cache);
  delete next[previous];
  if (text) next[chat] = text;
  host.draftCache = next;
}

export function sidebarDraftPreview(drafts: Drafts, chat: string): string {
  const text = drafts[chat];
  return typeof text === "string" ? text.trim().slice(0, 240).replace(/\s+/g, " ") : "";
}

// Keep membership separate from text. QML compares this string by value,
// so typing another letter never rebuilds the conversation list.
export function sidebarDraftKeys(drafts: Drafts): string {
  return JSON.stringify(Object.keys(drafts).filter(chat => sidebarDraftPreview(drafts, chat)));
}

export function sidebarDraftRows(rows: any[], keys: string, folder: string) {
  if (!keys || keys === "[]") return [];
  const chats = new Set<string>(JSON.parse(keys));
  return filterThreads(rows, false, folder).filter(row => chats.has(String(row.chat)));
}

/** "" is Messages. "*" is every list, which search uses. */
export function filterThreads(rows: any[], unreadOnly: boolean, folder: string = ""): any[] {
  const unread = unreadOnly ? rows.filter(r => r.unread > 0) : rows;
  if (folder === "*") return unread;
  if (folder === "unknown" || folder === "spam") return unread.filter(r => r.folder === folder);
  return unread.filter(r => r.folder !== "unknown" && r.folder !== "spam");
}

/** How many conversations each of Messages' other lists holds, and how many of them are unread. */
export function folderStats(rows: any[]) {
  const stats = { unknown: 0, unknownUnread: 0, spam: 0, spamUnread: 0, inboxUnread: 0 };
  if (!Array.isArray(rows)) return stats;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const unread = Number(row.unread) > 0;
    if (row.folder === "unknown") {
      stats.unknown++;
      if (unread) stats.unknownUnread++;
    } else if (row.folder === "spam") {
      stats.spam++;
      if (unread) stats.spamUnread++;
    } else if (unread) stats.inboxUnread++;
  }
  return stats;
}

export type Sync = {last: number; elapsed: number; interrupted: number; recovery: number};
export function syncSample(previous: Sync, start: number, now: number, ok: boolean): Sync {
  return {
    last: ok ? now : previous.last,
    elapsed: Math.max(0, now - start),
    interrupted: ok ? 0 : previous.interrupted || start,
    recovery: ok && previous.interrupted ? Math.max(0, now - previous.interrupted) : previous.recovery,
  };
}

export function readStatus(read: any, error: string) {
  if (/permission|accessibility|automation|not authorized|denied/i.test(error)) return {reason:"permission", pending: read?.pending || 0};
  if (/unsupported|no mark all|mark all as read.*(absent|missing|unavailable)/i.test(error)) return {reason:"unsupported", pending:read?.pending || 0};
  return read;
}

// Preserve uncertain sends through a window rebuild. A stale thread snapshot
// can settle only IDs the request included. Never submit from this ledger.
export function recoveries(old: any[], submitted: any[], remaining: any[], unconfirmed: string) {
  const seen = submitted.map(p => p.localId);
  const next = old.filter(p => !seen.includes(p.localId));
  for (const row of remaining) {
    if (row.localId && row.failureReason === unconfirmed && !row.replyGuid && !row.replyText && !row.replyAttachment &&
        !next.some(p => p.localId === row.localId)) next.push(row);
  }
  return next;
}

/** `shipped` is the digest of the Mac tools this Blip came with (bridge-tools.ts), "" when it is not known. */
export function bridgeInfo(raw: any, shipped = "") {
  // Never include arbitrary text or exception details in a support report.
  const version = (v: unknown) => typeof v === "string" && /^\d{1,3}(\.\d{1,3}){1,2}$/.test(v) ? v : "unknown";
  const gui = raw && raw.version === 1 ? raw.gui : null;
  const digest = (v: unknown) => typeof v === "string" && /^[0-9a-f]{16}$/.test(v) ? v : "";
  const ours = digest(shipped);
  const compatibility = raw && raw.legacy ? "Update needed" : typeof gui !== "boolean" ? "Check connection"
    : raw.protocol !== 2 ? "Update needed" : raw.tools !== true ? "Reinstall needed"
    : !ours ? "Compatible" : digest(raw.digest) === ours ? "Up to date" : "Don't match app";
  return { session: gui === true ? "Signed in" : gui === false ? "Signed out" : "Unavailable",
    mac: version(raw && raw.mac), compatibility,
    stale: ["Update needed", "Reinstall needed", "Don't match app"].indexOf(compatibility) !== -1 };
}

export function healthRows(app: string, info: ReturnType<typeof bridgeInfo>, online: boolean, healthy: boolean,
                           live: boolean, sample: Sync, read: any, now: number, uncertain: number) {
  const elapsed = (n: number) => n < 1000 ? n + " ms" : (n / 1000).toFixed(1) + " s";
  const appVersion = /^v?\d+\.\d+\.\d+$/.test(app) ? app : "unknown";
  const count = read && Number.isSafeInteger(read.pending) ? read.pending : 0;
  return [
    ["Connection", !online ? "Offline" : !healthy ? "Sync error" : "Online"],
    ["Last good sync", sample.last ? Math.max(0, Math.floor((now - sample.last) / 1000)) + " s ago" : "Waiting"],
    ["Updates", !online ? "Reconnecting" : live ? "Live" : "Polling"],
    ["Last poll", sample.elapsed ? elapsed(sample.elapsed) : "Waiting"],
    ["Last recovery", sample.recovery ? elapsed(sample.recovery) : "None recorded"],
    ["Mac session", info.session],
    ["Read sync", read && read.reason === "permission" ? "Check permissions"
      : read && read.reason === "unsupported" ? "Unsupported on Mac"
      : count + " pending" + (!count ? "" : read.reason === "locked" ? " · unlock Mac" : " · retrying")],
    ["Unconfirmed sends", String(Math.max(0, Math.floor(uncertain) || 0))],
    ["App / macOS", appVersion + " / " + info.mac],
    ["Mac tools", info.compatibility],
  ];
}

// The ledger counts inbound rows, including activity that can be folded into
// an older bubble. Never walk back into read history for a reaction alone.
type UnreadRow = { guid?: string; ts?: string; from_me?: boolean; pending?: boolean; scheduled?: boolean };
export function unreadBoundary(rows: UnreadRow[], count: number, oldest: string): string {
  if (!(count > 0)) return "";
  let match = "";
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.from_me || row.pending || row.scheduled || !row.ts) continue;
    if (oldest && row.ts < oldest) break;
    if (row.ts === oldest) match = row.guid || "";
    // Time has second precision. The count breaks ties at the boundary
    // and covers older hosts with no timestamp.
    if (--count === 0 && (!oldest || row.ts === oldest)) return row.guid || "";
  }
  return match;
}

export function openingLimit(count: number): number {
  return Math.min(1600, Math.max(80, count + 20));
}

export function earlierLimit(rows: UnreadRow[], oldest: string, limit: number, earlier: boolean): number {
  return oldest && earlier && rows[0]?.ts && rows[0].ts > oldest
    ? Math.min(1600, limit * 2) : limit;
}

/** How many new messages the jump button stands for: those the conversation was opened with, until the reader has
 *  been to the newest, and those since. The live count holds the opening ones as well until the Mac has them read,
 *  which its oldest unread message says. */
export function newMessages(opening: number, openingOldest: string, unread: number, oldest: string): number {
  if (!(opening > 0) || !(unread > 0)) return Math.max(0, opening, unread);
  return oldest && openingOldest && oldest > openingOldest ? opening + unread : Math.max(opening, unread);
}

export function jumpLabel(arrived: boolean, unread: number): string {
  if (!arrived) return "↓";
  return unread > 0 ? "↓ " + unread + (unread === 1 ? " new message" : " new messages") : "↓ New messages";
}
