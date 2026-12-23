import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renameGroup } from "./rename-group";

const GROUP = "ce5a593a78af408282d61461ade89135";
function fake(status: number, stderr = "") {
  const calls: any[] = [];
  return { calls, run: ((cmd: string, args: string[], opts: any) => { calls.push({ cmd, args, opts }); return { status, stderr, stdout: "" }; }) as any };
}

test("the name goes to the Mac on stdin and never on the command line", () => {
  const f = fake(0);
  expect(renameGroup({ chat: GROUP, name: "  Trail crew 🥾 " }, f.run)).toEqual({ ok: true, name: "Trail crew 🥾" });
  expect(f.calls[0].args).toEqual(["--rename", GROUP, "--name-stdin"]);
  expect(f.calls[0].opts.input).toBe("Trail crew 🥾");
});
test("an empty name takes the name away", () => {
  const f = fake(0);
  expect(renameGroup({ chat: "chat900000000000000001", name: "" }, f.run)).toEqual({ ok: true, name: "" });
  expect(f.calls[0].opts.input).toBe("");
});
test("only a group, and only one line of plain text", () => {
  const f = fake(0);
  for (const bad of [{ chat: "+15550100001", name: "x" }, { chat: "pat@example.com", name: "x" }, { chat: GROUP },
    { chat: GROUP, name: "two\nlines" }, { chat: GROUP, name: "a\u202eb" }, { chat: GROUP, name: "x".repeat(201) }, null])
    expect(renameGroup(bad, f.run).ok).toBe(false);
  expect(f.calls).toEqual([]);
});
test("a refusal is said in the Mac's words, and an older bridge by what to do", () => {
  const why = "imsg-read: not renamed: Messages did not accept the new name";
  expect(renameGroup({ chat: GROUP, name: "x" }, fake(75, why).run).error).toBe("Messages did not accept the new name");
  expect(renameGroup({ chat: GROUP, name: "x" }, fake(64, "imsg-read: unknown option '--rename'").run).error).toContain("blip-setup");
  expect(renameGroup({ chat: GROUP, name: "x" }, fake(69).run).error).toContain("cannot be reached");
});

const widget = readFileSync(new URL("./BarWidget.qml", import.meta.url), "utf8");
test("a group whose name is taken away goes by its members at once", () => {
  const cut = widget.slice(widget.indexOf("  function renamed(t, name) {"), widget.indexOf("  function finishRename() {"));
  const renamed = new Function(`${cut}; return renamed`)();
  const crew = { chat: "chat900000000000000001", name: "Trail crew", named: true, participants: [{ name: "Ava" }, { handle: "+15550100001" }, { name: "Dev" }] };
  expect(renamed(crew, "Hikers")).toEqual({ name: "Hikers", named: true });
  expect(renamed(crew, "")).toEqual({ name: "Ava, +15550100001 & Dev", named: false });
  expect(renamed({ name: "Trail crew" }, "")).toEqual({ name: "Trail crew", named: false });
});

test("a rename's answer is read whichever comes first, the exit or the end of its output", () => {
  const at = widget.indexOf("id: renameProc"), body = widget.slice(at, widget.indexOf("id: renameUnheard", at));
  const heardCode = /onStreamFinished: \{ (.*) \} \}/.exec(body)![1]!;
  const ranCode = /onRunningChanged: \{([\s\S]*?)\n    \}/.exec(body)![1]!;
  for (const order of ["exit first", "output first", "no output"]) {
    const renameProc = { running: true, heard: false, reply: "" };
    let read: string[] = [], timers = 0;
    const root = { finishRename: () => read.push(renameProc.reply) }, Qt = { callLater: (f: () => void) => f() };
    const output = () => new Function("renameProc", "root", "Qt", "text", heardCode)(renameProc, root, Qt, "answer");
    const exit = () => {
      renameProc.running = false;
      new Function("proc", "root", "Qt", "renameUnheard", `with (proc) {${ranCode}}`)(renameProc, root, Qt, { restart: () => timers++ });
    };
    if (order === "exit first") { exit(); output(); }
    else if (order === "output first") { output(); exit(); }
    else exit();
    expect([order, read, timers]).toEqual([order, order === "no output" ? [] : ["answer"], order === "output first" ? 0 : 1]);
  }
});
