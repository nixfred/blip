#!/usr/bin/env python3
"""The map an address opens is a window of its own, and the popout steps aside for it.

QtTest over the shipping source. From BarWidget.qml: the map window's state, `mapOpening`, the timer
that stops waiting, and the handler for Hyprland's window events. From Panel.qml: the rule that makes
the popout step aside, and the MouseArea whose press brings the keyboard back. AddressLinks.mjs is the
real file. The stand-ins are Hyprland (its event signal and a recorder for what is dispatched),
Omarchy's panel as far as stepping aside goes (`yielding`, and one without it), and a card with
something to press.

It takes a map from the helper's announcement to a window (the keyboard goes to it, the popout steps
aside), then back each of the three ways: a click on the card, the map closing, the popout closing.
A second address replaces the first map, and no window Blip did not ask for is ever the map. One
launch is waited for at a time; two maps opening together each go to their own launch, a map of
another address is never taken, moved or closed, and every end of a wait switches the rule off.

What Hyprland and the browser do with the rule the helper sets was measured in a private Hyprland
(map-window.ts says what and when); nothing here needs a compositor.
Requires Qt 6's qmltestrunner with the QtQuick and QtTest QML modules.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

repo = Path(__file__).resolve().parents[1]


def between(source, start, stop):
    begin = source.index(start)
    return source[begin:source.index(stop, begin)]


def block(source, marker):
    begin = source.index('{', source.index(marker))
    depth = 0
    for end in range(begin, len(source)):
        if source[end] == '{': depth += 1
        elif source[end] == '}':
            depth -= 1
            if depth == 0: return source[begin + 1:end]
    raise ValueError(marker)


bar = (repo / 'BarWidget.qml').read_text()
panel = (repo / 'Panel.qml').read_text()
host = between(bar, '  property bool mapWindow: true\n', '  /** `tapbacks=on` in bridge.conf')
if (host.count('target: Hyprland') != 1 or host.count('Hyprland.dispatch(') != 3 or host.count('Quickshell.execDetached(') != 1
        or not all(f in host for f in ('function mapBegin()', 'function mapOpening(launch, stem, at)', 'function mapEnd(launch)'))):
    sys.exit('the map window is no longer where this test cuts it from in BarWidget.qml')
host = (host.replace('target: Hyprland', 'target: hyprland').replace('Hyprland.dispatch(', 'hyprland.dispatch(')
        .replace('Quickshell.execDetached(', 'quickshell.execDetached('))
rule = between(panel, '  property bool mapAside: false\n', '  function switchPanel(direction) {')
if 'onMapAsideChanged' not in rule or 'function mapShown()' not in rule:
    sys.exit('the step-aside rule is no longer where this test cuts it from in Panel.qml')
catch = block(panel, '    MouseArea {\n      id: mapAsideCatch')

POPOUT = '''import QtQuick
Item {
  id: root
  width: 360; height: 480
  property var hostWidget: null
  // Omarchy's Panel: open or not, and how it is closed
  property bool opened: false
  property int closes: 0
  function close() { closes += 1; opened = false }
  // Omarchy's KeyboardPanel as far as stepping aside goes, and one from before it could.
  // `panel` is an id in the shipping file; a property here, so a test can swap the two.
  property var panel: yieldingPanel
  readonly property var newPanel: yieldingPanel
  readonly property var oldPanel: plainPanel
  QtObject { id: yieldingPanel; property bool yielding: false; property real padding: 8 }
  QtObject { id: plainPanel; property real padding: 8 }
@RULE@
  // the card's content, inset by the panel's padding, with the view under the catcher
  property int presses: 0
  Item {
    x: 8; y: 8; width: 344; height: 464
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.AllButtons; onPressed: root.presses += 1 }
    MouseArea {@CATCH@}
  }
}
'''

QML = '''import QtQuick
import QtTest
import "AddressLinks.mjs" as AddressLinks
Item {
  id: root
  width: 800; height: 600
  QtObject {
    id: hyprland
    signal rawEvent(var event)
    property var dispatched: []
    function dispatch(lua) { dispatched = dispatched.concat([String(lua)]) }
  }
  // what the host runs (the rule switched off)
  QtObject {
    id: quickshell
    property var ran: []
    function execDetached(argv) { ran = ran.concat([argv]) }
  }
@HOST@
  Popout { id: popout; hostWidget: root }
  TestCase {
    name: "BlipMapWindow"
    when: windowShown
    readonly property string stem: "www.google.com__maps_search_418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701"
    readonly property string cls: "chrome-" + stem + "-Default"
    readonly property string otherStem: "www.google.com__maps_search_1%20Other%20St%2C%20Troy%2C%20NY%2012180"
    readonly property string otherCls: "chrome-" + otherStem + "-Default"
    readonly property var ruleOff: ["hyprctl", "eval", 'hl.window_rule({ name = "blip-map", enabled = false })']
    function init() {
      root.mapLaunch = 0; root.mapAwaited = ""; root.mapAddress = ""; root.mapPlace = null; mapAwaitTimer.stop()
      hyprland.dispatched = []; quickshell.ran = []
      popout.panel = popout.newPanel
      popout.opened = false; popout.closes = 0; popout.presses = 0; popout.mapAside = false
      popout.newPanel.yielding = false
    }
    function opened(address, title, klass) { hyprland.rawEvent({ name: "openwindow", data: address + ",2," + (klass || cls) + "," + (title || "Juniper Hl - Google Maps") }) }
    function closed(address) { hyprland.rawEvent({ name: "closewindow", data: address }) }
    /** A click that the host gives a launch, and the helper's line for it. */
    function launch(s, at) {
      var n = root.mapBegin()
      verify(n > 0, "the host gave the launch a number")
      root.mapOpening(n, s === undefined ? stem : s, at)
      return n
    }
    /** The popout open, and a map opened from it. */
    function aMap(address) {
      popout.opened = true
      launch()
      opened(address || "55d0c0a0b0c0")
    }

    function test_the_window_that_was_asked_for_gets_the_keyboard_and_the_popout_steps_aside() {
      popout.opened = true
      launch()
      compare(root.mapAwaited, stem)
      compare(root.mapBusy, true)
      verify(mapAwaitTimer.running)
      compare(popout.newPanel.yielding, false)       // nothing steps aside for a window that is not there yet
      opened("55d0c0a0b0c0", "Eau Claire, WI - Google Maps")
      compare(root.mapAddress, "55d0c0a0b0c0")
      compare(root.mapAwaited, "")
      compare(root.mapBusy, false)                    // the wait is over: the next click may go
      verify(!mapAwaitTimer.running)
      compare(hyprland.dispatched, ['hl.dsp.focus({ window = "address:0x55d0c0a0b0c0" })'])
      compare(quickshell.ran, [ruleOff])              // and the rule floats nothing more
      compare(popout.mapAside, true)
      compare(popout.newPanel.yielding, true)
      compare(popout.closes, 0)                       // Blip is left open
    }
    function test_a_click_on_the_card_brings_the_keyboard_back_and_goes_on_to_what_was_clicked() {
      aMap()
      mouseClick(popout, 120, 200)
      compare(popout.newPanel.yielding, false)
      compare(popout.mapAside, false)
      compare(popout.presses, 1)                      // the click was not swallowed
      mouseClick(popout, 120, 200, Qt.RightButton)
      compare(popout.presses, 2)
      // the map is still open, and still the map: only the popout changed
      compare(root.mapAddress, "55d0c0a0b0c0")
      compare(popout.closes, 0)
      compare(hyprland.dispatched.length, 1)
    }
    function test_a_click_on_the_rim_of_the_card_counts_too() {
      aMap()
      mouseClick(popout, 3, 3)
      compare(popout.newPanel.yielding, false)
    }
    function test_the_map_closing_gives_the_popout_back() {
      aMap()
      quickshell.ran = []
      closed("55d0c0a0b0c0")
      compare(root.mapAddress, "")
      compare(popout.newPanel.yielding, false)
      compare(popout.mapAside, false)
      compare(popout.closes, 0)
      compare(quickshell.ran, [])                     // no wait ended: nothing is run
      // and with no map the card is pressed as it always was
      mouseClick(popout, 120, 200)
      compare(popout.presses, 1)
    }
    function test_closing_the_popout_leaves_the_map_a_window_like_any_other() {
      aMap()
      popout.opened = false
      compare(popout.mapAside, false)
      compare(popout.newPanel.yielding, false)
      compare(root.mapAddress, "55d0c0a0b0c0")        // not closed, and still the one a second address replaces
      compare(hyprland.dispatched.length, 1)
      // opened again beside that map, the popout is its usual self
      popout.opened = true
      compare(popout.newPanel.yielding, false)
    }
    function test_a_second_address_takes_the_place_of_the_first_map() {
      aMap("aaaa1111")
      mouseClick(popout, 120, 200)                    // back in Blip, the first map still open
      hyprland.dispatched = []
      launch(otherStem)
      opened("bbbb2222", "Troy - Google Maps", otherCls)
      compare(root.mapAddress, "bbbb2222")
      compare(hyprland.dispatched, ['hl.dsp.window.close({ window = "address:0xaaaa1111" })',
                                    'hl.dsp.focus({ window = "address:0xbbbb2222" })'])
      compare(popout.newPanel.yielding, true)         // aside again, for the new one
      // the first map going away is not the map closing
      closed("aaaa1111")
      compare(root.mapAddress, "bbbb2222")
      compare(popout.newPanel.yielding, true)
    }
    function test_one_launch_is_waited_for_at_a_time() {
      var first = root.mapBegin()
      verify(first > 0)
      compare(root.mapBegin(), 0)                     // another view's click, say: it is held there
      root.mapOpening(first, stem)
      compare(root.mapBegin(), 0)
      // a line or an end for any other launch changes nothing
      root.mapOpening(first + 1, otherStem)
      compare(root.mapAwaited, stem)
      root.mapEnd(first + 1)
      compare(root.mapBusy, true)
      root.mapEnd(0)
      compare(root.mapBusy, true)
      compare(quickshell.ran, [])
      opened("55d0c0a0b0c0")
      compare(root.mapBusy, false)
      var second = root.mapBegin()
      verify(second > first)
      // a line from the first launch, late, is not the second's
      root.mapOpening(first, otherStem)
      compare(root.mapAwaited, "")
      root.mapOpening(second, otherStem)
      compare(root.mapAwaited, otherStem)
    }
    function test_two_maps_opening_together_each_window_is_its_own_launchs() {
      // Fred's case on #200: two maps of one browser opening while Blip waits. A map of another
      // address (somebody else's, or a launch no longer waited for) opens first: it is not the map.
      popout.opened = true
      launch(stem, [694, 445])
      opened("aaaa1111", "Troy - Google Maps", otherCls)
      compare(root.mapAddress, "")
      compare(root.mapBusy, true)
      compare(hyprland.dispatched, [])                // not moved, not focused
      compare(popout.newPanel.yielding, false)
      // this launch's own window: moved to this launch's place, given the keyboard
      opened("bbbb2222")
      compare(root.mapAddress, "bbbb2222")
      compare(hyprland.dispatched, ['hl.dsp.window.move({ x = 694, y = 445, window = "address:0xbbbb2222" })',
                                    'hl.dsp.focus({ window = "address:0xbbbb2222" })'])
      compare(quickshell.ran, [ruleOff])
      // the click held meanwhile goes now, and its window closes the map Blip opened, never the other one
      hyprland.dispatched = []
      launch(otherStem)
      opened("cccc3333", "Troy - Google Maps", otherCls)
      compare(root.mapAddress, "cccc3333")
      compare(hyprland.dispatched, ['hl.dsp.window.close({ window = "address:0xbbbb2222" })',
                                    'hl.dsp.focus({ window = "address:0xcccc3333" })'])
      compare(quickshell.ran, [ruleOff, ruleOff])
      // the stray one closing is nothing to Blip
      closed("aaaa1111")
      compare(root.mapAddress, "cccc3333")
      compare(popout.newPanel.yielding, true)
    }
    function test_every_end_of_a_wait_switches_the_rule_off_once() {
      // the window appeared
      launch(); opened("55d0c0a0b0c0")
      compare(quickshell.ran, [ruleOff])
      // the helper said the browser did not start
      var n = launch(otherStem)
      root.mapEnd(n)
      compare(quickshell.ran, [ruleOff, ruleOff])
      root.mapEnd(n)                                  // reported twice: once is enough
      compare(quickshell.ran, [ruleOff, ruleOff])
      // the browser never put a window up
      launch(otherStem)
      mapAwaitTimer.triggered()
      compare(root.mapBusy, false)
      compare(quickshell.ran, [ruleOff, ruleOff, ruleOff])
      // a window of that page coming later is not taken
      opened("66e0c0a0b0c0", "Troy - Google Maps", otherCls)
      compare(root.mapAddress, "55d0c0a0b0c0")
      compare(hyprland.dispatched, ['hl.dsp.focus({ window = "address:0x55d0c0a0b0c0" })'])
    }
    function test_a_map_put_beside_the_card_is_put_there_again_when_it_appears() {
      // the helper's rule placed it and said where; the rule alone did not always place it
      launch(stem, [694, 445])
      opened("55d0c0a0b0c0")
      compare(hyprland.dispatched, ['hl.dsp.window.move({ x = 694, y = 445, window = "address:0x55d0c0a0b0c0" })',
                                    'hl.dsp.focus({ window = "address:0x55d0c0a0b0c0" })'])
      compare(root.mapPlace, null)
      // the next map is centred: nothing moves it
      hyprland.dispatched = []
      launch(otherStem)
      opened("66e0c0a0b0c0", "Troy - Google Maps", otherCls)
      compare(hyprland.dispatched, ['hl.dsp.window.close({ window = "address:0x55d0c0a0b0c0" })',
                                    'hl.dsp.focus({ window = "address:0x66e0c0a0b0c0" })'])
    }
    function test_a_place_that_is_not_two_numbers_moves_nothing() {
      var n = root.mapBegin()
      root.mapOpening(n, stem, ['1 }) os.exit(', 2])
      compare(root.mapPlace, null)
      root.mapOpening(n, stem, "694,445")
      compare(root.mapPlace, null)
      opened("55d0c0a0b0c0")
      compare(hyprland.dispatched, ['hl.dsp.focus({ window = "address:0x55d0c0a0b0c0" })'])
      // a launch that ended leaves no place behind
      n = launch(otherStem, [10, 20])
      compare(root.mapPlace, { x: 10, y: 20 })
      root.mapEnd(n)
      compare(root.mapPlace, null)
    }
    function test_a_map_opened_while_the_popout_is_closed_changes_nothing_for_it() {
      launch()                                        // from the window, say
      opened("55d0c0a0b0c0")
      compare(root.mapAddress, "55d0c0a0b0c0")
      compare(popout.mapAside, false)
      compare(popout.newPanel.yielding, false)
      compare(popout.closes, 0)
    }
    function test_no_window_blip_did_not_ask_for_is_the_map() {
      popout.opened = true
      opened("55d0c0a0b0c0")                          // nothing was asked for
      compare(root.mapAddress, "")
      launch()
      hyprland.rawEvent({ name: "openwindow", data: "55d0c0a0b0c0,2,google-chrome," + stem + " - Google Chrome" })
      hyprland.rawEvent({ name: "openwindow", data: "55d0c0a0b0c0,2,chrome-maps.google.com__-Default,Google Maps" })
      hyprland.rawEvent({ name: "openwindow", data: "55d0c0a0b0c0,2,chrome-www.google.com__maps_search_-Default,Google Maps" })
      hyprland.rawEvent({ name: "activewindowv2", data: "55d0c0a0b0c0" })
      compare(root.mapAddress, "")
      compare(root.mapAwaited, stem)
      // a browser that never put a window up: the wait ends, and a window that comes later is not taken
      mapAwaitTimer.triggered()
      compare(root.mapAwaited, "")
      opened("55d0c0a0b0c0")
      compare(root.mapAddress, "")
      compare(hyprland.dispatched, [])
      compare(popout.newPanel.yielding, false)
    }
    function test_only_a_stem_the_helper_could_have_made_is_waited_for() {
      var n = root.mapBegin()
      root.mapOpening(n, 'x" }) os.exit(')
      compare(root.mapAwaited, "")
      opened("55d0c0a0b0c0", "", 'chrome-x" }) os.exit(-Default')
      compare(root.mapAddress, "")
      root.mapOpening(n, stem)
      compare(root.mapAwaited, stem)
      root.mapEnd(n)                                  // the helper took it back: the browser did not start
      compare(root.mapAwaited, "")
      compare(root.mapBusy, false)
      verify(!mapAwaitTimer.running)
    }
    function test_an_omarchy_whose_panel_cannot_step_aside_closes_the_popout_instead() {
      popout.panel = popout.oldPanel
      popout.opened = true
      launch()
      opened("55d0c0a0b0c0")
      compare(popout.closes, 1)
      compare(popout.opened, false)
      compare(popout.mapAside, false)
      compare(hyprland.dispatched, ['hl.dsp.focus({ window = "address:0x55d0c0a0b0c0" })'])
    }
  }
}
'''


def main():
    runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
    with tempfile.TemporaryDirectory(prefix='blip-map-window-') as folder:
        shutil.copy2(repo / 'AddressLinks.mjs', Path(folder) / 'AddressLinks.mjs')
        Path(folder, 'Popout.qml').write_text(POPOUT.replace('@RULE@', rule).replace('@CATCH@', catch))
        Path(folder, 'tst_map_window.qml').write_text(QML.replace('@HOST@', host))
        if os.environ.get('BLIP_KEEP_HARNESS'):
            shutil.copytree(folder, os.environ['BLIP_KEEP_HARNESS'], dirs_exist_ok=True)
        result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], capture_output=True, text=True, timeout=180,
                                env={**os.environ, 'QT_QPA_PLATFORM': 'offscreen', 'QT_QPA_PLATFORMTHEME': 'generic'})
        sys.stdout.write(result.stdout)
        sys.stderr.write(result.stderr)
        return result.returncode


if __name__ == '__main__':
    sys.exit(main())
