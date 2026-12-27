#!/usr/bin/env python3
"""Run the shipping status line under a bubble through a send, and check that nothing moves.

The line under a bubble (its time, "Sending…", and the receipt of the newest sent message), the two
properties that decide what a bubble shows of the receipt, and appendPendingBubble are the real source
cut out of BlipView.qml; SendState.mjs is the real file. The bubble itself is a box of a fixed height,
and the column is held to the bottom of its view, as it is for a reader at the newest message.

What is checked: "Delivered" and "Read" arrive on the line that is already there, so they add no height;
a send moves the list once, when its bubble is drawn, and not again when the row lands, is delivered and
is read; a failed send gives the receipt back to the message above it; an iMessage that has yet to arrive says
so on that line, with the offer to send its words as a text; what the Mac refused to do stands over it with a
way to try again; and neither line ever asks for more width than the column has.

Requires Qt 6's qmltestrunner and the QtQuick, QtQuick.Layouts and QtTest QML modules. An optional
argument runs the same checks against another BlipView.qml.
"""
from pathlib import Path
import os
import re
import shutil
import subprocess
import sys
import tempfile

repo = Path(__file__).resolve().parents[1]
source = Path(sys.argv[1]).read_text() if len(sys.argv) > 1 else (repo / 'BlipView.qml').read_text()

def block(marker):
    begin = source.index('{', source.index(marker))
    depth = 0
    for end in range(begin, len(source)):
        if source[end] == '{': depth += 1
        elif source[end] == '}':
            depth -= 1
            if depth == 0: return source[begin + 1:end]
    raise ValueError(marker)

def function(name):
    start = source.index(f"  function {name}(")
    return source[start:source.index("\n  }", start) + len("\n  }")]

def line(pattern):
    found = re.findall(pattern, source, re.M)
    if len(found) != 1: raise ValueError(f"{pattern}: {len(found)} matches")
    return found[0].strip()

qml = '''import QtQuick
import QtQuick.Layouts
import QtTest
import "SendState.mjs" as SendState
import "MessageActions.mjs" as MessageActions
import "MessageQueue.mjs" as MessageQueue
Item {
  id: root
  width: 560; height: 500
  // not `style`: a Text has a property of that name
  QtObject { id: tokens; function space(n) { return n } }
  property color dim: "#aaaaaa"
  property color foreground: "#eeeeee"
  property color urgent: "#ff5555"
  property color accent: "#0a84ff"
  property bool online: true
  property bool macSignedOut: false
  property var active: ({chat: "+15551234567"})
  property var pendingSends: []
  function isLiveSendable(t) { return !!t && t.chat === active.chat }
  property string fontFamily: "sans-serif"
  property int fontCaption: 10
  property int fontBodySmall: 12
  property string timeFormat: "h:mm AP"
  property var bubbles: []
  property real lateClock: Date.parse("2026-12-09T15:20:00Z")
  property var acts: []
  readonly property var refusals: MessageQueue.refusals(acts, String(active.chat))
  property var hostWidget: QtObject {
    function act(job) { root.acts = MessageQueue.enqueue(root.acts, job, root.acts.length + 1) }
    function retryAct(id) { root.acts = MessageQueue.retried(root.acts, id) }
    function dismissAct(id) { root.acts = MessageQueue.dismissed(root.acts, id) }
  }
  @HELD@
  @FUNCTIONS@
  component LinkText: Text {@LINKTEXT@}
  Rectangle {
    id: view
    width: 520; height: 420
    color: "#101418"
    ColumnLayout {
      id: content
      width: parent.width
      y: view.height - implicitHeight        // at the newest message, and kept there
      spacing: tokens.space(2)
      Repeater {
        id: rows
        model: root.bubbles
        delegate: ColumnLayout {
          id: bubbleRow
          required property var modelData
          required property int index
          readonly property bool mine: modelData.from_me === true
          readonly property real gutter: 0
          readonly property bool goesOn: modelData.goesOn === true
          readonly property bool tailed: modelData.tailed !== false
          readonly property bool tailInside: false
          @METAIN@
          @RECEIPT@
          @LATE@
          property alias lineItem: statusLine
          property alias refusedItem: refusedRow
          Layout.fillWidth: true
          spacing: tokens.space(2)
          // the bubble's own row, with the spacers the shipping one has: they are what
          // lets a row whose status line is hidden still span the column
          RowLayout {
            Layout.fillWidth: true
            spacing: 0
            Item { Layout.fillWidth: true; visible: bubbleRow.mine }
            Rectangle { implicitWidth: 60; implicitHeight: 36; radius: 14; color: bubbleRow.mine ? "#0a84ff" : "#33ffffff" }
            Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
          }
          RowLayout {@REFUSED@}
          RowLayout {
            id: statusLine
            @LINE@
          }
        }
      }
    }
  }
  TestCase {
    name: "ReceiptLine"
    when: windowShown
    readonly property string t0: "2026-12-09T15:04:00Z"
    readonly property string t1: "2026-12-09T15:05:00Z"
    readonly property string t2: "2026-12-09T15:06:00Z"
    function bubble(over) {
      return Object.assign({ ts: t1, from_me: true, text: "x", day: "", groupStart: true, groupEnd: true, time: "9:41 AM",
                             receipt: "", edited: false, effect: "", failed: false }, over)
    }
    readonly property var them: bubble({ ts: t0, from_me: false, time: "9:40 AM" })
    function show(list) {
      root.bubbles = list
      tryVerify(function() { return rows.count === list.length && (list.length === 0 || rows.itemAt(list.length - 1) !== null) })
      if (list.length === 0) return
      // A layout hands out sizes when it is polished, a frame after its model changed: until then every
      // row sits at the top with its own width. Wait for rows that span the column, one under the
      // other, and for two looks in a row that agree.
      var last = ""
      tryVerify(function() {
        for (var i = 0; i < list.length; i++) {
          if (row(i).width !== content.width) return false
          if (i > 0 && row(i).y <= row(i - 1).y) return false
          if (row(i).lineItem.visible && row(i).lineItem.width !== content.width) return false
        }
        var now = content.implicitHeight + "/" + content.y + "/" + places()
        var same = now === last
        last = now
        return same
      })
    }
    function row(i) { return rows.itemAt(i) }
    function meta(i) { return findChild(row(i), "blipBubbleMeta") }
    function retry(i) { return findChild(row(i), "blipRetry") }
    function receipt(i) { return findChild(row(i), "blipReceipt") }
    // where a row is in the VIEW, which is what the eye follows
    function at(i) { return Math.round(row(i).mapToItem(view, 0, 0).y) }
    function places() { var out = []; for (var i = 0; i < rows.count; i++) out.push(at(i)); return out.join(",") }
    function init() { view.width = 520; root.acts = []; root.lateClock = Date.parse("2026-12-09T15:20:00Z"); show([]) }

    function test_a_receipt_arrives_on_the_line_that_is_there() {
      show([them, bubble({ time: "9:42 AM" })])
      var tall = content.implicitHeight, where = places()
      verify(!receipt(1).visible)
      compare(meta(1).text, "9:42 AM")

      show([them, bubble({ time: "9:42 AM", receipt: "Delivered" })])
      compare(content.implicitHeight, tall)
      compare(places(), where)
      verify(receipt(1).visible)
      compare(receipt(1).text, " · Delivered")
      verify(receipt(1).font.bold)
      // on the time's own line, after it, ending where the time alone ended
      var m = meta(1), r = receipt(1), ln = row(1).lineItem
      compare(Math.round(r.mapToItem(ln, 0, 0).y), Math.round(m.mapToItem(ln, 0, 0).y))
      fuzzyCompare(r.mapToItem(ln, 0, 0).x, m.mapToItem(ln, m.width, 0).x, 1)
      fuzzyCompare(r.mapToItem(content, r.width, 0).x, content.width - 16, 1)   // past the tail

      show([them, bubble({ time: "9:42 AM", receipt: "Read 9:43 AM" })])
      compare(content.implicitHeight, tall)
      compare(places(), where)
      compare(receipt(1).text, " · Read 9:43 AM")
    }

    // 2026-12-09: the row landing took the receipt from the message above (20 px down), and
    // "Delivered" then added a line under the new one (20 px back up).
    function test_a_send_moves_the_list_once() {
      var before = bubble({ text: "leaving now", receipt: "Read 9:41 AM" })
      show([them, before])
      verify(receipt(1).visible)
      compare(receipt(1).text, " · Read 9:41 AM")

      show(root.appendPendingBubble(root.bubbles, "see you there", t2, "L1", null))
      verify(root.receiptHeld)
      compare(rows.count, 3)
      compare(meta(2).text, "Sending…")
      // the message above gives the line up WITH the new bubble: its time went to the run, and
      // the status line is the new message's now
      verify(!receipt(1).visible)
      verify(!row(1).lineItem.visible)
      var tall = content.implicitHeight, where = places()

      // thread.ts's list while the send is still in flight carries the old receipt; it stays held
      var above = bubble({ text: "leaving now", groupEnd: false, time: "", receipt: "Read 9:41 AM" })
      show([them, above, bubble({ ts: t2, text: "see you there", groupStart: false, time: "9:42 AM", pending: true, localId: "L1" })])
      compare(content.implicitHeight, tall)
      compare(places(), where)
      verify(!receipt(1).visible)

      // the row lands, is delivered, is read
      var stages = ["", "Delivered", "Read 9:43 AM"]
      for (var i = 0; i < stages.length; i++) {
        show([them, bubble({ text: "leaving now", groupEnd: false, time: "" }),
              bubble({ ts: t2, text: "see you there", groupStart: false, time: "9:42 AM", receipt: stages[i] })])
        verify(!root.receiptHeld)
        compare(content.implicitHeight, tall, "height at: " + stages[i])
        compare(places(), where, "places at: " + stages[i])
        compare(receipt(2).visible, stages[i] !== "")
      }
      compare(meta(2).text, "9:42 AM")
      compare(receipt(2).text, " · Read 9:43 AM")
    }

    function test_a_new_run_keeps_its_time_and_loses_only_the_words() {
      var before = bubble({ ts: "2026-12-09T14:40:00Z", text: "leaving now", receipt: "Read 9:20 AM", time: "9:20 AM" })
      show([them, before])
      var rowTall = row(1).height
      show(root.appendPendingBubble(root.bubbles, "see you there", t2, "L1", null))
      compare(meta(1).text, "9:20 AM")
      verify(row(1).lineItem.visible)
      verify(!receipt(1).visible)
      compare(row(1).height, rowTall)
    }

    function test_a_failed_send_gives_the_receipt_back() {
      show(root.appendPendingBubble([them, bubble({ text: "leaving now", receipt: "Read 9:41 AM" })], "see you there", t2, "L1", null))
      verify(!receipt(1).visible)
      show(SendState.markSendFailed(root.bubbles, "L1", "Mac unreachable"))
      verify(!root.receiptHeld)
      verify(receipt(1).visible)
      compare(receipt(1).text, "Read 9:41 AM")     // its time went to the run: no separator before nothing
      compare(meta(2).text, "⚠ Not Delivered · Mac unreachable")
      verify(!receipt(2).visible)
    }

    function test_retry_only_on_confirmed_failure_and_fits_a_panel() {
      var refused = bubble({ guid: "failed", failed: true, failureReason: "Messages is unavailable. Open it on the Mac and try again." })
      var uncertain = bubble({ guid: "lost", failed: true, failureReason: SendState.UNCONFIRMED })
      for (var width of [520, 300, 180]) {
        view.width = width
        show([])
        show([them, refused, uncertain])
        verify(retry(1).visible)
        compare(retry(1).text, "Try again")
        verify(!retry(2).visible)
        compare(meta(2).text, "⚠ Delivery unconfirmed · Check Messages before sending again")
        verify(row(1).implicitWidth <= width + 0.5, "retry line exceeds " + width + ": " + row(1).implicitWidth)
        verify(retry(1).mapToItem(content, retry(1).width, 0).x <= width)
        verify(meta(2).mapToItem(content, meta(2).width, meta(2).height).y <= content.height + 1)
      }
      root.macSignedOut = true
      verify(retry(1).visible)
      root.online = false
      verify(!retry(1).visible)
      root.online = true
      root.macSignedOut = false
    }

    // A message their phone does not have yet (undelivered, from the Mac), after three minutes.
    function late(over) { return bubble(Object.assign({ guid: "L", ts: t1, time: "9:42 AM", undelivered: true, textAs: "Text Message" }, over || {})) }
    function drawn(list) { show(MessageQueue.overlay(list, root.acts, root.active.chat)) }
    function test_an_imessage_that_has_not_arrived_says_so_and_offers_a_text() {
      var list = [them, late({ text: "see you there" })]
      root.lateClock = Date.parse(t1) + 60000
      show(list)
      var tall = content.implicitHeight, where = places()
      compare(meta(1).text, "9:42 AM"); verify(!retry(1).visible)
      compare(root.asText(list[1]), "Send as Text Message")      // the menu has it from the start
      // the clock moves on, with nothing loaded: the same line, and nothing else moves
      root.lateClock = Date.parse(t1) + 180000
      wait(50)
      compare(meta(1).text, "9:42 AM · Not Delivered Yet"); verify(meta(1).font.bold)
      verify(retry(1).visible); compare(retry(1).text, "Send as Text Message")
      compare(content.implicitHeight, tall); compare(places(), where)
      compare(meta(1).lineCount, 1); verify(!receipt(1).visible)
      fuzzyCompare(retry(1).mapToItem(content, retry(1).width, 0).x, content.width - 16, 1)

      mouseClick(retry(1))
      compare(root.acts.length, 1)
      compare([root.acts[0].kind, root.acts[0].chat, root.acts[0].guid, root.acts[0].text], ["text", "+15551234567", "L", "see you there"])
      drawn(list)
      compare(meta(1).text, "9:42 AM · Sending as Text Message…"); verify(!retry(1).visible)
      compare(content.implicitHeight, tall); compare(places(), where)
      // refused: it has yet to arrive as before, and the line above says why, with its own way to try again
      root.acts = MessageQueue.finished(MessageQueue.started(root.acts, 1), 1, "No Messages service SMS")
      drawn(list)
      compare(meta(1).text, "9:42 AM · Not Delivered Yet"); verify(!retry(1).visible)
      compare(findChild(row(1), "blipRefusedWhy").text, "⚠ Not sent as a text · No Messages service SMS")
      mouseClick(findChild(row(1), "blipRefusedAgain")); compare(root.acts[0].state, "waiting")
      root.acts = MessageQueue.finished(MessageQueue.started(root.acts, 1), 1, SendState.UNCONFIRMED, true)
      drawn(list)
      compare(findChild(row(1), "blipRefusedWhy").text, "⚠ Delivery unconfirmed · Check Messages before sending again")
      verify(!findChild(row(1), "blipRefusedAgain").visible); verify(!retry(1).visible)
      mouseClick(findChild(row(1), "blipRefusedClose"))      // the reader has looked
      verify(retry(1).visible)
    }
    // 2026-12-26: under a message in the middle of a run the row was 2 px wider than the panel, and the conversation with it.
    function test_a_long_reason_never_stretches_the_conversation() {
      var why = "the Mac cannot send text messages. Turn on Text Message Forwarding for the Mac on the iPhone."
      for (var width of [520, 300, 200]) for (var over of [false, true]) {
        view.width = width
        root.acts = ["T", "R", "L"].map(function(g, i) { return { id: i + 1, kind: "text", chat: root.active.chat, guid: g, state: "failed", reason: why, final: over } })
        show([])
        show([bubble({ guid: "T", ts: t0, from_me: false }), late({ guid: "R", groupEnd: false, tailed: false, time: "" }), late({ ts: t2, groupStart: false })])
        for (var i = 0; i < 3; i++) {
          var r = row(i).refusedItem, x = findChild(row(i), "blipRefusedClose")
          verify(r.visible && r.implicitWidth <= content.width + 0.5, "row " + i + " at " + width + ": " + r.implicitWidth + " of " + content.width)
          verify(x.mapToItem(content, x.width, 0).x <= content.width + 0.5, "✕ " + i + " at " + width)
        }
      }
    }
    function test_a_text_is_offered_only_where_one_can_go() {
      show([them, late()]); verify(retry(1).visible)
      root.online = false; verify(!retry(1).visible); compare(meta(1).text, "9:42 AM · Not Delivered Yet"); root.online = true
      show([them, late({ textAs: undefined })])                                           // an address
      compare(meta(1).text, "9:42 AM · Not Delivered Yet"); verify(!retry(1).visible)
      show([them, late({ textAs: "SMS" })])                                               // RCS
      compare(retry(1).text, "Send as SMS")
      mouseClick(retry(1)); drawn([them, late({ textAs: "SMS" })])
      compare(meta(1).text, "9:42 AM · Sending as SMS…"); root.acts = []
      show([them, late({ text: "", attachments: [{ id: "7", mime: "image/png" }] })])     // a picture goes too
      verify(retry(1).visible); mouseClick(retry(1)); compare(root.acts[0].text, ""); root.acts = []
      show([them, late({ undelivered: undefined, receipt: "Delivered" })])
      compare(meta(1).text, "9:42 AM"); verify(!retry(1).visible)
    }
    function test_the_offer_fits_every_width_and_the_middle_of_a_run() {
      for (var width of [520, 300, 279, 200]) {
        view.width = width
        show([])
        show([them, late({ groupEnd: false, tailed: false, time: "" }), late({ guid: "L2", ts: t2, groupStart: false, edited: true, effect: "Invisible Ink" })])
        compare(meta(1).text, "Not Delivered Yet"); verify(retry(1).visible)              // no time of its own
        compare(retry(1).text, width < 280 ? "Send as Text" : "Send as Text Message")
        for (var i of [1, 2]) {
          var ln = row(i).lineItem
          verify(ln.implicitWidth <= content.width + 0.5, "line " + i + " at " + width + ": " + ln.implicitWidth)
          verify(retry(i).mapToItem(content, retry(i).width, 0).x <= content.width + 0.5, "offer " + i + " at " + width)
          verify(!retry(i).truncated && meta(i).mapToItem(content, 0, 0).x >= 0, "words " + i + " at " + width)
        }
      }
    }
    function test_a_send_in_flight_does_not_hide_it() {
      show(root.appendPendingBubble([them, late()], "and another thing", t2, "L9", null))
      verify(root.receiptHeld)
      compare(meta(1).text, "Not Delivered Yet"); verify(retry(1).visible)
      root.hostWidget.act({ kind: "text", chat: root.active.chat, guid: "L", text: "x" })
      drawn(root.bubbles)
      compare(meta(1).text, "Sending as Text Message…")
    }

    function test_a_receipt_without_a_time_is_still_shown() {
      // the newest sent message is not the end of its run when a withdrawn one of yours follows it
      show([them, bubble({ groupEnd: false, time: "", receipt: "Delivered" }), bubble({ ts: t2, groupStart: false, time: "9:42 AM", retracted: true })])
      verify(row(1).lineItem.visible)
      compare(meta(1).text, "")
      compare(receipt(1).text, "Delivered")
      verify(!receipt(2).visible)
    }

    function test_an_incoming_time_is_where_it_was() {
      show([them])
      fuzzyCompare(meta(0).mapToItem(content, 0, 0).x, 16, 1)   // past the tail
      verify(!receipt(0).visible)
      show([Object.assign({}, them, { goesOn: true })])
      fuzzyCompare(meta(0).mapToItem(content, 0, 0).x, 22, 1)   // clear of the line a thread goes on with
    }

    function test_the_line_never_asks_for_more_than_the_column() {
      var busy = bubble({ time: "10:02 AM", edited: true, effect: "Invisible Ink", receipt: "Read Yesterday 10:03 AM" })
      var widths = [520, 300, 180, 90]
      for (var i = 0; i < widths.length; i++) {
        view.width = widths[i]
        show([]); show([them, busy])
        var ln = row(1).lineItem, r = receipt(1)
        verify(ln.implicitWidth <= content.width + 0.5, "line at " + widths[i] + ": " + ln.implicitWidth)
        verify(row(1).implicitWidth <= content.width + 0.5, "row at " + widths[i] + ": " + row(1).implicitWidth)
        verify(r.mapToItem(content, r.width, 0).x <= content.width + 0.5, "receipt at " + widths[i])
      }
      // with room, the whole line is one line
      view.width = 520
      show([]); show([them, busy])
      compare(meta(1).lineCount, 1)
      compare(receipt(1).text, " · Read Yesterday 10:03 AM")
    }

    function test_zz_picture() {
      show([them, bubble({ text: "leaving now", groupEnd: false, time: "" }),
            bubble({ ts: t2, text: "see you there", groupStart: false, time: "9:42 AM", receipt: "Read 9:43 AM" })])
      grabImage(root).save("/tmp/blip-receipt-line.png")
    }
  }
}
'''
qml = qml.replace('@HELD@', line(r'^  readonly property bool receiptHeld: .*$'))
qml = qml.replace('@METAIN@', line(r'^ +readonly property real metaIn: .*$').replace('Style.', 'tokens.'))
qml = qml.replace('@RECEIPT@', line(r'^ +readonly property string receipt: .*$'))
qml = qml.replace('@REFUSED@', block('                // What the Mac refused to do to this message').replace('Style.', 'tokens.'))
qml = qml.replace('@LINKTEXT@', block('  component LinkText: Text').replace('Style.', 'tokens.'))
qml = qml.replace('@LATE@', line(r'^ +readonly property string late: .*\n.*$'))
qml = qml.replace('@FUNCTIONS@', '\n'.join(function(name) for name in ['stampMs', 'localDay', 'appendPendingBubble', 'asText', 'sendAsText']))
qml = qml.replace('@LINE@', block('                // timestamp under the last bubble of a run').replace('Style.', 'tokens.'))
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-receipt-line-') as folder:
    shutil.copy2(repo / 'SendState.mjs', Path(folder) / 'SendState.mjs')
    shutil.copy2(repo / 'MessageActions.mjs', folder)
    shutil.copy2(repo / 'MessageQueue.mjs', folder)
    Path(folder, 'tst_receipt_line.qml').write_text(qml)
    result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], env={**os.environ, 'QT_QPA_PLATFORM':'offscreen', 'QT_QPA_PLATFORMTHEME':'generic'})
    raise SystemExit(result.returncode)
