#!/usr/bin/env python3
"""Run BlipView's shipping send-service wiring under QtTest, without Blip or a Mac.

BlipView keeps thread.ts's `service` with the chat it was loaded for
(noteThreadService) and asks SendState.sendServiceArg what a send carries
(sendServiceFor). Both functions are cut out of the real BlipView.qml and run
against the real SendState.mjs, so a change that drops the chat check or reads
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
    property var pendingSends: []
    property int pendingRevision: 0
    property int nextSendId: 0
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
    property QtObject hostWidget: QtObject { property string binDir: "/synthetic"; property var draftCache: ({}) }
    property var sendQueue: []
    property string sendChat: ""
    property string sendText: ""
    property string sendStamp: ""
    property string sendLocalId: ""
    property int reloadTries: 0
    property string reloadChat: ""
    property string fileSendChat: ""
    property string fileSendText: ""
    property string sendDraftPath: "fixture.png"
    property string sendFileScript: "synthetic"
    property string sendGroupGuid: ""
    property string fileReplyGuid: ""
    property string sendService: ""
    property string sendCaption: ""
    property var attachDrafts: []
    property var fileQueue: []
    readonly property var drafts: hostWidget.draftCache
    QtObject { id: reloadTimer; function restart() {} }
    QtObject { id: voiceRecorder; property bool active: false; property int stops: 0; function finish() { stops++; active = false } function cancel() { active = false } }
    QtObject { id: composeField; property string text: ""; function forceActiveFocus() {} }
    QtObject {
        id: fileSendProc
        property bool running: false
        property bool stdinEnabled: false
        property bool sawExit: false
        property int part: 0
        property string output: ""
        property var command: []
        property var writes: []
        function write(data) { writes = writes.concat([data]) }
    }
    QtObject {
        id: sendProc
        property bool running: false
        property bool stdinEnabled: false
        property bool sawExit: false
        property string lastErr: ""
        property var command: []
        property var writes: []
        function write(data) { writes = writes.concat([data]) }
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
            root.sendQueue = []
            root.bubbles = []
            root.pendingSends = []
            root.attachDrafts = []
            root.restoredSendId = ""
            root.sendDraftPath = "fixture.png"
            root.fileQueue = []
            fileSendProc.writes = []
            fileSendProc.running = false
            composeField.text = ""
            root.sendChat = ""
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
            root.sendQueue = [
                {chat:first.chat, text:"synthetic 🧩", stamp:"t1", localId:"1", target:root.sendTargetFor(first,"").args},
                {chat:second.chat, text:"synthetic two", stamp:"t2", localId:"2", target:root.sendTargetFor(second,"SMS").args}
            ]
            root.pumpSend()
            compare(sendProc.writes, ["synthetic 🧩"])
            compare(sendProc.command.slice(1), ["--chat-id", first.guid, "--yes", "--text-stdin", "--text-stdin-bytes", "14", "--keep-dashes"])
            verify(!sendProc.stdinEnabled)
            sendProc.running = false
            root.pumpSend()
            compare(root.sendChat, first.chat)
            compare(root.sendLocalId, "1")
            compare(root.sendQueue.length, 1)
            root.sendChat = ""
            root.pumpSend()
            compare(root.sendChat, second.chat)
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
            root.pendingSends = [failed]
            composeField.text = "repeat"
            root.restoredSendId = "L1"
            root.retryFailedBubble(failed)
            root.retryFailedBubble(failed)
            compare(composeField.text, "")
            compare(sendProc.writes, ["repeat"])
            compare(root.sendQueue, [])
            compare(root.bubbles.length, 1)
            verify(root.pendingSends[0].inFlight)
        }
        function test_retry_preserves_newer_drafts_and_checks_the_open_conversation() {
            var failed = {localId:"L1", chat:root.active.chat, from_me:true, text:"repeat", failed:true}
            root.bubbles = [failed]
            root.pendingSends = [failed]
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
            root.pendingSends = SendState.markSendFailed(root.pendingSends, id, "refused")
            root.bubbles = SendState.markSendFailed(root.bubbles, id, "refused")
            root.retryFailedBubble(failed)
            compare(root.pendingSends.length, 1)
            root.retryFailedBubble(root.bubbles[2])
            compare(root.pendingSends[0].retryOf, "OLD")
            compare(root.pendingSends.length, 1)
            compare(root.sendQueue.length, 1)
        }
        function test_a_stopped_file_helper_still_owns_its_part_until_the_receipt() {
            root.active = {chat:"chat123", guid:"any;+;chat123"}
            root.fileSendChat = "chat123"
            root.sendGroupGuid = "any;+;chat123"
            root.sendDraftPath = ""
            root.fileQueue = ["one.png", "two.png"]
            root.attachDrafts = [{path:"one.png"}, {path:"two.png"}]
            root.sendCaption = "first only"
            root.pumpFileSend()
            fileSendProc.running = false
            root.pumpFileSend()
            compare(fileSendProc.writes, ["first only"])
            compare(root.sendDraftPath, "one.png")
            compare(root.fileQueue, ["two.png"])
            compare(fileSendProc.command.slice(-2), ["--group-guid", "any;+;chat123"])
            var first = fileSendProc.part
            fileSendProc.output = '{"ok":true}'
            fileSendProc.sawExit = true
            root.finishFileSend(first)
            root.finishFileSend(first)
            tryCompare(fileSendProc, "running", true)
            compare(fileSendProc.writes, ["first only", ""])
            compare(root.attachDrafts, [{path:"two.png"}])
            fileSendProc.running = false
            root.finishFileSend(first)
            compare(root.sendDraftPath, "two.png")
            fileSendProc.sawExit = true
            fileSendProc.output = "invalid receipt"
            root.finishFileSend(fileSendProc.part)
            compare(root.attachDrafts, [{path:"two.png"}])
            compare(root.fileSendChat, "")
            verify(root.note.indexOf("Check Messages") >= 0)
        }
        function test_a_file_reply_names_its_message_and_ends_only_when_it_went() {
            for (var went of [false, true]) {
                root.active = {chat:"+15551234567"}
                root.fileSendChat = "+15551234567"
                root.replyTarget = {guid:"AB-12", chat:"+15551234567"}
                root.fileReplyGuid = "AB-12"
                root.sendGroupGuid = ""
                root.sendDraftPath = ""
                root.attachDrafts = [{path:"one.gif"}]
                root.fileQueue = ["one.gif"]
                root.scrolls = []
                root.pumpFileSend()
                compare(fileSendProc.command.slice(-2), ["--reply-guid", "AB-12"])
                fileSendProc.running = false
                fileSendProc.sawExit = true
                fileSendProc.output = went ? '{"ok":true,"fileSent":true}' : '{"ok":false,"fileSent":false,"error":"draft"}'
                root.finishFileSend(fileSendProc.part)
                compare(root.replyTarget === null, went)
                compare(root.scrolls, went ? [2000] : [])   // sent, the reader is taken to where it lands
                compare(root.attachDrafts.length, went ? 0 : 1)
                compare(root.fileReplyGuid, "")
            }
        }
        function test_partial_file_receipts_only_retire_the_confirmed_part() {
            root.fileSendChat = "chat123"
            root.fileSendText = "caption"
            composeField.text = "caption"
            root.attachDrafts = [{path:"fixture.png"}, {path:"second.png"}]
            root.applyFileReceipt(SendState.fileSendReceipt('{"ok":false,"fileSent":true,"error":"caption failed"}'), true)
            compare(root.attachDrafts, [{path:"second.png"}])
            compare(composeField.text, "caption")
            root.applyFileReceipt(SendState.fileSendReceipt('{"ok":false,"captionSent":true,"error":"file failed"}'), true)
            compare(root.attachDrafts, [{path:"second.png"}])
            compare(composeField.text, "")
        }
        function test_completion_does_not_remove_newer_draft_or_another_chats_chip() {
            root.fileSendChat = "chat123"
            root.fileSendText = "caption"
            root.fileQueue = ["second.png"]
            root.clearAttachments()
            compare(root.fileQueue, ["second.png"])
            root.hostWidget.draftCache = {chat123:"caption", chat456:"newer"}
            composeField.text = "newer"
            root.attachDrafts = [{path:"fixture.png"}]
            root.applyFileReceipt(SendState.fileSendReceipt('{"ok":true}'), false)
            compare(root.attachDrafts, [{path:"fixture.png"}])
            compare(composeField.text, "newer")
            compare(root.drafts.chat123, undefined)
            compare(root.drafts.chat456, "newer")
            root.fileSendText = "older"
            root.applyFileReceipt(SendState.fileSendReceipt('{"ok":true}'), true)
            compare(composeField.text, "newer")
        }
    }
}
'''.replace("@FUNCTIONS@", "\n".join(function(name) for name in (
        "noteThreadService", "sendServiceFor", "sendTargetFor", "isSendable", "send", "pumpSend",
        "isLiveSendable", "wireStamp", "stampMs", "localDay", "appendPendingBubble", "retryFailedBubble",
        "removeAttachment", "clearAttachments", "applyFileReceipt", "pumpFileSend", "finishFileSend")))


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
        for name in ("Inbox.mjs", "SendState.mjs", "NewConversation.mjs", "SourceId.mjs", "MessageActions.mjs", "MessageQueue.mjs"):
            shutil.copyfile(repo / name, dest / name)
        (dest / "tst_send_service.qml").write_text(harness(source.read_text()))
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen",
                 "QT_QPA_PLATFORMTHEME": "generic"}, check=False, timeout=60)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
