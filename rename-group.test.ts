import { expect, test } from "bun:test";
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
