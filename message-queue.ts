// What was done to a message and is not yet in chat.db: a tapback, an edit, Undo Send, Delete, Send as Text Message.
// Each is shown at once and carried out behind that, one at a time, because Messages on the Mac does one thing at a time.
// What fails is taken back and stays on its message, with the reason, until it is tried again or dismissed.
// BarWidget holds the list, in memory only. QML reads this as MessageQueue.mjs:
//   bun build message-queue.ts --target browser --format esm --outfile MessageQueue.mjs

import { UNCONFIRMED } from "./send-state";

export type ActKind = "delete" | "unsend" | "edit" | "tapback" | "text";
export interface Job {
  chat: string; guid: string; kind: ActKind;
  /** an edit's new words, or the words of the message that goes as a text */
  text?: string;
  /** a tapback: the one wanted ("" for none), and the one the message had before */
  want?: string; base?: string;
  /** a delete: the message as it stood, by which its echo in the conversation with yourself is known */
  like?: Shown;
}
export interface Act extends Job { id: number; state: "waiting" | "running" | "done" | "failed"; reason: string; tries: number;
  /** refused for good: trying again would be told the same */
  final?: boolean }
export interface Shown {
  ts?: string; link?: unknown; guid?: string | null; text?: string | null; html?: string; edited?: boolean; retracted?: boolean; from_me?: boolean;
  name?: string; day?: string; groupStart?: boolean; groupEnd?: boolean; time?: string; receipt?: string;
  undelivered?: boolean; resending?: boolean;
}

/** Loads begun after the Mac said it was done that may still show the old state. In the conversation with
 *  yourself the echo of a tapback lands a moment later. At 250 ms a reload, 20 is five seconds. */
export const SETTLE_TRIES = 20;

const same = (a: Job, b: Job) => a.chat === b.chat && a.guid === b.guid;
const ends = (a: Job) => a.kind === "delete" || a.kind === "unsend";
const live = (a: Act) => a.state === "running" || a.state === "done";
const set = (a: Act, change: Partial<Act>): Act => Object.assign({}, a, change);   // no object spread: QML's engine

/** The list with one more job. What had not started on that message and is overtaken by it is dropped, and so
 *  is an older failure; a tapback given and taken back before the Mac saw either is no job at all. A message on its
 *  way as a text does not go twice. */
export function enqueue(acts: Act[], job: Job, id: number): Act[] {
  if (!job.chat || !job.guid || acts.some((a) => same(a, job) && live(a) && (ends(a) || (a.kind === "text" && job.kind === "text")))) return acts;
  const over = (a: Act) => same(a, job) && !live(a) && (a.kind === job.kind || ends(job));
  const out = acts.filter((a) => !over(a));
  const act = Object.assign({ id, state: "waiting", reason: "", tries: 0 }, job) as Act;
  if (job.kind === "tapback") {
    const waiting = acts.find((a) => over(a) && a.state === "waiting");
    const before = acts.filter((a) => same(a, job) && a.kind === "tapback" && live(a)).pop();
    act.base = waiting ? waiting.base : before ? before.want : job.base;
    if (act.want === act.base) return out;
  }
  out.push(act);
  return out;
}

/** What to run now: nothing while one runs. Undo Send goes first, for its two minutes. */
export function nextAct(acts: Act[]): Act | null {
  if (acts.some((a) => a.state === "running")) return null;
  const waiting = acts.filter((a) => a.state === "waiting");
  return waiting.find((a) => a.kind === "unsend") ?? waiting[0] ?? null;
}
export function started(acts: Act[], id: number): Act[] {
  return acts.map((a) => (a.id === id ? set(a, { state: "running" }) : a));
}

/** The Mac's answer to the one that ran; no reason means it was done. A failure that something newer on the
 *  same message has overtaken is not said: that one has its own answer coming. */
export function finished(acts: Act[], id: number, reason: string, final = false): Act[] {
  const act = acts.find((a) => a.id === id);
  if (!act) return acts;
  if (reason === "") return acts.map((a) => (a === act ? set(a, { state: "done" }) : a));
  const newer = acts.find((a) => a !== act && same(a, act) && a.state === "waiting" && (a.kind === act.kind || ends(a)));
  if (!newer) return acts.map((a) => (a === act ? set(a, { state: "failed", reason, final }) : a));
  const out = acts.filter((a) => a !== act);
  if (newer.kind !== "tapback") return out;
  return out.filter((a) => a !== newer || a.want !== act.base).map((a) => (a === newer ? set(a, { base: act.base }) : a));
}
export function retried(acts: Act[], id: number): Act[] {
  const act = acts.find((a) => a.id === id && a.state === "failed" && !a.final);
  return act ? acts.filter((a) => a !== act).concat([set(act, { state: "waiting", reason: "", tries: 0 })]) : acts;
}
export function dismissed(acts: Act[], id: number): Act[] {
  return acts.filter((a) => a.id !== id || a.state !== "failed");
}
/** A conversation is about to be read from the start: chat.db has whatever was done in it. */
export function forgetDone(acts: Act[], chat: string): Act[] {
  return acts.some((a) => a.state === "done" && a.chat === chat) ? acts.filter((a) => a.state !== "done" || a.chat !== chat) : acts;
}
export function doneIds(acts: Act[]): number[] {
  return acts.filter((a) => a.state === "done").map((a) => a.id);
}

/** Messages keeps an echo of what you send yourself, seconds apart and on the other side. They are deleted one
 *  after another, and the one still there is not to turn up in the meantime. */
function echoes(b: Shown, like: Shown): boolean {
  if (b.from_me === like.from_me || (!like.text && !like.link)) return false;
  return (b.text || "") === (like.text || "") && !b.link === !like.link
    && Math.abs(Date.parse(String(b.ts)) - Date.parse(String(like.ts))) <= 10_000;
}

/** The conversation as it will be. The very same list when nothing in it changes. */
export function overlay<B extends Shown>(bubbles: B[], acts: Act[], chat: string): B[] {
  let out = bubbles;
  for (const a of acts) {
    if (a.chat !== chat || a.state === "failed" || a.kind === "tapback") continue;
    if (a.kind === "delete" && a.like)
      for (let k = out.length - 1; k >= 0; k--) if (echoes(out[k]!, a.like)) out = without(out, k);
    const i = out.findIndex((b) => String(b.guid || "") === a.guid);
    if (i < 0) continue;
    const b = out[i]!;
    if (a.kind === "delete") { out = without(out, i); continue; }
    if (a.kind === "text" ? !b.undelivered : a.kind === "unsend" ? b.retracted === true : b.edited === true && b.text === a.text) continue;
    out = out.slice();
    out[i] = Object.assign({}, b, a.kind === "text" ? { undelivered: false, resending: true }
      : a.kind === "unsend" ? { retracted: true, text: "", html: "" } : { text: a.text, html: "", edited: true });
  }
  return out;
}
/** Without one bubble; what it said for its run (the day, the name, the time and the tail) goes to the neighbour. */
function without<B extends Shown>(bubbles: B[], i: number): B[] {
  const gone = bubbles[i]!, out = bubbles.slice(0, i).concat(bubbles.slice(i + 1));
  const next = out[i], prev = out[i - 1];
  if (next && (gone.day || gone.groupStart)) {
    const run = gone.groupStart === true && gone.groupEnd !== true;
    if ((gone.day && !next.day) || run)
      out[i] = Object.assign({}, next, { day: next.day || gone.day || "", groupStart: next.groupStart === true || run });
  }
  if (prev && gone.groupEnd && !gone.groupStart) out[i - 1] = Object.assign({}, prev, { groupEnd: true, time: prev.time || gone.time || "" });
  return out;
}

/** The tapback being given on this message, if any: the newest one. */
export function tapbackOn(acts: Act[], chat: string, guid: string): Act | null {
  return acts.filter((a) => a.kind === "tapback" && a.state !== "failed" && a.chat === chat && a.guid === guid).pop() ?? null;
}

/** "SMS" while a message of this conversation is on its way as a text: the next one goes that way too, before chat.db says so. */
export function textGoing(acts: Act[], chat: string): string {
  return acts.some((a) => a.kind === "text" && a.state !== "failed" && a.chat === chat) ? "SMS" : "";
}

/** The list once chat.db has been read (`bubbles` as it came, nothing laid over it). `before` is what had been
 *  done when that load began, so its rows are the answer. `again`: they do not show it yet, look once more. */
export function afterLoad<B extends Shown>(
  acts: Act[], chat: string, bubbles: B[], before: number[], mine: (b: B) => string,
): { acts: Act[]; again: boolean } {
  let again = false;
  const out: Act[] = [];
  for (const a of acts) {
    const b = a.chat === chat ? bubbles.find((x) => String(x.guid || "") === a.guid) : undefined;
    const shows = a.kind === "delete" ? !b
      // it is a text now, or it did arrive; or a text with its words stands for it (`foldResent`) or for its twin above it
      : a.kind === "text" ? (!!b && !b.undelivered) || (!!a.text && bubbles.slice(b ? bubbles.indexOf(b) : 0).some((x) => x.from_me && !x.undelivered && x.text === a.text))
      : !!b && (a.kind === "unsend" ? b.retracted === true
      : a.kind === "edit" ? String(b.text || "").trim() === String(a.text || "").trim() : mine(b) === a.want);
    // (a failed delete stays: a message not in this load may only be further up)
    if (a.chat !== chat || a.state === "waiting" || a.state === "running" || (a.state === "failed" && (!shows || a.kind === "delete"))) out.push(a);
    else if (a.state === "failed" || shows || !b) continue;
    else if (before.indexOf(a.id) < 0) out.push(a);
    else if (a.kind === "edit" && b.edited === true) continue;   // its words, as Messages wrote them
    else if (a.tries + 1 < SETTLE_TRIES) { out.push(set(a, { tries: a.tries + 1 })); again = true; }
    else if (a.kind === "text") out.push(set(a, { state: "failed", reason: UNCONFIRMED, final: true }));   // it may have gone
    else if (a.kind !== "tapback") out.push(set(a, { state: "failed", reason: "Messages said it was done, but the message is unchanged" }));
  }
  const unchanged = out.length === acts.length && out.every((a, i) => a === acts[i]);
  return { acts: unchanged ? acts : out, again };
}

const SAID: Record<ActKind, string> = { delete: "Not deleted", unsend: "Not unsent", edit: "Not edited", tapback: "Reaction not sent", text: "Not sent as a text" };
export function refusal(a: Act): string { return a.reason === UNCONFIRMED ? "Delivery unconfirmed" : SAID[a.kind]; }
/** What failed in a conversation, by the message it is on (the newest, if two did). */
export function refusals(acts: Act[], chat: string): Record<string, Act> {
  const out: Record<string, Act> = {};
  for (const a of acts) if (a.state === "failed" && a.chat === chat) out[a.guid] = a;
  return out;
}
