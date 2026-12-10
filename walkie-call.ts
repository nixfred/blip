// Walkie call lifecycle and video escalation, as pure decisions. The
// daemon runs the sockets; this module is the shared grammar every side
// agrees on — the phases a call moves through, the one uniform refusal,
// when a voice call may become a video call, and the receipts a call
// leaves behind (metadata only, never content).
//
// A call between two enrolled seats (walkie-address.ts) runs:
//   attach    the host offers a fresh nonce
//   bind      both sides contribute nonces; the socket switches to the
//             bound channel only after the caller's pin checks against
//             the enrolled card — unenrolled and pin-mismatched callers
//             get the same single refusal, with no distinguishing detail
//   ceremony  the caller proves possession of its key; the channel is
//             established from that proof
//   open      media flows, in the call's class (voice or video)
// Escalation keeps the same call and changes its class; it never starts
// a second call. See docs/WALKIE.md for the full design and for what
// runs the channel itself (an external daemon — not this layer).

import { facetimeOn } from "./facetime-actions";

export type CallClass = "voice" | "video";

export type CallPhase =
  | "attach"
  | "bind"
  | "ceremony"
  | "open"
  | "escalating"
  | "closed"
  | "refused";

export interface WalkieCall {
  /** The peer seat's conversation id: `walkie:<uuid>`. */
  id: string;
  cls: CallClass;
  phase: CallPhase;
}

/** The one bind refusal. Every failure at attach/bind/ceremony — unknown
 *  seat, wrong pin, bad proof — surfaces as exactly this, so a caller
 *  learns nothing about which check failed. */
export const REFUSED = "Refused";

export type CallEvent =
  | "bound"
  | "challenged"
  | "established"
  | "escalating"
  | "escalated"
  | "closed"
  | "refused";

/** Advance a call by one event. Events that do not apply to the current
 *  phase change nothing; refusal applies from every live phase; close
 *  applies from every phase. Returns a new object — calls are values. */
export function advanceCall(call: WalkieCall, event: CallEvent): WalkieCall {
  const phase = call.phase;
  if (phase === "closed" || phase === "refused") return call;
  if (event === "refused") return { ...call, phase: "refused" };
  if (event === "closed") return { ...call, phase: "closed" };
  switch (phase) {
    case "attach":
      return event === "bound" ? { ...call, phase: "bind" } : call;
    case "bind":
      return event === "challenged" ? { ...call, phase: "ceremony" } : call;
    case "ceremony":
      return event === "established" ? { ...call, phase: "open" } : call;
    case "open":
      return event === "escalating" && call.cls !== "video" ? { ...call, phase: "escalating" } : call;
    case "escalating":
      return event === "escalated" ? { ...call, phase: "open", cls: "video" } : call;
    default:
      return call;
  }
}

export type Escalation =
  | { kind: "native" }
  | { kind: "facetime" }
  | { kind: "refused"; reason: string };

/** May this call become a video call, and by which road?
 *  - native: the peer seat advertises the video class (its presence does),
 *    so the same bound channel changes class — the walkie's own road.
 *  - facetime: the peer has no video class, but Blip's FaceTime lane is
 *    gated on (`facetime=on` in bridge.conf), so the conversation
 *    escalates into a FaceTime Web Link room through Blip's existing
 *    coordinator (facetime-launch.ts) — the interop road. What crosses
 *    is the invitation, not the channel: the bound call's media and
 *    binding do not tunnel into FaceTime (docs/WALKIE.md).
 *  Native wins when both are available: the bound channel is already
 *  established and verified; FaceTime is the fallback for peers the
 *  walkie cannot carry itself. */
export function escalationDecision(input: {
  call: WalkieCall;
  peerClasses: readonly string[];
  conf: string;
}): Escalation {
  const { call, peerClasses, conf } = input;
  if (call.phase !== "open") return { kind: "refused", reason: "call is not open" };
  if (call.cls === "video") return { kind: "refused", reason: "call is already video" };
  if (peerClasses.indexOf("video") >= 0) return { kind: "native" };
  if (facetimeOn(conf)) return { kind: "facetime" };
  return {
    kind: "refused",
    reason: "video unavailable: peer seat has no video class and facetime is off",
  };
}

/** Human-readable status banner for a call phase, mirroring
 *  facetimeStatusLabel(). */
export function walkieCallLabel(call: WalkieCall): string {
  switch (call.phase) {
    case "attach": return "Walkie: connecting…";
    case "bind": return "Walkie: binding…";
    case "ceremony": return "Walkie: proving…";
    case "open": return call.cls === "video" ? "Walkie video call active" : "Walkie call active";
    case "escalating": return "Walkie: escalating to video…";
    case "refused": return "Walkie: " + REFUSED;
    default: return "";
  }
}

export type WalkieReceiptKind =
  | "enroll"
  | "bind"
  | "bind-refused"
  | "call-open"
  | "call-refused"
  | "escalate"
  | "call-close"
  | "presence";

/** One receipt line for a call event: JSON, metadata only. The field set
 *  is closed by construction — seats (by address), the peer's pin, frame
 *  counts, duration, a verify result — so no call content can ride a
 *  receipt, the same discipline as the daemon's receipts.jsonl. */
const SAFE_META_STR = /^[^\x00-\x1f\x7f]{1,128}$/;

export function receiptLine(
  kind: WalkieReceiptKind,
  fields: {
    seat?: string;
    peer?: string;
    pin?: string;
    frames?: number;
    durationMs?: number;
    verify?: string;
  },
): string {
  const out: Record<string, unknown> = { receipt: "walkie-" + kind };
  if (typeof fields.seat === "string" && SAFE_META_STR.test(fields.seat)) out.seat = fields.seat;
  if (typeof fields.peer === "string" && SAFE_META_STR.test(fields.peer)) out.peer = fields.peer;
  if (typeof fields.pin === "string" && /^[0-9a-f]{96}$/i.test(fields.pin)) out.pin = fields.pin.toLowerCase();
  if (typeof fields.frames === "number" && Number.isFinite(fields.frames) && fields.frames >= 0) out.frames = Math.trunc(fields.frames);
  if (typeof fields.durationMs === "number" && Number.isFinite(fields.durationMs) && fields.durationMs >= 0) out.duration_ms = Math.trunc(fields.durationMs);
  if (typeof fields.verify === "string" && SAFE_META_STR.test(fields.verify)) out.verify = fields.verify;
  return JSON.stringify(out);
}
