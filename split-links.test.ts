import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as SendState from "./send-state";

const URL = "https://example.com/a?b=1";

test("a link that starts or ends the message is a message of its own", () => {
  expect(SendState.sendParts(`Look at this ${URL}`)).toEqual(["Look at this", URL]);
  expect(SendState.sendParts(`${URL}\n\nneat, no? `)).toEqual([URL, "neat, no?"]);
  expect(SendState.sendParts(`two\nlines\n${URL}`)).toEqual(["two\nlines", URL]);
});

test("everything else goes exactly as typed", () => {
  for (const t of ["hello ", URL, `is ${URL} real?`, `see ${URL}.`, `(${URL})`, `${URL} or ${URL}`, `a ${URL} https://b.example`,
                   "see example.com", "https://", `x${URL}`]) expect(SendState.sendParts(t)).toEqual([t]);
});

/** The shipping send(), its two functions cut out of the view, with everything around them a stand-in. */
function send(text: string, service: string, reply: unknown = null) {
  const view = readFileSync(new globalThis.URL("./BlipView.qml", import.meta.url), "utf8");
  const code = (name: string) => { const a = view.indexOf(`  function ${name}(`); return view.slice(a, view.indexOf("\n  }\n", a) + 4); };
  const replies: { text: string }[] = [];
  const root: any = { inThread: true, online: true, active: { chat: "+15550100001" }, attachCount: 0, replyTarget: reply, bubbles: [], pendingSends: [],
    sendQueue: [], nextSendId: 0, pendingRevision: 0, pumps: 0, wireStamp: () => "2026-12-20T10:00:00Z", sendServiceFor: () => service,
    sendTargetFor: (_t: unknown, s: string) => ({ args: ["--to", "+15550100001"].concat(s ? ["--service", s] : []) }), appendPendingBubble: (l: any[], t: string) => l.concat([{ guid: "", text: t, pending: true }]) };
  const composeField = { text };
  new Function("root", "composeField", "SendState", "NewConversation", "isSendable", "hostWidget", "note", "pumpSend",
    `${code("sendPart")}\nroot.sendPart = sendPart\n${code("send")}\nsend()`)(root, composeField, SendState, { isDraftChat: () => false }, () => true,
    { queueReply: (j: { text: string }) => replies.push(j) }, "", () => root.pumps++);
  return { root, composeField, replies };
}

test("both parts are drawn and queued in order, to the same person, each its own send", () => {
  const { root, composeField } = send(`Look ${URL}`, "");
  expect(root.sendQueue.map((j: any) => j.text)).toEqual(["Look", URL]);
  expect(root.bubbles.map((b: any) => b.text)).toEqual(["Look", URL]);
  expect(new Set(root.pendingSends.map((p: any) => p.localId)).size).toBe(2);
  expect(root.sendQueue.every((j: any) => j.target[1] === "+15550100001")).toBe(true);
  expect(composeField.text).toBe("");
  expect(root.pumps).toBe(1);
});

test("a text message and a reply stay one message", () => {
  for (const s of ["SMS", "RCS"]) expect(send(`Look ${URL}`, s).root.sendQueue.map((j: any) => j.text)).toEqual([`Look ${URL}`]);
  const answered = send(`Look ${URL}`, "", { guid: "g", text: "t", mine: false, attachment: null });
  expect(answered.replies.map((j) => j.text)).toEqual([`Look ${URL}`]);
  expect(answered.root.sendQueue).toEqual([]);
});
