import { expect, test } from "bun:test";
import { batchFailure, canRetryFailedSend, fileSendReceipt, markSendFailed, friendlySendError, sendInFlight, sendServiceArg, textSendFailure, messageBytes, retryCandidate, lastMessageGuid } from "./send-state";
import { pendingBubble, withPendingSends, DEFAULT_FORMATS } from "./thread";

test("body sizes match the real UTF-8 stream and the Mac's Unicode character limit", async () => {
  for (const bytes of [messageBytes, (await import("./SendState.mjs")).messageBytes]) {
    for (const text of ["", "a % 4", "café\n🧩", "♻️", "漢字", "🧩".repeat(4000)]) {
      expect(bytes(text)).toBe(Buffer.byteLength(text));
    }
    for (const bad of ["\0", "\ud800", "\udfff", "a".repeat(4001), "🧩".repeat(4001)]) {
      expect(bytes(bad)).toBe(-1);
    }
  }
});

test("a retry belongs to a live failed row and cannot be pressed twice or after switching chats", () => {
  const failed = {localId:"1", failed:true, from_me:true, text:"fixture"};
  const pending = [{...failed, chat:"611"}];
  expect(retryCandidate(failed, "611", [failed], pending)).toBe(true);
  expect(retryCandidate(failed, "711", [failed], pending)).toBe(false);
  expect(retryCandidate(failed, "611", [], pending)).toBe(false);
  expect(retryCandidate(failed, "611", [failed], [])).toBe(false);
  const apple = {guid:"GUID", failed:true, from_me:true, text:"fixture"};
  expect(retryCandidate(apple, "611", [apple], [])).toBe(true);
  expect(retryCandidate(apple, "611", [apple], [{chat:"611", retryOf:"GUID", inFlight:true}])).toBe(false);
  expect(retryCandidate(apple, "611", [apple], [{chat:"611", retryOf:"GUID", inFlight:false}])).toBe(false);
  expect(retryCandidate(apple, "611", [apple], [{chat:"611", retryOf:"GUID", failed:true}])).toBe(false);
  expect(retryCandidate(apple, "611", [{...apple, failed:false}], [])).toBe(false);
});

test("only existing unscheduled messages anchor a send, including failed rows", () => {
  expect(lastMessageGuid([])).toBe("");
  const current = {guid:"CURRENT", failed:true};
  expect(lastMessageGuid([{guid:"OLD"}, current, {guid:""}, {pending:true}, {guid:"FUTURE", scheduled:true}])).toBe("CURRENT");
});

test("failure targets one of two sends in the same second and keeps the original immutable", () => {
  const sends = ["1", "2"].map(localId => ({localId, chat: "+15551234567", text: "hello", ts: "2026-09-09 12:00:00"}));
  const result = markSendFailed(sends, "1", "Mac unreachable");
  expect(result[0]).toMatchObject({failed: true, failureReason: "Mac unreachable"});
  expect(result[1]).toBe(sends[1]);
  expect(sends[0]).not.toHaveProperty("failed");
  const bubble = pendingBubble(undefined, result[0]!, "2026-09-09").bubble;
  expect(bubble).toMatchObject({localId: "1", failed: true, pending: true, failureReason: "Mac unreachable"});
  const reloaded = withPendingSends([], result, "2026-09-09", DEFAULT_FORMATS, Date.parse("2026-09-09T12:10:00"));
  expect(reloaded.pending).toEqual([result[0]!]);
  expect(reloaded.bubbles[0]?.failed).toBe(true);
});

test("an older identical sent message cannot hide a rejected attempt", () => {
  const send = {localId: "1", chat: "+15551234567", text: "hello", ts: "2026-09-09 12:00:00", failed: true};
  const real = {...pendingBubble(undefined, send, "2026-09-09").bubble, pending: false, failed: false};
  const result = withPendingSends([real], [send], "2026-09-09", DEFAULT_FORMATS, Date.parse("2026-09-09T12:00:05"));
  expect(result.bubbles).toHaveLength(2);
  expect(result.pending).toEqual([send]);
});

test("failure reasons are bounded plain display text", () => {
  const result = markSendFailed([{localId: "1"}], "1", "bad\n\u202e" + "x".repeat(1000));
  expect(result[0]).toMatchObject({failureReason: "bad  " + "x".repeat(235)});
});


test("the deployed QML module agrees with the TypeScript state reducer", async () => {
  const runtime = await import("./SendState.mjs");
  const items = [{localId: "1"}, {localId: "2"}];
  expect(runtime.markSendFailed(items, "2", "Mac unreachable"))
    .toEqual(markSendFailed(items, "2", "Mac unreachable"));
});

// 2026-12-09: whose status line it is. The message above a send in flight shows no receipt, so the
// receipt leaves with the new bubble instead of a second later, when the row lands.
test("a send in flight holds the receipt; a failed one, a landed one and no list do not", async () => {
  const send = {localId: "1", chat: "+15551234567", text: "see you there", ts: "2026-09-09 12:00:00"};
  const above = {...pendingBubble(undefined, {...send, text: "leaving now"}, "2026-09-09").bubble, pending: false, receipt: "Read 12:00 PM"};
  const drawn = withPendingSends([above], [send], "2026-09-09", DEFAULT_FORMATS, Date.parse("2026-09-09T12:00:05"));
  expect(drawn.bubbles.map((b) => b.pending === true)).toEqual([false, true]);
  // thread.ts leaves the receipt where the Mac's rows put it: holding it is the view's, from this answer
  expect(drawn.bubbles[0]!.receipt).toBe("Read 12:00 PM");
  expect(sendInFlight(drawn.bubbles)).toBe(true);

  const failed = markSendFailed(drawn.bubbles, "1", "Mac unreachable");
  expect(failed[1]).toMatchObject({pending: true, failed: true});
  expect(sendInFlight(failed)).toBe(false);

  const landed = withPendingSends([above, {...drawn.bubbles[1]!, pending: false}], [send], "2026-09-09", DEFAULT_FORMATS, Date.parse("2026-09-09T12:00:05"));
  expect(landed.pending).toEqual([]);
  expect(sendInFlight(landed.bubbles)).toBe(false);

  for (const none of [[], null, undefined, [null], "pending"]) expect(sendInFlight(none as never)).toBe(false);

  const runtime = await import("./SendState.mjs");
  for (const list of [drawn.bubbles, failed, landed.bubbles, [], null]) expect(runtime.sendInFlight(list)).toBe(sendInFlight(list as never));
});


test("a late transport failure is retained even if a fetched row already resolved the local placeholder", () => {
  const send = {localId:"1", text:"hello", ts:"2026-09-09 12:00:00", chat:"+15551234567"};
  const result = markSendFailed([], "1", "Mac unreachable", send);
  expect(result).toEqual([{...send, inFlight:false, failed:true, failureReason:"Mac unreachable"}]);
  expect(markSendFailed(result, "1", "Mac unreachable", send)).toHaveLength(1);
});

// 2026-11-10: the gateway Mac lost its whole GUI session (WindowServer died, loginwindow logged the
// user out) and every send showed Messages' launch failure as raw osascript text.
test("a Messages launch failure (-10810) says nobody is logged in on the Mac", () => {
  const raw = "osascript error: 59:213: execution error: An error of type -10810 has occurred. (-10810)";
  const plain = friendlySendError(raw);
  expect(plain).toBe("Messages can't start on the Mac: nobody is logged in there. Log in on the Mac, then send again.");
  expect(plain).not.toContain("10810");
  expect(plain.length).toBeLessThan(240);
  expect(markSendFailed([{localId: "1"}], "1", plain)[0]).toMatchObject({failureReason: plain});
});

// 2026-12-03: another app's unanswered Automation prompt in UserNotificationCenter held Messages'
// serial AE verification queue, so every Blip send hit AppleScript's 120 s timeout (-1712).
test("an AppleEvent timeout (-1712) points at a permission prompt or hung Messages on the Mac", async () => {
  const runtime = await import("./SendState.mjs");
  for (const raw of [
    "osascript error: 59:213: execution error: Messages got an error: AppleEvent timed out. (-1712)",
    "send failed: text (35:37: execution error: Messages got an error: AppleEvent timed out. (-1712))",
  ]) {
    const plain = friendlySendError(raw);
    expect(plain).toBe("Messages did not answer on the Mac (timed out). Check for a permission prompt or hung Messages app on the Mac, then send again.");
    expect(plain).not.toContain("1712");
    expect(plain.length).toBeLessThan(240);
    expect(runtime.friendlySendError(raw)).toBe(plain);
  }
});

test("every other send error text passes through untouched", () => {
  for (const raw of [
    "osascript error: 59:213: execution error: Messages got an error: Can't get participant. (-1728)",
    "message too long", "not authorized", "send failed (exit 1)", "",
    "code 1081012 and -108100 are not it", "error -108101",
    "code 1712 and -17120 are not it", "error -17121",
  ]) expect(friendlySendError(raw)).toBe(raw);
});

// 2026-11-10: a send failed (the gateway Mac had no login session), the user logged the Mac in and sent the
// same words again, and the retry was delivered. The failed attempt stayed on screen as a red "Not Delivered"
// ghost under a message that DID go out, until the shell restarted.
function sentRow(text: string, ts: string, extra: Record<string, unknown> = {}) {
  return {...pendingBubble(undefined, {chat: "+15551234567", text, ts}, "2026-11-10").bubble, pending: false, failed: false, ...extra};
}
const failedSend = (localId: string, text: string, ts: string) =>
  ({localId, chat: "+15551234567", text, ts, failed: true, failureReason: "Messages can't start on the Mac"});

test("a delivered retry of the same words clears the failed attempt", () => {
  const out = withPendingSends([sentRow("Applying.....Awesome!", "2026-11-10 12:49:52")],
    [failedSend("1", "Applying.....Awesome!", "2026-11-10 12:40:00")], "2026-11-10", DEFAULT_FORMATS, Date.parse("2026-11-10T12:50:00"));
  expect(out.pending).toEqual([]);
  expect(out.bubbles).toHaveLength(1);
  expect(out.bubbles[0]?.failed).toBe(false);
});

test("every failed attempt of the same words clears when one newer copy is delivered", () => {
  const out = withPendingSends([sentRow("hello", "2026-11-10 12:49:52")],
    [failedSend("1", "hello", "2026-11-10 12:40:00"), failedSend("2", "hello", "2026-11-10 12:41:00")],
    "2026-11-10", DEFAULT_FORMATS, Date.parse("2026-11-10T12:50:00"));
  expect(out.pending).toEqual([]);
  expect(out.bubbles).toHaveLength(1);
});

test("a failed attempt stays when nothing newer with the same words was delivered", () => {
  const failed = failedSend("1", "hello", "2026-11-10 12:40:00");
  const cases = [
    [sentRow("something else", "2026-11-10 12:49:52")],            // different words
    [sentRow("hello", "2026-11-10 12:39:00")],                       // older copy
    [sentRow("hello", "2026-11-10 12:40:00")],                       // same second: not provably a retry
    [sentRow("hello", "2026-11-10 12:49:52", {failed: true})],       // newer, but Apple marked it failed too
    [sentRow("hello", "2026-11-10 12:49:52", {retracted: true})],    // newer, but unsent
    [],
  ];
  for (const rows of cases) {
    const out = withPendingSends(rows as any, [failed], "2026-11-10", DEFAULT_FORMATS, Date.parse("2026-11-10T12:50:00"));
    expect(out.pending).toEqual([failed]);
    expect(out.bubbles.at(-1)).toMatchObject({failed: true, pending: true});
  }
});

test("a failed attempt of OTHER words is untouched by a delivered retry of different ones", () => {
  const keep = failedSend("2", "other words", "2026-11-10 12:41:00");
  const out = withPendingSends([sentRow("hello", "2026-11-10 12:49:52")],
    [failedSend("1", "hello", "2026-11-10 12:40:00"), keep], "2026-11-10", DEFAULT_FORMATS, Date.parse("2026-11-10T12:50:00"));
  expect(out.pending).toEqual([keep]);
});

import { replyFailure } from "./send-state";
test("uncertain reply transport outcomes always instruct checking Messages", () => {
  for (const code of [-1,2,9,15,69,70,76,127,137,255]) expect(replyFailure(code,"nothing sent")).toBe("Check Messages before sending again");
  expect(replyFailure(75,"Mac draft exists")).toBe("Mac draft exists");
});

import { replyCanRestore } from "./send-state";
test("uncertain replies never hand back text", () => { for (const code of [-1,0,2,9,15,69,70,76,127,137,255]) expect(replyCanRestore(code)).toBe(false); for (const code of [1,64,65,75,77]) expect(replyCanRestore(code)).toBe(true); });

// 2026-11-12: a contact texting on RCS whose chat row was still labelled iMessage. Every send left as
// iMessage and failed with error 22, because the send read the list row's service (the Mac's label).
test("a send uses the opened conversation's own service over the list label", () => {
  const chat = "+15551234567";
  expect(sendServiceArg(chat, false, "iMessage", chat, "RCS")).toBe("RCS");
  expect(sendServiceArg(chat, false, "SMS", chat, "RCS")).toBe("RCS");
  expect(sendServiceArg(chat, false, "RCS", chat, "iMessage")).toBe("");
  // rows loaded for ANOTHER conversation never decide this one
  expect(sendServiceArg(chat, false, "SMS", "+15550000000", "RCS")).toBe("SMS");
  // before the rows load, the list row is all there is
  expect(sendServiceArg(chat, false, "sms", chat, "")).toBe("SMS");
  expect(sendServiceArg(chat, false, "iMessage", "", "")).toBe("");
});

// #165 review: a merged phone + email conversation could hand an email address SMS.
test("an address that is not a phone number never carries SMS", () => {
  expect(sendServiceArg("pat@example.com", false, "SMS", "", "")).toBe("");
  expect(sendServiceArg("pat@example.com", false, "iMessage", "pat@example.com", "SMS")).toBe("");
  // an RCS business agent texts from an address, and its label says RCS
  expect(sendServiceArg("verify_agent@rbm.goog", false, "RCS", "", "")).toBe("RCS");
  // short codes are numbers
  expect(sendServiceArg("99123", false, "SMS", "", "")).toBe("SMS");
});

test("a group never carries --service: it sends by chat id", () => {
  const id = "abcdef0123456789abcdef0123456789";
  expect(sendServiceArg(id, true, "RCS", id, "RCS")).toBe("");
});

test("the deployed QML module picks the same service as the TypeScript", async () => {
  const runtime = await import("./SendState.mjs");
  for (const args of [
    ["+1", false, "iMessage", "+1", "RCS"], ["+1", false, "SMS", "+2", "RCS"],
    ["+1", true, "SMS", "+1", "SMS"], ["+1", false, "rcs", "", ""],
    ["pat@example.com", false, "SMS", "", ""], ["a@rbm.goog", false, "RCS", "", ""],
  ] as const) expect(runtime.sendServiceArg(...args)).toBe(sendServiceArg(...args));
});

test("canRetryFailedSend allows definite text failures and refuses uncertain or empty ones", () => {
  expect(canRetryFailedSend({ failed: true, failureReason: "Mac unreachable", text: "hello" })).toBe(true);
  expect(canRetryFailedSend({ failed: true, text: "hello" })).toBe(true);
  expect(canRetryFailedSend({ failed: true, failureReason: "Check Messages before sending again", text: "hello" })).toBe(false);
  expect(canRetryFailedSend({ failed: false, text: "hello" })).toBe(false);
  expect(canRetryFailedSend({ failed: true, text: "   " })).toBe(false);
  expect(canRetryFailedSend(null)).toBe(false);
});

test("plain retry cannot silently drop a reply target, attachment or scheduled context", () => {
  for (const extra of [{replyText:"quoted"}, {replyAttachment:{}}, {replyGuid:"g"}, {attachments:[{}]},
      {scheduled:true}, {retracted:true}, {from_me:false}, {audio:true}]) {
    expect(canRetryFailedSend({text:"fixture", failed:true, ...extra})).toBe(false);
  }
});

test("malformed receipts cannot consume either part of a file draft", () => {
  for (const raw of ["", "null", "{}", "not-json", '{"ok":"true","fileSent":true}',
    '{"ok":false,"fileSent":"no","captionSent":true,"error":"stopped"}',
    '{"ok":true,"fileSent":false}', '{"ok":true,"captionSent":false}',
    '{"ok":true,"online":false}', '{"ok":true,"uncertain":true}', '{"ok":true,"error":"failed"}']) {
    expect(fileSendReceipt(raw)).toMatchObject({ok:false, fileSent:false, captionSent:false});
  }
  expect(fileSendReceipt('{"ok":false,"online":false,"error":"offline"}').error).toContain("Check Messages");
  expect(fileSendReceipt("")).toMatchObject({uncertain:true});
  expect(fileSendReceipt('{"ok":false,"error":"no such file"}')).toMatchObject({uncertain:false});
});

test("a stopped batch says what is still in the draft, or what never went", () => {
  expect(batchFailure("stopped", 2, 1)).toBe("stopped · 2 still attached");
  expect(batchFailure("stopped", 0, 1)).toBe("stopped · 1 more not sent");
  expect(batchFailure("stopped", 0, 0)).toBe("stopped");
});

test("connection loss and timeout never put an uncertain send back into the composer", () => {
  for (const [code, status, detail] of [
    [69, 0, "offline"], [255, 0, ""], [0, 1, ""], [9, 1, ""], [1, 0, "Apple event (-1712)"],
    [1, 0, "Messages did not answer on the Mac (timed out)."], [76, 0, ""], [1, 0, ""],
    [1, 0, "Traceback: broken pipe"], [1, 0, "Unknown helper error"],
  ] as const) {
    const result = textSendFailure(code, status, detail);
    expect(result).toEqual({reason:"Check Messages before sending again", restore:false, inMessages:false});
    expect(canRetryFailedSend({failed:true, text:"fixture", failureReason:result.reason})).toBe(false);
  }
  expect(textSendFailure(-1, 0, "").restore).toBe(true);
  expect(textSendFailure(1, 0, "error: message too long")).toEqual({ reason: "Message too long", restore: true, inMessages: false });
  expect(textSendFailure(1, 0, "LaunchServices (-10810)").reason).toContain("nobody is logged in");
});
