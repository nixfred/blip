import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./bridge/mac/imsg-delete", import.meta.url), "utf8");
const start = source.indexOf('JXA = r"""') + 10;
const script = source.slice(start, source.indexOf('\n"""', start));

/** Messages with one sheet, or none; `pressed` is what was answered. */
function ask(mode: string, sheets: { words: string; buttons: string[] }[]) {
  const pressed: string[] = [];
  const made = sheets.map((s) => ({ staticTexts: { value: () => [s.words] }, buttons: { name: () => s.buttons,
    byName: (n: string) => ({ actions: { byName: () => ({ perform: () => pressed.push(n) }) } }) } }));
  const proc = { windows: () => [{ sheets: () => made }] };
  const data = { alloc: { initWithDataEncoding: () => JSON.stringify({ mode }) } };
  const api = new Function("ObjC", "$", "Application", "delay", script + "; return { run };")(
    { import() {}, unwrap: (v: string) => v }, { NSFileHandle: { fileHandleWithStandardInput: {} }, NSString: data },
    () => ({ processes: { byName: () => proc } }), () => {});
  return { ...JSON.parse(api.run()), pressed };
}
const question = { words: "Delete from all your devices?", buttons: ["Cancel", "Delete"] };
const note = { words: "Deleted messages are moved to Recently Deleted.", buttons: ["OK"] };

test("its own question is answered once, or cancelled when asked to", () => {
  expect(ask("delete", [question])).toEqual({ ok: true, pressed: ["Delete"] });
  expect(ask("cancel", [question])).toEqual({ ok: false, error: "cancelled", pressed: ["Cancel"] });
  expect(ask("delete", [])).toEqual({ ok: false, error: "no-question", pressed: [] });
});
test("any other question is left as it is", () => {
  for (const sheets of [[{ words: "Delete this conversation?", buttons: ["Cancel", "Delete"] }], [{ words: "Delete?", buttons: ["Cancel", "Delete", "Block"] }],
    [question, question], [note]]) expect(ask("delete", sheets)).toEqual({ ok: false, error: "other-question", pressed: [] });
  expect(ask("look", [question])).toEqual({ ok: false, error: "sheet-open", pressed: [] });
});
test("only the note about Recently Deleted gets its OK", () => {
  expect(ask("notice", [note])).toEqual({ ok: true, notice: true, pressed: ["OK"] });
  expect(ask("notice", [{ words: "Update available", buttons: ["OK"] }, question])).toEqual({ ok: true, notice: false, pressed: [] });
});
