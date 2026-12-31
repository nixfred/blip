// Pure local-send state shared by the QML renderer and tests.
// Rebuild the QML module: bun build send-state.ts --target browser --format esm --outfile SendState.mjs
import { groupDestination, recipient } from "./new-conversation";

/** A link that starts or ends the message is the one Messages makes a card for. With two or more it
 *  makes none and splits nothing (macOS 27.3). */
export function linkAtEdge(text: string): boolean {
  if ((text.match(/https?:\/\//gi) || []).length > 1) return false;
  return /^https?:\/\/[^\s<>"']+(?=\s|$)|(?:^|\s)https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]$/i.test(text.trim());
}

/** What to add to a text send: nothing unless `link_card_send=on`, never for SMS or RCS. */
export function linkCardArg(on: boolean, text: string, target: readonly string[]): string[] {
  return on && !target.includes("--service") && linkAtEdge(text) ? ["--link-card"] : [];
}

/** Exact number of UTF-8 bytes QProcess writes. Qt has no TextEncoder.
 *  Match Python's 4000 Unicode code points, rejecting malformed UTF-16 and
 *  NUL before a transport could silently replace or truncate them. */
export function messageBytes(text: string): number {
  let bytes = 0, chars = 0;
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i)!;
    if (++chars > 4000 || cp === 0 || (cp >= 0xd800 && cp <= 0xdfff)) return -1;
    if (cp > 0xffff) i++;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Unknown identifiers stay on the group path, never a DM to a participant. */
export function isGroupChat(chat: string): boolean {
  return chat !== "" && !/^\+?[0-9]{3,15}$/.test(chat) && chat.indexOf("@") <= 0;
}

export interface SendTarget { args: string[]; error: string }

/** The single recipient decision for text, retry, file and call-link sends.
 *  Only the conversation identity can select a recipient. A group's last
 *  speaker is deliberately absent from this API. */
export function resolveSendTarget(
  chat: string, guid = "", service = "", aliases?: readonly string[] | null,
): SendTarget {
  const invalid = { args: [], error: "invalid recipient" };
  if (typeof chat !== "string" || !chat || chat !== chat.trim()) return invalid;
  if (isGroupChat(chat)) {
    if (!groupDestination(chat, guid, aliases)) {
      return { args: [], error: "group id unknown or mismatched, refusing to send" };
    }
    return { args: ["--chat-id", guid], error: "" };
  }
  if (!recipient({ handle: chat })) return invalid;
  const svc = sendServiceArg(chat, false, service, "", "");
  const args = ["--to", chat];
  if (svc) args.push("--service", svc);
  return { args, error: "" };
}

export interface LocalSend {
  localId?: string;
  failed?: boolean;
  failureReason?: string;
  inFlight?: boolean;
}

/** The newest row already on screen cannot acknowledge a later send,
 *  even if it has identical text within the Mac's clock skew window. */
export function lastMessageGuid(rows: readonly { guid?: string; pending?: boolean; scheduled?: boolean }[]): string {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.guid && !row.pending && !row.scheduled) return row.guid;
  }
  return "";
}

/** Only the acknowledged job stops being protected from the pending expiry. */
export function finishSend<T extends LocalSend>(items: T[], id: string): T[] {
  return items.map(item => item.localId === id ? Object.assign({}, item, { inFlight: false }) : item);
}

/** Change exactly one optimistic send, even when several share a timestamp. */
export function markSendFailed<T extends LocalSend>(items: T[], id: string, reason: string, fallback?: T): T[] {
  const safeReason = reason.slice(0, 240).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
  const current = fallback && !items.some((item) => item.localId === id) ? items.concat([fallback]) : items;
  return current.map((item) => item.localId === id
    ? Object.assign({}, item, { inFlight: false, failed: true, failureReason: safeReason }) : item);
}

/** True while the list on screen holds a send in flight: a bubble drawn before the Mac wrote its row,
 *  and not a failed one. That bubble is the newest sent message from the moment it is drawn, so the
 *  status line is its own ("Sending…") and the message above it shows no receipt meanwhile. The
 *  receipt would leave that message anyway when the row lands a second later; leaving WITH the new
 *  bubble is what keeps the list from stepping down then, and back up at "Delivered" (2026-12-09).
 *  A failed send is not a sent message: the receipt above it stands. */
export function sendInFlight(bubbles: ReadonlyArray<{ pending?: boolean; failed?: boolean } | null | undefined> | null | undefined): boolean {
  return Array.isArray(bubbles) && bubbles.some((b) => !!b && b.pending === true && b.failed !== true);
}

/** The `--service` a send in this conversation carries, or "" for none: iMessage
 *  is imsg-send's default, and a group sends by chat id and never carries one.
 *  The opened conversation's own rows (thread.ts `service`, kept with the chat
 *  they were loaded for) outrank the list row's service. That is the Mac's chat
 *  label, which follows the Mac's own last send and stayed "iMessage" for a
 *  contact texting on RCS, so every send failed with error 22 (2026-11-12).
 *  An address that is not a phone number never carries SMS, whatever the label
 *  says (#165 review). RCS stays open to it: business agents text from
 *  `name@rbm.goog`, and their labels say RCS. */
export function sendServiceArg(
  chat: string,
  group: boolean,
  listService: string,
  loadedChat: string,
  loadedService: string,
): string {
  if (group) return "";
  const svc = (loadedChat === chat && loadedService !== "" ? loadedService : listService).toUpperCase();
  if (svc === "RCS") return svc;
  return svc === "SMS" && /^\+?[0-9]{3,15}$/.test(chat) ? svc : "";
}

/** Say what a send failure MEANS when the Mac's own words are only a number.
 *  -10810 is Launch Services failing to start Messages for `tell application "Messages"`; seen
 *  2026-11-10 when the gateway's WindowServer died and loginwindow logged the user out, which leaves no
 *  GUI session to launch anything into (every launch said "Domain does not support specified action").
 *  -1712 is AppleEvent timed out (120 s); seen 2026-12-03 when an unanswered Automation prompt in
 *  UserNotificationCenter held Messages' serial AE verification queue, blocking every AppleEvent to
 *  Messages even for already-authorized clients.
 *  Only proven codes are mapped. Anything else keeps the Mac's wording, because a guess is worse. */
export function friendlySendError(raw: string): string {
  if (/(^|[^\d])-10810(\D|$)/.test(raw)) {
    return "Messages can't start on the Mac: nobody is logged in there. Log in on the Mac, then send again.";
  }
  if (/(^|[^\d])-1712(\D|$)/.test(raw)) {
    return "Messages did not answer on the Mac (timed out). Check for a permission prompt or hung Messages app on the Mac, then send again.";
  }
  return raw;
}

/** Local sentinel for a helper that never started, distinct from Mac EX_SOFTWARE. */
export const REPLY_NOT_STARTED = -2;
export const UNCONFIRMED = "Check Messages before sending again";

/** A positive acknowledgement can retire one part of a file send even if
 *  its companion failed. Lost or malformed replies acknowledge neither. */
export function fileSendReceipt(raw: string) {
  const missing = { ok: false, fileSent: false, captionSent: false, uncertain: true,
    error: "File delivery unconfirmed. Check Messages before sending again." };
  try {
    const d = JSON.parse(raw);
    if (!d || typeof d.ok !== "boolean") return missing;
    for (const key of ["online", "fileSent", "captionSent", "uncertain"]) {
      if (key in d && typeof d[key] !== "boolean") return missing;
    }
    if (d.ok) {
      if (d.online === false || d.fileSent === false || d.captionSent === false || d.uncertain
          || (d.error !== undefined && d.error !== "")) return missing;
      return { ok: true, fileSent: true, captionSent: true, error: "" };
    }
    if (typeof d.error !== "string") return missing;
    return { ok: false, fileSent: d.fileSent === true, captionSent: d.captionSent === true,
      uncertain: d.uncertain === true || d.online === false,
      error: d.online === false && !d.uncertain ? missing.error : (d.error.slice(0, 240) || missing.error) };
  } catch (_invalidReceipt) { // Qt's JS engine requires a catch binding.
    return missing;
  }
}

/** What a stopped batch of files says: `attached` still wait in the draft. With none there (the window was
 *  hidden and is a new one), `later` is how many were never tried, which is certain whatever the failed one did. */
export function batchFailure(error: string, attached: number, later: number): string {
  return attached > 0 ? `${error} · ${attached} still attached` : later > 0 ? `${error} · ${later} more not sent` : error;
}

/** A lost SSH channel, process crash or timed-out AppleEvent can all occur
 *  after Messages accepted the text. Only restore a definite refusal. */
export function textSendFailure(code: number, status: number, detail: string) {
  const raw = detail.trim();
  if (status === 0 && code === -1) return { reason: "Could not start the send helper", restore: true, inMessages: false };
  // Exit 1 also covers an unexpected exception after dispatch. Only known
  // pre-send refusals and explicit Messages rejections are safe to retry.
  const refused = [2, 64, 65, 77, 78].includes(code) || (code === 1 &&
    (/^(?:error: |No Messages service |Messages is blocked |osascript error: |send failed: text \()/i.test(raw)
     || /(?:^|[^\d])-(?:10810|1743|1728)(?:\D|$)/.test(raw)));
  if (status !== 0 || !refused || !raw ||
      /(?:^|[^\d])-1712(?:\D|$)|timed out|Messages did not answer/i.test(raw)) {
    return { reason: UNCONFIRMED, restore: false, inMessages: false };
  }
  // "error: " is the tool's, for a terminal
  // Messages has a row for one of these, so the collector tells it
  const inMessages = /^send failed: text \(/i.test(raw);
  return { inMessages, reason: friendlySendError(raw).replace(/^error: (.)/, (_all, first) => first.toUpperCase()).slice(0, 240), restore: true };
}

/** QProcess CrashExit cannot establish whether Return reached Messages. */
export function replyExitCode(code: number, status: number): number { return status === 0 ? code : 76; }

/** Transport errors cannot prove whether Return reached the Mac. */
export function replyFailure(code: number, detail: string): string {
  return !replyCanRestore(code)
    ? UNCONFIRMED
    : (detail.trim().slice(0, 240) || "Reply was not sent");
}

/** Only explicit pre-send refusals prove the text is safe to hand back. */
export function replyCanRestore(code: number): boolean { return [REPLY_NOT_STARTED, 1, 64, 65, 75, 77, 78].includes(code); }

/** True when a failed outgoing bubble can be retried safely by the user.
 *  Uncertain deliveries ("Check Messages before sending again") must NEVER
 *  offer a retry button, because the message may already have gone out. */
export function canRetryFailedSend(
  bubble: {
    failed?: boolean; failureReason?: string; text?: string; from_me?: boolean;
    replyText?: string; replyGuid?: string; replyAttachment?: unknown;
    attachments?: readonly unknown[]; audio?: boolean; retracted?: boolean; scheduled?: boolean;
  } | null | undefined,
): boolean {
  if (!bubble || bubble.failed !== true) return false;
  if (bubble.failureReason === UNCONFIRMED || bubble.from_me === false ||
      bubble.replyText || bubble.replyGuid || bubble.replyAttachment || bubble.attachments?.length ||
      bubble.audio || bubble.retracted || bubble.scheduled) return false;
  const text = String(bubble.text ?? "").trim();
  return text !== "" && messageBytes(text) >= 0;
}

type RetryRow = NonNullable<Parameters<typeof canRetryFailedSend>[0]> & { localId?: string; guid?: string };

/** A retry of a rejected local retry still belongs to the same Mac row. */
export function retryOrigin(row: RetryRow, pending: readonly (LocalSend & { retryOf?: string })[]): string {
  if (row.localId) return pending.find(p => p.localId === row.localId)?.retryOf || "";
  return row.guid || "";
}

/** A stale delegate (a double-click or a late click after a chat switch)
 *  must never put its old words on the newly selected conversation. */
export function retryCandidate(
  row: RetryRow, chat: string, visible: readonly RetryRow[],
  pending: readonly (LocalSend & { chat: string; retryOf?: string })[],
): boolean {
  if (!canRetryFailedSend(row)) return false;
  const id = row.localId;
  if (id) {
    return pending.some(p => p.chat === chat && p.localId === id && p.failed === true) &&
      visible.some(b => b.localId === id && b.text === row.text && canRetryFailedSend(b));
  }
  return !!row.guid && visible.some(b => b.guid === row.guid && b.text === row.text && canRetryFailedSend(b)) &&
    !pending.some(p => p.chat === chat && p.retryOf === row.guid);
}
