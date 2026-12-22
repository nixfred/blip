#!/usr/bin/env python3
"""Nothing on the title line may move the list when it comes or goes, or widen it.

The line above the search box says what is unread, offers "mark all read", and
shows how many reads wait for the Mac. All three come and go by themselves.
Each once had a row of its own, or a height of its own, and the search box and
the whole list stepped down and back up with it. Now they are drawn in the room
the title and the buttons leave, and that room is never made larger for them: a
line wider than its column pushes the list out of the window's sidebar. Short
of room, the sync mark loses its word and then goes (a dot on the menu's button
and the menu's own words say it instead), and "mark all read" moves into the menu.

What runs here is cut out of BlipView.qml: the title line, the sentence a click
on the sync mark opens under it, the menu with the functions it asks, and the
handler that ends the unread filter. The view around them is stand-ins that
record what was asked for.

Requires Qt 6's qmltestrunner and the QtQuick, QtQuick.Controls, QtQuick.Layouts
and QtTest QML modules. An optional argument runs the same checks against
another BlipView.qml.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile


def cut(source, start, end, after=0):
    at = source.index(start, after)
    return source[at:source.index(end, at) + len(end)]


def harness(source):
    title = source.index("          id: titleLine\n")
    start = source.rindex("        RowLayout {\n", 0, title)
    detail = source.index('          objectName: "blipReadSyncDetail"', start)
    line = source[start:source.index("\n        }\n", detail) + len("\n        }\n")]
    menu = cut(source, "  readonly property bool toolsOld:", "\n  Menu {\n    id: moreMenu")
    menu += cut(source, "\n    objectName: \"blipMoreMenu\"", "\n  }\n")
    menu += cut(source, "  function menuIcon(", "\n")
    ends = cut(source, "  onUnreadChanged: ", "\n")
    line, menu = (text.replace("Commons.Color.background", "root.background") for text in (line, menu))
    return '''import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtTest
import "Style.js" as Style
Rectangle {
  id: root
  width: 560; height: 520
  color: background
  component PanelToolTip: Item { property string text; property string fontFamily; width: 0 }
  component PanelActionButton: Rectangle {
    id: button
    property string iconText; property string tooltipText; property bool focusable; property bool bordered
    property color foreground; property color hoverColor; property string fontFamily
    signal clicked()
    implicitWidth: 23; implicitHeight: 23
    MouseArea { anchors.fill: parent; onClicked: button.clicked() }
  }

  property color background: "#2e3440"
  property color foreground: "#d8dee9"
  property color urgent: "#bf616a"
  property color accent: "#0a84ff"
  property color mineFill: accent
  property color mineText: "#ffffff"
  property color cyan: accent
  property color dim: "#888888"
  property string fontFamily: "sans-serif"
  property int fontTitle: 14
  property int fontCaption: 10
  property int fontBodySmall: 11
  property bool online: true
  property bool splitView: false
  property bool newMode: false
  property bool searching: false
  property bool searchShowing: false
  property int unread: 0
  property bool unreadOnly: false
  property bool canMarkAllRead: false
  property var readSync: null
  property bool readSyncExpanded: false
  property var blockedList: []
  property bool blockedDrawerOpen: false
  property string version: "9.8.7"
  property var hostWidget: ({bridgeHealth: {compatibility: "Compatible"}, savedRows: []})
  property var asked: []
  function note(what) { asked = asked.concat([what]) }
  function markAllRead() { note("mark") }
  function exitSearch() { searching = false; note("exit search") }
  function startNew() { note("new") }
  function openApp() { note("app") }
  function showInbox(section, chat) { note(section) }
  Item { id: blockedDrawerCard }

  ColumnLayout {
    id: column
    width: 470
    spacing: 8
''' + line + '''
    Rectangle { id: below; Layout.fillWidth: true; implicitHeight: 40 }
  }
  Item { id: listContent; width: column.width }
''' + ends + menu + '''
  TestCase {
    name: "BlipTitleLine"
    when: windowShown
    readonly property var paused: ({pending: 1, reason: "locked", label: "Read sync paused (1)",
      detail: "Read updates are queued and will sync when unlocked."})
    function settle() { wait(30) }
    function init() {
      root.online = true; root.splitView = false; root.newMode = false
      root.searching = false; root.searchShowing = false
      root.unread = 0; root.unreadOnly = false; root.canMarkAllRead = false
      root.readSync = null; root.readSyncExpanded = false
      root.blockedList = []; root.blockedDrawerOpen = false
      root.hostWidget = {bridgeHealth: {compatibility: "Compatible"}, savedRows: []}
      root.fontTitle = 14; root.fontCaption = 10; root.fontBodySmall = 11
      root.asked = []
      column.width = 470
      settle()
    }
    function cleanup() { moreMenu.close(); tryVerify(function() { return !moreMenu.visible }) }
    function messages(n) { root.unread = n; root.canMarkAllRead = n > 0 }
    function row(text) {
      for (var i = 0; i < moreMenu.count; i++) {
        var it = moreMenu.itemAt(i)
        if (it && it.text === text && it.visible) return it
      }
      return null
    }
    function openMenu() { mouseClick(moreBtn); tryVerify(function() { return moreMenu.opened }) }

    function test_what_comes_and_goes_moves_nothing_data() {
      return [{tag: "popout", width: 470}, {tag: "sidebar", width: 284, split: true}, {tag: "narrowest sidebar", width: 184, split: true},
              {tag: "large text", width: 470, caption: 14, small: 15}, {tag: "steps far apart", width: 470, caption: 9, small: 16}]
    }
    function test_what_comes_and_goes_moves_nothing(data) {
      column.width = data.width; root.splitView = !!data.split
      if (data.caption) { root.fontCaption = data.caption; root.fontBodySmall = data.small }
      settle()
      var y = below.y
      verify(y > 20)
      var steps = [function() { messages(3) }, function() { root.readSync = paused }, function() { root.unreadOnly = true },
                   function() { messages(1200) }, function() { messages(0) }, function() { root.canMarkAllRead = true },
                   function() { root.readSync = null }, function() { root.newMode = true }, function() { root.newMode = false },
                   function() { root.searchShowing = true }, function() { root.searchShowing = false }, function() { root.canMarkAllRead = false }]
      for (var i = 0; i < steps.length; i++) {
        steps[i](); settle()
        compare(below.y, y, "step " + i)
        compare(titleLine.width, data.width, "step " + i)
      }
    }
    function test_the_line_is_never_wider_than_its_column() {
      root.splitView = true
      root.readSync = paused
      var counts = [0, 3, 15, 1200], seen = {}
      for (var w = 184; w <= 470; w += 22) {
        column.width = w; settle()
        for (var c = 0; c < counts.length; c++) {
          for (var on = 0; on < 2; on++) {
            messages(counts[c]); root.canMarkAllRead = true; root.unreadOnly = on === 1; wait(10)
            var at = w + "px, " + counts[c] + (on ? ", filtered" : "")
            verify(titleLine.implicitWidth <= w, at)
            verify(moreBtn.mapToItem(column, moreBtn.width, 0).x <= w - 23, at)
            var parts = [unreadPill, stateText, markAllBtn, syncRow], end = 0
            for (var i = 0; i < parts.length; i++) {
              if (!parts[i].visible) continue
              verify(parts[i].x >= end, at + ": part " + i + " lies on the one before it")
              // (a Row takes its width from its words a frame after they change)
              if (parts[i] === syncRow) tryVerify(function() { return syncRow.x + syncRow.width <= titleState.width + 0.5 }, 500, at + ": the sync mark runs out")
              end = parts[i].x + parts[i].width
              verify(end <= titleState.width + 0.5, at + ": part " + i + " runs out")
            }
            // what did not fit is in the menu, and only then
            compare(titleState.wantsMark && !titleState.markFits, !markAllBtn.visible, at)
            compare(root.healthAsks, !syncRow.visible, at)
            seen["mark " + markAllBtn.visible] = seen["sync " + syncRow.visible] = seen["word " + syncWord.visible] = true
          }
        }
      }
      // every one of those was met on the way, or the sweep proves nothing
      compare(Object.keys(seen).sort(), ["mark false", "mark true", "sync false", "sync true", "word false", "word true"])
    }
    function test_the_count_is_the_filter() {
      compare(unreadPill.visible, false)
      messages(3); settle()
      compare(unreadPill.visible, true)
      mouseClick(unreadPill)
      compare(root.unreadOnly, true)
      mouseClick(unreadPill)
      compare(root.unreadOnly, false)
      root.searching = true
      mouseClick(unreadPill)                 // the filter is the list's: it leaves the search
      compare(root.asked, ["exit search"])
      compare(root.unreadOnly, true)
    }
    function test_the_filter_ends_with_the_last_unread() {
      messages(2); root.unreadOnly = true; settle()
      messages(1); compare(root.unreadOnly, true)
      messages(0); compare(root.unreadOnly, false)
      settle()
      compare(unreadPill.visible, false)
      compare(stateText.text, "ALL CAUGHT UP")
    }
    function test_mark_all_read_from_the_line_and_from_the_menu() {
      messages(3); settle()
      mouseClick(markAllBtn)
      compare(root.asked, ["mark"])
      openMenu(); compare(row("Mark all as read"), null); moreMenu.close()
      root.splitView = true; column.width = 184; settle()
      compare(markAllBtn.visible, false)
      openMenu()
      mouseClick(row("Mark all as read"))
      compare(root.asked, ["mark", "mark"])
    }
    function test_a_click_on_the_sync_mark_opens_its_sentence() {
      root.readSync = paused; settle()
      var y = below.y
      mouseClick(syncRow); settle()
      compare(root.readSyncExpanded, true)
      verify(below.y > y)
      mouseClick(syncRow); settle()
      compare(below.y, y)
      mouseClick(syncRow)
      root.readSync = null; settle()         // it goes with the mark
      compare(root.readSyncExpanded, false)
      compare(below.y, y)
    }
    function test_the_menu_opens_what_the_buttons_did() {
      var rows = ["Saved messages", "Saved", "Reminders", "Reminders", "Bridge health", "Bridge health"]
      for (var i = 0; i < rows.length; i += 2) {
        root.asked = []
        openMenu()
        mouseClick(row(rows[i]))
        compare(root.asked, [rows[i + 1]])
        tryVerify(function() { return !moreMenu.visible })
      }
      openMenu(); compare(row("Blocked (1)"), null); moreMenu.close()
      root.blockedList = ["+15550100001"]
      openMenu(); mouseClick(row("Blocked (1)"))
      compare(root.blockedDrawerOpen, true)
    }
    function test_a_second_click_on_the_button_closes_the_menu() {
      openMenu()
      mouseClick(moreBtn)
      tryVerify(function() { return !moreMenu.visible })
      wait(50)
      compare(moreMenu.visible, false)
      openMenu()
      mouseClick(root, 20, 500)              // and so does one anywhere else
      tryVerify(function() { return !moreMenu.visible })
    }
    function test_reminders_still_to_come_are_counted() {
      root.hostWidget = {bridgeHealth: {compatibility: "Compatible"},
        savedRows: [{due: 5, notified: false}, {due: 5, notified: true}, {due: 0, notified: false}]}
      openMenu()
      verify(row("Reminders (1)") !== null)
    }
    function test_health_asks_for_a_look() {
      compare(root.healthAsks, false)
      compare(healthNote.text, "9.8.7")
      root.hostWidget = {bridgeHealth: {compatibility: "Update Mac tools"}, savedRows: []}
      compare(root.healthAsks, true)
      openMenu()
      compare(healthNote.text, "update Mac tools")
      // the note clears the row's own words, and the menu stays in the view
      var words = healthRow.contentItem
      verify(healthNote.mapToItem(healthRow, 0, 0).x > words.x + words.implicitWidth, "the note lies on the label")
      verify(moreMenu.contentItem.mapToItem(root, 0, 0).x >= 0)
      moreMenu.close()
      root.online = false; settle()
      compare(healthNote.text, "offline")
      verify(stateText.text.indexOf("MAC UNREACHABLE") === 0)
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
    with tempfile.TemporaryDirectory(prefix="blip-title-line-ui-") as directory:
        dest = Path(directory)
        (dest / "Style.js").write_text(".pragma library\nfunction space(n) { return n }\n")
        (dest / "icons").symlink_to(repo / "icons")
        (dest / "tst_title_line.qml").write_text(harness(source.read_text()))
        if os.environ.get("BLIP_KEEP_HARNESS"):
            shutil.copyfile(dest / "tst_title_line.qml", os.environ["BLIP_KEEP_HARNESS"])
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
