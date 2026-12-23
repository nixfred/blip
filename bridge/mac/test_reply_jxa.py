#!/usr/bin/env python3
"""Execute shipped JXA guards in Node with a synthetic accessibility tree."""
import subprocess
import unittest
from test_reply import tool

class GuardTests(unittest.TestCase):
    def test_recipient_sheet_and_reply_subtree_are_rechecked_before_return(self):
        script = tool.JXA[:tool.JXA.index('function run(')]
        harness = r"""
let scenario="", filled=false, pressed=0;
const ObjC={import(){}}, REACTED_SOURCE="^$";
const field={value(v){if(arguments.length){filled=true; this.text=v;}return this.text||"";},
 attributes:{byName:n=>({value:()=>n==="AXIdentifier"?"messageBodyField":"Reply"})}};
Object.defineProperty(field,"value",{get:()=>()=>field.text||"",set:v=>{filled=true;field.text=v;}});
const transcript={description:()=>"Reply transcript",path:"window.reply"};
const target={description:()=>"Me, target, 09:15",path:"window.reply.message"};
const win={sheets:{get length(){return scenario==="sheet"?1:0}},
 name:()=>scenario==="recipient"&&filled?"Other":"Synthetic",
 entireContents:()=>[transcript,target]};
const proc={windows:[win],frontmost:()=>true,attributes:{byName:()=>({value:()=>field})}};
const se={processes:{byName:()=>proc}};
const typed=()=>{pressed++;field.text="";};
const $ = {CGEventCreateKeyboardEvent: (_, code, down) => ({code, down}), CGEventSetFlags() {}, CGEventPostToPid(_, key) { if (key.down) typed(key.code); }};
const Application=()=>se, Automation={getDisplayString:e=>e.path};
function delay(){}
"""
        checks = r"""
for (scenario of ["valid","sheet","recipient","outside"]) {
 filled=false; pressed=0; field.text="";target.path=scenario==="outside"?"window.main.message":"window.reply.message";
 const r=send({polls:1,body:"synthetic reply",chatNames:["Synthetic"],text:"target",hhmm:"09:15"});
 if(pressed !== (scenario==="valid"?1:0)) throw Error(scenario+" pressed "+pressed);
}
console.log("ok");
"""
        # proc and se come from Application in the shipping script.
        harness = harness.replace('const proc=', 'const fakeProc=').replace('const se=', 'const fakeSe=').replace('()=>proc}', '()=>fakeProc}').replace('()=>se, Automation','()=>fakeSe, Automation')
        result = subprocess.run(["node", "-e", harness + script + checks], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_reply_requires_focus_in_the_verified_window(self):
        script = tool.JXA[:tool.JXA.index("function run(")]
        harness = r"""
const ObjC = {import(){}}, Automation = {getDisplayString: e => e.path};
let scenario, active, writes, returns;
function editor(path) {
  return {
    path, text: "",
    attributes: {byName: name => ({value: () => {
      if (name === "AXFocused") return active.path === path;
      if (name === "AXIdentifier") return "messageBodyField";
      if (name === "AXPlaceholderValue") return "Reply";
    }})},
    get value() { return () => this.text; },
    set value(text) { writes++; this.text = text; }
  };
}
const here = editor("scene.textFields.at(0)"), other = editor("first.textFields.at(0)");
const transcript = {path: "scene.reply", description: () => "Reply transcript"};
const target = {path: "scene.reply.message", description: () => "Me, target, 09:15"};
const first = {
  name: () => "Other", sheets: [], entireContents: () => [other],
  attributes: {byName: () => ({value: () => { throw Error("unavailable"); }})}
};
const scene = {
  name: () => "Synthetic", sheets: [], entireContents: () => [transcript, target, here],
  attributes: {byName: () => ({value: () => "SceneWindow"})}
};
const windows = Object.assign(() => [first, scene], [first, scene]);
const fake = {windows, frontmost: () => true, attributes: {byName: () => ({value: () => active})}};
const Application = () => ({
  processes: {byName: () => fake}
});
const typed = code => { if (code === 36) { returns++; active.text = ""; } };
const $ = {CGEventCreateKeyboardEvent: (_, code, down) => ({code, down}), CGEventSetFlags() {}, CGEventPostToPid(_, key) { if (key.down) typed(key.code); }};
function delay() {
  if (scenario === "moved" && writes) active = other;
}
"""
        checks = r"""
active = other;
here.text = "draft";
if (composer().length !== here.text.length) throw Error("missed a draft in the selected window");
for (scenario of ["elsewhere", "moved", "valid"]) {
  writes = returns = 0;
  active = scenario === "elsewhere" ? other : here;
  here.text = "";
  other.text = scenario === "moved" ? "synthetic reply" : "";
  const r = send({polls: 1, body: "synthetic reply", chatNames: ["Synthetic"], text: "target", hhmm: "09:15"});
  if (scenario === "elsewhere" && writes) throw Error("edited a different window");
  if (scenario === "moved" && (r.error !== "focus-moved" || here.text || other.text !== "synthetic reply"))
    throw Error("lost focus or cleared someone else's draft");
  if (r.ok !== (scenario === "valid") || returns !== (scenario === "valid" ? 1 : 0))
    throw Error(scenario + " pressed Return " + returns + " times");
}
"""
        result = subprocess.run(["node"], input=harness + script + checks, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_conversation_window_skips_a_dialog_in_front(self):
        """After the 27.3 update a sign-in dialog was windows[0]; the transcript is the SceneWindow."""
        for source, name in ((tool.rx.JXA, "win"), (tool.JXA, "conversationWindow")):
            start = source.index("function %s() {" % name)
            helper = source[start:source.index("\n}\n", start) + 3]
            checks = r"""
function safe(f, d) { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } }
const w = (label, id) => ({label, attributes: {byName: () => ({value: () => id})}});
let list;
const proc = {get windows() { const f = () => list; Object.assign(f, list); return f; }};
const cases = [
  [[w("dialog", ""), w("scene", "SceneWindow")], "scene"],
  [[w("scene", "SceneWindow")], "scene"],
  [[w("first", ""), w("second", "")], "first"],
  [[w("a", "SceneWindow"), w("b", "SceneWindow")], "a"],
];
for (const [ws, want] of cases) {
  list = ws;
  const got = NAME().label;
  if (got !== want) throw Error(JSON.stringify(ws.map(x => x.label)) + " gave " + got);
}
console.log("ok");
""".replace("NAME", name)
            result = subprocess.run(["node", "-e", helper + checks], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, name + ": " + result.stderr)

    def test_view_names_strips_includes_picture_when_picture_target(self):
        script = tool.JXA[:tool.JXA.index("function run(")]
        harness = r"""
let pressed = 0;
const ObjC = {import(){}};
const field = {
  text: "",
  attributes: {byName: n => ({value: () => n === "AXIdentifier" ? "messageBodyField" : "Reply"})},
  get value() { return () => this.text; },
  set value(v) { this.text = v; }
};
const transcript = {description: () => "Reply transcript", path: "window.reply"};
const target = {desc: "", description() { return this.desc; }, path: "window.reply.message"};
const win = {sheets: [], name: () => "Synthetic", entireContents: () => [transcript, target]};
const fakeProc = {windows: [win], frontmost: () => true, attributes: {byName: () => ({value: () => field})}};
const fakeSe = {processes: {byName: () => fakeProc}};
const typed = () => { pressed++; field.text = ""; };
const $ = {CGEventCreateKeyboardEvent: (_, code, down) => ({code, down}), CGEventSetFlags() {}, CGEventPostToPid(_, key) { if (key.down) typed(key.code); }};
const Application = () => fakeSe, Automation = {getDisplayString: e => e.path};
function delay() {}
"""
        checks = r"""
const cases = [
  ["Me, Includes picture, my caption, 09:15", "my caption", true, true],
  ["Me, my caption, Includes picture, 09:15", "my caption", true, true],
  ["Me, my caption, Includes picture, Ann loved this, 09:15", "my caption", true, true],
  ["Me, Includes picture, 09:15", "Includes picture", true, true],
  ["Me, Includes picture, my caption, 09:15", "my caption", false, false],
  ["Me, Includes picture, other caption, 09:15", "my caption", true, false],
];
for (const [desc, text, picture, wantOk] of cases) {
  pressed = 0;
  field.text = "";
  target.desc = desc;
  const r = send({polls: 1, body: "synthetic reply", chatNames: ["Synthetic"], text, hhmm: "09:15", picture});
  if (r.ok !== wantOk || pressed !== (wantOk ? 1 : 0)) {
    throw Error(JSON.stringify({desc, text, picture, wantOk, got: r, pressed}));
  }
}
console.log("ok");
"""
        result = subprocess.run(["node", "-e", harness + script + checks], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

if __name__ == "__main__":
    unittest.main()
