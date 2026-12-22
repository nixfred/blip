#!/usr/bin/env python3
"""The shipping Settings sheet over a stand-in for the file: it shows what the file says, changes one key
at a time, follows an edit made elsewhere, and can be worked by keyboard alone."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CASE = r'''import QtQuick
import QtQuick.Controls
import QtTest
import "Settings.mjs" as Settings
Item {
  id: root
  width: 800; height: 640
  property color foreground: "#d8dee9"
  property color dim: "#8890a0"
  property color accent: "#0a84ff"
  property color mineText: "#ffffff"
  property color urgent: "#ff5555"
  property string fontFamily: "monospace"
  property int fontTitle: 16
  property int fontBody: 12
  property int fontBodySmall: 11
  property int fontCaption: 10
  property int homes: 0
  function focusDefault() { homes++ }
  property QtObject hostWidget: QtObject {
    property string confText: ""
    property var confPending: ({})
    property string confError: ""
    property var asked: []
    property int opened: 0
    function setSetting(key, value) {
      asked = asked.concat([key + "=" + value])
      var p = Object.assign({}, confPending); p[key] = value; confPending = p
    }
    function land() {
      for (var k in confPending) confText = Settings.withSetting(confText, k, confPending[k])
      confPending = ({})
    }
    function openSettingsFile() { opened++ }
  }
  SettingsPanel { id: sheet; view: root }
  TestCase {
    name: "BlipSettings"
    when: windowShown
    function at(name) { var it = findChild(sheet.contentItem, "blipSetting-" + name); verify(it !== null, name); return it }
    function list() { return findChild(sheet.contentItem, "blipSettingsList") }
    function press(it) { sheet.reveal(it); wait(20); mouseClick(it) }
    function type(text) { for (var i = 0; i < text.length; i++) keyClick(text[i]) }
    function init() {
      root.width = 800; root.height = 640
      root.hostWidget.confText = "host=example\nnotify=all\nscroll_gain=0.25\nlink_previews=off\n"
      root.hostWidget.confPending = ({}); root.hostWidget.confError = ""; root.hostWidget.asked = []
      root.hostWidget.opened = 0; root.homes = 0
      sheet.show()
      tryCompare(sheet, "opened", true)
      waitForRendering(list())                                 // the rows have their places
    }
    function cleanup() { sheet.close(); tryCompare(sheet, "visible", false) }

    function test_it_shows_the_file_and_follows_it() {
      compare(at("notify-all").on, true)
      compare(at("notify-allowed").on, false)
      compare(at("link_previews").checked, false)
      compare(at("tapbacks").checked, false)
      compare(at("map_window").checked, true)                  // on when the file is silent
      root.hostWidget.confText = "tapbacks=on\nspell=nb_NO\n"   // an editor saved
      compare(at("notify-all").on, false)
      compare(at("notify-allowed").on, true)
      compare(at("tapbacks").checked, true)
      compare(at("link_previews").checked, true)
      compare(at("spell").text, "nb_NO")
      compare(root.hostWidget.asked, [])                       // looking writes nothing
    }
    function test_a_click_asks_once_and_shows_at_once() {
      press(at("tapbacks"))
      compare(root.hostWidget.asked, ["tapbacks=on"])
      compare(at("tapbacks").checked, true)
      root.hostWidget.land()
      compare(at("tapbacks").checked, true)
      press(at("notify-all"))                                  // already so
      compare(root.hostWidget.asked, ["tapbacks=on"])
      press(at("notify-allowed"))
      compare(root.hostWidget.asked, ["tapbacks=on", "notify=allowed"])
    }
    function test_a_refusal_is_said_and_the_file_shows_again() {
      press(at("tapbacks"))
      root.hostWidget.confPending = ({}); root.hostWidget.confError = "Could not save bridge.conf"
      compare(at("tapbacks").checked, false)
      compare(findChild(sheet.contentItem, "blipSettingsError").visible, true)
      sheet.close(); tryCompare(sheet, "visible", false)
      sheet.show()                                             // said once, not every time it opens
      compare(findChild(sheet.contentItem, "blipSettingsError").visible, false)
    }
    function test_numbers_step_from_where_the_file_has_them() {
      press(at("scroll_gain-more")); press(at("scroll_gain-more"))
      compare(root.hostWidget.asked, ["scroll_gain=0.3", "scroll_gain=0.4"])
      root.hostWidget.confText = "scroll_gain=10\n"; root.hostWidget.confPending = ({})
      compare(at("scroll_gain-more").enabled, false)
    }
    function test_words_are_written_when_done_and_nonsense_never() {
      var field = at("spell")
      press(field); field.selectAll(); type("en_US;x"); keyClick(Qt.Key_Return)
      compare(root.hostWidget.asked, [])
      compare(field.refused, true)
      field.selectAll(); type("off"); keyClick(Qt.Key_Return)
      compare(root.hostWidget.asked, ["spell=off"])
    }
    function test_a_file_change_does_not_take_words_being_typed() {
      var field = at("spell")
      press(field); field.selectAll(); type("nb")
      root.hostWidget.confText = "spell=de_DE\n"
      compare(field.text, "nb")
    }
    function test_a_switch_that_needs_another_waits_for_it() {
      compare(at("shared_place").enabled, false)
      press(at("shared_city"))
      compare(at("shared_place").enabled, true)
    }
    function test_the_keyboard_reaches_every_control_in_sight_and_escape_leaves() {
      var seen = {}
      for (var i = 0; i < 80; i++) {
        keyClick(i % 2 ? Qt.Key_Tab : Qt.Key_Down)
        var it = root.Window.window.activeFocusItem
        if (seen[it]) break
        seen[it] = true
        if (String(it.objectName).indexOf("blipSetting-") !== 0) continue
        var y = it.mapToItem(list(), 0, 0).y
        verify(y >= 0 && y + it.height <= list().height, it.objectName + " is at " + y)
        if (it.objectName === "blipSetting-tapbacks") keyClick(Qt.Key_Space)
        if (it.objectName === "blipSetting-replies") keyClick(Qt.Key_Return)
      }
      verify(Object.keys(seen).length > 30, "only " + Object.keys(seen).length)
      compare(root.hostWidget.asked, ["tapbacks=on", "replies=on"])
      keyClick(Qt.Key_Escape)
      tryCompare(sheet, "visible", false)
      compare(root.homes, 1)
    }
    function test_it_fits_the_narrowest_popout() {
      root.width = 252; root.height = 220
      wait(20)
      var keys = []
      Settings.SECTIONS.forEach(function(s) { s.rows.forEach(function(r) { keys.push(r.key) }) })
      keys.forEach(function(key) {
        var it = at(key), x = it.mapToItem(list(), 0, 0).x
        verify(x >= 0 && x + it.width <= list().width, key + " ends at " + (x + it.width) + " of " + list().width)
      })
    }
    function test_open_file() {
      mouseClick(findChild(sheet.contentItem, "blipSettingsFile"))
      compare(root.hostWidget.opened, 1)
      tryCompare(sheet, "visible", false)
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
    with tempfile.TemporaryDirectory(prefix="blip-settings-") as directory:
        folder = Path(directory)
        for name in ("SettingsPanel.qml", "Settings.mjs"):
            shutil.copy2(REPO / name, folder)
        (folder / "tst_settings.qml").write_text(CASE)
        done = subprocess.run(
            [runner, "-input", str(folder / "tst_settings.qml"), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic"}, check=False, timeout=120)
        return done.returncode


if __name__ == "__main__":
    raise SystemExit(main())
