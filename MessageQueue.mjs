// send-state.ts
var UNCONFIRMED = "Check Messages before sending again";

// message-queue.ts
var SETTLE_TRIES = 20;
var same = (a, b) => a.chat === b.chat && a.guid === b.guid;
var ends = (a) => a.kind === "delete" || a.kind === "unsend";
var live = (a) => a.state === "running" || a.state === "done";
var set = (a, change) => Object.assign({}, a, change);
function enqueue(acts, job, id) {
  if (!job.chat || !job.guid || acts.some((a) => same(a, job) && live(a) && (ends(a) || a.kind === "text" && job.kind === "text")))
    return acts;
  const over = (a) => same(a, job) && !live(a) && (a.kind === job.kind || ends(job));
  const out = acts.filter((a) => !over(a));
  const act = Object.assign({ id, state: "waiting", reason: "", tries: 0 }, job);
  if (job.kind === "tapback") {
    const waiting = acts.find((a) => over(a) && a.state === "waiting");
    const before = acts.filter((a) => same(a, job) && a.kind === "tapback" && live(a)).pop();
    act.base = waiting ? waiting.base : before ? before.want : job.base;
    if (act.want === act.base)
      return out;
  }
  out.push(act);
  return out;
}
function nextAct(acts) {
  if (acts.some((a) => a.state === "running"))
    return null;
  const waiting = acts.filter((a) => a.state === "waiting");
  return waiting.find((a) => a.kind === "unsend") ?? waiting[0] ?? null;
}
function started(acts, id) {
  return acts.map((a) => a.id === id ? set(a, { state: "running" }) : a);
}
function finished(acts, id, reason, final = false) {
  const act = acts.find((a) => a.id === id);
  if (!act)
    return acts;
  if (reason === "")
    return acts.map((a) => a === act ? set(a, { state: "done" }) : a);
  const newer = acts.find((a) => a !== act && same(a, act) && a.state === "waiting" && (a.kind === act.kind || ends(a)));
  if (!newer)
    return acts.map((a) => a === act ? set(a, { state: "failed", reason, final }) : a);
  const out = acts.filter((a) => a !== act);
  if (newer.kind !== "tapback")
    return out;
  return out.filter((a) => a !== newer || a.want !== act.base).map((a) => a === newer ? set(a, { base: act.base }) : a);
}
function retried(acts, id) {
  const act = acts.find((a) => a.id === id && a.state === "failed" && !a.final);
  return act ? acts.filter((a) => a !== act).concat([set(act, { state: "waiting", reason: "", tries: 0 })]) : acts;
}
function dismissed(acts, id) {
  return acts.filter((a) => a.id !== id || a.state !== "failed");
}
function forgetDone(acts, chat) {
  return acts.some((a) => a.state === "done" && a.chat === chat) ? acts.filter((a) => a.state !== "done" || a.chat !== chat) : acts;
}
function doneIds(acts) {
  return acts.filter((a) => a.state === "done").map((a) => a.id);
}
function echoes(b, like) {
  if (b.from_me === like.from_me || !like.text && !like.link)
    return false;
  return (b.text || "") === (like.text || "") && !b.link === !like.link && Math.abs(Date.parse(String(b.ts)) - Date.parse(String(like.ts))) <= 1e4;
}
function overlay(bubbles, acts, chat) {
  let out = bubbles;
  for (const a of acts) {
    if (a.chat !== chat || a.state === "failed" || a.kind === "tapback")
      continue;
    if (a.kind === "delete" && a.like) {
      for (let k = out.length - 1;k >= 0; k--)
        if (echoes(out[k], a.like))
          out = without(out, k);
    }
    const i = out.findIndex((b2) => String(b2.guid || "") === a.guid);
    if (i < 0)
      continue;
    const b = out[i];
    if (a.kind === "delete") {
      out = without(out, i);
      continue;
    }
    if (a.kind === "text" ? !b.undelivered : a.kind === "unsend" ? b.retracted === true : b.edited === true && b.text === a.text)
      continue;
    out = out.slice();
    out[i] = Object.assign({}, b, a.kind === "text" ? { undelivered: false, resending: true } : a.kind === "unsend" ? { retracted: true, text: "", html: "" } : { text: a.text, html: "", edited: true });
  }
  return out;
}
function without(bubbles, i) {
  const gone = bubbles[i], out = bubbles.slice(0, i).concat(bubbles.slice(i + 1));
  const next = out[i], prev = out[i - 1];
  if (next && (gone.day || gone.groupStart)) {
    const run = gone.groupStart === true && gone.groupEnd !== true;
    if (gone.day && !next.day || run)
      out[i] = Object.assign({}, next, { day: next.day || gone.day || "", groupStart: next.groupStart === true || run });
  }
  if (prev && gone.groupEnd && !gone.groupStart)
    out[i - 1] = Object.assign({}, prev, { groupEnd: true, time: prev.time || gone.time || "" });
  return out;
}
function tapbackOn(acts, chat, guid) {
  return acts.filter((a) => a.kind === "tapback" && a.state !== "failed" && a.chat === chat && a.guid === guid).pop() ?? null;
}
function textGoing(acts, chat) {
  return acts.some((a) => a.kind === "text" && a.state !== "failed" && a.chat === chat) ? "SMS" : "";
}
function afterLoad(acts, chat, bubbles, before, mine) {
  let again = false;
  const out = [];
  for (const a of acts) {
    const b = a.chat === chat ? bubbles.find((x) => String(x.guid || "") === a.guid) : undefined;
    const shows = a.kind === "delete" ? !b : a.kind === "text" ? !!b && !b.undelivered || !!a.text && bubbles.slice(b ? bubbles.indexOf(b) : 0).some((x) => x.from_me && !x.undelivered && x.text === a.text) : !!b && (a.kind === "unsend" ? b.retracted === true : a.kind === "edit" ? String(b.text || "").trim() === String(a.text || "").trim() : mine(b) === a.want);
    if (a.chat !== chat || a.state === "waiting" || a.state === "running" || a.state === "failed" && (!shows || a.kind === "delete"))
      out.push(a);
    else if (a.state === "failed" || shows || !b)
      continue;
    else if (before.indexOf(a.id) < 0)
      out.push(a);
    else if (a.kind === "edit" && b.edited === true)
      continue;
    else if (a.tries + 1 < SETTLE_TRIES) {
      out.push(set(a, { tries: a.tries + 1 }));
      again = true;
    } else if (a.kind === "text")
      out.push(set(a, { state: "failed", reason: UNCONFIRMED, final: true }));
    else if (a.kind !== "tapback")
      out.push(set(a, { state: "failed", reason: "Messages said it was done, but the message is unchanged" }));
  }
  const unchanged = out.length === acts.length && out.every((a, i) => a === acts[i]);
  return { acts: unchanged ? acts : out, again };
}
var SAID = { delete: "Not deleted", unsend: "Not unsent", edit: "Not edited", tapback: "Reaction not sent", text: "Not sent as a text" };
function refusal(a) {
  return a.reason === UNCONFIRMED ? "Delivery unconfirmed" : SAID[a.kind];
}
function refusals(acts, chat) {
  const out = {};
  for (const a of acts)
    if (a.state === "failed" && a.chat === chat)
      out[a.guid] = a;
  return out;
}
export {
  textGoing,
  tapbackOn,
  started,
  retried,
  refusals,
  refusal,
  overlay,
  nextAct,
  forgetDone,
  finished,
  enqueue,
  doneIds,
  dismissed,
  afterLoad,
  SETTLE_TRIES
};
