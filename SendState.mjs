// new-conversation.ts
var unsafe = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
function recipient(value) {
  if (!value || typeof value !== "object")
    return null;
  const raw = value;
  if (typeof raw.handle !== "string" || raw.handle.length > 254 || unsafe.test(raw.handle))
    return null;
  const handle = raw.handle.trim().toLowerCase();
  if (handle.startsWith("-") || !/^\+?[0-9]{3,15}$/.test(handle) && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(handle))
    return null;
  const name = typeof raw.name === "string" ? raw.name.slice(0, 160).replace(new RegExp(unsafe.source, "g"), " ").trim() : "";
  return { handle, name: name || handle };
}
function groupDestination(chat, guid, aliases) {
  if (typeof chat !== "string" || !/^(?:chat[0-9]{1,40}|[0-9a-fA-F]{32})$/.test(chat))
    return null;
  if (typeof guid !== "string" || guid.length > 100)
    return null;
  const parts = /^(iMessage|SMS|RCS|any);\+;(chat[0-9]{1,40}|[0-9a-fA-F]{32})$/.exec(guid);
  if (!parts || chat !== parts[2] && !(Array.isArray(aliases) && aliases.includes(parts[2])))
    return null;
  return { chat, guid, service: parts[1] === "any" ? "iMessage" : parts[1] };
}

// send-state.ts
function linkAtEdge(text) {
  if ((text.match(/https?:\/\//gi) || []).length > 1)
    return false;
  return /^https?:\/\/[^\s<>"']+(?=\s|$)|(?:^|\s)https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]$/i.test(text.trim());
}
function linkCardArg(on, text, target) {
  return on && !target.includes("--service") && linkAtEdge(text) ? ["--link-card"] : [];
}
function messageBytes(text) {
  let bytes = 0, chars = 0;
  for (let i = 0;i < text.length; i++) {
    const cp = text.codePointAt(i);
    if (++chars > 4000 || cp === 0 || cp >= 55296 && cp <= 57343)
      return -1;
    if (cp > 65535)
      i++;
    bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
  }
  return bytes;
}
function isGroupChat(chat) {
  return chat !== "" && !/^\+?[0-9]{3,15}$/.test(chat) && chat.indexOf("@") <= 0;
}
function resolveSendTarget(chat, guid = "", service = "", aliases) {
  const invalid = { args: [], error: "invalid recipient" };
  if (typeof chat !== "string" || !chat || chat !== chat.trim())
    return invalid;
  if (isGroupChat(chat)) {
    if (!groupDestination(chat, guid, aliases)) {
      return { args: [], error: "group id unknown or mismatched, refusing to send" };
    }
    return { args: ["--chat-id", guid], error: "" };
  }
  if (!recipient({ handle: chat }))
    return invalid;
  const svc = sendServiceArg(chat, false, service, "", "");
  const args = ["--to", chat];
  if (svc)
    args.push("--service", svc);
  return { args, error: "" };
}
function lastMessageGuid(rows) {
  for (let i = rows.length - 1;i >= 0; i--) {
    const row = rows[i];
    if (row.guid && !row.pending && !row.scheduled)
      return row.guid;
  }
  return "";
}
function finishSend(items, id) {
  return items.map((item) => item.localId === id ? Object.assign({}, item, { inFlight: false }) : item);
}
function markSendFailed(items, id, reason, fallback) {
  const safeReason = reason.slice(0, 240).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
  const current = fallback && !items.some((item) => item.localId === id) ? items.concat([fallback]) : items;
  return current.map((item) => item.localId === id ? Object.assign({}, item, { inFlight: false, failed: true, failureReason: safeReason }) : item);
}
function sendInFlight(bubbles) {
  return Array.isArray(bubbles) && bubbles.some((b) => !!b && b.pending === true && b.failed !== true);
}
function sendServiceArg(chat, group, listService, loadedChat, loadedService) {
  if (group)
    return "";
  const svc = (loadedChat === chat && loadedService !== "" ? loadedService : listService).toUpperCase();
  if (svc === "RCS")
    return svc;
  return svc === "SMS" && /^\+?[0-9]{3,15}$/.test(chat) ? svc : "";
}
function friendlySendError(raw) {
  if (/(^|[^\d])-10810(\D|$)/.test(raw)) {
    return "Messages can't start on the Mac: nobody is logged in there. Log in on the Mac, then send again.";
  }
  if (/(^|[^\d])-1712(\D|$)/.test(raw)) {
    return "Messages did not answer on the Mac (timed out). Check for a permission prompt or hung Messages app on the Mac, then send again.";
  }
  return raw;
}
var REPLY_NOT_STARTED = -2;
var UNCONFIRMED = "Check Messages before sending again";
function fileSendReceipt(raw) {
  const missing = {
    ok: false,
    fileSent: false,
    captionSent: false,
    uncertain: true,
    error: "File delivery unconfirmed. Check Messages before sending again."
  };
  try {
    const d = JSON.parse(raw);
    if (!d || typeof d.ok !== "boolean")
      return missing;
    for (const key of ["online", "fileSent", "captionSent", "uncertain"]) {
      if (key in d && typeof d[key] !== "boolean")
        return missing;
    }
    if (d.ok) {
      if (d.online === false || d.fileSent === false || d.captionSent === false || d.uncertain || d.error !== undefined && d.error !== "")
        return missing;
      return { ok: true, fileSent: true, captionSent: true, error: "" };
    }
    if (typeof d.error !== "string")
      return missing;
    return {
      ok: false,
      fileSent: d.fileSent === true,
      captionSent: d.captionSent === true,
      uncertain: d.uncertain === true || d.online === false,
      error: d.online === false && !d.uncertain ? missing.error : d.error.slice(0, 240) || missing.error
    };
  } catch (_invalidReceipt) {
    return missing;
  }
}
function batchFailure(error, attached, later) {
  return attached > 0 ? `${error} · ${attached} still attached` : later > 0 ? `${error} · ${later} more not sent` : error;
}
function textSendFailure(code, status, detail) {
  const raw = detail.trim();
  if (status === 0 && code === -1)
    return { reason: "Could not start the send helper", restore: true, inMessages: false };
  const refused = [2, 64, 65, 77, 78].includes(code) || code === 1 && (/^(?:error: |No Messages service |Messages is blocked |osascript error: |send failed: text \()/i.test(raw) || /(?:^|[^\d])-(?:10810|1743|1728)(?:\D|$)/.test(raw));
  if (status !== 0 || !refused || !raw || /(?:^|[^\d])-1712(?:\D|$)|timed out|Messages did not answer/i.test(raw)) {
    return { reason: UNCONFIRMED, restore: false, inMessages: false };
  }
  const inMessages = /^send failed: text \(/i.test(raw);
  return { inMessages, reason: friendlySendError(raw).replace(/^error: (.)/, (_all, first) => first.toUpperCase()).slice(0, 240), restore: true };
}
function replyExitCode(code, status) {
  return status === 0 ? code : 76;
}
function replyFailure(code, detail) {
  return !replyCanRestore(code) ? UNCONFIRMED : detail.trim().slice(0, 240) || "Reply was not sent";
}
function replyCanRestore(code) {
  return [REPLY_NOT_STARTED, 1, 64, 65, 75, 77, 78].includes(code);
}
function canRetryFailedSend(bubble) {
  if (!bubble || bubble.failed !== true)
    return false;
  if (bubble.failureReason === UNCONFIRMED || bubble.from_me === false || bubble.replyText || bubble.replyGuid || bubble.replyAttachment || bubble.attachments?.length || bubble.audio || bubble.retracted || bubble.scheduled)
    return false;
  const text = String(bubble.text ?? "").trim();
  return text !== "" && messageBytes(text) >= 0;
}
function retryOrigin(row, pending) {
  if (row.localId)
    return pending.find((p) => p.localId === row.localId)?.retryOf || "";
  return row.guid || "";
}
function retryCandidate(row, chat, visible, pending) {
  if (!canRetryFailedSend(row))
    return false;
  const id = row.localId;
  if (id) {
    return pending.some((p) => p.chat === chat && p.localId === id && p.failed === true) && visible.some((b) => b.localId === id && b.text === row.text && canRetryFailedSend(b));
  }
  return !!row.guid && visible.some((b) => b.guid === row.guid && b.text === row.text && canRetryFailedSend(b)) && !pending.some((p) => p.chat === chat && p.retryOf === row.guid);
}
export {
  textSendFailure,
  sendServiceArg,
  sendInFlight,
  retryOrigin,
  retryCandidate,
  resolveSendTarget,
  replyFailure,
  replyExitCode,
  replyCanRestore,
  messageBytes,
  markSendFailed,
  linkCardArg,
  linkAtEdge,
  lastMessageGuid,
  isGroupChat,
  friendlySendError,
  finishSend,
  fileSendReceipt,
  canRetryFailedSend,
  UNCONFIRMED,
  REPLY_NOT_STARTED,
  batchFailure
};
