#!/usr/bin/env python3
"""The reply view (ReplyFocus.qml) over a list built the way the conversation's is: which rows stay
sharp, where they are drawn, that a reload keeps them and the list stays put, and how it ends."""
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
    anchors.fill: parent; interactive: false; clip: !loader.active
    contentWidth: width; contentHeight: content.implicitHeight
    ColumnLayout {
      id: content; width: parent.width; spacing: 2
      Repeater {
        id: repeater
        model: root.list
        delegate: ColumnLayout {
          required property var modelData
          required property int index
          property real focusTop: 0
          property real focusGap: 0
          Layout.fillWidth: true
          Rectangle { implicitWidth: 120; implicitHeight: 38; color: "#0a84ff" }
        }
      }
    }
    Loader {
      id: loader
      parent: flick; anchors.fill: parent; z: 4
      active: showing
      readonly property bool open: root.held.length > 0
      property bool showing: false
      onOpenChanged: if (open) showing = true; else if (!item) showing = false
      onActiveChanged: if (!active && !open) showing = false
      sourceComponent: ReplyFocus {
        list: flick; rows: repeater; held: root.held; target: root.target; headRoom: 20; open: loader.open; onClosed: loader.showing = false; bleed: 6
        onCancelled: root.cancels++
      }
    }
  }
  TestCase {
    name: "ReplyFocus"; when: windowShown
    function sharp() {
      var out = []
      function walk(it) { for (var i = 0; i < it.children.length; i++) { if (it.children[i].objectName === "blipReplySharp") out.push(it.children[i]); walk(it.children[i]) } }
      walk(loader.item)
      return out
    }
    function init() { root.held = []; tryCompare(loader, "active", false); root.cancels = 0; root.list = root.many(20); wait(30); flick.contentY = 0 }
    function answer(rows, target) { root.target = target; root.held = rows; wait(30) }
    function where() { return sharp().map(function(s) { return s.sourceItem ? s.sourceItem.index : -1 }) }
    function settled() { tryCompare(loader.item, "progress", 1) }
    // what the header leaves, 20 to 300, has its middle at 160
    function test_the_thread_slides_to_the_middle() {
      root.target = 3; root.held = [1, 3]
      var row = repeater.itemAt(3), s = sharp()
      compare(where(), [1, 3])
      fuzzyCompare(s[1].y + 10, row.y - flick.contentY, 8)        // it sets out from its own place
      settled()
      compare(s[0].hideSource, true)
      compare(s[0].width, row.width + 20); compare(s[0].height, row.height + 20)
      compare(s[1].y, s[0].y + row.height + 12)
      compare((s[0].y + 10 + s[1].y + 10 + row.height) / 2, 160)
      compare(flick.contentY, 0)
    }
    function test_a_thread_far_apart_is_brought_together_there() {
      answer([1, 9, 17], 17); settled()
      var s = sharp(), row = repeater.itemAt(1)
      compare(s[1].y, s[0].y + row.height + 12)
      compare(s[2].y, s[1].y + row.height + 12)
      compare(s[1].y + 10 + row.height / 2, 160)
      compare(flick.contentY, 0)                         // and the list has not moved for it
    }
    function test_given_up_it_slides_back() {
      answer([2], 2); settled()
      var row = repeater.itemAt(2), view = loader.item, s = sharp()[0]
      root.held = []
      compare(loader.item, view)
      tryVerify(function() { return view.progress < 0.1 })
      fuzzyCompare(s.y + 10, row.y, 12)
      tryCompare(loader, "active", false)
      verify(flick.clip)
    }
    function test_rows_that_go_while_it_slides_back_end_it() {
      answer([2], 2); settled()
      root.held = []; root.list = root.many(3)
      tryCompare(loader, "active", false, 100)
    }
    function test_what_is_left_out_of_a_row() {
      answer([1, 3], 3); settled()
      var row = repeater.itemAt(3), s = sharp()[1], h = s.height
      row.focusGap = 8
      compare(s.height, h - 8)
      row.focusTop = 5
      compare(s.height, h - 8 - 5 - 10); compare(s.sourceRect.y, 5)
      var a = sharp()[0]
      compare((a.y + 10 + s.y + s.height - 10) / 2, 160)
    }
    function test_a_thread_taller_than_the_view_scrolls() {
      answer([0, 2, 4, 6, 8, 10, 12, 14, 16, 18], 8); settled()
      var y = flick.contentY, s = sharp(), last = s[9], row = repeater.itemAt(18)
      compare(s[4].y + 10 + row.height / 2, 160)         // the one being answered is in the middle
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
