import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** Whole collector runs against a pretend Mac: `rows` is its chat.db, handed out newest TIME first as the bridge does,
 *  and what is unread in it is what the Mac says is unread. */
function mac() {
  const home = mkdtempSync(join(tmpdir(), "blip-arrivals-"));
  for (const dir of ["bin", ".config/blip", ".local/state/blip"]) mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, ".config/blip/bridge.conf"), "push_read=off\nnotify=all\n");
  writeFileSync(join(home, "bin/imsg"), `#!/usr/bin/env python3
import json,os,sys
args=sys.argv[1:]
rows=json.load(open(os.environ['HOME']+'/rows.json'))
if 'read-state' in args:
 chats={}
 for r in sorted(rows,key=lambda r:r['ts']):
  if r['from_me'] or r['read'] or r.get('stranger'): continue        # the shim's --hide-unknown
  c=chats.setdefault(r['chat'],{'chat':r['chat'],'unread':0,'oldest':r['ts'],'latest':r['ts'],'aliases':[]})
  c['unread']+=1; c['latest']=r['ts']
 print(json.dumps({'version':1,'chats':list(chats.values()),'screening':any(r.get('filtered')==1 for r in rows)}))
elif 'recent' not in args: print('[]')
elif '--unknown-since' in args:
 if os.path.exists(os.environ['HOME']+'/old-tools'): sys.exit('imsg: error: unrecognized arguments: --unknown-since 300')
 open(os.environ['HOME']+'/asked','a').write('x')
 print(json.dumps([r for r in rows if r.get('stranger') and not r['from_me']]))
else:
 print(json.dumps(sorted((r for r in rows if not r.get('stranger')),key=lambda r:r['ts'],reverse=True)[:int(args[-1])]))
`, { mode: 0o755 });
  const statePath = join(home, ".local/state/blip/state.json");
  const rows: ImsgMessage[] = [];
  const run = (...args: string[]) => {
    writeFileSync(join(home, "rows.json"), JSON.stringify(rows));
    const said = spawnSync(process.execPath, [join(import.meta.dir, "collector.ts"), ...args], {
      encoding: "utf8", env: { ...process.env, HOME: home, XDG_RUNTIME_DIR: home }, timeout: 10000 });
    expect(said.status).toBe(0);
    const out = JSON.parse(said.stdout);
    expect([out.ok, out.error]).toEqual([true, ""]);
    return out;
  };
  const poll = (...args: string[]) => run(...args).toast.map((t: { chat: string }) => t.chat);
  return { rows, run, poll, home, statePath, state: () => JSON.parse(readFileSync(statePath, "utf8")), gone: () => rmSync(home, { recursive: true }) };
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

// "Hidden" leaves unknown senders on the Mac, and most security codes come from one.
test("whole polls: of a sender kept out of Blip, a security code comes through and nothing else", () => {
  const f = mac();
  const conf = (text: string) => writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\nnotify=all\n" + text);
  const ago = (seconds: number) => before(seconds, new Date().toISOString());
  const stranger = (id: number, text: string, seconds = 5) => f.rows.push({ ...row(id, { ts: ago(seconds), read: false, chat: BEN, handle: BEN, name: BEN, text }), stranger: true } as never);
  const codes = (out: any) => out.codes.map((c: { code: string }) => c.code);
  f.rows.push(row(1, { ts: ago(60), read: false }));
  conf("hide_unknown=on\notp_autofill=on\n");
  f.run();
  stranger(2, "Your code is 483920");
  stranger(3, "Win a prize at https://example.com/win today");
  const out = f.run("--deep");
  expect(codes(out)).toEqual(["483920"]);
  expect([out.toast, out.links, out.threads.map((t: { chat: string }) => t.chat)]).toEqual([[], [], [AVA]]);
  expect(JSON.stringify({ ...out, codes: [] })).not.toContain(BEN);         // not in a count, a mark or a list
  expect(readFileSync(f.statePath, "utf8")).not.toContain(BEN);
  expect(f.state().seenRow).toBe(1);                                       // and it moves no mark
  expect(codes(f.run())).toEqual([]);                                       // once
  stranger(4, "Your code is 111222", 400);
  expect(codes(f.run())).toEqual([]);                                       // too old to be offered
  // Somebody muted or blocked in Blip stays so.
  stranger(5, "Your code is 333444");
  writeFileSync(join(f.home, ".config/blip/mutelist.json"), JSON.stringify({ mute: [BEN] }));
  expect(codes(f.run())).toEqual([]);
  rmSync(join(f.home, ".config/blip/mutelist.json"));
  // Mac tools from before this: no code, and no error (`run` holds every poll to that).
  writeFileSync(join(f.home, "old-tools"), "");
  expect(codes(f.run())).toEqual([]);
  rmSync(join(f.home, "old-tools"));
  // It is not even asked unless both are on.
  rmSync(join(f.home, "asked"));
  for (const text of ["hide_unknown=on\n", "otp_autofill=on\n", "hide_spam=on\notp_autofill=on\n"]) { conf(text); expect(codes(f.run())).toEqual([]); }
  expect(existsSync(join(f.home, "asked"))).toBe(false);
  f.gone();
}, 30000);

test("whole polls: an unknown sender is announced and stays off the badge, and Spam is neither", () => {
  const f = mac();
  const now = new Date().toISOString();
  const lands = (id: number, chat: string, filtered?: 1 | 2) => f.rows.push(row(id, { ts: before(60 - id * 10, now), read: false, chat, handle: chat, ...(filtered ? { filtered } : {}) }));
  lands(1, AVA);
  expect(f.poll()).toEqual([]);
  lands(2, BEN, 1);
  lands(3, "+15550100003", 2);
  const out = f.run();
  expect(out.toast.map((t: { chat: string }) => t.chat)).toEqual([BEN]);
  expect(out.folders).toEqual({ [BEN]: "unknown", "+15550100003": "spam" });
  expect(out.unread).toBe(0);
  expect(f.poll()).toEqual([]);                                             // once
  // Without `notify=all` only somebody allowed by hand is heard, on whichever list they are.
  writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\n");
  writeFileSync(join(f.home, ".config/blip/allowlist.json"), JSON.stringify({ allow: ["+15550100003"] }));
  lands(4, BEN, 1);
  lands(5, "+15550100003", 2);
  expect(f.poll()).toEqual(["+15550100003"]);
  f.gone();
});

test("whole polls: a Mac that no longer screens gives its unknown senders back to Messages and the badge", () => {
  const f = mac();
  const now = new Date().toISOString();
  const lands = (id: number, chat: string, filtered?: 1 | 2) => f.rows.push(row(id, { ts: before(60 - id * 10, now), read: false, chat, handle: chat, ...(filtered ? { filtered } : {}) }));
  lands(1, AVA);
  f.poll();
  lands(2, BEN, 1);
  lands(3, "+15550100003", 2);
  const screened = f.run();
  expect(screened.folders).toEqual({ [BEN]: "unknown", "+15550100003": "spam" });
  expect([screened.unread, screened.macScreening]).toEqual([0, true]);     // the switch, as the Settings sheet shows it
  // The mark in chat.db is what it was. The Mac's tool stops calling it a list.
  for (const r of f.rows) if ((r as { filtered?: number }).filtered === 1) delete (r as { filtered?: number }).filtered;
  const open = f.run();
  expect(open.folders).toEqual({ "+15550100003": "spam" });
  expect(open.inbox).toContain(BEN);
  expect([open.unread, open.macScreening]).toEqual([1, false]);
  expect(open.toast).toEqual([]);                                           // told once already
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

test("whole polls: a message that has yet to arrive after an hour is told once, and only when the bar asks", () => {
  const f = mac();
  const late = (...args: string[]) => f.run(...args).failures.map((x: { chat: string; late?: boolean; stay?: boolean }) => [x.chat, x.late, x.stay]);
  const sent = (id: number, minutes: number, over: Partial<ImsgMessage> = {}) =>
    f.rows.push(row(id, { ts: before(minutes * 60, new Date().toISOString()), from_me: true, undelivered: true, ...over }));
  sent(1, 62); sent(2, 40); sent(3, 90, { chat: BEN, handle: BEN, undelivered: undefined });
  expect([late(), late()]).toEqual([[], []]);          // the Mac has just come back: not told, and not taken for told
  expect(late("--late")).toEqual([[AVA, true, undefined]]);
  expect(late("--late")).toEqual([]);
  expect(f.state().toasted.filter((k: string) => k.startsWith("late:"))).toHaveLength(1);
  sent(4, 61);                                         // another to the same person, while the first still waits
  expect(late("--late")).toEqual([]);
  sent(5, 75, { chat: BEN, handle: BEN });
  writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\nnotify_stay=on\n");
  expect(late("--late")).toEqual([[BEN, true, true]]); // notify_stay=on holds for these too
  // a busy day: more notifications than the list of what was told has room for
  writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\nnotify=all\n");
  const waiting = f.rows.splice(0);
  for (const from of [100, 300]) {
    f.rows.splice(0, f.rows.length, ...waiting, ...Array.from({ length: 120 }, (_, i) =>
      row(from + i, { ts: new Date().toISOString().slice(0, 19) + "Z", read: false, chat: `+1555020${from + i}`, handle: `+1555020${from + i}` })));
    const busy = f.run("--late");
    expect([busy.toast.length, busy.failures]).toEqual([120, []]);
  }
  expect([f.state().toasted.length, late("--late")]).toEqual([200, []]);
  expect(JSON.stringify(f.state())).not.toContain("See you at noon");
  f.gone();
});
