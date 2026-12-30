#!/usr/bin/env python3
"""Run BlipView's shipping "what an open shows" code under QtTest.

Opening Blip puts the list cursor on the conversation the newest received
message is in (list-landing.ts). The cursor is an index, and the list an open
starts with is rarely the one it ends with, so the view remembers the CHAT and
keeps the cursor on it until the reader does something of their own. And a
popout hidden on a conversation comes back on that conversation instead.

And every open reads again where the bar icon is: Omarchy's panel does not
notice an icon that was dragged to another place on the bar.

Everything that decides that is cut out of the real files and run against the
real ListLanding.mjs: Panel.qml's open() and seatAnchor(), and from BlipView.qml resetToList,
land, settleLanding, endLanding, resume, pushReload, the onCursorChanged,
onThreadsChanged and onSurfaceOpenChanged handlers, and the reader's own ways
of moving (moveCursor, openThread, startSearch, startNew, the peek). Only what
they call into the rest of the view is a stand-in.

Requires Qt 6's qmltestrunner and the QtQuick/QtTest QML modules. Optional
arguments run the same checks against another BlipView.qml and Panel.qml.
"""
from pathlib import Path
import os
import re
import shutil
import subprocess
import sys
import tempfile

FUNCTIONS = ("land", "endLanding", "settleLanding", "resume", "resetToList", "pushReload", "noteActivity",
             "dismissTransients",
             "moveCursor", "cursorMoved", "activateCursor", "indexOfChat", "isShowing", "openThread",
             "peekCursor", "endPeek", "startSearch", "startNew")
HANDLERS = ("onCursorChanged", "onThreadsChanged", "onSurfaceOpenChanged")
PROPERTIES = ("landWanted", "landChat", "landMoving", "landScrolls", "resumable",
              # what the arrows ask of the pinned tiles (moveCursor and the cursor's handler read them)
              "pinColumns", "pinCount", "cursorPut", "pinGoal", "pinStepping")


def harness(source, panel):
    def function(name, text=source):
        start = text.index(f"  function {name}(")
        line = text[start:text.index("\n", start)]
        if line.rstrip().endswith("}"):      # a one-line function is its line
            return line
        return text[start:text.index("\n  }", start) + len("\n  }")]

    def handler(name):
        start = source.index(f"  {name}: {{")
        return source[start:source.index("\n  }", start) + len("\n  }")]

    def declared(name):
        found = re.search(rf"^  (?:readonly )?property \w+ {name}: .*$", source, re.M)
        if not found:
            sys.exit(f"BlipView.qml no longer declares {name}")
        return found.group(0)

    template = '''import QtQuick
import QtTest
import "ListLanding.mjs" as ListLanding
import "ListKeys.mjs" as ListKeys
Item {
    id: root
    width: 400; height: 600
    property var threads: []
    property alias allThreads: root.threads      // never behind `threads`, as in the view
    property int cursor: -1
    property bool splitView: false
    property bool railed: false
    property bool peeking: false
    property var active: null
    property bool surfaceOpen: false
    property bool cursorShown: true
    readonly property bool inThread: active !== null && !contactReview.opened
    readonly property bool listShowing: splitView || !inThread

    // what the rest of the view was asked to do
    property var shown: []
    property int scrolls: 0
    property var loads: []
    property int refreshes: 0
    function scrollCursorIntoView() { scrolls++ }
    function ensureRows(n) { return false }
    function showThread(t) { active = t; shown = shown.concat([String(t.chat)]) }
    function clearThread() { peekTimer.stop(); peeking = false; active = null }
    function stopAudio() {}
    function closeShare() {}
    function exitSearch() { searching = false }
    function retryBareAvatars() {}
    function requestThreadLoad(chat) { loads = loads.concat([chat]) }

    property int rowBudget: 24
    property int rowBatch: 24
    property bool searching: false
    property bool searchShowing: false
    property bool onResults: false
    property int searchCursor: 0
    property var searchResults: []
    property bool historyOpen: false
    // a sheet in a window that is gone: it says it is not visible, and is there again with the window
    component Sheet: QtObject { readonly property bool visible: false; property bool up: false; function close() { up = false } }
    Sheet { id: shortcutSheet }
    Sheet { id: settingsSheet }
    Sheet { id: inbox }
    function moveSearchCursor(dy) {}
    function acceptSearchField() {}
    function refocusSearch() { startSearch() }
    property bool newMode: false
    property string activeLastTs: ""
    property string activeActivityTs: ""
    property string threadRunningChat: ""
    property string pendingThreadChat: ""
    property bool pushPending: false
    property bool newBelow: false
    property var replyRows: []
    property bool pinToBottom: false
    property Item placeItem: null
    // a conversation that is shown has loaded (openThread reloads a peek whose load failed)
    property bool rendered: true
    property bool loading: false
    QtObject { id: contactReview; property bool opened: false; property var selectedCard: null; property string savingHandle: "" }
    QtObject { id: contactMenu; function close() {} }
    QtObject { id: voiceRecorder; property bool active: false; property int stops: 0; function finish() { stops++; active = false } function cancel() { active = false } }
    QtObject { id: quickLook; property bool visible: false; function close() { visible = false } }
    QtObject { id: eventCard; property bool visible: false; function close() { visible = false } }
    QtObject { id: moreMenu; function close() {} }
    QtObject { id: renameCard; property bool visible: false; function close() { visible = false } }
    QtObject { id: deleteCard; property bool visible: false; function close() { visible = false } }
    QtObject { id: gifPopup; property bool visible: false; function close() { visible = false } }
    QtObject { id: messageMenu; function close() {} }
    QtObject { id: tapbackCard; function close() {} }
    QtObject { id: trackMenu; property bool visible: false; function close() { visible = false } }
    property var blockConfirmTarget: null
    property bool blockedDrawerOpen: false
    property var blockedList: []
    QtObject { id: hostWidget; function refresh(deep, read) { root.refreshes++ } }
    // Panel.qml's open() talks to these
    readonly property Item view: root
    QtObject { id: controller; function show() { root.surfaceOpen = true } }
    // Omarchy's panel, as far as its anchor goes: it reads where the icon is when it is GIVEN one.
    // (Also when something between the bar and the icon changes shape, which the end of a drag
    // does not do.) Asking where the card goes reads nothing.
    property var anchorItem: null
    QtObject { id: panel; property bool visible: false; property real anchorX: -1; property int reads: 0 }
    onAnchorItemChanged: if (anchorItem) { panel.anchorX = anchorItem.mapToItem(root, 0, 0).x; panel.reads++ }
    Item { id: barRight; x: 900 }
    Item { id: barCentre; x: 300 }
    Item { id: barIcon; width: 33; height: 26 }
    QtObject { id: searchWatch; property string lastQ: "" }
    QtObject { id: threadProc; property bool running: false }
    QtObject { id: flick; property bool stick: true }
    Item { id: threadFlick; property real contentY: 0; property real contentHeight: 2000; height: 600 }
    TextInput { id: searchField }
    TextInput { id: newField }
    TextInput { id: composeField }
    Timer { id: peekTimer; interval: 250; onTriggered: root.peekCursor() }
    Timer { id: cursorCatchUp; interval: 16; onTriggered: root.scrollCursorIntoView() }

    @PROPERTIES@
    @STANDINS@
    @HANDLERS@
    @FUNCTIONS@
    @PANEL@

    TestCase {
        name: "BlipLanding"
        when: windowShown
        function row(chat, ts, mine, received) {
            var r = {chat: chat, name: chat, last_ts: ts, last_from_me: mine, unread: 0}
            if (received) r.last_in_ts = received
            return r
        }
        // In the list's own order: the pins, then the newest activity. You
        // answered A after B wrote, so A is above B and B is the one to land on.
        function rows() {
            return [row("PIN", "2026-11-01T08:00:00Z", false, "2026-11-01T08:00:00Z"),
                    row("A", "2026-12-08T12:10:00Z", true, "2026-12-08T11:00:00Z"),
                    row("B", "2026-12-08T12:05:00Z", false, "2026-12-08T12:05:00Z"),
                    row("C", "2026-12-08T09:00:00Z", false, "2026-12-08T09:00:00Z")]
        }
        // What the deep fetch an open asks for brings: more rows, some in front.
        function deeper() {
            var list = rows()
            list.splice(1, 0, row("PIN2", "2026-10-01T08:00:00Z", true))
            list.splice(3, 0, row("X", "2026-12-08T12:07:00Z", true))
            return list
        }
        // The popout: Panel.qml's own open(). The window: its onVisibleChanged.
        function hostOpen() { root.open() }
        function windowShown() { root.land(); root.surfaceOpen = true }
        function hide() { root.surfaceOpen = false }
        // B gets a message while nobody is looking
        function later() {
            var list = rows()
            list[2].last_ts = "2026-12-08T12:40:00Z"
            list[2].last_in_ts = "2026-12-08T12:40:00Z"
            return list
        }
        function init() {
            root.surfaceOpen = false
            root.endLanding()
            peekTimer.stop()
            cursorCatchUp.stop()
            root.splitView = false
            root.clearThread()
            contactReview.opened = false
            flick.stick = true
            root.pushPending = false
            root.pinToBottom = false
            root.activeLastTs = ""
            root.activeActivityTs = ""
            root.searching = false
            root.newMode = false
            root.threads = []
            root.cursor = -1
            wait(0)                                   // a reload a test left for the next turn
            root.shown = []
            root.loads = []
            root.scrolls = 0
            root.refreshes = 0
        }

        function test_lands_on_the_newest_received_not_the_top_row() {
            root.threads = rows()
            hostOpen()
            compare(root.cursor, 2)
            compare(root.threads[root.cursor].chat, "B")
        }
        // Six pinned conversations lead the list as tiles, three to a row, then
        // two rows. The newest received is the third tile.
        function tiles() {
            var list = []
            for (var i = 0; i < 6; i++) {
                var tile = row("P" + i, "2026-11-0" + (i + 1) + "T08:00:00Z", true)
                tile.pinned = true
                list.push(tile)
            }
            list[2] = row("P2", "2026-12-08T13:00:00Z", false, "2026-12-08T13:00:00Z")
            list[2].pinned = true
            return list.concat([row("A", "2026-12-08T12:10:00Z", true),
                                row("C", "2026-12-08T09:00:00Z", false, "2026-12-08T09:00:00Z")])
        }
        function test_landed_on_a_tile_as_the_list_arrives_down_is_the_tile_under_it() {
            hostOpen()                                // nothing to land on yet
            compare(root.cursor, -1)
            root.threads = tiles()                    // the list arrives, and the landing puts the cursor
            compare(root.cursor, 2)                   // the third tile of the top row
            root.moveCursor(1)
            compare(root.cursor, 5)                   // the third of the next row, not the first
            root.moveCursor(1)
            compare(root.threads[root.cursor].chat, "A")
            root.moveCursor(-1)
            compare(root.cursor, 5)                   // and back to the tile it left
            compare(root.landChat, "")                // the reader moved: the landing is over
        }
        function test_enter_opens_it() {
            root.threads = rows()
            hostOpen()
            root.activateCursor()
            compare(root.shown, ["B"])
            compare(root.active.chat, "B")
            compare(root.landChat, "")
        }
        function test_the_arrows_go_from_there() {
            root.threads = rows()
            hostOpen()
            root.moveCursor(1)
            compare(root.threads[root.cursor].chat, "C")
            root.moveCursor(-1)
            root.moveCursor(-1)
            compare(root.threads[root.cursor].chat, "A")
        }
        function test_an_empty_list_waits_for_its_first_rows() {
            hostOpen()
            compare(root.cursor, -1)
            verify(root.landWanted)
            root.threads = rows()
            compare(root.cursor, 2)
            verify(!root.landWanted)
        }
        function test_a_list_with_nothing_received_waits_too() {
            root.threads = [row("A", "2026-12-08T12:10:00Z", true)]
            hostOpen()
            compare(root.cursor, -1)
            root.threads = rows()
            compare(root.cursor, 2)
        }
        // The open's deep fetch lands a moment later with rows in front. An
        // index alone would now point at somebody else.
        function test_the_cursor_stays_on_its_conversation_as_the_list_fills_in() {
            root.threads = rows()
            hostOpen()
            root.threads = deeper()
            compare(root.threads[root.cursor].chat, "B")
            compare(root.cursor, 4)
            root.threads = rows()
            compare(root.cursor, 2)
        }
        // In the window the cursor row is the conversation on screen: a text
        // from somebody else must not swap the one being looked at.
        function test_a_newer_message_elsewhere_does_not_take_the_cursor() {
            root.threads = rows()
            hostOpen()
            var list = rows()
            var c = list.pop()
            c.last_ts = "2026-12-08T12:30:00Z"
            c.last_in_ts = "2026-12-08T12:30:00Z"
            list.splice(1, 0, c)                      // PIN, C, A, B
            root.threads = list
            compare(root.threads[root.cursor].chat, "B")
        }
        function test_a_refresh_with_the_same_rows_moves_nothing() {
            root.threads = rows()
            hostOpen()
            root.threads = rows()
            compare(root.cursor, 2)
            compare(root.landChat, "B")
        }
        function test_the_reader_moving_the_cursor_ends_it() {
            root.threads = rows()
            hostOpen()
            root.moveCursor(1)                        // on C, index 3
            compare(root.landChat, "")
            root.threads = deeper()
            compare(root.cursor, 3)                   // theirs now: nothing follows B
        }
        function test_opening_a_conversation_ends_it() {
            root.threads = rows()
            hostOpen()
            root.openThread(root.threads[1])
            compare(root.cursor, 1)
            compare(root.landChat, "")
            root.threads = deeper()
            compare(root.cursor, 1)
        }
        function test_search_and_new_message_end_it() {
            root.threads = rows()
            hostOpen()
            root.startSearch()
            compare(root.landChat, "")
            init()
            root.threads = rows()
            hostOpen()
            root.startNew()
            compare(root.landChat, "")
        }
        function test_searching_before_the_list_arrives_cancels_the_wait() {
            hostOpen()
            root.startSearch()
            root.threads = rows()
            compare(root.cursor, -1)
        }
        function test_up_from_the_first_row_still_reaches_search() {
            root.threads = [row("B", "2026-12-08T12:05:00Z", false)]
            hostOpen()
            compare(root.cursor, 0)
            root.moveCursor(-1)
            verify(root.searching)
            compare(root.landChat, "")
        }
        function test_closing_ends_it() {
            root.threads = rows()
            hostOpen()
            root.surfaceOpen = false
            compare(root.landChat, "")
            verify(!root.landWanted)
            root.threads = deeper()
            compare(root.cursor, 2)
        }
        function test_closing_ends_a_wait_too() {
            hostOpen()
            root.surfaceOpen = false
            root.threads = rows()
            compare(root.cursor, -1)
        }
        function test_the_next_open_lands_afresh() {
            root.threads = rows()
            hostOpen()
            root.moveCursor(1)
            root.surfaceOpen = false
            hostOpen()
            compare(root.threads[root.cursor].chat, "B")
        }
        function test_a_landed_conversation_that_leaves_the_list_lands_again() {
            root.threads = rows()
            hostOpen()
            var list = rows()
            list.splice(2, 1)                         // B is gone: PIN, A, C
            root.threads = list
            compare(root.threads[root.cursor].chat, "A")   // A's last received is the newest left
            compare(root.landChat, "A")
        }
        // The window: the cursor row is shown beside the list, and showing is
        // a peek, which is what leaves the conversation unread.
        function test_the_window_shows_it_as_a_peek() {
            root.splitView = true
            root.threads = rows()
            windowShown()
            verify(peekTimer.running)
            tryCompare(root, "peeking", true)
            compare(root.shown, ["B"])
            root.threads = deeper()                   // the row moved; nothing reloads
            wait(300)
            compare(root.shown, ["B"])
            verify(root.peeking)
            root.activateCursor()                     // Enter commits what is on screen
            compare(root.shown, ["B"])
            compare(root.landChat, "")
        }
        function test_the_popout_shows_nothing_until_asked() {
            root.threads = rows()
            hostOpen()
            verify(!peekTimer.running)
            compare(root.shown, [])
            compare(root.active, null)
        }
        // `windowgoto` and a toast open their conversation before the window
        // is visible; becoming visible must not move off it.
        function test_a_conversation_opened_on_the_way_in_is_kept() {
            root.splitView = true
            root.threads = rows()
            root.openThread(root.threads[3])
            root.land()
            root.surfaceOpen = true
            compare(root.cursor, 3)
            verify(!root.landWanted)
            compare(root.landChat, "")
            wait(300)
            compare(root.shown, ["C"])
        }
        function test_the_row_is_brought_into_view_until_the_reader_scrolls() {
            root.threads = rows()
            hostOpen()
            verify(root.scrolls >= 1)
            tryVerify(function() { return root.scrolls >= 2 })   // and once it is laid out
            root.landScrolls = false                  // what the list's wheel handler does
            var before = root.scrolls
            root.threads = deeper()
            compare(root.cursor, 4)                   // the cursor still follows
            wait(60)
            compare(root.scrolls, before)             // the list is not pulled back
        }

        // ---- hidden on a conversation, the popout comes back on it
        function test_hidden_on_a_conversation_it_comes_back_on_it() {
            root.threads = rows()
            hostOpen()
            root.activateCursor()                     // in B
            hide()
            hostOpen()
            compare(root.active.chat, "B")
            compare(root.shown, ["B"])                // never dropped and shown again: the same bubbles
            compare(root.threads[root.cursor].chat, "B")
            compare(root.landChat, "")
            verify(!root.landWanted)
            compare(root.refreshes, 2)                // each open asks for the whole list
            tryVerify(function() { return root.loads.length === 1 })   // and this one for what arrived
            compare(root.loads, ["B"])
            verify(root.pinToBottom)
        }
        function test_esc_to_the_list_first_and_the_next_open_is_the_list() {
            root.threads = rows()
            hostOpen()
            root.activateCursor()
            root.clearThread()                        // what Esc does to the conversation
            hide()
            hostOpen()
            compare(root.active, null)
            compare(root.threads[root.cursor].chat, "B")   // landed, as on any open
            compare(root.landChat, "B")
            wait(30)
            compare(root.loads, [])
        }
        function test_what_arrived_while_hidden_is_asked_for_once() {
            root.threads = rows()
            hostOpen()
            root.activateCursor()
            root.activeLastTs = "2026-12-08T12:05:00Z"   // as its load left it
            root.activeActivityTs = "2026-12-08T12:05:00Z"
            hide()
            root.threads = later()
            compare(root.loads, [])                   // nothing is loaded behind a closed panel
            hostOpen()
            tryVerify(function() { return root.loads.length === 1 })
            root.threads = later()                    // the whole list this open asked for arrives
            wait(30)
            compare(root.loads, ["B"])                // and does not ask again
        }
        // A tapback moves the row's activity_ts and leaves its last_ts alone.
        // Pinned or hidden from its own menu, or let into the main list, a conversation has no new message: the menu
        // and the line under its name still have to say so the next time they are looked at.
        function test_an_open_conversation_follows_its_own_row_without_loading_again() {
            root.threads = rows()
            hostOpen()
            root.openThread(root.threads[2])
            var chat = root.active.chat
            root.activeLastTs = String(root.active.last_ts)   // as its load left it
            root.activeActivityTs = String(root.active.activity_ts || root.active.last_ts)
            wait(20)
            root.loads = []
            function change(to) { root.threads = root.threads.map(function(t) { return t.chat === chat ? Object.assign({}, t, to) : t }) }
            change({ muted: true }); compare(root.active.muted, true)
            change({ pinned: true }); compare(root.active.pinned, true)
            change({ folder: "unknown" }); compare(root.active.folder, "unknown")
            change({ folder: "" }); compare(root.active.folder, "")          // no longer an unknown sender
            change({ muted: false }); compare(root.active.muted, false)
            var same = root.active
            change({})                                                      // a poll with nothing new in it
            verify(root.active === same)
            wait(20)
            compare(root.loads, [])
        }
        function test_a_tapback_that_landed_while_hidden_is_asked_for_once() {
            function tapped() {
                var list = rows()
                list[2].activity_ts = "2026-12-08T12:20:00Z"
                return list
            }
            root.threads = rows()
            hostOpen()
            root.activateCursor()
            root.activeLastTs = "2026-12-08T12:05:00Z"
            root.activeActivityTs = "2026-12-08T12:05:00Z"
            hide()
            root.threads = tapped()
            compare(root.loads, [])
            hostOpen()
            tryVerify(function() { return root.loads.length === 1 })
            root.threads = tapped()                   // the whole list this open asked for arrives
            wait(30)
            compare(root.loads, ["B"])
        }
        function test_a_sheet_does_not_come_back_with_the_popout() {
            root.threads = rows()
            hostOpen()
            settingsSheet.up = shortcutSheet.up = inbox.up = true
            hide()
            compare([settingsSheet.up, shortcutSheet.up, inbox.up], [false, false, false])
        }
        function test_a_reader_up_in_the_history_keeps_their_place() {
            root.threads = rows()
            hostOpen()
            root.activateCursor()
            root.activeLastTs = "2026-12-08T12:05:00Z"   // as its load left it
            flick.stick = false
            hide()
            hostOpen()
            wait(30)
            compare(root.loads, [])
            verify(root.pushPending)                  // it loads when they come back down
            verify(!root.pinToBottom)
            verify(!root.newBelow)                    // and nothing came in
            hide()
            root.threads = later()
            hostOpen()
            wait(30)
            compare(root.loads, [])
            verify(root.newBelow)
        }
        // A toast or an sms: link: BarWidget calls open() and then openThread()
        // for the conversation it names, in one turn.
        function test_an_open_for_another_conversation_goes_straight_there() {
            root.threads = rows()
            hostOpen()
            root.activateCursor()
            hide()
            hostOpen()
            root.openThread(root.threads[3])
            compare(root.active.chat, "C")
            wait(30)
            compare(root.loads, [])                   // the one being left is not loaded on the way
            compare(root.shown, ["B", "C"])
        }
        function test_contact_review_gives_way_to_the_conversation() {
            root.threads = rows()
            hostOpen()
            root.activateCursor()
            contactReview.opened = true
            hide()
            hostOpen()
            verify(!contactReview.opened)
            compare(root.active.chat, "B")
        }
        function test_a_peek_is_not_something_to_come_back_to() {
            root.splitView = true
            root.threads = rows()
            windowShown()
            tryCompare(root, "peeking", true)
            verify(!root.resumable)
            root.activateCursor()
            root.peeking = false                      // the draft taking the keyboard commits it
            verify(root.resumable)
        }
        // Jon, 2026-12-16: the icon dragged from the bar's right into its centre, and the popout
        // still opened at the right.
        function test_the_popout_opens_under_an_icon_that_was_dragged_elsewhere() {
            barIcon.parent = barRight
            root.anchorItem = barIcon
            compare(panel.anchorX, 900)
            // the drag: the bar keeps the widget and sets it down in room that is already open,
            // so nothing the panel watches changes shape, and it believes the old place
            barIcon.parent = barCentre
            compare(panel.anchorX, 900)
            hostOpen()
            compare(panel.anchorX, 300)
            compare(root.anchorItem, barIcon)
            // a card on show is left alone: the panel takes its screen from its anchor
            var reads = panel.reads
            panel.visible = true
            barIcon.parent = barRight
            hostOpen()
            compare(panel.reads, reads)
            // and the next open, once it is gone, reads again
            panel.visible = false
            hostOpen()
            compare(panel.anchorX, 900)
            root.anchorItem = null
        }
        function test_a_popout_with_no_icon_yet_opens_as_before() {
            root.anchorItem = null
            var reads = panel.reads
            root.threads = rows()
            hostOpen()
            compare(panel.reads, reads)
            verify(root.surfaceOpen)
        }
    }
}
'''
    properties = "\n    ".join(declared(name).strip() for name in PROPERTIES)
    code = "\n".join([handler(name) for name in HANDLERS] + [function(name) for name in FUNCTIONS])
    opener = function("seatAnchor", panel) + "\n" + function("open", panel)
    # Search and the new-message picker reset fields of their own on the way
    # in (results, notes, cursors), and a branch that adds to them adds one
    # more. None of it is read here, so whatever the cut-out code assigns that
    # nothing above declares gets a plain stand-in, instead of a list to keep.
    known = set(re.findall(r"property \w+ (\w+)", template + properties))
    local = set(re.findall(r"\bvar (\w+)", code))
    assigned = set(re.findall(r"^\s+(\w+) = ", code, re.M))
    standins = "\n    ".join(f"property var {name}" for name in sorted(assigned - known - local))
    return (template.replace("@PROPERTIES@", properties).replace("@STANDINS@", standins)
            .replace("@HANDLERS@", "\n".join(handler(name) for name in HANDLERS))
            .replace("@FUNCTIONS@", "\n".join(function(name) for name in FUNCTIONS))
            .replace("@PANEL@", opener))


def main():
    repo = Path(__file__).resolve().parents[1]
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else repo / "BlipView.qml"
    panel = Path(sys.argv[2]) if len(sys.argv) > 2 else repo / "Panel.qml"
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(path) for path in (
            Path("/usr/lib/qt6/bin/qmltestrunner"),
            Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-landing-ui-") as directory:
        dest = Path(directory)
        for module in ("ListLanding.mjs", "ListKeys.mjs"):
            shutil.copyfile(repo / module, dest / module)
        (dest / "tst_landing.qml").write_text(harness(source.read_text(), panel.read_text()))
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen",
                 "QT_QPA_PLATFORMTHEME": "generic"}, check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
