import { describe, expect, test } from "bun:test";
import { type ImsgMessage } from "./collector";
import { ofSection, olderThan, parseFilters, parseStdinPayload, runGallery, shapeResults, runSearch } from "./search";

import { bridgeInfo, changeSaved, filterThreads, healthRows, markDue, matches, readStatus, recoveries,
  savedRows, sectionQuery, syncSample } from "./inbox";
import { UNCONFIRMED, canRetryFailedSend, textSendFailure } from "./send-state";
import { withPendingSends } from "./thread";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const message = (fields: Partial<ImsgMessage>): ImsgMessage => ({
  id: 1, chat: "chat123", handle: "+15551234567", name: "Example",
  ts: "2026-09-01T12:00:00Z", text: "yes", from_me: false, service: "iMessage",
  ...fields,
});

describe("search self echoes", () => {
  test("keeps an outgoing group reply and another member's identical reply", () => {
    const rows = [
      message({ id: 1, from_me: true }),
      message({ id: 2, handle: "+15557654321" }),
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const hits = shapeResults(order, "yes", 10);
      expect(hits).toHaveLength(2);
      expect(hits.map(hit => hit.handle).sort()).toEqual(["+15551234567", "+15557654321"]);
    }
  });

  test("attributes a self echo to me regardless of bridge row order", () => {
    const rows = [
      message({ id: 1, chat: "+15551234567", from_me: true }),
      message({ id: 2, chat: "+15551234567" }),
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const hits = shapeResults(order, "yes", 10);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.from_me).toBe(true);
    }
  });

  test("a decoded incoming self echo inherits an empty outgoing row", () => {
    const hits = shapeResults([
      message({ id: 1, chat: "+15551234567", text: "", from_me: true }),
      message({ id: 2, chat: "+15551234567" }),
    ], "yes", 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.from_me).toBe(true);
    expect(hits[0]!.text).toBe("yes");
  });

  test("re-synced incoming copies ahead of the sent row still collapse to one hit from me", () => {
    // The bridge answers newest first: two re-synced copies, the sent row, its echo.
    const hits = shapeResults([
      message({ id: 9, chat: "+15551234567" }),
      message({ id: 8, chat: "+15551234567" }),
      message({ id: 1, chat: "+15551234567", from_me: true }),
      message({ id: 2, chat: "+15551234567" }),
    ], "yes", 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.from_me).toBe(true);
  });

  test("search runner preserves both group hits through shaping and limiting", () => {
    const rows = [message({ id: 1, from_me: true }), message({ id: 2, handle: "+15557654321" })];
    const runner = ((_cmd: string, args: string[], options: { input: string }) => {
      expect(args).not.toContain("yes");
      expect(options.input).toBe("yes");
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as never;
    const result = runSearch("yes", 2, runner);
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(2);
  });
});

describe("thread-scoped search", () => {
  test("passes --chat to imsg search and filters hits to that conversation", () => {
    const rows = [
      message({ id: 1, chat: "+15551234567", text: "meet at 5" }),
      message({ id: 2, chat: "+15559999999", text: "meet at 6" }),
    ];
    let seenArgs: string[] = [];
    const runner = ((_cmd: string, args: string[]) => {
      seenArgs = args;
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as never;
    const result = runSearch(
      "meet",
      10,
      runner,
      [{ chat: "+15551234567", name: "Meetup", handle: "+15551234567" }],
      [],
      "+15551234567",
    );
    expect(seenArgs).toEqual(["--json", "--rich", "search", "--stdin", "--chat", "+15551234567", "20"]);
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.chat).toBe("+15551234567");
    expect(result.results[0]!.kind).toBe("message");
  });

  test("falls back to global search + local chat filter on an older bridge without --chat", () => {
    let calls = 0;
    const rows = [
      message({ id: 1, chat: "+15551234567", text: "hello there" }),
      message({ id: 2, chat: "+15559999999", text: "hello world" }),
    ];
    const runner = ((_cmd: string, args: string[]) => {
      calls++;
      if (args.includes("--chat")) {
        return { status: 2, stdout: "", stderr: "imsg search: error: unrecognized arguments: --chat +15551234567" };
      }
      return { status: 0, stdout: JSON.stringify(rows), stderr: "" };
    }) as never;
    const result = runSearch("hello", 10, runner, [], [], "+15551234567");
    expect(calls).toBe(2);
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.chat).toBe("+15551234567");
  });

  test("parseStdinPayload reads optional chat scope", () => {
    expect(parseStdinPayload(JSON.stringify({ query: "hi", chat: "+15551234567", threads: [] }), true))
      .toEqual({ query: "hi", chat: "+15551234567", threads: [] });
  });
});

describe("finding and keeping a message", () => {
  test("local date bounds, sender names and attachments combine on stdin", () => {
    const input = 'from:"Test Person" on:2026-12-19 has:photo details';
    const parsed = parseFilters(input);
    expect(parsed.query).toBe("details");
    expect(parsed.filters).toEqual({sender:"Test Person", since:Date.UTC(2026,11,19), until:Date.UTC(2026,11,20), has:"photo"});
    expect(parseFilters("from:me before:2026-10-01 after:2026-09-01").filters)
      .toEqual({sender:"me", until:Date.UTC(2026,9,1), since:Date.UTC(2026,8,2)});
    expect(parseFilters("on:2026-02-30").error).not.toBe("");
    const calls: any[] = [];
    const runner = ((_cmd:string,args:string[],opts:any) => {
      calls.push({args, input:JSON.parse(opts.input)});
      return {status:0, stdout:JSON.stringify([message({text:"", guid:"A", attachments:[
        {name:"photo.jpg",mime:"image/jpeg",bytes:128}, {name:"note.txt",mime:"text/plain",bytes:64},
      ]})])};
    }) as never;
    const out = runSearch(input, 8, runner, [], [], "chat123");
    expect(calls[0].args).toContain("--filters");
    expect(calls[0].args.join(" ")).not.toMatch(/details|Test Person|photo/);
    expect(calls[0].input).toEqual({query:parsed.query, ...parsed.filters});
    expect(out.results[0]?.attachments?.map(a => a.name)).toEqual(["photo.jpg"]);
  });

  test("IDs survive repeated text, context is scoped, chronological and not truncated", () => {
    const long = "duplicate ".repeat(25);
    const runner = ((_cmd:string,args:string[],opts:any) => {
      expect(JSON.parse(opts.input)).toEqual({query:"",around:"matched"});
      expect(args).not.toContain("matched");
      const data = [message({guid:"older",text:long,handle:"sender@example.invalid"}), message({id:2,guid:"matched",text:long,from_me:true}),
        message({id:3,chat:"chat456",guid:"elsewhere",text:long})];
      return {status:0,stdout:JSON.stringify(data)};
    }) as never;
    const out = runSearch("", 3, runner, [], [], "chat123", "matched");
    expect(out.results.map(m => m.guid)).toEqual(["older","matched"]);
    expect(out.results[1]?.text).toBe(long.trim());
    const echo = [message({id:4,guid:"echo",self_chat:true}), message({id:5,guid:"out",from_me:true,self_chat:true})];
    expect(shapeResults(echo, "", 3, "out").map(m => m.guid)).toEqual(["out"]);
    expect(matches([{kind:"conversation"}, ...out.results], 0, 1)).toBe(1);
    expect(matches(out.results, 1, -1)).toBe(0);
    expect(matches(out.results, 0, -1)).toBe(-1);
    expect(runSearch("", 5, runner, [], [], "", "matched").ok).toBe(false);
  });

  test("saved items and reminders share identity, clear independently, never persist private fields", () => {
    const row = {guid:"fixture-01", starred:true, text:"secret", chat:"private", name:"contact", link:"https://example.org"};
    const base = savedRows([row, row, null, {guid:"bad id",starred:true}]);
    expect(base).toEqual([{guid:"fixture-01", starred:true, due:0, notified:false}]);
    const timed = changeSaved(base,row.guid,"hour",10);
    expect(markDue(timed, 3600009)[0]!.notified).toBe(false);
    const due = markDue(timed, 3600010);
    expect(due[0]!.notified).toBe(true);
    expect(markDue(due,3600011)[0]).toBe(due[0]);
    const unstarred = changeSaved(due,row.guid,"star",20);
    expect(parseFilters("is:saved",unstarred).filters.ids).toEqual([]);
    expect(parseFilters("is:reminder",unstarred).filters.ids).toEqual([row.guid]);
    expect(changeSaved(unstarred,row.guid,"clear",20)).toEqual([]);
    expect(changeSaved(due,row.guid,"day",30)[0]?.due).toBe(86400030);
    expect(sectionQuery("Photos","")).toBe("has:photo");
    expect(sectionQuery("Files","")).toBe("has:file");
    expect(sectionQuery("Links","")).toBe("has:link");
    expect(filterThreads([{unread:0},{unread:2}], true)).toEqual([{unread:2}]);
  });

  test("private saved store survives a restart with only the four allowed fields", () => {
    const home = mkdtempSync(join(tmpdir(),"blip-saved-"));
    const exec = (action:string) => Bun.spawnSync([process.execPath,"search.ts","--saved"],{
      env:{...process.env,HOME:home}, stdin:Buffer.from(JSON.stringify({action,guid:"fixture-02",text:"private"})),
    });
    expect(exec("star").exitCode).toBe(0);
    const path = join(home,".local/state/blip/saved.json");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path,"utf8"))).toEqual([{guid:"fixture-02",starred:true,due:0,notified:false}]);
    expect(JSON.parse(exec("tick").stdout.toString()).rows[0].starred).toBe(true);
    expect(JSON.parse(exec("star").stdout.toString()).rows.length).toBe(0);
  });
});

describe("service interruptions", () => {
  test("sleep, multiple failed polls, wake and later polling keep the first outage and last good sync", () => {
    const start = {last:0,elapsed:0,interrupted:0,recovery:0};
    const good = syncSample(start,100,200,true);
    const asleep = syncSample(good,300,500,false);
    const offline = syncSample(asleep,800,1200,false);
    expect(offline).toEqual({last:200,elapsed:400,interrupted:300,recovery:0});
    const wake = syncSample(offline,2000,2300,true);
    expect(wake).toEqual({last:2300,elapsed:300,interrupted:0,recovery:2000});
    expect(syncSample(wake,2500,2510,true).recovery).toBe(2000);
    expect(syncSample(wake,2500,2400,true).elapsed).toBe(0);
  });

  test("unsupported, upgraded and missing tools and denied permissions are safe to report", () => {
    const raw = {version:1,gui:true,mac:"27.3",protocol:2,tools:true,digest:"0123456789abcdef"};
    expect(bridgeInfo(null).session).toBe("Unavailable");
    expect(bridgeInfo({version:1,gui:true}).compatibility).toBe("Update needed");
    expect(bridgeInfo({...raw,tools:false}).compatibility).toBe("Reinstall needed");
    expect(bridgeInfo({...raw,gui:false}).session).toBe("Signed out");
    expect(bridgeInfo(raw).compatibility).toBe("Compatible");
    // the app's own version number says nothing about the Mac: only the tools themselves are compared
    expect(bridgeInfo(raw,"0123456789abcdef")).toMatchObject({compatibility:"Up to date",stale:false});
    expect(bridgeInfo(raw,"fedcba9876543210")).toMatchObject({compatibility:"Don't match app",stale:true});
    expect(bridgeInfo({...raw,digest:undefined},"0123456789abcdef").stale).toBe(true);   // tools from before the digest
    expect(bridgeInfo(raw).stale).toBe(false);
    expect(bridgeInfo(null,"0123456789abcdef").stale).toBe(false);   // a Mac that did not answer is not an old one
    const report = JSON.stringify(healthRows("3.2.0",bridgeInfo({...raw,mac:"private",extra:"private"}),
      true,true,false,{last:10,elapsed:5,interrupted:0,recovery:0},readStatus(null,"Accessibility denied: private"),30,1));
    expect(report).not.toContain("private");
    expect(report).toContain("Check permissions");
    expect(report).toContain("Polling");
    expect(readStatus(null,"unsupported: no Mark All").reason).toBe("unsupported");
  });

  test("losing SSH after dispatch never requeues, a later matching Mac row settles only that attempt", () => {
    const failure = textSendFailure(69,0,"lost SSH");
    expect(failure.restore).toBe(false);
    const sent = {chat:"chat123",localId:"one",ts:"2026-12-19T01:00:00Z",text:"test",failed:true,failureReason:failure.reason};
    const other = {...sent,localId:"two",chat:"chat456"};
    const saved = recoveries([other],[],[sent],UNCONFIRMED);
    expect(saved).toEqual([other,sent]);
    expect(canRetryFailedSend(sent)).toBe(false);
    const late = {guid:"new",ts:"2026-12-19T01:00:02Z",text:sent.text,from_me:true} as any;
    const settled = withPendingSends([late],[sent],"2026-12-19");
    expect(settled.pending).toEqual([]);
    expect(recoveries(saved,[sent],settled.pending,UNCONFIRMED)).toEqual([other]);
    expect(recoveries(saved,[],[sent],UNCONFIRMED)).toEqual(saved);
  });
});

describe("a gallery section, a page at a time", () => {
  const row = (id: number, ts: string, ...files: [string, string | null][]) => ({ id, guid: "g" + id, chat: "chat123", handle: "+15550100011", name: "Jamie",
    text: "", ts, from_me: false, service: "iMessage", attachments: files.map(([name, mime], i) => ({ id: `${id}${i}`, name, mime, bytes: 10 })) }) as never;
  const answer = (rows: unknown[], calls: { args: string[]; input: any }[] = []) => ((_c: string, args: string[], o: { input: string }) => {
    calls.push({ args, input: JSON.parse(o.input) });
    return { status: 0, stdout: JSON.stringify(rows) };
  }) as never;

  test("photos are pictures and videos, files are the rest, and a message of both is in both", () => {
    const rows = [row(3, "2026-12-03T10:00:00Z", ["a.jpg", "image/jpeg"], ["b.pdf", "application/pdf"]),
      row(2, "2026-12-02T10:00:00Z", ["c.mov", "video/quicktime"]), row(1, "2026-12-01T10:00:00Z", ["d", null])];
    const names = (s: string) => runGallery(s, "chat123", 0, 120, answer(rows), []).results.map((h) => h.attachments!.map((a) => a.name).join());
    expect(names("Photos")).toEqual(["a.jpg", "c.mov"]);
    expect(names("Files")).toEqual(["b.pdf", "d"]);
    const sticker = [{ guid: "s", attachments: [{ id: "1", name: "s.heic", mime: "image/heic", bytes: 1, sticker: {} }] }] as never;
    expect(ofSection("Photos", sticker)).toEqual([]);
  });

  test("it asks for that conversation alone, up to where the last page ended", () => {
    const calls: { args: string[]; input: any }[] = [];
    runGallery("Photos", "chat123", 0, 120, answer([], calls), []);
    runGallery("Links", "chat123", 5000, 120, answer([], calls), []);
    expect(calls[0]!.args.slice(-3)).toEqual(["--chat", "chat123", "120"]);
    expect(calls[0]!.input).toEqual({ query: "", has: "attachment" });
    expect(calls[1]!.input).toEqual({ query: "", has: "link", until: 5000 });
    expect(runGallery("Photos", "", 0, 120, answer([], calls), []).ok).toBe(false);
    expect(runGallery("Saved", "chat123", 0, 120, answer([], calls), []).ok).toBe(false);
    expect(calls.length).toBe(2);
  });

  test("page after page reaches every message once or more, and ends, however many share a second", () => {
    // as many as a page holds share one second, among others
    const all = Array.from({ length: 100 }, (_, i) => ({ id: 100 - i, at: Date.parse("2026-12-01T00:00:00Z") + (i < 30 ? 90_000 - i * 1000 : i < 40 ? 50_400 : 40_000 - i * 300) }));
    const mac = ((_c: string, _a: string[], o: { input: string }) => {
      const { until } = JSON.parse(o.input);
      const rows = all.filter((m) => !until || m.at < until).slice(0, 10);
      return { status: 0, stdout: JSON.stringify(rows.map((m) => row(m.id, new Date(m.at).toISOString().slice(0, 19) + "Z", ["p.jpg", "image/jpeg"]))) };
    }) as never;
    const seen = new Set<string>();
    let until = 0, calls = 0;
    do {
      const page = runGallery("Photos", "chat123", until, 10, mac, []);
      page.results.forEach((h) => seen.add(h.guid!));
      expect(until === 0 || page.older! < until).toBe(true);
      until = page.older!;
    } while (until && ++calls < 100);
    expect(calls).toBeLessThan(40);
    expect(seen.size).toBe(100);
  });

  test("the end is an empty page, or a short one that gives nothing older", () => {
    expect(olderThan([], 9000, 10)).toBe(0);
    const one = [row(1, "1970-01-01T00:00:08Z")];
    expect(olderThan(one, 0, 10)).toBe(9000);
    expect(olderThan(one, 9000, 10)).toBe(0);
    expect(olderThan(one, 9000, 1)).toBe(8000);
  });
});
