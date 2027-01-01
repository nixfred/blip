// inbox.ts
function validId(id) {
  return typeof id === "string" && /^[a-z0-9][a-z0-9:._+-]{0,159}$/i.test(id);
}
function savedRows(input) {
  const out = [];
  if (!Array.isArray(input))
    return out;
  for (const item of input) {
    if (!item || !validId(item.guid) || out.some((r) => r.guid === item.guid))
      continue;
    const due = Number.isSafeInteger(item.due) && item.due > 0 && item.due < 8640000000000000 ? item.due : 0;
    if (item.starred === true || due)
      out.push({
        guid: item.guid,
        starred: item.starred === true,
        due,
        notified: !!due && item.notified === true
      });
  }
  return out;
}
function changeSaved(rows, guid, action, now) {
  if (!validId(guid))
    return rows;
  const old = rows.find((r) => r.guid === guid) || { guid, starred: false, due: 0, notified: false };
  const next = { guid, starred: old.starred, due: old.due, notified: old.notified };
  if (action === "star")
    next.starred = !old.starred;
  else if (action === "hour" || action === "day" || action === "clear") {
    next.due = action === "clear" ? 0 : now + (action === "hour" ? 3600000 : 86400000);
    next.notified = false;
  } else
    return rows;
  const rest = rows.filter((r) => r.guid !== guid);
  return next.starred || next.due ? [next].concat(rest) : rest;
}
function markDue(rows, now) {
  return rows.map((r) => r.due && r.due <= now && !r.notified ? { guid: r.guid, starred: r.starred, due: r.due, notified: true } : r);
}
function sectionQuery(section, text) {
  switch (section) {
    case "Find":
      return text.trim();
    case "Photos":
      return "has:photo";
    case "Files":
      return "has:file";
    case "Links":
      return "has:link";
    case "Saved":
      return "is:saved";
    case "Reminders":
      return "is:reminder";
    default:
      return "";
  }
}
function matches(rows, index, direction) {
  for (let i = index + direction;i >= 0 && i < rows.length; i += direction) {
    if (rows[i].kind === "message" && validId(rows[i].guid))
      return i;
    if (!direction)
      break;
  }
  return -1;
}
function setDraft(host, chat, text, previous = chat) {
  const cache = host.draftCache;
  if (previous === chat && (cache[chat] || "") === text)
    return;
  const next = Object.assign({}, cache);
  delete next[previous];
  if (text)
    next[chat] = text;
  host.draftCache = next;
}
function sidebarDraftPreview(drafts, chat) {
  const text = drafts[chat];
  return typeof text === "string" ? text.trim().slice(0, 240).replace(/\s+/g, " ") : "";
}
function sidebarDraftKeys(drafts) {
  return JSON.stringify(Object.keys(drafts).filter((chat) => sidebarDraftPreview(drafts, chat)));
}
function sidebarDraftRows(rows, keys, folder) {
  if (!keys || keys === "[]")
    return [];
  const chats = new Set(JSON.parse(keys));
  return filterThreads(rows, false, folder).filter((row) => chats.has(String(row.chat)));
}
function filterThreads(rows, unreadOnly, folder = "") {
  const unread = unreadOnly ? rows.filter((r) => r.unread > 0) : rows;
  if (folder === "*")
    return unread;
  if (folder === "unknown" || folder === "spam")
    return unread.filter((r) => r.folder === folder);
  return unread.filter((r) => r.folder !== "unknown" && r.folder !== "spam");
}
function folderStats(rows) {
  const stats = { unknown: 0, unknownUnread: 0, spam: 0, spamUnread: 0, inboxUnread: 0 };
  if (!Array.isArray(rows))
    return stats;
  for (let i = 0;i < rows.length; i++) {
    const row = rows[i];
    if (!row)
      continue;
    const unread = Number(row.unread) > 0;
    if (row.folder === "unknown") {
      stats.unknown++;
      if (unread)
        stats.unknownUnread++;
    } else if (row.folder === "spam") {
      stats.spam++;
      if (unread)
        stats.spamUnread++;
    } else if (unread)
      stats.inboxUnread++;
  }
  return stats;
}
function syncSample(previous, start, now, ok) {
  return {
    last: ok ? now : previous.last,
    elapsed: Math.max(0, now - start),
    interrupted: ok ? 0 : previous.interrupted || start,
    recovery: ok && previous.interrupted ? Math.max(0, now - previous.interrupted) : previous.recovery
  };
}
function readStatus(read, error) {
  if (/permission|accessibility|automation|not authorized|denied/i.test(error))
    return { reason: "permission", pending: read?.pending || 0 };
  if (/unsupported|no mark all|mark all as read.*(absent|missing|unavailable)/i.test(error))
    return { reason: "unsupported", pending: read?.pending || 0 };
  return read;
}
function recoveries(old, submitted, remaining, unconfirmed) {
  const seen = submitted.map((p) => p.localId);
  const next = old.filter((p) => !seen.includes(p.localId));
  for (const row of remaining) {
    if (row.localId && row.failureReason === unconfirmed && !row.replyGuid && !row.replyText && !row.replyAttachment && !next.some((p) => p.localId === row.localId))
      next.push(row);
  }
  return next;
}
function bridgeInfo(raw, shipped = "") {
  const version = (v) => typeof v === "string" && /^\d{1,3}(\.\d{1,3}){1,2}$/.test(v) ? v : "unknown";
  const gui = raw && raw.version === 1 ? raw.gui : null;
  const digest = (v) => typeof v === "string" && /^[0-9a-f]{16}$/.test(v) ? v : "";
  const ours = digest(shipped);
  const compatibility = raw && raw.legacy ? "Update needed" : typeof gui !== "boolean" ? "Check connection" : raw.protocol !== 2 ? "Update needed" : raw.tools !== true ? "Reinstall needed" : !ours ? "Compatible" : digest(raw.digest) === ours ? "Up to date" : "Don't match app";
  return {
    session: gui === true ? "Signed in" : gui === false ? "Signed out" : "Unavailable",
    mac: version(raw && raw.mac),
    compatibility,
    stale: ["Update needed", "Reinstall needed", "Don't match app"].indexOf(compatibility) !== -1
  };
}
function healthRows(app, info, online, healthy, live, sample, read, now, uncertain) {
  const elapsed = (n) => n < 1000 ? n + " ms" : (n / 1000).toFixed(1) + " s";
  const appVersion = /^v?\d+\.\d+\.\d+$/.test(app) ? app : "unknown";
  const count = read && Number.isSafeInteger(read.pending) ? read.pending : 0;
  return [
    ["Connection", !online ? "Offline" : !healthy ? "Sync error" : "Online"],
    ["Last good sync", sample.last ? Math.max(0, Math.floor((now - sample.last) / 1000)) + " s ago" : "Waiting"],
    ["Updates", !online ? "Reconnecting" : live ? "Live" : "Polling"],
    ["Last poll", sample.elapsed ? elapsed(sample.elapsed) : "Waiting"],
    ["Last recovery", sample.recovery ? elapsed(sample.recovery) : "None recorded"],
    ["Mac session", info.session],
    ["Read sync", read && read.reason === "permission" ? "Check permissions" : read && read.reason === "unsupported" ? "Unsupported on Mac" : count + " pending" + (!count ? "" : read.reason === "locked" ? " · unlock Mac" : " · retrying")],
    ["Unconfirmed sends", String(Math.max(0, Math.floor(uncertain) || 0))],
    ["App / macOS", appVersion + " / " + info.mac],
    ["Mac tools", info.compatibility]
  ];
}
function unreadBoundary(rows, count, oldest) {
  if (!(count > 0))
    return "";
  let match = "";
  for (let i = rows.length - 1;i >= 0; i--) {
    const row = rows[i];
    if (row.from_me || row.pending || row.scheduled || !row.ts)
      continue;
    if (oldest && row.ts < oldest)
      break;
    if (row.ts === oldest)
      match = row.guid || "";
    if (--count === 0 && (!oldest || row.ts === oldest))
      return row.guid || "";
  }
  return match;
}
function openingLimit(count) {
  return Math.min(1600, Math.max(80, count + 20));
}
function earlierLimit(rows, oldest, limit, earlier) {
  return oldest && earlier && rows[0]?.ts && rows[0].ts > oldest ? Math.min(1600, limit * 2) : limit;
}
function newMessages(opening, openingOldest, unread, oldest) {
  if (!(opening > 0) || !(unread > 0))
    return Math.max(0, opening, unread);
  return oldest && openingOldest && oldest > openingOldest ? opening + unread : Math.max(opening, unread);
}
function jumpLabel(arrived, unread) {
  if (!arrived)
    return "↓";
  return unread > 0 ? "↓ " + unread + (unread === 1 ? " new message" : " new messages") : "↓ New messages";
}
export {
  bridgeInfo,
  changeSaved,
  earlierLimit,
  filterThreads,
  folderStats,
  healthRows,
  jumpLabel,
  markDue,
  matches,
  newMessages,
  openingLimit,
  readStatus,
  recoveries,
  savedRows,
  sectionQuery,
  setDraft,
  sidebarDraftKeys,
  sidebarDraftPreview,
  sidebarDraftRows,
  syncSample,
  unreadBoundary,
  validId
};
