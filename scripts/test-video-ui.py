#!/usr/bin/env python3
"""A video in its bubble: the shipping play handlers, the controls under real clicks, and a real clip played.

The clip is made here (H.264 with a tone, played muted). Nothing reaches a bridge.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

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


def function(name):
    return block(SOURCE.index("  function " + name + "("))


def player():
    """The shipping Loader that owns the player, with what listens to it."""
    loader = SOURCE.rindex("  Loader {", 0, SOURCE.index("    id: videoPlayer\n"))
    listener = SOURCE.index("  Connections {\n    target: videoPlayer.item")
    return block(loader) + "\n" + block(listener)


CASE = '''import QtQuick
import QtTest
Item {
  id: root
  width: 400; height: 400
  property bool surfaceOpen: true
  property bool inThread: true
  property var active: ({ chat: "synthetic-a" })
  property var attFiles: ({})
  property var attMetrics: ({})
  property string note: ""
  property bool audioMuted: true
  property int audioStops: 0
  property var requests: []
  property var opened: []
  property string playingVideo: ""
  property bool videoPlaying: false
  property bool videoMuted: false
  property string pendingVideoId: ""
  property string pendingVideoChat: ""
  readonly property bool videoReady: videoPlayer.item !== null && videoPlayer.item.ready
  property string fetchingId: ""
  property var fetchQueue: []
  readonly property int videoMaxSource: 100 * 1024 * 1024
  function pumpFetch() {}
  QtObject { id: downloads; function holds(id) { return false } }   // test-missing-files-ui.py has the real one
  function stopAudio() { audioStops++; stopVideo() }
  function enqueueFetch(att, action) { requests = requests.concat([att.id + ":" + action]) }
  function openAttachment(att) { opened = opened.concat(["attachment " + att.id]) }
  function openInViewer(url) { opened = opened.concat([String(url)]) }
  @PLAYER@
  @FUNCTIONS@

  readonly property var clip: ({ id: "a", mime: "video/quicktime", name: "IMG_1.MOV", bytes: 1000 })
  property int taps: 0
  Item {
    id: bubble
    width: 300; height: 300
    Loader {
      id: surface
      anchors.fill: parent
      active: root.playingVideo === "a" && videoPlayer.status === Loader.Ready
      source: "VideoSurface.qml"
      onLoaded: videoPlayer.item.output = item
    }
    VideoControls {
      id: controls
      anchors.fill: parent
      started: root.videoReady; playing: root.videoPlaying
      positionMs: started ? videoPlayer.item.position : 0
      durationMs: started ? videoPlayer.item.duration : 0
      seekable: started && videoPlayer.item.seekable
      onSeekRequested: function(ms) { videoPlayer.item.seek(Math.round(ms)) }
      onMuteRequested: root.videoMuted = !root.videoMuted
    }
    TapHandler { onTapped: { root.taps++; root.activateAttachment(root.clip) } }
  }

  TestCase {
    name: "BlipVideo"
    when: windowShown
    function init() {
      root.stopVideo()
      root.surfaceOpen = true; root.inThread = true; root.active = { chat: "synthetic-a" }
      root.attFiles = { "a-poster": "file:///poster.jpg" }; root.attMetrics = {}
      root.requests = []; root.opened = []; root.note = ""; root.taps = 0; root.videoMuted = false
      root.fetchQueue = []; root.fetchingId = ""
      mouseMove(root, 390, 390)
    }
    function land(playable) {
      root.attFiles = Object.assign({}, root.attFiles, { a: "file:///received.mov" })
      root.attMetrics = { a: { video: { playable: playable, playbackUrl: playable ? Qt.resolvedUrl("clip.mp4").toString() : "" } } }
      root.settleVideoFetch("a", true, "")
    }
    function begin() {
      mouseClick(bubble, 150, 60)
      compare(root.requests, ["a:video-play"])
      land(true)
      tryVerify(function() { return root.videoReady && videoPlayer.item.position > 0 })
    }
    function named(name) { return findChild(bubble, name) }

    function test_a_click_fetches_and_plays_and_a_second_pauses() {
      begin()
      verify(surface.item !== null)
      tryVerify(function() { return surface.item.sourceRect.width > 0 })   // a frame reached the bubble
      mouseClick(bubble, 150, 60)
      verify(!root.videoPlaying)
      var at = videoPlayer.item.position
      wait(150)
      compare(videoPlayer.item.position, at)
      mouseClick(bubble, 150, 60)
      verify(root.videoPlaying)
      compare(root.requests.length, 1)
    }
    function test_the_end_is_its_first_frame_again() {
      begin()
      tryCompare(root, "playingVideo", "", 5000)
      verify(!root.videoPlaying); verify(!surface.active); compare(root.opened, [])
    }
    function test_the_bar_is_not_the_video() {
      begin()
      mouseClick(bubble, 150, 60)
      var bar = named("blipVideoBar")
      tryCompare(bar, "opacity", 1)
      var before = root.taps
      mouseClick(named("blipVideoSound"))
      verify(root.videoMuted)
      mouseClick(bar, bar.width - 2, bar.height / 2)
      var line = named("blipVideoLine")
      mouseClick(line, line.width / 2, line.height / 2)
      tryVerify(function() { return videoPlayer.item.position > 700 && videoPlayer.item.position < 1300 })
      compare(root.taps, before)
      verify(!root.videoPlaying)
    }
    function test_the_controls_go_while_it_plays_unless_the_pointer_is_there() {
      begin()
      mouseMove(root, 390, 390)
      tryCompare(named("blipVideoPlay"), "visible", false)
      mouseMove(bubble, 150, 100)
      tryCompare(named("blipVideoBar"), "opacity", 1)
    }
    function test_a_late_video_plays_nowhere_else() {
      mouseClick(bubble, 150, 60)
      root.active = { chat: "synthetic-b" }
      land(true)
      compare(root.playingVideo, ""); compare(root.opened, [])
    }
    function test_a_second_click_while_it_loads_takes_it_back() {
      mouseClick(bubble, 150, 60); mouseClick(bubble, 150, 60)
      land(true)
      compare(root.playingVideo, "")
    }
    function test_what_cannot_be_played_here_opens_in_the_players_place() {
      mouseClick(bubble, 150, 60)
      land(false)
      compare(root.playingVideo, ""); compare(root.opened, ["file:///received.mov"])
    }
    function test_a_failed_fetch_says_why() {
      mouseClick(bubble, 150, 60)
      root.settleVideoFetch("a", false, "error: attachment not downloaded on the Mac yet")
      compare(root.note, "fetch failed — attachment not downloaded on the Mac yet")
      compare(root.pendingVideoId, "")
    }
    function test_without_a_first_frame_it_is_a_file_as_before() {
      root.attFiles = {}
      root.activateAttachment(root.clip)
      compare(root.opened, ["attachment a"]); compare(root.requests, [])
    }
    function test_a_first_frame_is_asked_for_once_and_only_for_a_video_that_can_be_fetched() {
      root.attFiles = {}
      root.enqueuePoster(root.clip); root.enqueuePoster(root.clip)
      compare(root.fetchQueue.length, 1)
      compare(root.fetchQueue[0].id, "a-poster"); compare(root.fetchQueue[0].source, "a"); verify(root.fetchQueue[0].poster)
      root.enqueuePoster({ id: "b", mime: "video/quicktime", bytes: 200 * 1024 * 1024 })
      root.enqueuePoster({ id: "c", mime: "video/quicktime", bytes: null })
      root.enqueuePoster({ id: "d", mime: "video/webm", bytes: 10 })
      root.enqueuePoster({ id: "e", mime: "image/png", bytes: 10 })
      compare(root.fetchQueue.length, 1)
    }
    function test_the_picture_is_never_the_video_file() {
      root.attFiles = { a: "file:///received.mov" }
      compare(root.pictureOf(root.clip), "")
      compare(root.pictureOf({ id: "a", mime: "image/png" }), "file:///received.mov")
      compare(root.pictureOf(null), "")
    }
  }
}
'''


def main():
    runner = (os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
              or next((p for p in ("/usr/lib/qt6/bin/qmltestrunner", "/usr/lib/qt6/libexec/qmltestrunner")
                       if Path(p).is_file()), None))
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    names = ["isImageMime", "isVideoMime", "posterKey", "pictureOf", "enqueuePoster", "toggleVideo", "settleVideoFetch",
             "playVideoElsewhere", "stopVideo", "activateAttachment"]
    with tempfile.TemporaryDirectory(prefix="blip-video-") as directory:
        folder = Path(directory)
        for name in ("AudioPlayback.qml", "VideoSurface.qml", "VideoControls.qml", "AudioWaveform.mjs"):
            shutil.copy2(REPO / name, folder)
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=20:d=2", "-f", "lavfi", "-i", "sine=d=2",
                        "-c:v", "libx264", "-g", "5", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart",
                        str(folder / "clip.mp4")], check=True, timeout=60)
        (folder / "tst_video.qml").write_text(
            CASE.replace("@PLAYER@", player()).replace("@FUNCTIONS@", "\n".join(map(function, names))))
        return subprocess.run(
            [runner, "-input", str(folder / "tst_video.qml"), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic"}, check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
