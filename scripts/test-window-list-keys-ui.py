#!/usr/bin/env python3
"""Press real keys on the app window's shipping key handlers under QtTest.

The window's list takes the popout's keys: j and k move (the arrows), Enter or
Space opens, n is New Message, u Mark as Unread, r refresh, a mark all read, /
searches and 1 to 9 open a row. u is one key for both directions, as Messages'
Shift-Command-U: Mark as Read on a row with unread, Mark as Unread otherwise. The popout has these from Omarchy's
PanelKeyCatcher; the window has none, so its own two handlers must give the
same answers, and must leave every letter to a field that has the keyboard.

The right pane shows the cursor row's conversation: moving peeks it, Enter puts
the keyboard in its draft, Esc from the draft leaves it beside the list as a
peek again (not being read), and Esc on a peek closes the window. Leaving
search or New Message peeks the cursor row again.

What runs here is cut out of the real files: BlipWindow.qml's two key handlers
(the FocusScope and the navCatcher inside it) and its navText, and from
BlipView.qml catchNavText, catchNavKey, handleTextKey, the peek and its commit,
openThread, markUnread, back and keepAsPeek, unwind, search and New Message in
and out, and the properties that gate all of it (editorActive, listShowing). The draft is a real TextArea carrying the shipping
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

FUNCTIONS = ("catchNavText", "catchNavKey", "catchEscape", "unwind", "focusDefault", "handleTextKey",
             "peekCursor", "commitPeek", "markRead", "isShowing", "openThread", "moveCursor",
             "cursorMoved", "activateCursor", "indexOfChat", "isSendable", "sendTargetFor", "isGroupId", "markUnread",
             "toggleRead", "markContextRead", "isDmChat", "macAddressable",
             "back", "keepAsPeek", "clearThread", "clearBubbleCursor", "closeShare", "endPeek",
             "startSearch", "exitSearch", "startNew", "exitNew")
PROPERTIES = ("editorActive", "cursorShown", "inThread", "listShowing", "restoredSendId")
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

    view = '''      Item {
        id: root
        anchors.fill: parent
        signal navigationFocusRequested()
        onNavigationFocusRequested: navCatcher.forceActiveFocus()

        property var threads: []
        property int cursor: -1
        property bool splitView: true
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
        property var drafts: ({})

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
        QtObject { id: searchWatch; property string lastQ: "" }
        QtObject { id: contactReview; property bool opened: false; function back() {} function forceActiveFocus() {} }
        QtObject { id: emojiPopup; property bool visible: false }
        QtObject { id: messageMenu; property bool visible: false; function close() {} }
        QtObject { id: contactMenu; property bool visible: false; function close() {} }
        QtObject { id: composerMenu; property bool visible: false }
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
          function markThreadRead(chat, seen, act) {
            root.reads = root.reads.concat([chat]); root.acts = root.acts.concat([String(act || "")])
            root.setUnread(chat, 0)
          }
          function markThreadUnread(chat) { root.unreads = root.unreads.concat([chat]); root.setUnread(chat, 1) }
          function refresh(deep, read) { root.refreshes++ }
        }
        Item { id: threadFlick; property real contentY: 0 }
        TextInput { id: searchField; width: 100; height: 20 }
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
    code = "\n".join(function(source, name) for name in FUNCTIONS)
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
    view = (view.replace("@FIELD@", "\n          ".join(field_lines))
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
    function init() {
      win.visible = true
      root.splitView = true
      root.online = true
      root.searching = false
      root.newMode = false
      root.shareUrl = ""
      root.attachCount = 0
      root.bubbleFocused = false
      root.loading = false
      root.rendered = true
      root.drafts = ({})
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
      return [{tag: "h", key: "h"}, {tag: "x", key: "x"}, {tag: "question", key: "?"}]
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
