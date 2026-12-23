import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./bridge/mac/imsg-edit", import.meta.url), "utf8");
const start = source.indexOf('JXA = r"""') + 10;
const script = source.slice(start, source.indexOf('\n"""', start));

/** Messages with the bubble open for editing; `keys` is what reached its process. */
function scene(o: { opens?: string | null; id?: string; takes?: boolean; saves?: boolean } = {}) {
  let value = o.opens === undefined ? "old words" : o.opens, open = value !== null;
  const keys: number[] = [];
  const make = (id: string, get: () => string, set: (v: string) => void) => {
    const f: any = { attributes: { byName: (n: string) => ({ value: () => n === "AXRole" ? "AXTextField" : n === "AXIdentifier" ? id : null }) } };
    Object.defineProperty(f, "value", { get: () => get, set });
    return f;
  };
  const field = make(o.id ?? "", () => value ?? "", (v) => { if (o.takes !== false) value = v; });
  const draft = make("messageBodyField", () => "a draft", () => { throw new Error("the draft was written to"); });
  const proc = { attributes: { byName: () => ({ value: () => open ? field : draft }) } };
  const $ = { CGEventCreateKeyboardEvent: (_: any, code: number, down: boolean) => ({ code, down }), CGEventSetFlags() {},
    CGEventPostToPid: (_: number, k: any) => { if (!k.down) return; keys.push(k.code); if (k.code === 53 || (k.code === 36 && o.saves !== false)) open = false; } };
  const api = new Function("ObjC", "$", "Application", "delay", script + "; return { edit };")(
    { import() {} }, $, () => ({ processes: { byName: () => proc } }), () => {});
  return { run: () => api.edit({ old: "old words", text: "new\nwords", polls: 2 }), keys, value: () => value };
}

test("the new words go into the message's own field, and Return saves them once", () => {
  const s = scene();
  expect(s.run()).toEqual({ ok: true });
  expect([s.value(), s.keys]).toEqual(["new\nwords", [36]]);
});
test("nothing is typed into the draft when the message did not open", () => {
  for (const o of [{ opens: null }, { id: "messageBodyField" }]) {
    const s = scene(o);
    expect(s.run().error).toBe("no-editor");
    expect(s.keys).toEqual([]);
  }
});
test("another message, or words that did not arrive, are given up with Escape", () => {
  const other = scene({ opens: "other words" });
  expect(other.run().error).toBe("editor-elsewhere");
  expect([other.value(), other.keys]).toEqual(["other words", [53]]);
  const deaf = scene({ takes: false });
  expect(deaf.run().error).toBe("fill-failed");
  expect(deaf.keys).toEqual([53]);
  const stuck = scene({ saves: false });
  expect(stuck.run().error).toBe("unsaved");
  expect(stuck.keys).toEqual([36, 53]);
});
