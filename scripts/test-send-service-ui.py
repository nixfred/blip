#!/usr/bin/env python3
"""Run BlipView's shipping send-service wiring under QtTest, without Blip or a Mac.

BlipView keeps thread.ts's `service` with the chat it was loaded for
(noteThreadService) and asks SendState.sendServiceArg what a send carries
(sendServiceFor). Both functions are cut out of the real BlipView.qml and run
against the real SendState.mjs and SendQueue.qml, so a change that drops the chat check or reads
the list row's label first fails here, not only in a text match (#165 review).

Requires Qt 6's qmltestrunner and the QtQuick/QtTest QML modules. An optional
argument runs the same checks against another BlipView.qml.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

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
  property var writes: []
  signal exited(int code, int status)
  function write(s) { writes = writes.concat([s]) }
}
""",
}


def harness(source):
    def function(name):
        start = source.index(f"  function {name}(")
        line = source[start:source.index("\n", start)]
        if line.endswith("}"):
            return line
        end = source.index("\n  }", start) + len("\n  }")
        return source[start:end]

    return '''import QtQuick
import QtTest
import "SendState.mjs" as SendState
import "Inbox.mjs" as Inbox
import "MessageActions.mjs" as MessageActions
import "NewConversation.mjs" as NewConversation
import "SourceId.mjs" as SourceId
import "MessageQueue.mjs" as MessageQueue
Item {
    id: root
    property var acts: []
    property var active: ({chat: "", service: ""})
    property bool activeIsGroup: false
    property bool inThread: true
    property bool online: true
    property bool macSignedOut: false
    property bool pinToBottom: false
    property var bubbles: []
    readonly property var pendingSends: sends.pending
    property int pendingRevision: 0
    property string restoredSendId: ""
    property string note: ""
    property string timeFormat: "hh:mm"
    property var replyTarget: null
    QtObject { id: flick; property real contentHeight: 2000 }
    property var scrolls: []
    function scrollConversation(dy) { scrolls = scrolls.concat([dy]) }
    readonly property int attachCount: attachDrafts.length
    property string threadSendService: ""
    property string threadSendServiceChat: ""
    property int reloadTries: 0
    property string reloadChat: ""
    property var attachDrafts: []
    property var drafts: ({})
    QtObject { id: reloadTimer; function restart() {} }
    QtObject { id: voiceRecorder; property bool active: false; property int stops: 0; function finish() { stops++; active = false } function cancel() { active = false } }
    QtObject { id: composeField; property string text: ""; function forceActiveFocus() {} }
    property bool surfaceOpen: false
    property bool peeking: false
    readonly property alias sends: queue
    SendQueue {
        id: queue
        binDir: "/synthetic"
        fileScript: "synthetic"
        onTextEnded: (job, failure) => root.textEnded(job, failure)
        onPartStarted: (batch, left) => root.partStarted(batch, left)
        onPartEnded: (batch, receipt, left, over) => root.partEnded(batch, receipt, left, over)
    }
    property var sendProc: proc("text")
    property var fileSendProc: proc("file")
    function proc(name) {
        for (var i = 0; i < queue.resources.length; i++) if (queue.resources[i].objectName === name) return queue.resources[i]
    }
    @FUNCTIONS@
    TestCase {
        name: "BlipSendService"
        function init() {
            root.active = {chat: "+15551234567", service: "iMessage"}
            root.acts = []
            root.online = true
            root.macSignedOut = false
            root.note = ""
            root.activeIsGroup = false
            root.noteThreadService("", "")
            root.bubbles = []
            queue.pending = []
            queue.texts = []
            queue.text = null
            queue.batch = null
            root.attachDrafts = []
            root.restoredSendId = ""
            fileSendProc.writes = []
            fileSendProc.running = false
            composeField.text = ""
            root.replyTarget = null
            root.reloadChat = ""
            sendProc.running = false
            sendProc.writes = []
        }
        // 2026-11-12: a contact texting on RCS whose chat row still said iMessage.
        function test_loaded_rows_beat_the_label() {
            root.noteThreadService("+15551234567", "RCS")
            compare(root.sendServiceFor("+15551234567"), "RCS")
        }
        // "Send as Text Message" on one message: the next one does not wait for chat.db to say why.
        function test_while_one_goes_as_a_text_the_next_one_does_too() {
            root.noteThreadService("+15551234567", "iMessage")
            compare(root.sendServiceFor("+15551234567"), "")
            root.acts = MessageQueue.enqueue([], {kind: "text", chat: "+15551234567", guid: "L", text: "x"}, 1)
            compare(root.sendServiceFor("+15551234567"), "SMS")
            compare(root.sendServiceFor("+15550000000"), "")
            root.acts = MessageQueue.finished(MessageQueue.started(root.acts, 1), 1, "no")
            compare(root.sendServiceFor("+15551234567"), "")
        }
        function test_rows_loaded_for_another_chat_never_decide() {
            root.noteThreadService("+15550000000", "RCS")
            root.active = {chat: "+15551234567", service: "SMS"}
            compare(root.sendServiceFor("+15551234567"), "SMS")
        }
        function test_a_load_that_named_no_service_leaves_the_label() {
            root.noteThreadService("+15551234567", undefined)
            root.active = {chat: "+15551234567", service: "SMS"}
            compare(root.sendServiceFor("+15551234567"), "SMS")
        }
        function test_imessage_carries_no_service() {
            root.noteThreadService("+15551234567", "iMessage")
            root.active = {chat: "+15551234567", service: "SMS"}
            compare(root.sendServiceFor("+15551234567"), "")
        }
        function test_a_group_never_carries_a_service() {
            root.activeIsGroup = true
            root.active = {chat: "abcdef0123456789abcdef0123456789", service: "RCS"}
            root.noteThreadService("abcdef0123456789abcdef0123456789", "RCS")
            compare(root.sendServiceFor("abcdef0123456789abcdef0123456789"), "")
        }
        function test_an_email_never_carries_sms() {
            root.active = {chat: "pat@example.com", service: "SMS"}
            compare(root.sendServiceFor("pat@example.com"), "")
        }
        function test_group_target_requires_a_matching_group_or_known_alias() {
            var g = {chat:"chat123", handle:"+15551234567", guid:"SMS;+;chat456"}
            verify(!root.isSendable(g))
            compare(root.sendTargetFor(g, "SMS").args, [])
            g.aliases = ["chat456"]
            verify(root.isSendable(g))
            compare(root.sendTargetFor(g, "SMS").args, ["--chat-id", "SMS;+;chat456"])
            g.guid = "iMessage;-;+15551234567"
            verify(!root.isSendable(g))
            verify(!root.isSendable({chat:"@example.com"}))
            verify(root.isSendable({chat:"611"}))
            verify(root.isSendable({chat:"new-group:123"}))
        }
        function test_next_send_waits_for_completion_even_when_process_has_exited() {
            var first = {chat:"chat123", guid:"any;+;chat123"}
            var second = {chat:"611", service:"SMS"}
            queue.sendText({chat:first.chat, text:"synthetic 🧩", stamp:"t1", localId:"1", target:root.sendTargetFor(first,"").args}, {chat:first.chat, localId:"1"})
            queue.sendText({chat:second.chat, text:"synthetic two", stamp:"t2", localId:"2", target:root.sendTargetFor(second,"SMS").args}, {chat:second.chat, localId:"2"})
            compare(sendProc.writes, ["synthetic 🧩"])
            compare(sendProc.command.slice(1), ["--chat-id", first.guid, "--yes", "--text-stdin", "--text-stdin-bytes", "14", "--keep-dashes"])
            verify(!sendProc.stdinEnabled)
            sendProc.running = false
            queue.nextText()
            compare(queue.text.localId, "1")
            compare(queue.texts.length, 1)
            sendProc.sawExit = true
            queue.endText(0, 0)
            tryVerify(function() { return queue.text !== null && queue.text.chat === second.chat })
            compare(sendProc.writes, ["synthetic 🧩", "synthetic two"])
            compare(sendProc.command.slice(1), ["--to", "611", "--service", "SMS", "--yes", "--text-stdin", "--text-stdin-bytes", "13", "--keep-dashes"])
        }
        function test_enter_while_recording_stops_it_and_sends_nothing() {
            composeField.text = "a caption"
            voiceRecorder.active = true
            root.send()
            compare(voiceRecorder.stops, 1)
            compare(composeField.text, "a caption")
            compare(sendProc.writes, [])
        }
        function test_offline_enter_keeps_the_draft_and_a_cached_logout_cannot_block_recovery() {
            root.online = false
            composeField.text = "still here"
            root.send()
            compare(composeField.text, "still here")
            compare(sendProc.writes, [])
            compare(root.pendingSends, [])
            root.online = true
            root.macSignedOut = true
            root.bubbles = [{guid:"VISIBLE", from_me:false, text:"prior"}]
            root.send()
            compare(composeField.text, "")
            compare(sendProc.writes, ["still here"])
            compare(root.pendingSends[0].afterGuid, "VISIBLE")
        }
        function test_retry_only_consumes_its_own_restored_draft_and_runs_once() {
            var failed = {localId:"L1", chat:root.active.chat, from_me:true, text:"repeat", failed:true}
            root.macSignedOut = true
            root.bubbles = [failed]
            queue.pending = [failed]
            composeField.text = "repeat"
            root.restoredSendId = "L1"
            root.retryFailedBubble(failed)
            root.retryFailedBubble(failed)
            compare(composeField.text, "")
            compare(sendProc.writes, ["repeat"])
            compare(queue.texts, [])
            compare(root.bubbles.length, 1)
            verify(root.pendingSends[0].inFlight)
        }
        function test_retry_preserves_newer_drafts_and_checks_the_open_conversation() {
            var failed = {localId:"L1", chat:root.active.chat, from_me:true, text:"repeat", failed:true}
            root.bubbles = [failed]
            queue.pending = [failed]
            composeField.text = "newer draft"
            root.active = {chat:"611", service:"SMS"}
            root.retryFailedBubble(failed)
            compare(sendProc.writes, [])
            root.active = {chat:failed.chat, service:"RCS"}
            root.retryFailedBubble(failed)
            compare(sendProc.writes, ["repeat"])
            compare(composeField.text, "newer draft")
        }
        function test_retry_keeps_its_original_guid_until_a_new_row_arrives() {
            var failed = {guid:"OLD", from_me:true, text:"repeat", failed:true}
            var last = {guid:"LATEST", from_me:false, text:"later"}
            root.bubbles = [failed, last]
            root.retryFailedBubble(failed)
            compare(root.pendingSends[0].afterGuid, "LATEST")
            compare(root.pendingSends[0].retryOf, "OLD")
            var id = root.pendingSends[0].localId
            queue.pending = SendState.markSendFailed(queue.pending, id, "refused")
            root.bubbles = SendState.markSendFailed(root.bubbles, id, "refused")
            root.retryFailedBubble(failed)
            compare(root.pendingSends.length, 1)
            root.retryFailedBubble(root.bubbles[2])
            compare(root.pendingSends[0].retryOf, "OLD")
            compare(root.pendingSends.length, 1)
            compare(queue.texts.length, 1)
        }
        function test_a_stopped_file_helper_still_owns_its_part_until_the_receipt() {
            root.active = {chat:"chat123", guid:"any;+;chat123"}
            root.activeIsGroup = true
            root.attachDrafts = [{path:"one.png"}, {path:"two.png"}]
            composeField.text = "first only"
            root.send()
            compare(root.note, "sending… (2 left)")
            fileSendProc.running = false
            queue.nextPart()
            compare(fileSendProc.writes, ["first only"])
            compare(queue.batch.path, "one.png")
            compare(queue.batch.paths, ["two.png"])
            compare(fileSendProc.command.slice(-2), ["--group-guid", "any;+;chat123"])
            root.send()                                  // the batch is still on its way
            compare(root.note, "a message is already sending")
            var first = fileSendProc.part
            fileSendProc.output = '{"ok":true}'
            fileSendProc.sawExit = true
            queue.endPart(first)
            queue.endPart(first)
            tryCompare(fileSendProc, "running", true)
            compare(fileSendProc.writes, ["first only", ""])
            compare(root.attachDrafts, [{path:"two.png"}])
            compare(composeField.text, "")
            fileSendProc.running = false
            queue.endPart(first)
            compare(queue.batch.path, "two.png")
            fileSendProc.sawExit = true
            fileSendProc.output = "invalid receipt"
            queue.endPart(fileSendProc.part)
            compare(root.attachDrafts, [{path:"two.png"}])
            compare(queue.batch, null)
            verify(root.note.indexOf("Check Messages") >= 0)
            verify(root.note.indexOf("1 still attached") > 0)
        }
        function test_a_file_reply_names_its_message_and_ends_only_when_it_went() {
            for (var went of [false, true]) {
                root.active = {chat:"+15551234567"}
                root.replyTarget = {guid:"AB-12", chat:"+15551234567"}
                root.attachDrafts = [{path:"one.gif"}]
                root.scrolls = []
                root.send()
                compare(fileSendProc.command.slice(-2), ["--reply-guid", "AB-12"])
                fileSendProc.running = false
                fileSendProc.sawExit = true
                fileSendProc.output = went ? '{"ok":true,"fileSent":true}' : '{"ok":false,"fileSent":false,"error":"draft"}'
                queue.endPart(fileSendProc.part)
                compare(root.replyTarget === null, went)
                compare(root.scrolls, went ? [2000] : [])   // sent, the reader is taken to where it lands
                compare(root.attachDrafts.length, went ? 0 : 1)
                compare(queue.batch, null)
            }
        }
        function ended(raw, chat, paths) {
            root.partEnded({chat:chat, path:"fixture.png", paths:paths || [], text:"caption", replyGuid:"", from:root},
                SendState.fileSendReceipt(raw), 1, true)
        }
        function test_partial_file_receipts_only_retire_the_confirmed_part() {
            root.active = {chat:"chat123"}
            composeField.text = "caption"
            root.attachDrafts = [{path:"fixture.png"}, {path:"second.png"}]
            ended('{"ok":false,"fileSent":true,"error":"caption failed"}', "chat123", ["second.png"])
            compare(root.attachDrafts, [{path:"second.png"}])
            compare(composeField.text, "caption")
            compare(root.note, "caption failed · 1 still attached")
            ended('{"ok":false,"captionSent":true,"error":"file failed"}', "chat123")
            compare(root.attachDrafts, [{path:"second.png"}])
            compare(composeField.text, "")
            root.attachDrafts = []                        // a new window: the files are not in its draft
            ended('{"ok":false,"error":"file failed"}', "chat123", ["second.png"])
            compare(root.note, "file failed · 1 more not sent")
        }
        function test_completion_does_not_remove_newer_draft_or_another_chats_chip() {
            root.active = {chat:"chat456"}
            composeField.text = "caption"
            root.attachDrafts = [{path:"fixture.png"}]
            ended('{"ok":true}', "chat123")
            compare(root.attachDrafts, [{path:"fixture.png"}])
            compare(composeField.text, "caption")
            composeField.text = "newer"
            ended('{"ok":true}', "chat456")
            compare(composeField.text, "newer")
        }
    }
}
'''.replace("@FUNCTIONS@", "\n".join(function(name) for name in (
        "noteThreadService", "sendServiceFor", "sendTargetFor", "isSendable", "send", "isShowing", "showFailed", "refocusDraft",
        "isLiveSendable", "wireStamp", "stampMs", "localDay", "appendPendingBubble", "retryFailedBubble",
        "removeAttachment", "textEnded", "partStarted", "partEnded")))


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
    with tempfile.TemporaryDirectory(prefix="blip-send-service-ui-") as directory:
        dest = Path(directory)
        for name in ("SendState.mjs", "NewConversation.mjs", "SourceId.mjs", "MessageActions.mjs", "MessageQueue.mjs", "Inbox.mjs", "SendQueue.qml"):
            shutil.copyfile(repo / name, dest / name)
        io = dest / "imports/Quickshell/Io"
        io.mkdir(parents=True)
        for name, text in IO.items():
            (io / name).write_text(text)
        (dest / "tst_send_service.qml").write_text(harness(source.read_text()))
        result = subprocess.run(
            [runner, "-input", directory, "-import", str(dest / "imports"), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen",
                 "QT_QPA_PLATFORMTHEME": "generic"}, check=False, timeout=60)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
