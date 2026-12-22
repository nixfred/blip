#!/usr/bin/env python3
"""Drags the popout's shipping resize grip in every place Omarchy can hold the card.

The grip is cut out of Panel.qml and put on a stand-in card that is placed as Omarchy's KeyboardPanel
places one. Wherever the card is held, its free corner has to stay under the pointer.
"""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

HARNESS = '''import QtQuick
import QtTest
import QtQuick.Shapes
import "Style.js" as Style
import "PanelSize.mjs" as PanelSize
Item {
  id: screen
  width: 1600; height: 1000
  QtObject {
    id: root
    property bool resized: false
    property real preferredWidth: 360
    property real preferredHeight: 400
  }
  QtObject { id: view; property color foreground: "white" }
  QtObject { id: saveDebounce; property int saves: 0; function restart() { saves++ } }
  Rectangle {
    id: panel
    property string barPos: "top"
    property var sectionAlign: "end"
    property real icon: 800
    property real sizeUnit: 1
    readonly property int margin: 10
    readonly property int strip: 30
    readonly property int padding: 14
    readonly property real screenW: screen.width
    readonly property real screenH: screen.height
    readonly property real availableCardWidth: screenW - 2 * margin
    readonly property real availableCardHeight: screenH - 2 * margin - strip
    readonly property real contentWidth: root.preferredWidth
    readonly property real contentHeight: root.preferredHeight
    readonly property bool across: barPos === "left" || barPos === "right"
    function along(size, total) {
      var at = sectionAlign === "start" ? margin : sectionAlign === "end" ? total - size - margin : icon - size / 2
      return Math.round(Math.max(margin, Math.min(at, total - size - margin)))
    }
    readonly property point cardOrigin: Qt.point(
      barPos === "left" ? strip : barPos === "right" ? screenW - strip - contentWidth : along(contentWidth, screenW),
      barPos === "top" ? strip : barPos === "bottom" ? screenH - strip - contentHeight : along(contentHeight, screenH))
    x: cardOrigin.x; y: cardOrigin.y
    width: contentWidth; height: contentHeight
    color: "#2e3440"
    Item {
      anchors.fill: parent
      anchors.margins: panel.padding
''' + "@GRIP@" + '''
    }
  }
  TestCase {
    name: "BlipPopoutResize"
    when: windowShown
    function find(item) {
      for (var i = 0; i < item.children.length; i++) {
        if (item.children[i].objectName === "blipResizeGrip") return item.children[i]
        var inner = find(item.children[i])
        if (inner) return inner
      }
      return null
    }
    function test_the_widest_card_follows_the_text_size() {
      panel.barPos = "top"; panel.sectionAlign = "start"
      for (var unit of [1, 1.3]) {
        panel.sizeUnit = unit
        root.preferredWidth = 360; root.preferredHeight = 400
        waitForRendering(panel)
        var grip = find(panel)
        mouseDrag(grip, grip.width / 2, grip.height / 2, 400, 0)
        compare(root.preferredWidth, 500 * unit)
      }
      panel.sizeUnit = 1
    }
    function test_the_free_corner_follows_the_pointer_data() {
      return [
        { tag: "right section", bar: "top", align: "end", icon: 800, left: true, top: false },
        { tag: "left section", bar: "top", align: "start", icon: 800, left: false, top: false },
        { tag: "centre", bar: "top", align: "", icon: 800, left: false, top: false },
        { tag: "bar at the bottom", bar: "bottom", align: "end", icon: 800, left: true, top: true },
        { tag: "bar on the right", bar: "right", align: "start", icon: 500, left: true, top: false },
        { tag: "bar on the left, end", bar: "left", align: "end", icon: 500, left: false, top: true },
        { tag: "Omarchy without the rule, icon at the right", bar: "top", align: undefined, icon: 1590, left: true, top: false },
      ]
    }
    function test_the_free_corner_follows_the_pointer(at) {
      root.preferredWidth = 360; root.preferredHeight = 400; saveDebounce.saves = 0
      panel.barPos = at.bar; panel.sectionAlign = at.align; panel.icon = at.icon
      wait(0)
      var grip = find(panel)
      compare(grip.onLeft, at.left); compare(grip.onTop, at.top)
      compare(grip.cursorShape, at.left === at.top ? Qt.SizeFDiagCursor : Qt.SizeBDiagCursor)
      var corner = function() { return Qt.point(at.left ? panel.x : panel.x + panel.width, at.top ? panel.y : panel.y + panel.height) }
      var was = corner(), dx = at.left ? -1 : 1, dy = at.top ? -1 : 1
      // the grip lies in that corner of the card
      var place = grip.mapToItem(screen, at.left ? 0 : grip.width, at.top ? 0 : grip.height)
      compare(place.x, was.x); compare(place.y, was.y)
      mousePress(grip, 10, 10)
      for (var step = 10; step <= 40; step += 10) {
        // (the grip moves with the corner, so each move is from where it now is)
        var here = grip.mapToItem(screen, 0, 0), want = Qt.point(was.x + dx * step, was.y + dy * step)
        var gripX = at.left ? want.x : want.x - grip.width, gripY = at.top ? want.y : want.y - grip.height
        mouseMove(grip, gripX + 10 - here.x, gripY + 10 - here.y)
        fuzzyCompare(corner().x, want.x, 1, "x after " + step)
        fuzzyCompare(corner().y, want.y, 1, "y after " + step)
      }
      verify(root.preferredWidth > 360); verify(root.preferredHeight > 400)
      mouseRelease(grip, 10, 10)
      compare(saveDebounce.saves, 1)
    }
  }
}
'''


def main():
    repo = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]
    panel = (repo / "Panel.qml").read_text()
    start = panel.rindex("    MouseArea {\n", 0, panel.index("      id: resizeGrip\n"))
    grip = panel[start:panel.index("\n    }\n", start) + len("\n    }\n")]
    runner = os.environ.get("QMLTESTRUNNER") or next((str(path) for path in (
        Path("/usr/lib/qt6/bin/qmltestrunner"),
        Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-popout-resize-ui-") as directory:
        dest = Path(directory)
        (dest / "Style.js").write_text(".pragma library\nfunction space(n) { return n }\n")
        (dest / "PanelSize.mjs").write_text((repo / "PanelSize.mjs").read_text())
        (dest / "tst_popout_resize.qml").write_text(HARNESS.replace("@GRIP@", grip))
        return subprocess.run([runner, "-platform", "offscreen", "-input", str(dest / "tst_popout_resize.qml")],
                              timeout=60).returncode


if __name__ == "__main__":
    sys.exit(main())
