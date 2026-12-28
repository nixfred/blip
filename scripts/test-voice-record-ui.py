#!/usr/bin/env python3
"""The shipping VoiceRecorder.qml with a stand-in for its helper (no microphone), and what it leaves in the draft,
clicked and played muted by the shipping player."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

REPO = Path(__file__).resolve().parents[1]
IO = {
    "qmldir": "module Quickshell.Io\nProcess 1.0 Process.qml\nSplitParser 1.0 SplitParser.qml\n",
    "SplitParser.qml": "import QtQuick\nQtObject { signal read(string line) }\n",
    "Process.qml": """import QtQuick
QtObject {
  property var command: []
  property bool running: false
  property bool stdinEnabled: false
  property QtObject stdout
  property string wrote: ''
  function write(t) { wrote += t }
}
""",
}
CASE = r'''import QtQuick
import QtTest
Item {
  id: top
  width: 300; height: 60
  Rectangle { anchors.fill: parent; color: "#1f2026" }
  VoiceRecorder { id: rec; x: 20; y: 12; width: 260; height: implicitHeight; script: "x.ts"; chat: "a" }
  SignalSpy { id: kept; target: rec; signalName: "recorded" }
  SignalSpy { id: failed; target: rec; signalName: "failed" }
  TestCase {
    name: "VoiceRecorder"; when: windowShown
    property var proc
    function find() { for (var i = 0; i < rec.resources.length; i++) if (rec.resources[i].wrote !== undefined) return rec.resources[i]; return null }
    function say(o) { proc.stdout.read(JSON.stringify(o)) }
    function init() {
      proc = find(); verify(proc)
      proc.running = false; proc.wrote = ""; rec.phase = ""; rec.chat = "a"; kept.clear(); failed.clear()
      rec.start()
      verify(proc.running); compare(rec.phase, "on"); verify(rec.visible)
    }
    function test_the_check_mark_keeps_it() {
      for (var i = 1; i <= 15; i++) say({ level: 0.6, ms: i * 100 })
      compare(findChild(rec, "voiceTime").text, "0:01")
      mouseClick(findChild(rec, "voiceStop"))
      compare(proc.wrote, "stop\n"); compare(rec.phase, "saving")
      mouseClick(findChild(rec, "voiceStop")); mouseClick(findChild(rec, "voiceCancel"))
      compare(proc.wrote, "stop\n")               // one answer is on its way
      say({ done: true, path: "/run/x/draft.m4a", ms: 12000 })
      compare(kept.count, 1); compare(kept.signalArguments[0][0], "/run/x/draft.m4a")
      compare(kept.signalArguments[0][1], "Voice message · 0:12")
      verify(!rec.visible)
      proc.running = false; wait(1100); compare(failed.count, 0)
    }
    function test_the_cross_drops_it() {
      mouseClick(findChild(rec, "voiceCancel"))
      compare(proc.wrote, "cancel\n"); verify(!proc.stdinEnabled); verify(!rec.active)
      say({ done: true, cancelled: true }); compare(kept.count + failed.count, 0)
    }
    function test_another_conversation_drops_it_even_while_it_is_saved() {
      rec.finish(); rec.chat = "b"
      verify(!rec.active)
      say({ done: true, path: "/run/x/draft.m4a", ms: 900 })
      compare(kept.count, 0)                      // never into somebody else's draft
    }
    function test_a_muted_microphone_is_said() {
      var note = findChild(rec, "voiceSilent")
      say({ level: 0, ms: 1900 }); verify(!note.visible)
      say({ level: 0, ms: 2000 }); verify(note.visible)
      say({ level: 0.5, ms: 2100 }); verify(!note.visible)
    }
    function test_an_error_or_a_lost_helper_ends_it() {
      say({ done: true, error: "Recording needs ffmpeg" })
      compare(failed.signalArguments[0][0], "Recording needs ffmpeg"); verify(!rec.active)
      proc.running = false; rec.start(); proc.running = false
      tryCompare(failed, "count", 2, 3000); verify(!rec.active)
    }
    function test_it_stays_in_its_width() {
      for (var i = 1; i <= 200; i++) say({ level: 1, ms: i * 100 })
      compare(rec.width, 260)
      var stop = findChild(rec, "voiceStop")
      verify(stop.mapToItem(rec, stop.width, 0).x <= rec.width)
      if (SHOT !== "") { var img = grabImage(top); img.save(SHOT) }
    }
  }
}
'''

DRAFT = r"""import QtQuick
import QtQuick.Effects
import QtQuick.Layouts
import QtTest
Item {
  id: root
  width: 300; height: 120
  QtObject { id: style; function space(n) { return n } }
  property color mineFill: "#0a84ff"
  property color mineText: "white"
  property color foreground: "white"
  Rectangle { anchors.fill: parent; color: "#1f2026" }
  property int sends: 0
  function send() { sends++ }
  property string fontFamily: "sans-serif"
  property int fontBodySmall: 11
  property bool inThread: true
  property bool surfaceOpen: true
  property var attachDrafts: []
  readonly property int attachCount: attachDrafts.length
  property var attFiles: ({})
  property var attMetrics: ({})
  property string playingAudio: ""
  property bool audioPlaying: false
  property bool audioMuted: true
  property int audioResetToken: 0
  property string pendingAudioId: ""
  property string pendingAudioChat: ""
  property string note: ""
  property string fileSendChat: ""
  QtObject { id: voiceRecorder; property bool active: false }
  QtObject { id: externalAudio; property bool running: false }
  function stopVideo() {}
  @PLAYER@
  @FUNCTIONS@
  ColumnLayout { width: 300
  @CHIPS@
  }
  TestCase {
    name: "VoiceDraft"; when: windowShown
    readonly property string clip: "@CLIP@"
    function init() {
      root.stopAudio(); root.note = ""; root.surfaceOpen = true; voiceRecorder.active = false
      root.attachDrafts = [{ path: clip, label: "Voice message · 0:02" }]
      wait(50)
    }
    function hit(name) { var i = findChild(root, name); verify(i && i.visible, name); mouseClick(i) }
    function test_a_click_plays_it_and_a_click_pauses_it() {
      hit("draftPlay"); compare(root.playingAudio, clip); verify(root.audioPlaying)
      tryVerify(function() { return audioPlayback.item && audioPlayback.item.position > 100 }, 5000)
      if ("@SHOT@" !== "") grabImage(root).save("@SHOT@")
      hit("draftPlay"); verify(!root.audioPlaying)
      tryVerify(function() { return !audioPlayback.item.actuallyPlaying }); verify(audioPlayback.item.position > 0)
      hit("draftPlay"); verify(root.audioPlaying); compare(root.note, "")
    }
    function test_it_ends_and_plays_again() {
      hit("draftPlay"); tryCompare(root, "audioPlaying", false, 8000)
      hit("draftPlay"); tryVerify(function() { return audioPlayback.item.actuallyPlaying }, 3000)
    }
    function words(item) {
      if (item.text !== undefined && String(item.text).indexOf("Voice message") === 0) return item.text
      for (var i = 0; i < item.children.length; i++) { var t = words(item.children[i]); if (t) return t }
      return ""
    }
    function test_it_says_it_is_not_sent_yet() {
      compare(words(root), "Voice message · 0:02 · Enter to send")
      root.fileSendChat = "a"; compare(words(root), "Voice message · 0:02"); root.fileSendChat = ""
    }
    function test_its_button_sends_once_and_only_the_last_has_one() {
      root.sends = 0; hit("draftSend"); compare(root.sends, 1); compare(root.playingAudio, "")
      root.fileSendChat = "a"; mouseClick(findChild(root, "draftSend")); compare(root.sends, 1); root.fileSendChat = ""
      root.attachDrafts = root.attachDrafts.concat([{ path: "/x/draft-3-4-cd.m4a", label: "Voice message · 0:03" }]); wait(50)
      var shown = 0
      function count(item) { if (item.objectName === "draftSend" && item.visible) shown++; for (var i = 0; i < item.children.length; i++) count(item.children[i]) }
      count(root); compare(shown, 1)
    }
    function test_the_words_on_it_play_it_too() {
      mouseClick(findChild(root, "draftPlay").parent, 90, 18); verify(root.audioPlaying)
    }
    function test_the_cross_takes_it_off_and_stops_it() {
      hit("draftPlay"); hit("draftRemove")
      compare(root.attachCount, 0); compare(root.playingAudio, ""); verify(!root.audioPlaying)
    }
    function test_the_cross_alone_never_plays() { hit("draftRemove"); compare(root.playingAudio, "") }
    function test_not_while_recording() {
      voiceRecorder.active = true; hit("draftPlay"); compare(root.playingAudio, "")
    }
    function test_only_a_recording_is_played() {
      root.attachDrafts = [{ path: "/home/x/song.m4a", label: "song.m4a" }]; wait(50)
      verify(!findChild(root, "draftPlay").visible)
      root.toggleDraftVoice("/home/x/song.m4a"); compare(root.playingAudio, "")
      compare(root.draftVoice("/x/draft-1-2-ab.m4a.m3u"), ""); compare(root.draftVoice("http://x/draft-1-2-ab.m4a"), "")
    }
  }
}
"""


def block(source: str, start: str) -> str:
    """From `start` to the brace that closes it."""
    at = source.index(start)
    depth = 0
    for end in range(source.index("{", at), len(source)):
        depth += {"{": 1, "}": -1}.get(source[end], 0)
        if depth == 0:
            return source[at:end + 1]
    raise ValueError(start)


def draft_case(clip: Path) -> str:
    view = (REPO / "BlipView.qml").read_text()
    player = view[view.index("  Loader {\n    id: audioPlayback\n"):view.index("  // ---- a video plays in its bubble.")]
    names = ("draftVoice", "toggleDraftVoice", "removeAttachment", "stopAudio", "failAudio")
    functions = "\n".join(block(view, f"  function {name}(") for name in names)
    functions += "\n" + next(line for line in view.splitlines() if line.startswith("  onAttachDraftsChanged:"))
    chips = block(view, "        ColumnLayout {\n          id: attachList\n")
    text = DRAFT.replace("@PLAYER@", player).replace("@FUNCTIONS@", functions).replace("@CHIPS@", chips)
    return text.replace("Style.", "style.").replace("@CLIP@", str(clip)).replace("@SHOT@", os.environ.get("BLIP_VOICE_DRAFT_SHOT", ""))


def main() -> int:
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
    with tempfile.TemporaryDirectory(prefix="blip-voice-ui-") as folder:
        folder = Path(folder)
        for name in ("VoiceRecorder.qml", "AudioWaveform.mjs", "AudioPlayback.qml"):
            shutil.copy(REPO / name, folder / name)
        place = folder / "modules/Quickshell/Io"
        place.mkdir(parents=True)
        for name, text in IO.items():
            (place / name).write_text(text)
        (folder / "tst_voice.qml").write_text(CASE.replace("SHOT", f'"{os.environ.get("BLIP_VOICE_SHOT", "")}"'))
        clip = folder / "draft-1-2-ab.m4a"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=d=2", str(clip)], check=True, timeout=30)
        (folder / "tst_voice_draft.qml").write_text(draft_case(clip))
        return subprocess.run(
            [runner, "-import", str(folder / "modules"), "-input", str(folder), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
