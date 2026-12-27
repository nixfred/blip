#!/usr/bin/env python3
"""A file the Mac does not have: the view's own fetch code and the shipping AttachmentDownloads, with stand-ins
for the two processes. What the Mac is asked for, when, and what is on the chip meanwhile and afterwards."""
import os, shutil, subprocess, tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SOURCE = (REPO / "BlipView.qml").read_text()


def block(start):
    """From `start` to the end of its braces."""
    depth = 0
    for end in range(SOURCE.index("{", start), len(SOURCE)):
        depth += {"{": 1, "}": -1}.get(SOURCE[end], 0)
        if depth == 0:
            return SOURCE[start:end + 1]
    raise ValueError(SOURCE[start:start + 40])


FUNCTIONS = ["isImageMime", "isVideoMime", "posterKey", "openableMime", "enqueueFetch", "enqueuePoster", "askForFile",
             "fileInSight", "fileThere", "fileRefused", "pumpFetch", "autoFetchImages", "openAttachment", "noteBrief", "noteCalm"]
IO = {
    "qmldir": "module Quickshell.Io\nProcess 1.0 Process.qml\nStdioCollector 1.0 StdioCollector.qml\n",
    "StdioCollector.qml": "import QtQuick\nQtObject { property string text: ''; signal streamFinished() }\n",
    "Process.qml": """import QtQuick
QtObject {
  property var command: []
  property bool running: false
  property QtObject stdout
  property QtObject stderr
  signal exited(int code, int status)
}
""",
}
CASE = r'''import QtQuick
import QtTest
import Quickshell.Io
import "MessageActions.mjs" as MessageActions
import "MissingFiles.mjs" as MissingFiles
Item {
  id: root
  width: 400; height: 300
  property QtObject hostWidget: QtObject { property string binDir: "/bin"; property bool icloudAttachments: true }
  property bool surfaceOpen: true
  property bool inThread: true
  property bool online: true
  property bool peeking: false
  property var active: ({ chat: "+15550100001", unread: 0 })
  property var attFiles: ({})
  property var attMetrics: ({})
  property var fetchQueue: []
  property string fetchingId: ""
  property string note: ""
  property string fetchScript: "/blip/fetch.ts"
  property string pendingAudioId: ""
  property var settled: []
  property var viewed: []
  function settleAudioFetch(id, ok, error) { if (id === pendingAudioId) settled = settled.concat([id + ok + error]) }
  function settleVideoFetch() {}
  function openInViewer(url) { viewed = viewed.concat([url]) }
  QtObject { id: audioPlayback; property int status: 0 }
  QtObject { id: quickLook; function show(url) { root.viewed = root.viewed.concat([url]) } }
  @PROPERTIES@
  @FUNCTIONS@
  @DOWNLOADS@
  @FETCHER@

  // ten messages of 100 with a photo each: three are on screen
  function photo(id, more) { return Object.assign({ id: String(id), name: "IMG_" + id + ".HEIC", mime: "image/heic", bytes: 2000000 }, more || {}) }
  property var bubbles: []
  Flickable {
    id: flick
    property real headRoom: 0
    anchors.fill: parent; contentHeight: 1000
    Column { Repeater { id: bubbleRepeater; model: root.bubbles; delegate: Item { required property var modelData; width: 400; height: 100 } } }
  }
  TestCase {
    name: "BlipMissingFiles"; when: windowShown
    property var mac
    function init() {
      for (var i = 0; i < downloads.resources.length; i++) if (downloads.resources[i].command !== undefined) mac = downloads.resources[i]
      mac.running = false; fetchProc.running = false
      downloads.jobs = []; downloads.job = null
      root.fetchQueue = []; root.fetchingId = ""; root.attFiles = {}; root.note = ""; root.settled = []; root.viewed = []; root.pendingAudioId = ""
      root.active = { chat: "+15550100001", unread: 0 }; root.peeking = false; root.surfaceOpen = true
      root.hostWidget.icloudAttachments = true
      flick.contentY = 0
      var list = []
      for (var n = 0; n < 10; n++) list.push({ guid: "G" + n, attachments: [photo(n)] })
      root.bubbles = list
      wait(0)
    }
    /** What fetch.ts answers, and its exit. */
    function answer(what) {
      fetchProc.stdout.text = JSON.stringify(Object.assign({ ok: false, online: true, url: "", path: "", error: "" }, what))
      fetchProc.stdout.streamFinished()
      fetchProc.running = false; fetchProc.exited(0, 0); wait(0)
    }
    function gone() { answer({ missing: true, error: "error: attachment file missing on disk" }) }
    function there(id) { answer({ ok: true, url: "file:///cache/" + id + ".jpg", path: "/cache/" + id + ".jpg", renderMime: "image/jpeg" }) }
    function done(code, words) {
      mac.running = false; mac.exited(code, 0)
      mac.stderr.text = words || ""; mac.stderr.streamFinished(); wait(0)
    }
    function asked() { return mac.running ? mac.command.join(" ") : "" }
    function fetching() { return fetchProc.running ? fetchProc.command[2] : "" }

    function test_a_photo_on_screen_comes_by_itself() {
      root.enqueueFetch(photo(1), "", true)
      gone()
      compare(root.attFiles["1"], undefined); verify(downloads.waits("1"))       // no ⚠, and on its way
      compare(asked(), "")                                                      // not while the reader may still be scrolling
      tryVerify(function() { return asked() === "/bin/imsg-download --id 1 --yes" }, 1000)
      root.autoFetchImages()                                                    // a reload meanwhile
      verify(!root.fetchQueue.some(function(j) { return j.id === "1" }))
      root.fetchQueue = []; fetchProc.running = false; root.fetchingId = ""
      done(0)
      compare(fetching(), "1")
      there(1)
      compare(root.attFiles["1"], "file:///cache/1.jpg"); verify(!downloads.waits("1")); compare(root.note, "")
    }
    function test_the_mac_is_asked_once() {
      root.enqueueFetch(photo(1), "", true)
      gone(); tryVerify(asked, 1000); done(0); gone()
      compare(root.attFiles["1"], ""); compare(downloads.jobs, [])
      wait(350); compare(asked(), "")
    }
    function test_what_is_not_on_screen_waits_until_it_is() {
      root.enqueueFetch(photo(8), "", true)
      gone(); wait(400)
      compare(asked(), "")
      flick.contentY = 200; wait(100); flick.contentY = 650                     // past it, and there
      tryVerify(function() { return asked() === "/bin/imsg-download --id 8 --yes" }, 1000)
    }
    function test_a_click_goes_first_from_anywhere_and_is_carried_out() {
      root.enqueueFetch(photo(1), "", true); gone(); tryVerify(asked, 1000)
      root.enqueueFetch(photo(2), "", true); gone()
      root.openAttachment(photo(8)); gone()
      compare(root.note, root.icloudNote); verify(root.noteCalm(root.note))      // on its way, not a failure
      done(0); there(1)
      compare(asked(), "/bin/imsg-download --id 8 --yes")
      root.enqueueFetch(photo(3), "", true); root.enqueueFetch(photo(4), "", true)
      done(0); there(3); tryVerify(function() { return fetching() === "8" }, 500); compare(root.note, "")       // ahead of what nobody clicked
      there(8); compare(root.viewed, ["file:///cache/8.jpg"])
      tryVerify(function() { return fetching() === "4" }, 500); there(4)
      tryVerify(function() { return asked() === "/bin/imsg-download --id 2 --yes" }, 1000)
    }
    function test_a_click_on_one_that_is_already_coming() {
      root.enqueueFetch(photo(1), "", true); gone(); tryVerify(asked, 1000)
      root.openAttachment(photo(1))
      compare(fetching(), "")                                                   // the Mac would say the same again
      done(0); there(1)
      compare(root.viewed, ["file:///cache/1.jpg"])
    }
    function test_the_files_that_are_there_do_not_wait() {
      root.enqueueFetch(photo(1), "", true); gone(); tryVerify(asked, 1000)
      root.enqueueFetch(photo(2), "", true)
      compare(fetching(), "2"); there(2); compare(root.attFiles["2"], "file:///cache/2.jpg")
    }
    function test_a_refusal() {
      root.enqueueFetch(photo(1), "", true); gone(); tryVerify(asked, 1000)
      done(75, "imsg-download: iCloud did not deliver that file\n")
      compare(root.attFiles["1"], ""); compare(root.note, "")                   // ⚠, and no words nobody asked for
      root.openAttachment(photo(1)); gone()
      done(77, "imsg-download: Accessibility is not granted.\n")
      compare(root.attFiles["1"], ""); compare(root.note, "fetch failed — Accessibility is not granted.")
      root.attFiles = { 2: "file:///cache/2-prev.jpg" }                         // a picture that is on screen stays there
      root.openAttachment(photo(2)); gone(); done(75, "imsg-download: no\n")
      compare(root.attFiles["2"], "file:///cache/2-prev.jpg"); compare(root.note, "fetch failed — no")
      root.pendingAudioId = "3"
      root.enqueueFetch(photo(3, { mime: "audio/x-caf" }), "audio-play", false); gone(); compare(root.settled, [])
      done(75, "imsg-download: no\n"); compare(root.settled, ["3falseno"])
    }
    function test_a_glance_at_something_new_asks_for_nothing() {
      root.active = { chat: "+15550100001", unread: 2 }; root.peeking = true
      root.enqueueFetch(photo(1), "", true); gone(); wait(400)
      compare(asked(), ""); verify(!downloads.waits("1"))
      root.peeking = false
      tryVerify(asked, 1000); verify(downloads.waits("1"))
      done(0); there(1)
      root.surfaceOpen = false
      root.enqueueFetch(photo(2), "", true); gone(); wait(400); compare(asked(), "")
    }
    function test_another_conversation_takes_only_the_clicked_ones_along() {
      root.enqueueFetch(photo(1), "", true); gone()
      root.enqueueFetch(photo(2), "forward"); gone()
      root.active = { chat: "chat900000000000000001", unread: 0 }
      compare(downloads.jobs.map(function(j) { return j.id + j.action + j.chat }), ["2forward+15550100001"])
    }
    function test_a_video_gets_its_first_frame_once_it_is_there() {
      var clip = photo(1, { mime: "video/quicktime", name: "IMG_1.MOV", bytes: 9000000 })
      root.enqueuePoster(clip); gone()
      verify(downloads.waits("1"))
      tryVerify(function() { return asked() === "/bin/imsg-download --id 1 --yes" }, 1000)
      root.enqueuePoster(clip); compare(root.fetchQueue, []); compare(fetching(), "")
      done(0); compare(fetchProc.command.slice(-1), ["--poster"]); there("1-poster")
      compare(root.attFiles["1-poster"], "file:///cache/1-poster.jpg")
      // too large to come by itself: the click brings it, and its frame after it
      var film = photo(2, { mime: "video/quicktime", name: "IMG_2.MOV", bytes: 60000000 })
      root.enqueuePoster(film); gone()
      compare(root.attFiles["2-poster"], ""); compare(downloads.jobs, [])
      root.openAttachment(film); gone(); done(0)
      compare(fetching(), "2"); compare(root.attFiles["2-poster"], undefined)
      answer({ ok: true, url: "file:///cache/2.mov", path: "/cache/2.mov" })
      compare(root.viewed, ["file:///cache/2.mov"]); tryCompare(fetchProc, "running", true); compare(fetchProc.command.slice(-1), ["--poster"])
    }
    function test_with_the_setting_off_it_is_as_before_and_a_click_says_where_it_is() {
      root.enqueueFetch(photo(8), "", true); gone()
      verify(downloads.jobs.length === 1)
      root.hostWidget.icloudAttachments = false
      compare(downloads.jobs, [])
      flick.contentY = 650; wait(350); compare(asked(), "")
      root.enqueueFetch(photo(1), "", true); gone()
      compare(root.attFiles["1"], ""); compare(root.note, ""); compare(downloads.jobs, [])
      root.openAttachment(photo(1)); gone()
      verify(root.note.indexOf("Settings") > 0, root.note); compare(downloads.jobs, [])
    }
    function test_a_tool_that_is_not_there_is_said_and_the_next_one_runs() {
      root.openAttachment(photo(1)); gone(); verify(asked())
      mac.running = false; wait(20)
      verify(root.note.indexOf("did not start") > 0, root.note)
      root.openAttachment(photo(2)); gone(); compare(asked(), "/bin/imsg-download --id 2 --yes")
    }
    function test_a_reason_that_comes_after_the_exit() {
      root.openAttachment(photo(1)); gone()
      root.enqueueFetch(photo(2), "", true); gone()
      mac.running = false; mac.exited(75, 0); wait(0)
      compare(root.note, root.icloudNote)
      mac.stderr.text = "imsg-download: late words"; mac.stderr.streamFinished()
      compare(root.note, "fetch failed — late words"); verify(!root.noteCalm(root.note))
      tryVerify(function() { return asked() === "/bin/imsg-download --id 2 --yes" }, 200)
      wait(150)
      compare(asked(), "/bin/imsg-download --id 2 --yes")
    }
  }
}
'''


def main():
    runner = (os.environ.get("QMLTESTRUNNER") or next((p for p in ("/usr/lib/qt6/bin/qmltestrunner", "/usr/lib/qt6/libexec/qmltestrunner")
                                                       if Path(p).is_file()), None) or shutil.which("qmltestrunner"))
    if not runner:
        raise SystemExit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    properties = [line for line in SOURCE.splitlines() if any(line.startswith("  " + p) for p in (
        "readonly property bool icloudOn", "readonly property string icloudNote", "property var fetchJob", "property bool fetchJob",
        "property string fetchJob", "readonly property int autoFetchMaxSource", "readonly property int videoMaxSource"))]
    case = (CASE.replace("@PROPERTIES@", "\n".join(properties))
            .replace("@FUNCTIONS@", "\n".join(block(SOURCE.index("  function " + name + "(")) for name in FUNCTIONS))
            .replace("@DOWNLOADS@", block(SOURCE.index("  AttachmentDownloads {")))
            .replace("@FETCHER@", block(SOURCE.rindex("  Process {", 0, SOURCE.index("    id: fetchProc\n")))))
    with tempfile.TemporaryDirectory(prefix="blip-missing-files-") as folder:
        for name in ("AttachmentDownloads.qml", "MissingFiles.mjs", "MessageActions.mjs", "SourceId.mjs", "TapbackActions.mjs"):
            shutil.copy2(REPO / name, folder)
        io = Path(folder, "imports/Quickshell/Io")
        io.mkdir(parents=True)
        for name, text in IO.items():
            (io / name).write_text(text)
        Path(folder, "tst_missing.qml").write_text(case)
        return subprocess.run([runner, "-input", folder, "-import", str(Path(folder, "imports")), "-platform", "offscreen"], timeout=60,
                              env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": ""}).returncode


if __name__ == "__main__":
    raise SystemExit(main())
