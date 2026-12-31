#!/usr/bin/env python3
"""The line down a thread: the shipping line and the shipping rules for where it meets a row, on rows of words,
cards and files, in a conversation of two and in a group. Its ends are held to what Messages does (macOS 27.3)."""
from pathlib import Path
import os, shutil, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
VIEW = (ROOT / "BlipView.qml").read_text()

def cut(start, end):
    at = VIEW.index(start)
    return VIEW[at:VIEW.index(end, at)]

RULES = cut("readonly property bool parted:", "// A picture's tail is cut out")
MIDDLE = cut("readonly property bool joined:", "// where the reply view starts") + cut("// ---- the line down a thread", "Layout.fillWidth: true")
BRACKET = cut("Item {\n                  id: threadLine", "// in a group, iMessage names the sender")

QML = r'''import QtQuick
import QtQuick.Layouts
import QtQuick.Shapes
import QtTest
import "MessageActions.mjs" as MessageActions
Item {
  id: root; width: 500; height: 900
  property var bubbles: []
  property int unreadIndex: -1
  property var replyTarget: null
  property color foreground: "white"
  property bool activeIsGroup: false
  QtObject { id: appearance; property color background: "black" }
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
        readonly property real gutter: root.activeIsGroup && !mine ? 35 : 0
        readonly property bool tailInside: false
        readonly property var before: index > 0 ? root.bubbles[index - 1] : null
        readonly property var lastFile: (modelData.attachments || [])[0] || null
        Layout.fillWidth: true
        spacing: 2
        @RULES@
        @MIDDLE@
        Text { visible: !!bubbleRow.modelData.day; text: "Today"; Layout.preferredHeight: 40 }
        Item { id: ghostRow; visible: !!bubbleRow.modelData.replyGuid && !bubbleRow.joined; implicitHeight: 24; implicitWidth: 50; Layout.bottomMargin: 6 }
        @BRACKET@
        Repeater { id: files; model: modelData.attachments || []; delegate: RowLayout { Rectangle { implicitWidth: 90; implicitHeight: 90 } } }
        RowLayout {
          id: textBubbleRow; visible: !!bubbleRow.modelData.text
          Rectangle { id: bubble; property bool jumbo: false; property bool editing: false; implicitWidth: 90; implicitHeight: 30 }
        }
        RowLayout { id: linkRow; visible: !!bubbleRow.modelData.card; Rectangle { implicitWidth: 90; implicitHeight: 200 } }
        Item { id: senderFace; property real finish: 5; property real start: -23; property real across: 14; visible: bubbleRow.faced; implicitHeight: 0; implicitWidth: 1; Layout.topMargin: -2 }
      }
    }
  }
  TestCase {
    name: "ReplyLine"; when: windowShown
    function line(i) {
      var row = bubbleRepeater.itemAt(i), found = null
      for (var k = 0; k < row.children.length; k++) if (row.children[k].objectName === "blipThreadLine") found = row.children[k]
      var it = found.children[0], y = it.mapToItem(content, 0, 0).y
      return !found.visible || !it.visible ? null : { from: y, to: y + it.height, start: it.start, end: it.end }
    }
    function body(i) { var r = bubbleRepeater.itemAt(i); return { top: r.y + r.pieceTop, mid: r.y + r.middle, end: r.y + r.pieceEnd } }
    // "m" the reader's, "t" theirs; the first is answered by the rest unless `quoted`, then all of them answer one further up
    function show(who, quoted, more) {
      root.bubbles = []
      root.bubbles = who.split("").map(function(w, i) {
        return Object.assign({ guid: "G" + i, from_me: w === "m", text: "x", groupEnd: i === who.length - 1 || who[i + 1] !== w,
          replyGuid: quoted ? "FAR" : i ? "G0" : "", replyMine: quoted === "m" }, i === 0 ? more || {} : {})
      })
      wait(30)
    }
    function cleanup() { root.activeIsGroup = false; root.replyTarget = null }
    function test_own_under_own() {
      show("mm"); var l = line(1)
      compare(line(0), null)
      compare([l.from, l.to, l.start, l.end], [body(0).mid, body(1).mid, "bend", "bend"])
    }
    function test_clear_of_what_they_wrote() {
      show("tt"); var l = line(1)
      compare([l.from, l.to, l.start, l.end], [body(0).end + 7, body(1).top - 7, "", ""])
      show("tm"); l = line(1)
      compare([l.from, l.to, l.start, l.end], [body(0).end + 7, body(1).mid, "", "bend"])
      show("mt"); l = line(1)
      compare([l.from, l.to, l.start, l.end], [body(0).mid, body(1).top - 7, "bend", ""])
    }
    function test_it_goes_on_past_every_reply_and_quotes_once() {
      show("tmmtm", "t")
      compare([1, 2, 3, 4].map(function(i) { return line(i).start + ">" + line(i).end }), [">", ">loop", "loop>", ">bend"])
      compare(line(2).from, line(1).to); compare(line(3).from, line(2).to)      // no gap beside the reader's own
      compare(line(4).from, body(3).end + 7)
      for (var i = 0; i < 5; i++) compare(bubbleRepeater.itemAt(i).joined, i > 0)
    }
    function test_from_the_quotation() {
      show("t", "m"); compare(line(0).start + ">" + line(0).end, "bend>"); compare(line(0).to, body(0).top - 7)
      show("m", "m"); compare(line(0).start + ">" + line(0).end, "bend>bend"); compare(line(0).to, body(0).mid)
      show("m", "t"); compare(line(0).start + ">" + line(0).end, ">bend")
    }
    function test_in_a_group_it_runs_through_the_faces() {
      root.activeIsGroup = true
      show("tttt"); root.bubbles = root.bubbles.map(function(b, i) { return Object.assign({}, b, { groupEnd: i === 0 || i === 3 }) }); wait(30)
      compare(line(1).to, body(1).mid); compare(line(2).from, body(1).mid)          // no face beside these two
      var last = bubbleRepeater.itemAt(3)
      fuzzyCompare(line(3).to, last.y + last.height - 23 - 7, 2.1)
    }
    function test_the_room_around_a_thread_data() {
      return [{ tag: "words", more: {}, gap: 24 }, { tag: "a card", more: { text: "", card: true }, gap: 9 }]
    }
    function test_the_room_around_a_thread(d) {
      show("mm", "", Object.assign({ groupEnd: false }, d.more))
      compare(body(1).top - body(0).end, d.gap)
      verify(bubbleRepeater.itemAt(0).tailed)
    }
    function test_the_reply_view_moves_nothing() {
      show("mm"); var y = bubbleRepeater.itemAt(1).height
      root.replyTarget = {}; wait(30)
      compare(bubbleRepeater.itemAt(1).height, y)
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
