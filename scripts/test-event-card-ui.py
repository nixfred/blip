#!/usr/bin/env python3
"""The shipping event card: what a link fills in, what can be typed over it, and what the helper is asked for."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
# Stand-ins for the parts of Omarchy's shell the file uses.
STANDINS = {
    "Quickshell/Io/qmldir": "module Quickshell.Io\nProcess 1.0 Process.qml\nSplitParser 1.0 SplitParser.qml\n",
    "Quickshell/Io/SplitParser.qml": "import QtQuick\nQtObject { signal read(string line) }\n",
    "Quickshell/Io/Process.qml": "import QtQuick\nQtObject { property var command; property bool running; property bool stdinEnabled; property var stdout; property string wrote: ''; function write(t) { wrote = t } function say(l) { stdout.read(l); running = false } }\n",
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
  property int fontCaption: 10
  property int homes: 0
  property var added: []
  function leaveCard() { homes++ }
  EventCard { id: card; view: root; script: "calendar-event.ts"; onAdded: reply => root.added = root.added.concat([reply]) }
  TestCase {
    name: "BlipEventCard"
    when: windowShown
    readonly property string practice: "blip-event:20261230T1700-20261230T1750"
    function part(name) { return findChild(card.contentItem, name) }
    function type(text) { for (var i = 0; i < text.length; i++) keyClick(text[i]) }
    function over(name, text) { part(name).forceActiveFocus(); part(name).selectAll(); keyClick(Qt.Key_Delete); type(text) }
    function init() { root.added = []; root.homes = 0 }
    function cleanup() { card.askedFor.running = false; card.close(); tryCompare(card, "visible", false) }
    function test_a_link_fills_the_card_and_enter_sends_it() {
      card.show(practice, "Practice", "1 Other St, Troy, NY 12180")
      tryCompare(card, "opened", true)
      compare(part("blipEventTitle").text, "Practice")
      compare(part("blipEventStart").text, "5:00 PM"); compare(part("blipEventEnd").text, "5:50 PM")
      verify(part("blipEventDay").text.indexOf("Dec 30, 2026") > 0)
      compare(card.whoAsks.command, ["bun", "calendar-event.ts", "--app"])
      card.whoAsks.say('{"app":"Agenda"}')
      verify(part("blipEventNote").text.indexOf("Agenda opens next") === 0)
      type("Hockey"); keyClick(Qt.Key_Return)             // the title is selected, so typing replaces it
      compare(card.askedFor.command, ["bun", "calendar-event.ts"])
      compare(JSON.parse(card.askedFor.wrote), { title: "Hockey", place: "1 Other St, Troy, NY 12180", day: "20261230", start: "1700", endDay: "20261230", end: "1750" })
      compare(card.visible, true)
      keyClick(Qt.Key_Return)                             // a second Enter asks nothing more
      card.askedFor.say('{"ok":true,"app":"Agenda","wmClass":"agenda"}')
      tryCompare(card, "visible", false)
      compare(root.added.length, 1); compare(root.homes, 1)
    }
    function test_the_day_and_the_times_can_be_changed() {
      card.show(practice, "Practice", "")
      mouseClick(part("blipEventAfter")); mouseClick(part("blipEventAfter")); mouseClick(part("blipEventBefore"))
      over("blipEventStart", "11:30p"); over("blipEventEnd", "")
      compare(JSON.stringify(card.when), JSON.stringify({ day: "20261231", start: "2330", endDay: "20270101", end: "0030" }))
      over("blipEventStart", "")
      compare(card.when.start, "")                        // the whole day
      over("blipEventStart", "soon")
      compare(card.when, null); compare(part("blipEventAdd").enabled, false)
      compare(part("blipEventNote").text, "A time looks like 5:30 PM.")
    }
    function test_no_calendar_is_said_before_and_a_failure_after() {
      card.show("blip-event:20261230", "", "")
      compare(part("blipEventStart").text, "")
      compare(part("blipEventAdd").enabled, false)        // no title yet
      card.whoAsks.say('{"app":""}')
      compare(part("blipEventAdd").text, "Save event")
      verify(part("blipEventNote").text.indexOf("saved to Downloads") > 0)
      type("Trip"); mouseClick(part("blipEventAdd"))
      card.askedFor.say('{"ok":false,"error":"It did not work"}')
      compare(card.visible, true); compare(part("blipEventNote").text, "It did not work")
      mouseClick(part("blipEventAdd"))
      card.askedFor.running = false                       // a helper that never started says nothing
      tryCompare(card, "error", "The event could not be made")
    }
    readonly property string rinks: '{"places":[{"name":"Rink One","detail":"1 Other St, Troy","value":"Rink One, 1 Other St, Troy"},{"name":"Rink Two","detail":"","value":"Rink Two"}]}'
    function looking() {
      card.show(practice, "Practice", "")
      card.whoAsks.say('{"app":"Agenda","places":true}')
      part("blipEventPlace").forceActiveFocus()
    }
    function test_places_are_looked_up_after_a_pause_and_picked_by_key() {
      looking()
      type("ri"); wait(600); compare(card.lookedUp.running, false)      // two letters are no place
      type("nk"); compare(card.lookedUp.running, false)
      tryCompare(card.lookedUp, "running", true)
      compare(card.lookedUp.command, ["bun", "place-search.ts"]); compare(card.lookedUp.wrote, "rink")
      card.lookedUp.say(rinks)
      compare(part("blipEventPlaces").visible, true)
      keyClick(Qt.Key_Down); keyClick(Qt.Key_Down); keyClick(Qt.Key_Up); keyClick(Qt.Key_Return)
      compare(part("blipEventPlace").text, "Rink One, 1 Other St, Troy")
      compare(part("blipEventPlaces").visible, false)
      wait(600); compare(card.lookedUp.running, false)                  // the pick is not looked up again
      compare(card.askedFor.running, false)                             // and Enter picked, it did not send
      keyClick(Qt.Key_Return); compare(JSON.parse(card.askedFor.wrote).place, "Rink One, 1 Other St, Troy")
    }
    function test_esc_takes_the_list_first_and_a_click_picks() {
      looking()
      type("rink"); tryCompare(card.lookedUp, "running", true); card.lookedUp.say(rinks)
      keyClick(Qt.Key_Escape)
      compare(part("blipEventPlaces").visible, false); compare(card.visible, true); compare(part("blipEventPlace").text, "rink")
      type("s"); tryCompare(card.lookedUp, "running", true); card.lookedUp.say(rinks)
      waitForRendering(card.contentItem)
      mouseClick(findChild(part("blipEventPlaces"), "blipEventPlace1"))
      compare(part("blipEventPlace").text, "Rink Two"); compare(part("blipEventPlace").activeFocus, true)
      keyClick(Qt.Key_Escape); tryCompare(card, "visible", false)
    }
    function test_a_late_answer_is_not_shown_and_off_asks_nothing() {
      looking()
      type("rink"); tryCompare(card.lookedUp, "running", true)
      type("s"); card.lookedUp.say(rinks)
      compare(part("blipEventPlaces").visible, false)
      tryCompare(card.lookedUp, "running", true); compare(card.lookedUp.wrote, "rinks")
      keyClick(Qt.Key_Tab); card.lookedUp.say(rinks)
      compare(part("blipEventPlaces").visible, false)                   // the keyboard has moved on
      card.close(); tryCompare(card, "visible", false)
      card.show(practice, "Practice", ""); card.whoAsks.say('{"app":"Agenda","places":false}')
      part("blipEventPlace").forceActiveFocus(); type("rink"); wait(600)
      compare(card.lookedUp.running, false)
    }
    function test_every_day_in_the_message_is_there_to_change_to() {
      var links = ["blip-event:20261225T1900", practice, "blip-event:20270102"]
      card.show(practice, "Practice", "Rink One", links)
      tryCompare(card, "opened", true)
      compare(part("blipEventChoices").visible, true); compare(card.choice, 1)
      compare(card.choiceText(links[0]), "Fri, Dec 25, 7:00 PM"); compare(card.choiceText(links[2]), "Sat, Jan 2")
      type("Hockey 1")                                     // a bare digit is typed
      keyClick(Qt.Key_1, Qt.ControlModifier)
      compare(card.day, "20261225"); compare(part("blipEventStart").text, "7:00 PM"); compare(part("blipEventEnd").text, "8:00 PM")
      compare(part("blipEventTitle").text, "Hockey 1"); compare(part("blipEventPlace").text, "Rink One")
      compare(part("blipEventChoice0").activeFocus, true)
      keyClick(Qt.Key_4, Qt.ControlModifier); compare(card.choice, 0)
      waitForRendering(card.contentItem)
      mouseClick(part("blipEventChoice2"))
      compare(card.when.start, ""); compare(card.when.day, "20270102")
      part("blipEventTitle").forceActiveFocus()
      keyClick(Qt.Key_Return); compare(JSON.parse(card.askedFor.wrote).day, "20270102")
      card.askedFor.running = false; card.close(); tryCompare(card, "visible", false)
      card.show(practice, "Practice", "", [practice]); compare(part("blipEventChoices").visible, false)
    }
    function test_the_days_by_keyboard() {
      card.show(practice, "Practice", "", ["blip-event:20261225T1900", practice, "blip-event:20270102"])
      tryCompare(card, "opened", true)
      function on(n) { return part("blipEventChoice" + n).activeFocus }
      keyClick(Qt.Key_Backtab, Qt.ShiftModifier); verify(on(1)); compare(card.choice, 1)      // the picked one, not the last
      keyClick(Qt.Key_Tab); verify(on(2)); compare(card.choice, 1)                        // Tab moves and picks nothing
      keyClick(Qt.Key_Tab); compare(part("blipEventTitle").activeFocus, true); compare(card.choice, 1)
      keyClick(Qt.Key_Backtab, Qt.ShiftModifier); keyClick(Qt.Key_Backtab, Qt.ShiftModifier); verify(on(0)); compare(card.choice, 1)
      keyClick(Qt.Key_Space); verify(on(0)); compare(card.choice, 0)
      keyClick(Qt.Key_Left); verify(on(0))                                                // the ends hold
      keyClick(Qt.Key_Right); keyClick(Qt.Key_Down); verify(on(2)); compare(card.choice, 2)
      keyClick(Qt.Key_Right); verify(on(2))
      keyClick(Qt.Key_2); verify(on(1)); compare(card.choice, 1); compare(card.askedFor.running, false)
      keyClick(Qt.Key_Tab); keyClick(Qt.Key_Return)                                       // Enter picks it and goes on
      compare(card.choice, 2); compare(part("blipEventTitle").activeFocus, true); compare(card.askedFor.running, false)
      type("Hockey"); compare(part("blipEventTitle").text, "Hockey")                      // over what was there
      keyClick(Qt.Key_Tab); keyClick(Qt.Key_Backtab, Qt.ShiftModifier); type("Rink"); compare(part("blipEventTitle").text, "Rink")
      part("blipEventAfter").forceActiveFocus(); keyClick(Qt.Key_1); verify(on(0))        // from a button too
      part("blipEventStart").forceActiveFocus(); part("blipEventStart").selectAll(); keyClick(Qt.Key_3)
      compare(part("blipEventStart").text, "3"); compare(card.choice, 0)                  // in a field it is text
      keyClick(Qt.Key_3, Qt.ControlModifier); verify(on(2)); compare(card.choice, 2)
    }
    function test_only_an_event_link_opens_it() {
      card.show("https://example.com", "x", "")
      compare(card.visible, false)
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
    with tempfile.TemporaryDirectory(prefix="blip-event-") as directory:
        folder = Path(directory)
        for name, text in STANDINS.items():
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_text(text)
        shutil.copy2(REPO / "EventLinks.mjs", folder)
        # the stand-in button is a Control, whose background is an item: keep the colour elsewhere
        card = folder / "EventCard.qml"
        card.write_text((REPO / "EventCard.qml").read_text().replace("background: card.view.accent", "background2: card.view.accent")
                        .replace("  required property var view\n", "  required property var view\n  property alias whoAsks: who\n  property alias askedFor: add\n  property alias lookedUp: look\n", 1))
        (folder / "tst_event.qml").write_text(CASE)
        done = subprocess.run(
            [runner, "-input", str(folder / "tst_event.qml"), "-import", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic", "LC_ALL": "en_US.UTF-8", "TZ": "UTC"}, check=False, timeout=120)
        return done.returncode


if __name__ == "__main__":
    raise SystemExit(main())
