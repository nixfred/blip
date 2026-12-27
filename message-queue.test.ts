import { expect, test } from "bun:test";
import { afterLoad, dismissed, doneIds, enqueue, finished, forgetDone, nextAct, overlay, refusal, refusals, retried, SETTLE_TRIES, started, tapbackOn, textGoing, type Act, type Job } from "./message-queue";
import { UNCONFIRMED } from "./send-state";

const C = "+15550100001";
const job = (kind: Job["kind"], guid = "A", more: Partial<Job> = {}): Job => ({ chat: C, guid, kind, ...more });
const tap = (want: string, base: string, guid = "A") => job("tapback", guid, { want, base });
const queue = (...jobs: Job[]) => jobs.reduce<Act[]>((q, j, i) => enqueue(q, j, i + 1), []);
const row = (guid: string, more = {}) => ({ guid, text: guid.toLowerCase(), from_me: true, day: "", groupStart: false, groupEnd: false, time: "", ...more });
const mine = (b: { tap?: string }) => b.tap ?? "";

test("one at a time, in order, with Undo Send first", () => {
  let q = queue(tap("love", ""), job("edit", "B", { text: "x" }), job("unsend", "C"));
  expect(nextAct(q)!.guid).toBe("C");
  q = started(q, 3);
  expect(nextAct(q)).toBeNull();
  expect(nextAct(finished(q, 3, ""))!.guid).toBe("A");
});

test("a newer job on the same message replaces what has not started", () => {
  expect(queue(job("edit", "A", { text: "one" }), job("edit", "A", { text: "two" })).map((a) => a.text)).toEqual(["two"]);
  expect(queue(tap("love", ""), job("edit", "A", { text: "x" }), job("edit", "B", { text: "y" }), job("delete")).map((a) => a.kind + a.guid)).toEqual(["editB", "deleteA"]);
  const gone = started(queue(job("delete")), 1);
  expect(enqueue(gone, tap("love", ""), 2)).toBe(gone);
});

test("a tapback given and taken back before the Mac saw it is nothing to do", () => {
  expect(queue(tap("love", ""), tap("", ""))).toEqual([]);
  expect(queue(tap("love", "like"), tap("laugh", "like"))[0]).toMatchObject({ want: "laugh", base: "like" });
  // with the first one on its way, the second starts from it
  const q = enqueue(started(queue(tap("love", "")), 1), tap("", ""), 2);
  expect(q[1]).toMatchObject({ want: "", base: "love", state: "waiting" });
  // and when the first is refused there is nothing left to take off
  expect(finished(q, 1, "locked")).toEqual([]);
});

test("a failure stays with its reason until it is tried again, replaced or dismissed", () => {
  const q = finished(started(queue(job("edit", "A", { text: "new" })), 1), 1, "the Mac's screen is locked");
  expect(refusals(q, C).A).toMatchObject({ reason: "the Mac's screen is locked", text: "new" });
  expect(refusals(q, "other")).toEqual({});
  expect(retried(q, 1)[0]).toMatchObject({ state: "waiting", reason: "" });
  expect(dismissed(q, 1)).toEqual([]);
  expect(enqueue(q, job("edit", "A", { text: "newer" }), 2).map((a) => a.text)).toEqual(["newer"]);
  // one that something newer has overtaken is not said
  const over = finished(enqueue(started(queue(job("edit", "A", { text: "a" })), 1), job("edit", "A", { text: "b" }), 2), 1, "no");
  expect(over.map((a) => [a.text, a.state])).toEqual([["b", "waiting"]]);
});

test("shown at once, and the same list when there is nothing to show", () => {
  const list = [row("A"), row("B"), row("C")];
  expect(overlay(list, queue(tap("love", "")), C)).toBe(list);
  expect(overlay(list, queue(job("delete", "Z")), C)).toBe(list);
  expect(overlay(list, queue(job("delete")), "other")).toBe(list);
  const q = queue(job("edit", "A", { text: "new" }), job("unsend", "B"), job("delete", "C"));
  const seen = overlay(list, q, C);
  expect(seen).toEqual([{ ...row("A"), text: "new", html: "", edited: true }, { ...row("B"), text: "", html: "", retracted: true }]);
  expect(overlay(seen, q, C)).toBe(seen);
  expect(overlay(list, finished(started(q, 2), 2, "no"), C)[1]).toBe(list[1]!);   // a refusal takes it back
});

test("a deleted message leaves its day, name, time and tail to the one beside it", () => {
  const run = [row("A", { groupStart: true, day: "Today" }), row("B"), row("C", { groupEnd: true, time: "9:41" })];
  expect(overlay(run, queue(job("delete", "A")), C)[0]).toMatchObject({ guid: "B", groupStart: true, day: "Today" });
  expect(overlay(run, queue(job("delete", "C")), C)[1]).toMatchObject({ guid: "B", groupEnd: true, time: "9:41" });
  const alone = [row("A", { groupEnd: true, time: "9:00" }), row("B", { groupStart: true, groupEnd: true, day: "Today" }), row("C", { groupStart: true })];
  expect(overlay(alone, queue(job("delete", "B")), C)).toEqual([alone[0], { ...alone[2]!, day: "Today" }] as typeof alone);
});

test("a load settles what the Mac had done before it began", () => {
  const done = finished(started(queue(job("delete")), 1), 1, "");
  expect(doneIds(done)).toEqual([1]);
  expect(afterLoad(done, C, [row("B")], [], mine)).toEqual({ acts: [], again: false });
  const early = afterLoad(done, C, [row("A")], [], mine);          // read before it was done: still laid over
  expect([early.acts, early.again]).toEqual([done, false]);
  expect(early.acts).toBe(done);
  let q = done;
  for (let i = 1; i < SETTLE_TRIES; i++) { const r = afterLoad(q, C, [row("A")], [1], mine); expect(r.again).toBe(true); q = r.acts; }
  expect(afterLoad(q, C, [row("A")], [1], mine).acts[0]).toMatchObject({ state: "failed" });   // loud, not quietly back
  expect(forgetDone(done, C)).toEqual([]);
  expect(forgetDone(done, "other")).toBe(done);
});

test("an edit counts as Messages wrote it, and a tapback as the one wanted", () => {
  const edit = finished(started(queue(job("edit", "A", { text: "it's" })), 1), 1, "");
  expect(afterLoad(edit, C, [row("A", { text: "it’s", edited: true })], [1], mine).acts).toEqual([]);
  const love = finished(started(queue(tap("love", "")), 1), 1, "");
  expect(afterLoad(love, C, [row("A", { tap: "love" })], [], mine).acts).toEqual([]);
  expect(afterLoad(love, C, [row("A")], [1], mine).again).toBe(true);
  expect(tapbackOn(love, C, "A")!.want).toBe("love");
});

test("what is waiting, running or refused outlives a load; a refusal that landed after all does not", () => {
  const q = started(queue(job("edit", "A", { text: "new" }), job("delete", "B")), 1);
  expect(afterLoad(q, C, [row("A"), row("B")], [], mine).acts).toBe(q);
  const no = finished(q, 1, "unconfirmed");
  expect(afterLoad(no, C, [row("A"), row("B")], [], mine).acts).toBe(no);
  expect(afterLoad(no, C, [row("A", { text: "new", edited: true })], [], mine).acts.map((a) => a.guid)).toEqual(["B"]);
});

test("with yourself the echo goes with the message, and nothing else does", () => {
  const at = (s: number) => `2026-12-24T19:21:${String(s).padStart(2, "0")}Z`;
  const list = [row("A", { ts: at(1) }), row("E", { text: "a", from_me: false, ts: at(3) }),
    row("L", { text: "a", from_me: false, ts: at(18) }), row("O", { text: "o", from_me: false, ts: at(1) })];
  const like = { text: "a", link: false, ts: at(1), from_me: true };
  expect(overlay(list, queue(job("delete", "A", { like })), C).map((b) => b.guid)).toEqual(["L", "O"]);
  // the first copy is gone from chat.db and the echo is not yet
  expect(overlay(list.slice(1), queue(job("delete", "A", { like })), C).map((b) => b.guid)).toEqual(["L", "O"]);
  expect(overlay(list, queue(job("delete")), C).map((b) => b.guid)).toEqual(["E", "L", "O"]);
});

test("what can never be done is not tried again", () => {
  const no = finished(started(queue(job("delete")), 1), 1, "not that one", true);
  expect(refusals(no, C).A!.final).toBe(true);
  expect(retried(no, 1)).toBe(no);
  expect(dismissed(no, 1)).toEqual([]);
});

const asText = (guid = "A", text = guid.toLowerCase()) => job("text", guid, { text });
const late = (guid: string, more = {}) => row(guid, { undelivered: true, ...more });

test("a message on its way as a text says so, and does not go twice", () => {
  const list = [late("A"), late("B")];
  const q = queue(asText());
  expect(overlay(list, q, C)).toEqual([{ ...late("A"), undelivered: false, resending: true }, late("B")]);
  const seen = overlay(list, q, C);
  expect(overlay(seen, q, C)).toBe(seen);
  const came = [row("A")];                                           // it arrived in the meantime
  expect(overlay(came, q, C)).toBe(came);
  // asked twice before it starts it goes once, and after that not again
  expect(enqueue(q, asText(), 2)).toHaveLength(1);
  const going = started(q, 1);
  expect(enqueue(going, asText(), 2)).toBe(going);
  const gone = finished(going, 1, "");
  expect(enqueue(gone, asText(), 2)).toBe(gone);
  expect(enqueue(gone, tap("love", ""), 2)).toHaveLength(2);        // a tapback still can
  // the next message goes the same way before chat.db says why
  expect([q, going, gone, finished(going, 1, "no")].map((a) => textGoing(a, C))).toEqual(["SMS", "SMS", "SMS", ""]);
  expect(textGoing(q, "other")).toBe("");
});

test("it is over when a text of ours says those words, or when the iMessage did arrive", () => {
  const done = finished(started(queue(asText()), 1), 1, "");
  const after = (...bubbles: ReturnType<typeof row>[]) => afterLoad(done, C, bubbles, [1], mine);
  const text = row("T", { text: "a" });
  expect(after(row("A", { text: "a", receipt: "Sent as Text Message" })).acts).toEqual([]);   // Messages made it one
  expect(after(text).acts).toEqual([]);                               // the text stands for it
  expect(after(late("A"), text).acts).toEqual([]);                    // or for its twin above
  for (const text of ["a", "changed since"]) expect(after(row("A", { text })).acts).toEqual([]);   // it arrived
  expect(after(row("X")).acts).toEqual([]);                           // not loaded any more
  // not yet: the same words before it, in somebody else's mouth, or as an iMessage that has not arrived either
  for (const no of [[text, late("A")], [late("A"), row("T", { text: "a", from_me: false })], [late("A"), late("T", { text: "a" })], [late("A"), row("T")]])
    expect(after(...no).again).toBe(true);
  // a picture has no words for another message to have
  const picture = finished(started(queue(asText("A", "")), 1), 1, "");
  expect(afterLoad(picture, C, [late("A", { text: "" }), row("T", { text: "" })], [1], mine).again).toBe(true);
  expect(afterLoad(picture, C, [row("A", { text: "" })], [1], mine).acts).toEqual([]);
});

test("a text nobody saw land is never offered again by itself", () => {
  let q = finished(started(queue(asText()), 1), 1, "");
  for (let i = 1; i < SETTLE_TRIES; i++) q = afterLoad(q, C, [late("A")], [1], mine).acts;
  q = afterLoad(q, C, [late("A")], [1], mine).acts;
  expect(q[0]).toMatchObject({ state: "failed", reason: UNCONFIRMED, final: true });
  expect(retried(q, 1)).toBe(q);
  expect(refusal(q[0]!)).toBe("Delivery unconfirmed");
  expect(overlay([late("A")], q, C)[0]).toEqual(late("A"));
  // it was there after all, a little later; with its message out of the load the reason stays
  expect(afterLoad(q, C, [row("T", { text: "a" })], [], mine).acts).toEqual([]);
  expect(afterLoad(q, C, [row("X")], [], mine).acts).toBe(q);
  // a refusal can be tried again
  const no = finished(started(queue(asText()), 1), 1, "No Messages service SMS");
  expect(refusal(no[0]!)).toBe("Not sent as a text");
  expect(retried(no, 1)[0]).toMatchObject({ state: "waiting", text: "a" });
});
