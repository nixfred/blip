#!/usr/bin/env python3
"""Run the shipping link card and the rule that hides the link's own bubble against made-up messages.

The card's row and the `visible:` of the bubble's row are cut out of BlipView.qml; theme tokens and the host's
actions are stand-ins. Checked: a page's picture is drawn wide, a page's icon small beside the title, what a
shared post says comes before who said it, and a message that is one link and nothing else is only its card,
also when Apple's link has lost the "?s=42" that was sent. BLIP_SHOT=<file> keeps a picture.
"""
from pathlib import Path
import json
import os
import shutil
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]
source = (repo / 'BlipView.qml').read_text()


def block(marker):
    begin = source.index('{', source.index(marker))
    depth = 0
    for end in range(begin, len(source)):
        if source[end] == '{': depth += 1
        elif source[end] == '}':
            depth -= 1
            if depth == 0: return source[begin + 1:end]
    raise ValueError(marker)


def function(name):
    """A function of the view, to the brace at its own indent: a pattern in one holds a lone brace."""
    begin = source.index('  function ' + name + '(')
    line = source[begin:source.index('\n', begin)]
    return line if line.endswith('}') else source[begin:source.index('\n  }\n', begin) + 4]


row = block('                RowLayout {\n                  id: linkRow').replace('Style.', 'theme.')
text_row = block('                RowLayout {\n                  id: textBubbleRow')
shown = text_row[text_row.index('visible: !modelData.retracted'):text_row.index('spacing: 0')]
rule = source[source.index('readonly property var lastFile:'):source.index('readonly property bool tailed: tailOn')]
# what thread.ts makes of the same words
SENT = ['look https://example.org/a', 'https://example.org/a look', 'look\nhttps://example.org/a?b=1&c=$&', 'Is https://www.example.org/a/b/c?d=1 real?',
        'try example.com/x now', 'see www.example.com', 'see https://example.org/a.', 'https://example.org/a', 'no link',
        'https://example.org/a https://example.org/b', 'Try https://example.org/a-very-long-first-part-of-a-path/x now',
        'See mail@example.com and example.com', 'https://example.org/a https://example.org/a']
CUTS = subprocess.run(['bun', '-e', 'import { cutLink } from "./thread.ts"; console.log(JSON.stringify(%s.map((t) => [t, cutLink(t)?.text ?? null])))' % json.dumps(SENT)],
                      cwd=repo, check=True, capture_output=True, text=True, timeout=60).stdout.strip()
words = source.split('readonly property var words: ')[1].split('\n')[0]
qml = '''import QtQuick
import QtQuick.Effects
import QtQuick.Layouts
import QtTest
import "MessageActions.mjs" as MessageActions
import "CardColor.mjs" as CardColor
Item {
  id: root
  width: 420; height: 1100
  Rectangle { anchors.fill: parent; color: "#2e3440" }
  QtObject { id: theme; function space(n) { return n } }
  property color mineFill: "#0a84ff"
  property color theirsFill: "#33ffffff"
  property color mineText: "#ffffff"
  property color theirsText: "#eeeeee"
  property string fontFamily: "sans-serif"
  property int fontBody: 12
  property int fontBodySmall: 11
  property int pillRise: 0
  property bool pinToBottom: false
  property bool darkTheme: true
  CardTints { id: cardTints }
  property var placeItem: null
  readonly property string bare: "https://x.com/avabrooks/status/2134000000000000002"
  // a post Messages made no card for, as linkpreview.ts reads it
  property var linkCards: { var m = {}; m[bare] = { url: bare, title: "Ava Brooks (@avabrooks)", summary: "Snow today.", image: "", post: true }
    m["https://example.org/sent"] = { url: "https://example.org/sent", title: "Sent", summary: "", image: String(Qt.resolvedUrl("page.png")) }; return m }
  property var attFiles: ({ "1": Qt.resolvedUrl("face.png"), "2": Qt.resolvedUrl("page.png"), "3": Qt.resolvedUrl("tall.png") })
  property bool previewsOn: true
  property string timeFormat: "HH:mm"
  function requestPreview(u) {}
  readonly property string slow: "https://example.org/slow"
  function openLink(u) {}
  function openMessageMenu(m, l) {}
  @FUNCTIONS@
  component TapbackPill: Item { property bool mine; property var tapbacks; property Item row }
  Item { id: flick; property bool stick: true; property real contentY: 0 }
  Item { id: convGlide; function shift(d) {} }
  readonly property string post: "https://x.com/avabrooks/status/2134000000000000001"
  readonly property var card: ({ url: post, title: "Ava Brooks (@avabrooks)\\n110 likes · 6 replies", summary: "What a view.", image_id: "1", icon: true, post: true })
  property var messages: [
    { text: post + "?s=42", from_me: true, link: card },
    { text: post, from_me: false, link: { url: post, title: "Ava Brooks (@avabrooks)", summary: "With a picture.", image_id: "2", icon_id: "1", post: true } },
    { text: "https://example.com/a", from_me: false, link: { url: "https://example.com/a", title: "A page", summary: "About it.", image_id: "1", icon: true } },
    { text: "look " + post, from_me: true, link: card },
    { text: "no link here", from_me: true },
    { text: "", from_me: true, groupEnd: true, attachments: [{ id: "1", mime: "image/png" }, { id: "2", mime: "image/png" }] },
    { text: "words", from_me: true, groupEnd: true, attachments: [{ id: "1", mime: "image/png" }] },
    { text: "", from_me: true, groupEnd: true, attachments: [{ id: "1", mime: "image/png", sticker: {} }] },
    { text: "", from_me: true, groupEnd: true, retracted: true },
    { text: post, from_me: false, groupEnd: true, link: card },
    { text: "wait " + slow, from_me: true, cut: { text: "wait", html: "wait" } },
    { text: slow, from_me: true },
    { text: "theirs https://example.org/t", from_me: false },
    { text: post + " and " + bare, from_me: true },
    { text: "https://example.org/sent", from_me: true, link: { url: "https://example.org/sent/", title: "Sent", summary: "", image_id: "9" } },
    { text: bare + " and " + bare, from_me: true },
    { text: "https://example.com/tall", from_me: true, link: { url: "https://example.com/tall", title: "Tall", summary: "", image_id: "3" } },
    { text: "https://example.com/wide", from_me: true, link: { url: "https://example.com/wide", title: "Wide", summary: "", image_id: "2" } },
    { text: "neat " + bare, from_me: true }
  ]
  ColumnLayout {
    id: content
    width: parent.width - 20; x: 10; spacing: 10
    Repeater {
      id: list
      model: root.messages
      ColumnLayout {
        id: bubbleRow
        required property var modelData
        readonly property bool mine: modelData.from_me
        readonly property var shownTapbacks: []
        readonly property real gutter: 0
        readonly property real lane: content.width
        QtObject { id: bubble; property bool jumbo: false }
        @RULE@
        readonly property alias card: linkRow
        readonly property alias words: textBubbleRow
        readonly property var said: @WORDS@
        Layout.fillWidth: true
        RowLayout { @ROW@ }
        Item { id: textBubbleRow; implicitHeight: 4; @SHOWN@ }
      }
    }
  }
  TestCase {
    name: "LinkCard"
    when: windowShown
    function find(item, test) {
      if (test(item)) return item
      for (var i = 0; i < item.children.length; i++) { var hit = find(item.children[i], test); if (hit) return hit }
      return null
    }
    function icon(n) { return find(list.itemAt(n).card, function (i) { return i.objectName === "blipLinkIcon" }) }
    function wide(n) { return find(list.itemAt(n).card, function (i) { return i.sourceSize !== undefined && i.objectName !== "blipLinkIcon" }) }
    function line(n, words) { return find(list.itemAt(n).card, function (i) { return i.visible && String(i.text || "").indexOf(words) === 0 }) }
    function place(item) { return item.mapToItem(root, 0, 0).y }
    function initTestCase() {
      tryVerify(function () { return icon(0).visible && wide(1).visible && icon(2).visible }, 5000)
      wait(50)
    }
    function test_a_post_is_its_words_then_who_wrote_it() {
      compare(icon(0).width, 36); compare(icon(0).height, 36)
      verify(!wide(0).visible)
      verify(place(line(0, "What a view")) < place(line(0, "Ava Brooks")))
      verify(place(line(0, "Ava Brooks")) < place(line(0, "x.com")))
      verify(line(0, "Ava Brooks").mapToItem(root, 0, 0).x >= icon(0).mapToItem(root, 36, 0).x)
      verify(list.itemAt(0).card.height < 140)
    }
    function test_a_post_blip_read_itself_is_drawn_the_same_way() {
      var last = list.count - 1
      verify(list.itemAt(last).card.visible)
      verify(place(line(last, "Snow today")) < place(line(last, "Ava Brooks")))
      verify(list.itemAt(last).words.visible, "its message says more than the link")
    }
    function strip(n) { return find(list.itemAt(n).card, function (i) { return i.fill !== undefined && i.ink !== undefined }) }
    function test_the_strip_has_the_pictures_colour_and_a_post_x_s_own() {
      tryVerify(function () { return strip(17).tint !== null && strip(16).tint !== null })
      verify(Math.abs(strip(17).fill.g * 255 - 114) <= 3, String(strip(17).fill))   // 90,140,120 a step darker
      verify(String(strip(17).fill) !== String(root.mineFill), "a sent card is not a blue bubble")
      compare(String(strip(16).ink), "#050505")                                      // a light picture, dark words
      compare(String(strip(1).fill), "#003450"); compare(String(strip(0).fill), "#003450")
      compare(String(strip(list.count - 1).fill), "#003450")
      root.darkTheme = false
      compare(String(strip(1).fill), "#eff9ff"); compare(String(strip(1).ink), "#050505")
      root.darkTheme = true
      compare(String(strip(12).fill), String(root.theirsFill))
    }
    function test_a_tall_picture_fills_a_narrower_card() {
      tryVerify(function () { return wide(16).visible && wide(17).visible })
      wait(30)
      var tall = wide(16), card = strip(16)
      compare(tall.width, card.width)
      verify(Math.abs(tall.height - tall.width * 1.75) <= 1, tall.width + "x" + tall.height)
      verify(card.width < strip(17).width * 0.8)
      compare(strip(1).width, strip(17).width)
    }
    function test_a_post_with_a_picture_says_its_words_beside_its_icon() {
      verify(icon(1).visible); compare(icon(1).width, 36)
      verify(place(wide(1)) < place(line(1, "With a picture")))
      verify(place(line(1, "With a picture")) < place(line(1, "Ava Brooks")))
      verify(!icon(17).visible, "an ordinary page's icon is not shown beside its picture")
    }
    function test_a_picture_of_the_page_stays_wide() {
      verify(wide(1).width > 200)
      verify(line(1, "Ava Brooks") !== null)
    }
    function test_an_icon_on_any_other_page_is_small_too() {
      compare(icon(2).width, 36)
      verify(place(line(2, "A page")) < place(line(2, "example.com")))
      compare(line(2, "About it"), null)   // the title and the site, as in Messages
    }
    function test_a_link_you_sent_is_a_card_from_the_start() {
      var it = list.itemAt(10)
      verify(it.card.visible); compare(it.said.text, "wait")
      verify(line(10, "example.org") !== null)
      verify(!list.itemAt(11).words.visible, "only the link: only its card")
      verify(!list.itemAt(12).card.visible, "somebody else's waits for its page")
      var before = root.linkCards, m = Object.assign({}, before)
      m[root.slow] = null
      root.linkCards = m                       // no card to be had
      verify(!it.card.visible); compare(it.said.text, "wait " + root.slow)
      verify(list.itemAt(11).words.visible)
      root.linkCards = before
      verify(it.card.visible)
      root.previewsOn = false
      verify(!it.card.visible); compare(it.said.text, "wait " + root.slow)
      root.previewsOn = true
    }
    function test_the_first_bubble_of_a_send_has_no_address_in_it() {
      // drawn before anything is read back: the words must be what thread.ts will say
      var cuts = @CUTS@
      for (var i = 0; i < cuts.length; i++) {
        var b = root.appendPendingBubble([], cuts[i][0], "2026-12-23T19:00:00Z", "1", null)[0]
        compare(b.cut ? b.cut.text : null, cuts[i][1], cuts[i][0])
        compare(b.text, cuts[i][0].trim())
      }
      var kept = root.messages
      root.messages = root.appendPendingBubble([], "wait " + root.slow, "2026-12-23T19:00:00Z", "1", null)
      verify(list.itemAt(0).card.visible)
      compare(list.itemAt(0).said.text, "wait")
      root.messages = kept
      tryVerify(function () { return icon(0).visible && wide(1).visible && icon(2).visible }, 5000)
    }
    function test_several_links_have_no_card() {
      verify(!list.itemAt(13).card.visible); verify(list.itemAt(13).words.visible)
      verify(!list.itemAt(15).card.visible); verify(list.itemAt(15).words.visible)
      compare(root.allUrls(bare + " and " + bare), [bare])  // one choice in the share sheet
    }
    function test_the_picture_stays_until_apples_is_here() {
      tryVerify(function () { return wide(14).visible })
    }
    function test_only_a_link_is_only_its_card() {
      verify(!list.itemAt(0).words.visible, "the link sent with ?s=42")
      verify(!list.itemAt(2).words.visible, "the same link")
      verify(list.itemAt(3).words.visible, "words beside the link")
      verify(list.itemAt(4).words.visible, "no link at all")
    }
    function test_the_lowest_piece_has_the_tail() {
      var on = []
      for (var i = 0; i < list.count; i++) on.push(list.itemAt(i).tailOn)
      compare(on, ["", "", "", "", "", "file", "text", "", "", "card", "", "", "", "", "", "", "", "", ""])
      var tail = function (n) { return find(list.itemAt(n).card, function (i) { return i.objectName === "blipCardTail" }) }
      verify(tail(0) === null, "in the middle of a run")
      verify(tail(9) !== null && !tail(9).mine)
      compare(tail(9).height, tail(9).parent.parent.height)
    }
    function test_z_picture() {
      if ("@SHOT@" !== "") grabImage(root).save("@SHOT@")
    }
  }
}
'''
names = ('firstUrl', 'onlyUrl', 'allUrls', 'linkHost', 'stampMs', 'localDay', 'appendPendingBubble')
qml = (qml.replace('@FUNCTIONS@', '\n  '.join(function(n) for n in names)).replace('@ROW@', row)
          .replace('@SHOWN@', shown).replace('@RULE@', rule).replace('@WORDS@', words).replace('@CUTS@', CUTS).replace('@SHOT@', os.environ.get('BLIP_SHOT', '')))

PNG = {  # one flat square and one flat landscape picture
    'face.png': (120, 120, (200, 120, 90)),
    'page.png': (320, 160, (90, 140, 120)),
    'tall.png': (160, 280, (240, 236, 228)),
}


def png(width, height, colour):
    import struct
    import zlib
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    rows = b''.join(b'\0' + bytes(colour) * width for _ in range(height))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))


runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory() as tmp:
    for name, spec in PNG.items():
        (Path(tmp) / name).write_bytes(png(*spec))
    shutil.copy2(repo / 'BubbleShape.qml', tmp)
    shutil.copy2(repo / 'MessageActions.mjs', tmp)
    shutil.copy2(repo / 'CardTints.qml', tmp)
    shutil.copy2(repo / 'CardColor.mjs', tmp)
    (Path(tmp) / 'tst_link_card.qml').write_text(qml)
    result = subprocess.run([runner, '-input', tmp], env={**os.environ, 'QT_QPA_PLATFORM': 'offscreen'})
raise SystemExit(result.returncode)
