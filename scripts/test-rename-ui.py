#!/usr/bin/env python3
"""The shipping rename card: what it asks for, and what it says when the Mac refuses."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
# Stand-ins for the parts of Omarchy's shell the file uses.
STANDINS = {
    "qs/Commons/qmldir": "module qs.Commons\nsingleton Style 1.0 Style.qml\nsingleton Color 1.0 Color.qml\n",
    "qs/Commons/Style.qml": "pragma Singleton\nimport QtQuick\nQtObject { property real cornerRadius: 6; function space(n) { return n } }\n",
    "qs/Commons/Color.qml": "pragma Singleton\nimport QtQuick\nQtObject { property color background: '#202530' }\n",
    "qs/Ui/qmldir": "module qs.Ui\nTextField 1.0 TextField.qml\nButton 1.0 Button.qml\n",
    "qs/Ui/TextField.qml": "import QtQuick\nimport QtQuick.Controls as C\nC.TextField { property color foreground; property color accent }\n",
    "qs/Ui/Button.qml": "import QtQuick\nimport QtQuick.Controls as C\nC.Button { property color foreground; property color background2; property real fontSize; property bool focusable }\n",
}
CASE = r'''import QtQuick
import QtQuick.Controls
import QtTest
Item {
  id: root
  width: 800; height: 600
  property color foreground: "#d8dee9"
  property color dim: "#8890a0"
  property color accent: "#0a84ff"
  property color urgent: "#ff5555"
  property string fontFamily: "monospace"
  property int fontTitle: 16
  property int fontBody: 14
  property int fontBodySmall: 12
  property string note: ""
  property int homes: 0
  function focusDefault() { homes++ }
  property QtObject hostWidget: QtObject {
    property bool renameBusy: false
    property var asked: []
    signal groupRenamed(string chat, string name, string problem)
    function renameGroup(chat, name) { asked = asked.concat([[chat, name]]); renameBusy = true; return true }
    function answer(chat, name, problem) { renameBusy = false; groupRenamed(chat, name, problem) }
  }
  RenameGroup { id: card; view: root }
  TestCase {
    name: "BlipRenameGroup"
    when: windowShown
    readonly property var crew: ({ chat: "chat900000000000000001", name: "Trail crew", named: true })
    readonly property var nobody: ({ chat: "chat900000000000000002", name: "Ann, Bo & Cy" })
    function field() { return findChild(card.contentItem, "blipGroupName") }
    function button() { return findChild(card.contentItem, "blipRenameBtn") }
    function type(text) { for (var i = 0; i < text.length; i++) keyClick(text[i]) }
    function init() { root.hostWidget.asked = []; root.hostWidget.renameBusy = false; root.note = ""; root.homes = 0 }
    function cleanup() { card.close(); tryCompare(card, "visible", false) }
    function test_typing_replaces_the_name_and_enter_asks_once() {
      card.show(crew)
      tryCompare(card, "opened", true)
      compare(field().text, "Trail crew")
      compare(button().enabled, false)            // nothing to do yet
      type("Hikers")
      compare(field().text, "Hikers")
      keyClick(Qt.Key_Return)
      compare(root.hostWidget.asked, [[crew.chat, "Hikers"]])
      compare(field().enabled, false)
      compare(card.visible, true)                 // until the Mac has answered
      root.hostWidget.answer(crew.chat, "Hikers", "")
      tryCompare(card, "visible", false)
      compare(root.homes, 1)
    }
    function test_a_group_nobody_named_starts_empty() {
      card.show(nobody)
      compare(field().text, "")
    }
    function test_a_name_can_be_taken_away() {
      card.show(crew)
      keyClick(Qt.Key_Delete)
      compare(button().enabled, true)
      mouseClick(button())
      compare(root.hostWidget.asked, [[crew.chat, ""]])
    }
    function test_a_refusal_is_said_here_with_the_text_still_there() {
      card.show(crew)
      type("Hikers"); keyClick(Qt.Key_Return)
      root.hostWidget.answer(crew.chat, "", "Messages did not accept the new name")
      compare(card.visible, true)
      compare(card.error, "Messages did not accept the new name")
      compare(field().text, "Hikers")
      compare(field().activeFocus, true)
    }
    function test_closed_meanwhile_the_refusal_is_a_note() {
      card.show(crew)
      type("Hikers"); keyClick(Qt.Key_Return)
      card.close(); tryCompare(card, "visible", false)
      root.hostWidget.answer(crew.chat, "", "it did not")
      compare(root.note, "not renamed: it did not")
    }
    function test_escape_and_an_unchanged_name_ask_nothing() {
      card.show(crew)
      keyClick(Qt.Key_Return)
      tryCompare(card, "visible", false)
      card.show(crew)
      type("x"); keyClick(Qt.Key_Escape)
      tryCompare(card, "visible", false)
      compare(root.hostWidget.asked, [])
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
    with tempfile.TemporaryDirectory(prefix="blip-rename-") as directory:
        folder = Path(directory)
        for name, text in STANDINS.items():
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_text(text)
        shutil.copy2(REPO / "RenameGroup.qml", folder)
        # the stand-in button is a Control, whose background is an item: keep the colour elsewhere
        card = folder / "RenameGroup.qml"
        card.write_text(card.read_text().replace("background: card.view.accent", "background2: card.view.accent"))
        (folder / "tst_rename.qml").write_text(CASE)
        done = subprocess.run(
            [runner, "-input", str(folder / "tst_rename.qml"), "-import", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic"}, check=False, timeout=120)
        return done.returncode


if __name__ == "__main__":
    raise SystemExit(main())
