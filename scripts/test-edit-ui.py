#!/usr/bin/env python3
"""The shipping EditBubble and BlipView's editing functions, with real keys; no bridge, no send."""
from pathlib import Path
import os, re, shutil, subprocess, tempfile

repo = Path(__file__).resolve().parents[1]
view = (repo / "BlipView.qml").read_text()
start = view.index("  property var editing: null")
functions = view[start:view.index("\n  }\n", view.index("  function editDone(", start)) + 5]
loader = re.search(r"sourceComponent: (EditBubble \{.*?\n {22}\})", view, re.S).group(1)

QML = r'''import QtQuick
import QtTest
import "SendState.mjs" as SendState
import "MessageActions.mjs" as MessageActions
Item {
  id: root; width: 500; height: 300
  property var active: ({ chat: "+15550100001" })
  property bool inThread: true
  property bool online: true
  property bool unsendBusy: false
  property bool activeIsGroup: false
  property bool peeking: false
  property string service: ""
  property string note: ""
  property var bubbles: []
  property var loads: []
  property color foreground: "white"
  property color accent: "#0a84ff"
  property string fontFamily: "sans-serif"
  property int fontBody: 12
  function sendServiceFor(chat) { return service }
  function requestThreadLoad(chat) { loads = loads.concat([chat]) }
  function keysHome() { composeField.forceActiveFocus() }
  QtObject { id: style; function space(n) { return n } }
  QtObject { id: sourceId; function bridgeArgv(chat, tool, dir) { return [tool, chat] } }
  QtObject {
    id: hostWidget
    property bool edit: true
    property string binDir: ""
    property bool free: true
    property var runs: []
    function runEdit(chat, argv, words) { if (!free) return false; runs = runs.concat([{ argv: argv, words: words }]); return true }
  }
@FUNCTIONS@
  Repeater {
    id: rows
    model: root.bubbles
    delegate: Item {
      required property var modelData
      property alias item: loader.item
      x: 100; width: 300; height: loader.item ? loader.item.implicitHeight : 30
      Loader {
        id: loader
        anchors.fill: parent
        active: root.editOpen && root.editing.guid === modelData.guid
        sourceComponent: @LOADER@
      }
    }
  }
  TextEdit { id: composeField; y: 250; width: 200; height: 30; text: "a draft" }
  TestCase {
    name: "BlipEdit"; when: windowShown
    function editor() { return rows.itemAt(0).item }
    function init() {
      root.editing = null; root.note = ""; root.loads = []; root.service = ""; root.activeIsGroup = false
      hostWidget.runs = []; hostWidget.free = true; hostWidget.edit = true
      root.bubbles = [{ guid: "AB-1", from_me: true, text: "Meet at noon", ts: new Date().toISOString(), attachments: [], link: null }]
      composeField.text = "a draft"
      root.startEdit(root.bubbles[0])
      verify(editor() !== null)
      tryCompare(editor().field, "activeFocus", true)
    }
    function test_the_words_are_there_and_enter_saves_the_new_ones() {
      compare(editor().field.text, "Meet at noon")
      keyClick(Qt.Key_Backspace); keyClick("!")
      compare(root.editWords, "Meet at noo!")
      keyClick(Qt.Key_Return)
      compare(hostWidget.runs.length, 1)
      compare(hostWidget.runs[0].words, "Meet at noo!")
      compare(hostWidget.runs[0].argv, ["imsg-edit", "+15550100001", "--guid", "AB-1", "--yes", "--text-stdin", "--text-stdin-bytes", "12"])
      verify(editor().busy)
      tryCompare(composeField, "activeFocus", true)
      root.editDone("+15550100001", 0, "")
      compare(root.editing, null)
      compare(root.bubbles[0].text, "Meet at noo!")
      compare(root.bubbles[0].edited, true)
      compare(root.loads, ["+15550100001"])
      compare(composeField.text, "a draft")
    }
    function test_a_refusal_keeps_the_words() {
      keyClick("!"); keyClick(Qt.Key_Return)
      composeField.text = ""
      root.editDone("+15550100001", 65, "edit: too old")
      compare(root.note, "edit: too old")
      compare(editor().field.text, "Meet at noon!")
      tryCompare(editor().field, "activeFocus", true)
      hostWidget.free = false
      keyClick(Qt.Key_Return)
      compare(hostWidget.runs.length, 1)
      verify(!root.editing.busy)
    }
    function test_a_reload_keeps_the_words_the_caret_and_the_keyboard() {
      keyClick("!"); keyClick(Qt.Key_Left); keyClick(Qt.Key_Left)
      root.bubbles = JSON.parse(JSON.stringify(root.bubbles))
      tryCompare(editor().field, "activeFocus", true)
      compare(editor().field.text, "Meet at noon!")
      compare(editor().field.cursorPosition, 11)
      composeField.forceActiveFocus()
      root.bubbles = JSON.parse(JSON.stringify(root.bubbles))
      verify(composeField.activeFocus)
    }
    function test_esc_the_buttons_and_nothing_to_save() {
      keyClick("!"); keyClick(Qt.Key_Escape)
      compare(root.editing, null)
      verify(composeField.activeFocus)
      root.startEdit(root.bubbles[0])
      mouseClick(findChild(editor(), "editCancel"))
      compare(root.editing, null)
      root.startEdit(root.bubbles[0])
      keyClick(Qt.Key_Return)                      // the same words: nothing is sent
      compare(root.editing, null)
      root.startEdit(root.bubbles[0])
      editor().field.selectAll(); keyClick(Qt.Key_Delete); keyClick(Qt.Key_Return)
      verify(root.editing !== null)                // nothing left is not an edit
      keyClick("x"); keyClick(Qt.Key_Return, Qt.ShiftModifier); keyClick("y")
      var high = editor().implicitHeight
      verify(high > 30)
      mouseClick(findChild(editor(), "editSave"))
      compare(hostWidget.runs[0].words, "x\ny")
    }
    function test_what_is_not_offered() {
      root.endEdit()
      var b = root.bubbles[0]
      verify(root.canEditTo(b))
      root.service = "RCS"; verify(!root.canEditTo(b)); root.service = "SMS"; verify(!root.canEditTo(b)); root.service = ""
      root.activeIsGroup = true; verify(!root.canEditTo(b)); root.activeIsGroup = false
      hostWidget.edit = false; verify(!root.canEditTo(b)); hostWidget.edit = true
      verify(!root.canEditTo(Object.assign({}, b, { ts: new Date(Date.now() - 900000).toISOString() })))
    }
  }
}
'''
qml = (QML.replace("@FUNCTIONS@", functions).replace("@LOADER@", loader)
       .replace("Style.", "style.").replace("SourceId.", "sourceId."))
runner = shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
with tempfile.TemporaryDirectory(prefix="blip-edit-ui-") as folder:
    for name in ("EditBubble.qml", "SendState.mjs", "MessageActions.mjs"):
        shutil.copy2(repo / name, folder)
    Path(folder, "tst_edit.qml").write_text(qml)
    raise SystemExit(subprocess.run([runner, "-input", folder, "-platform", "offscreen"], timeout=60,
                                    env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": ""}).returncode)
