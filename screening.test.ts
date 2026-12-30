import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { setScreening } from "./screening";
import * as Settings from "./settings";

function fake(status: number | null, stderr = "") {
  const calls: any[] = [];
  return { calls, run: ((cmd: string, args: string[]) => { calls.push([cmd.split("/").pop(), ...args]); return { status, stderr, stdout: "" }; }) as any };
}

test("on and off go to the Mac's own switch, and nothing else does", () => {
  for (const want of ["on", "off"]) {
    const f = fake(0);
    expect(setScreening(want, f.run)).toEqual({ ok: true });
    expect(f.calls).toEqual([["imsg-read", "--screening", want]]);
  }
  const f = fake(0);
  for (const bad of [undefined, "", "ON", "maybe", true]) expect(setScreening(bad, f.run).ok).toBe(false);
  expect(f.calls).toEqual([]);
});
test("a refusal is said in words, the Mac's own when it has some", () => {
  const say = (status: number | null, stderr = "") => setScreening("on", fake(status, stderr).run).error;
  expect(say(75, "imsg-read: not changed: Messages did not take the click\n")).toBe("Not changed on the Mac: Messages did not take the click");
  expect(say(77, "imsg-read: the Mac's screen is locked, so System Events can reach no window")).toContain("screen is locked");
  expect(say(64, "imsg-read: unknown option '--screening'")).toContain("run blip-setup");
  for (const gone of [69, 255]) expect(say(gone)).toBe("The Mac cannot be reached");
  expect(say(null)).toBe("Not changed on the Mac: Messages did not answer");
});

// BarWidget's own functions, over a stand-in for the widget
const widget = readFileSync(new URL("./BarWidget.qml", import.meta.url), "utf8");
function cut(name: string, end: string) {
  const at = widget.indexOf(`  function ${name}(`);
  return widget.slice(at, widget.indexOf(end, at) + end.length);
}
function bar(over: Record<string, unknown> = {}) {
  const reads: unknown[][] = [];
  const root: any = { confText: "", confPending: {}, confError: "", keptOut: "", leader: true, macScreening: "off", screeningAsked: "",
    refresh: (...a: unknown[]) => reads.push(a), ...over };
  const settingsProc = { busy: false }, screeningProc: any = { reply: "", sent: "", running: false };
  const made = new Function("root", "settingsProc", "screeningProc", "Settings",
    `${cut("confRead", "\n  }\n")}${cut("setMacScreening", "\n  }\n")}${cut("sendScreening", "\n  }\n")}${cut("screeningDone", "\n  }\n")}${cut("noteScreening", "\n  }\n")}; return { confRead, setMacScreening, screeningDone, noteScreening }`)(root, settingsProc, screeningProc, Settings);
  return { root, reads, screeningProc, ...made };
}

test("the list is read again as soon as who is kept out changes, and for nothing else", () => {
  const b = bar();
  b.confRead("notify=all\n");                        // Blip is starting: it reads the list anyway
  expect(b.reads).toEqual([]);
  b.confRead("notify=all\nhide_unknown=on\n");
  expect(b.reads).toEqual([[true, false]]);           // a full one: the short one keeps the rows it had
  b.confRead("notify=allowed\nhide_unknown=yes # the same\n");
  expect(b.reads).toHaveLength(1);
  b.confRead("hide_unknown=on\nhide_spam=on\n");
  expect(b.reads).toHaveLength(2);
  b.confRead("");
  expect(b.reads).toHaveLength(3);
  const other = bar({ leader: false });               // the bar of another display does not poll
  other.confRead(""); other.confRead("hide_spam=on\n");
  expect(other.reads).toEqual([]);
});
test("the Mac's switch is asked for once, shown as the Mac answers, and the lists follow", () => {
  const b = bar();
  b.setMacScreening("on");
  expect([b.root.screeningAsked, b.screeningProc.running, b.root.macScreening]).toEqual(["on", true, "off"]);
  expect(b.screeningProc.sent).toBe("on");
  b.screeningProc.reply = '{"ok":true}';
  b.screeningDone(); b.screeningDone();               // the exit and the end of the output
  expect([b.root.screeningAsked, b.root.macScreening, b.root.confError]).toEqual(["", "on", ""]);
  expect(b.reads).toEqual([[true, false]]);

  b.setMacScreening("on");                            // so already: the Mac is left alone
  expect([b.root.screeningAsked, b.screeningProc.sent]).toEqual(["", ""]);

  const no = bar();
  no.setMacScreening("on");
  no.screeningProc.reply = '{"ok":false,"error":"The Mac cannot be reached"}';
  no.screeningDone();
  expect([no.root.screeningAsked, no.root.macScreening, no.root.confError]).toEqual(["", "off", "The Mac cannot be reached"]);

  const unknown = bar({ macScreening: "" });          // the Mac did not say how it stands: nothing to turn
  unknown.setMacScreening("on");
  expect([unknown.root.screeningAsked, unknown.screeningProc.running]).toEqual(["", false]);
});
test("the switch turned on the Mac itself brings the lists along, once", () => {
  const b = bar({ macScreening: "" });
  const poll = (macScreening?: boolean, deep = false, ok = true) => { b.noteScreening({ ok, deep, macScreening }); return [b.root.macScreening, b.reads.length]; };
  expect(poll(false)).toEqual(["off", 0]);            // the first answer is not a change
  expect(poll(false)).toEqual(["off", 0]);
  expect(poll(true)).toEqual(["on", 1]);
  expect(b.reads[0]).toEqual([true, false]);
  expect(poll(true)).toEqual(["on", 1]);
  expect(poll(false, true)).toEqual(["off", 1]);      // this answer has the whole list in it
  expect(poll(undefined)).toEqual(["", 1]);           // an older bridge, or a poll that failed
  expect(poll(true, false, false)).toEqual(["", 1]);
  expect(poll(true)).toEqual(["on", 1]);
});
test("a change of mind goes to the Mac after the one before, and only when it still makes a difference", () => {
  const b = bar();
  b.setMacScreening("on");
  b.setMacScreening("off");
  expect([b.root.screeningAsked, b.screeningProc.sent]).toEqual(["off", "on"]);      // shown at once, sent later
  b.screeningProc.reply = '{"ok":true}';
  b.screeningDone();
  expect([b.root.macScreening, b.screeningProc.sent, b.screeningProc.reply]).toEqual(["on", "off", ""]);
  expect(b.reads).toEqual([]);                                                       // the lists are read once, at the end
  b.screeningProc.reply = '{"ok":true}';
  b.screeningDone();
  expect([b.root.macScreening, b.root.screeningAsked, b.screeningProc.sent]).toEqual(["off", "", ""]);
  expect(b.reads).toEqual([[true, false]]);

  const back = bar();
  for (const v of ["on", "off", "on"]) back.setMacScreening(v);
  back.screeningProc.reply = '{"ok":true}';
  back.screeningDone();
  expect([back.root.macScreening, back.root.screeningAsked, back.screeningProc.sent]).toEqual(["on", "", ""]);

  const no = bar();                                                                  // refused: nothing more is tried
  no.setMacScreening("on"); no.setMacScreening("off");
  no.screeningProc.reply = '{"ok":false,"error":"The Mac cannot be reached"}';
  no.screeningDone();
  expect([no.root.macScreening, no.root.screeningAsked, no.screeningProc.sent]).toEqual(["off", "", ""]);
});
