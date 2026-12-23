// message-actions.ts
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
function canReply(message, group) {
  if (!message || group || !String(message.guid || ""))
    return false;
  if (message.retracted || message.audio || message.pending || message.failed || message.scheduled || message.link)
    return false;
  const text = String(message.text || "").trim();
  const files = message.attachments ?? [];
  if (text !== "")
    return !/:\/\/|\bwww\./i.test(text);
  const only = files[0];
  return files.length === 1 && !!only && !only.sticker && String(only.mime || "").toLowerCase().startsWith("image/");
}
var LINK = /:\/\/|\bwww\./i;
function canUnsend(message, group, now) {
  return ownWithin(message, group, now, 120000);
}
function canEdit(message, group, now) {
  return ownWithin(message, group, now, 900000);
}
function ownWithin(message, group, now, limit) {
  if (!message || group || message.from_me !== true || !String(message.guid || ""))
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
    text: quoteText(message) || (attachment ? "Photo" : ""),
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
  saveableMime,
  replyThread,
  replyTarget,
  quotedDraft,
  quoteText,
  openableMime,
  canUnsend,
  canReply,
  canEdit,
  bubbleIndexByGuid,
  attachmentActions,
  SAFE_ATTACHMENT_MIMES
};
