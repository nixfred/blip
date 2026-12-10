import { describe, expect, test } from "bun:test";
import {
  advanceCall, escalationDecision, receiptLine, REFUSED, walkieCallLabel,
  type WalkieCall,
} from "./walkie-call";

const ID = "walkie:123e4567-e89b-42d3-a456-426614174000";
const call = (over: Partial<WalkieCall> = {}): WalkieCall => ({ id: ID, cls: "voice", phase: "attach", ...over });

describe("call phases", () => {
  test("the happy path walks attach -> bind -> ceremony -> open", () => {
    let c = call();
    c = advanceCall(c, "bound");
    expect(c.phase).toBe("bind");
    c = advanceCall(c, "challenged");
    expect(c.phase).toBe("ceremony");
    c = advanceCall(c, "established");
    expect(c.phase).toBe("open");
  });

  test("events that do not apply change nothing", () => {
    expect(advanceCall(call(), "established")).toEqual(call());
    expect(advanceCall(call({ phase: "open" }), "bound")).toEqual(call({ phase: "open" }));
    expect(advanceCall(call({ phase: "bind" }), "escalated")).toEqual(call({ phase: "bind" }));
  });

  test("refusal is one word from every live phase, and it is terminal", () => {
    for (const phase of ["attach", "bind", "ceremony", "open", "escalating"] as const) {
      const c = advanceCall(call({ phase }), "refused");
      expect(c.phase).toBe("refused");
      expect(walkieCallLabel(c)).toBe("Walkie: " + REFUSED);
      expect(advanceCall(c, "bound")).toEqual(c);
    }
  });

  test("escalation keeps the call and flips its class on completion", () => {
    let c = call({ phase: "open" });
    c = advanceCall(c, "escalating");
    expect(c).toEqual({ id: ID, cls: "voice", phase: "escalating" });
    c = advanceCall(c, "escalated");
    expect(c).toEqual({ id: ID, cls: "video", phase: "open" });
  });

  test("labels track the phase", () => {
    expect(walkieCallLabel(call())).toBe("Walkie: connecting…");
    expect(walkieCallLabel(call({ phase: "open" }))).toBe("Walkie call active");
    expect(walkieCallLabel(call({ phase: "open", cls: "video" }))).toBe("Walkie video call active");
    expect(walkieCallLabel(call({ phase: "closed" }))).toBe("");
  });
});

describe("escalation decisions", () => {
  const open = call({ phase: "open" });

  test("native video when the peer seat advertises the class", () => {
    expect(escalationDecision({ call: open, peerClasses: ["voice", "video"], conf: "" }))
      .toEqual({ kind: "native" });
  });

  test("native wins over FaceTime when both roads are open", () => {
    expect(escalationDecision({ call: open, peerClasses: ["video"], conf: "facetime=on\n" }))
      .toEqual({ kind: "native" });
  });

  test("FaceTime is the interop road when the peer has no video class", () => {
    expect(escalationDecision({ call: open, peerClasses: ["voice"], conf: "facetime=on\n" }))
      .toEqual({ kind: "facetime" });
    expect(escalationDecision({ call: open, peerClasses: ["voice"], conf: "facetime=off\n" }).kind)
      .toBe("refused");
  });

  test("no escalation before open, or twice", () => {
    expect(escalationDecision({ call: call({ phase: "bind" }), peerClasses: ["video"], conf: "facetime=on\n" }).kind)
      .toBe("refused");
    expect(escalationDecision({ call: call({ phase: "open", cls: "video" }), peerClasses: ["video"], conf: "" }).kind)
      .toBe("refused");
  });
});

describe("receipts", () => {
  test("a receipt line is JSON with metadata fields only", () => {
    const line = receiptLine("call-close", { seat: ID, peer: ID, frames: 113, durationMs: 2000, verify: "ok" });
    const parsed = JSON.parse(line);
    expect(parsed).toEqual({
      receipt: "walkie-call-close", seat: ID, peer: ID, frames: 113, duration_ms: 2000, verify: "ok",
    });
    expect(Object.keys(parsed)).not.toContain("text");
    expect(Object.keys(parsed)).not.toContain("url");
  });

  test("omitted fields stay omitted", () => {
    expect(JSON.parse(receiptLine("bind-refused", { peer: ID }))).toEqual({ receipt: "walkie-bind-refused", peer: ID });
    // Video call cannot escalate a second time via advanceCall
    const videoOpen = call({ phase: "open", cls: "video" });
    expect(advanceCall(videoOpen, "escalating")).toEqual(videoOpen);
  });
});
