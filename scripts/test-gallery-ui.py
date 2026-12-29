#!/usr/bin/env python3
"""The shipping InboxPanel.qml: its photo grid and the pages of a gallery section, under real clicks and
keys, with a stand-in for the view and the search script. No Mac, no message."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

REPO = Path(__file__).resolve().parents[1]
MODULES = {
    "Quickshell/Io/qmldir": "module Quickshell.Io\nProcess 1.0 Process.qml\nStdioCollector 1.0 StdioCollector.qml\nsingleton Made 1.0 Made.qml\n",
    "Quickshell/Io/Made.qml": "pragma Singleton\nimport QtQuick\nQtObject { property var process: null }\n",
    "Quickshell/Io/StdioCollector.qml": "import QtQuick\nQtObject { property string text: ''; signal streamFinished() }\n",
    "Quickshell/Io/Process.qml": """import QtQuick
QtObject {
  property var command: []
  property bool running: false
  property bool stdinEnabled: false
  property QtObject stdout
  property string wrote: ''
  signal exited(int code, int status)
  function write(t) { wrote = t }
  Component.onCompleted: Made.process = this
}
""",
    "qs/Ui/qmldir": "module qs.Ui\nTextField 1.0 TextField.qml\n",
    "qs/Ui/TextField.qml": "import QtQuick\nimport QtQuick.Controls as C\nC.TextField { property color foreground; property color accent }\n",
}
CASE = r'''import QtQuick
import QtTest
import Quickshell.Io
Item {
  id: view
  width: 640; height: 680
  Rectangle { anchors.fill: parent; color: "#101116" }
  palette.window: "#1f2026"
  property QtObject hostWidget: QtObject {
    property var savedRows: []; property bool saveFailed: false; property var uncertainSends: []
    signal conversationBlocked(string chat)
  }
  property string version: "0"
  property string searchScript: "search.ts"
  property color foreground: "white"; property color dim: "#999999"; property color accent: "#0a84ff"
  property color mineText: "white"; property color urgent: "red"
  property string fontFamily: "sans-serif"
  property int fontBody: 12; property int fontBodySmall: 11; property int fontTitle: 16
  property string copyFeedback: ""
  property int autoFetchMaxSource: 1000000
  property var attFiles: ({})
  property var fetchQueue: []
  property string fetchingId: ""
  property var opened: []
  property var asked: []
  function menuIcon(n) { return Qt.resolvedUrl("icons/" + n + ".svg") }
  function isImageMime(m) { return String(m || "").indexOf("image/") === 0 }
  function isVideoMime(m) { return m === "video/mp4" }
  function pictureOf(a) { return a ? attFiles[isImageMime(a.mime) ? a.id : a.id + "-poster"] || "" : "" }
  function openAttachment(a) { opened = opened.concat([a.id]) }
  function allUrls() { return [] }
  function linkHost(u) { return u }
  function put(id) { if (attFiles[id] !== undefined || fetchQueue.indexOf(id) >= 0 || fetchingId === id) return; fetchQueue.push(id); asked = asked.concat([id]); if (fetchingId === "") next() }
  function enqueueFetch(a) { put(a.id) }
  function enqueuePoster(a) { put(a.id + "-poster") }
  function next() { fetchingId = fetchQueue.shift() || "" }
  function landed() { var f = Object.assign({}, attFiles); f[fetchingId] = "PICTURE"; attFiles = f; next() }
  InboxPanel { id: panel; view: view }
  TestCase {
    name: "Gallery"; when: windowShown
    property var proc
    function hits(from, n, mime) {
      var out = []
      for (var i = from; i < from + n; i++) out.push({ guid: "g" + i, ts: "2026-12-01T10:00:00Z", from_me: i % 2 === 0, name: "Jamie", chat: "c", text: "",
        attachments: [{ id: "a" + i, name: "IMG_" + i + ".jpg", mime: mime || (i % 5 === 3 ? "video/mp4" : "image/jpeg"), bytes: 1000 }] })
      return out
    }
    function reply(o) { proc.stdout.text = JSON.stringify(Object.assign({ ok: true, online: true, error: "" }, o)); proc.stdout.streamFinished(); proc.running = false; proc.exited(0, 0); wait(30) }
    function init() {
      view.attFiles = {}; view.fetchQueue = []; view.fetchingId = ""; view.opened = []; view.asked = []
      panel.close(); tryCompare(panel, "visible", false)
      proc = Made.process; verify(proc); proc.running = false; wait(20)
      panel.showSection("Photos", "chat-a"); tryCompare(panel, "opened", true)
      compare(proc.command, ["bun", "search.ts", "--page", "120"])
      compare(JSON.parse(proc.wrote), { section: "Photos", chat: "chat-a", until: 0 })
    }
    function grid() { return findChild(panel.contentItem, "blipPhotoGrid") }
    function at(i) { var g = grid(); g.forceLayout(); return g.itemAtIndex(i) }
    function test_it_is_a_grid_and_a_click_opens_one() {
      reply({ results: hits(0, 30), older: 0 })
      var g = grid(); compare(g.count, 30); verify(g.across >= 3)
      verify(at(1).y === at(0).y && at(1).x > at(0).x); verify(at(g.across).y > at(0).y)
      verify(g.across * g.cellWidth <= g.width)
      mouseClick(at(1), 20, 20); compare(view.opened, ["a1"]); verify(!panel.context)
      verify(findChild(at(3), "blipPhotoPlay").visible); verify(!findChild(at(2), "blipPhotoPlay").visible)
    }
    function test_only_what_is_on_screen_is_fetched_a_few_at_a_time() {
      reply({ results: hits(0, 120), older: 0 })
      tryVerify(function() { return view.asked.length > 0 })
      verify(view.fetchQueue.length <= 4, view.fetchQueue.length + " queued, asked " + view.asked)
      for (var i = 0; i < 80 && view.fetchingId !== ""; i++) { view.landed(); wait(70) }
      var g = grid(), seen = Math.ceil(g.height / g.cellHeight + 1) * g.across
      verify(view.asked.length <= seen, view.asked.length + " of " + seen); verify(view.asked.length >= g.across * 2)
      verify(view.asked.indexOf("a3-poster") >= 0); compare(view.asked.indexOf("a3"), -1)   // never the video itself
      if ("SHOT" !== "") { mouseMove(at(5), 30, 30); wait(200); grabImage(view).save("SHOT") }
      var before = view.asked.length
      g.contentY = g.contentHeight - g.height
      tryVerify(function() { return view.asked.length > before })
      verify(Number(view.asked[before].replace(/\D/g, "")) > 60)                              // not what was passed on the way
    }
    function test_the_next_page_comes_near_the_end_and_nothing_moves() {
      reply({ results: hits(0, 120), older: 5000 })
      wait(120); verify(!proc.running)                                                        // the end is far away
      var g = grid(); g.contentY = g.contentHeight - g.height * 1.5
      tryVerify(function() { return proc.running }); compare(JSON.parse(proc.wrote).until, 5000)
      compare(panel.status, "")
      var y = g.contentY, first = g.itemAt(20, y + 20).index
      reply({ results: hits(119, 41), older: 0 })                                             // one of them again
      compare(g.count, 160); compare(g.contentY, y); compare(g.itemAt(20, y + 20).index, first)
      g.contentY = g.contentHeight - g.height; wait(150); verify(!proc.running)
      compare(at(159).att.id, "a159")
    }
    function test_an_empty_page_leads_on_and_only_the_end_says_there_is_nothing() {
      reply({ results: [], older: 5000 }); verify(!panel.nothing)
      tryVerify(function() { return proc.running }); compare(JSON.parse(proc.wrote).until, 5000)
      reply({ results: [], older: 0 }); verify(panel.nothing)
    }
    function test_a_page_that_fails_is_said_once_and_scrolling_asks_again() {
      reply({ results: hits(0, 60), older: 5000 })
      var g = grid(); g.contentY = g.contentHeight - g.height
      tryVerify(function() { return proc.running })
      reply({ ok: false, online: false, results: [] }); compare(panel.status, "Mac offline"); compare(g.count, 60)
      wait(200); verify(!proc.running)
      g.contentY -= 40; tryVerify(function() { return proc.running })
      reply({ results: hits(60, 5), older: 0 }); compare(g.count, 65); compare(panel.status, "")
    }
    function test_the_caption_shows_its_message_and_back_is_where_it_was() {
      reply({ results: hits(0, 120), older: 0 })
      var g = grid(); g.contentY = g.cellHeight * 5; wait(100)
      var i = 5 * g.across + 1, cell = at(i)
      mouseMove(cell, 30, 30)
      var caption = findChild(cell, "blipPhotoCaption"); tryCompare(caption, "visible", true)
      mouseClick(caption); compare(view.opened, []); verify(panel.context); compare(panel.current.guid, "g" + i)
      compare(JSON.parse(proc.wrote).guid, "g" + i); verify(!g.visible)
      panel.leaveMatch(); verify(g.visible); compare(g.contentY, g.cellHeight * 5)
    }
    function test_keys_walk_the_grid() {
      reply({ results: hits(0, 30), older: 0 })
      var g = grid(); tryCompare(g, "activeFocus", true)
      keyClick(Qt.Key_Right); keyClick(Qt.Key_Down); compare(g.currentIndex, 1 + g.across)
      keyClick(Qt.Key_Return); compare(view.opened, ["a" + (1 + g.across)])
      keyClick(Qt.Key_Escape); tryCompare(panel, "visible", false)
    }
    function test_a_late_page_of_another_section_is_dropped() {
      panel.showSection("Files", "chat-a")
      reply({ results: hits(0, 10), older: 0 }); compare(panel.results.length, 0)              // the answer about photos
      tryVerify(function() { return proc.running }); compare(JSON.parse(proc.wrote).section, "Files")
      reply({ results: hits(0, 40, "application/pdf"), older: 7000 }); compare(panel.results.length, 40); verify(!grid().visible)
    }
    function test_files_go_on_too_and_stay_put() {
      panel.showSection("Files", "chat-a"); reply({ results: [], older: 0 }); tryVerify(function() { return proc.running })
      reply({ results: hits(0, 40, "application/pdf"), older: 7000 })
      var list = null
      function walk(i) { if (i.model !== undefined && i.positionViewAtIndex && i.objectName === "") list = i; for (var n = 0; n < i.children.length; n++) walk(i.children[n]) }
      walk(panel.contentItem); verify(list)
      list.contentY = list.originY + list.contentHeight - list.height; tryVerify(function() { return proc.running })
      var y = list.contentY - list.originY
      reply({ results: hits(40, 40, "application/pdf"), older: 0 })
      compare(panel.results.length, 80); verify(Math.abs(list.contentY - list.originY - y) < 2, (list.contentY - list.originY) + " was " + y)
    }
  }
}
'''


def main() -> int:
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
    with tempfile.TemporaryDirectory(prefix="blip-gallery-ui-") as folder:
        folder = Path(folder)
        for name in ("InboxPanel.qml", "Inbox.mjs"):
            shutil.copy(REPO / name, folder / name)
        shutil.copytree(REPO / "icons", folder / "icons")
        for name, text in MODULES.items():
            place = folder / "modules" / name
            place.parent.mkdir(parents=True, exist_ok=True)
            place.write_text(text)
        picture = folder / "p.png"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=400x260", "-frames:v", "1", str(picture)], check=True, timeout=30)
        text = CASE.replace("PICTURE", picture.as_uri()).replace("SHOT", os.environ.get("BLIP_GALLERY_SHOT", ""))
        (folder / "tst_gallery.qml").write_text(text)
        return subprocess.run(
            [runner, "-import", str(folder / "modules"), "-input", str(folder / "tst_gallery.qml"), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
