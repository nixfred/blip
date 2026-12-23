#!/usr/bin/env python3
"""A desktop notification's picture: the shipping ToastAvatar.qml, with the avatar it draws, writes each
conversation's own file, waits for the photos, and never holds a notification up for long."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CASE = r'''import QtQuick
import QtTest
Item {
  id: root
  width: 200; height: 200
  QtObject { id: host; property var avatarCache: ({}) }
  ToastAvatar { id: toast; host: host; script: "avatar.ts"; folder: FOLDER; x: 0 }
  Image { id: seen; cache: false }
  TestCase {
    name: "BlipToastAvatar"
    when: windowShown
    property var got: []
    readonly property var threads: [
      { chat: "+15550100001", handle: "+15550100001", name: "Ava Brooks", aliases: ["ava@example.com"] },
      { chat: "0123456789abcdef0123456789abcdef", handle: "+15550100001", name: "Trail Crew",
        participants: [{ handle: "+15550100001", name: "Ava Brooks" }, { handle: "+15550100002", name: "Dev Shah" }], speakers: [] }]
    function init() { got = []; toast.patience = 1500; toast.drawn = ({}); toast.wanted = []; toast.asked = []; host.avatarCache = { "+15550100001": "", "+15550100002": "", "0123456789abcdef0123456789abcdef": "" } }
    function ask(chat, name) { toast.draw(chat, name || "", threads, function(p) { got = got.concat([p]) }) }
    function answer() { tryVerify(function() { return got.length === 1 }, 3000); return got[0] }
    function size(path) { seen.source = ""; seen.source = "file://" + path; tryCompare(seen, "status", Image.Ready); return seen.sourceSize.width }

    function test_each_conversation_has_its_own() {
      ask("+15550100001"); var person = answer()
      verify(/\/toast-[0-9a-f]{32}\.png$/.test(person), person)
      verify(person.indexOf("555") < 0 || !/15550100001/.test(person))
      compare(size(person), 192)
      got = []; ask("0123456789abcdef0123456789abcdef"); var group = answer()
      verify(group !== person); compare(size(group), 192)
      got = []; ask("ava@example.com"); compare(answer(), person)       // another id of the same person
      got = []; ask("242733", "242733"); verify(answer() !== person)    // not in the list yet
      compare(toast.job, null)
    }
    function test_it_waits_for_an_answer_about_every_photo() {
      host.avatarCache = { "+15550100001": "", "0123456789abcdef0123456789abcdef": "" }
      ask("0123456789abcdef0123456789abcdef")
      wait(300); compare(got.length, 0)
      compare(toast.asked.concat(toast.wanted), ["+15550100002"])
      toast.put("+15550100002", "")
      verify(answer() !== "")
    }
    function test_a_photo_nobody_answers_for_costs_a_moment_not_the_notification() {
      host.avatarCache = ({})
      ask("+15550100001")
      verify(answer() !== "")                                         // the initials
    }
    function test_when_nothing_can_be_drawn_it_goes_out_anyway() {
      toast.patience = -1
      host.avatarCache = { "+15550100001": "file://" + FOLDER + "/a%20b.svg" }
      ask("+15550100001"); compare(answer(), FOLDER + "/a b.svg")
      got = []; ask("0123456789abcdef0123456789abcdef"); compare(answer(), "")
      got = []; ask(""); compare(answer(), "")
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
    with tempfile.TemporaryDirectory(prefix="blip-toast-") as directory:
        folder = Path(directory)
        for name in ("ToastAvatar.qml", "ThreadAvatar.qml", "GroupAvatar.qml", "Monogram.qml", "GroupAvatar.mjs", "AvatarSize.mjs", "SendState.mjs"):
            shutil.copy2(REPO / name, folder)
        shutil.copytree(REPO / "icons", folder / "icons")
        shutil.copy2(REPO / "icons/person.svg", folder / "a b.svg")
        for module, files in {
            "qs/Commons": {"qmldir": "module qs.Commons\nsingleton Style 1.0 Style.qml\n",
                           "Style.qml": "pragma Singleton\nimport QtQuick\nQtObject { function space(n) { return n } }\n"},
            "Quickshell/Io": {"qmldir": "module Quickshell.Io\nProcess 1.0 Process.qml\nSplitParser 1.0 SplitParser.qml\n",
                              "Process.qml": "import QtQuick\nQtObject { property bool running; property bool stdinEnabled; property var command; property var stdout; function write(t) { } }\n",
                              "SplitParser.qml": "import QtQuick\nQtObject { signal read(string line) }\n"},
        }.items():
            place = folder / "modules" / module
            place.mkdir(parents=True)
            for name, text in files.items():
                (place / name).write_text(text)
        (folder / "tst_toast.qml").write_text(CASE.replace("FOLDER", f'"{folder}"'))
        return subprocess.run(
            [runner, "-import", str(folder / "modules"), "-input", str(folder / "tst_toast.qml"), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
