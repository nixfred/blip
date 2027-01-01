#!/usr/bin/env python3
"""A reload must leave the reader where they were, and so must a tapback given at the newest message, a
thread opened and given up, and what comes in below meanwhile, which the button down there announces.

The view's own functions, its content-height handler, the lines that install a new list and that button,
over rows that are plain rectangles. Nothing reaches a bridge.
"""
from pathlib import Path
import os
import re
import shutil
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]
source = (repo / 'BlipView.qml').read_text()

def block(marker, after=''):
    """`marker` and its braces, as they ship."""
    start = source.index(marker, source.index(after))
    depth = 0
    for end in range(source.index('{', start), len(source)):
        if source[end] == '{': depth += 1
        elif source[end] == '}':
            depth -= 1
            if depth == 0: return source[start:end + 1]
    raise ValueError(marker)

def between(first, last):
    start = source.index(first)
    return source[start:source.index(last, start)]

qml = '''import QtQuick
import QtTest
import "Inbox.mjs" as Inbox
import "MessageActions.mjs" as MessageActions
Item {
  id: root
  width: 300; height: 400
  property bool inThread: true
  property bool surfaceOpen: true
  property bool loading: false
  property bool firstLoad: false
  property bool rendered: true
  property bool pinToBottom: false
  property bool pushPending: false
  property string seenTs: ""
  property string bubblesJson: ""
  property string pendingThreadChat: ""
  property var active: ({ chat: "c" })
  property string activeLastTs: ""
  property string activeActivityTs: ""
  property bool newBelow: false
  property var replyTarget: null
  @REPLYROWS@
  property int bubbleCursor: -1
  property Item bubbleCursorItem: null
  property string flashGuid: ""
  property string note: ""
  Timer { id: flashGuidTimer }
  function space(n) { return n }
  function isImageMime(mime) { return false }
  Item { id: composeField }
  QtObject { id: replyFocus; readonly property bool active: root.replyRows.length > 0 }
  property color mineFill: "#0a84ff"
  property color mineText: "white"
  property color accent: "#0a84ff"
  property color foreground: "white"
  property color dim: "grey"
  property string fontFamily: "sans"
  property int fontBodySmall: 12
  component PanelToolTip: Item { property string text; property string fontFamily }
  property real earlierAnchorH: -1
  property real earlierAnchorY: 0
  property var bubbles: []
  property int asked: 0
  QtObject { id: threadProc; property bool running: false }
  function requestThreadLoad(chat) { asked++ }
  function autoFetchImages() {}
  @FUNCTIONS@
  function install(list) {
    var j = JSON.stringify(list)
    @SEEN@
    @INSTALL@
  }
  Flickable {
    id: flick
    anchors.fill: parent
    contentWidth: width
    contentHeight: content.implicitHeight
    interactive: false
    property bool stick: false
    property real headRoom: 40
    @HEIGHT@
    @STICK@
    @BUTTON@
    Column {
      id: content
      width: parent.width
      Repeater {
        id: bubbleRepeater
        model: root.bubbles
        delegate: Rectangle {
          required property var modelData
          property int presses: 0
          width: 300
          height: modelData.h + (modelData.pill ? 20 : 0)
          TapHandler { onPressedChanged: if (pressed) parent.presses++ }
        }
      }
    }
  }
  TestCase {
    name: "ReloadPlace"
    when: windowShown
    function stamp(i) { return "2026-01-01T00:00:" + (i < 10 ? "0" : "") + i + "Z" }
    function rows(n) { var out = []; for (var i = 0; i < n; i++) out.push({ guid: "g" + i, h: 50 + i % 3 * 10, ts: stamp(i) }); return out }
    function reacted(list, i) { return list.map(function(b, n) { return n === i ? Object.assign({}, b, { pill: true }) : b }) }
    function at(guid) { return Math.round(bubbleRepeater.itemAt(MessageActions.bubbleIndexByGuid(root.bubbles, guid)).y - flick.contentY) }
    function lowest() { return Math.max(0, flick.contentHeight - flick.height) }
    function init() {
      root.openingBelow = 0; root.openingUnread = 0; root.openingOldest = ""; root.unreadGuid = ""; root.active = { chat: "c" }
      root.placeItem = null; root.pinToBottom = false; flick.stick = false; root.replyTarget = null
      root.newBelow = false; root.pushPending = false; root.activeLastTs = stamp(29); root.seenTs = stamp(29)
      root.bubbles = rows(30); wait(30); flick.contentY = 0; root.asked = 0
    }
    // the list says that the conversation has a newer message, and the watcher asks for it
    function arrives(n) { root.noteActivity({ last_ts: stamp(n - 1) }); root.pushReload() }
    function give() { root.holdPlace(root.notePlace(root.bubbles) || root.topPlace()) }
    function test_a_tapback_at_the_newest_message_moves_nothing() {
      root.scrollConversation(99999); verify(flick.stick)
      var before = at("g25")
      give()
      root.pushReload()                       // the watcher's ping for the tapback's own row
      root.install(reacted(rows(30), 27)); wait(30)
      compare(at("g25"), before)
      root.install(reacted(reacted(rows(30), 27), 26)); wait(30)
      compare(at("g25"), before)              // and the next load
    }
    function test_a_message_that_arrives_is_still_followed() {
      root.scrollConversation(99999); give()
      root.install(reacted(rows(30), 27)); wait(30)
      root.pushReload(); root.install(reacted(rows(31), 27)); wait(30)
      compare(flick.contentY, lowest())
      compare(root.placeItem, null)
    }
    function test_scrolling_back_down_follows_again() {
      root.scrollConversation(99999); give()
      root.install(reacted(rows(30), 27)); wait(30)
      root.scrollConversation(99999)
      compare(flick.contentY, lowest())
      root.install(reacted(reacted(rows(30), 27), 28)); wait(30)
      compare(flick.contentY, lowest())
    }
    function test_a_tapback_taken_back_leaves_no_gap() {
      root.install(reacted(rows(30), 29)); wait(30)
      root.scrollConversation(99999); give()
      root.install(rows(30)); wait(30)
      verify(flick.contentY <= lowest())
    }
    function test_a_reader_in_the_history_stays_there() {
      root.scrollConversation(700); verify(!flick.stick); compare(flick.contentY, 700)
      var before = at("g15")
      root.install(reacted(rows(30), 3)); wait(30)            // above the view
      compare(at("g15"), before)
      root.install(rows(30).slice(4)); wait(30)               // the far end drops off
      compare(at("g15"), before)
    }
    function test_a_thread_opened_and_given_up_leaves_the_list_there() {
      root.scrollConversation(700)
      root.bubbleCursor = 14
      root.startReply(root.bubbles[14]); wait(30)
      compare(root.replyRows, [14]); compare(root.bubbleCursor, -1)
      compare(flick.contentY, 700)
      root.replyTarget = null; wait(30)
      compare(flick.contentY, 700)
      root.scrollConversation(99999); root.startReply(root.bubbles[14]); root.replyTarget = null; wait(30)
      verify(flick.stick)                     // and at the newest message it still follows
    }
    function test_a_reply_that_arrives_is_in_the_thread_on_show() {
      root.scrollConversation(700)
      root.startReply(root.bubbles[14])
      var before = at("g15")
      arrives(31)
      compare(root.asked, 1); verify(!root.pinToBottom)
      root.install(rows(30).concat([{ guid: "g30", h: 50, ts: stamp(30), replyGuid: "g14" }])); wait(30)
      compare(root.replyRows, [14, 30])
      compare(at("g15"), before)
      root.replyTarget = null; wait(30)
      compare(at("g15"), before)
      verify(root.newBelow)                   // it is down there, and it counts as read when the reader gets there
      compare(root.seenTs, stamp(29))
      root.scrollConversation(99999); wait(30)
      compare(root.asked, 2); root.install(root.bubbles)
      compare(root.seenTs, stamp(30)); verify(!root.newBelow)
    }
    function test_what_arrives_waits_for_a_reader_in_the_history() {
      root.scrollConversation(700)
      arrives(31)
      compare(root.asked, 0); verify(root.newBelow)
      root.scrollConversation(99999); wait(30)
      compare(root.asked, 1); verify(!root.newBelow)
    }
    function test_a_quotation_clicked_at_the_newest_message_goes_to_its_original_and_stays() {
      root.scrollConversation(99999)
      root.jumpToBubbleGuid("g10")
      compare(at("g10"), 100); verify(!flick.stick)
      arrives(31); wait(30)
      compare(at("g10"), 100)
    }
    function test_the_button_to_the_newest_message() {
      var button = jumpBottomPill, label = jumpBottomLabel
      root.scrollConversation(99999); verify(!button.visible)
      root.scrollConversation(-60); verify(!button.visible)      // a glance up is not the history
      arrives(31); verify(button.visible); compare(label.text, "↓ New messages")
      init(); root.scrollConversation(700)
      root.pushReload()                                          // another conversation's message
      verify(button.visible); compare(label.text, "↓")
      var place = button.mapToItem(root, 0, 0)
      verify(place.y > root.height / 2 && place.y + button.height <= root.height)
      root.replyTarget = root.bubbles[14]; verify(!button.visible)   // a thread is on show
      root.replyTarget = null; verify(button.visible)
      mouseClick(button); wait(30)
      compare(flick.contentY, lowest()); verify(!button.visible)
      for (var i = 0; i < 30; i++) compare(bubbleRepeater.itemAt(i).presses, 0)   // and not what lay under it
    }
    function test_unread_landing_and_arrivals() {
      root.firstLoad = true; root.openingUnread = 20; root.openingOldest = stamp(10)
      root.install(rows(30)); wait(40)
      compare(at("g10"), flick.headRoom); verify(!flick.stick)
      compare(jumpBottomLabel.text, "↓ 20 new messages")
      root.active = { chat: "c", unread: 2, unreadOldest: stamp(30) }
      arrives(32); wait(30)
      compare(jumpBottomLabel.text, "↓ 22 new messages")
      compare(at("g10"), flick.headRoom)
      mouseClick(jumpBottomPill); wait(30)
      verify(flick.stick); compare(root.asked, 1)
      root.install(rows(32)); wait(30)
      compare(root.unreadIndex, 10); compare(flick.contentY, lowest())
    }
    function test_unread_tail_just_beyond_view() {
      root.firstLoad = true; root.openingUnread = 7
      root.install(rows(30)); wait(40)
      verify(lowest() - flick.contentY < 120)
      verify(jumpBottomPill.visible)
      mouseClick(jumpBottomPill); wait(30)
      verify(!jumpBottomPill.visible)
    }
    function test_short_unread_tail_stays_at_end() {
      root.firstLoad = true; root.openingUnread = 1
      root.install(rows(30)); wait(40)
      compare(root.unreadIndex, 29); verify(flick.stick)
      compare(flick.contentY, lowest())
    }
    function test_the_first_load_starts_at_the_newest() {
      root.firstLoad = true
      root.install(rows(40)); wait(30)
      compare(flick.contentY, lowest())
      compare(root.firstLoad, false)
    }
  }
}
'''
functions = '\n'.join([between('  property int openingUnread:', '  /** How large each picture')] + [block(f'  function {name}(') for name in
                       ('scrollConversation', 'pushReload', 'repeaterItems', 'edgeVisible', 'noteActivity', 'startReply', 'clearBubbleCursor', 'jumpToBubbleGuid')])
qml = qml.replace('@FUNCTIONS@', functions)
qml = qml.replace('@REPLYROWS@', re.search(r'readonly property var replyRows:.*', source).group(0))
qml = qml.replace('@SEEN@', between('            var seen = ""', '            // thread.ts hands back the sends'))
qml = qml.replace('@STICK@', block('          onStickChanged:'))
qml = qml.replace('@BUTTON@', block('          Rectangle {', '          // Floating jump-to-latest').replace('Style.space', 'root.space').replace('Commons.Color.background', '"black"'))
qml = qml.replace('@INSTALL@', between('            var place = root.notePlace(list)', '            // A dot means "looked at"'))
qml = qml.replace('@HEIGHT@', block('          onContentHeightChanged:', '          property bool stick: false'))
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-reload-place-') as folder:
    for module in sorted(repo.glob('*.mjs')): shutil.copy2(module, Path(folder) / module.name)
    Path(folder, 'tst_reload_place.qml').write_text(qml)
    result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], env={**os.environ, 'QT_QPA_PLATFORM': 'offscreen'})
    raise SystemExit(result.returncode)
