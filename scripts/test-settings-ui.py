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
    property string macScreening: "off"
    property string screeningAsked: ""
    function setMacScreening(value) { asked = asked.concat(["mac=" + value]); screeningAsked = value }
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
    /** The tab and page a key is on, brought up as a hand would. */
    function find(key) {
      Settings.SECTIONS.forEach(function(s, i) { if (s.rows.some(function(r) { return r.key === key }) && sheet.tab !== i) sheet.go(i, false) })
      var n = Settings.SECTIONS[sheet.tab].rows.findIndex(function(r) { return r.key === key })
      tryVerify(function() { return sheet.pageOf[n] !== undefined })
      sheet.page = sheet.pageOf[n]
    }
    function at(name) { find(name.split("-")[0]); var it = findChild(sheet.contentItem, "blipSetting-" + name); verify(it !== null, name); return it }
    function list() { return findChild(sheet.contentItem, "blipSettingsList") }
    function press(it) { wait(20); mouseClick(it) }
    function type(text) { for (var i = 0; i < text.length; i++) keyClick(text[i]) }
    function init() {
      root.width = 500; root.height = 640                      // the popout at its widest, as high as it comes
      root.hostWidget.confText = "host=example\nnotify=all\nscroll_gain=0.25\nlink_previews=off\n"
      root.hostWidget.confPending = ({}); root.hostWidget.confError = ""; root.hostWidget.asked = []
      root.hostWidget.opened = 0; root.homes = 0
      root.hostWidget.macScreening = "off"; root.hostWidget.screeningAsked = ""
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
    function answers() { return ["everyone", "list", "out"].filter(function(v) { return at("unknown_senders-" + v).on }).join() }
    function test_unknown_senders_are_one_answer_out_of_two_switches() {
      var h = root.hostWidget
      compare(answers(), "everyone")
      press(at("unknown_senders-list"))
      compare(h.asked, ["mac=on"])                             // the Mac alone: the file is right already
      compare(answers(), "list")                               // what was asked for shows at once
      h.macScreening = "on"; h.screeningAsked = ""
      press(at("unknown_senders-out"))
      compare(h.asked, ["mac=on", "hide_unknown=on"])          // the file alone
      h.land()
      compare(answers(), "out")
      press(at("unknown_senders-everyone"))
      compare(h.asked, ["mac=on", "hide_unknown=on", "hide_unknown=off", "mac=off"])
      compare(answers(), "everyone")
      h.land(); h.screeningAsked = ""                          // the Mac refused: it is what it was there
      compare(answers(), "list")
      h.macScreening = "off"                                   // turned in Messages itself
      compare(answers(), "everyone")
    }
    function test_both_switches_on_is_not_in_blip_and_there_is_a_way_back() {
      root.hostWidget.confText = "hide_unknown=on\n"; root.hostWidget.macScreening = "on"
      compare(answers(), "out")
      press(at("unknown_senders-list")); root.hostWidget.land()
      compare(root.hostWidget.asked[0], "hide_unknown=off")
      compare(answers(), "list")
    }
    function test_with_no_word_from_the_mac_its_answers_wait() {
      root.hostWidget.macScreening = ""
      compare(answers(), "")
      compare(at("unknown_senders-everyone").enabled, false)
      compare(at("unknown_senders-list").enabled, false)
      press(at("unknown_senders-out")); root.hostWidget.land()
      compare(answers(), "out")
      compare(at("unknown_senders-everyone").enabled, true)    // letting them back in is a line of the file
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
    function inSight(key) {
      at(key); wait(1)                                         // the page has its places
      var it = at(key), p = it.mapToItem(list(), 0, 0)
      verify(it.enabled || !!Settings.settingFor(key).needs, key + " is not on its page")
      verify(p.x >= 0 && p.x + it.width <= list().width + 0.5, key + " ends at " + (p.x + it.width) + " of " + list().width)
      verify(p.y >= 0 && p.y + it.height <= list().height + 0.5, key + " is at " + p.y + " of " + list().height)
    }
    function every(what) { Settings.SECTIONS.forEach(function(s) { s.rows.forEach(function(r) { what(r.key) }) }) }
    function test_every_tab_is_one_page_and_nothing_scrolls() {
      for (var i = 0; i < Settings.SECTIONS.length; i++) {
        mouseClick(findChild(sheet.contentItem, "blipSettingsTab-" + i))
        tryCompare(sheet, "tab", i); wait(20)
        compare(sheet.pageOf.length, Settings.SECTIONS[i].rows.length + (Settings.SECTIONS[i].note ? 1 : 0))
        compare(sheet.pages, 1, Settings.SECTIONS[i].title)
      }
      every(inSight)
    }
    function test_the_arrows_of_one_tab_do_not_split_the_next() {
      root.height = 560; wait(50)
      sheet.go(0, false); wait(50)
      compare(sheet.pages, 2)                                  // else there are no arrows to come from
      for (var i = 1; i < Settings.SECTIONS.length; i++) {
        sheet.go(0, false); wait(30); sheet.go(i, false); wait(30)
        compare(sheet.pages, 1, Settings.SECTIONS[i].title)
      }
    }
    function test_the_keyboard_reaches_every_control_and_escape_leaves() {
      for (var tab = 0; tab < Settings.SECTIONS.length; tab++) {
        sheet.go(tab, false); wait(20)
        findChild(sheet.contentItem, "blipSettingsClose").forceActiveFocus()
        var seen = []
        for (var i = 0; i < 40; i++) {
          keyClick(i % 2 ? Qt.Key_Tab : Qt.Key_Down)
          var it = root.Window.window.activeFocusItem, name = String(it.objectName)
          if (name === "blipSettingsClose") break
          if (name.indexOf("blipSetting-") !== 0) continue
          seen.push(name.split("-")[1])
          if (name === "blipSetting-tapbacks") keyClick(Qt.Key_Space)
          if (name === "blipSetting-replies") keyClick(Qt.Key_Return)
        }
        Settings.SECTIONS[tab].rows.forEach(function(r) { if (!r.needs) verify(seen.indexOf(r.key) >= 0, r.key) })
      }
      compare(root.hostWidget.asked, ["tapbacks=on", "replies=on"])
      keyClick(Qt.Key_PageDown); compare(sheet.tab, 0)           // on from the last tab is the first
      keyClick(Qt.Key_PageUp); compare(sheet.tab, Settings.SECTIONS.length - 1)
      keyClick(Qt.Key_Escape)
      tryCompare(sheet, "visible", false)
      compare(root.homes, 1)
    }
    function test_the_smallest_popout_turns_pages_and_cuts_nothing_off() {
      root.width = 252; root.height = 220
      wait(50)
      compare(findChild(sheet.contentItem, "blipSettingsTitle").truncated, false)
      every(inSight)
      sheet.go(0, false); wait(20)
      var on = findChild(sheet.contentItem, "blipSettingsOn"), tabs = {}
      for (var i = 0; i < 60; i++) { tabs[sheet.tab] = true; mouseClick(on); wait(5); if (sheet.tab === 0 && sheet.page === 0) break }
      compare(Object.keys(tabs).length, Settings.SECTIONS.length)
      verify(i < 59)
    }
    function test_the_close_mark_closes() {
      mouseClick(findChild(sheet.contentItem, "blipSettingsClose"))
      tryCompare(sheet, "visible", false)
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
