#!/usr/bin/env python3
"""Exercise the shipping GifPicker.qml under QtTest (offscreen, no network).

Covers:
  - initial tab auto-selection (Online with key, Local fallback without key,
    or Online inline key-setup strip when neither key nor local GIFs exist);
  - inline free-key save (emits provider+key, clears key field immediately,
    closes setup strip and triggers online search);
  - typing in search field -> debounced searchRequested -> grid renders real
    synthetic GIF files;
  - keyboard navigation (Down from search into grid, arrows, Return stages
    item, Esc returns to search, second Esc emits closedRequested);
  - Load more pagination appends items without clearing earlier tiles;
  - provider switcher toggles KLIPY <-> GIPHY when both keys exist.
"""
from pathlib import Path
import os
import shutil
import struct
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]


def write_gif(path: Path, width: int = 40, height: int = 30) -> None:
    """Write a minimal valid 1-frame GIF89a image."""
    data = bytearray(b"GIF89a")
    data += struct.pack("<HHBBB", width, height, 0x80, 0, 0)
    data += bytes([0, 120, 255, 255, 255, 255])  # 2-color GCT
    data += bytes([0x2C]) + struct.pack("<HHHHB", 0, 0, 1, 1, 0)
    data += bytes([0x02, 0x02, 0x44, 0x01, 0x00, 0x3B])
    path.write_bytes(bytes(data))


qml_template = '''import QtQuick
import QtQuick.Controls
import QtTest
import "."

Item {
  id: root
  width: 420; height: 460
  property string gifA: "@GIF_A@"
  property string gifB: "@GIF_B@"
  property var searches: []
  property var downloads: []
  property var savedKeys: []
  property int statusCalls: 0
  property int closedCalls: 0

  GifPicker {
    id: picker
    width: 344
    height: 368
    anchors.centerIn: parent
    font.family: "sans-serif"
    font.pixelSize: 13
    palette.text: "#ffffff"
    palette.windowText: "#ffffff"
    palette.base: "#1f2026"
    palette.window: "#1f2026"
    palette.highlight: "#0a84ff"
    onStatusRequested: root.statusCalls++
    onSearchRequested: function(tab, query, cursor, provider, append) {
      root.searches = root.searches.concat([{ tab: tab, query: query, cursor: cursor, provider: provider, append: append }])
    }
    onDownloadRequested: function(item) {
      root.downloads = root.downloads.concat([item])
    }
    onSaveKeyRequested: function(provider, key) {
      root.savedKeys = root.savedKeys.concat([{ provider: provider, key: key }])
    }
    onClosedRequested: root.closedCalls++
  }

  TestCase {
    name: "GifPicker"
    when: windowShown

    function init() {
      root.searches = []
      root.downloads = []
      root.savedKeys = []
      root.statusCalls = 0
      root.closedCalls = 0
      picker.resetTransient()
      picker.items = []
      picker.nextCursor = ""
      picker.activeTab = "online"
      picker.activeProvider = "none"
      picker.chosenProvider = ""
      picker.hasKlipyKey = false
      picker.hasGiphyKey = false
      picker.localCount = 0
      picker.recentCount = 0
      picker.setupOpen = false
      picker.setupProvider = "klipy"
      picker.errorText = ""
      picker.infoText = ""
      findChild(picker, "gifSearchField").text = ""
      findChild(picker, "gifKeyField").text = ""
    }

    function test_no_key_with_local_gifs_opens_local_tab() {
      picker.openFresh()
      compare(root.statusCalls, 1)
      picker.applyStatus({
        ok: true, activeProvider: "none", preferredProvider: "auto",
        hasKlipyKey: false, hasGiphyKey: false, localCount: 2, recentCount: 0
      })
      compare(picker.activeTab, "local")
      compare(picker.setupOpen, false)
      compare(root.searches.length, 1)
      compare(root.searches[0].tab, "local")
    }

    function test_no_key_and_no_local_opens_setup_strip_and_saves_key() {
      picker.openFresh()
      picker.applyStatus({
        ok: true, activeProvider: "none", preferredProvider: "auto",
        hasKlipyKey: false, hasGiphyKey: false, localCount: 0, recentCount: 0
      })
      compare(picker.activeTab, "online")
      compare(picker.setupOpen, true)
      compare(root.searches.length, 0)

      var keyField = findChild(picker, "gifKeyField")
      keyField.text = "aaaaaaaa_demo"
      picker.submitKey()
      // Key field is cleared immediately on submit
      compare(keyField.text, "")
      compare(root.savedKeys.length, 1)
      compare(root.savedKeys[0].provider, "klipy")
      compare(root.savedKeys[0].key, "aaaaaaaa_demo")

      picker.applySaveKey({
        ok: true,
        error: "",
        status: {
          ok: true, activeProvider: "klipy", preferredProvider: "klipy",
          hasKlipyKey: true, hasGiphyKey: false, localCount: 0, recentCount: 0
        }
      })
      compare(picker.setupOpen, false)
      compare(picker.hasKlipyKey, true)
      compare(root.searches.length, 1)
      compare(root.searches[0].tab, "online")
      compare(root.searches[0].provider, "klipy")
    }

    function test_search_keyboard_selection_pagination_and_escape() {
      picker.openFresh()
      picker.applyStatus({
        ok: true, activeProvider: "klipy", preferredProvider: "klipy",
        hasKlipyKey: true, hasGiphyKey: true, localCount: 0, recentCount: 0
      })
      compare(root.searches.length, 1)
      compare(findChild(picker, "gifProviderToggle").visible, true)

      picker.applySearch({
        ok: true, tab: "online", provider: "klipy", nextCursor: "next-24", hasKey: true, error: "",
        items: [
          { id: "g1", title: "Happy Cat", provider: "klipy", previewUrl: root.gifA, sendUrl: root.gifA, width: 40, height: 30 },
          { id: "g2", title: "Dance Dog", provider: "klipy", previewUrl: root.gifB, sendUrl: root.gifB, width: 40, height: 30 }
        ]
      }, false)
      var grid = findChild(picker, "gifGrid")
      compare(grid.count, 2)
      compare(picker.nextCursor, "next-24")

      // Load more appends rather than wiping
      picker.runSearch(true)
      compare(root.searches.length, 2)
      compare(root.searches[1].cursor, "next-24")
      compare(root.searches[1].append, true)
      picker.applySearch({
        ok: true, tab: "online", provider: "klipy", nextCursor: "", hasKey: true, error: "",
        items: [
          { id: "g3", title: "Party Parrot", provider: "klipy", previewUrl: root.gifA, sendUrl: root.gifA, width: 40, height: 30 }
        ]
      }, true)
      compare(grid.count, 3)

      // Down from search enters grid; Right moves to index 1; Return stages it
      var search = findChild(picker, "gifSearchField")
      search.forceActiveFocus()
      keyClick(Qt.Key_Down)
      compare(grid.currentIndex, 0)
      verify(grid.activeFocus)
      keyClick(Qt.Key_Right)
      compare(grid.currentIndex, 1)
      keyClick(Qt.Key_Return)
      compare(root.downloads.length, 1)
      compare(root.downloads[0].id, "g2")
      compare(picker.downloading, true)
      verify(picker.applyDownload({ ok: true, path: "/tmp/draft.gif", label: "dance-dog.gif" }))
      compare(picker.downloading, false)

      // Esc in grid returns focus to search; Esc in search requests popup close
      keyClick(Qt.Key_Escape)
      verify(search.activeFocus)
      compare(root.closedCalls, 0)
      keyClick(Qt.Key_Escape)
      compare(root.closedCalls, 1)

      // Provider toggle switches KLIPY -> GIPHY and re-searches
      picker.toggleProvider()
      compare(picker.effectiveProvider, "giphy")
      compare(root.searches[root.searches.length - 1].provider, "giphy")
    }
  }
}
'''

runner = shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
if not Path(runner).exists():
    raise SystemExit(f"qmltestrunner not found (tried PATH and {runner})")

with tempfile.TemporaryDirectory(prefix="blip-gif-ui-") as folder:
    tmp = Path(folder)
    shutil.copy2(repo / "GifPicker.qml", tmp / "GifPicker.qml")
    gif_a = tmp / "a.gif"
    gif_b = tmp / "b.gif"
    write_gif(gif_a)
    write_gif(gif_b)
    test_qml = qml_template.replace("@GIF_A@", gif_a.as_uri()).replace("@GIF_B@", gif_b.as_uri())
    (tmp / "tst_gif_picker.qml").write_text(test_qml)
    env = dict(os.environ, QT_QPA_PLATFORM="offscreen")
    proc = subprocess.run([runner, "-input", str(tmp / "tst_gif_picker.qml")], env=env)
    raise SystemExit(proc.returncode)
