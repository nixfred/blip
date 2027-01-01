#!/usr/bin/env python3
"""Press real keys on the app window's shipping key handlers under QtTest.

The window's list takes the popout's keys: j and k move (the arrows), Enter or
Space opens, n is New Message, u Mark as Unread, r refresh, a mark all read, /
searches and 1 to 9 open a row. u is one key for both directions, as Messages'
Shift-Command-U: Mark as Read on a row with unread, Mark as Unread otherwise. The popout has these from Omarchy's
PanelKeyCatcher; the window has none, so its own two handlers must give the
same answers, and must leave every letter to a field that has the keyboard.

The pinned conversations are a grid of tiles above the rows, and the arrows walk
them as one: Left and Right (h and l) are the tile beside, Up and Down (k and j)
the tile over and under, Down from the last row of tiles is the first row of the
list and Up from there is the tile it left. Where there is no tile to the right,
Right is what it was in the window: into the draft.

The right pane shows the cursor row's conversation: moving peeks it, Enter puts
the keyboard in its draft, Esc from the draft leaves it beside the list as a
peek again (not being read), and Esc on a peek closes the window. Leaving
search or New Message peeks the cursor row again.

What runs here is cut out of the real files: BlipWindow.qml's two key handlers
(the FocusScope and the navCatcher inside it) and its navText, and from
BlipView.qml catchNavText, catchNavKey, handleTextKey, the peek and its commit,
openThread, markUnread, back and keepAsPeek, unwind, search and New Message in
and out, and the properties that gate all of it (editorActive, listShowing). The pinned
grid is the shipping GridLayout and the head of its tile (what makes a tile the
cursor row, its place in the layout, its taps), so a key is checked against
where the tiles are drawn, and the cursor's own handler keeps the column Up and
Down aim for. The draft is a real TextArea carrying the shipping
field's own focus, text, readOnly and Esc lines, because the questions that
matter are what a real text field does with a key and what it lets through. Its
Enter is a stand-in that records what would be sent; the rest of the view is
stand-ins that record what they were asked, and a function the cut code calls
that nothing here defines is declared to do nothing.

Requires Qt 6's qmltestrunner and the QtQuick, QtQuick.Controls and QtTest QML
modules. Optional arguments run the same checks against another BlipView.qml
and BlipWindow.qml.
"""
from pathlib import Path
import os
import re
import shutil
import subprocess
import sys
import tempfile

FUNCTIONS = ("focusedButton", "pressFocused", "leaveButton", "catchNavText", "catchNavKey", "catchEscape", "unwind", "focusDefault", "handleTextKey",
             "peekCursor", "commitPeek", "markRead", "isShowing", "openThread", "moveCursor",
             "cursorMoved", "activateCursor", "indexOfChat", "isSendable", "sendTargetFor", "isGroupId", "markUnread",
             "toggleRead", "markContextRead", "isDmChat", "macAddressable",
             "back", "keepAsPeek", "clearThread", "clearBubbleCursor", "closeShare", "endPeek",
             "startSearch", "refocusSearch", "focusResults", "moveSearchCursor", "acceptSearchField", "searchFieldQuery", "catchTab", "exitSearch", "startNew", "exitNew")
PROPERTIES = ("editorActive", "cursorShown", "inThread", "listShowing", "restoredSendId", "cursorChat", "cursorRow",
              "pinnedThreads", "unpinnedThreads", "absentThread", "tiles", "tileCount", "pinColumns", "pinCount", "cursorPut", "pinGoal", "pinStepping")
FIELD_LINES = ("onActiveFocusChanged", "onTextChanged", "readOnly", "Keys.onEscapePressed")


def function(source, name, indent="  "):
    start = source.index(f"{indent}function {name}(")
    line = source[start:source.index("\n", start)]
    if line.rstrip().endswith("}"):      # a one-line function is its line
        return line
    return source[start:source.index(f"\n{indent}}}", start) + len(f"\n{indent}}}")]


def harness(source, window):
    def declared(name):
        # a declaration, and the deeper-indented lines its expression runs on to
        found = re.search(rf"^  (?:readonly )?property \w+ {name}:.*(?:\n    +\S.*)*", source, re.M)
        if not found:
            sys.exit(f"BlipView.qml no longer declares {name}")
        return found.group(0)

    # The draft field's own lines, from its declaration down to its key handler.
    start = source.index("id: composeField")
    field = source[start:source.index("Keys.onPressed", start)]
    field_lines = []
    for name in FIELD_LINES:
        found = re.search(rf"^( +){re.escape(name)}: .*$", field, re.M)
        if not found:
            sys.exit(f"the draft field no longer sets {name}")
        # A handler can span several lines. Copy through its closing brace
        # at the declaration's indentation, including any nested blocks.
        end = found.end()
        if found.group(0).rstrip().endswith("{"):
            closing = "\n" + found.group(1) + "}"
            end = field.index(closing, end) + len(closing)
        field_lines.append(field[found.start():end].strip())

    # The window's key handling: everything from the FocusScope to the view it
    # wraps. The view is replaced by the stand-in below, the handlers are not.
    start = window.index("  FocusScope {\n    id: scope")
    scope = window[start:window.index("      BlipView {", start)]
    if "onNavigationFocusRequested: navCatcher.forceActiveFocus()" not in window:
        sys.exit("BlipWindow.qml no longer returns list focus to navCatcher")
    nav_text = function(window, "navText")
    timer = re.search(r"^  Timer \{ id: peekTimer; .*$", source, re.M)
    if not timer:
        sys.exit("BlipView.qml no longer declares peekTimer on one line")
    # The cursor's own handler: it keeps the column Up and Down aim for.
    start = source.index("  onCursorChanged: {")
    cursor_changed = source[start:source.index("\n  }", start) + len("\n  }")]
    # The pinned grid, from its GridLayout down to the head of a tile: what
    # makes a tile the cursor row, its place in the layout and its taps. What
    # a tile draws (the avatar, the name) is a box of a fixed height here.
    start = source.index("            GridLayout {\n              id: pinnedGrid")
    grid = source[start:source.index("                  ColumnLayout {\n                    id: pinnedColumn", start)]
    for line in ("columns: root.pinColumns", "onHasCursorChanged: if (hasCursor) root.cursorRow = pinnedTile",
                 "TapHandler { onTapped: root.openThread(modelData) }"):
        if line not in grid:
            sys.exit(f"the pinned grid no longer says: {line}")
    grid = (grid.replace("Style.", "tokens.")
            + "                  Item { id: pinnedColumn; implicitHeight: 60 }\n"
            + "                }\n              }\n            }")

    view = '''      Item {
        id: root
        property bool editOpen: false
        property bool editHasKeys: false
        anchors.fill: parent
        signal navigationFocusRequested()
        onNavigationFocusRequested: navCatcher.forceActiveFocus()

        property var threads: []
        property int cursor: -1
        property bool splitView: true
        property bool railed: false
        property int rowsBuilt: unpinnedThreads.length
        property bool peeking: false
        property var active: null
        property bool online: true
        property bool searching: false
        property bool newMode: false
        property string shareUrl: ""
        property int attachCount: 0
        property bool bubbleFocused: false
        property int bubbleCursor: -1
        property var replyTarget: null
        property var focusedAudio: null
        property bool loading: false
        property bool rendered: true     // a conversation that is shown has loaded
        property bool readActive: true
        property string seenTs: "seen"
        readonly property var drafts: hostWidget.draftCache

        // what the rest of the view was asked to do
        property var shown: []
        property var reads: []
        property var unreads: []
        property var sent: []
        property int refreshes: 0
        property int allReads: 0
        function showThread(t) {
          active = t
          shown = shown.concat([String(t.chat)])
          composeField.text = drafts[String(t.chat)] || ""
          composeField.cursorPosition = composeField.length
        }
        function stopAudio() {}
        function clearAttachments() {}
        function leaveBubbles() {}
        function scrollCursorIntoView() {}
        function catchPagingKey(key) { return false }
        function markAllRead() { allReads++ }
        property int sheets: 0
        function showShortcuts() { sheets++ }
        property int appOpens: 0
        function openApp() { appOpens++ }
        QtObject { id: searchWatch; property string lastQ: "" }
        QtObject { id: contactReview; property bool opened: false; function back() {} function forceActiveFocus() {} }
        QtObject { id: emojiPopup; property bool visible: false }
        QtObject { id: gifPopup; property bool visible: false; function close() { visible = false } }
        QtObject { id: voiceRecorder; property bool active: false; property int stops: 0; function finish() { stops++; active = false } function cancel() { active = false } }
        QtObject { id: quickLook; property bool visible: false; function close() { visible = false } }
        QtObject { id: renameCard; property bool visible: false; function close() { visible = false } }
        QtObject { id: deleteCard; property bool visible: false; function close() { visible = false } }
        QtObject { id: historyKeys; property bool activeFocus: false }
        QtObject { id: messageMenu; property bool visible: false; function close() {} }
        QtObject { id: contactMenu; property bool visible: false; function close() {} }
        QtObject { id: moreMenu; property bool visible: false; function close() {} }
        QtObject { id: trackMenu; property bool visible: false; function close() { visible = false } }
        QtObject { id: composerMenu; property bool visible: false }
        QtObject { id: eventCard; property bool visible: false; function close() { visible = false } }
        property var blockConfirmTarget: null
        property bool blockedDrawerOpen: false
        function closeBlockConfirm() { blockConfirmTarget = null; focusDefault() }
        function closeBlockedDrawer() { blockedDrawerOpen = false; focusDefault() }
        property var acts: []
        // as BarWidget does at once, before the Mac answers: the row's count follows the gesture
        function setUnread(chat, n) {
          threads = threads.map(function(t) { return String(t.chat) === String(chat) ? Object.assign({}, t, {unread: n}) : t })
        }
        property QtObject hostWidget: QtObject {
          property var draftCache: ({})
          function markThreadRead(chat, seen, act) {
            root.reads = root.reads.concat([chat]); root.acts = root.acts.concat([String(act || "")])
            root.setUnread(chat, 0)
          }
          function markThreadUnread(chat) { root.unreads = root.unreads.concat([chat]); root.setUnread(chat, 1) }
          function refresh(deep, read) { root.refreshes++ }
        }
        Item { id: threadFlick; property real contentY: 0 }
        // what the pinned grid asks of the view around it
        QtObject { id: tokens; function space(n) { return n } property real cornerRadius: 4 }
        property color hoverFill: "#222222"
        property color selectedFill: "#333333"
        property var searchResults: []
        property bool historyOpen: false
        readonly property bool searchShowing: searching && searchResults.length > 0
        readonly property bool searchTyped: searching && searchField.text.trim() !== ""
        property var hits: []
        function openSearchHit(hit) { hits = hits.concat([hit.chat]) }
        property bool landMoving: false
        property var menus: []
        function openContactMenu(t) { menus = menus.concat([String(t.chat)]) }
        ColumnLayout {
          x: 0; y: 100; width: 320
@GRID@
        }
        TextInput { id: searchField; width: 100; height: 20
          Keys.onPressed: function(event) { if (root.catchTab(event)) event.accepted = true } }
        Item { id: button; activeFocusOnTab: true; property int presses: 0; signal clicked(); onClicked: presses++ }
        TextInput { id: newField; width: 100; height: 20 }
        TextArea {
          id: composeField
          width: 300; height: 80
          @FIELD@
          // Stand-in for the field's own Enter: what would be sent.
          Keys.onPressed: function(event) {
            if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter)
                && !(event.modifiers & Qt.ShiftModifier)) {
              event.accepted = true
              root.sent = root.sent.concat([text])
            }
          }
        }
        @TIMER@

        @PROPERTIES@
        @STANDINS@
        @NOOPS@
        @FUNCTIONS@
      }
    }
  }
'''
    code = "\n".join([cursor_changed] + [function(source, name) for name in FUNCTIONS])
    known = set(re.findall(r"^\s+(?:readonly )?property \w+ (\w+)", view, re.M)) | set(PROPERTIES)
    local = set(re.findall(r"\bvar (\w+)", code))
    # anything the cut code assigns that nothing here declares gets a stand-in
    # (comments are prose: "Right = into the right pane" assigns nothing)
    plain = re.sub(r"/\*.*?\*/|//[^\n]*", "", code, flags=re.S)
    assigned = set(re.findall(r"(?<![\w.])([a-z]\w*) = ", plain))
    standins = "\n        ".join(f"property var {name}" for name in sorted(assigned - known - local))
    # ... and anything it CALLS on the view that is neither cut out here nor
    # stood in for above does nothing: a function another change adds to
    # openThread or back is not this file's business
    called = set(re.findall(r"(?<![\w.])([a-z]\w*)\(", plain)) | set(re.findall(r"\broot\.([a-z]\w*)\(", plain))
    defined = set(FUNCTIONS) | set(re.findall(r"(?:function|signal) (\w+)\(", view + plain))
    language = {"function", "if", "for", "while", "switch", "return", "typeof", "catch",
                "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "qsTr"}
    noops = "\n        ".join(f"function {name}() {{}}" for name in sorted(called - defined - language - local))
    view = (view.replace("@GRID@", grid)
            .replace("@FIELD@", "\n          ".join(field_lines))
            .replace("@TIMER@", timer.group(0).strip())
            .replace("@PROPERTIES@", "\n".join(declared(name) for name in PROPERTIES))
            .replace("@STANDINS@", standins)
            .replace("@NOOPS@", noops)
            .replace("@FUNCTIONS@", code))

    # The view's own modules that the cut code calls, if any.
    modules = [(file, name) for file, name in re.findall(r'^import "(\w+\.mjs)" as (\w+)$', source, re.M)
               if re.search(rf"\b{name}\.", view)]
    imports = "\n".join(f'import "{file}" as {name}' for file, name in modules)

    template = '''import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtTest
@IMPORTS@
Item {
  id: top
  width: 800; height: 600
  // the handlers below say win.visible, win.navText and view.<function>
  QtObject {
    id: win
    property bool visible: true
@NAVTEXT@
  }
  readonly property Item view: root

@SCOPE@@VIEW@
  TestCase {
    name: "BlipWindowListKeys"
    when: windowShown
    readonly property string a: "+15550100001"
    readonly property string b: "+15550100002"
    readonly property string c: "+15550100003"
    function rows() {
      return [{chat: a, name: "A", last_ts: "2026-12-08T12:10:00Z"},
              {chat: b, name: "B", last_ts: "2026-12-08T12:05:00Z"},
              {chat: c, name: "C", last_ts: "2026-12-08T09:00:00Z"}]
    }
    /** `n` pinned conversations lead the list, as the collector sorts them, then the three rows. */
    function pinned(n) {
      var out = []
      for (var i = 0; i < n; i++)
        out.push({chat: "+1555020000" + i, name: "P" + i, pinned: true, last_ts: "2026-12-07T10:00:00Z"})
      root.threads = out.concat(rows())
      waitForRendering(top)
      compare(pinnedRepeater.count, n)
    }
    function tile(i) { return pinnedRepeater.itemAt(i) }
    /** The cursor is on tile `i`, and that tile is the row it would scroll to and draw marked. */
    function onTile(i) {
      compare(root.cursor, i)
      compare(root.cursorRow, tile(i))
    }
    function init() {
      win.visible = true
      root.splitView = true
      root.railed = false
      root.online = true
      root.searching = false
      root.searchResults = []
      root.newMode = false
      root.shareUrl = ""
      root.attachCount = 0
      root.bubbleFocused = false
      root.loading = false
      root.rendered = true
      root.hostWidget.draftCache = ({})
      messageMenu.visible = false
      root.blockConfirmTarget = null
      root.blockedDrawerOpen = false
      peekTimer.stop()
      root.peeking = false
      root.active = null
      composeField.text = ""
      searchField.text = ""
      newField.text = ""
      root.threads = rows()
      root.cursor = 0
      root.shown = []; root.reads = []; root.unreads = []; root.sent = []; root.acts = []
      root.refreshes = 0; root.allReads = 0
      navCatcher.forceActiveFocus()
      verify(navCatcher.activeFocus)
    }
    function test_enter_on_a_button_presses_it_not_the_row() {
      button.presses = 0
      button.forceActiveFocus()
      keyClick(Qt.Key_Return)
      compare(button.presses, 1)
      wait(20)
      keyClick(Qt.Key_Space)
      compare(button.presses, 2)
      compare(root.shown, [])
      keyClick(Qt.Key_Escape)                // back to the list, and the window stays
      verify(navCatcher.activeFocus)
      compare(win.visible, true)
      button.forceActiveFocus()
      keyClick(Qt.Key_Down)
      compare(root.cursor, 1)
      verify(navCatcher.activeFocus)
    }
    /** The cursor rests on a row and its conversation is beside the list. */
    function peekAt(i) {
      root.cursor = i
      peekTimer.stop()
      root.peekCursor()
      compare(root.peeking, true)
      compare(String(root.active.chat), String(root.threads[i].chat))
      verify(navCatcher.activeFocus)
    }
    /** Enter on the cursor row: the draft has the keyboard. */
    function intoDraft() {
      keyClick(Qt.Key_Return)
      tryVerify(function() { return composeField.activeFocus })
    }

    // ---- the list's keys, as in the popout
    function test_j_and_k_move_the_list() {
      peekAt(0)
      keyClick("j")
      compare(root.cursor, 1)
      verify(peekTimer.running)              // B is shown once the cursor rests, as with the arrows
      verify(navCatcher.activeFocus)
      keyClick("j")
      compare(root.cursor, 2)
      keyClick("k")
      compare(root.cursor, 1)
      peekTimer.stop(); root.peekCursor()
      compare(String(root.active.chat), b)
      compare(root.peeking, true)
      // moving is looking, not reading, and nothing was typed
      compare(root.reads.length, 0)
      compare(composeField.text, "")
      verify(!composeField.activeFocus)
    }
    function test_k_on_the_first_row_is_up() {
      peekAt(0)
      keyClick("k")                          // Up from the first row goes to the search field
      compare(root.searching, true)
      tryVerify(function() { return searchField.activeFocus })
      compare(root.cursor, 0)
    }
    function test_o_opens_the_window_from_the_popout_only() {
      root.appOpens = 0
      keyClick("o")
      compare(root.appOpens, 0)              // this is the window
      root.splitView = false
      keyClick("o"); keyClick("O")
      compare(root.appOpens, 2)
      root.newMode = true
      newField.forceActiveFocus()
      keyClick("o")                          // a field keeps its letters
      compare(root.appOpens, 2)
      compare(newField.text, "o")
    }
    function test_tab_goes_from_the_search_field_to_its_results() {
      root.hits = []
      keyClick("/")
      tryVerify(function() { return searchField.activeFocus })
      keyClick("m")
      root.searchResults = [{chat: "one"}, {chat: "two"}, {chat: "three"}]
      keyClick(Qt.Key_Tab)
      verify(navCatcher.activeFocus)
      compare(root.searchShowing, true)
      var before = root.cursor
      keyClick("j"); keyClick(Qt.Key_Down); keyClick("k")
      compare(root.searchCursor, 1)
      compare(root.cursor, before)           // the list behind the results stays where it was
      compare(searchField.text, "m")
      keyClick(Qt.Key_Return)
      compare(root.hits, ["two"])
      keyClick("/")                          // the field again, nothing lost
      verify(searchField.activeFocus)
      compare(searchField.text, "m")
      compare(root.searchResults.length, 3)
      compare(root.searchCursor, 1)
      keyClick(Qt.Key_Tab)
      keyClick(Qt.Key_Backtab)
      verify(searchField.activeFocus)
      keyClick(Qt.Key_Tab)
      keyClick("k"); keyClick("k")           // up from the first result is the field
      verify(searchField.activeFocus)
      keyClick(Qt.Key_Tab)
      keyClick(Qt.Key_Escape)
      compare(root.searching, false)
      compare(searchField.text, "")
      verify(navCatcher.activeFocus)
      compare(win.visible, true)
    }
    function test_n_is_new_message_data() { return [{tag: "n", key: "n"}, {tag: "N", key: "N"}] }
    function test_n_is_new_message(data) {
      peekAt(0)
      keyClick(data.key)
      compare(root.newMode, true)
      tryVerify(function() { return newField.activeFocus })
      compare(newField.text, "")
      compare(composeField.text, "")
      compare(root.reads.length, 0)
    }
    function test_u_marks_the_cursor_row_unread_data() { return [{tag: "u", key: "u"}, {tag: "U", key: "U"}] }
    function test_u_marks_the_cursor_row_unread(data) {
      peekAt(1)
      keyClick(data.key)
      compare(root.unreads, [b])
      compare(root.reads.length, 0)
      compare(composeField.text, "")
    }
    function test_u_on_an_unread_row_marks_it_read_data() { return [{tag: "u", key: "u"}, {tag: "U", key: "U"}] }
    function test_u_on_an_unread_row_marks_it_read(data) {
      root.setUnread(b, 2)
      peekAt(1)
      keyClick(data.key)
      compare(root.reads, [b])
      compare(root.acts, ["read"])           // a direct message: the Mac is told, as from the menu
      compare(root.unreads.length, 0)
      compare(root.threads[1].unread, 0)
      compare(String(root.active.chat), b)   // still beside the list, and now being read
      compare(root.peeking, false)
      verify(navCatcher.activeFocus)
      compare(composeField.text, "")
    }
    function test_u_on_a_group_marks_the_group_unread_and_read_under_its_own_id_data() {
      return [{tag: "32 hex", group: "0123456789abcdef0123456789abcdef"}, {tag: "chat digits", group: "chat900000000000000001"}]
    }
    function test_u_on_a_group_marks_the_group_unread_and_read_under_its_own_id(data) {
      // Off for a group until 2026-12-16. The Mac selects a group by the id it has: `b`, its last
      // speaker, is named in nothing.
      root.threads = [rows()[0], {chat: data.group, handle: b, name: "B & C", last_ts: "2026-12-08T12:05:00Z"}, rows()[2]]
      peekAt(1)
      keyClick("u")
      compare(root.unreads, [data.group])
      compare(root.threads[1].unread, 1)
      keyClick("u")
      compare(root.reads, [data.group])
      compare(root.acts, ["read"])           // the Mac is told, as for a direct message
      compare(root.threads[1].unread, 0)
    }
    function test_u_on_a_sender_that_is_a_name_marks_nothing_unread() {
      // no link selects it on the Mac, so the menu shows the row off and the key does nothing
      root.threads = [rows()[0], {chat: "TRAILBANK", handle: "TRAILBANK", name: "Trail Bank", last_ts: "2026-12-08T12:05:00Z"}, rows()[2]]
      peekAt(1)
      keyClick("u")
      compare(root.unreads.length, 0)
      compare(root.reads.length, 0)
      root.setUnread("TRAILBANK", 1)
      keyClick("u")                          // read here, with nothing for the Mac to do
      compare(root.reads, ["TRAILBANK"])
      compare(root.acts, [""])
    }
    function test_u_again_marks_it_unread_and_it_is_a_peek_again() {
      root.setUnread(b, 2)
      peekAt(1)
      keyClick("u")
      keyClick("u")
      compare(root.reads, [b])
      compare(root.unreads, [b])
      compare(root.threads[1].unread, 1)
      compare(String(root.active.chat), b)
      compare(root.peeking, true)
      tryVerify(function() { return navCatcher.activeFocus })
      keyClick("u")                          // and round again
      compare(root.reads, [b, b])
    }
    function test_u_on_an_unread_row_that_is_not_on_screen() {
      root.setUnread(c, 1)
      peekAt(0)
      peekTimer.stop()
      root.cursor = 2                        // the cursor has moved; its conversation is not shown yet
      keyClick("u")
      compare(root.reads, [c])
      compare(String(root.active.chat), a)   // the one on screen is untouched, still only peeked
      compare(root.peeking, true)
    }
    function test_the_slash_searches() {
      peekAt(0)
      keyClick("/")
      compare(root.searching, true)
      tryVerify(function() { return searchField.activeFocus })
      compare(searchField.text, "")
    }
    function test_a_digit_opens_that_row() {
      peekAt(0)
      keyClick("2")
      compare(String(root.active.chat), b)
      compare(root.cursor, 1)
      tryVerify(function() { return composeField.activeFocus })
      compare(composeField.text, "")
    }
    function test_r_refreshes_data() { return [{tag: "r", key: "r"}, {tag: "R", key: "R"}] }
    function test_r_refreshes(data) {
      peekAt(0)
      keyClick(data.key)
      compare(root.refreshes, 1)
      compare(composeField.text, "")
      compare(root.reads.length, 0)
    }
    function test_a_marks_all_read_data() { return [{tag: "a", key: "a"}, {tag: "A", key: "A"}] }
    function test_a_marks_all_read(data) {
      peekAt(0)
      keyClick(data.key)
      compare(root.allReads, 1)
      compare(composeField.text, "")
    }
    function test_shift_u_marks_all_read_and_caps_lock_does_not() {
      var before = root.allReads
      keyClick(Qt.Key_U, Qt.ShiftModifier)
      compare(root.allReads, before + 1)
      keyClick("U")                              // Caps Lock: the letter without the key
      compare(root.allReads, before + 1)
    }
    function test_the_question_mark_shows_the_keys() {
      var before = root.sheets
      keyClick("?")
      compare(root.sheets, before + 1)
    }
    function test_space_opens_the_cursor_row() {
      peekAt(1)
      keyClick(Qt.Key_Space)
      tryVerify(function() { return composeField.activeFocus })
      compare(root.peeking, false)
      compare(root.reads, [b])
      compare(composeField.text, "")         // and no space in the draft
    }
    function test_arrows_still_move() {
      peekAt(0)
      keyClick(Qt.Key_Down)
      compare(root.cursor, 1)
      keyClick(Qt.Key_Up)
      compare(root.cursor, 0)
    }
    function test_no_chord_moves_or_jumps_data() {
      // Shift+J as a keyboard sends it, text "J" (QtTest's own Shift+J says "j"),
      // and K the same: upper case is not a move, as in the popout
      return [{tag: "J", key: "J", mods: Qt.NoModifier},
              {tag: "K", key: "K", mods: Qt.NoModifier},
              {tag: "Ctrl+J", key: Qt.Key_J, mods: Qt.ControlModifier},
              {tag: "Ctrl+K", key: Qt.Key_K, mods: Qt.ControlModifier},
              {tag: "Alt+J", key: Qt.Key_J, mods: Qt.AltModifier},
              {tag: "Super+K", key: Qt.Key_K, mods: Qt.MetaModifier},
              // the window's old chords for New Message and Mark as Unread are gone
              {tag: "Ctrl+N", key: Qt.Key_N, mods: Qt.ControlModifier},
              {tag: "Ctrl+U", key: Qt.Key_U, mods: Qt.ControlModifier}]
    }
    function test_no_chord_moves_or_jumps(data) {
      peekAt(1)
      keyClick(data.key, data.mods)
      compare(root.cursor, 1)
      compare(root.newMode, false); compare(root.searching, false); compare(root.unreads.length, 0)
      compare(composeField.text, "")
      verify(!composeField.activeFocus)
      verify(!peekTimer.running)
    }
    function test_other_letters_do_nothing_in_the_list_data() {
      return [{tag: "z", key: "z"}, {tag: "x", key: "x"}, {tag: "question", key: "?"}]
    }
    function test_other_letters_do_nothing_in_the_list(data) {
      peekAt(0)
      keyClick(data.key)
      compare(root.cursor, 0)
      compare(composeField.text, "")
      verify(!composeField.activeFocus)
      compare(root.peeking, true)
      compare(root.reads.length, 0)
    }

    // ---- the pinned tiles are a grid to the keys
    function test_the_tiles_are_drawn_where_the_keys_take_them_to_be() {
      pinned(6)
      compare(pinnedGrid.columns, root.pinColumns)
      compare(root.pinCount, 6)
      for (var i = 0; i < 6; i++) {
        // tile i is in row i / columns, column i % columns: beside what Right reaches, under what Up reaches
        if (i % 3 > 0) { verify(tile(i).x > tile(i - 1).x); compare(tile(i).y, tile(i - 1).y) }
        if (i >= 3) { compare(tile(i).x, tile(i - 3).x); verify(tile(i).y > tile(i - 3).y) }
      }
    }
    function test_the_rail_is_one_column_of_everyone() {
      pinned(2)
      root.railed = true
      waitForRendering(top)
      compare(pinnedGrid.columns, 1)
      compare(pinnedRepeater.count, 5)       // the pins, then the rows, as tiles
      for (var i = 0; i < 5; i++) {
        compare(String(tile(i).modelData.chat), String(root.threads[i].chat))
        if (i > 0) { compare(tile(i).x, tile(i - 1).x); verify(tile(i).y > tile(i - 1).y) }
      }
      peekAt(0)
      for (i = 1; i < 5; i++) { keyClick(i % 2 ? Qt.Key_Down : Qt.Key_J); onTile(i) }
      keyClick(Qt.Key_Up); onTile(3)
      // and back: the pins are tiles, the rest are rows
      root.railed = false
      waitForRendering(top)
      compare(pinnedGrid.columns, 3)
      compare(pinnedRepeater.count, 2)
      compare(root.cursor, 3)
    }
    function test_the_arrows_go_to_the_tile_that_way() {
      pinned(6)
      peekAt(0)
      keyClick(Qt.Key_Right); onTile(1)
      verify(peekTimer.running)              // looked at once the cursor rests, as any move
      keyClick(Qt.Key_Down); onTile(4)
      keyClick(Qt.Key_Left); onTile(3)
      keyClick(Qt.Key_Up); onTile(0)
      keyClick(Qt.Key_Right); keyClick(Qt.Key_Right); onTile(2)
      keyClick(Qt.Key_Down); onTile(5)
      // moving is looking, not reading, and the keyboard never left the list
      verify(navCatcher.activeFocus)
      verify(!composeField.activeFocus)
      compare(root.reads.length, 0)
      compare(root.searching, false)
    }
    function test_h_j_k_and_l_are_the_arrows() {
      pinned(6)
      peekAt(0)
      keyClick("l"); onTile(1)
      keyClick("j"); onTile(4)
      keyClick("h"); onTile(3)
      keyClick("k"); onTile(0)
      compare(composeField.text, "")
      verify(navCatcher.activeFocus)
    }
    function test_a_tile_moved_to_is_shown_beside_the_list_unread() {
      pinned(6)
      peekAt(0)
      keyClick(Qt.Key_Right)
      peekTimer.stop(); root.peekCursor()
      compare(String(root.active.chat), String(root.threads[1].chat))
      compare(root.peeking, true)
      compare(root.reads.length, 0)
    }
    function test_left_at_the_start_of_a_row_of_tiles_stays_data() {
      return [{tag: "Left", key: Qt.Key_Left}, {tag: "h", key: "h"}]
    }
    function test_left_at_the_start_of_a_row_of_tiles_stays(data) {
      pinned(6)
      peekAt(3)                              // not back onto the end of the row above
      keyClick(data.key); onTile(3)
      verify(navCatcher.activeFocus)
      verify(!peekTimer.running)
    }
    function test_right_past_the_last_tile_of_a_row_is_the_draft() {
      pinned(6)
      peekAt(2)
      keyClick(Qt.Key_Right)                 // no tile there: Right is the window's, into the pane
      tryVerify(function() { return composeField.activeFocus })
      compare(root.cursor, 2)
      compare(root.peeking, false)
    }
    function test_l_past_the_last_tile_of_a_row_does_nothing() {
      pinned(6)
      peekAt(2)
      keyClick("l"); onTile(2)               // the letter is the tile beside, and nothing more
      verify(navCatcher.activeFocus)
      verify(!composeField.activeFocus)
      compare(root.peeking, true)
    }
    function test_down_from_the_tiles_is_the_first_row_and_up_is_the_tile_it_left_data() {
      return [{tag: "first column", from: 3}, {tag: "second", from: 4}, {tag: "third", from: 5}]
    }
    function test_down_from_the_tiles_is_the_first_row_and_up_is_the_tile_it_left(data) {
      pinned(6)
      peekAt(data.from)
      keyClick(Qt.Key_Down)
      compare(root.cursor, 6)
      compare(root.cursorChat, a)
      keyClick(Qt.Key_Down)
      compare(root.cursor, 7)
      keyClick(Qt.Key_Up); keyClick(Qt.Key_Up)
      onTile(data.from)
    }
    function test_up_from_the_first_row_with_no_column_chosen_is_the_first_tile_of_the_last_row() {
      pinned(6)
      peekAt(6)                              // put on the row: an open that landed there, a click
      keyClick(Qt.Key_Up); onTile(3)
    }
    function test_a_short_last_row_of_tiles() {
      pinned(5)                              // 0 1 2 over 3 4
      peekAt(2)
      keyClick(Qt.Key_Down); onTile(4)       // none under the third: the last tile
      keyClick(Qt.Key_Up); onTile(2)         // and back to the one it left, not the one over the last
      keyClick(Qt.Key_Down); keyClick(Qt.Key_Down)
      compare(root.cursor, 5)                // the first row
      keyClick(Qt.Key_Up); onTile(4)
      keyClick(Qt.Key_Left); onTile(3)       // a column chosen with Left is the one Up keeps
      keyClick(Qt.Key_Up); onTile(0)
    }
    function test_up_from_the_top_row_of_tiles_is_the_search_field_data() {
      return [{tag: "first tile", from: 0, key: Qt.Key_Up}, {tag: "second", from: 1, key: Qt.Key_Up},
              {tag: "third, k", from: 2, key: "k"}]
    }
    function test_up_from_the_top_row_of_tiles_is_the_search_field(data) {
      pinned(6)
      peekAt(data.from)
      keyClick(data.key)
      compare(root.searching, true)
      tryVerify(function() { return searchField.activeFocus })
      compare(root.cursor, data.from)        // Esc comes back to the tile it left
    }
    function test_a_row_has_no_tile_beside_it_data() {
      return [{tag: "Left", key: Qt.Key_Left}, {tag: "h", key: "h"}, {tag: "l", key: "l"}]
    }
    function test_a_row_has_no_tile_beside_it(data) {
      pinned(6)
      peekAt(7)
      keyClick(data.key)
      compare(root.cursor, 7)
      verify(navCatcher.activeFocus)
      verify(!composeField.activeFocus)
      compare(composeField.text, "")
      compare(root.peeking, true)
    }
    function test_right_on_a_row_is_still_the_draft() {
      pinned(6)
      peekAt(7)
      keyClick(Qt.Key_Right)
      tryVerify(function() { return composeField.activeFocus })
      compare(root.cursor, 7)
    }
    function test_a_list_without_tiles_is_the_list_it_was() {
      peekAt(1)                              // three rows, nothing pinned
      keyClick(Qt.Key_Left); compare(root.cursor, 1)
      keyClick("h"); compare(root.cursor, 1)
      keyClick("l"); compare(root.cursor, 1)
      verify(navCatcher.activeFocus)
      keyClick(Qt.Key_Down); compare(root.cursor, 2)
      keyClick(Qt.Key_Down); compare(root.cursor, 2)   // the end: it stops
      keyClick(Qt.Key_Up); keyClick(Qt.Key_Up); compare(root.cursor, 0)
    }
    function test_the_popouts_catcher_asks_the_same_function() {
      // Panel.qml's onMoveRequested hands the catcher's (dx, dy) over as moveCursor(dy, dx)
      pinned(6)
      peekAt(0)
      compare(root.moveCursor(0, 1), true); onTile(1)
      compare(root.moveCursor(1, 0), true); onTile(4)
      compare(root.moveCursor(0, -1), true); onTile(3)
      compare(root.moveCursor(0, -1), false); onTile(3)   // no tile that way
      compare(root.moveCursor(-1, 0), true); onTile(0)
      compare(root.moveCursor(1), true); onTile(3)        // a caller that only ever stepped down
    }
    function test_a_click_on_a_tile_is_where_up_and_down_start() {
      pinned(6)
      peekAt(6)
      mouseClick(tile(2))                    // opens it, as before, and puts the cursor there
      compare(root.cursor, 2)
      tryVerify(function() { return composeField.activeFocus })
      keyClick(Qt.Key_Escape)                // back to the list, the conversation beside it
      tryVerify(function() { return navCatcher.activeFocus })
      keyClick(Qt.Key_Down); onTile(5)       // the third column, the one clicked
    }

    // ---- Enter to the draft, Esc back to the list
    function test_enter_puts_the_keyboard_in_the_draft() {
      peekAt(0)
      intoDraft()
      compare(root.peeking, false)           // the draft's focus commits the peek
      compare(root.reads, [a])
      compare(root.sent.length, 0)           // Enter on the list opens; it never sends
      compare(composeField.text, "")
    }
    function test_the_draft_keeps_every_letter() {
      peekAt(0)
      intoDraft()
      keyClick("j"); keyClick("k"); keyClick("n"); keyClick("u"); keyClick("/"); keyClick("2")
      compare(composeField.text, "jknu/2")
      compare(root.cursor, 0)
      compare(root.newMode, false); compare(root.searching, false); compare(root.unreads.length, 0)
      compare(String(root.active.chat), a)
      keyClick(Qt.Key_Return)
      compare(root.sent, ["jknu/2"])
    }
    function test_an_empty_draft_keeps_its_letters_too_data() {
      return [{tag: "j", key: "j"}, {tag: "k", key: "k"}, {tag: "n", key: "n"}, {tag: "u", key: "u"},
              {tag: "r", key: "r"}, {tag: "a", key: "a"}, {tag: "1", key: "1"}, {tag: "space", key: " "}]
    }
    function test_an_empty_draft_keeps_its_letters_too(data) {
      peekAt(0)
      intoDraft()
      keyClick(data.key)
      compare(composeField.text, data.key)
      compare(root.cursor, 0)
      compare(root.newMode, false); compare(root.unreads.length, 0)
      compare(root.refreshes, 0); compare(root.allReads, 0)
      compare(String(root.active.chat), a)
    }
    function test_escape_from_the_draft_leaves_the_conversation_beside_the_list() {
      peekAt(1)
      intoDraft()
      compare(root.reads, [b])
      keyClick("h"); keyClick("i")
      keyClick(Qt.Key_Escape)
      // still on screen, as a peek of its own row: not being read any more
      compare(String(root.active.chat), b)
      compare(root.peeking, true)
      compare(root.cursor, 1)
      compare(composeField.text, "hi")      // the draft stays in its field
      compare(root.drafts[b], "hi")
      compare(win.visible, true)
      tryVerify(function() { return navCatcher.activeFocus })
      compare(root.reads, [b])               // and nothing was marked again
      // the list's keys work at once, and the pane follows the cursor
      keyClick("j")
      compare(root.cursor, 2)
      tryVerify(function() { return String(root.active.chat) === c })
      compare(root.peeking, true)
      compare(root.reads, [b])
    }
    function test_enter_after_escape_goes_back_into_the_same_draft() {
      peekAt(0)
      intoDraft()
      keyClick("x")
      keyClick(Qt.Key_Escape)
      tryVerify(function() { return navCatcher.activeFocus })
      intoDraft()
      compare(String(root.active.chat), a)
      compare(composeField.text, "x")
      compare(root.shown, [a])               // the conversation on screen was not loaded again
    }
    function test_escape_on_a_peek_closes_the_window() {
      peekAt(0)
      keyClick(Qt.Key_Escape)
      compare(win.visible, false)
    }
    function test_escape_on_the_list_closes_the_window() {
      keyClick(Qt.Key_Escape)
      compare(win.visible, false)
    }
    function test_u_on_the_conversation_beside_the_list_keeps_it_there() {
      peekAt(1)
      intoDraft()
      keyClick(Qt.Key_Escape)
      tryVerify(function() { return navCatcher.activeFocus })
      keyClick("u")
      compare(root.unreads, [b])
      compare(String(root.active.chat), b)   // still beside the list, and only peeked
      compare(root.peeking, true)
      compare(root.reads, [b])               // the one read was Enter's, before the u
    }
    function test_a_conversation_with_no_row_closes_and_the_cursor_row_shows() {
      root.cursor = 1
      root.showThread({chat: "+15550100009", name: "New", last_ts: "2026-12-08T12:20:00Z"})
      composeField.forceActiveFocus()
      verify(composeField.activeFocus)
      keyClick(Qt.Key_Escape)
      tryVerify(function() { return root.active !== null && String(root.active.chat) === b })
      compare(root.peeking, true)
      tryVerify(function() { return navCatcher.activeFocus })
    }
    function test_leaving_search_shows_the_cursor_row() {
      root.cursor = 1
      keyClick("/")
      tryVerify(function() { return searchField.activeFocus })
      compare(root.active, null)
      keyClick(Qt.Key_Escape)
      compare(root.searching, false)
      tryVerify(function() { return root.active !== null && String(root.active.chat) === b })
      compare(root.peeking, true)
      compare(root.reads.length, 0)
    }
    function test_leaving_new_message_shows_the_cursor_row() {
      peekAt(2)
      keyClick("n")
      tryVerify(function() { return newField.activeFocus })
      compare(root.active, null)             // a peek gives way to the new-message field
      wait(400)
      compare(root.active, null)             // and does not come back under it
      keyClick(Qt.Key_Escape)
      compare(root.newMode, false)
      tryVerify(function() { return root.active !== null && String(root.active.chat) === c })
      compare(root.peeking, true)
    }
    function test_leaving_search_keeps_a_conversation_opened_on_purpose() {
      peekAt(0)
      intoDraft()
      root.cursor = 0
      root.startSearch()
      tryVerify(function() { return searchField.activeFocus })
      keyClick(Qt.Key_Escape)
      wait(400)
      compare(String(root.active.chat), a)
      compare(root.peeking, false)
    }

    // ---- what keeps its own keys
    function test_a_read_only_draft_holds_its_keys_as_in_the_popout() {
      root.online = false                    // the draft cannot be typed into
      peekAt(0)
      intoDraft()
      compare(composeField.readOnly, true)
      keyClick("n"); keyClick("/"); keyClick("2"); keyClick("j"); keyClick("a")
      compare(root.newMode, false); compare(root.searching, false)
      compare(root.cursor, 0)
      compare(String(root.active.chat), a)
      compare(root.allReads, 0)
      compare(composeField.text, "")
      keyClick(Qt.Key_Escape)                // back on the list, they are the list's again
      tryVerify(function() { return navCatcher.activeFocus })
      keyClick("j")
      compare(root.cursor, 1)
    }
    function test_a_queued_file_does_not_stop_the_list() {
      peekAt(0)
      root.attachCount = 1                   // the list has the keyboard, not the caption
      keyClick(Qt.Key_Down)
      compare(root.cursor, 1)
      keyClick("j")                          // the letters move it exactly as the arrows do
      compare(root.cursor, 2)
    }
    function test_the_search_field_keeps_its_letters() {
      peekAt(0)
      keyClick("/")
      tryVerify(function() { return searchField.activeFocus })
      keyClick("j"); keyClick("k"); keyClick("n"); keyClick("u")
      compare(searchField.text, "jknu")
      compare(root.cursor, 0)
      compare(root.newMode, false); compare(root.unreads.length, 0)
    }
    function test_the_new_message_field_keeps_its_letters() {
      peekAt(0)
      keyClick("n")
      tryVerify(function() { return newField.activeFocus })
      keyClick("j"); keyClick("k"); keyClick("u")
      compare(newField.text, "jku")
      compare(root.cursor, 0)
      compare(root.unreads.length, 0)
    }
    function test_a_selected_bubble_keeps_its_keys() {
      peekAt(0)
      root.bubbleFocused = true
      keyClick("j")
      compare(root.cursor, 0)
      keyClick("n")
      compare(root.newMode, false)
    }
    function test_a_menu_over_the_list_keeps_its_keys() {
      peekAt(0)
      messageMenu.visible = true
      keyClick("j")
      compare(root.cursor, 0)
      keyClick("u")
      compare(root.unreads.length, 0)
    }
    // the block confirmation and the blocked list are over the list too: editorActive names them
    function test_a_block_popup_keeps_its_keys_and_esc_closes_it_not_the_window() {
      peekAt(0)
      root.blockConfirmTarget = ({ chat: "+15550100001" })
      keyClick("j")
      compare(root.cursor, 0)
      keyClick("u")
      compare(root.unreads.length, 0)
      keyClick(Qt.Key_Escape)
      compare(root.blockConfirmTarget, null)
      compare(win.visible, true)
      root.blockedDrawerOpen = true
      keyClick("n")
      compare(root.newMode, false)
      keyClick(Qt.Key_Down)
      compare(root.cursor, 0)
      keyClick(Qt.Key_Escape)
      compare(root.blockedDrawerOpen, false)
      compare(win.visible, true)
      // and with both gone the list has its keys back
      keyClick("j")
      compare(root.cursor, 1)
    }
  }
}
'''
    return (template.replace("@IMPORTS@", imports).replace("@NAVTEXT@", nav_text)
            .replace("@SCOPE@", scope).replace("@VIEW@", view),
            [file for file, _ in modules])


def main():
    repo = Path(__file__).resolve().parents[1]
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else repo / "BlipView.qml"
    window = Path(sys.argv[2]) if len(sys.argv) > 2 else repo / "BlipWindow.qml"
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(path) for path in (
            Path("/usr/lib/qt6/bin/qmltestrunner"),
            Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-window-keys-ui-") as directory:
        dest = Path(directory)
        test, modules = harness(source.read_text(), window.read_text())
        for module in modules:
            shutil.copyfile(source.parent / module, dest / module)
        (dest / "tst_window_list_keys.qml").write_text(test)
        if os.environ.get("BLIP_KEEP_HARNESS"):
            shutil.copyfile(dest / "tst_window_list_keys.qml", os.environ["BLIP_KEEP_HARNESS"])
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen",
                 "QT_QPA_PLATFORMTHEME": "generic", "QT_QUICK_CONTROLS_STYLE": "Basic"},
            check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
