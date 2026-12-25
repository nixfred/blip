#!/usr/bin/env python3
"""The line from a message to the reply right under it: the shipping bracket and the shipping rule for where
it meets a row, on rows of words, cards and files. Its ends must be at the middle of each message."""
from pathlib import Path
import os, shutil, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
VIEW = (ROOT / "BlipView.qml").read_text()

def cut(start, end):
    at = VIEW.index(start)
    return VIEW[at:VIEW.index(end, at)]

RULES = cut("readonly property bool answered:", "// A picture's tail is cut out")
MIDDLE = cut("readonly property bool joined:", "// where the reply view starts") + cut("readonly property real middle:", "Layout.fillWidth: true")
BRACKET = cut("Item {\n                  id: replyBracket", "// in a group, iMessage names the sender")

QML = r'''import QtQuick
import QtQuick.Layouts
import QtTest
import "MessageActions.mjs" as MessageActions
Item {
  id: root; width: 500; height: 900
  property var bubbles: []
  property var replyTarget: null
  property color foreground: "white"
  function space(n) { return n }
  ColumnLayout {
    id: content; width: parent.width; spacing: 2
    Repeater {
      id: bubbleRepeater
      model: root.bubbles
      delegate: ColumnLayout {
        id: bubbleRow
        required property var modelData
        required property int index
        readonly property bool mine: modelData.from_me === true
        readonly property var lastFile: (modelData.attachments || [])[0] || null
        Layout.fillWidth: true
        spacing: 2
        @RULES@
        @MIDDLE@
        Text { visible: !!bubbleRow.modelData.day; text: "Today"; Layout.preferredHeight: 40 }
        Item { id: ghostRow; visible: false }
        @BRACKET@
        Repeater { id: files; model: modelData.attachments || []; delegate: RowLayout { Rectangle { implicitWidth: 90; implicitHeight: 90 } } }
        RowLayout {
          id: textBubbleRow; visible: !!bubbleRow.modelData.text
          Rectangle { id: bubble; property bool jumbo: false; property bool editing: false; implicitWidth: 90; implicitHeight: 30 }
        }
        RowLayout { id: linkRow; visible: !!bubbleRow.modelData.card; Rectangle { implicitWidth: 90; implicitHeight: 200 } }
      }
    }
  }
  TestCase {
    name: "ReplyLine"; when: windowShown
    function ends(i) {
      var row = bubbleRepeater.itemAt(i), found = null
      for (var k = 0; k < row.children.length; k++) if (row.children[k].objectName === "blipReplyBracket") found = row.children[k]
      var line = found.children[0], y = line.mapToItem(content, 0, 0).y
      return [y, y + line.height]
    }
    function middle(i, height) { var row = bubbleRepeater.itemAt(i); return row.y + row.height - height / 2 }
    function show(first, reply) {
      root.bubbles = []
      root.bubbles = [Object.assign({ guid: "A", from_me: true, day: "Today" }, first), Object.assign({ guid: "R", replyGuid: "A", from_me: true, groupEnd: true }, reply)]
      wait(30)
    }
    function test_it_joins_the_middles_data() {
      return [
        { tag: "words", first: { text: "a" }, reply: { text: "b" }, h: [30, 30], gap: 24 },
        { tag: "a card", first: { card: true }, reply: { text: "b" }, h: [200, 30], gap: 9 },
        { tag: "a file", first: { attachments: [{ mime: "image/png" }] }, reply: { text: "b" }, h: [90, 30], gap: 24 },
        { tag: "with a file", first: { text: "a" }, reply: { attachments: [{ mime: "image/png" }] }, h: [30, 90], gap: 24 },
      ]
    }
    function test_it_joins_the_middles(d) {
      show(d.first, d.reply)
      var e = ends(1)
      compare(e[0], middle(0, d.h[0])); compare(e[1], middle(1, d.h[1]))
      compare(e[1] - d.h[1] / 2 - (e[0] + d.h[0] / 2), d.gap)
      verify(bubbleRepeater.itemAt(0).tailed)
    }
    function test_the_reply_view_moves_nothing() {
      show({ text: "a" }, { text: "b" })
      var y = bubbleRepeater.itemAt(1).height
      root.replyTarget = {}; wait(30)
      compare(bubbleRepeater.itemAt(1).height, y)
      root.replyTarget = null
    }
  }
}
'''
with tempfile.TemporaryDirectory(prefix="blip-reply-line-") as folder:
    shutil.copy2(ROOT / "MessageActions.mjs", folder)
    Path(folder, "tst_line.qml").write_text(QML.replace("@RULES@", RULES).replace("@MIDDLE@", MIDDLE).replace("@BRACKET@", BRACKET)
                                            .replace("Style.space(", "root.space("))
    runner = shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
    sys.exit(subprocess.run([runner, "-input", folder, "-platform", "offscreen"],
                            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"}).returncode)
