#!/usr/bin/env python3
"""A moving picture moves, and keeps its shape: the shipping AnimatedImage of a conversation, and StickerImage.qml.

Qt makes an AnimatedImage exactly its `sourceSize`, so a decode ceiling of 800 x 800 drew every GIF as a square.
Real GIFs are drawn and Qt is asked what it painted. Nothing reaches a bridge.
"""
from pathlib import Path
import os
import shutil
import struct
import subprocess
import sys
import tempfile

REPO = Path(__file__).resolve().parents[1]


def shipping():
    """The conversation's AnimatedImage and its braces, as they ship."""
    source = (REPO / "BlipView.qml").read_text()
    start = source.rindex("AnimatedImage {", 0, source.index("id: attAnimated"))
    depth = 0
    for end in range(source.index("{", start), len(source)):
        depth += {"{": 1, "}": -1}.get(source[end], 0)
        if depth == 0:
            return source[start:end + 1]
    raise ValueError("attAnimated")


def gif(width, height):
    """Two frames, one colour each. The pixels are a multiple of 16: nine bytes hold 16 of them, uncompressed."""
    out = b"GIF89a" + struct.pack("<HHBBB", width, height, 0x81, 0, 0) + bytes((200, 0, 0, 0, 0, 200) + (0,) * 6)
    for colour in (0, 1):
        bits = sum((4 | colour << 3 | colour << 6) << 9 * n for n in range(8))   # clear, pixel, pixel
        data = bits.to_bytes(9, "little") * (width * height // 16) + b"\x05"
        blocks = b"".join(bytes([len(b)]) + b for b in (data[i:i + 255] for i in range(0, len(data), 255)))
        out += b"\x21\xf9\x04\x00\x0a\x00\x00\x00" + b"\x2c" + struct.pack("<HHHHB", 0, 0, width, height, 0) + b"\x02" + blocks + b"\x00"
    return out + b"\x3b"


CASE = '''import QtQuick
import QtTest
Item {
  id: root
  width: 400; height: 400
  property bool surfaceOpen: true
  property bool inThread: true
  Item { id: flick; property real contentY: 0; anchors.fill: parent }
  Item { id: bubbleRow }
  Item {
    id: chipRow
    property bool showImage: false
    property string fileUrl: ""
    property var imageMetrics: ({})
  }
  Item {
    id: attImage
    property bool animated: true
    property var view: attAnimated
    property bool failed: false
    function forget() { failed = true }
    function remember() {}
    width: 320; height: 80
    // hidden, as in the view: a MultiEffect draws it with round corners
    Item { anchors.fill: parent; visible: false
    @SHIPPING@
    }
  }
  StickerImage { id: sticker; width: 160; height: 160; animated: true }
  TestCase {
    name: "BlipGifShape"
    when: windowShown
    function show(name, w, h) {
      chipRow.showImage = false
      chipRow.imageMetrics = w ? { pixelWidth: w, pixelHeight: h, pixelRatio: 1 } : {}
      chipRow.fileUrl = Qt.resolvedUrl(name)
      chipRow.showImage = true
      tryCompare(attAnimated, "status", Image.Ready)
      verify(!attImage.failed)
    }
    function test_a_gif_keeps_its_shape_data() {
      return [{ tag: "small", file: "small.gif", w: 48, h: 12 }, { tag: "large", file: "large.gif", w: 1600, h: 400 },
              { tag: "size not known", file: "small.gif", w: 0, h: 0 }]
    }
    function test_a_gif_keeps_its_shape(row) {
      show(row.file, row.w, row.h)
      compare(Math.round(attAnimated.paintedWidth), 320)
      compare(Math.round(attAnimated.paintedHeight), 80)
    }
    function test_a_gif_plays_while_it_is_on_screen() {
      show("small.gif", 48, 12)
      verify(attAnimated.playing)
      var seen = attAnimated.currentFrame
      tryVerify(function() { return attAnimated.currentFrame !== seen })
      flick.contentY = 2000; verify(!attAnimated.playing)
      flick.contentY = 0; verify(attAnimated.playing)
      root.surfaceOpen = false; verify(!attAnimated.playing)
      root.surfaceOpen = true; verify(attAnimated.playing)
    }
    function test_a_large_gif_is_decoded_no_larger_than_800() {
      show("large.gif", 1600, 400)
      compare(attAnimated.implicitWidth, 800)
      compare(attAnimated.implicitHeight, 200)
    }
    function moving(it) {
      for (var i = 0; i < it.children.length; i++) if (it.children[i].playing !== undefined) return it.children[i]
      return null
    }
    function test_a_moving_sticker_keeps_its_shape() {
      sticker.source = Qt.resolvedUrl("small.gif")
      var it = moving(sticker)
      verify(it)
      tryCompare(it, "status", Image.Ready)
      compare(Math.round(it.paintedWidth), 160)
      compare(Math.round(it.paintedHeight), 40)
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
    with tempfile.TemporaryDirectory(prefix="blip-gif-shape-") as directory:
        folder = Path(directory)
        shutil.copy2(REPO / "StickerImage.qml", folder)
        (folder / "small.gif").write_bytes(gif(48, 12))
        (folder / "large.gif").write_bytes(gif(1600, 400))
        (folder / "tst_gif_shape.qml").write_text(CASE.replace("@SHIPPING@", shipping()))
        return subprocess.run(
            [runner, "-input", str(folder / "tst_gif_shape.qml"), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic"}, check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
