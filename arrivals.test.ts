import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arrivedSince, LATE_ARRIVAL_MS, loadState, newestRow, newGroupWrote, selectCodes, selectIncomingLinks, selectToasts,
  type ImsgMessage } from "./collector";

const AVA = "+15550100001", BEN = "+15550100002", ME = "+15550100009", GROUP = "0123456789abcdef0123456789abcdef";
const MARK = "2026-12-23T10:00:05Z";
const before = (seconds: number, from = MARK) => new Date(Date.parse(from) - seconds * 1000).toISOString().slice(0, 19) + "Z";
/** Row `id` of chat.db, in the very second of the newest message seen unless `over` says otherwise. */
const row = (id: number | undefined, over: Partial<ImsgMessage> = {}): ImsgMessage => ({ ...(id === undefined ? {} : { id }),
  ts: MARK, handle: AVA, chat: AVA, name: "Ava Brooks", from_me: false, service: "iMessage", text: "See you at noon", ...over }) as ImsgMessage;

test("a message in the second of the newest one seen is new by its row number", () => {
  const isNew = arrivedSince(MARK, 40);
  expect([row(41), row(40), row(12)].map(isNew)).toEqual([true, false, false]);
  expect(isNew(row(3, { ts: before(-1) }))).toBe(true);        // a later time is enough, whatever the number
});

test("one that lands after a message sent later is new; the history iCloud copies in is not", () => {
  const isNew = arrivedSince(MARK, 40);
  const limit = LATE_ARRIVAL_MS / 1000;
  expect([1, 30, 347, limit, limit + 1, 14 * 3600].map((s) => isNew(row(41, { ts: before(s) })))).toEqual([true, true, true, true, false, false]);
  expect(isNew(row(39, { ts: before(1) }))).toBe(false);       // the last poll had it
});

test("without row numbers the time alone decides, and an unreadable mark is no error", () => {
  expect(arrivedSince(MARK)(row(41))).toBe(false);             // a state file from before this
  expect([undefined, "41"].map((id) => arrivedSince(MARK, 40)(row(id as never)))).toEqual([false, false]);
  expect(arrivedSince("not a time", 40)(row(41, { ts: "a" }))).toBe(false);
  expect(newestRow([row(7), row(41), row(undefined), row("99" as never)])).toBe(41);
  expect(newestRow([row(undefined)])).toBeUndefined();
});

// What one sends oneself comes back as a second row of the same second, a moment later. An owner who allows
// their own number would be told about every word they wrote.
test("in the conversation with oneself the time alone decides", () => {
  const echo = row(41, { chat: ME, handle: ME });
  expect(arrivedSince(MARK, 40, [ME])(echo)).toBe(false);
  expect(selectToasts([echo], MARK, [ME], [], [], { self: [ME] }, 40)).toEqual([]);
  expect(selectToasts([{ ...echo, ts: before(-1) }], MARK, [ME], [], [], { self: [ME] }, 40)).toHaveLength(1);
});

test("links, codes and a new group ask the same rule", () => {
  const now = Date.parse(MARK) + 2000;
  const link = row(41, { text: "https://example.com/a" }), code = row(41, { text: "Your code is 483920" });
  expect(selectIncomingLinks([link], MARK, [], [], 40)).toHaveLength(1);
  expect(selectIncomingLinks([link], MARK, [], [], 41)).toEqual([]);
  expect(selectCodes([code], MARK, [], [], now, 40).map((c) => c.code)).toEqual(["483920"]);
  expect(selectCodes([code], MARK, [], [], now, 41)).toEqual([]);
  expect(newGroupWrote([row(41, { chat: GROUP })], MARK, {}, {}, 40)).toBe(true);
  expect(newGroupWrote([row(41, { chat: GROUP })], MARK, {}, {}, 41)).toBe(false);
});

// Blip holds one code at a time and the last it is given wins, so the order codes were SENT in has to hold.
test("a code that lands late is offered, unless a newer one already was", () => {
  const now = Date.parse(MARK) + 2000;
  const late = row(41, { ts: before(4), chat: BEN, handle: BEN, text: "Your code is 111222" });
  const codes = (...rows: ImsgMessage[]) => selectCodes(rows, MARK, [], [], now, 40).map((c) => c.code);
  expect(codes(late, row(40))).toEqual(["111222"]);                                    // an ordinary message came in between
  expect(codes(late, row(40, { text: "Your code is 483920" }))).toEqual([]);           // the newer code did
  expect(codes(late, row(42, { ts: before(-1), text: "Your code is 483920" }))).toEqual(["111222", "483920"]);   // both new: the newest is last
  expect(codes(row(41, { text: "Your code is 111222" }), row(40, { text: "Your code is 483920" }))).toEqual(["111222"]);
});

/** Whole collector runs against a pretend Mac: `rows` is its chat.db, handed out newest TIME first as the bridge does. */
function mac() {
  const home = mkdtempSync(join(tmpdir(), "blip-arrivals-"));
  for (const dir of ["bin", ".config/blip", ".local/state/blip"]) mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, ".config/blip/bridge.conf"), "push_read=off\nnotify=all\n");
  writeFileSync(join(home, "bin/imsg"), `#!/usr/bin/env python3
import json,os,sys
args=sys.argv[1:]
if 'read-state' in args: print(json.dumps({'version':1,'chats':[]}))
elif 'recent' not in args: print('[]')
else:
 rows=json.load(open(os.environ['HOME']+'/rows.json'))
 print(json.dumps(sorted(rows,key=lambda r:r['ts'],reverse=True)[:int(args[-1])]))
`, { mode: 0o755 });
  const statePath = join(home, ".local/state/blip/state.json");
  const rows: ImsgMessage[] = [];
  const poll = (...args: string[]) => {
    writeFileSync(join(home, "rows.json"), JSON.stringify(rows));
    const run = spawnSync(process.execPath, [join(import.meta.dir, "collector.ts"), ...args], {
      encoding: "utf8", env: { ...process.env, HOME: home, XDG_RUNTIME_DIR: home }, timeout: 10000 });
    expect(run.status).toBe(0);
    const out = JSON.parse(run.stdout);
    expect([out.ok, out.error]).toEqual([true, ""]);
    return out.toast.map((t: { chat: string }) => t.chat);
  };
  return { rows, poll, statePath, state: () => JSON.parse(readFileSync(statePath, "utf8")), gone: () => rmSync(home, { recursive: true }) };
}

test("whole polls: each message that lands is announced once, whatever its time says", () => {
  const f = mac();
  const at = before(60, new Date().toISOString());
  const lands = (id: number, over: Partial<ImsgMessage>) => { f.rows.push(row(id, { ts: at, read: false, ...over })); };
  lands(1001, { ts: before(600, at) });
  expect(f.poll()).toEqual([]);                                             // the first run announces nothing
  lands(1002, {});
  expect(f.poll()).toEqual([AVA]);
  expect([f.state().watermark, f.state().seenRow]).toEqual([at, 1002]);
  lands(1003, { chat: BEN, handle: BEN });                                  // the same second, after the poll
  expect(f.poll()).toEqual([BEN]);
  expect(f.poll()).toEqual([]);
  lands(1004, { chat: GROUP, handle: BEN, ts: before(3, at) });             // sent earlier, landed later
  expect(f.poll()).toEqual([GROUP]);
  lands(1005, { ts: before(20 * 3600, at) });                               // history, copied in by iCloud
  lands(1006, { from_me: true });
  expect(f.poll()).toEqual([]);
  // One that came in while its conversation was on screen was not announced, and closing it does not make it news.
  lands(1007, {});
  expect(f.poll("--read", AVA, "--seen", at)).toEqual([]);
  expect(f.poll()).toEqual([]);
  // The number is this Mac's own. On another, which counts from somewhere else, it is right again after one poll.
  f.rows.splice(0, f.rows.length, row(21, { ts: at, read: false }));
  expect(f.poll()).toEqual([]);
  expect(f.state().seenRow).toBe(21);
  lands(22, { chat: "+15550100003", handle: "+15550100003" });
  expect(f.poll()).toEqual(["+15550100003"]);
  f.gone();
});

test("a state file from before row numbers announces nothing it may have had", () => {
  const f = mac();
  const at = before(60, new Date().toISOString());
  f.rows.push(row(8, { ts: at, read: false }), row(9, { ts: at, read: false, chat: BEN, handle: BEN }));
  writeFileSync(f.statePath, JSON.stringify({ watermark: at, readMark: at, unreadInitialized: true, toasted: [] }));
  expect(f.poll()).toEqual([]);
  expect(f.state().seenRow).toBe(9);
  for (const junk of ["9", 1.5, null, {}]) {
    writeFileSync(f.statePath, JSON.stringify({ watermark: at, seenRow: junk }));
    expect(loadState(f.statePath).seenRow).toBeUndefined();
  }
  f.gone();
});
