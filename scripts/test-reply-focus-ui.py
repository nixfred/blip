#!/usr/bin/env python3
"""The reply view (ReplyFocus.qml) over a list built the way the conversation's is: which rows stay
sharp, where they are drawn, that a reload and a scroll keep them, and what gives the reply up."""
from pathlib import Path
import os, shutil, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
QML = r'''import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtTest
Item {
  id: root; width: 400; height: 300
  property var list: []
  property var held: []
  property int target: -1
  property int cancels: 0
  function many(n) { var l = []; for (var i = 0; i < n; i++) l.push({ guid: "G" + i }); return l }
  Flickable {
    id: flick
    anchors.fill: parent; interactive: false; clip: true
    contentWidth: width; contentHeight: content.implicitHeight
    ColumnLayout {
      id: content; width: parent.width; spacing: 2
      Repeater {
        id: repeater
        model: root.list
        delegate: ColumnLayout {
          required property var modelData
          required property int index
          Layout.fillWidth: true
          Rectangle { implicitWidth: 120; implicitHeight: 38; color: "#0a84ff" }
        }
      }
    }
    Loader {
      id: loader
      parent: flick; anchors.fill: parent; z: 4
      active: root.held.length > 0
      sourceComponent: ReplyFocus {
        list: flick; rows: repeater; held: root.held; target: root.target; headRoom: 20
        onCancelled: root.cancels++
      }
    }
  }
  TestCase {
    name: "ReplyFocus"; when: windowShown
    function sharp() {
      var out = [], kids = loader.item.children
      for (var i = 0; i < kids.length; i++) if (kids[i].objectName === "blipReplySharp") out.push(kids[i])
      return out
    }
    function init() { root.held = []; root.cancels = 0; root.list = root.many(20); wait(30); flick.contentY = 0 }
    function answer(rows, target) { root.target = target; root.held = rows; wait(30) }
    function where() { return sharp().map(function(s) { return s.sourceItem ? s.sourceItem.index : -1 }) }
    function test_the_thread_is_sharp_where_it_is() {
      answer([1, 3], 3)
      compare(where(), [1, 3])
      var s = sharp()[1], row = repeater.itemAt(3)
      compare(s.hideSource, true)
      compare(s.y + 10, row.y - flick.contentY)
      compare(s.width, row.width + 20); compare(s.height, row.height + 20)
    }
    function test_a_thread_far_apart_is_brought_together() {
      answer([1, 9, 17], 1)
      var s = sharp(), row = repeater.itemAt(1)
      compare(s[0].y + 10, row.y - flick.contentY)      // the one answered has not moved
      compare(s[1].y, s[0].y + row.height + 12)
      compare(s[2].y, s[1].y + row.height + 12)
      answer([1, 9, 17], 17)                             // and from the far end all of it is in view
      s = sharp()
      verify(s[0].y + 10 >= 20); verify(s[2].y + 10 + row.height <= flick.height)
    }
    function test_a_thread_taller_than_the_view_scrolls() {
      answer([0, 2, 4, 6, 8, 10, 12, 14, 16, 18], 0)
      var y = flick.contentY, s = sharp(), last = s[9], row = repeater.itemAt(18)
      verify(last.y > flick.height)
      for (var i = 0; i < 12; i++) mouseWheel(root, 200, 200, 0, -120)
      fuzzyCompare(last.y + 10 + row.height, flick.height - 12, 0.01)
      for (i = 0; i < 12; i++) mouseWheel(root, 200, 200, 0, 120)
      fuzzyCompare(s[0].y + 10, 32, 0.01)
      compare(flick.contentY, y)
    }
    function test_a_reload_builds_the_rows_again_and_keeps_them() {
      answer([2], 2)
      root.list = root.many(20); wait(50)
      compare(where(), [2])
      compare(sharp()[0].sourceItem, repeater.itemAt(2))
    }
    function test_the_message_stays_in_view() {
      answer([10], 10)
      var row = repeater.itemAt(10)
      function seen() { return row.y >= flick.contentY + 20 && row.y + row.height <= flick.contentY + flick.height }
      verify(seen())
      flick.contentY = flick.contentHeight - flick.height
      tryVerify(seen)
      flick.contentY = 0
      tryVerify(seen)
    }
    function test_a_click_gives_it_up_and_the_wheel_moves_nothing() {
      answer([2], 2)
      var y = flick.contentY
      mouseWheel(root, 200, 200, 0, -120)
      compare(flick.contentY, y)
      mouseClick(root, 200, 200)
      compare(root.cancels, 1)
    }
  }
}
'''
with tempfile.TemporaryDirectory(prefix="blip-reply-focus-") as folder:
    shutil.copy2(ROOT / "ReplyFocus.qml", folder)
    Path(folder, "tst_focus.qml").write_text(QML)
    runner = shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
    sys.exit(subprocess.run([runner, "-input", folder, "-platform", "offscreen"],
                            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"}).returncode)
