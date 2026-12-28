// Pure message helpers (quotation, the selected bubble, attachment menu rows), shared with the QML renderer.
// Rebuild: bun build message-actions.ts --target browser --format esm --outfile MessageActions.mjs

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};

export function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);
}

const BARE_TLD = "com|org|net|edu|gov|io|ai|co|dev|app|me|us|uk|ca|de|fr|jp|au|nz|gg|tv|fm|to|ly|xyz|cloud|tech|site|page|link|news|info|biz|pro|live|store|shop|club|social|video|music|studio|design|build|run|systems|network|digital|online|world|be|eu|kr|sg|hk|tw";
const URL_RE = new RegExp(
  `\\bhttps?:\\/\\/[^\\s<>"']+|\\bwww\\.[^\\s<>"']+\\.[^\\s<>"']+|\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${BARE_TLD})(?=$|[/?#.,;:!?\\s)\\]}'"])(?:\\/[^\\s<>"']*)?`,
  "gi",
);

/** Every web address in a message, in order. */
export function findUrls(t: string): { start: number; end: number; url: string; href: string }[] {
  const found: { start: number; end: number; url: string; href: string }[] = [];
  URL_RE.lastIndex = 0;
  for (let m = URL_RE.exec(t); m !== null; m = URL_RE.exec(t)) {
    // Reject email domains (user@example.com) and mid-path/mid-word matches
    if (m.index > 0 && /[@./\w-]/.test(t[m.index - 1]!)) continue;
    // Trailing punctuation reads as prose, not URL: "see https://x.com."
    let url = m[0].replace(/[.,;:!?\]]+$/, "");
    // A ")" that closes a "(" inside the URL belongs to it (Wikipedia_(band)).
    while (url.endsWith(")") && (url.split("(").length) < (url.split(")").length)) url = url.slice(0, -1);
    url = url.replace(/[.,;:!?\]]+$/, "");
    const href = /^https?:\/\//i.test(url) ? url : "https://" + url;
    found.push({ start: m.index, end: m.index + url.length, url, href });
  }
  return found;
}

/** The share sheet offers each destination once. A card needs exactly one occurrence. */
export function distinctUrls(text: string): string[] {
  const links: string[] = [];
  for (const { href } of findUrls(text)) if (!links.includes(href)) links.push(href);
  return links;
}

/** The words beside a card. The address leaves a message it starts or ends, as Messages sends the two apart; in the
 *  middle of a sentence it stays, short, because the sentence needs it. */
export function cardWords(text: string, toHtml?: (words: string) => string): { text: string; html: string } | null {
  const urls = findUrls(text);
  if (urls.length !== 1) return null;
  const { start, end, url, href } = urls[0]!;
  // Qt 6.8's JS engine has trim(), but no trimStart()/trimEnd().
  const before = text.slice(0, start).replace(/\s+$/, ""), after = text.slice(end).replace(/^\s+/, "");
  if (before === "" && after === "") return null;
  if (before === "" || after === "") {
    const words = before || after;
    // Always markup: a bubble already drawn as rich text shows its source when it is told to be plain.
    return { text: words, html: toHtml ? toHtml(words) || escapeHtml(words).replace(/\n/g, "<br>") : "" };
  }
  const m = /^(?:https?:\/\/)?(?:www\.)?([^/?#]+)(\/[^/?#]+)?/i.exec(url)!;
  const short = m[1]! + (m[2] && m[2].length <= 24 ? m[2] : "");
  return { text: text.slice(0, start) + short + text.slice(end),
           html: toHtml ? toHtml(text).replace(`<a href="${escapeHtml(href)}">${escapeHtml(url)}</a>`, () => `<a href="${escapeHtml(href)}">${escapeHtml(short)}</a>`) : "" };
}

export interface QuotableMessage {
  text?: string;
  link?: { url?: string; title?: string } | null;
  retracted?: boolean;
}

export function quoteText(message: QuotableMessage): string {
  if (message.retracted) return "";
  return String(message.text || message.link?.url || "").replace(/\s+/g, " ").trim();
}

/** Keep the existing short quotation convention, with a visible truncation mark.
 * The user's draft is retained byte-for-byte after the quotation. */
export function quotedDraft(message: QuotableMessage, draft: string): string {
  const text = quoteText(message);
  if (!text) return draft;
  let i = 0;
  let count = 0;
  while (i < text.length && count < 200) {
    const cp = text.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    count++;
  }
  const excerpt = i < text.length ? text.slice(0, i) + "…" : text;
  return "> " + excerpt + "\n\n" + draft;
}

export interface ReplyAttachment {
  id?: string | number;
  name?: string;
  mime?: string | null;
  sticker?: unknown;
}
export interface ReplyableMessage extends QuotableMessage {
  guid?: string;
  from_me?: boolean;
  name?: string;
  attachments?: ReplyAttachment[] | null;
  audio?: boolean;
  pending?: boolean;
  failed?: boolean;
  scheduled?: boolean;
  undelivered?: boolean;
  textAs?: string;
  ts?: string;
}

const LINK = /:\/\/|\bwww\./i;

/** True when the Mac's imsg-reply would act on the bubble: text, a link or its card,
 *  attachment with caption, or one picture with no caption, in a 1:1 or a group. */
export function canReply(message: ReplyableMessage | null | undefined, _group = false): boolean {
  if (!message || !String(message.guid || "")) return false;
  if (message.retracted || message.audio || message.pending || message.failed || message.scheduled) return false;
  const text = String(message.text || "").trim();
  const files = message.attachments ?? [];
  if (message.link) return true;
  if (text !== "") return files.length === 0 || !LINK.test(text);
  const only = files[0];
  return files.length === 1 && !!only && !only.sticker && String(only.mime || "").toLowerCase().startsWith("image/");
}

/** True when the menu may offer Undo Send. The Mac tool remains the hard gate.
 *  Own plain text, inside two minutes of the bubble's UTC stamp, in a 1:1 or a group.
 *  A stamp up to a minute in the future is clock skew; exactly two minutes is
 *  too old. Pictures, links and cards stay out until their action is measured. */
export function canUnsend(message: ReplyableMessage | null | undefined, now: number): boolean {
  return ownWithin(message, now, 120_000);
}

/** True when the menu may offer Edit: the same messages, for fifteen minutes. */
export function canEdit(message: ReplyableMessage | null | undefined, now: number): boolean {
  return ownWithin(message, now, 900_000);
}

/** True when the menu may offer Delete: anybody's message of one part, words or a file. The Mac tool is the gate. */
export function canDelete(message: ReplyableMessage | null | undefined): boolean {
  if (!message || !String(message.guid || "")) return false;
  if (message.retracted || message.pending || message.failed || message.scheduled) return false;
  if (message.link) return true;
  const words = String(message.text || "").replace(/\uFFFC/g, "").trim() !== "", files = message.attachments ?? [];
  return words ? files.length === 0 : files.length === 1 && !files[0]!.sticker;
}

function ownWithin(message: ReplyableMessage | null | undefined, now: number, limit: number): boolean {
  if (!message || message.from_me !== true || !String(message.guid || "")) return false;
  if (message.retracted || message.audio || message.pending || message.failed || message.scheduled || message.link) return false;
  if ((message.attachments ?? []).length > 0) return false;
  const text = String(message.text || "").replace(/\uFFFC/g, "").trim();
  if (text === "" || LINK.test(text)) return false;
  const ms = Date.parse(String(message.ts ?? ""));
  if (!Number.isFinite(ms) || !Number.isFinite(now)) return false;
  const age = now - ms;
  return age > -60_000 && age < limit;
}

export interface ReplyTarget {
  guid: string;
  text: string;
  mine: boolean;
  name: string;
  attachment: ReplyAttachment | null;
}

/** What the composer's banner and the pending bubble need to know. */
export function replyTarget(message: ReplyableMessage): ReplyTarget {
  const attachment = (message.attachments ?? [])[0] ?? null;
  return {
    guid: String(message.guid || ""),
    text: quoteLabel(quoteText(message), message) || (attachment ? "Photo" : ""),
    mine: message.from_me === true,
    name: String(message.name || ""),
    attachment,
  };
}

/** Where the selected bubble is after a reload: the row with the same guid,
 *  or -1 when it is gone or has none. A reload renumbers the rows, and a
 *  tapback landing on the selected bubble is itself a reload. */
export function bubbleIndexByGuid(bubbles: { guid?: string }[], guid: string): number {
  if (!guid) return -1;
  return (bubbles || []).findIndex((b) => String(b?.guid || "") === guid);
}

export interface MenuAttachment {
  id?: string | number;
  mime?: string;
}
export interface AttachmentActions {
  /** Open: the same fetch-then-open path a click takes (openableMime still gates xdg-open). */
  open: boolean;
  /** Copy image: the picture itself on the clipboard, as Ctrl+C does for a picture bubble. */
  copy: boolean;
  /** Save…: a copy of the fetched original at a place the user picks. */
  save: boolean;
  saveLabel: string;
}

/** Explicit safe media/document MIME allowlist matching fetch.ts MIME_EXT.
 *  Every entry caches under a fixed non-executable extension (never .bin,
 *  never image/svg+xml), so xdg-open never falls back to magic-byte sniffing. */
export const SAFE_ATTACHMENT_MIMES: readonly string[] = [
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/apng",
  "image/heic", "image/heif", "image/tiff", "image/bmp",
  "video/mp4", "video/quicktime", "video/x-m4v",
  "audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/amr", "audio/x-caf",
  "application/pdf", "text/plain", "text/vcard", "text/calendar",
];

/** Only what Blip would hand to xdg-open is offered for saving: exact safe
 *  media, PDF and plain text/vCard/calendar types (never wildcard prefixes
 *  that let unmapped .bin payloads or SVG reach xdg-open). */
export function saveableMime(mime: unknown): boolean {
  const m = String(mime || "").trim().toLowerCase();
  return SAFE_ATTACHMENT_MIMES.indexOf(m) >= 0;
}

/** Shared single source of truth for BlipView.openableMime(). */
export function openableMime(mime: unknown): boolean {
  return saveableMime(mime);
}

/** The menu rows for a right-clicked attachment. No attachment, no rows. */
export function attachmentActions(att: MenuAttachment | null | undefined): AttachmentActions {
  const id = String(att?.id ?? "");
  if (!id) return { open: false, copy: false, save: false, saveLabel: "" };
  const safe = saveableMime(att?.mime);
  const image = safe && String(att?.mime || "").trim().toLowerCase().indexOf("image/") === 0;
  return { open: true, copy: image, save: safe, saveLabel: image ? "Save image…" : "Save…" };
}

/** The words of a quotation when all it would say is a link: the title on the page's card, or the site. */
export function quoteLabel(text: string, original?: QuotableMessage | null): string {
  const only = findUrls(text);
  if (only.length !== 1 || only[0]!.url !== text.trim()) return text;
  const title = String(original?.link?.title || "").split("\n")[0]!.trim();
  return title || only[0]!.href.replace(/^https?:\/\/(?:www\.)?([^/?#]+).*$/i, "$1");
}

/** True when a reply stands right under the message it answers, or under another reply to it. Messages then
 *  goes on with the thread's line and quotes nothing again. */
export function replyJoined(bubbles: readonly { guid?: string; replyGuid?: string; retracted?: boolean; day?: string }[], index: number): boolean {
  const reply = bubbles[index], above = bubbles[index - 1], to = reply && reply.replyGuid;
  return !!to && !!above && !reply.day && !above.retracted && (above.guid === to || above.replyGuid === to);
}

/** Where a thread begins or ends under a row: Messages then gives the row its tail and leaves room, whoever goes on. */
export function threadBreak(bubbles: readonly { guid?: string; replyGuid?: string; day?: string }[], index: number): boolean {
  const row = bubbles[index], next = bubbles[index + 1];
  if (!row || !next) return false;
  return (row.replyGuid || "") !== (next.replyGuid || "") || (!!next.replyGuid && !replyJoined(bubbles, index + 1));
}

/** One stretch of the line down a thread, as an SVG path `height` long from its own top. `at` is where the line
 *  runs across. "bend" is the curve out to a message of the reader's own that starts or ends the thread, "loop"
 *  the ring where it goes on from theirs to somebody else's. In Messages' points (macOS 27.3), times `unit`. */
export function threadLine(height: number, at: number, start: "" | "bend" | "loop", end: "" | "bend" | "loop", unit: number): string {
  const n = (v: number) => Math.round(v * 100) / 100;
  const share = height / Math.max(1, (start ? 1 : 0) + (end ? 1 : 0));
  const r = Math.min(24 * unit, share), k = Math.min(12 * unit, share);
  const out = at + 27 * unit, flat = at + 21 * unit, side = at + 2.75 * unit;
  let path = start === "bend" ? `M ${n(out)} 0 L ${n(flat)} 0 C ${n(at + 6 * unit)} 0 ${n(at)} ${n(r / 3)} ${n(at)} ${n(r)}`
    : start === "loop" ? `M ${n(side)} 0 C ${n(side)} ${n(k / 3)} ${n(at)} ${n(k / 2)} ${n(at)} ${n(k)}` : `M ${n(at)} 0`;
  if (end === "bend") path += ` L ${n(at)} ${n(height - r)} C ${n(at)} ${n(height - r / 3)} ${n(at + 6 * unit)} ${n(height)} ${n(flat)} ${n(height)} L ${n(out)} ${n(height)}`;
  else if (end === "loop") {
    const d = n(11 * unit), a = n(5.5 * unit);
    path += ` L ${n(at)} ${n(height - k)} C ${n(at)} ${n(height - k / 2)} ${n(side)} ${n(height - k / 3)} ${n(side)} ${n(height)}`
      + ` a ${a} ${a} 0 1 0 ${d} 0 a ${a} ${a} 0 1 0 ${-d} 0`;
  } else path += ` L ${n(at)} ${n(height)}`;
  return path;
}

/** "2 Replies" under a message answered further down: how many, and the last of them. One with a single
 *  reply, right under it, says nothing, as in Messages. */
export function replyCounts(bubbles: readonly { guid?: string; replyGuid?: string; from_me?: boolean; day?: string }[]): Record<string, { n: number; last: string }> {
  const all: Record<string, { n: number; last: string; apart: boolean }> = {};
  bubbles.forEach((b, i) => {
    if (!b.replyGuid) return;
    const was = all[b.replyGuid];
    all[b.replyGuid] = { n: (was ? was.n : 0) + 1, last: String(b.guid || ""), apart: (!!was && was.apart) || !replyJoined(bubbles, i) };
  });
  const out: Record<string, { n: number; last: string }> = {};
  for (const guid of Object.keys(all)) if (all[guid]!.apart || all[guid]!.n > 1) out[guid] = { n: all[guid]!.n, last: all[guid]!.last };
  return out;
}

/** What Forward puts in another conversation's draft: the words, or a card's address, and the files. Null when
 *  something in the message cannot go along (a sticker, a file Blip does not fetch whole), so nothing is dropped. */
export function forwardOf(message: ReplyableMessage | null | undefined): { text: string; files: ReplyAttachment[] } | null {
  if (!message || !String(message.guid || "") || message.retracted || message.pending || message.failed || message.scheduled) return null;
  const files = message.attachments ?? [];
  if (files.length > 5 || files.some((f) => !String(f.id ?? "") || !!f.sticker || !saveableMime(f.mime))) return null;
  const text = String(message.text || (message.link && message.link.url) || "").replace(/\uFFFC/g, "").trim();
  return text !== "" || files.length > 0 ? { text, files: files.slice() } : null;
}

/** A message their phone does not have after this long says so. (Of the iMessages, half arrive within half a second and
 *  95 % within these three minutes.) A month later nobody waits for it any more. */
const LATE_AFTER_MS = 3 * 60_000;
export const LATE_UNTIL_MS = 30 * 86_400_000;
export function isLate(message: ReplyableMessage | null | undefined, now: number, after = LATE_AFTER_MS): boolean {
  if (!message || message.undelivered !== true || message.retracted) return false;
  const age = now - Date.parse(String(message.ts ?? ""));
  return age >= after && age < LATE_UNTIL_MS;
}

/** "Send as Text Message" ("Send as SMS" for an RCS one), or "" when it is not offered. From the moment the message has
 *  left, as in Messages: whoever knows that they have no data need not wait for it to be late. */
export function sendAsText(message: ReplyableMessage | null | undefined, now: number): string {
  return message && message.guid && message.textAs && isLate(message, now, -Infinity) ? "Send as " + message.textAs : "";
}

/** A cached original's name without the cache's own prefix: what the person it is forwarded to sees. A
 *  recording (voice-record.ts, the one draft that is an M4A) goes out under the name Messages gives one. */
export function sentFileName(name: string): string {
  if (/^draft-\d+-\d+-[0-9a-f]+\.m4a$/.test(name)) return "Audio Message.m4a";
  return name.replace(/^\d+-(?:orig|jpg|png)-(?=.)/, "");
}

/** The rows a reply keeps in focus, by index: the message being answered and the rest of its thread, which
 *  Messages names by the thread's first message. Empty when the message itself is not loaded. */
export function replyThread(bubbles: readonly { guid?: string; replyGuid?: string }[], guid: string): number[] {
  const target = guid ? bubbles.find((b) => b.guid === guid) : undefined;
  if (!target) return [];
  const first = target.replyGuid || guid;
  const rows: number[] = [];
  bubbles.forEach((b, i) => { if (b.guid === guid || (b.guid && (b.guid === first || b.replyGuid === first))) rows.push(i); });
  return rows;
}
