#!/usr/bin/env python3
"""The shipping picture view: every way out of it, and how large it draws."""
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
  property var viewer: []
  function openInViewer(url) { viewer = viewer.concat([String(url)]) }
  TextInput { id: draft; focus: true }
  QuickLook { id: look; view: root }
  TestCase {
    name: "BlipQuickLook"
    when: windowShown
    readonly property string big: Qt.resolvedUrl("big.ppm")
    readonly property string small: Qt.resolvedUrl("small.ppm")
    function init() { root.viewer = []; draft.text = ""; draft.forceActiveFocus() }
    function cleanup() { look.close(); tryCompare(look, "visible", false) }
    function show(url) {
      look.show(url, "photo.jpg", false)
      tryVerify(function() { return look.opened && look.shownW > 0 })
    }
    function test_keys_put_it_away_data() {
      return [{ tag: "Esc", key: Qt.Key_Escape }, { tag: "Space", key: Qt.Key_Space }, { tag: "q", key: Qt.Key_Q }]
    }
    function test_keys_put_it_away(row) {
      show(small)
      keyClick(row.key)
      tryCompare(look, "visible", false)
      compare(look.source, "")
      compare(draft.text, "")                    // and the key went nowhere else
      compare(draft.activeFocus, true)           // the keyboard is back where it was
      compare(root.viewer, [])
    }
    function test_a_click_on_the_picture_or_beside_it_puts_it_away() {
      show(small)
      mouseClick(root, 400, 290)
      tryCompare(look, "visible", false)
      show(small)
      mouseClick(root, 5, 5)
      tryCompare(look, "visible", false)
    }
    function test_enter_hands_it_to_the_viewer() {
      show(small)
      keyClick(Qt.Key_Return)
      compare(root.viewer, [small])
      tryCompare(look, "visible", false)
    }
    function test_a_large_picture_fits_and_a_small_one_is_not_enlarged() {
      look.show(big, "photo.jpg", false, 3000, 1500)
      tryVerify(function() { return look.opened && look.shownW > 0 })
      verify(look.width <= root.width && look.height <= root.height)
      fuzzyCompare(look.shownW / look.shownH, 2, 0.02)
      look.close(); tryCompare(look, "visible", false)
      show(small)
      compare(look.shownW, 40)
      compare(look.shownH, 20)
    }
    function test_what_qt_cannot_draw_goes_to_the_viewer() {
      look.show(Qt.resolvedUrl("broken.jpg"), "broken.jpg", false)
      tryCompare(root, "viewer", [String(Qt.resolvedUrl("broken.jpg"))])
      tryCompare(look, "visible", false)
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
    with tempfile.TemporaryDirectory(prefix="blip-quick-look-") as directory:
        folder = Path(directory)
        for name, text in STANDINS.items():
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_text(text)
        shutil.copy2(REPO / "QuickLook.qml", folder)
        for name, w, h in (("big", 3000, 1500), ("small", 40, 20)):
            (folder / f"{name}.ppm").write_bytes(b"P6 %d %d 255\n" % (w, h) + bytes((200, 90, 40)) * (w * h))
        (folder / "broken.jpg").write_bytes(b"not a picture")
        (folder / "tst_quick_look.qml").write_text(CASE)
        done = subprocess.run(
            [runner, "-input", str(folder / "tst_quick_look.qml"), "-import", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic"}, check=False, timeout=120)
        return done.returncode


if __name__ == "__main__":
    raise SystemExit(main())
