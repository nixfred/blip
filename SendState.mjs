// send-state.ts
function markSendFailed(items, id, reason, fallback) {
  const safeReason = reason.slice(0, 240).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
  const current = fallback && !items.some((item) => item.localId === id) ? items.concat([fallback]) : items;
  return current.map((item) => item.localId === id ? Object.assign({}, item, { failed: true, failureReason: safeReason }) : item);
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
function replyExitCode(code, status) {
  return status === 0 ? code : 76;
}
function replyFailure(code, detail) {
  return !replyCanRestore(code) ? "Check Messages before sending again" : detail.trim().slice(0, 240) || "Reply was not sent";
}
function replyCanRestore(code) {
  return [REPLY_NOT_STARTED, 1, 64, 65, 75, 77, 78].includes(code);
}
function canRetryFailedSend(bubble) {
  if (!bubble || bubble.failed !== true)
    return false;
  if (String(bubble.failureReason ?? "") === "Check Messages before sending again")
    return false;
  return String(bubble.text ?? "").trim() !== "";
}
export {
  REPLY_NOT_STARTED,
  canRetryFailedSend,
  friendlySendError,
  markSendFailed,
  replyCanRestore,
  replyExitCode,
  replyFailure,
  sendInFlight,
  sendServiceArg
};
