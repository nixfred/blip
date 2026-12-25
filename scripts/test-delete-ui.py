#!/usr/bin/env python3
"""The shipping card that asks before a message is deleted, with real keys."""
import os, shutil, subprocess, tempfile
from importlib.machinery import SourceFileLoader
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
STANDINS = SourceFileLoader("rename_ui", str(REPO / "scripts/test-rename-ui.py")).load_module().STANDINS
CASE = r'''import QtQuick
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
  property var went: []
  function focusDefault() { went = went.concat(["home"]) }
  function keysToMessages() { went = went.concat(["messages"]) }
  function quotedLine(b) { return b.text }
  DeleteMessage { id: card; view: root; onConfirmed: guid => root.went = root.went.concat([guid]) }
  TestCase {
    name: "BlipDeleteMessage"; when: windowShown
    function init() { root.went = [] }
    function open(keys) { card.show({ guid: "AB-1", text: "See you at noon" }, keys); tryCompare(card, "opened", true) }
    function test_enter_deletes_once() {
      open(true)
      compare(findChild(card.contentItem, "blipDeleteWords").text, "See you at noon")
      verify(findChild(card.contentItem, "blipDeleteBtn").activeFocus)
      keyClick(Qt.Key_Return); keyClick(Qt.Key_Return)
      tryCompare(card, "visible", false)
      compare(root.went.filter(function(w) { return w === "AB-1" }).length, 1)
      verify(root.went.indexOf("messages") >= 0)
    }
    function test_esc_deletes_nothing_and_gives_the_keyboard_back() {
      open(false); keyClick(Qt.Key_Escape)
      tryCompare(card, "visible", false)
      compare(root.went, ["home"])
    }
  }
}
'''
runner = shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
with tempfile.TemporaryDirectory(prefix="blip-delete-ui-") as folder:
    # the stand-in button is a Control, whose background is an item: keep the colour elsewhere
    Path(folder, "DeleteMessage.qml").write_text((REPO / "DeleteMessage.qml").read_text().replace("background: card.view.urgent", "background2: card.view.urgent"))
    for name, text in STANDINS.items():
        path = Path(folder, "imports", name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    Path(folder, "tst_delete.qml").write_text(CASE)
    raise SystemExit(subprocess.run([runner, "-input", folder, "-import", str(Path(folder, "imports")), "-platform", "offscreen"], timeout=60,
                                    env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": ""}).returncode)
