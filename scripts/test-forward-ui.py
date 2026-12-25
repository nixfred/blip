#!/usr/bin/env python3
"""Forward: the view's own functions, from the message to another conversation's draft. Nothing here sends:
the words land in the draft of the conversation picked, after what was typed there, and files are fetched for it."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
VIEW = (REPO / "BlipView.qml").read_text()


def function(name):
    at = VIEW.index(f"  function {name}(")
    depth = 0
    for end in range(VIEW.index("{", at), len(VIEW)):
        depth += {"{": 1, "}": -1}.get(VIEW[end], 0)
        if depth == 0:
            return VIEW[at:end + 1]
    raise ValueError(name)


CASE = r'''import QtQuick
import QtTest
import "MessageActions.mjs" as MessageActions
Item {
  id: root
  property bool online: true
  property bool splitView: false
  property bool inThread: active !== null
  property bool newMode: false
  property var active: null
  property var threads: [{ chat: "+15550100001", handle: "+15550100001", name: "Ava Brooks" }, { chat: "chat1", handle: "+15550100001", name: "Trail Crew" },
                         { chat: "chat2", handle: "+15550100002", name: "Lake Crew", readOnly: true }, { chat: "+15550100002", handle: "+15550100002", name: "Dev Shah" }]
  property var drafts: ({})
  property var newRecipients: []
  property var newResults: []
  property string newNote: ""
  property int newCursor: 0
  property string newQueryRan: ""
  property int contactSeq: 0
  property string note: ""
  property string fetchingId: ""
  property var replyTarget: null
  property var forwarding: null
  property string forwardFilesTo: ""
  property var fetched: []
  property int searches: 0
  signal navigationFocusRequested()
  QtObject { id: newField; property string text: ""; property string displayText: ""; property bool focus: false; function forceActiveFocus() {} }
  QtObject { id: composeField; property string text: ""; property int length: text.length; property int cursorPosition: 0 }
  QtObject { id: peekTimer; function restart() {} }
  QtObject { id: newSearchTimer; function stop() {} function restart() {} }
  function isSendable(t) { return t.readOnly !== true }
  function isDmChat(t) { return String(t.chat)[0] === "+" }
  function clearBubbleCursor() {}
  function scrollCursorIntoView() {}
  function back() { active = null; composeField.text = "" }
  function startNew() { newMode = true; newResults = []; newQueryRan = "" }
  function openThread(t) { active = t; composeField.text = drafts[t.chat] || "" }
  function openContact(h) { openThread({ chat: h.handle, handle: h.handle, name: h.name }) }
  function startSelectedConversation() { fail("a forward goes to one conversation") }
  function runContactSearch() { searches++ }
  function enqueueFetch(f, action) { fetched = fetched.concat([f.id + ":" + action]) }
  @FUNCTIONS@
  TestCase {
    name: "Forward"
    when: windowShown
    readonly property var message: ({ guid: "G", text: "see this", attachments: [{ id: "7", mime: "image/png" }] })
    function init() {
      root.splitView = false; root.drafts = {}; root.fetched = []; root.note = ""; root.fetchingId = ""; root.searches = 0
      root.forwarding = null; root.newMode = false; root.openThread(root.threads[0])
    }
    function test_the_latest_conversations_are_offered_and_enter_takes_one() {
      root.forwardBubble(message)
      verify(root.newMode); compare(root.active, null)
      compare(root.newResults.map(function(r) { return r.name }), ["Ava Brooks", "Trail Crew", "Dev Shah"])   // not the one nothing can be sent to
      root.drafts = { chat1: "half a thought" }
      root.newCursor = 1; root.acceptNewField()
      compare(root.active.chat, "chat1"); compare(root.newMode, false); compare(root.forwarding, null)
      compare(composeField.text, "half a thought\n\nsee this")
      compare(root.fetched, ["7:forward"]); compare(root.forwardFilesTo, "chat1"); compare(root.searches, 0)
    }
    function test_a_person_from_contacts_and_groups_by_name() {
      root.forwardBubble(message)
      compare(root.forwardChoices("crew").map(function(r) { return r.thread.chat }), ["chat1"])
      compare(root.forwardChoices("ava"), [])
      root.addNewRecipient({ name: "Priya Raman", handle: "+15550100003" })
      compare(root.active.chat, "+15550100003"); compare(composeField.text, "see this")
    }
    function test_esc_goes_back_and_forwards_nothing() {
      root.forwardBubble(message); root.exitNew()
      compare(root.active.chat, "+15550100001"); compare(composeField.text, ""); compare(root.fetched, []); compare(root.forwarding, null)
    }
    function test_not_offered_or_still_loading_moves_nothing() {
      root.forwardBubble({ guid: "G", text: "x", retracted: true }); compare(root.newMode, false)
      root.fetchingId = "7"; root.forwardBubble(message); compare(root.newMode, false); verify(root.note !== "")
      root.fetchingId = ""; root.online = false; root.forwardBubble(message); compare(root.newMode, false); root.online = true
    }
  }
}
'''


def main():
    runner = (os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
              or next((p for p in ("/usr/lib/qt6/bin/qmltestrunner", "/usr/lib/qt6/libexec/qmltestrunner")
                       if Path(p).is_file()), None))
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    names = ("forwardBubble", "forwardChoices", "forwardTo", "exitNew", "acceptNewField", "newFieldQuery", "addNewRecipient")
    with tempfile.TemporaryDirectory(prefix="blip-forward-") as directory:
        folder = Path(directory)
        shutil.copy2(REPO / "MessageActions.mjs", folder)
        (folder / "tst_forward.qml").write_text(CASE.replace("@FUNCTIONS@", "\n".join(function(n) for n in names)))
        return subprocess.run([runner, "-input", str(folder / "tst_forward.qml"), "-platform", "offscreen"],
                              env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
                              check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
