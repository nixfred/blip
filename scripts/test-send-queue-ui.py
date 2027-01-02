#!/usr/bin/env python3
"""The shipping SendQueue, the host's rules for it and the view's own send code, with helpers that take their time:
the view that sent is destroyed half-way, as hiding the window does, and everything it sent is accounted for once."""
import os, shutil, subprocess, sys, tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
IO = {
    "qmldir": "module Quickshell.Io\nProcess 1.0 Process.qml\nStdioCollector 1.0 StdioCollector.qml\n",
    "StdioCollector.qml": "import QtQuick\nQtObject { property string text: ''; signal streamFinished() }\n",
    "Process.qml": """import QtQuick
QtObject {
  property var command: []
  property bool running: false
  property bool stdinEnabled: false
  property QtObject stdout
  property QtObject stderr
  property var runs: []
  signal exited(int code, int status)
  function write(s) { runs = runs.concat([{ argv: command.join(" "), stdin: s }]) }
}
""",
}


def block(source, start):
    """The declaration that begins at `start`, by its braces."""
    at = source.index(start)
    assert source.count(start) == 1, start
    depth, i = 0, source.index("{", at)
    while True:
        depth += {"{": 1, "}": -1}.get(source[i], 0)
        i += 1
        if depth == 0:
            return source[at:i]


view = (REPO / "BlipView.qml").read_text()
host = (REPO / "BarWidget.qml").read_text()
VIEW = '''import QtQuick
import "SendState.mjs" as SendState
import "MessageActions.mjs" as MessageActions
import "NewConversation.mjs" as NewConversation
import "SourceId.mjs" as SourceId
import "MessageQueue.mjs" as MessageQueue
import "Inbox.mjs" as Inbox
Item {
  id: root
  property var hostWidget
  property var sends: hostWidget.sends
  readonly property var pendingSends: sends.pending
  property var active: ({ chat: "" })
  property bool activeIsGroup: false
  property bool inThread: true
  property bool online: true
  property bool surfaceOpen: true
  property bool peeking: false
  property bool pinToBottom: false
  property var acts: []
  property var bubbles: []
  property int pendingRevision: 0
  property string restoredSendId: ""
  property string note: ""
  property string timeFormat: "hh:mm"
  property var replyTarget: null
  property string threadSendService: ""
  property string threadSendServiceChat: ""
  property int reloadTries: 0
  property string reloadChat: ""
  property var attachDrafts: []
  readonly property int attachCount: attachDrafts.length
  property bool groupSendUncertain: false
  property var loads: []
  property alias draft: composeField.text
  function requestThreadLoad(chat) { loads = loads.concat([chat]) }
  function scrollConversation(dy) {}
  QtObject { id: flick; property real contentHeight: 0 }
  QtObject { id: reloadTimer; function restart() {} }
  QtObject { id: voiceRecorder; property bool active: false; function finish() {} function cancel() {} }
  readonly property var drafts: hostWidget.draftCache
  onDraftsChanged: followDraft()
  QtObject {
    id: composeField
    property string text: ""
    readonly property int length: text.length
    property int cursorPosition: 0
    function forceActiveFocus() {}
    onTextChanged: Inbox.setDraft(root.hostWidget, String(root.active.chat), text)
  }
''' + "\n".join(block(view, f"  function {name}(") for name in (
    "sendServiceFor", "sendTargetFor", "isSendable", "isLiveSendable", "send", "sendNewGroup", "isShowing", "showFailed",
    "refocusDraft", "removeAttachment", "wireStamp", "stampMs", "localDay", "appendPendingBubble", "textEnded",
    "partStarted", "partEnded", "groupEnded", "followDraft")) + "\n" + block(view, "  Connections {\n    target: root.sends") + "\n}\n"

CASE = '''import QtQuick
import QtTest
import "SendState.mjs" as SendState
import "NewConversation.mjs" as NewConversation
import "Inbox.mjs" as Inbox
Item {
  id: root; width: 100; height: 100
  property string binDir: "/bin"
  property bool linkCardSend: false
  property string collectorPath: "/blip/collector.ts"
  property var draftCache: ({})
  readonly property string drafted: Inbox.sidebarDraftKeys(draftCache)   // what the list marks as a draft
  property string confText: ""
  property var told: []
  property var reading: null
  property int refreshes: 0
  QtObject { id: panelLoader; property alias item: popout.item }
  Loader { id: popout; active: false; sourceComponent: View { hostWidget: root } }   // the other surface
  QtObject { id: windowLoader; property alias item: shown.item }
  QtObject { id: settings; function settingValue(text, key) { return "" } }
  function readingSurface() { return reading }
  function fireToasts(list) { told = told.concat(list.map(function(t) { return t.name })) }
  function refresh(deep, force) { refreshes++ }
''' + block(host, "  readonly property alias sends: sendQueue\n  /** A view, on screen or hidden, that has this conversation open. */\n  function chatHeld(") + "\n" \
    + block(host, "  function tellSendFailed(") + "\n" + block(host, "  SendQueue {\n") + "\n  property var fileSendFailures: ({})\n" \
    + block(host, "  function recordFileSendFailure(") + '''
  Loader { id: shown; active: false; sourceComponent: View { hostWidget: root } }
  TestCase {
    name: "BlipSendQueue"; when: windowShown
    readonly property string pat: "+15550100001"
    property var text: proc("text")
    property var file: proc("file")
    property var group: proc("group")
    function proc(name) {
      for (var i = 0; i < sendQueue.resources.length; i++) if (sendQueue.resources[i].objectName === name) return sendQueue.resources[i]
    }
    function init() {
      shown.active = false; popout.active = false
      sendQueue.pending = []; sendQueue.uncertain = []; sendQueue.texts = []; sendQueue.refusedGroups = {}
      root.told = []; root.reading = null; root.draftCache = {}; root.fileSendFailures = {}; root.refreshes = 0
      for (var p of [text, file, group]) p.runs = []
      open({ chat: pat, service: "iMessage" })
    }
    function open(t) { shown.active = true; shown.item.active = t; root.reading = shown.item }
    function hide() { root.reading = null; shown.active = false; wait(0) }
    /** The helper ends, a turn before the queue hears of it. */
    function exit(p, code, out) {
      var stream = p === text ? p.stderr : p.stdout
      stream.text = out || ""; stream.streamFinished()
      p.running = false; p.exited(code, 0)
      wait(20)
    }
    function type(words) { shown.item.draft = words; shown.item.send() }
    function sent(p) { return p.runs.map(function(r) { return r.stdin }) }

    function test_two_texts_and_the_window_goes() {
      type("one"); type("two")
      compare(sent(text), ["one"])
      hide()
      exit(text, 0)
      compare(sent(text), ["one", "two"])
      exit(text, 0)
      compare(sent(text), ["one", "two"])                    // and neither again
      verify(!text.running)
      compare(sendQueue.pending.map(function(p) { return [p.text, p.inFlight, p.failed === true] }),
              [["one", false, false], ["two", false, false]])   // kept until the Mac's rows are read
      compare(sendQueue.uncertain, [])
      compare(root.told, [])
    }
    function test_what_may_have_gone_is_kept_and_never_sent_again() {
      type("one"); type("two")
      hide()
      exit(text, 255, "")
      exit(text, 0)
      compare(sent(text), ["one", "two"])
      compare(sendQueue.uncertain.map(function(p) { return p.text }), ["one"])
      compare(sendQueue.pending[0].failureReason, SendState.UNCONFIRMED)
      compare(root.told, ["⚠ Delivery unconfirmed"])
      open({ chat: pat })
      compare(shown.item.draft, "")
      compare(sent(text), ["one", "two"])
    }
    function test_a_refused_text_waits_on_its_bubble_with_a_notification() {
      type("one"); hide()
      open({ chat: pat })                                    // a new window, not the one that sent it
      root.reading = null
      exit(text, 1, "error: synthetic")
      compare(root.told, ["⚠ Message not sent"])
      compare(shown.item.draft, "")
      compare(shown.item.bubbles.map(function(b) { return [b.text, b.failed] }), [["one", true]])
      verify(SendState.retryCandidate(shown.item.bubbles[0], pat, shown.item.bubbles, sendQueue.pending))
    }
    function test_one_being_read_is_not_told_twice() {
      type("one")
      exit(text, 1, "error: synthetic")
      compare(root.told, [])
      compare(shown.item.draft, "one")
      hide()
      open({ chat: pat }); type("two"); hide()
      exit(text, 1, "send failed: text (error 22)")         // the collector tells the ones Messages has a row for
      compare(root.told, [])
    }
    function files() {
      Inbox.setDraft(root, pat, "caption")
      compare(root.drafted, JSON.stringify([pat]))
      shown.item.attachDrafts = [{ path: "/a.png" }, { path: "/b.png" }, { path: "/c.png" }]
      type("caption")
    }
    function other(t) { popout.active = true; popout.item.active = t; popout.item.followDraft(); return popout.item }
    function test_sending_from_one_view_empties_the_other() {
      var second = other({ chat: pat, service: "iMessage" })
      shown.item.draft = "one"
      compare(second.draft, "one")
      second.draft = "one, and newer"
      shown.item.send()
      compare(sent(text), ["one, and newer"])                // what both showed
      compare([shown.item.draft, second.draft], ["", ""])
      second.draft = "the next"
      exit(text, 1, "error: synthetic")                      // refused: not over the newer draft
      compare([shown.item.draft, second.draft], ["the next", "the next"])
      compare(root.draftCache[pat], "the next")
    }
    function test_a_late_receipt_leaves_a_newer_caption() {
      var second = other({ chat: pat, service: "iMessage" })
      files()
      second.draft = "newer"
      exit(file, 0, '{"ok":true}')
      compare([shown.item.draft, second.draft, root.draftCache[pat]], ["newer", "newer", "newer"])
      exit(file, 0, '{"ok":true}'); exit(file, 0, '{"ok":true}')
      compare(root.draftCache[pat], "newer")
    }
    function test_a_sent_caption_goes_from_both() {
      var second = other({ chat: pat, service: "iMessage" })
      files()
      compare(second.draft, "caption")
      exit(file, 0, '{"ok":true}')
      compare([shown.item.draft, second.draft], ["", ""])
      exit(file, 0, '{"ok":true}'); exit(file, 0, '{"ok":true}')
    }
    function test_what_was_typed_while_a_group_was_made_stays() {
      var g = group_()
      open(g); var second = other(g)
      type("hello")
      shown.item.draft = "typed since"
      exit(group, 0, JSON.stringify({ ok: true, chat: "chat123", guid: "any;+;chat123", service: "iMessage" }))
      compare([shown.item.draft, second.draft], ["typed since", "typed since"])
      compare(root.draftCache, { chat123: "typed since" })
    }
    function test_a_batch_goes_on_without_its_window() {
      files(); hide()
      exit(file, 0, '{"ok":true}')
      compare(root.drafted, "[]")
      compare(root.draftCache[pat], undefined)               // the caption went, and is no draft any more
      exit(file, 0, '{"ok":true}'); exit(file, 0, '{"ok":true}')
      compare(sent(file), ["caption", "", ""])
      compare(file.runs.map(function(r) { return r.argv.split(" ")[3] }), ["/a.png", "/b.png", "/c.png"])
      compare(sendQueue.batch, null)
      compare(root.told, [])
    }
    function test_a_batch_that_stops_says_how_much_never_went() {
      files(); hide()
      exit(file, 0, '{"ok":true}')
      exit(file, 1, "")                                      // no receipt: it may have gone
      compare(file.runs.length, 2)
      verify(!file.running)
      compare(sendQueue.batch, null)
      compare(root.told, ["⚠ Delivery unconfirmed"])
      verify(root.fileSendFailures[pat].indexOf("1 more not sent") > 0)
    }
    function group_() {
      return NewConversation.groupDraft([{ handle: "+15550100001", name: "A" }, { handle: "+15550100002", name: "B" }], "1")
    }
    function test_a_new_group_is_made_without_its_window() {
      var g = group_(); verify(g)
      open(g); type("hello"); hide()
      Inbox.setDraft(root, g.chat, "typed since")
      exit(group, 0, JSON.stringify({ ok: true, chat: "chat123", guid: "any;+;chat123", service: "iMessage" }))
      compare(group.runs.length, 1)
      compare(sendQueue.pending.map(function(p) { return [p.chat, p.text] }), [["chat123", "hello"]])
      compare(root.draftCache["chat123"], "typed since")
      compare(root.drafted, '["chat123"]')
      compare(root.refreshes, 1)
    }
    function test_a_refused_groups_text_waits_for_the_same_people() {
      open(group_()); type("hello"); hide()
      exit(group, 1, '{"ok":false,"error":"Cannot verify recipients","uncertain":false}')
      compare(root.told, ["⚠ New group not created"])
      compare(sendQueue.takeRefused(group_()), "hello")
      compare(sendQueue.takeRefused(group_()), "")
      open(group_()); type("again")
      exit(group, 1, "")                                     // nobody knows: not given back
      verify(shown.item.groupSendUncertain)
      compare(shown.item.draft, "")
      compare(sendQueue.takeRefused(group_()), "")
      type("again"); compare(group.runs.length, 2)
    }
  }
}
'''
CASE = CASE.replace("Settings.settingValue", "settings.settingValue")
runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
with tempfile.TemporaryDirectory(prefix="blip-send-queue-") as folder:
    for name in ("SendQueue.qml", "Inbox.mjs", "NewConversation.mjs", "SendState.mjs", "SourceId.mjs", "MessageActions.mjs", "MessageQueue.mjs"):
        shutil.copy2(REPO / name, folder)
    io = Path(folder, "imports/Quickshell/Io")
    io.mkdir(parents=True)
    for name, text in IO.items():
        (io / name).write_text(text)
    Path(folder, "View.qml").write_text(VIEW)
    Path(folder, "tst_send_queue.qml").write_text(CASE)
    sys.exit(subprocess.run([runner, "-input", folder, "-import", str(Path(folder, "imports")), "-platform", "offscreen"], timeout=60,
                            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": ""}).returncode)
