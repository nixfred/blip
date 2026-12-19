#!/usr/bin/env python3
"""Click a street address in the shipping message bubble, and run what the click runs.

Three parts. The first is QtTest: the bubble Rectangle with its TextEdit and pointer handlers,
richMessageHtml, openLink, openMap and what it calls, openBubble, openShare and allUrls are the real source cut out of
BlipView.qml, AddressLinks.mjs and FaceTimeActions.mjs are the real files, and each message's markup is
made by the real linkify (thread.ts, through bun). It checks that an address is one link on both of its
lines, that a click, a right-click and Enter reach it, and that a web link still goes the way it went.
Only theme tokens, the host and the process object the map's helper runs in are stand-ins; the one
thing replaced in the cut source is Quickshell.execDetached, by a recorder. With a host that wants the
map in a window of its own, a click hands the address to map-window.ts on stdin and runs nothing else;
when that helper cannot open a window, the map opens the desktop's way, which is what the rest checks.

The second takes the commands the first recorded and runs them, with real sh, sed, tr and jq and with
stand-ins for xdg-mime, xdg-open, gio, xdg-settings and hyprctl, on desktops whose map is a web map
(with gio, without it, and with a gio that refuses), with no map at all, and with a map application.

The third runs the map's command with the REAL xdg-mime and the real gio, on a desktop whose map
handler is written the way KDE's are: its map's web address in a quoted argument. It reads what the
handler was started with. xdg-open's own launcher, the one a desktop without a helper gets (Hyprland
is one), passed that argument with its quote marks (xdg-utils 1.2.1, measured 2026-12-16), the handler
made a page that began with a quote mark, and a click opened nothing. Stand-ins there are the handler
itself, xdg-open, xdg-settings and hyprctl. Nothing is opened in any part.

Requires Qt 6's qmltestrunner with the QtQuick, QtQuick.Layouts and QtTest QML modules, bun, jq, gio
(glib) and xdg-mime (xdg-utils).
Every address here is invented.
"""
from pathlib import Path
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

repo = Path(__file__).resolve().parents[1]
source = (repo / 'BlipView.qml').read_text()

MESSAGES = [
    {"text": "We're at\n\n418 W Juniper Hl\nEau Claire, WI 54701", "from_me": True},
    {"text": "see https://example.com or 88 Alder Ct", "from_me": False},
    {"text": "See you at 5 PM", "from_me": False},
    {"text": "10000 W O'Hare Ave, Chicago, IL 60666", "from_me": False},
]
GEO = "geo:0,0?q=418%20W%20Juniper%20Hl,%20Eau%20Claire,%20WI%2054701"
WEB = "https://www.openstreetmap.org/search?query=418%20W%20Juniper%20Hl%2C%20Eau%20Claire%2C%20WI%2054701"


def block(marker):
    begin = source.index('{', source.index(marker))
    depth = 0
    for end in range(begin, len(source)):
        if source[end] == '{': depth += 1
        elif source[end] == '}':
            depth -= 1
            if depth == 0: return source[begin + 1:end]
    raise ValueError(marker)


def between(start, stop):
    begin = source.index(start)
    return source[begin:source.index(stop, begin)]


def linkified():
    """Each message with the markup thread.ts gives it."""
    script = ('import { linkify } from %s;\n'
              'const messages = %s;\n'
              'console.log(JSON.stringify(messages.map((m) => ({ ...m, html: linkify(m.text) }))));\n'
              % (json.dumps(str(repo / 'thread.ts')), json.dumps(MESSAGES)))
    with tempfile.TemporaryDirectory(prefix='blip-address-linkify-') as folder:
        Path(folder, 'linkify.ts').write_text(script)
        return json.loads(subprocess.run(['bun', str(Path(folder, 'linkify.ts'))], check=True, capture_output=True, text=True, timeout=60).stdout)


bubble = block('                  Rectangle {\n                    id: bubble').replace('Style.', 'style.')
pill = block('  component TapbackPill: Rectangle').replace('Style.', 'style.')
opening = between('  function openLink(u) {', '  // ---------------------------------------------------- contact photos')
if 'function openMap(u) {' not in opening or opening.count('Quickshell.execDetached(') != 2:
    sys.exit('openLink and openMap are no longer where this test cuts them from')
opening = opening.replace('Quickshell.execDetached(', 'root.ran(')
# its pattern holds a brace of its own, which block() would stop at: the whole function, by its neighbours
all_urls = between('  function allUrls(t) {', '  /** IPC `share <url>`')

QML = '''import QtQuick
import QtQuick.Layouts
import QtTest
import "EmojiText.mjs" as EmojiText
import "Stickers.mjs" as Stickers
import "AddressLinks.mjs" as AddressLinks
import "FaceTimeActions.mjs" as FaceTimeActions
import "."
Item {
  id: root
  width: 560; height: 700
  QtObject { id: style; function space(n) { return n } }
  property color mineFill: "#0a84ff"
  property color theirsFill: "#33ffffff"
  property color mineText: "#ffffff"
  property color theirsText: "#eeeeee"
  property color dim: "#aaaaaa"
  property string fontFamily: "sans-serif"
  property int fontBody: 14
  property int fontBodySmall: 12
  property int fontCaption: 10
  property int fontEmoji: 21
  property int fontEmojiJumbo: 63
  property bool bubbleFocused: false
  property var selectingBubble: null
  property bool surfaceOpen: true
  property var attFiles: ({})
  property var attMetrics: ({})
  property string fetchingId: ""
  property var fetchQueue: []
  property var hostWidget: null
  // a host that wants the map in a window of its own (the default), and what it was told. It waits for
  // one launch at a time, as BarWidget does (scripts/test-map-window-ui.py runs the real one).
  QtObject {
    id: windowHost
    property bool mapWindow: true
    property int mapLaunch: 0
    property int launches: 0
    readonly property bool mapBusy: mapLaunch !== 0
    property var opening: []
    property var ended: []
    function mapBegin() { if (mapLaunch !== 0) return 0; launches += 1; mapLaunch = launches; return mapLaunch }
    function mapOpening(launch, stem, at) { opening = opening.concat([[launch, String(stem)]]) }
    function mapEnd(launch) { ended = ended.concat([launch]); if (launch === mapLaunch) mapLaunch = 0 }
  }
  QtObject { id: hostWithoutTheKey }
  QtObject {
    id: browserHost; property bool mapWindow: false
    function mapBegin() { root.ran(["a host with the window off was asked for a launch"]); return 1 }
    function mapOpening(launch, stem) { root.ran(["a host with the window off was told", stem]) }
  }
  // the helper's process (Quickshell.Io), as far as openMap drives it
  property string fetchScript: "/blip/fetch.ts"
  QtObject {
    id: mapWindowProc
    property string link: ""
    property int launch: 0
    property bool sawExit: false
    property bool running: false
    property var command: []
    property bool stdinEnabled: false
    property var written: []
    function write(text) { written = written.concat([{ text: String(text), open: stdinEnabled && running }]) }
  }
  // what a click asked the machine to run, and what it asked the view for
  property var runs: []
  function ran(argv) { runs = runs.concat([argv]) }
  property var menus: []
  function openMessageMenu(m, l) { menus = menus.concat([String(l)]) }
  property var sheets: []
  property var shareUrls: []
  property int shareIndex: 0
  property int shareCursor: 0
  property double shareKeysFrom: 0
  property string shareQr: ""
  function showShareUrl(u) { sheets = sheets.concat([u]) }
  function copyText(t) {}
  function keysHome() {}
  function activateSticker(a) {}
  function openAttachment(a) {}
  function openAttachmentMenu(m, a) {}
  function tapbackRow(list) {@TAPBACKROW@}
  function richMessageHtml(html, linkColor) {@RICH@}
@ALLURLS@
  function openShare(u, auto) {@OPENSHARE@}
  function openBubble(b) {@OPENBUBBLE@}
@OPENING@
  component TapbackPill: Rectangle {@PILL@}
  Item { id: composeField }
  Item { id: flick; property real contentY: 0; anchors.fill: parent }
  property var messages: @MESSAGES@
  Item {
    id: content
    width: 520; height: parent.height
    Column {
      width: parent.width
      spacing: 14
      Repeater {
        id: rows
        model: root.messages
        ColumnLayout {
          id: bubbleRow
          required property var modelData
          required property int index
          readonly property bool mine: modelData.from_me === true
          readonly property var shownTapbacks: modelData.tapbacks || []
          property alias bubbleItem: bubble
          property alias textItem: bubbleText
          width: content.width
          RowLayout {
            Layout.fillWidth: true
            spacing: 0
            Item { Layout.fillWidth: true; visible: bubbleRow.mine }
            Rectangle {@BUBBLE@}
            Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
          }
        }
      }
    }
  }
  TestCase {
    name: "BlipAddressLink"
    when: windowShown
    readonly property string geo: "@GEO@"
    readonly property string web: "@WEB@"
    function init() {
      root.runs = []; root.menus = []; root.sheets = []
      root.hostWidget = null; windowHost.opening = []; windowHost.ended = []; windowHost.mapLaunch = 0; windowHost.launches = 0
      root.mapHeld = ""; root.mapSent = ""; root.mapSentLaunch = 0; mapWindowProc.launch = 0
      mapWindowProc.link = ""; mapWindowProc.running = false; mapWindowProc.command = []; mapWindowProc.written = []; mapWindowProc.stdinEnabled = false
    }
    function row(i) { return rows.itemAt(i) }
    /** The middle of the second letter of `word`, in the text item's own coordinates. */
    function at(item, word) {
      var plain = item.getText(0, item.length)
      var i = plain.indexOf(word)
      verify(i >= 0, "the bubble shows: " + word)
      var a = item.positionToRectangle(i + 1), b = item.positionToRectangle(i + 2)
      return Qt.point((a.x + b.x) / 2, a.y + a.height / 2)
    }
    function linkAt(item, word) { var p = at(item, word); return String(item.linkAt(p.x, p.y)) }
    function click(i, word, button) {
      var item = row(i).textItem, p = at(item, word)
      if (button === Qt.RightButton) {
        var q = item.mapToItem(row(i).bubbleItem, p.x, p.y)
        mouseClick(row(i).bubbleItem, q.x, q.y, Qt.RightButton)
      } else mouseClick(item, p.x, p.y)
      wait(30)
    }

    function test_an_address_is_one_link_on_both_of_its_lines() {
      var item = row(0).textItem
      compare(item.textFormat, TextEdit.RichText)
      // the two lines of the address are two lines of the bubble
      verify(at(item, "Eau").y > at(item, "Juniper").y + 4)
      compare(linkAt(item, "418"), geo)
      compare(linkAt(item, "Juniper"), geo)
      compare(linkAt(item, "Eau"), geo)
      compare(linkAt(item, "54701"), geo)
      compare(linkAt(item, "We're"), "")
    }
    function test_a_click_on_the_address_opens_the_map() {
      click(0, "Juniper")
      compare(root.runs.length, 1)
      var argv = root.runs[0]
      compare(argv.slice(0, 2), ["sh", "-c"])
      verify(argv[2].indexOf("xdg-mime query default x-scheme-handler/geo") >= 0)
      verify(argv[2].indexOf('gio open "$1" || xdg-open "$1"') >= 0)
      // the address rides only where a clicked link rides: an argument the opener is handed
      verify(argv[2].indexOf("Juniper") < 0)
      compare(argv[4], geo)
      compare(argv[6], web)
      compare(argv.length, 7)
      console.log("BLIP_RAN map " + JSON.stringify(argv))
    }
    function test_a_clicked_link_is_not_left_selected() {
      // Qt marks an activated link by selecting its text, and the selection colours of a sent
      // bubble are white: the address turned into a white block when it was clicked.
      click(0, "Juniper")
      compare(root.runs.length, 1)
      compare(row(0).textItem.selectedText, "")
      click(0, "Claire")
      compare(row(0).textItem.selectedText, "")
      // a page link is the same link to Qt
      click(1, "example")
      compare(row(1).textItem.selectedText, "")
      // and a selection the reader made is theirs: nothing clears it but a click
      row(2).textItem.select(0, 3)
      compare(row(2).textItem.selectedText, "See")
    }
    function test_with_the_window_a_click_hands_the_address_to_the_helper_and_runs_nothing_else() {
      root.hostWidget = windowHost
      click(0, "Juniper")
      compare(root.runs.length, 0)
      compare(mapWindowProc.command, ["bun", "/blip/map-window.ts"])
      compare(mapWindowProc.running, true)
      // the address is on stdin, one line, written while stdin was open and closed after
      compare(mapWindowProc.written, [{ text: "418 W Juniper Hl, Eau Claire, WI 54701\n", open: true }])
      compare(mapWindowProc.stdinEnabled, false)
      compare(mapWindowProc.link, geo)
      compare(mapWindowProc.launch, 1)                // the host gave it its number first
      compare(windowHost.mapLaunch, 1)
      compare(windowHost.opening, [])
      // the same click again while the browser is being started is not a second map
      click(0, "Claire")
      compare(mapWindowProc.written.length, 1)
      compare(root.mapHeld, "")
      compare(root.runs.length, 0)
    }
    function test_a_window_up_before_its_helper_exits_holds_the_next_click_until_it_does() {
      // the helper lives as long as the launcher, up to a second; a running browser has the window up sooner
      root.hostWidget = windowHost
      click(0, "Juniper")
      compare(mapWindowProc.written.length, 1)
      windowHost.mapEnd(1)                            // its window appeared: the host waits no more
      click(3, "Hare")
      compare(root.mapHeld.indexOf("Hare") > 0, true) // held: the helper is still running
      wait(50)
      compare(mapWindowProc.written.length, 1)        // and not started while it runs
      compare(windowHost.mapLaunch, 0)                // nor given a launch nobody would answer
      mapWindowProc.running = false
      root.mapWindowDone(0)
      tryVerify(function() { return mapWindowProc.written.length === 2 })
      verify(mapWindowProc.written[1].text.indexOf("10000 W O'Hare Ave") === 0)
      compare(mapWindowProc.launch, 2)
      compare(root.mapHeld, "")
    }
    function test_the_address_on_its_way_clicked_again_is_the_same_click() {
      root.hostWidget = windowHost
      click(0, "Juniper")
      mapWindowProc.running = false
      root.mapWindowDone(0)                           // the browser started; the host waits for its window
      click(0, "Claire")
      wait(50)
      compare(mapWindowProc.written.length, 1)
      compare(root.mapHeld, "")
      // a click on another address and then on this one again: the newest is the one on its way
      click(3, "Hare")
      verify(root.mapHeld !== "")
      click(0, "Juniper")
      compare(root.mapHeld, "")
      windowHost.mapEnd(1)
      wait(50)
      compare(mapWindowProc.written.length, 1)
      // once its window is up, the same address again is a new map (it replaces the one open)
      click(0, "Juniper")
      compare(mapWindowProc.written.length, 2)
      compare(mapWindowProc.launch, 2)
    }
    function test_a_click_while_another_map_is_on_its_way_is_held_and_goes_when_the_host_stops_waiting() {
      root.hostWidget = windowHost
      var other = windowHost.mapBegin()               // another view's map, on its way
      click(0, "Juniper")
      compare(mapWindowProc.written.length, 0)        // nothing started: two waited for at once cannot be told apart
      compare(root.mapHeld, geo)
      // the newest click is the one held
      click(3, "Hare")
      compare(mapWindowProc.written.length, 0)
      verify(root.mapHeld.indexOf("Hare") > 0)
      // the other map's window appeared: the held click goes, a turn later, with a launch of its own
      windowHost.mapEnd(other)
      compare(mapWindowProc.written.length, 0)
      tryVerify(function() { return mapWindowProc.written.length === 1 })
      compare(root.mapHeld, "")
      compare(windowHost.mapBusy, true)               // the host knows it waits again
      verify(mapWindowProc.written[0].text.indexOf("10000 W O'Hare Ave") === 0)
      compare(mapWindowProc.launch, 2)
      compare(root.runs.length, 0)
      // and while this view's own map is on its way, a click on another address waits the same way
      mapWindowProc.running = false
      root.mapWindowDone(0)
      click(0, "Juniper")
      compare(mapWindowProc.written.length, 1)
      compare(root.mapHeld, geo)
      windowHost.mapEnd(2)
      tryVerify(function() { return mapWindowProc.written.length === 2 })
      compare(mapWindowProc.launch, 3)
      compare(windowHost.mapBusy, true)
    }
    function test_from_the_popout_the_helper_is_also_told_where_the_card_is() {
      // the popout is a layer over every window: the helper puts the map clear of its card
      root.hostWidget = windowHost
      root.mapAvoid = '{"monitor":"DP-5","avoid":{"x":2246,"y":33,"w":500,"h":1382}}'
      click(0, "Juniper")
      compare(mapWindowProc.written, [{ text: "418 W Juniper Hl, Eau Claire, WI 54701\n"
        + '{"monitor":"DP-5","avoid":{"x":2246,"y":33,"w":500,"h":1382}}\n', open: true }])
      compare(mapWindowProc.stdinEnabled, false)
      compare(root.runs.length, 0)
      root.mapAvoid = ""
    }
    function test_the_helpers_line_tells_the_host_what_the_window_is_called() {
      root.hostWidget = windowHost
      click(0, "Juniper")
      root.mapWindowSaid('{"class":"www.google.com__maps_search_418%20W"}')
      compare(windowHost.opening, [[1, "www.google.com__maps_search_418%20W"]])   // for its own launch
      root.mapWindowSaid("not json"); root.mapWindowSaid("{}"); root.mapWindowSaid('{"class":""}'); root.mapWindowSaid("")
      compare(windowHost.opening, [[1, "www.google.com__maps_search_418%20W"]])
      // the browser started: nothing more is run, and the host waits for its window
      mapWindowProc.running = false
      root.mapWindowDone(0)
      compare(root.runs.length, 0)
      compare(mapWindowProc.link, "")
      compare(windowHost.ended, [])
      // once it has it, the next click is a new map
      windowHost.mapEnd(1)
      click(0, "Juniper")
      compare(mapWindowProc.written.length, 2)
      compare(mapWindowProc.launch, 2)
    }
    function test_a_helper_that_cannot_open_the_window_leaves_the_map_to_the_desktop() {
      root.hostWidget = windowHost
      click(0, "Juniper")
      root.mapWindowSaid('{"class":"www.google.com__maps_search_418%20W"}')
      mapWindowProc.running = false
      root.mapWindowDone(3)
      // the launch is waited for no more, and the map opens as it did before
      compare(windowHost.ended, [1])
      compare(windowHost.mapBusy, false)
      compare(root.runs.length, 1)
      compare(root.runs[0][4], geo)
      compare(root.runs[0][6], web)
      verify(root.runs[0][2].indexOf('gio open "$1" || xdg-open "$1"') >= 0)
      // an exit that is reported twice (the process stopping, then its status) opens one map
      root.mapWindowDone(-1)
      compare(root.runs.length, 1)
      // a helper that could not be started at all: the same
      click(0, "Juniper")
      mapWindowProc.running = false
      root.mapWindowDone(-1)
      compare(windowHost.ended, [1, 2])
      compare(root.runs.length, 2)
      compare(root.runs[1][4], geo)
    }
    function test_with_the_window_off_the_map_opens_the_desktops_way() {
      root.hostWidget = browserHost
      click(0, "Juniper")
      compare(mapWindowProc.written.length, 0)
      compare(root.runs.length, 1)
      compare(root.runs[0][4], geo)
      // and a host that says nothing about a window (an older one) is the same
      root.hostWidget = hostWithoutTheKey
      click(0, "Juniper")
      compare(mapWindowProc.written.length, 0)
      compare(root.runs.length, 2)
    }
    function test_a_click_on_its_second_line_opens_it_too() {
      click(0, "Claire")
      compare(root.runs.length, 1)
      compare(root.runs[0][4], geo)
    }
    function test_a_click_beside_the_address_opens_nothing() {
      click(0, "We're")
      compare(root.runs.length, 0)
    }
    function test_a_web_link_goes_to_the_browser_as_before() {
      var item = row(1).textItem
      compare(linkAt(item, "example"), "https://example.com")
      compare(linkAt(item, "Alder"), "geo:0,0?q=88%20Alder%20Ct")
      click(1, "example")
      compare(root.runs.length, 1)
      var argv = root.runs[0]
      compare(argv[4], "https://example.com")
      compare(argv.length, 6)
      verify(argv[2].indexOf("x-scheme-handler/geo") < 0)
      console.log("BLIP_RAN page " + JSON.stringify(argv))
    }
    function test_a_right_click_hands_the_menu_the_address() {
      click(0, "Juniper", Qt.RightButton)
      compare(root.menus, [geo])
      compare(root.runs.length, 0)
      click(0, "We're", Qt.RightButton)
      compare(root.menus, [geo, ""])
    }
    function test_enter_on_the_bubble_opens_the_map_and_a_page_still_gets_the_sheet() {
      root.openBubble(root.messages[0])
      compare(root.runs.length, 1)
      compare(root.runs[0][4], geo)
      compare(root.sheets, [])
      // a page first: the sheet, and the address in the same message waits for a click
      root.openBubble(root.messages[1])
      compare(root.sheets, ["https://example.com"])
      compare(root.runs.length, 1)
      root.openBubble(root.messages[2])
      compare(root.runs.length, 1)
    }
    function test_a_message_with_neither_keeps_the_plain_path() {
      compare(row(2).textItem.textFormat, TextEdit.PlainText)
    }
    function test_an_apostrophe_reaches_the_map_as_an_apostrophe() {
      // the one character of a link the markup escapes: by click and by Enter it is the link linkify made
      var want = "geo:0,0?q=10000%20W%20O'Hare%20Ave,%20Chicago,%20IL%2060666"
      compare(linkAt(row(3).textItem, "Hare"), want)
      click(3, "Chicago")
      compare(root.runs.length, 1)
      compare(root.runs[0][4], want)
      root.openBubble(root.messages[3])
      compare(root.runs.length, 2)
      compare(root.runs[1][4], want)
    }
    function test_only_a_link_made_here_is_opened() {
      var others = ["geo:44.5,-88.0", "geo:0,0?q=88%20Alder%20Ct&z=1", "geo:0,0?q=88 Alder Ct", "GEO:0,0?q=88%20Alder%20Ct", "geo:0,0?q=88%2C%20Alder",
                    "file:///etc/passwd", "tel:911", "javascript:alert(1)", ""]
      for (var i = 0; i < others.length; i++) root.openLink(others[i])
      compare(root.runs.length, 0)
    }
  }
}
'''

STICKER_LAYER = """import QtQuick
Item {
  property var stickers: []
  property var files: ({})
  property var metrics: ({})
  property string fetchingId: ""
  property var fetchQueue: []
  property color textColor: "white"
  property bool playing: false
  signal openRequested(var att)
  signal contextRequested(var att)
}
"""

FAKES = {
    'xdg-mime': '#!/bin/sh\n[ "$1 $2 $3" = "query default x-scheme-handler/geo" ] && [ -n "$FAKE_GEO" ] && echo "$FAKE_GEO"\nexit 0\n',
    'xdg-open': '#!/bin/sh\nprintf "open %s\\n" "$*" >> "$FAKE_LOG"\n',
    'gio': '#!/bin/sh\nprintf "gio %s\\n" "$*" >> "$FAKE_LOG"\n[ -z "$FAKE_GIO_REFUSES" ]\n',
    'xdg-settings': '#!/bin/sh\n[ "$1 $2" = "get default-web-browser" ] && echo "Brave-Browser.desktop"\nexit 0\n',
    'hyprctl': ('#!/bin/sh\n'
                'if [ "$1" = clients ]; then\n'
                '  echo \'[{"address":"0xb0","class":"brave-browser","initialClass":"brave-browser","focusHistoryID":3},'
                '{"address":"0xa1","class":"org.gnome.Maps","initialClass":"org.gnome.Maps","focusHistoryID":5},'
                '{"address":"0xc2","class":"kitty","initialClass":"kitty","focusHistoryID":0}]\'\n'
                'else printf "hyprctl %s\\n" "$*" >> "$FAKE_LOG"; fi\n'),
}


REAL = ('sh', 'sed', 'tr', 'jq', 'sleep')


def desktop(folder, name, gio):
    """A PATH of its own: the real tools the command uses and the stand-ins, with or without a gio.
    /usr/bin is not on it, or the machine's own gio and xdg-open would answer."""
    bin = Path(folder, name)
    bin.mkdir()
    for tool in REAL:
        (bin / tool).symlink_to(shutil.which(tool))
    for tool, body in FAKES.items():
        if tool == 'gio' and not gio: continue
        (bin / tool).write_text(body)
        (bin / tool).chmod(0o755)
    return str(bin)


def run_recorded(argv, handler, bin, folder, extra):
    """What the recorded command does on a desktop whose geo: handler is `handler`."""
    log = Path(folder, 'ran.log')
    log.write_text('')
    env = {'PATH': bin, 'FAKE_GEO': handler, 'FAKE_LOG': str(log), 'HOME': folder, **extra}
    subprocess.run(argv, env=env, check=True, timeout=20)
    return log.read_text().splitlines()


def started_with(argv, folder):
    """The map's command with the real xdg-mime and the real gio, on a desktop whose handler's entry
    quotes an argument. Returns what the handler was started with, and what else ran."""
    home = Path(folder, 'real')
    for d in ('bin', 'config', 'data/applications', 'none'): (home / d).mkdir(parents=True)
    (home / 'data/applications/test-geo-handler.desktop').write_text(
        '[Desktop Entry]\nType=Application\nName=Test Map\n'
        'Exec=map-stand-in --query-template "https://maps.example/search/<Q>" --fallback "https://maps.example/" %u\n'
        'MimeType=x-scheme-handler/geo;\nNoDisplay=true\n')
    (home / 'config/mimeapps.list').write_text('[Default Applications]\nx-scheme-handler/geo=test-geo-handler.desktop\n')
    got, log = home / 'handler.args', home / 'ran.log'
    log.write_text('')
    stand_ins = {name: FAKES[name] for name in ('xdg-open', 'xdg-settings', 'hyprctl')}
    stand_ins['map-stand-in'] = f'#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done > "{got}.part" && mv "{got}.part" "{got}"\n'
    for name, body in stand_ins.items():
        (home / 'bin' / name).write_text(body)
        (home / 'bin' / name).chmod(0o755)
    env = {'PATH': f'{home}/bin:/usr/bin:/bin', 'HOME': str(home), 'FAKE_LOG': str(log),
           'XDG_CONFIG_HOME': f'{home}/config', 'XDG_DATA_HOME': f'{home}/data',
           'XDG_CONFIG_DIRS': f'{home}/none', 'XDG_DATA_DIRS': f'{home}/none'}
    subprocess.run(argv, env=env, check=True, timeout=30)
    for _ in range(50):            # gio starts the handler and returns; the handler writes a moment later
        if got.exists(): break
        time.sleep(0.1)
    return (got.read_text().splitlines() if got.exists() else None), log.read_text().splitlines()


def main():
    for tool in ('bun', 'jq', 'gio', 'xdg-mime', *REAL):
        if not shutil.which(tool): sys.exit(f'{tool} not found: this test needs it')
    runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
    qml = (QML.replace('@TAPBACKROW@', block('function tapbackRow(')).replace('@RICH@', block('function richMessageHtml('))
           .replace('@ALLURLS@', all_urls).replace('@OPENSHARE@', block('function openShare('))
           .replace('@OPENBUBBLE@', block('function openBubble(')).replace('@OPENING@', opening)
           .replace('@PILL@', pill).replace('@BUBBLE@', bubble)
           .replace('@MESSAGES@', json.dumps(linkified())).replace('@GEO@', GEO).replace('@WEB@', WEB))
    with tempfile.TemporaryDirectory(prefix='blip-address-link-') as folder:
        for name in ['EmojiText.mjs', 'Stickers.mjs', 'AddressLinks.mjs', 'FaceTimeActions.mjs']:
            shutil.copy2(repo / name, Path(folder) / name)
        Path(folder, 'StickerLayer.qml').write_text(STICKER_LAYER)
        Path(folder, 'tst_address_link.qml').write_text(qml)
        if os.environ.get('BLIP_KEEP_HARNESS'):
            shutil.copyfile(Path(folder, 'tst_address_link.qml'), os.environ['BLIP_KEEP_HARNESS'])
        result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], capture_output=True, text=True, timeout=180,
                                env={**os.environ, 'QT_QPA_PLATFORM': 'offscreen', 'QT_QPA_PLATFORMTHEME': 'generic'})
        sys.stdout.write(result.stdout)
        sys.stderr.write(result.stderr)
        if result.returncode != 0: return result.returncode

        recorded = {kind: json.loads(argv) for kind, argv in re.findall(r'BLIP_RAN (map|page) (\[.*\])', result.stdout + result.stderr)}
        if set(recorded) != {'map', 'page'}: sys.exit('the clicks did not record what they ran')
        with_gio, no_gio = desktop(folder, 'bin', True), desktop(folder, 'bin-no-gio', False)
        browser, maps = 'hyprctl dispatch hl.dsp.focus({ window = "address:0xb0" })', 'hyprctl dispatch hl.dsp.focus({ window = "address:0xa1" })'
        kde, refuses = 'cartes-geo-handler.desktop', {'FAKE_GIO_REFUSES': '1'}
        cases = [
            ('a web map (one of KDE\'s handlers): gio starts it with the geo link, then the browser\'s window', 'map', kde, with_gio, {}, [f'gio open {GEO}', browser]),
            ('the same where there is no gio: xdg-open, then the browser\'s window', 'map', kde, no_gio, {}, [f'open {GEO}', browser]),
            ('a gio that refuses the link: xdg-open has its turn', 'map', kde, with_gio, refuses, [f'gio open {GEO}', f'open {GEO}', browser]),
            ('no map at all: OpenStreetMap in the browser, never the geo link and never gio', 'map', '', with_gio, {}, [f'open {WEB}', browser]),
            ('a map application: the geo link, then its own window', 'map', 'org.gnome.Maps.desktop', with_gio, {}, [f'gio open {GEO}', maps]),
            ('a web link: the browser, whatever the map is', 'page', 'org.gnome.Maps.desktop', with_gio, {}, ['open https://example.com', browser]),
        ]
        failed = 0
        for name, kind, handler, bin, extra, want in cases:
            got = run_recorded(recorded[kind], handler, bin, folder, extra)
            ok = got == want
            failed += not ok
            print(('PASS   : ' if ok else 'FAIL!  : ') + name + ('' if ok else f'\n   got  {got}\n   want {want}'))
        print(f'Ran the recorded commands on {len(cases)} desktops: {len(cases) - failed} passed, {failed} failed')

        name = 'a handler whose entry quotes an argument is started with the argument, not its quote marks'
        want = (['--query-template', 'https://maps.example/search/<Q>', '--fallback', 'https://maps.example/', GEO], [browser])
        got = started_with(recorded['map'], folder)
        ok = got == want
        failed += not ok
        print(('PASS   : ' if ok else 'FAIL!  : ') + name + ('' if ok else f'\n   got  {got}\n   want {want}'))
        print(f'Ran the map\'s command with the real xdg-mime and gio: {"passed" if ok else "failed"}')
        return 1 if failed else 0

if __name__ == '__main__':
    sys.exit(main())
