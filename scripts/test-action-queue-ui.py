#!/usr/bin/env python3
"""The shipping ActionQueue with a stand-in for the process: what it runs, in what order, and what a refusal leaves."""
import os, shutil, subprocess, tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
IO = {
    "qmldir": "module Quickshell.Io\nProcess 1.0 Process.qml\nStdioCollector 1.0 StdioCollector.qml\n",
    "StdioCollector.qml": "import QtQuick\nQtObject { property string text: ''; signal streamFinished() }\n",
    "Process.qml": """import QtQuick
QtObject {
  property var command: []
  property bool running: false
  property bool stdinEnabled: false
  property QtObject stderr
  property string wrote: ""
  signal exited(int code, int status)
  function write(s) { wrote += s }
}
""",
}
CASE = r'''import QtQuick
import QtTest
Item {
  id: root; width: 100; height: 100
  property var said: []
  ActionQueue {
    id: queue
    binDir: "/bin"
    onLanded: a => root.said = root.said.concat(["did " + a.kind + a.guid])
    onRefused: a => root.said = root.said.concat(["no " + a.kind + a.guid + ": " + a.reason])
  }
  TestCase {
    name: "BlipActionQueue"; when: windowShown
    property var proc
    function init() {
      for (var i = 0; i < queue.resources.length; i++) if (queue.resources[i].command !== undefined) proc = queue.resources[i]
      verify(proc); queue.acts = []; root.said = []
    }
    function ran() { return proc.command.join(" ") }
    function exit(code, err) {
      var words = proc.wrote; proc.wrote = ""
      if (err !== undefined) { proc.stderr.text = err; proc.stderr.streamFinished() }
      proc.running = false; proc.exited(code, 0)
      if (err === undefined) { proc.stderr.text = ""; proc.stderr.streamFinished() }
      wait(20)
      return words
    }
    function job(kind, guid, more) { return Object.assign({ kind: kind, chat: "+15550100001", guid: guid }, more || {}) }
    function test_one_at_a_time_and_none_refused_for_being_busy() {
      queue.add(job("delete", "A")); queue.add(job("edit", "B", { text: "new words" })); queue.add(job("tapback", "C", { want: "love", base: "" }))
      compare(ran(), "/bin/imsg-delete --guid A --yes")
      compare(queue.acts.map(function(a) { return a.state }), ["running", "waiting", "waiting"])
      exit(0, "")
      compare(ran(), "/bin/imsg-edit --guid B --yes --text-stdin --text-stdin-bytes 9")
      compare(exit(0, ""), "new words")                  // on stdin, never argv
      compare(ran(), "/bin/imsg-react --guid C love --yes")
      exit(0, "")
      compare(root.said, ["did deleteA", "did editB", "did tapbackC"])
      verify(!proc.running)
    }
    function test_taking_a_tapback_off() {
      queue.add(job("tapback", "C", { want: "", base: "love" }))
      compare(ran(), "/bin/imsg-react --guid C love --remove --yes")
      exit(0, "")
    }
    function test_a_refusal_keeps_its_reason_and_the_next_one_runs() {
      queue.add(job("unsend", "A")); queue.add(job("delete", "B"))
      exit(75, "imsg-unsend: the Mac's screen is locked\n")
      compare(root.said, ["no unsendA: the Mac's screen is locked"])
      compare(ran(), "/bin/imsg-delete --guid B --yes")
      exit(0, "")
      queue.retry(queue.acts[0].id)
      compare(ran(), "/bin/imsg-unsend --guid A --yes")
      exit(0, "")
      compare(root.said[2], "did unsendA")
    }
    function test_what_can_never_be_done_is_not_tried_again() {
      queue.add(job("delete", "A"))
      exit(65, "imsg-delete: a message of several parts is not supported yet; nothing was done\n")
      compare(queue.acts[0].reason, "a message of several parts is not supported yet")
      compare(queue.acts[0].final, true)
      queue.retry(queue.acts[0].id)
      verify(!proc.running)
      queue.dismiss(queue.acts[0].id); compare(queue.acts, [])
    }
    function test_a_reason_that_comes_after_the_exit() {
      queue.add(job("delete", "A"))
      proc.running = false; proc.exited(75, 0)
      proc.stderr.text = "imsg-delete: late words"; proc.stderr.streamFinished()
      compare(root.said, ["no deleteA: late words"])
      wait(150); compare(root.said.length, 1)
    }
    function test_a_tool_that_is_not_there_is_said() {
      queue.add(job("delete", "A"))
      proc.running = false
      tryVerify(function() { return root.said.length === 1 })
      verify(root.said[0].indexOf("did not start") > 0)
      queue.dismiss(queue.acts[0].id); compare(queue.acts, [])
    }
  }
}
'''
runner = shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
with tempfile.TemporaryDirectory(prefix="blip-action-queue-") as folder:
    for name in ("ActionQueue.qml", "MessageQueue.mjs", "SendState.mjs", "SourceId.mjs", "TapbackActions.mjs"):
        shutil.copy2(REPO / name, folder)
    io = Path(folder, "imports/Quickshell/Io")
    io.mkdir(parents=True)
    for name, text in IO.items():
        (io / name).write_text(text)
    Path(folder, "tst_queue.qml").write_text(CASE)
    raise SystemExit(subprocess.run([runner, "-input", folder, "-import", str(Path(folder, "imports")), "-platform", "offscreen"], timeout=60,
                                    env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": ""}).returncode)
