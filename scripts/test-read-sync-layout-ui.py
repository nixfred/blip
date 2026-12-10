#!/usr/bin/env python3
"""Nothing on the list's status line may move the list when it comes or goes.

"Read sync paused (1)" sits on the line that holds the "mark all read" link,
above the search box. It comes and goes by itself: a read or unread made in
Blip is waiting for the Mac (its screen is locked), and then it is not. A
notice that is taller than the link it shares a line with makes that line
taller while it is there, and everything under it steps down and back up.

The link comes and goes too: it is offered while there is something to mark,
in Blip or on the Mac, and not when both are caught up. The line keeps its
place and its height without it, or the search box and the list would move
with every first message and every last read.

What runs here is the shipping row, cut out of BlipView.qml with the detail
line under it, between two markers in a column like the one it lives in. The
view's properties are stand-ins; Omarchy's PanelSectionHeader and PanelToolTip
are stand-ins too, since neither is on the line while the notice is.

Requires Qt 6's qmltestrunner and the QtQuick, QtQuick.Layouts and QtTest QML
modules. An optional argument runs the same checks against another BlipView.qml.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile


def harness(source):
    start = source.index("            // ---------------------------------------------- LIST VIEW\n")
    start = source.index("            RowLayout {\n", start)
    detail = source.index('            Text {\n              objectName: "blipReadSyncDetail"', start)
    end = source.index("\n            }\n", detail) + len("\n            }\n")
    block = source[start:end]
    for needed in ('objectName: "blipReadSyncIndicator"', "id: markAllBtn", 'text: "mark all read"'):
        if needed not in block:
            sys.exit(f"the list's status line no longer has {needed}")
    # the row itself gets a name the test can find; nothing else is touched
    block = block.replace("            RowLayout {\n", '            RowLayout {\n              objectName: "statusLine"\n', 1)

    return '''import QtQuick
import QtQuick.Layouts
import QtTest
import "Style.js" as Style
Item {
  id: root
  width: 320; height: 400
  component PanelSectionHeader: Text { property color foreground; property string fontFamily }
  component PanelToolTip: Item { property string text; property string fontFamily }

  property bool online: true
  property bool listShowing: true
  property bool newMode: false
  property bool searchShowing: false
  property bool canMarkAllRead: true
  property var readSync: null
  property bool readSyncExpanded: false
  property color foreground: "#dddddd"
  property color hoverFill: "#333333"
  property color dim: "#888888"
  property color mineFill: "#0a84ff"
  property color cyan: "#55aaff"
  property string fontFamily: ""
  property int fontCaption: 10
  property int fontBodySmall: 11
  property int marked: 0
  function markAllRead() { marked++ }
  // the "blocked (N)" link shares this line
  property var blockedList: []
  property bool blockedDrawerOpen: false

  ColumnLayout {
    id: listContent
    width: parent.width
    spacing: 10
    Rectangle { Layout.fillWidth: true; implicitHeight: 20 }
''' + block + '''
    Rectangle { id: below; Layout.fillWidth: true; implicitHeight: 40 }
  }

  TestCase {
    name: "BlipReadSyncLayout"
    when: windowShown
    readonly property var paused: ({pending: 1, reason: "locked", label: "Read sync paused (1)",
      detail: "Read updates are queued and will sync when unlocked."})
    function find(item, name) {
      if (item.objectName === name) return item
      for (var i = 0; i < item.children.length; i++) {
        var hit = find(item.children[i], name)
        if (hit) return hit
      }
      return null
    }
    function settle() { waitForRendering(root, 200); wait(20) }
    function init() {
      root.readSync = null
      root.readSyncExpanded = false
      root.canMarkAllRead = true
      root.marked = 0
      root.newMode = false
      root.searchShowing = false
      root.fontCaption = 10
      root.fontBodySmall = 11
      root.blockedList = []
      settle()
    }
    function test_the_notice_moves_nothing_data() {
      // Blip's own steps at Omarchy's default text size, at a larger one, and
      // at sizes where the two are further apart than any setting makes them
      return [{tag: "default", caption: 10, small: 11}, {tag: "large", caption: 14, small: 15},
              {tag: "caption above the link", caption: 16, small: 11}, {tag: "link above caption", caption: 9, small: 16},
              {tag: "beside the blocked link", caption: 10, small: 11, blocked: ["+15550100001", "+15550100002"]}]
    }
    function test_the_notice_moves_nothing(data) {
      root.fontCaption = data.caption; root.fontBodySmall = data.small
      root.blockedList = data.blocked || []
      settle()
      var line = find(root, "statusLine")
      var notice = find(root, "blipReadSyncIndicator")
      verify(line !== null && notice !== null)
      compare(notice.visible, false)
      compare(find(root, "blipBlockedListBtn").visible, !!data.blocked)
      var y = below.y, h = line.height
      verify(h > 0)
      root.readSync = paused
      settle()
      compare(notice.visible, true)
      compare(line.height, h)
      compare(below.y, y)
      root.readSync = null                   // and nothing steps back when it goes
      settle()
      compare(below.y, y)
    }
    function test_the_link_going_moves_nothing_data() { return test_the_notice_moves_nothing_data() }
    function test_the_link_going_moves_nothing(data) {
      root.fontCaption = data.caption; root.fontBodySmall = data.small
      root.blockedList = data.blocked || []
      settle()
      var line = find(root, "statusLine")
      var y = below.y, h = line.height
      verify(h > 0)
      root.canMarkAllRead = false            // nothing left to mark, here or on the Mac
      settle()
      compare(line.visible, true)
      // the "blocked (N)" link lives on this line: it must not go with the other one
      compare(find(root, "blipBlockedListBtn").visible, !!data.blocked)
      compare(line.height, h)
      compare(below.y, y)
      root.canMarkAllRead = true             // the next message
      settle()
      compare(below.y, y)
    }
    function test_without_the_link_a_click_where_it_was_does_nothing() {
      root.canMarkAllRead = false
      settle()
      var line = find(root, "statusLine")
      mouseClick(line, line.width - 6, line.height / 2)
      compare(root.marked, 0)
    }
    function test_the_notice_alone_on_the_line_moves_nothing_either() {
      var line = find(root, "statusLine")
      var y = below.y, h = line.height
      root.canMarkAllRead = false
      root.readSync = paused
      settle()
      compare(find(root, "blipReadSyncIndicator").visible, true)
      compare(line.height, h)
      compare(below.y, y)
    }
    function test_new_message_takes_the_line_for_its_heading() {
      root.canMarkAllRead = false
      root.newMode = true
      settle()
      compare(find(root, "statusLine").visible, true)
    }
    function test_search_still_takes_the_line_away() {
      root.searchShowing = true
      settle()
      compare(find(root, "statusLine").visible, false)
    }
    function test_the_notice_is_drawn_whole() {
      root.readSync = paused
      settle()
      var notice = find(root, "blipReadSyncIndicator")
      verify(notice.width > 40)
      // the words are on it, at their own height, and the capsule behind them is at least that tall
      var capsule = find(root, "blipReadSyncCapsule") || notice
      var label = null
      function texts(item) {
        if (item.text === paused.label) label = item
        for (var i = 0; i < item.children.length && !label; i++) texts(item.children[i])
      }
      texts(notice)
      verify(label !== null)
      verify(label.width > 0 && label.height > 0)
      verify(capsule.height >= label.height)
      verify(capsule.width >= label.width)
      // it may stand a little proud of the line, never as far as the next thing in the column
      verify((capsule.height - find(root, "statusLine").height) / 2 < listContent.spacing)
    }
    function test_asking_for_the_detail_is_what_makes_room() {
      root.readSync = paused
      settle()
      var y = below.y
      mouseClick(find(root, "blipReadSyncIndicator"))
      compare(root.readSyncExpanded, true)
      settle()
      verify(below.y > y)                    // the reader asked for the sentence: it opens under the line
      mouseClick(find(root, "blipReadSyncIndicator"))
      settle()
      compare(below.y, y)
    }
    function test_mark_all_read_is_still_clickable_beside_it() {
      root.readSync = paused
      settle()
      var line = find(root, "statusLine")
      mouseClick(line, line.width - 6, line.height / 2)
      compare(root.marked, 1)
      compare(root.readSyncExpanded, false)
    }
  }
}
'''


def main():
    repo = Path(__file__).resolve().parents[1]
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else repo / "BlipView.qml"
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(path) for path in (
            Path("/usr/lib/qt6/bin/qmltestrunner"),
            Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-read-sync-layout-ui-") as directory:
        dest = Path(directory)
        (dest / "Style.js").write_text(".pragma library\nfunction space(n) { return n }\n")
        (dest / "tst_read_sync_layout.qml").write_text(harness(source.read_text()))
        if os.environ.get("BLIP_KEEP_HARNESS"):
            shutil.copyfile(dest / "tst_read_sync_layout.qml", os.environ["BLIP_KEEP_HARNESS"])
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
