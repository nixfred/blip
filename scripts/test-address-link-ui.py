#!/usr/bin/env python3
"""Click a street address in the shipping message bubble, and run what the click runs.

Two halves. The first is QtTest: the bubble Rectangle with its TextEdit and pointer handlers,
richMessageHtml, openLink, openMap, openBubble, openShare and allUrls are the real source cut out of
BlipView.qml, AddressLinks.mjs and FaceTimeActions.mjs are the real files, and each message's markup is
made by the real linkify (thread.ts, through bun). It checks that an address is one link on both of its
lines, that a click, a right-click and Enter reach it, and that a web link still goes the way it went.
Only theme tokens and the host's other actions are stand-ins; the one thing replaced in the cut source
is Quickshell.execDetached, by a recorder.

The second half takes the commands the first recorded and runs them, with real sh, sed, tr and jq and
with stand-ins for xdg-mime, xdg-open, xdg-settings and hyprctl, on three desktops: one whose map is a
web map, one with no map at all, and one with a map application. Nothing is opened.

Requires Qt 6's qmltestrunner with the QtQuick, QtQuick.Layouts and QtTest QML modules, bun and jq.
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
    function init() { root.runs = []; root.menus = []; root.sheets = [] }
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
      // the address rides only where a clicked link rides: an argument xdg-open is handed
      verify(argv[2].indexOf("Juniper") < 0)
      compare(argv[4], geo)
      compare(argv[6], web)
      compare(argv.length, 7)
      console.log("BLIP_RAN map " + JSON.stringify(argv))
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
    'xdg-settings': '#!/bin/sh\n[ "$1 $2" = "get default-web-browser" ] && echo "Brave-Browser.desktop"\nexit 0\n',
    'hyprctl': ('#!/bin/sh\n'
                'if [ "$1" = clients ]; then\n'
                '  echo \'[{"address":"0xb0","class":"brave-browser","initialClass":"brave-browser","focusHistoryID":3},'
                '{"address":"0xa1","class":"org.gnome.Maps","initialClass":"org.gnome.Maps","focusHistoryID":5},'
                '{"address":"0xc2","class":"kitty","initialClass":"kitty","focusHistoryID":0}]\'\n'
                'else printf "hyprctl %s\\n" "$*" >> "$FAKE_LOG"; fi\n'),
}


def run_recorded(argv, handler, folder):
    """What the recorded command does on a desktop whose geo: handler is `handler`."""
    log = Path(folder, 'ran.log')
    log.write_text('')
    env = {'PATH': f"{folder}/bin:/usr/bin:/bin", 'FAKE_GEO': handler, 'FAKE_LOG': str(log), 'HOME': folder}
    subprocess.run(argv, env=env, check=True, timeout=20)
    return log.read_text().splitlines()


def main():
    for tool in ('bun', 'jq'):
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
        Path(folder, 'bin').mkdir()
        for name, body in FAKES.items():
            Path(folder, 'bin', name).write_text(body)
            Path(folder, 'bin', name).chmod(0o755)
        browser, maps = 'hyprctl dispatch hl.dsp.focus({ window = "address:0xb0" })', 'hyprctl dispatch hl.dsp.focus({ window = "address:0xa1" })'
        cases = [
            ('a web map (one of KDE\'s handlers): the geo link, then the browser\'s window', 'map', 'cartes-geo-handler.desktop', [f'open {GEO}', browser]),
            ('no map at all: OpenStreetMap in the browser, never the geo link', 'map', '', [f'open {WEB}', browser]),
            ('a map application: the geo link, then its own window', 'map', 'org.gnome.Maps.desktop', [f'open {GEO}', maps]),
            ('a web link: the browser, whatever the map is', 'page', 'org.gnome.Maps.desktop', ['open https://example.com', browser]),
        ]
        failed = 0
        for name, kind, handler, want in cases:
            got = run_recorded(recorded[kind], handler, folder)
            ok = got == want
            failed += not ok
            print(('PASS   : ' if ok else 'FAIL!  : ') + name + ('' if ok else f'\n   got  {got}\n   want {want}'))
        print(f'Ran the recorded commands on {len(cases)} desktops: {len(cases) - failed} passed, {failed} failed')
        return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
