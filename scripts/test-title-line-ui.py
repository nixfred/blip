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
Unknown Senders is a chip on that same line, and the same rule: what does not
fit, and the way back while the list is a rail, is a row of the menu. Spam is
always a row there, however much room the line has.

What runs here is cut out of BlipView.qml: the title line, the sentence a click
on the sync mark opens under it, the menu with the functions it asks, the
handler that ends the unread filter, and the way round by keyboard: tabTo,
pressFocused and their helpers, wired as Panel.qml wires them to a key catcher
that reads keys before the item that has the keyboard and sends one Return as
two signals, as Omarchy's does. The view around them is stand-ins that record
what was asked for.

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


def function(source, name):
    start = source.index(f"  function {name}(")
    line = source[start:source.index("\n", start)]
    return line if line.rstrip().endswith("}") else source[start:source.index("\n  }", start) + len("\n  }")]


def harness(source, panel):
    title = source.index("          id: titleLine\n")
    start = source.rindex("        RowLayout {\n", 0, title)
    detail = source.index('          objectName: "blipReadSyncDetail"', start)
    line = source[start:source.index("\n        }\n", detail) + len("\n        }\n")]
    menu = cut(source, "  readonly property bool toolsOld:", "\n  Menu {\n    id: moreMenu")
    menu += cut(source, "\n    objectName: \"blipMoreMenu\"", "\n  }\n")
    menu += cut(source, "  function menuIcon(", "\n")
    ends = "".join(cut(source, f"  {name}: ", "\n") for name in
                   ("onUnreadChanged", "onUnknownCountChanged", "onSpamCountChanged", "onDraftCountChanged"))
    ends += "\n".join(function(source, name) for name in
                      ("focusedButton", "pressFocused", "tabTo", "catchTab", "leaveButton", "buttonGone")) + "\n"
    stop = cut(source, "    activeFocusOnTab: root.listShowing", "\n")
    if source.count("root.catchTab(event)") != 2:
        sys.exit("the list and the search field no longer both ask catchTab")
    wiring = "".join(cut(panel, f"      {name}:", "\n") for name in
                     ("onTabRequested", "onMoveRequested", "onActivateRequested", "onReturnRequested"))
    button = cut(source, "  component TopButton: ", "\n  }\n")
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
    property string tooltipText; property bool focusable; property real size: 23; readonly property bool _hot: false
    activeFocusOnTab: focusable
    property color foreground; property color hoverColor; property string fontFamily
    signal clicked()
    implicitWidth: size; implicitHeight: size
    MouseArea { anchors.fill: parent; onClicked: button.clicked() }
  }

''' + button + '''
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
  property bool searchTyped: false
  function focusResults() { navKeys.forceActiveFocus() }
  function refocusSearch() { searchField.forceActiveFocus() }
  property int unread: 0
  property bool unreadOnly: false
  property string folder: ""
  property bool draftsOnly: false
  property int draftCount: 0
  property int unknownCount: 0
  property int spamCount: 0
  property int unknownUnread: 0
  property int spamUnread: 0
  property bool railed: false
  property bool canMarkAllRead: false
  property var readSync: null
  property bool readSyncExpanded: false
  property var blockedList: []
  property bool blockedDrawerOpen: false
  property string version: "9.8.7"
  property int avatarSize: 56
  function setAvatarSize(next) { avatarSize = Math.max(32, Math.min(88, next)); note("avatar:" + avatarSize) }
  function stepAvatarSize(delta) { setAvatarSize(avatarSize + delta) }
  property var hostWidget: ({bridgeHealth: {compatibility: "Compatible"}, savedRows: []})
  property var asked: []
  function note(what) { asked = asked.concat([what]) }
  function markAllRead() { note("mark") }
  function exitSearch() { searching = false; note("exit search") }
  function startNew() { note("new") }
  function openApp() { note("app") }
  function showInbox(section, chat) { note(section) }
  Item { id: blockedDrawerCard }
  property bool justPressed: false
  property bool listShowing: true
  property bool inThread: false
  readonly property bool editorActive: moreMenu.visible || searchField.activeFocus
  property int went: 0
  signal tabbedOut(int direction)
  onTabbedOut: function(direction) { went = direction }
  function navigationFocusRequested() { navKeys.forceActiveFocus() }
  function keysHome() { navKeys.forceActiveFocus() }
  function moveCursor(dy, dx) { note("move") }
  function activateCursor() { note("open") }
  readonly property Item view: root
  component Catcher: Item {
    property bool blocked
    signal tabRequested(int direction)
    signal moveRequested(int dx, int dy)
    signal activateRequested()
    signal returnRequested()
    Keys.priority: Keys.BeforeItem
    Keys.onPressed: function(event) {
      if (blocked) return
      event.accepted = true
      if (event.key === Qt.Key_Tab) tabRequested(1)
      else if (event.key === Qt.Key_Backtab) tabRequested(-1)
      else if (event.key === Qt.Key_Down) moveRequested(0, 1)
      else if (event.key === Qt.Key_Return) { returnRequested(); activateRequested() }
      else if (event.key === Qt.Key_Space) activateRequested()
      else event.accepted = false
    }
  }

  // the conversations the open menu lies over
  Item { y: 60; width: parent.width; height: parent.height - 60; z: 5; TapHandler { onTapped: root.note("behind") } }
  Catcher {
  anchors.fill: parent
  blocked: root.editorActive
''' + wiring + '''
  Item {
    id: navKeys
''' + stop + '''
    Keys.onPressed: function(event) { if (root.catchTab(event)) event.accepted = true }
  }

  ColumnLayout {
    id: column
    width: 470
    spacing: 8
''' + line + '''
    Rectangle { id: below; Layout.fillWidth: true; implicitHeight: 40
      TextInput {
        id: searchField
        anchors.fill: parent
        activeFocusOnTab: true
        Keys.onPressed: function(event) { if (root.catchTab(event)) event.accepted = true }
      }
    }
  }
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
      root.searching = false; root.searchShowing = false; root.searchTyped = false
      root.unread = 0; root.unreadOnly = false; root.canMarkAllRead = false
      root.draftsOnly = false; root.draftCount = 0
      root.folder = ""; root.unknownCount = 0; root.spamCount = 0
      root.unknownUnread = 0; root.spamUnread = 0; root.railed = false
      root.readSync = null; root.readSyncExpanded = false
      root.blockedList = []; root.blockedDrawerOpen = false
      root.hostWidget = {bridgeHealth: {compatibility: "Compatible"}, savedRows: []}
      root.fontTitle = 14; root.fontCaption = 10; root.fontBodySmall = 11
      root.asked = []; root.went = 0
      navKeys.forceActiveFocus()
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

    function test_a_click_in_the_menu_stays_in_it() {
      openMenu()
      var steps = [["blipAvatarLarger", "avatar:60"], ["blipAvatarLarger", "avatar:64"], ["blipAvatarSmaller", "avatar:60"],
                   ["blipAvatarSizeValue", "avatar:56"]], want = []
      for (var i = 0; i < steps.length; i++) {
        mouseClick(findChild(moreMenu.contentItem, steps[i][0]))
        want.push(steps[i][1])
        compare(root.asked, want)
      }
      var size = findChild(moreMenu.contentItem, "blipAvatarSizeRow")
      mouseClick(size, 30, size.height / 2)
      root.avatarSize = 88
      mouseClick(findChild(moreMenu.contentItem, "blipAvatarLarger"))   // at its limit, a button does nothing
      for (var y = 0; y < moreMenu.contentItem.height; y++)      // the lines between the rows
        if (moreMenu.contentItem.itemAt(20, y) instanceof MenuSeparator) mouseClick(moreMenu.contentItem, 20, y)
      mouseClick(moreMenu.contentItem, 20, -3)                    // and its edge
      compare(root.asked, want)
      verify(moreMenu.opened)
    }
    function test_the_size_row_has_room_for_its_words_data() { return [{tag: "11", size: 11}, {tag: "13", size: 13}, {tag: "17", size: 17}] }
    function test_the_size_row_has_room_for_its_words(data) {
      root.fontBodySmall = data.size
      openMenu()
      var label = findChild(moreMenu.contentItem, "blipAvatarSizeLabel"), smaller = findChild(moreMenu.contentItem, "blipAvatarSmaller")
      var larger = findChild(moreMenu.contentItem, "blipAvatarLarger"), row = findChild(moreMenu.contentItem, "blipAvatarSizeRow")
      // asked until it is laid out with the new font
      tryVerify(function() { return !label.truncated && larger.mapToItem(row, larger.width, 0).x <= row.width
        && label.mapToItem(row, label.contentWidth, 0).x <= smaller.mapToItem(row, 0, 0).x }, 2000, "the words end before the button")
      verify(moreMenu.width <= root.width)
    }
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
            verify(moreBtn.mapToItem(column, moreBtn.width, 0).x <= w - 28, at)
            var parts = [unreadPill, stateText, unknownChip, backChip, markAllBtn, syncRow], end = 0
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
    function test_drafts_filter_appears_and_can_be_cleared() {
      root.draftCount = 2
      openMenu()
      mouseClick(row("Drafts (2)"))
      tryCompare(root, "draftsOnly", true)
      verify(unreadPill.visible)
      mouseClick(unreadPill)
      compare(root.draftsOnly, false)
      root.draftsOnly = true
      root.draftCount = 0
      compare(root.draftsOnly, false)
    }
    function test_a_folder_chip_and_its_menu_row_are_one_place() {
      var y = below.y
      root.unknownCount = 4
      root.unknownUnread = 2
      root.spamCount = 1
      // No room beside the status words: both lists are rows, and the line does not move.
      column.width = 220
      settle()
      compare(below.y, y)
      compare(unknownChip.visible, false)
      compare(backChip.visible, false)
      openMenu()
      verify(row("Unknown senders (4)") !== null)
      verify(row("Spam (1)") !== null)
      compare(row("Back to messages"), null)
      moreMenu.close()
      tryVerify(function() { return !moreMenu.visible })
      // Room enough: the chip takes the line and leaves the menu. Spam stays in the menu.
      column.width = 1100
      settle()
      compare(below.y, y)
      verify(unknownChip.visible)
      compare(unknownChip.label, "Unknown 2")
      compare(backChip.visible, false)
      openMenu()
      compare(row("Unknown senders (4)"), null)
      verify(row("Spam (1)") !== null)
      moreMenu.close()
      tryVerify(function() { return !moreMenu.visible })
      mouseClick(unknownChip)
      compare(root.folder, "unknown")
      settle()
      compare(below.y, y)
      compare(unknownChip.visible, false)
      verify(backChip.visible)
      compare(backChip.label, "Unknown \u2715")
      openMenu()
      compare(row("Back to messages"), null)
      compare(row("Unknown senders (4)"), null)
      moreMenu.close()
      tryVerify(function() { return !moreMenu.visible })
      // A rail has no title line, so the way back is the menu's row.
      root.railed = true
      settle()
      compare(backChip.visible, false)
      root.openMore(false)
      tryVerify(function() { return moreMenu.opened })
      verify(row("Back to messages") !== null)
      compare(row("Unknown senders (4)"), null)
      mouseClick(row("Back to messages"))
      compare(root.folder, "")
    }
    function test_with_no_unknown_senders_only_the_menu_says_spam() {
      // Messages is not screening: nobody is on a list of their own but Spam.
      root.spamCount = 2; root.spamUnread = 1
      column.width = 1100
      settle()
      compare(unknownChip.visible, false)
      compare(titleState.chipsShown, 0)
      openMenu()
      compare(row("Unknown senders (0)"), null)
      mouseClick(row("Spam (2)"))
      compare(root.folder, "spam")
      settle()
      verify(backChip.visible)
      compare(backChip.label, "Spam \u2715")
      mouseClick(backChip)
      compare(root.folder, "")
    }
    function test_a_list_that_empties_gives_way_to_messages() {
      root.unknownCount = 3; root.spamCount = 1
      root.folder = "unknown"
      root.unknownCount = 2; compare(root.folder, "unknown")
      root.spamCount = 0; compare(root.folder, "unknown")   // the other list's business
      root.unknownCount = 0; compare(root.folder, "")
      root.spamCount = 1; root.folder = "spam"
      root.spamCount = 0; compare(root.folder, "")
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
      var rows = ["Saved messages", "Saved", "Reminders", "Reminders", "Mac connection", "Mac connection"]
      for (var i = 0; i < rows.length; i += 2) {
        root.asked = []
        openMenu()
        mouseClick(row(rows[i]))
        compare(root.asked, [rows[i + 1]])
        tryVerify(function() { return !moreMenu.visible })
      }
      openMenu(); compare(row("Blocked senders (1)"), null); moreMenu.close()
      root.blockedList = ["+15550100001"]
      openMenu(); mouseClick(row("Blocked senders (1)"))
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
    readonly property var stops: [unreadPill, markAllBtn, syncRow, moreBtn, newBtn, appBtn, searchField]
    function test_tab_goes_round_blip_before_it_leaves() {
      messages(3); root.readSync = paused; settle()
      for (var i = 0; i < stops.length; i++) {
        keyClick(Qt.Key_Tab)
        verify(stops[i].activeFocus, "stop " + i)
        compare(root.went, 0)
      }
      keyClick(Qt.Key_Tab)                   // past the search field: the bar's next panel
      compare(root.went, 1)
      root.went = 0
      for (i = stops.length - 2; i >= 0; i--) {
        keyClick(Qt.Key_Backtab)
        verify(stops[i].activeFocus, "back at stop " + i)
      }
      keyClick(Qt.Key_Backtab)
      verify(navKeys.activeFocus)
      compare(root.went, 0)
      keyClick(Qt.Key_Backtab)               // and before the list, its previous one
      compare(root.went, -1)
    }
    function test_tab_with_a_search_typed_ends_on_the_results() {
      root.searchTyped = true
      keyClick(Qt.Key_Backtab)               // from the results: their field
      verify(searchField.activeFocus)
      keyClick(Qt.Key_Tab)
      verify(navKeys.activeFocus)
      compare(root.went, 0)
      keyClick(Qt.Key_Tab)
      compare(root.went, 1)
      root.went = 0
      moreBtn.forceActiveFocus()
      keyClick(Qt.Key_Backtab)               // the first button's neighbour is the results
      verify(navKeys.activeFocus)
    }
    function test_tab_passes_over_what_is_not_there() {
      keyClick(Qt.Key_Tab)
      verify(moreBtn.activeFocus)
    }
    function test_return_presses_the_button_once_and_never_the_row_behind() {
      messages(3); settle()
      keyClick(Qt.Key_Tab)
      keyClick(Qt.Key_Return)
      compare(root.unreadOnly, true)         // pressed twice, it would be off again
      wait(20)
      keyClick(Qt.Key_Space)
      compare(root.unreadOnly, false)
      compare(root.asked, [])
      wait(20)
      keyClick(Qt.Key_Down)                  // an arrow is the list's again
      verify(navKeys.activeFocus)
      keyClick(Qt.Key_Space)
      compare(root.asked, ["move", "open"])
    }
    function test_the_menu_by_keyboard() {
      keyClick(Qt.Key_Tab)
      keyClick(Qt.Key_Return)
      tryVerify(function() { return moreMenu.opened })
      compare(moreMenu.itemAt(moreMenu.currentIndex).text, "Saved messages")
      keyClick(Qt.Key_Down)
      keyClick(Qt.Key_Return)
      compare(root.asked, ["Reminders"])
      tryVerify(function() { return !moreMenu.visible })
      verify(moreBtn.activeFocus)            // the keyboard is back where it was
      root.asked = []                        // the rows that are not offered are not stops
      keyClick(Qt.Key_Return)
      tryVerify(function() { return moreMenu.opened })
      keyClick(Qt.Key_Down); keyClick(Qt.Key_Down)
      compare(moreMenu.itemAt(moreMenu.currentIndex).text, "Mac connection")
      keyClick(Qt.Key_Return)
      compare(root.asked, ["Mac connection"])
    }
    function test_a_button_that_goes_gives_the_keyboard_back() {
      messages(3); root.unreadOnly = true; settle()
      keyClick(Qt.Key_Tab)
      verify(unreadPill.activeFocus)
      messages(0)
      tryVerify(function() { return navKeys.activeFocus })
    }
    function test_reminders_still_to_come_are_counted() {
      root.hostWidget = {bridgeHealth: {compatibility: "Compatible"},
        savedRows: [{due: 5, notified: false}, {due: 5, notified: true}, {due: 0, notified: false}]}
      openMenu()
      verify(row("Reminders (1)") !== null)
    }
    function test_health_asks_for_a_look() {
      verify(versionLabel.visible)
      compare(versionLabel.text, "v9.8.7")
      compare(root.healthAsks, false)
      compare(healthNote.text, "9.8.7")
      root.hostWidget = {bridgeHealth: {stale: true}, savedRows: []}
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
        (dest / "BarIcon.qml").write_text((repo / "BarIcon.qml").read_text().replace("import qs.Commons", 'import "Style.js" as Style'))
        (dest / "tst_title_line.qml").write_text(harness(source.read_text(), (repo / "Panel.qml").read_text()))
        if os.environ.get("BLIP_KEEP_HARNESS"):
            shutil.copyfile(dest / "tst_title_line.qml", os.environ["BLIP_KEEP_HARNESS"])
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
