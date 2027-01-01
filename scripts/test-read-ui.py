#!/usr/bin/env python3
"""Run the shipping badge/read bindings with synthetic data, without Blip or a Mac.

Requires Qt 6's qmltestrunner and QtQuick/QtTest QML modules. An optional source
argument lets the same regression test be run against an older BarWidget.qml.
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
        end = source.index("\n  }", start) + len("\n  }")
        return source[start:end]

    binding = next(line for line in source.splitlines()
                   if "property string threadsJson:" in line)
    goto = next(line for line in source.splitlines() if 'return root.show(chat) ? "shown"' in line)
    start = source.index("            var j = JSON.stringify(list)")
    end = source.index("            root.healthy", start)
    return '''import QtQuick
import QtTest
Item {
    id: root
    property var threads: []
    property var localReads: ({})
    property var localUnreads: ({})
    property var localBlocks: ({})
    property int unread: 0
    property int generation: 0
    property var markedKnown: ({})
    property string actingKnown: ""
    property var asked: []
    property bool automationOn: false
    property string automationOff: "disabled"
    function show(chat) { return chat === "A" }
    QtObject {
        id: ipc
        @GOTO@
    }
    @BINDING@
    property double lastGoodPoll: 0
    property double steadySince: 0
    property string collectorPath: "collector.ts"
    QtObject { id: collector; property var command: []; property bool running: false }
    function refresh(deep, all, read, seen, unread, act, target) { if (act) asked = asked.concat([act + " " + target]) }
    function anySurfaceOpen() { return false }
    @FUNCTIONS@
    function poll(list) {
        @UPDATE@
    }
    TestCase {
        name: "BlipBadge"
        function rows() {
            return [
                {chat:"A", unread:1, generation:root.generation, last_ts:"2026-09-01T10:00:00Z"},
                {chat:"B", unread:2, generation:root.generation, last_ts:"2026-09-01T10:00:00Z"}
            ]
        }
        function init() {
            root.generation++
            root.threads = []
            root.localReads = ({})
            root.localUnreads = ({})
            root.localBlocks = ({})
            root.unread = 0
        }
        function test_goto_keeps_its_public_name_and_automation_gate() {
            root.automationOn = false
            compare(ipc["goto"]("A"), "disabled")
            root.automationOn = true
            compare(ipc["goto"]("A"), "shown")
            compare(ipc["goto"](""), "not a conversation id")
            root.automationOn = false
        }
        function test_expired_read_then_identical_poll() {
            var original = rows()
            root.poll(original)
            root.markThreadRead("A", original[0].last_ts)
            compare(root.unread, 1) // conversations, not the remaining message rows
            // A slow/failed collector write can outlive optimistic suppression.
            root.localReads = {A: {ts: original[0].last_ts, at: Date.now() - 61000}}
            root.poll(root.applyLocalReads(original))
            compare(root.threads[0].unread, 1)
            compare(root.unread, 2)
        }
        function test_mark_all_then_identical_poll() {
            var original = rows()
            root.poll(original)
            root.markAllRead()
            compare(root.unread, 0)
            root.localReads = ({})
            root.poll(root.applyLocalReads(original))
            compare(root.threads[0].unread, 1)
            compare(root.threads[1].unread, 2)
            compare(root.unread, 2)
        }
        function test_read_suppresses_inflight_poll_until_new_activity() {
            var original = rows()
            root.poll(original)
            root.markThreadRead("A", original[0].last_ts)
            root.poll(root.applyLocalReads(original))
            compare(root.unread, 1)
            compare(root.threads[0].unread, 0)
            original[0].last_ts = "2026-09-01T11:00:00Z"
            root.poll(root.applyLocalReads(original))
            compare(root.unread, 2)
            compare(root.threads[0].unread, 1)
        }
        // The receipts a Mac missed come in its first minutes back. Asked any sooner, a message that has arrived would be
        // told as one that has not.
        function asksForLate() { root.runRefresh({readChat: ""}); return collector.command.indexOf("--late") > 0 }
        function ago(minutes) { return Date.now() - minutes * 60000 }
        function test_late_messages_are_asked_for_only_while_polls_come_in() {
            compare(asksForLate(), false)                            // the bar has just started
            root.notePoll(true); compare(asksForLate(), false)
            root.steadySince = ago(4.9); compare(asksForLate(), false)
            root.steadySince = ago(5.1); compare(asksForLate(), true)
            root.lastGoodPoll = ago(2); root.notePoll(true); compare(asksForLate(), true)
            root.lastGoodPoll = ago(60); compare(asksForLate(), false)   // this machine slept: not its first poll
            root.notePoll(true); compare(asksForLate(), false)           // and not the ones right after
            root.steadySince = ago(6); compare(asksForLate(), true)
            root.notePoll(false); compare(asksForLate(), false)          // the Mac is away, or nobody is logged in to it
            root.notePoll(true); compare(asksForLate(), false)
        }
        // Mark as Known: gone from Unknown Senders at once, whatever a poll already on its way says, and
        // from the Mac's own answer on it is where the Mac says.
        function strangers() {
            return [{chat:"A", unread:1, last_ts:"1", folder:"unknown"}, {chat:"B", unread:1, last_ts:"1", folder:"unknown"},
                    {chat:"C", unread:1, last_ts:"1", folder:"spam"}]
        }
        function lists() { return root.threads.map(function(t) { return t.folder || "messages" }).join(" ") }
        function landed(list) { root.settleKnown(); root.poll(root.outOfList(list)) }
        function test_marked_known_leaves_at_once_and_a_late_poll_does_not_put_it_back() {
            root.markedKnown = ({}); root.actingKnown = ""; root.asked = []
            landed(strangers())
            compare(root.unread, 0)
            root.conversationAct("known", "A")
            compare(lists(), "messages unknown spam")
            compare(root.unread, 1)                       // it counts on the badge now
            compare(root.asked, ["known A"])
            landed(strangers())                           // the poll that was in flight
            compare(lists(), "messages unknown spam")
            root.runRefresh({act:"known", actTarget:"A", readChat:"", deep:true})
            verify(collector.command.join(" ").indexOf("--act known --target A") > 0)
            var after = strangers(); delete after[0].folder
            landed(after)
            compare(lists(), "messages unknown spam")
            compare(Object.keys(root.markedKnown).length, 0)
        }
        function test_not_spam_leaves_spam_and_a_refusal_puts_it_back() {
            root.markedKnown = ({}); root.actingKnown = ""; root.asked = []
            landed(strangers())
            root.conversationAct("notspam", "C")
            compare(lists(), "unknown unknown messages")
            compare(root.asked, ["notspam C"])
            landed(strangers())                           // the poll that was in flight
            compare(lists(), "unknown unknown messages")
            root.runRefresh({act:"notspam", actTarget:"C", readChat:"", deep:true})
            verify(collector.command.join(" ").indexOf("--act notspam --target C") > 0)
            landed(strangers())
            compare(lists(), "unknown unknown spam")
        }
        function test_a_refused_mark_as_known_goes_back() {
            root.markedKnown = ({}); root.actingKnown = ""
            landed(strangers())
            root.conversationAct("known", "A")
            root.conversationAct("known", "B")
            root.runRefresh({act:"known", actTarget:"A", readChat:"", deep:true})
            landed(strangers())
            compare(lists(), "unknown messages spam")     // A was refused; B has yet to be asked
            root.runRefresh({act:"known", actTarget:"B", readChat:"", deep:true})
            root.settleKnown()                            // a run that ended with no answer
            landed(strangers())
            compare(lists(), "unknown unknown spam")
            compare(root.unread, 0)
        }
        function test_identical_poll_does_not_replace_model() {
            root.poll(rows())
            var model = root.threads
            root.poll(rows())
            verify(root.threads === model)
        }
    }
}
'''.replace("@BINDING@", binding).replace("@FUNCTIONS@", "\n".join(
        function(name) for name in ("unreadChatCount", "noteLocalRead", "applyLocalReads",
                                    "markThreadRead", "markAllRead", "runRefresh", "notePoll", "steady",
                                    "outOfList", "settleKnown", "compareThreads", "conversationAct")
    )).replace("@UPDATE@", source[start:end]).replace("@GOTO@", goto)


def main():
    source = (Path(sys.argv[1]) if len(sys.argv) > 1 else
              Path(__file__).resolve().parents[1] / "BarWidget.qml")
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(path) for path in (
            Path("/usr/lib/qt6/bin/qmltestrunner"),
            Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-read-ui-") as directory:
        (Path(directory) / "tst_badge.qml").write_text(harness(source.read_text()))
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen",
                 "QT_QPA_PLATFORMTHEME": "generic"}, check=False)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
