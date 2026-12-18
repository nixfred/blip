#!/usr/bin/env python3
"""Execute shipped JXA guards in Node with a synthetic accessibility tree."""
import json
import subprocess
import unittest
from pathlib import Path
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
const se={processes:{byName:()=>proc},keyCode:()=>{pressed++;field.text="";}};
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

    def test_conversation_window_skips_a_dialog_in_front(self):
        """After the 27.3 update a sign-in dialog was windows[0]; the transcript is the SceneWindow."""
        import importlib.machinery, importlib.util, re
        loader = importlib.machinery.SourceFileLoader("imsg_react_jxa", str(Path(__file__).with_name("imsg-react")))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        react = importlib.util.module_from_spec(spec); loader.exec_module(react)
        for source, name in ((react.JXA, "win"), (tool.JXA, "conversationWindow")):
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

if __name__ == "__main__":
    unittest.main()
