import { describe, expect, test } from "bun:test";
import { expandFailedMarkAll, processStartTime, readActionGraceMs } from "./collector";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { classifyReadSync, enqueueRefresh, isScreenLockedError, parseReadSnapshot, parseReadIntents, queueReadIntent, reconcileReadIntents, retryReadIntent, settleReadAction, parseReadAction, READ_ACTION_DEADLINE_MS, UNSUPPORTED_RETRY_MS } from "./read-sync";

const chat = "+15551234567";
const old = "2026-09-01T10:00:00Z";
const recent = "2026-09-01T11:00:00Z";
const snapshot = (unread = 1, latest = old, id = chat) => ({ version: 1, chats: [{ chat: id, unread, oldest: unread ? old : "", latest }] });

describe("read sync state machine", () => {
  test("a group id is a durable read intent", () => {
    const group = "ce5a593a78af408282d61461ade89135";
    const pending = queueReadIntent({}, group, false, old);
    expect(parseReadIntents(pending)[group]!.unread).toBe(false);
    expect(parseReadIntents({ "not a chat": pending[group]! })).toEqual({});
  });
  test("partial or malformed snapshots cannot clear the ledger", () => {
    expect(parseReadSnapshot({ chats: [] })).toBeNull();
    expect(parseReadSnapshot({ version: 1, chats: [{ chat, unread: -1 }] })).toBeNull();
    expect(parseReadSnapshot({ version: 1, chats: [] })).toEqual({});
    expect(parseReadIntents({ [chat]: { unread: false, seen: old, attempts: -1, retryAt: 0 } })).toEqual({});
  });
  test("contradictory rows, invalid dates and ambiguous aliases reject the entire snapshot", () => {
    const row = snapshot().chats[0]!;
    const alias = "alias@example.test";
    const other = { ...row, chat: "+15557654321" };
    for (const chats of [
      [row, ...snapshot(0).chats],
      [{ ...row, oldest: recent }],
      [{ ...row, latest: "2026-02-30T10:00:00Z" }],
      [{ ...row, latest: "2026-11-02T25:00:00Z" }],
      [{ ...row, chat: "bad\u0085id" }],
      [{ ...row, aliases: ["bad\u202eid"] }],
      [{ ...row, aliases: [other.chat] }, other],
      [other, { ...row, aliases: [other.chat] }],
      [{ ...row, aliases: [alias] }, { ...other, aliases: [alias] }],
    ]) expect(parseReadSnapshot({ version: 1, chats })).toBeNull();
    const valid = parseReadSnapshot({ version: 1, chats: [{ ...row, aliases: [alias] }, other] });
    expect(valid?.[chat]?.aliases).toEqual([alias]);
    expect(reconcileReadIntents(queueReadIntent({}, alias, true), valid!)).toEqual({});
  });
  test("invalid persisted timestamps cannot grant an unbounded read", () => {
    const intent = { unread: false, seen: "tomorrow", attempts: 1, retryAt: 0 };
    expect(parseReadIntents({ [chat]: intent, "*": { ...intent, seen: "" } })).toEqual({});
    expect(parseReadAction({ ...intent, chat, token: "attempt", startedAt: 1 })).toBeNull();
  });
  test("failed action survives identical polls and uses bounded backoff", () => {
    const pending = queueReadIntent({}, chat, false, old);
    pending[chat] = retryReadIntent(pending[chat]!, 1000);
    expect(queueReadIntent(pending, chat, false, old)).toBe(pending);
    expect(pending[chat]!.retryAt).toBe(3000);
    expect(retryReadIntent({ ...pending[chat]!, attempts: 100 }, 1000).retryAt).toBe(61000);
    expect(reconcileReadIntents(pending, parseReadSnapshot(snapshot())!)).toEqual(pending);
    expect(reconcileReadIntents(pending, parseReadSnapshot(snapshot(0))!)).toEqual({});
  });
  test("later intent wins, and a stale read cannot clear a new inbound", () => {
    const pending = queueReadIntent(queueReadIntent({}, chat, false, old), chat, true);
    expect(pending[chat]!.unread).toBe(true);
    expect(reconcileReadIntents(queueReadIntent({}, chat, false, old), parseReadSnapshot(snapshot(1, recent))!)).toEqual({});
  });
  test("a mark-all does not cover a message that arrives after the click", () => {
    const pending = queueReadIntent({}, "*", false, old);
    const later = { version: 1, chats: [
      { chat, unread: 0, oldest: "", latest: old },
      { chat: "+15550001111", unread: 1, oldest: recent, latest: recent },
    ]};
    expect(reconcileReadIntents(pending, parseReadSnapshot(later)!)).toEqual({});
    const still = { version: 1, chats: [
      { chat, unread: 1, oldest: old, latest: old },
      { chat: "+15550001111", unread: 1, oldest: recent, latest: recent },
    ]};
    expect(reconcileReadIntents(pending, parseReadSnapshot(still)!)["*"]).toBeTruthy();
  });
  test("mark-all followed by unread keeps the unread until mark-all lands", () => {
    const pending = queueReadIntent(queueReadIntent({}, "*", false), chat, true);
    expect(reconcileReadIntents(pending, parseReadSnapshot(snapshot(1))!)).toEqual(pending);
    expect(reconcileReadIntents(pending, parseReadSnapshot(snapshot(0))!)).toEqual({ [chat]: pending[chat]! });
  });
  test("a failed mark-all still precedes an unread and a new mark-all supersedes it", () => {
    const pending = queueReadIntent(queueReadIntent({}, "*", false, recent), chat, true);
    pending["*"] = retryReadIntent(pending["*"]!, 1000);
    expect(reconcileReadIntents(pending, parseReadSnapshot(snapshot(1))!)).toEqual(pending);
    expect(Object.keys(queueReadIntent(pending, "*", false, recent))).toEqual(["*"]);
  });
  test("coalescing preserves read-unread-read order", () => {
    const read = { readChat: chat, seen: old, deep: false, markRead: false, unreadChat: "", act: "" };
    const unread = { ...read, readChat: "", unreadChat: chat };
    const q = enqueueRefresh(enqueueRefresh([read], unread), { ...read, seen: recent });
    expect(q.map(r => r.unreadChat ? "unread" : "read")).toEqual(["read", "unread", "read"]);
    expect(enqueueRefresh([read], { ...read, seen: recent })).toHaveLength(1);
  });
});

/** A complete collector process with an isolated HOME and synthetic bridge.
 * Nothing here calls the real Mac or reads the user's state. */
/** A Mac with one conversation: `id`, whose last message came from `handle` (a group's id is not its sender). */
function fixture(unread = 1, id = chat, handle = id) {
  const home = mkdtempSync(join(tmpdir(), "blip-sync-"));
  mkdirSync(join(home, "bin"));
  mkdirSync(join(home, ".config/blip"), { recursive: true });
  mkdirSync(join(home, ".local/state/blip"), { recursive: true });
  writeFileSync(join(home, ".config/blip/bridge.conf"), "push_read=thread\n");
  const put = (file: string, v: unknown) => writeFileSync(join(home, file), JSON.stringify(v));
  put("remote.json", snapshot(unread, old, id));
  put("control.json", {});
  const bridge = `#!/usr/bin/env python3
import json,os,sys
home=os.environ['HOME']; args=sys.argv[1:]
ctl=json.load(open(home+'/control.json'))
if ctl.get('offline'): sys.exit(69)
if 'read-state' in args:
 if ctl.get('snapshot_fail'): sys.exit(64)
 print(open(home+'/remote.json').read())
elif 'groups' in args: print(json.dumps(ctl.get('groups',[])))
elif 'chats' in args: print(json.dumps([{'id':'${id}','last':'${old}','last_text':'fixture','last_from_me':False}]))
else:
 print(json.dumps([{'id':1,'chat':'${id}','handle':'${handle}','name':None,'service':'iMessage','ts':ctl.get('latest','${old}'),'from_me':False,'text':'fixture','read':False}]))
`;
  writeFileSync(join(home, "bin/imsg"), bridge, { mode: 0o755 });
  writeFileSync(join(home, "bin/imsg-read"), `#!/usr/bin/env python3
import json,os,sys,time
home=os.environ['HOME']; args=sys.argv[1:]
with open(home+'/actions.jsonl','a') as f: f.write(json.dumps(args)+'\\n')
while json.load(open(home+'/control.json')).get('hang'): time.sleep(0.05)
ctl=json.load(open(home+'/control.json'))
if ctl.get('inspect_attempt'):
 with open(home+'/attempt.json','w') as f: json.dump(json.load(open(home+'/.local/state/blip/state.json'))['pendingReads'],f)
if ctl.get('locked'):
 print("imsg-read: the Mac's screen is locked, so System Events can reach no window; unlock it",file=sys.stderr); sys.exit(77)
if ctl.get('fail'):
 print('imsg-read: Accessibility is not granted',file=sys.stderr); sys.exit(77)
if ctl.get('unsupported') and '--all' in args:
 print('imsg-read: unsupported: this Messages has no Conversation > Mark All as Read; nothing was clicked or selected',file=sys.stderr); sys.exit(76)
if ctl.get('lag'):
 print('imsg-read: Mark All as Read was clicked but 1 still unread',file=sys.stderr); sys.exit(75)
data=json.load(open(home+'/remote.json'))
for r in data['chats']:
 if '--all' in args or r['chat']==args[1]:
  r['unread']=1 if '--unread' in args else 0
  r['oldest']=r['latest'] if r['unread'] else ''
with open(home+'/remote.json','w') as f: json.dump(data,f)
print('verified')
`, { mode: 0o755 });
  const statePath = join(home, ".local/state/blip/state.json");
  const state = () => JSON.parse(readFileSync(statePath, "utf8"));
  const extraEnv: Record<string, string> = {};
  const collect = (args: string[]) => {
    // HOME isolates the shims; the runtime dir isolates the live accelerator.
    const result = spawnSync(process.execPath, [join(import.meta.dir, "collector.ts"), ...args], {
      encoding: "utf8", env: { ...process.env, HOME: home, XDG_RUNTIME_DIR: home, ...extraEnv }, timeout: 10000,
    });
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout);
    expect(out.error).not.toContain("TypeError");
    return out;
  };
  const run = (...args: string[]) => collect(["--deep", ...args]);
  const shallow = () => collect([]);
  const actions = () => { try { return readFileSync(join(home, "actions.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  return { home, put, run, shallow, state, actions, extraEnv, save: (s: unknown) => writeFileSync(statePath, JSON.stringify(s)) };
}

test("a group made while Blip is closed has its people by its first notification", () => {
  const group = "ce5a593a78af408282d61461ade89135", people = [chat, "+15550001111"];
  const f = fixture(1, group, chat);
  writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\nnotify=all\n");
  f.run();                                       // the Mac lists no group yet
  expect(f.state().groups).toEqual({});
  const now = new Date().toISOString().slice(0, 19) + "Z";
  f.put("remote.json", snapshot(1, now, group));
  f.put("control.json", { latest: now, groups: [{ chat: group, guid: `any;+;${group}`, name: "Trail Crew", participants: people }] });
  const out = f.shallow();
  expect(out.toast).toHaveLength(1);
  expect(out.threads[0].name).toBe("Trail Crew");
  expect(out.threads[0].participants.map((p: { handle: string }) => p.handle)).toEqual(people);
  f.put("control.json", { latest: now, groups: [] });
  expect(f.shallow().threads[0].name).toBe("Trail Crew");   // known now: not asked again
});

test("a poll says which notifications stay, and only with notify_stay=on", () => {
  for (const [line, stay] of [["", undefined], ["notify_stay=on\n", true]] as const) {
    const f = fixture();
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\nnotify=all\n" + line);
    f.run();
    const now = new Date().toISOString().slice(0, 19) + "Z";
    f.put("remote.json", snapshot(1, now));
    f.put("control.json", { latest: now });
    const out = f.shallow();
    expect(out.toast).toHaveLength(1);
    expect(out.toast[0].stay).toBe(stay);
  }
});

describe("collector read sync lifecycle", () => {
  test("every poll says how many conversations the Mac still has unread, when it can", () => {
    const f = fixture();
    expect(f.run().macUnread).toBe(1);
    // read here and pushed: the poll that pushes still reports the Mac as it asked it, the next one the result
    f.run("--read", chat, "--seen", old);
    expect(f.actions()).toEqual([["--chat", chat, "--through", old]]);
    const after = f.run();
    expect(after.unread).toBe(0);
    expect(after.macUnread).toBe(0);
    // no snapshot: no number
    f.put("control.json", { snapshot_fail: true });
    expect("macUnread" in f.run()).toBe(false);
  });
  test("a read the Mac has not taken yet still counts there, so mark-all stays on offer", () => {
    const f = fixture(); f.put("control.json", { locked: true });
    const out = f.run("--read", chat, "--seen", old);
    expect(out.unread).toBe(0);            // Blip's own dot is gone at once
    expect(out.macUnread).toBe(1);         // the Mac's is not
    expect(f.run().macUnread).toBe(1);
  });
  test("with senders hidden from the snapshot there is no number to give", () => {
    const f = fixture(0);
    expect(f.run().macUnread).toBe(0);
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=thread\nhide_unknown=on\n");
    expect("macUnread" in f.run()).toBe(false);
  });
  test("opening an unread chat pushes once, even if a local mark already hid it", () => {
    const f = fixture(); f.run();
    f.save({ ...f.state(), readMarks: { [chat]: recent }, unreadCounts: {} });
    expect(f.run("--read", chat, "--seen", old).unread).toBe(0);
    expect(f.actions()).toEqual([["--chat", chat, "--through", old]]);
    f.run("--read", chat, "--seen", old);
    expect(f.actions()).toHaveLength(1);
    expect(f.state().pendingReads).toEqual({});
  });
  test("failure stays queued, survives restart, then clears on verified retry", () => {
    const f = fixture(); f.put("control.json", { fail: true });
    expect(f.run("--read", chat, "--seen", old).error).toContain("Accessibility");
    expect(f.state().pendingReads[chat].attempts).toBe(1);
    f.run("--read", chat, "--seen", old);
    expect(f.actions()).toHaveLength(1);
    f.put("control.json", {});
    const st = f.state(); st.pendingReads[chat].retryAt = 0; f.save(st);
    f.run();
    expect(f.actions()).toHaveLength(2);
    expect(f.state().pendingReads).toEqual({});
  });
  test("a prolonged Mac failure keeps the read intent and dot suppressed until recovery", () => {
    const f = fixture(); f.put("control.json", { fail: true });
    expect(f.run("--read", chat, "--seen", old).unread).toBe(0);
    for (let attempt = 2; attempt <= 7; attempt++) {
      const st = f.state(); st.pendingReads[chat].retryAt = 0; f.save(st);
      const out = f.run();
      expect(out.unread).toBe(0);
      expect(out.error).toContain("Accessibility");
      expect(f.state().pendingReads[chat]?.attempts).toBe(attempt);
    }
    // Polls during backoff neither reopen the dot nor hammer Messages.
    expect(f.run().unread).toBe(0);
    expect(f.actions()).toHaveLength(7);
    f.put("control.json", {});
    const st = f.state(); st.pendingReads[chat].retryAt = 0; f.save(st);
    expect(f.run().unread).toBe(0);
    expect(f.state().pendingReads).toEqual({});
    expect(f.run().unread).toBe(0);
    expect(f.actions()).toHaveLength(8);
  }, 15000);
  test("a newer inbound cancels a prolonged read retry and remains unread", () => {
    const f = fixture(); f.run();
    f.save({ ...f.state(), pendingReads: {
      [chat]: { unread: false, seen: old, attempts: 7, retryAt: 0 },
    } });
    f.put("remote.json", snapshot(1, recent));
    expect(f.run().unread).toBe(1);
    expect(f.state().pendingReads).toEqual({});
    expect(f.actions()).toHaveLength(0);
  });
  test("offline mark-unread survives and a subsequent Mac read clears Blip", () => {
    const f = fixture(0); f.put("control.json", { offline: true });
    expect(f.run("--mark-unread", chat).online).toBe(false);
    expect(f.state().pendingReads[chat].unread).toBe(true);
    f.put("control.json", {});
    expect(f.run().unread).toBe(1);
    expect(f.actions()).toEqual([["--unread", chat]]);
    f.put("remote.json", snapshot(0));
    expect(f.run().unread).toBe(0);
    expect(f.state().unreadSince).toEqual({});
  });
  test("a group is marked unread, pinned and muted on the Mac under its own id, never its last speaker's", () => {
    // Refused for a group until 2026-12-16. Messages takes each on the conversation it has
    // selected, and a group is selected by the id it has; `speaker` must reach no command.
    const group = "chat900000000000000001", speaker = "+15550100002";
    const f = fixture(0, group, speaker);
    expect(f.run("--mark-unread", group).unread).toBe(1);
    expect(f.actions()).toEqual([["--unread", group]]);
    expect(f.run().unread).toBe(1);                       // the Mac says unread now: the dot is the Mac's
    expect(f.state().pendingReads).toEqual({});
    expect(f.run("--act", "pin", "--target", group).error).toBe("");
    expect(f.run("--act", "mute", "--target", group).error).toBe("");
    expect(f.actions().slice(1)).toEqual([["--pin", group], ["--mute", group]]);
    expect(JSON.stringify(f.actions())).not.toContain(speaker);
  });
  test("new inbound beyond --seen remains unread and cancels an old retry", () => {
    const f = fixture(); f.run();
    f.save({ ...f.state(), pendingReads: queueReadIntent({}, chat, false, old) });
    f.put("remote.json", snapshot(1, recent));
    expect(f.run("--read", chat, "--seen", old).unread).toBe(1);
    expect(f.actions()).toHaveLength(0);
  });
  test("Mac mark-unread bypasses a historical local read mark; Mac read retires old unread override", () => {
    const f = fixture(); f.run();
    f.save({ ...f.state(), readMarks: { [chat]: recent }, unreadSince: { [chat]: old } });
    expect(f.run().unread).toBe(1);
    f.put("remote.json", snapshot(0));
    expect(f.run().unread).toBe(0);
  });
  test("old chats outside previews are present in the complete unread metadata", () => {
    const f = fixture(0);
    const data = snapshot(0);
    data.chats.push({ chat: "+15557654321", unread: 1, oldest: "2020-01-01T00:00:00Z", latest: "2020-01-01T00:00:00Z" });
    f.put("remote.json", data);
    const out = f.run();
    expect(out.unreadCounts["+15557654321"]).toBe(1);
    expect(out.unread).toBe(1);
  });
  test("push_read=off never calls the Mac, including explicit menu reads", () => {
    const f = fixture();
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\n");
    f.run("--act", "read", "--target", chat, "--read", chat, "--seen", old);
    expect(f.actions()).toHaveLength(0);
  });
});


describe("policy and ordering integration", () => {
  test("local-only mark unread survives later snapshots without a Mac action", () => {
    const f = fixture(0);
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\n");
    expect(f.run("--mark-unread", chat).unread).toBe(1);
    expect(f.run().unread).toBe(1);
    expect(f.actions()).toHaveLength(0);
  });
  test("one manual unread counts once across phone and email aliases", () => {
    const f = fixture(0);
    const alias = "alias@example.test";
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\n");
    f.put("remote.json", { version: 1, chats: [{ ...snapshot(0).chats[0]!, aliases: [alias] }] });
    expect(f.run("--mark-unread", chat).unreadCounts).toEqual({ [chat]: 1 });
    expect(f.run().unreadCounts).toEqual({ [chat]: 1 });
    f.put("remote.json", { version: 1, chats: [{ ...snapshot(2).chats[0]!, aliases: [alias] }] });
    expect(f.run().unreadCounts).toEqual({ [chat]: 2 });
    expect(f.actions()).toHaveLength(0);
  });
  test("a delayed view cannot move a local read mark backward", () => {
    const f = fixture();
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\n");
    f.run();
    f.put("remote.json", snapshot(1, recent));
    f.put("control.json", { latest: recent });
    expect(f.run("--read", chat, "--seen", recent).unread).toBe(0);
    expect(f.run("--read", chat, "--seen", old).unread).toBe(0);
    expect(f.state().readMarks[chat]).toBe(recent);
    expect(f.run("--mark-unread", chat).unread).toBe(1);
  });
  test("gesture-only policy keeps a local read of an old message across polls", () => {
    const f = fixture();
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=all\n");
    f.run();
    expect(f.run("--read", chat, "--seen", old).unread).toBe(0);
    expect(f.run().unread).toBe(0);
    expect(f.actions()).toHaveLength(0);
  });
  test("offline unread then read sends only the last requested state", () => {
    const f = fixture(); f.put("control.json", { offline: true });
    f.run("--mark-unread", chat);
    f.run("--act", "read", "--target", chat, "--read", chat, "--seen", old);
    f.put("control.json", {}); f.run();
    expect(f.actions()).toEqual([["--chat", chat, "--through", old]]);
  });
  test("unread queued after offline mark-all lands after mark-all", () => {
    const f = fixture(); f.put("control.json", { offline: true });
    f.run("--mark-read"); f.run("--mark-unread", chat);
    f.put("control.json", {}); f.run(); f.run();
    expect(f.actions()).toEqual([["--all"], ["--unread", chat]]);
    expect(f.run().unread).toBe(1);
  });
  test("fallback snapshot failure does not consume a newer unseen inbound", () => {
    const f = fixture(); f.run();
    f.put("control.json", { snapshot_fail: true, latest: recent });
    expect(f.run("--read", chat, "--seen", old).unread).toBe(1);
    expect(f.actions()).toHaveLength(0);
  });
});


describe("repeated read/unread convergence", () => {
  // 16 sequences x 6 collector spawns, each starting bun and several Python
  // shims: 10-16 s on an idle 16-core box, over 20 s with anything else running.
  test("every four-click offline read/unread sequence converges to the last click", () => {
    for (let mask = 0; mask < 16; mask++) {
      const f = fixture(mask % 2);
      f.put("control.json", { offline: true });
      let wantUnread = false;
      for (let bit = 0; bit < 4; bit++) {
        wantUnread = Boolean(mask & (1 << bit));
        if (wantUnread) f.run("--mark-unread", chat);
        else f.run("--act", "read", "--target", chat, "--read", chat, "--seen", old);
      }
      f.put("control.json", {});
      f.run();
      const out = f.run();
      expect(out.unread).toBe(wantUnread ? 1 : 0);
      expect(f.state().pendingReads).toEqual({});
      expect(f.actions().length).toBeLessThanOrEqual(1);
    }
  }, 60000);
  test("alternating local and Mac gestures converge without stale overrides", () => {
    const f = fixture(0);
    const steps = ["unread", "read", "mac-unread", "mac-read", "unread", "mac-read", "mac-unread", "read"];
    for (const step of steps) {
      const wantUnread = step.endsWith("unread");
      if (step.startsWith("mac-")) f.put("remote.json", snapshot(wantUnread ? 1 : 0));
      else if (wantUnread) f.run("--mark-unread", chat);
      else f.run("--read", chat, "--seen", old);
      const out = f.run();
      expect(out.unread).toBe(wantUnread ? 1 : 0);
      expect(out.threads.filter((t: { unread: number }) => t.unread > 0).length).toBe(out.unread);
      expect(f.state().pendingReads).toEqual({});
    }
  }, 10000);
});

test("a due retry cannot jump ahead of a fresh action for another chat", () => {
  const other = "+15557654321";
  const f = fixture(); f.run();
  const remote = snapshot(1);
  remote.chats.push({ chat: other, unread: 1, oldest: old, latest: old });
  f.put("remote.json", remote);
  f.save({ ...f.state(), pendingReads: {
    [chat]: { unread: false, seen: old, attempts: 2, retryAt: Date.now() - 1 },
    [other]: { unread: false, seen: old, attempts: 0, retryAt: 0 },
  } });
  f.run();
  expect(f.actions()[0]).toEqual(["--chat", other, "--through", old]);
});


describe("failed mark-all recovery", () => {
  test("failed bulk reads survive polls and retry only bounded conversations", () => {
    const f = fixture(); f.run(); f.put("control.json", { fail: true });
    expect(f.run("--mark-read").unread).toBe(0);
    expect(f.state().pendingReads["*"].attempts).toBe(1);
    expect(f.run().unread).toBe(0);
    expect(f.state().pendingReads[chat].seen).toBe(old);
    expect(f.state().pendingReads["*"]).toBeUndefined();
    expect(f.actions()).toEqual([["--all"]]);
    let st = f.state(); st.pendingReads[chat].retryAt = 0; f.save(st);
    expect(f.run().unread).toBe(0);
    expect(f.actions()).toEqual([["--all"], ["--chat", chat, "--through", old]]);
    f.put("control.json", {});
    st = f.state(); st.pendingReads[chat].retryAt = 0; f.save(st);
    expect(f.run().unread).toBe(0);
    expect(f.state().pendingReads).toEqual({});
    expect(f.run().unread).toBe(0);
  }, 15000);

  test("push_read=all retries a failed mark-all safely and never expands into --chat runs", () => {
    const f = fixture(); f.run();
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=all\n");
    f.put("control.json", { fail: true });
    f.run("--mark-read");
    expect(f.state().pendingReads["*"]?.attempts).toBe(1);
    f.put("control.json", {});
    const st = f.state(); for (const k of Object.keys(st.pendingReads)) st.pendingReads[k].retryAt = 0; f.save(st);
    const out = f.run();
    expect(f.actions()).toEqual([["--all"], ["--all"]]);
    expect(f.actions().every((a: string[]) => a[0] === "--all")).toBe(true);
    expect(f.actions().some((a: string[]) => a.includes("--chat"))).toBe(false);
    expect(f.state().pendingReads).toEqual({});
    expect(out.readSync).toBeUndefined();
    expect(out.error).toBe("");
  }, 15000);

  test("push_read=all drops a failed mark-all instead of wedging if a newer unread arrives", () => {
    const f = fixture(); f.run();
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=all\n");
    f.put("control.json", { fail: true });
    f.run("--mark-read");
    expect(f.state().pendingReads["*"]?.attempts).toBe(1);
    const later = new Date(Date.now() + 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const other = "+15557654321";
    f.put("remote.json", { version: 1, chats: [
      { chat, unread: 1, oldest: old, latest: old },
      { chat: other, unread: 1, oldest: later, latest: later },
    ] });
    f.put("control.json", {});
    const st = f.state(); st.pendingReads["*"].retryAt = 0; f.save(st);
    const out = f.run();
    expect(f.actions()).toEqual([["--all"]]); // never retried --all over the newer unread
    expect(f.state().pendingReads).toEqual({});
    expect(out.readSync).toBeUndefined();
    expect(out.unread).toBe(1); // newer arrival stays unread; older row covered by readMark
  });

  test("offline mark-all never fires unbounded --all over newer arrivals on reconnect", () => {
    const other = "+15557654321";
    const later = new Date(Date.now() + 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
    // push_read=thread: expands to bounded --chat for old row only, skips newer arrival
    const f1 = fixture(); f1.run();
    f1.put("control.json", { offline: true });
    f1.run("--mark-read");
    expect(f1.state().pendingReads["*"]?.attempts).toBe(0);
    f1.put("remote.json", { version: 1, chats: [
      { chat, unread: 1, oldest: old, latest: old },
      { chat: other, unread: 1, oldest: later, latest: later },
    ] });
    f1.put("control.json", {});
    const out1 = f1.run();
    expect(f1.actions()).toEqual([["--chat", chat, "--through", old]]);
    expect(out1.unread).toBe(1);
    expect(out1.unreadCounts[other]).toBe(1);

    // push_read=all: drops stale --all so the newer arrival is never wiped
    const f2 = fixture(); f2.run();
    writeFileSync(join(f2.home, ".config/blip/bridge.conf"), "push_read=all\n");
    f2.put("control.json", { offline: true });
    f2.run("--mark-read");
    f2.put("remote.json", { version: 1, chats: [
      { chat, unread: 1, oldest: old, latest: old },
      { chat: other, unread: 1, oldest: later, latest: later },
    ] });
    f2.put("control.json", {});
    const out2 = f2.run();
    expect(f2.actions()).toEqual([]);
    expect(f2.state().pendingReads).toEqual({});
    expect(out2.unreadCounts[other]).toBe(1);
  });

  test("a row newer by the time mark-all fetches its first snapshot stays unread", () => {
    const other = "+15557654321";
    const later = new Date(Date.now() + 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
    for (const policy of ["all", "thread"]) {
      const f = fixture(); f.run();
      writeFileSync(join(f.home, ".config/blip/bridge.conf"), `push_read=${policy}\n`);
      f.put("remote.json", { version: 1, chats: [
        ...snapshot().chats, { chat: other, unread: 1, oldest: later, latest: later },
      ] });
      const out = f.run("--mark-read");
      expect(out.unreadCounts).toEqual({ [other]: 1 });
      expect(f.actions()).toEqual(policy === "thread" ? [["--chat", chat, "--through", old]] : []);
    }
  });

  test("no complete snapshot means an offline mark-all must wait instead of running blindly", () => {
    const f = fixture(); f.run();
    f.put("control.json", { offline: true });
    f.run("--mark-read");
    f.put("control.json", { snapshot_fail: true });
    f.run();
    expect(f.actions()).toEqual([]);
    expect(f.state().pendingReads["*"].attempts).toBe(0);
    f.put("control.json", {});
    f.run();
    expect(f.actions()).toEqual([["--all"]]);
  });

  test("remoteReads never wipes re-keyed group aliases cached in chatAliases", () => {
    const f = fixture(0);
    f.run();
    const oldGroup = "chat6703";
    const liveGroup = "chat2244";
    f.save({ ...f.state(), chatAliases: { [oldGroup]: liveGroup } });
    // read_state.py emits retired group rows as top-level keys with aliases:[]
    f.put("remote.json", { version: 1, chats: [
      { chat, unread: 0, oldest: "", latest: old, aliases: [] },
      { chat: oldGroup, unread: 1, oldest: old, latest: old, aliases: [] },
      { chat: liveGroup, unread: 0, oldest: "", latest: recent, aliases: [] },
    ] });
    // Shallow poll (without --deep): chatAliases comes from state.chatAliases
    const res = spawnSync(process.execPath, [join(import.meta.dir, "collector.ts")], {
      encoding: "utf8", env: { ...process.env, HOME: f.home, XDG_RUNTIME_DIR: f.home }, timeout: 10000,
    });
    expect(res.status).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(f.state().chatAliases[oldGroup]).toBe(liveGroup);
    expect(out.unreadCounts[liveGroup]).toBe(1);
    expect(out.unreadCounts[oldGroup]).toBeUndefined();
  });

  test("messages arriving after a failed bulk read stay unread", () => {
    const f = fixture(); f.run(); f.put("control.json", { fail: true });
    f.run("--mark-read");
    const later = new Date(Date.now() + 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
    f.put("remote.json", snapshot(1, later));
    expect(f.run().unread).toBe(1);
    expect(f.state().pendingReads).toEqual({});
    expect(f.actions()).toEqual([["--all"]]);
  });

  test("without a snapshot a failed bulk action is retained but never repeated", () => {
    const f = fixture(); f.run();
    f.put("control.json", { fail: true, snapshot_fail: true });
    f.run("--mark-read");
    const st = f.state(); st.pendingReads["*"].retryAt = 0; f.save(st);
    f.run();
    expect(f.state().pendingReads["*"].attempts).toBe(1);
    expect(f.actions()).toEqual([["--all"]]);
    f.put("control.json", {}); f.run();
    expect(f.actions()).toEqual([["--all"], ["--chat", chat, "--through", old]]);
    expect(f.run().unread).toBe(0);
  });

  test("bounded fallback preserves newer explicit gestures and skips new activity", () => {
    const other = "+15557654321", alias = "reader@example.com", newer = "chat12345";
    const all = retryReadIntent(queueReadIntent({}, "*", false, recent)["*"]!, 1000, "locked");
    const pending = { "*": all, [alias]: { unread: true, seen: "", attempts: 0, retryAt: 0 } };
    const expanded = expandFailedMarkAll(pending, {
      [chat]: { unread: 2, oldest: old, latest: old },
      [other]: { unread: 1, oldest: old, latest: old, aliases: [alias] },
      [newer]: { unread: 1, oldest: recent, latest: "2026-09-01T12:00:00Z" },
    });
    expect(expanded).toEqual({ [chat]: { ...all, seen: old }, [alias]: pending[alias] });
    expect(pending["*"]).toBe(all);
  });
});


test("a business-thread bulk marker neither resurfaces nor blocks later gestures", () => {
  const f = fixture();
  const business = "urn:biz:00000000-0000-0000-0000-000000000000";
  const data = snapshot(1);
  data.chats.push({ chat: business, unread: 1, oldest: old, latest: old });
  f.put("remote.json", data); f.run();
  f.put("control.json", { fail: true }); f.run("--mark-read");
  expect(f.run().unread).toBe(0);
  expect(f.state().pendingReads["*"].attempts).toBe(1);
  expect(f.state().pendingReads[business]).toBeUndefined();
  const alreadyRead = snapshot(0);
  alreadyRead.chats.push({ chat: business, unread: 1, oldest: old, latest: old });
  f.put("remote.json", alreadyRead);
  f.put("control.json", {});
  expect(f.run("--mark-unread", chat).unread).toBe(1);
  expect(f.actions()).toEqual([["--all"], ["--unread", chat]]);
  expect(f.run().unread).toBe(1);
  const later = new Date(Date.now() + 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const fresh = snapshot(1); fresh.chats.push({ chat: business, unread: 1, oldest: old, latest: later });
  f.put("remote.json", fresh);
  expect(f.run().unread).toBe(2);
  expect(f.state().pendingReads["*"]).toBeUndefined();
});


test("a scoped bulk marker survives reload and cannot override other chats", () => {
  const business = "urn:biz:00000000-0000-0000-0000-000000000000";
  const marker = { unread: false, seen: recent, attempts: 1, retryAt: 0, chats: [business] };
  const parsed = parseReadIntents({ "*": marker });
  expect(parsed["*"]).toEqual(marker);
  expect(parseReadIntents({ "*": { ...marker, chats: ["bad\nidentifier"] } })).toEqual({});
  expect(parseReadIntents({ [chat]: marker })).toEqual({});
  expect(reconcileReadIntents(parsed, {
    [business]: { unread: 0, oldest: "", latest: old },
    [chat]: { unread: 1, oldest: old, latest: old },
  })).toEqual({});
  expect(expandFailedMarkAll(parsed, {
    [business]: { unread: 1, oldest: old, latest: old },
    [chat]: { unread: 1, oldest: old, latest: old },
  })).toEqual(parsed);
});


test("the bulk attempt is durable before the Mac action starts", () => {
  const f = fixture(); f.run();
  f.put("control.json", { inspect_attempt: true, fail: true });
  f.run("--mark-read");
  const atAction = JSON.parse(readFileSync(join(f.home, "attempt.json"), "utf8"));
  expect(atAction["*"].attempts).toBe(1);
  expect(atAction["*"].seen).not.toBe("");
});

test("an interrupted bulk action resumes with a bounded read, never another all", () => {
  const f = fixture(); f.run();
  const st = f.state();
  st.pendingReads = { "*": { unread: false, seen: recent, attempts: 1, retryAt: 0 } };
  f.save(st);
  expect(f.run().unread).toBe(0);
  expect(f.actions()).toEqual([["--chat", chat, "--through", old]]);
  expect(f.state().pendingReads).toEqual({});
});

describe("read sync status classification", () => {
  const lockedErr = "imsg-read: the Mac's screen is locked, so System Events can reach no window; unlock it";
  const snap = parseReadSnapshot(snapshot(0))!;

  test("identifies screen-locked errors without conflating permission errors", () => {
    expect(isScreenLockedError(lockedErr)).toBe(true);
    expect(isScreenLockedError("the Mac's screen is locked")).toBe(true);
    expect(isScreenLockedError("imsg-read: Accessibility is not granted")).toBe(false);
    expect(isScreenLockedError("")).toBe(false);
  });

  test("classifies locked and queued states as compact notices while hard errors stay errors", () => {
    expect(classifyReadSync({ persisted: true, remoteReads: snap, pendingReads: {}, syncError: "" }))
      .toEqual({ error: "", notice: null });
    expect(classifyReadSync({ persisted: false, remoteReads: snap, pendingReads: {}, syncError: "" }))
      .toEqual({ error: "state write failed; notifications paused", notice: null });
    expect(classifyReadSync({ persisted: true, remoteReads: null, pendingReads: {}, syncError: "" }))
      .toEqual({ error: "Read sync snapshot unavailable; update/check the Mac bridge", notice: null });

    const oneLocked = classifyReadSync({
      persisted: true,
      remoteReads: snap,
      pendingReads: { [chat]: { unread: false, seen: old, attempts: 1, retryAt: 5000, error: lockedErr } },
      syncError: lockedErr,
    });
    expect(oneLocked.error).toBe("");
    expect(oneLocked.notice?.reason).toBe("locked");
    expect(oneLocked.notice?.pending).toBe(1);
    expect(oneLocked.notice?.label).toBe("Read sync paused (1)");
    expect(oneLocked.notice?.detail).toContain("The Mac's screen is locked");

    const bulkLocked = classifyReadSync({
      persisted: true,
      remoteReads: snap,
      pendingReads: { "*": { unread: false, seen: old, attempts: 1, retryAt: 5000, error: lockedErr } },
      syncError: "",
    });
    expect(bulkLocked.error).toBe("");
    expect(bulkLocked.notice?.label).toBe("Read sync paused");

    const queuedNoErr = classifyReadSync({
      persisted: true,
      remoteReads: snap,
      pendingReads: {
        [chat]: { unread: false, seen: old, attempts: 0, retryAt: 0 },
        "+15557654321": { unread: false, seen: old, attempts: 0, retryAt: 0 },
      },
      syncError: "",
    });
    expect(queuedNoErr.error).toBe("");
    expect(queuedNoErr.notice).toEqual({
      pending: 2,
      reason: "pending",
      label: "Read sync pending (2)",
      detail: "2 read updates are queued and retrying automatically.",
    });

    const mixedHard = classifyReadSync({
      persisted: true,
      remoteReads: snap,
      pendingReads: {
        [chat]: { unread: false, seen: old, attempts: 1, retryAt: 5000, error: lockedErr },
        "+15557654321": { unread: false, seen: old, attempts: 1, retryAt: 5000, error: "imsg-read: Accessibility is not granted" },
      },
      syncError: "",
    });
    expect(mixedHard.error).toContain("Accessibility");
    expect(mixedHard.notice).toBeNull();

    const orphanSyncErr = classifyReadSync({
      persisted: true,
      remoteReads: snap,
      pendingReads: {},
      syncError: lockedErr,
    });
    expect(orphanSyncErr.error).toBe(lockedErr);
    expect(orphanSyncErr.notice).toBeNull();
  });

  test("locked Mac reports a compact readSync notice instead of a hard error and clears on unlock", () => {
    const f = fixture();
    f.put("control.json", { locked: true });
    const paused = f.run("--read", chat, "--seen", old);
    expect(paused.unread).toBe(0);
    expect(paused.error).toBe("");
    expect(paused.readSync).toMatchObject({
      pending: 1,
      reason: "locked",
      label: "Read sync paused (1)",
    });
    expect(paused.readSync.detail).toContain("screen is locked");

    // Subsequent poll during backoff keeps the compact notice without re-running imsg-read.
    const backoff = f.run();
    expect(backoff.error).toBe("");
    expect(backoff.readSync?.label).toBe("Read sync paused (1)");
    expect(f.actions()).toHaveLength(1);

    // Unlocking drains the queued read and clears the notice.
    f.put("control.json", {});
    const st = f.state(); st.pendingReads[chat].retryAt = 0; f.save(st);
    const cleared = f.run();
    expect(cleared.unread).toBe(0);
    expect(cleared.error).toBe("");
    expect(cleared.readSync).toBeUndefined();
    expect(f.state().pendingReads).toEqual({});
    expect(f.actions()).toHaveLength(2);
  });
});

describe("the read action runs off the poll path (#125 item 2)", () => {
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  /** Wait for the detached worker's result file and return what it says. */
  const finished = async (home: string) => {
    const dir = join(home, ".local/state/blip");
    for (let i = 0; i < 100; i++) {
      const name = readdirSync(dir).find(n => n.startsWith("read-action.json.") && n.endsWith(".done"));
      if (name) return JSON.parse(readFileSync(join(dir, name), "utf8"));
      await sleep(50);
    }
    throw new Error("the read worker never reported");
  };

  test("a mark-all still running is not mistaken for a failed one", async () => {
    const f = fixture(); f.run();
    f.extraEnv.BLIP_READ_GRACE_MS = "0";
    f.put("control.json", { hang: true });
    f.run("--mark-read");
    // attempts is 1 while it runs; expanding "*" now would queue a --chat per
    // conversation and open each on the Mac after --all had already read it.
    f.run();
    expect(Object.keys(f.state().pendingReads)).toEqual(["*"]);
    f.put("control.json", {});
    await finished(f.home);
    f.run();
    expect(f.actions()).toEqual([["--all"]]);
    expect(f.state().pendingReads).toEqual({});
  }, 20000);

  for (const bulk of [false, true]) {
    test(`an unread queued during a slow ${bulk ? "mark-all" : "read"} survives the stale snapshot`, async () => {
      const f = fixture(); f.run();
      f.extraEnv.BLIP_READ_GRACE_MS = "0";
      f.put("control.json", { hang: true });
      const first = bulk ? ["--mark-read"] : ["--read", chat, "--seen", old];
      f.run(...first);
      let queued;
      try {
        f.run("--mark-unread", chat);
        f.run();
        queued = f.state().pendingReads[chat];
      } finally {
        f.put("control.json", {});
      }
      await finished(f.home);
      expect(queued?.unread).toBe(true);
      delete f.extraEnv.BLIP_READ_GRACE_MS;
      expect(f.run().unread).toBe(1);
      expect(f.actions()).toEqual([bulk ? ["--all"] : ["--chat", chat, "--through", old], ["--unread", chat]]);
      expect(f.run().unread).toBe(1);
      expect(f.state().pendingReads).toEqual({});
    }, 20000);
  }

  test("a worker that died is noticed on the next poll, not after the deadline", async () => {
    const f = fixture(); f.run();
    f.extraEnv.BLIP_READ_GRACE_MS = "0";
    f.put("control.json", { hang: true });
    f.run("--read", chat, "--seen", old);
    const marker = join(f.home, ".local/state/blip/read-action.json");
    const { pid, pidStart } = JSON.parse(readFileSync(marker, "utf8"));
    expect(processStartTime(pid)).toBe(pidStart);
    for (let i = 0; i < 100 && f.actions().length === 0; i++) await sleep(50);
    process.kill(-pid, "SIGKILL"); // detached: the worker leads its own group, imsg-read included
    for (let i = 0; i < 100 && processStartTime(pid) !== ""; i++) await sleep(50);
    const out = f.run();
    expect(out.error).toContain("did not finish");
    expect(f.state().pendingReads[chat].error).toContain("did not finish");
    expect(existsSync(marker)).toBe(false);
  }, 20000);

  test("pin does not queue behind a slow read action on the Mac", async () => {
    const f = fixture(); f.run();
    f.extraEnv.BLIP_READ_GRACE_MS = "0";
    f.put("control.json", { hang: true });
    f.run("--read", chat, "--seen", old);
    for (let i = 0; i < 100 && f.actions().length === 0; i++) await sleep(50);
    const t = Date.now();
    const out = f.run("--act", "pin", "--target", chat);
    expect(Date.now() - t).toBeLessThan(4000);
    expect(out.error).toContain("still working");
    expect(f.actions()).toHaveLength(1);
    f.put("control.json", {});
    await finished(f.home);
  }, 20000);
  test("a hung imsg-read does not hold up polling, and its result is picked up later", async () => {
    const f = fixture(); f.run();
    f.extraEnv.BLIP_READ_GRACE_MS = "200";
    f.put("control.json", { hang: true });
    // Before this change the poll waited on imsg-read for up to 180 s (here, until
    // the harness killed it at 10 s and `run` failed on the exit status).
    let t = Date.now();
    const first = f.run("--read", chat, "--seen", old);
    expect(Date.now() - t).toBeLessThan(4000);
    expect(first.unread).toBe(0);
    expect(f.state().pendingReads[chat].attempts).toBe(1);
    // Polls while it hangs return at once, start nothing else, and keep the intent.
    t = Date.now();
    const second = f.run();
    expect(Date.now() - t).toBeLessThan(4000);
    expect(second.unread).toBe(0);
    expect(f.actions()).toHaveLength(1);
    expect(f.state().pendingReads[chat]).toBeDefined();
    // The Mac answers; the next poll folds the result in and retires the intent.
    f.put("control.json", {});
    const marker = join(f.home, ".local/state/blip/read-action.json");
    expect((await finished(f.home)).ok).toBe(true);
    f.run();
    expect(f.state().pendingReads).toEqual({});
    expect(existsSync(marker)).toBe(false);
    expect(readdirSync(dirname(marker)).filter(n => n.endsWith(".done"))).toEqual([]);
    expect(f.actions()).toHaveLength(1);
  }, 20000);

  test("a failure that ends after the poll left is kept with its error and retried", async () => {
    const f = fixture(); f.run();
    f.extraEnv.BLIP_READ_GRACE_MS = "0";
    f.put("control.json", { hang: true, fail: true });
    f.run("--read", chat, "--seen", old);
    f.put("control.json", { fail: true });
    const marker = join(f.home, ".local/state/blip/read-action.json");
    await finished(f.home);
    const out = f.run();
    expect(out.error).toContain("Accessibility");
    expect(f.state().pendingReads[chat].attempts).toBe(1);
    expect(f.state().pendingReads[chat].error).toContain("Accessibility");
    expect(existsSync(marker)).toBe(false);
  }, 20000);

  test("grace period is bounded and configurable", () => {
    expect(readActionGraceMs({})).toBe(5000);
    expect(readActionGraceMs({ BLIP_READ_GRACE_MS: "250" })).toBe(250);
    expect(readActionGraceMs({ BLIP_READ_GRACE_MS: "-1" })).toBe(5000);
    expect(readActionGraceMs({ BLIP_READ_GRACE_MS: "junk" })).toBe(5000);
    expect(readActionGraceMs({ BLIP_READ_GRACE_MS: "9999999" })).toBe(60000);
  });
});

describe("settleReadAction", () => {
  const a = { chat, unread: false, seen: old, attempts: 1, token: "t1", startedAt: 1000 };
  const pend = { [chat]: { unread: false, seen: old, attempts: 1, retryAt: 3000 } };
  test("a running action changes nothing and blocks the next", () => {
    expect(settleReadAction(pend, a, 5000)).toEqual({ pending: pend, settled: false, error: "" });
  });
  test("success retires the intent", () => {
    const r = settleReadAction(pend, { ...a, done: { ok: true, error: "", at: 2000 } }, 5000);
    expect(r).toEqual({ pending: {}, settled: true, error: "" });
  });
  test("failure keeps the intent, with backoff counted from when the action ended", () => {
    const r = settleReadAction(pend, { ...a, done: { ok: false, error: "imsg-read: Accessibility is not granted", at: 181000 } }, 182000);
    expect(r.settled).toBe(true);
    expect(r.error).toContain("Accessibility");
    expect(r.pending[chat]).toMatchObject({ attempts: 1, retryAt: 183000 });
    expect(r.pending[chat]!.error).toContain("Accessibility");
  });
  test("a worker that never reports is a failure after the deadline, never a lost intent", () => {
    expect(settleReadAction(pend, a, 1000 + READ_ACTION_DEADLINE_MS).settled).toBe(false);
    const r = settleReadAction(pend, a, 1001 + READ_ACTION_DEADLINE_MS);
    expect(r.settled).toBe(true);
    expect(r.pending[chat]).toBeDefined();
    expect(r.pending[chat]!.error).toContain("did not finish");
  });
  test("a live worker is still running however old the clock says it is", () => {
    // After suspend the wall clock jumps; a second copy must not start.
    expect(settleReadAction(pend, { ...a, alive: true }, 1000 + READ_ACTION_DEADLINE_MS * 50).settled).toBe(false);
  });
  test("a worker known to be gone fails at once", () => {
    const r = settleReadAction(pend, { ...a, alive: false }, 1001);
    expect(r.settled).toBe(true);
    expect(r.pending[chat]!.error).toContain("did not finish");
  });
  test("a clock set back does not block the queue", () => {
    expect(settleReadAction(pend, { ...a, startedAt: 1000 + 3_600_000 }, 1000).settled).toBe(true);
  });
  test("an old result does not retire an identical intent queued again", () => {
    const again = { [chat]: { unread: false, seen: old, attempts: 0, retryAt: 0 } };
    const r = settleReadAction(again, { ...a, done: { ok: true, error: "", at: 2000 } }, 5000);
    expect(r).toEqual({ pending: again, settled: true, error: "" });
  });
  test("a result for an intent a newer gesture replaced is ignored", () => {
    const newer = { [chat]: { unread: true, seen: "", attempts: 0, retryAt: 0 } };
    const r = settleReadAction(newer, { ...a, done: { ok: true, error: "", at: 2000 } }, 5000);
    expect(r).toEqual({ pending: newer, settled: true, error: "" });
  });
  test("parseReadAction rejects junk and strips control characters", () => {
    expect(parseReadAction({ ...a, chat: "" })).toBeNull();
    expect(parseReadAction({ ...a, unread: "no" })).toBeNull();
    expect(parseReadAction({ ...a, attempts: -1 })).toBeNull();
    expect(parseReadAction({ ...a, token: "../../state" })).toBeNull(); // it names a file
    expect(parseReadAction({ ...a, alive: true })!.alive).toBeUndefined(); // never trusted from disk
    expect(parseReadAction({ ...a, done: { ok: true, error: "x\u0007y", at: 1 } })!.done!.error).toBe("x y");
  });

  test("push_read=all preserves Mark as Unread on subsequent polls until read", () => {
    const f = fixture(0);
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=all\n");
    f.run(); // adopt watermark/readMark >= old
    expect(f.run("--mark-unread", chat).unread).toBe(1);
    // Mac applies --unread: remoteReads now shows unread=1 at timestamp <= readMark
    f.put("remote.json", snapshot(1, old));
    expect(f.run().unread).toBe(1);
    expect(f.run().unread).toBe(1);
    // Once read on the Mac (remoteReads unread=0), unreadSince retires cleanly
    f.put("remote.json", snapshot(0, old));
    expect(f.run().unread).toBe(0);
  });
});

describe("an unsupported Mark All as Read (no menu item on that Messages)", () => {
  const all = (extra = {}) => ({ "*": { unread: false, seen: recent, attempts: 1, retryAt: 3000, ...extra } });
  const action = { chat: "*", unread: false, seen: recent, attempts: 1, token: "t9", startedAt: 1000 };
  const verdict = "imsg-read: unsupported: this Messages has no Conversation > Mark All as Read";

  test("the verdict waits hours, not seconds, and says so", () => {
    const r = settleReadAction(all(), { ...action, done: { ok: false, error: verdict, at: 5000, unsupported: true } }, 6000);
    expect(r.error).toContain("unsupported");
    expect(r.pending["*"]).toMatchObject({ attempts: 1, unsupported: true });
    expect(r.pending["*"]!.retryAt).toBe(5000 + UNSUPPORTED_RETRY_MS);
    expect(classifyReadSync({ persisted: true, remoteReads: {}, pendingReads: r.pending, syncError: "" }).error).toContain("unsupported");
  });
  test("any other failure afterwards forgets the verdict and backs off the usual way", () => {
    const before = all({ unsupported: true, retryAt: 5000 + UNSUPPORTED_RETRY_MS, error: verdict });
    const r = settleReadAction(before, { ...action, done: { ok: false, error: "imsg-read: screen is locked", at: 9000 } }, 9500);
    expect(r.pending["*"]!.unsupported).toBeUndefined();
    expect(r.pending["*"]!.retryAt).toBeGreaterThanOrEqual(5000 + UNSUPPORTED_RETRY_MS); // never earlier than it was
    const gone = settleReadAction(all({ unsupported: true }), { ...action, done: { ok: false, error: "", at: 0 } }, 9500);
    expect(gone.pending["*"]!.unsupported).toBeUndefined();
  });
  test("a fresh click is one new attempt and starts clean", () => {
    const next = queueReadIntent(all({ unsupported: true }), "*", false, "2026-09-01T12:00:00Z");
    expect(next["*"]).toEqual({ unread: false, seen: "2026-09-01T12:00:00Z", attempts: 0, retryAt: 0 });
  });
  test("only a boolean on the bulk key survives the disk; the done record keeps it too", () => {
    expect(parseReadIntents(all({ unsupported: true }))["*"]!.unsupported).toBe(true);
    expect(parseReadIntents(all({ unsupported: "yes" }))["*"]!.unsupported).toBeUndefined();
    expect(parseReadIntents({ [chat]: { unread: false, seen: old, attempts: 1, retryAt: 0, unsupported: true } })[chat]!.unsupported).toBeUndefined();
    expect(parseReadAction({ ...action, done: { ok: false, error: "x", at: 1, unsupported: true } })!.done!.unsupported).toBe(true);
    expect(parseReadAction({ ...action, done: { ok: false, error: "x", at: 1 } })!.done!.unsupported).toBeUndefined();
    expect(parseReadAction({ ...action, done: { ok: false, error: "x", at: 1, unsupported: "yes" } })).toBeNull();
  });
  test("thread mode turns it into fresh, timestamp-bounded per-chat reads and nothing newer", () => {
    const newer = "chat12345";
    const pending = all({ unsupported: true, error: verdict, retryAt: 5000 + UNSUPPORTED_RETRY_MS });
    const expanded = expandFailedMarkAll(pending, {
      [chat]: { unread: 2, oldest: old, latest: old },
      [newer]: { unread: 1, oldest: "2026-09-01T12:00:00Z", latest: "2026-09-01T12:00:00Z" },
    });
    expect(expanded).toEqual({ [chat]: { unread: false, seen: old, attempts: 0, retryAt: 0 } });
  });
  test("mail that arrives after the click retires the verdict instead of being swept up by it", () => {
    const pending = all({ unsupported: true, error: verdict, retryAt: 5000 + UNSUPPORTED_RETRY_MS });
    const arrived = { [chat]: { unread: 1, oldest: "2026-09-01T12:00:00Z", latest: "2026-09-01T12:00:00Z" } };
    expect(reconcileReadIntents(pending, arrived)).toEqual({});
  });
  test("two desktops with their own queues converge on the one snapshot", () => {
    const a = queueReadIntent({}, "*", false, "2026-09-01T11:00:00Z");
    const b = queueReadIntent({}, "*", false, "2026-09-01T11:00:05Z");
    const read = parseReadSnapshot(snapshot(0))!;
    expect(reconcileReadIntents(a, read)).toEqual({});
    expect(reconcileReadIntents(b, read)).toEqual({});
    const stillUnread = parseReadSnapshot(snapshot(1))!;
    expect(Object.keys(reconcileReadIntents(a, stillUnread))).toEqual(["*"]);
  });

  const lines = (f: ReturnType<typeof fixture>) => f.actions();
  const allMode = (f: ReturnType<typeof fixture>) => writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=all\n");

  test("default bulk mode reports it once, never opens a chat, and does not loop", () => {
    const f = fixture(); allMode(f);
    f.put("control.json", { unsupported: true });
    const first = f.run("--mark-read");
    expect(first.error).toContain("unsupported");
    expect(lines(f)).toEqual([["--all"]]);
    const kept = f.state().pendingReads["*"];
    expect(kept).toMatchObject({ unsupported: true, attempts: 1 });
    expect(kept.retryAt).toBeGreaterThan(Date.now() + UNSUPPORTED_RETRY_MS - 60_000);
    for (let i = 0; i < 3; i++) expect(f.run().error).toContain("unsupported");   // the banner stays until it is true no more
    expect(lines(f)).toEqual([["--all"]]);                                        // no retry, no --chat, no wake loop
    // a deliberate second click is exactly one more look
    f.run("--mark-read");
    expect(lines(f)).toEqual([["--all"], ["--all"]]);
    // read some other way (the phone): the verdict retires on its own
    f.put("remote.json", snapshot(0));
    const done = f.run();
    expect(done.error).toBe("");
    expect(f.state().pendingReads["*"]).toBeUndefined();
    expect(lines(f)).toHaveLength(2);
  });
  test("default bulk mode drops it when newer mail arrives, with no chat ever selected", () => {
    const f = fixture(); allMode(f);
    f.put("control.json", { unsupported: true });
    f.run("--mark-read");
    f.put("remote.json", { version: 1, chats: [{ chat, unread: 1, oldest: "2999-01-01T00:00:00Z", latest: "2999-01-01T00:00:00Z" }] });
    expect(f.run().error).toBe("");
    expect(f.state().pendingReads["*"]).toBeUndefined();
    expect(lines(f)).toEqual([["--all"]]);
  });
  test("thread mode falls back to the existing --through retry, once", () => {
    const f = fixture();                                    // push_read=thread
    f.put("control.json", { unsupported: true });
    f.run("--mark-read");
    expect(lines(f)).toEqual([["--all"]]);
    f.run();                                                // expands, runs the bounded per-chat read
    expect(lines(f)).toEqual([["--all"], ["--chat", chat, "--through", old]]);
    const done = f.run();
    expect(done.unread).toBe(0);
    expect(done.error).toBe("");
    expect(f.state().pendingReads).toEqual({});
    expect(lines(f)).toHaveLength(2);
  });
  test("a database that lags the click keeps the intent, retries on the short backoff, and may never need to", () => {
    const f = fixture(); allMode(f);
    f.put("control.json", { lag: true });
    expect(f.run("--mark-read").error).toContain("still unread");
    const kept = f.state().pendingReads["*"];
    expect(kept.unsupported).toBeUndefined();
    expect(kept.retryAt - Date.now()).toBeLessThan(61_000);
    // the write lands: the next snapshot says read, and that alone retires the intent
    f.put("remote.json", snapshot(0));
    f.put("control.json", {});
    expect(f.run().error).toBe("");
    expect(f.state().pendingReads["*"]).toBeUndefined();
    expect(lines(f)).toEqual([["--all"]]);
  });
  test("a lagging database that is still behind on the retry is retried, then acknowledged", () => {
    const f = fixture(); allMode(f);
    f.put("control.json", { lag: true });
    f.run("--mark-read");
    f.put("control.json", {});
    const st = f.state(); st.pendingReads["*"].retryAt = 0; f.save(st);
    f.run();
    expect(lines(f)).toEqual([["--all"], ["--all"]]);
    expect(f.run().unread).toBe(0);
    expect(f.state().pendingReads["*"]).toBeUndefined();
  });
  test("two desktops: the one that loses the race does nothing once the Mac shows the read", () => {
    const a = fixture(), b = fixture();
    allMode(a); allMode(b);
    b.put("control.json", { fail: true });
    b.run("--mark-read");                                   // b clicked too, its push failed and is queued
    a.run("--mark-read");                                   // a's push lands on the (shared) Mac
    b.put("remote.json", JSON.parse(readFileSync(join(a.home, "remote.json"), "utf8")));
    b.put("control.json", {});
    const st = b.state(); st.pendingReads["*"].retryAt = 0; b.save(st);
    expect(b.run().error).toBe("");
    expect(b.state().pendingReads["*"]).toBeUndefined();
    expect(b.actions()).toEqual([["--all"]]);               // no second push from b
  });
});

describe("core data engine P1 regressions", () => {
  test("reconcileReadIntents aggregates re-keyed group aliases from chatAliases", () => {
    const oldGroup = "chat6703";
    const newGroup = "chat2244";
    const chatAliases = { [oldGroup]: newGroup };
    const intent = { [newGroup]: { unread: false, seen: recent, attempts: 1, retryAt: 0 } };
    // Retired group row still has unread=1 while live row has unread=0: keep intent.
    expect(reconcileReadIntents(intent, {
      [oldGroup]: { unread: 1, oldest: old, latest: old, aliases: [] },
      [newGroup]: { unread: 0, oldest: "", latest: recent, aliases: [] },
    }, chatAliases)).toEqual(intent);
    // Once EVERY row in the cluster reports unread=0, retire the intent.
    expect(reconcileReadIntents(intent, {
      [oldGroup]: { unread: 0, oldest: "", latest: old, aliases: [] },
      [newGroup]: { unread: 0, oldest: "", latest: recent, aliases: [] },
    }, chatAliases)).toEqual({});
    // A newer inbound on the retired row cancels a stale read intent.
    expect(reconcileReadIntents({ [newGroup]: { unread: false, seen: old, attempts: 1, retryAt: 0 } }, {
      [oldGroup]: { unread: 1, oldest: recent, latest: recent, aliases: [] },
      [newGroup]: { unread: 0, oldest: "", latest: old, aliases: [] },
    }, chatAliases)).toEqual({});
  });

  test("expandFailedMarkAll clusters re-keyed group rows and omits error/retryAt on passive markers", () => {
    const oldGroup = "chat6703";
    const newGroup = "chat2244";
    const business = "urn:biz:00000000-0000-0000-0000-000000000000";
    const chatAliases = { [oldGroup]: newGroup };
    const all = retryReadIntent(queueReadIntent({}, "*", false, recent)["*"]!, 1000, "imsg-read: Accessibility is not granted");
    const expanded = expandFailedMarkAll({ "*": all }, {
      [oldGroup]: { unread: 1, oldest: old, latest: old, aliases: [] },
      [newGroup]: { unread: 0, oldest: "", latest: recent, aliases: [] },
      [business]: { unread: 1, oldest: old, latest: old, aliases: [] },
    }, false, chatAliases);
    expect(expanded[newGroup]).toEqual({ ...all, seen: recent });
    expect(expanded[oldGroup]).toBeUndefined();
    expect(expanded["*"]).toEqual({ unread: false, seen: recent, attempts: 1, retryAt: 0, chats: [business] });
    expect(expanded["*"]!.error).toBeUndefined();

    // An explicit unread intent on newGroup protects the whole cluster.
    const explicit = { "*": all, [newGroup]: { unread: true, seen: "", attempts: 0, retryAt: 0 } };
    const kept = expandFailedMarkAll(explicit, {
      [oldGroup]: { unread: 1, oldest: old, latest: old, aliases: [] },
      [newGroup]: { unread: 0, oldest: "", latest: recent, aliases: [] },
    }, false, chatAliases);
    expect(kept).toEqual({ [newGroup]: explicit[newGroup] });

    // Newer activity on newGroup skips the cluster even if oldGroup is <= seen.
    const newer = "2026-09-01T12:00:00Z";
    const skipped = expandFailedMarkAll({ "*": all }, {
      [oldGroup]: { unread: 1, oldest: old, latest: old, aliases: [] },
      [newGroup]: { unread: 1, oldest: newer, latest: newer, aliases: [] },
    }, false, chatAliases);
    expect(skipped).toEqual({});
  });

  test("readMarks pruning keeps re-keyed group marks until every row in the cluster is read", () => {
    const f = fixture(0);
    writeFileSync(join(f.home, ".config/blip/bridge.conf"), "push_read=off\n");
    f.run();
    const oldGroup = "chat6703";
    const newGroup = "chat2244";
    f.save({
      ...f.state(),
      readMark: old,
      chatAliases: { [oldGroup]: newGroup },
      readMarks: { [oldGroup]: recent, [newGroup]: recent },
    });
    const shallow = () => {
      const res = spawnSync(process.execPath, [join(import.meta.dir, "collector.ts")], {
        encoding: "utf8", env: { ...process.env, HOME: f.home, XDG_RUNTIME_DIR: f.home }, timeout: 10000,
      });
      expect(res.status).toBe(0);
      return JSON.parse(res.stdout);
    };
    // live row is read, retired row still has unread=1: neither mark may be pruned.
    f.put("remote.json", { version: 1, chats: [
      { chat, unread: 0, oldest: "", latest: old, aliases: [] },
      { chat: oldGroup, unread: 1, oldest: old, latest: old, aliases: [] },
      { chat: newGroup, unread: 0, oldest: "", latest: recent, aliases: [] },
    ] });
    const first = shallow();
    expect(first.unreadCounts[newGroup]).toBeUndefined();
    expect(f.state().readMarks[oldGroup]).toBe(recent);
    expect(f.state().readMarks[newGroup]).toBe(recent);

    // Once both rows report unread=0 and latest <= ts, both marks prune cleanly.
    f.put("remote.json", { version: 1, chats: [
      { chat, unread: 0, oldest: "", latest: old, aliases: [] },
      { chat: oldGroup, unread: 0, oldest: "", latest: old, aliases: [] },
      { chat: newGroup, unread: 0, oldest: "", latest: recent, aliases: [] },
    ] });
    shallow();
    expect(f.state().readMarks[oldGroup]).toBeUndefined();
    expect(f.state().readMarks[newGroup]).toBeUndefined();
  });

  test("classifyReadSync ignores passive scoped '*' markers for errors, locks and pending counts", () => {
    const business = "urn:biz:00000000-0000-0000-0000-000000000000";
    const snap = parseReadSnapshot(snapshot(0))!;
    // Even a legacy passive marker carrying an error leaks neither banner nor notice.
    const passiveOnly = classifyReadSync({
      persisted: true,
      remoteReads: snap,
      pendingReads: {
        "*": { unread: false, seen: old, attempts: 1, retryAt: 5000, error: "imsg-read: Accessibility is not granted", chats: [business] },
      },
      syncError: "",
    });
    expect(passiveOnly).toEqual({ error: "", notice: null });

    // Alongside a real queued intent, pending counts only the active intent.
    const withActive = classifyReadSync({
      persisted: true,
      remoteReads: snap,
      pendingReads: {
        "*": { unread: false, seen: old, attempts: 1, retryAt: 0, chats: [business, "urn:biz:11111111-1111-1111-1111-111111111111"] },
        [chat]: { unread: false, seen: old, attempts: 0, retryAt: 0 },
      },
      syncError: "",
    });
    expect(withActive.error).toBe("");
    expect(withActive.notice).toEqual({
      pending: 1,
      reason: "pending",
      label: "Read sync pending (1)",
      detail: "1 read update is queued and retrying automatically.",
    });
  });

  test("blocking all chats in pendingReads['*'].chats deletes '*' instead of leaving chats: []", () => {
    const business = "urn:biz:00000000-0000-0000-0000-000000000000";
    const f = fixture(0);
    f.run();
    const data = snapshot(0);
    data.chats.push({ chat: business, unread: 1, oldest: old, latest: old });
    f.put("remote.json", data);
    f.save({
      ...f.state(),
      pendingReads: { "*": { unread: false, seen: recent, attempts: 1, retryAt: 0, chats: [business] } },
    });
    writeFileSync(join(f.home, ".config/blip/blocklist.json"), JSON.stringify({ block: [business] }));
    const out = f.run();
    expect(f.state().pendingReads["*"]).toBeUndefined();
    expect(f.actions()).toEqual([]);
    expect(out.error).toBe("");
    expect(out.readSync).toBeUndefined();
  });

  test("mark-as-unread on a (filtered) chat stays local-only and never invokes imsg-read", () => {
    const filtered = "+15551234567(filtered)";
    const f = fixture(0, filtered, "+15551234567");
    f.run();
    const marked = f.run("--mark-unread", filtered);
    expect(marked.error).toBe("");
    expect(marked.unread).toBe(1);
    expect(f.actions()).toEqual([]);
    expect(f.state().pendingReads).toEqual({});
    // Survives the next poll locally, then clears when read.
    expect(f.run().unread).toBe(1);
    expect(f.actions()).toEqual([]);
    expect(f.run("--read", filtered, "--seen", old).unread).toBe(0);
    expect(f.actions()).toEqual([]);
  });
});

describe("conversations Messages keeps in its Spam list", () => {
  const spam = (unread = 1, latest = old) => {
    const data = snapshot(unread, latest) as { version: number; chats: Record<string, unknown>[] };
    data.chats[0]!.spam = true;
    return data;
  };
  test("the snapshot carries spam only when the Mac says so", () => {
    expect(parseReadSnapshot(spam())![chat]!.spam).toBe(true);
    expect("spam" in parseReadSnapshot(snapshot())![chat]!).toBe(false);
    const notTrue = snapshot() as { version: number; chats: Record<string, unknown>[] };
    notTrue.chats[0]!.spam = "yes";
    expect("spam" in parseReadSnapshot(notTrue)![chat]!).toBe(false);
  });
  test("a read is a local mark: nothing is pushed, and the dot stays gone", () => {
    const f = fixture(); f.put("remote.json", spam());
    expect(f.run().unread).toBe(1);
    expect(f.state().unselectable).toEqual([chat]);
    expect(f.run("--read", chat, "--seen", old).unread).toBe(0);
    expect(f.run().unread).toBe(0);
    expect(f.actions()).toEqual([]);
    expect(f.state().pendingReads).toEqual({});
  });
  test("an intent stuck before the Mac said Spam becomes a local mark, and the banner goes", () => {
    const f = fixture(); f.put("control.json", { fail: true });
    expect(f.run("--read", chat, "--seen", old).error).toContain("Accessibility");
    expect(f.state().pendingReads[chat].error).toContain("Accessibility");
    f.put("control.json", {});
    f.put("remote.json", spam());
    const st = f.state(); st.pendingReads[chat].retryAt = 0; f.save(st);
    const out = f.run();
    expect(out.unread).toBe(0);
    expect(out.error ?? "").toBe("");
    expect(out.readSync ?? null).toBeNull();
    expect(f.actions()).toHaveLength(1);
    expect(f.state().pendingReads).toEqual({});
    expect(f.state().readMarks[chat]).toBe(old);
    expect(f.run().unread).toBe(0);
    // A newer message in that conversation is unread again, as anywhere else.
    f.put("control.json", { latest: recent });
    f.put("remote.json", spam(1, recent));
    expect(f.run().unread).toBe(1);
    expect(f.actions()).toHaveLength(1);
  });
  test("a failed mark-all keeps a Spam conversation under the bounded marker, never --chat", () => {
    const other = "+15557654321";
    const remote = parseReadSnapshot({ version: 1, chats: [
      { chat, unread: 1, oldest: old, latest: old, spam: true },
      { chat: other, unread: 1, oldest: old, latest: old },
    ] })!;
    const expanded = expandFailedMarkAll({ "*": { unread: false, seen: recent, attempts: 1, retryAt: 0 } }, remote);
    expect(expanded["*"]!.chats).toEqual([chat]);
    expect(expanded[chat]).toBeUndefined();
    expect(expanded[other]!.seen).toBe(old);
  });
});
