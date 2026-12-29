// message-actions.ts
var HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
};
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}
var BARE_TLD = "com|org|net|edu|gov|io|ai|co|dev|app|me|us|uk|ca|de|fr|jp|au|nz|gg|tv|fm|to|ly|xyz|cloud|tech|site|page|link|news|info|biz|pro|live|store|shop|club|social|video|music|studio|design|build|run|systems|network|digital|online|world|be|eu|kr|sg|hk|tw";
var URL_RE = new RegExp(`\\bhttps?:\\/\\/[^\\s<>"']+|\\bwww\\.[^\\s<>"']+\\.[^\\s<>"']+|\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${BARE_TLD})(?=$|[/?#.,;:!?\\s)\\]}'"])(?:\\/[^\\s<>"']*)?`, "gi");
function findUrls(t) {
  const found = [];
  URL_RE.lastIndex = 0;
  for (let m = URL_RE.exec(t);m !== null; m = URL_RE.exec(t)) {
    if (m.index > 0 && /[@./\w-]/.test(t[m.index - 1]))
      continue;
    let url = m[0].replace(/[.,;:!?\]]+$/, "");
    while (url.endsWith(")") && url.split("(").length < url.split(")").length)
      url = url.slice(0, -1);
    url = url.replace(/[.,;:!?\]]+$/, "");
    const href = /^https?:\/\//i.test(url) ? url : "https://" + url;
    found.push({ start: m.index, end: m.index + url.length, url, href });
  }
  return found;
}
function distinctUrls(text) {
  const links = [];
  for (const { href } of findUrls(text))
    if (!links.includes(href))
      links.push(href);
  return links;
}
function cardWords(text, toHtml) {
  const urls = findUrls(text);
  if (urls.length !== 1)
    return null;
  const { start, end, url, href } = urls[0];
  const before = text.slice(0, start).replace(/\s+$/, ""), after = text.slice(end).replace(/^\s+/, "");
  if (before === "" && after === "")
    return null;
  if (before === "" || after === "") {
    const words = before || after;
    return { text: words, html: toHtml ? toHtml(words) || escapeHtml(words).replace(/\n/g, "<br>") : "" };
  }
  const m = /^(?:https?:\/\/)?(?:www\.)?([^/?#]+)(\/[^/?#]+)?/i.exec(url);
  const short = m[1] + (m[2] && m[2].length <= 24 ? m[2] : "");
  return {
    text: text.slice(0, start) + short + text.slice(end),
    html: toHtml ? toHtml(text).replace(`<a href="${escapeHtml(href)}">${escapeHtml(url)}</a>`, () => `<a href="${escapeHtml(href)}">${escapeHtml(short)}</a>`) : ""
  };
}
function quoteText(message) {
  if (message.retracted)
    return "";
  return String(message.text || message.link?.url || "").replace(/\s+/g, " ").trim();
}
function quotedDraft(message, draft) {
  const text = quoteText(message);
  if (!text)
    return draft;
  let i = 0;
  let count = 0;
  while (i < text.length && count < 200) {
    const cp = text.codePointAt(i);
    i += cp > 65535 ? 2 : 1;
    count++;
  }
  const excerpt = i < text.length ? text.slice(0, i) + "…" : text;
  return "> " + excerpt + `

` + draft;
}
var LINK = /:\/\/|\bwww\./i;
function canReply(message, _group = false) {
  if (!message || !String(message.guid || ""))
    return false;
  if (message.retracted || message.audio || message.pending || message.failed || message.scheduled)
    return false;
  const text = String(message.text || "").trim();
  const files = message.attachments ?? [];
  if (message.link)
    return true;
  if (text !== "")
    return files.length === 0 || !LINK.test(text);
  const only = files[0];
  return files.length === 1 && !!only && !only.sticker && String(only.mime || "").toLowerCase().startsWith("image/");
}
function canUnsend(message, now) {
  return ownWithin(message, now, 120000);
}
function canEdit(message, now) {
  return ownWithin(message, now, 900000);
}
function canDelete(message) {
  if (!message || !String(message.guid || ""))
    return false;
  if (message.retracted || message.pending || message.failed || message.scheduled)
    return false;
  if (message.link)
    return true;
  const words = String(message.text || "").replace(/\uFFFC/g, "").trim() !== "", files = message.attachments ?? [];
  return words ? files.length === 0 : files.length === 1 && !files[0].sticker;
}
function ownWithin(message, now, limit) {
  if (!message || message.from_me !== true || !String(message.guid || ""))
    return false;
  if (message.retracted || message.audio || message.pending || message.failed || message.scheduled || message.link)
    return false;
  if ((message.attachments ?? []).length > 0)
    return false;
  const text = String(message.text || "").replace(/\uFFFC/g, "").trim();
  if (text === "" || LINK.test(text))
    return false;
  const ms = Date.parse(String(message.ts ?? ""));
  if (!Number.isFinite(ms) || !Number.isFinite(now))
    return false;
  const age = now - ms;
  return age > -60000 && age < limit;
}
function replyTarget(message) {
  const attachment = (message.attachments ?? [])[0] ?? null;
  return {
    guid: String(message.guid || ""),
    text: quoteLabel(quoteText(message), message) || (attachment ? "Photo" : ""),
    mine: message.from_me === true,
    name: String(message.name || ""),
    attachment
  };
}
function bubbleIndexByGuid(bubbles, guid) {
  if (!guid)
    return -1;
  return (bubbles || []).findIndex((b) => String(b?.guid || "") === guid);
}
var SAFE_ATTACHMENT_MIMES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/apng",
  "image/heic",
  "image/heif",
  "image/tiff",
  "image/bmp",
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "audio/mpeg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
  "audio/amr",
  "audio/x-caf",
  "application/pdf",
  "text/plain",
  "text/vcard",
  "text/calendar"
];
function saveableMime(mime) {
  const m = String(mime || "").trim().toLowerCase();
  return SAFE_ATTACHMENT_MIMES.indexOf(m) >= 0;
}
function openableMime(mime) {
  return saveableMime(mime);
}
function attachmentActions(att) {
  const id = String(att?.id ?? "");
  if (!id)
    return { open: false, copy: false, save: false, saveLabel: "" };
  const safe = saveableMime(att?.mime);
  const image = safe && String(att?.mime || "").trim().toLowerCase().indexOf("image/") === 0;
  return { open: true, copy: image, save: safe, saveLabel: image ? "Save image…" : "Save…" };
}
function quoteLabel(text, original) {
  const only = findUrls(text);
  if (only.length !== 1 || only[0].url !== text.trim())
    return text;
  const title = String(original?.link?.title || "").split(`
`)[0].trim();
  return title || only[0].href.replace(/^https?:\/\/(?:www\.)?([^/?#]+).*$/i, "$1");
}
function replyJoined(bubbles, index) {
  const reply = bubbles[index], above = bubbles[index - 1], to = reply && reply.replyGuid;
  return !!to && !!above && !reply.day && !above.retracted && (above.guid === to || above.replyGuid === to);
}
function threadBreak(bubbles, index) {
  const row = bubbles[index], next = bubbles[index + 1];
  if (!row || !next)
    return false;
  return (row.replyGuid || "") !== (next.replyGuid || "") || !!next.replyGuid && !replyJoined(bubbles, index + 1);
}
function threadLine(height, at, start, end, unit) {
  const n = (v) => Math.round(v * 100) / 100;
  const share = height / Math.max(1, (start ? 1 : 0) + (end ? 1 : 0));
  const r = Math.min(24 * unit, share), k = Math.min(12 * unit, share);
  const out = at + 27 * unit, flat = at + 21 * unit, side = at + 2.75 * unit;
  let path = start === "bend" ? `M ${n(out)} 0 L ${n(flat)} 0 C ${n(at + 6 * unit)} 0 ${n(at)} ${n(r / 3)} ${n(at)} ${n(r)}` : start === "loop" ? `M ${n(side)} 0 C ${n(side)} ${n(k / 3)} ${n(at)} ${n(k / 2)} ${n(at)} ${n(k)}` : `M ${n(at)} 0`;
  if (end === "bend")
    path += ` L ${n(at)} ${n(height - r)} C ${n(at)} ${n(height - r / 3)} ${n(at + 6 * unit)} ${n(height)} ${n(flat)} ${n(height)} L ${n(out)} ${n(height)}`;
  else if (end === "loop") {
    const d = n(11 * unit), a = n(5.5 * unit);
    path += ` L ${n(at)} ${n(height - k)} C ${n(at)} ${n(height - k / 2)} ${n(side)} ${n(height - k / 3)} ${n(side)} ${n(height)}` + ` a ${a} ${a} 0 1 0 ${d} 0 a ${a} ${a} 0 1 0 ${-d} 0`;
  } else
    path += ` L ${n(at)} ${n(height)}`;
  return path;
}
function replyCounts(bubbles) {
  const all = {};
  bubbles.forEach((b, i) => {
    if (!b.replyGuid)
      return;
    const was = all[b.replyGuid];
    all[b.replyGuid] = { n: (was ? was.n : 0) + 1, last: String(b.guid || ""), apart: !!was && was.apart || !replyJoined(bubbles, i) };
  });
  const out = {};
  for (const guid of Object.keys(all))
    if (all[guid].apart || all[guid].n > 1)
      out[guid] = { n: all[guid].n, last: all[guid].last };
  return out;
}
function forwardOf(message) {
  if (!message || !String(message.guid || "") || message.retracted || message.pending || message.failed || message.scheduled)
    return null;
  const files = message.attachments ?? [];
  if (files.length > 5 || files.some((f) => !String(f.id ?? "") || !!f.sticker || !saveableMime(f.mime)))
    return null;
  const text = String(message.text || message.link && message.link.url || "").replace(/\uFFFC/g, "").trim();
  return text !== "" || files.length > 0 ? { text, files: files.slice() } : null;
}
var LATE_AFTER_MS = 3 * 60000;
var LATE_UNTIL_MS = 30 * 86400000;
function isLate(message, now, after = LATE_AFTER_MS) {
  if (!message || message.undelivered !== true || message.retracted)
    return false;
  const age = now - Date.parse(String(message.ts ?? ""));
  return age >= after && age < LATE_UNTIL_MS;
}
function sendAsText(message, now) {
  return message && message.guid && message.textAs && isLate(message, now, -Infinity) ? "Send as " + message.textAs : "";
}
function sentFileName(name) {
  if (/^draft-\d+-\d+-[0-9a-f]+\.m4a$/.test(name))
    return "Audio Message.m4a";
  return name.replace(/^\d+-(?:orig|jpg|png)-(?=.)/, "");
}
function replyThread(bubbles, guid) {
  const target = guid ? bubbles.find((b) => b.guid === guid) : undefined;
  if (!target)
    return [];
  const first = target.replyGuid || guid;
  const rows = [];
  bubbles.forEach((b, i) => {
    if (b.guid === guid || b.guid && (b.guid === first || b.replyGuid === first))
      rows.push(i);
  });
  return rows;
}
export {
  LATE_UNTIL_MS,
  SAFE_ATTACHMENT_MIMES,
  attachmentActions,
  bubbleIndexByGuid,
  canDelete,
  canEdit,
  canReply,
  canUnsend,
  cardWords,
  distinctUrls,
  escapeHtml,
  findUrls,
  forwardOf,
  isLate,
  openableMime,
  quoteLabel,
  quoteText,
  quotedDraft,
  replyCounts,
  replyJoined,
  replyTarget,
  replyThread,
  saveableMime,
  sendAsText,
  sentFileName,
  threadBreak,
  threadLine
};
