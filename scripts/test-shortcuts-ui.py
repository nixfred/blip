#!/usr/bin/env python3
"""The shortcut sheet: it fits the narrowest popout, scrolls by key, closes on Esc and ?, and hands the
keyboard back to what had it. And the toast that says what happened: it takes no room, fades with its
words, and stays when it is a problem. Both are the shipping files; the view is a stand-in."""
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
  width: 280; height: 400
  property color foreground: "white"
  property color dim: "gray"
  property color urgent: "red"
  property string fontFamily: "sans"
  property int fontCaption: 10
  property int fontBodySmall: 11
  property int fontBody: 12
  property int fontTitle: 14
  property bool splitView: false
  property bool repliesOn: false
  property bool editsOn: false
  property bool deletesOn: false
  property int bubbleCursor: -1
  property string went: ""
  property real toastRoom: 256
  function takeHistoryKeys() { went = "messages" }
  function focusDefault() { went = "home" }
  ShortcutsPanel { id: sheet; view: root }
  StatusToast { id: toast; view: root; spot: Qt.point(140, 300); onDismissed: message = "" }
  TestCase {
    name: "BlipShortcuts"
    when: windowShown
    function texts(item, out) {
      if (item.text !== undefined && item.visible) out.push(item)
      for (var i = 0; i < item.children.length; i++) texts(item.children[i], out)
      return out
    }
    function find(name) {
      return texts(sheet.contentItem, []).filter(function(t) { return t.text === name })[0]
    }
    function init() { root.went = ""; root.bubbleCursor = -1; sheet.show(); tryCompare(sheet, "opened", true) }
    function cleanup() { sheet.close(); tryCompare(sheet, "visible", false) }
    function test_it_fits_and_every_key_is_in_it() {
      verify(sheet.width <= root.width); verify(sheet.height <= root.height)
      texts(sheet.contentItem, []).forEach(function(t) {
        var at = t.mapToItem(sheet.contentItem, 0, 0)
        verify(at.x >= 0 && at.x + t.width <= sheet.width, t.text)
      })
      verify(find("Open the app window")); verify(!find("Reply")); verify(!find("Edit a sent message"))
      root.splitView = true; root.repliesOn = true; root.editsOn = true
      verify(!find("Open the app window")); verify(find("Reply")); verify(find("Edit a sent message"))
      root.splitView = false; root.repliesOn = false; root.editsOn = false
    }
    function test_the_keys_scroll_it() {
      var list = findChild(sheet.contentItem, "blipShortcutList")
      keyClick("j"); verify(list.contentY > 0)
      keyClick("k"); compare(list.contentY, 0)
      keyClick(Qt.Key_End); compare(list.contentY, list.contentHeight - list.height)
      keyClick(Qt.Key_PageDown); compare(list.contentY, list.contentHeight - list.height)
      keyClick(Qt.Key_Home); compare(list.contentY, 0)
    }
    function test_out_and_back_data() {
      return [{ tag: "esc", key: Qt.Key_Escape, at: -1, to: "home" }, { tag: "?", key: "?", at: -1, to: "home" },
              { tag: "from a message", key: Qt.Key_Escape, at: 3, to: "messages" }]
    }
    function test_out_and_back(row) {
      root.bubbleCursor = row.at
      keyClick(row.key)
      tryCompare(sheet, "visible", false); compare(root.went, row.to)
    }
    function test_the_toast() {
      sheet.close(); tryCompare(sheet, "visible", false)
      compare(toast.visible, false)
      toast.message = "saved"; tryCompare(toast, "opacity", 1)
      compare(toast.shown, "Saved")
      compare(toast.y + toast.height, 290); compare(toast.x + toast.width / 2, 140)
      toast.message = ""; compare(toast.shown, "Saved")     // it goes with its words in it
      tryCompare(toast, "visible", false)
      toast.bad = true; toast.message = "send failed: the Mac did not answer in time, and this is a long sentence about it"
      tryCompare(toast, "opacity", 1)
      verify(toast.width <= 256); verify(toast.height > 33); verify(toast.shownBad)
      mouseClick(toast); compare(toast.message, "")
      tryCompare(toast, "visible", false); toast.bad = false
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
    with tempfile.TemporaryDirectory(prefix="blip-shortcuts-") as directory:
        folder = Path(directory)
        shutil.copy2(REPO / "ShortcutsPanel.qml", folder)
        shutil.copy2(REPO / "StatusToast.qml", folder)
        commons = folder / "qs" / "Commons"
        commons.mkdir(parents=True)
        (commons / "qmldir").write_text("module qs.Commons\nsingleton Style 1.0 Style.qml\nsingleton Color 1.0 Color.qml\n")
        (commons / "Style.qml").write_text("pragma Singleton\nimport QtQuick\nQtObject { function space(n) { return n } }\n")
        (commons / "Color.qml").write_text("pragma Singleton\nimport QtQuick\nQtObject { property color background: '#202020' }\n")
        (folder / "tst_shortcuts.qml").write_text(CASE)
        return subprocess.run(
            [runner, "-input", str(folder / "tst_shortcuts.qml"), "-import", str(folder), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic"}, check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
