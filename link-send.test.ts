import { expect, test } from "bun:test";
import { linkAtEdge, linkCardArg } from "./send-state";
import { decorate, withPendingSends } from "./thread";
import { linkCardSendOn } from "./tapback-actions";

const L = "https://example.com/a";
const at = (s: number) => `2026-12-23T12:00:${String(s).padStart(2, "0")}Z`;
const rows = (...texts: [string, number, boolean?][]) => decorate(texts.map(([text, s, them], i) =>
  ({ ts: at(s), text, from_me: !them, chat: "+15550100001", handle: "+15550100001", guid: "G" + i })) as any, "2026-12-23");
const send = (text: string, extra = {}) => ({ chat: "+15550100001", text, ts: at(10), localId: "1", inFlight: true, ...extra });
const fold = (r: any, p: any[]) => {
  const out = withPendingSends(r, p, "2026-12-23", undefined, Date.parse(at(30)));
  return { left: out.pending.length, drawn: out.bubbles.map((b) => (b.pending ? "sending " : "") + b.text) };
};
const done = { inFlight: false };

test("only a link that starts or ends the message asks for a card", () => {
  for (const t of [L, `look ${L}`, `${L} look`, `look\n${L}`, ` ${L} `]) expect(linkAtEdge(t)).toBe(true);
  for (const t of ["", "look", `see ${L} now`, `look ${L}.`, "example.com", "xhttps://example.com/a", `look ${L} ${L}`, `${L} look ${L}`]) expect(linkAtEdge(t)).toBe(false);
  expect(linkCardArg(true, L, ["--to", "x"])).toEqual(["--link-card"]);
  expect(linkCardArg(false, L, ["--to", "x"])).toEqual([]);
  expect(linkCardArg(true, L, ["--to", "x", "--service", "RCS"])).toEqual([]);
  expect([linkCardSendOn(""), linkCardSendOn("link_card_send=on\n")]).toEqual([false, true]);
});

test("a finished send that came back as words and a link is one send, in whatever order", () => {
  expect(fold(rows(["look", 12], [L, 12]), [send(`look ${L}`, done)])).toEqual({ left: 0, drawn: ["look", L] });
  expect(fold(rows([L, 11], ["look", 12]), [send(`look ${L}`, done)]).left).toBe(0);
  expect(fold(rows(["look", 12], ["hm", 12, true], [L, 13]), [send(`look ${L}`, done)]).left).toBe(0);
  expect(fold(rows([L, 12], ["look", 12]), [send(`${L} look`, done)]).left).toBe(0);
  expect(fold(rows([`look ${L}`, 12]), [send(`look ${L}`)]).left).toBe(0);   // sent the old way
});

test("while it is sending, one bubble stands for all of it: no piece is drawn twice", () => {
  const one = { left: 1, drawn: ["before", `sending look ${L}`] };
  for (const landed of [[], [["look", 12]], [[L, 12]], [[L, 11], ["look", 12]], [["look", 12], [L, 13]]] as [string, number][][])
    expect(fold(rows(["before", 1, true], ...landed), [send(`look ${L}`, { afterGuid: "G0" })])).toEqual(one);
  // it said it was sent, and only the words are here yet
  expect(fold(rows(["before", 1, true], ["look", 12]), [send(`look ${L}`, { afterGuid: "G0", ...done })])).toEqual(one);
});

test("what is no piece of it stays", () => {
  expect(fold(rows(["loo", 12]), [send(`look ${L}`)]).drawn).toEqual(["loo", `sending look ${L}`]);
  expect(fold(rows(["look", 12, true]), [send(`look ${L}`)]).drawn).toEqual(["look", `sending look ${L}`]);
  expect(fold(rows(["look", 1]), [send(`look ${L}`, { afterGuid: "G0" })]).drawn).toEqual(["look", `sending look ${L}`]);
});

test("pieces are used once, and settle a send that was not confirmed", () => {
  expect(fold(rows(["look", 12], [L, 12]), [send(`look ${L}`, done), send(`look ${L}`, { localId: "2" })]).left).toBe(1);
  const lost = send(`look ${L}`, { failed: true, ...done });
  expect(fold(rows(["look", 12], [L, 12]), [lost]).left).toBe(0);
  expect(fold(rows(["look", 12]), [lost])).toEqual({ left: 1, drawn: ["look", `sending look ${L}`] });
});
