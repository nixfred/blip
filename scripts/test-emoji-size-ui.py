#!/usr/bin/env python3
"""Run the shipping message bubble against synthetic messages and check the emoji sizes.

The bubble Rectangle, its TextEdit, the tapback pill and richMessageHtml are the real source cut out of
BlipView.qml; EmojiText.mjs and Stickers.mjs are the real files. Only theme tokens, the host's actions and
the sticker layer (no message here carries one) are stubbed. What is checked: a message of one to three emoji is drawn large and without a
bubble, emoji among words are larger than the words without making the line taller, and a message without
emoji still takes the plain-text path. And where the tapback pill is: off the corner opposite the tail, over the
bubble by a corner's worth and clear of the words, and inside the row however many tapbacks it holds.
"""
from pathlib import Path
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

bubble = block('                  Rectangle {\n                    id: bubble').replace('Style.', 'style.')
pill = block('  component TapbackPill: Rectangle').replace('Style.', 'style.').replace('Commons.Color.background', '"#2e3440"')
qml = '''import QtQuick
import QtQuick.Layouts
import QtTest
import "EmojiText.mjs" as EmojiText
import "Stickers.mjs" as Stickers
import "."
Item {
  id: root
  property bool editOpen: false; property bool editHasKeys: false; property var editing: null; property string editWords: ""; property int editCaret: -1
  width: 560; height: 900
  Rectangle { anchors.fill: parent; color: "#101418" }
  QtObject { id: style; function space(n) { return n } }
  property color mineFill: "#0a84ff"
  property color theirsFill: "#33ffffff"
  property color mineText: "#ffffff"
  property color theirsText: "#eeeeee"
  property color dim: "#aaaaaa"
  property string fontFamily: "sans-serif"
  property int fontBody: 12
  property int fontBodySmall: 11
  property int fontCaption: 10
  property int fontEmoji: 18
  property int fontEmojiJumbo: 54
  property bool bubbleFocused: false
  property bool surfaceOpen: true
  property var attFiles: ({})
  property var attMetrics: ({})
  property string fetchingId: ""
  property var fetchQueue: []
  property var opened: []
  function copyText(t) {}
  function openLink(u) { opened = opened.concat([u]) }
  function openMessageMenu(m, l) {}
  function activateSticker(a) {}
  function openAttachmentMenu(m, a) {}
  function tapbackRow(list) {@TAPBACKROW@}
  function richMessageHtml(html, linkColor) {@RICH@}
  function pillEntered(pill) {} function pillLeft(pill) {} function pillPressed(pill) {}   // (test-tapback-people-ui.py)
  function tapbackNames(list) { return "" }
  component TapbackPill: Rectangle {@PILL@}
  Item { id: composeField }
  Item { id: flick; property real contentY: 0; anchors.fill: parent }
  property var messages: [
    { text: "haha, ok", from_me: true },
    { text: "🥹", from_me: true },
    { text: "🥹😂🎉", from_me: false, tapbacks: [{ emoji: "❤️" }] },
    { text: "🥹😂🎉👍", from_me: true },
    { text: "😥 face", from_me: false },
    { text: "a   b 😀\\n  c", from_me: true },
    { text: "see 😀 https://example.com", from_me: false,
      html: 'see 😀 <a href="https://example.com">https://example.com</a>' },
    { text: "<img src=x> & 😀", from_me: true },
    { text: "see https://example.com", from_me: true, html: 'see <a href="https://example.com">https://example.com</a>' },
    { text: "😥 face", from_me: false, plainTwin: true },
    { text: "sounds good to me", from_me: true, tapbacks: [{ emoji: "👍" }] },
    { text: "thanks!", from_me: false, tapbacks: [{ emoji: "❤️" }] },
    { text: "a message long enough to be as wide as a bubble gets, and then to go on to a second line of it", from_me: false,
      tapbacks: [{ emoji: "❤️" }, { emoji: "👍" }, { emoji: "😂" }, { emoji: "‼️" }, { emoji: "🎉" }, { emoji: "🔥" }] },
    { text: "a message long enough to be as wide as a bubble gets, and then to go on to a second line of it", from_me: true,
      tapbacks: [{ emoji: "❤️" }, { emoji: "👍" }, { emoji: "😂" }, { emoji: "‼️" }, { emoji: "🎉" }, { emoji: "🔥" }] },
    { text: "the last of a run", from_me: true, groupEnd: true },
    { text: "and of theirs", from_me: false, groupEnd: true },
    { text: "🎉", from_me: false, groupEnd: true }
  ]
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
          readonly property real lane: content.width
          readonly property var words: modelData
          readonly property bool tailed: modelData.groupEnd === true && !bubble.jumbo
          readonly property string tailOn: tailed ? "text" : ""
          property alias bubbleItem: bubble
          property alias textItem: bubbleText
          width: content.width
          RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: bubbleRow.shownTapbacks.length > 0 ? 24 : 0   // room for the pill, in the picture
            spacing: 0
            Item { Layout.fillWidth: true; visible: bubbleRow.mine }
            Rectangle {@BUBBLE@}
            Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
          }
        }
      }
    }
  }
  // the same words at the bubble's own size, to measure against
  TextEdit { id: plainTwin; text: "😥 face"; textFormat: TextEdit.PlainText; font.family: root.fontFamily; font.pixelSize: root.fontBody; visible: false }
  // Glyph advances differ across fallback fonts. Compare the actual run at
  // the intended size, and measure line height using the same glyph as row 4.
  TextEdit { id: jumboTwin; text: "🥹😂🎉"; textFormat: TextEdit.PlainText; font.family: root.fontFamily; font.pixelSize: root.fontEmojiJumbo; visible: false }
  TextEdit { id: emojiTwin; text: "😥"; textFormat: TextEdit.PlainText; font.family: root.fontFamily; font.pixelSize: root.fontEmoji; visible: false }
  TestCase {
    name: "EmojiSize"
    when: windowShown
    function row(i) { return rows.itemAt(i) }
    function pillOf(i) {
      var kids = row(i).bubbleItem.children
      for (var k = 0; k < kids.length; k++) if (kids[k].tapbacks !== undefined) return kids[k]
      return null
    }
    function test_words_keep_the_plain_path() {
      var r = row(0)
      verify(!r.bubbleItem.jumbo)
      compare(r.textItem.textFormat, TextEdit.PlainText)
      compare(r.textItem.text, "haha, ok")
      compare(r.textItem.font.pixelSize, root.fontBody)
      verify(Qt.colorEqual(r.bubbleItem.color, root.mineFill))
    }
    function test_one_emoji_is_large_and_has_no_bubble() {
      var r = row(1)
      verify(r.bubbleItem.jumbo)
      compare(r.textItem.textFormat, TextEdit.PlainText)
      compare(r.textItem.font.pixelSize, root.fontEmojiJumbo)
      compare(r.bubbleItem.color.a, 0)
      tryVerify(function() { return r.bubbleItem.height >= root.fontEmojiJumbo })
      // mine: against the right edge, as a bubble would be
      tryVerify(function() { return Math.abs(r.bubbleItem.mapToItem(content, r.bubbleItem.width, 0).x - content.width) < 1 })
    }
    function test_three_emoji_are_large_and_keep_their_tapback() {
      var three = row(2)
      verify(three.bubbleItem.jumbo)
      compare(three.bubbleItem.color.a, 0)
      compare(three.textItem.font.pixelSize, root.fontEmojiJumbo)
      compare(three.textItem.text, jumboTwin.text)
      fuzzyCompare(three.textItem.contentWidth, jumboTwin.contentWidth, 1)
      compare(three.bubbleItem.mapToItem(content, 0, 0).x, 0)
      var pill = pillOf(2)
      verify(pill !== null && pill.visible)
      var words = null
      for (var c = 0; c < pill.children.length; c++) if (pill.children[c].text !== undefined) words = pill.children[c]
      compare(words.font.pixelSize, root.fontEmoji)
    }
    function test_four_emoji_are_an_ordinary_bubble() {
      var r = row(3)
      verify(!r.bubbleItem.jumbo)
      verify(Qt.colorEqual(r.bubbleItem.color, root.mineFill))
      compare(r.textItem.font.pixelSize, root.fontBody)
      compare(r.textItem.textFormat, TextEdit.RichText)
      compare(r.textItem.getText(0, r.textItem.length), "🥹😂🎉👍")
      verify(r.bubbleItem.height < root.fontEmojiJumbo)
    }
    function test_an_emoji_among_words_is_larger_than_the_words() {
      var r = row(4)
      compare(r.textItem.textFormat, TextEdit.RichText)
      compare(r.textItem.getText(0, r.textItem.length), "😥 face")
      verify(r.textItem.contentWidth > plainTwin.contentWidth + 2)
      // A font's pixel size excludes its line spacing. Allow only the extra
      // height required by this glyph at the larger size, plus rounding.
      var grown = Math.max(0, emojiTwin.contentHeight - plainTwin.contentHeight) + 1
      verify(r.textItem.contentHeight - plainTwin.contentHeight <= grown)
      verify(r.bubbleItem.height - row(0).bubbleItem.height <= grown)
      verify(Qt.colorEqual(r.bubbleItem.color, root.theirsFill))
    }
    function test_spaces_and_lines_survive_the_rich_path() {
      var t = row(5).textItem
      compare(t.textFormat, TextEdit.RichText)
      compare(t.lineCount, 2)
      compare(t.getText(0, t.length).replace(/[\\u2028\\u2029]/g, "\\n"), "a   b 😀\\n  c")
    }
    function test_a_link_stays_a_link() {
      var t = row(6).textItem
      compare(t.textFormat, TextEdit.RichText)
      compare(t.getText(0, t.length), "see 😀 https://example.com")
      var at = t.positionToRectangle(t.length - 4)
      compare(t.linkAt(at.x + 1, at.y + at.height / 2), "https://example.com")
      compare(t.linkAt(2, at.y + at.height / 2), "")
      // a linked message without emoji is exactly what it was
      var plainLink = row(8).textItem
      compare(plainLink.emojiHtml, "")
      compare(plainLink.textFormat, TextEdit.RichText)
      compare(plainLink.getText(0, plainLink.length), "see https://example.com")
    }
    function test_markup_in_a_message_is_shown_not_obeyed() {
      var t = row(7).textItem
      compare(t.textFormat, TextEdit.RichText)
      compare(t.getText(0, t.length), "<img src=x> & 😀")
    }
    // A pill is a rectangle with round ends: is this point of the bubble outside it?
    function clearOfPill(pill, bubbleItem, x, y) {
      var at = pill.mapToItem(bubbleItem, 0, 0), r = pill.height / 2
      var cx = Math.max(at.x + r, Math.min(x, at.x + pill.width - r))
      return Math.hypot(x - cx, y - (at.y + r)) >= r
    }
    function test_a_tapback_hangs_off_the_corner_and_clear_of_the_words() {
      var sent = row(10), got = row(11), a = pillOf(10), b = pillOf(11)
      verify(a !== null && a.visible && b !== null && b.visible)
      tryVerify(function() { return sent.bubbleItem.width > 0 && got.bubbleItem.width > 0 })
      // mine: off the left corner, over the bubble by a corner's worth
      var at = a.mapToItem(sent.bubbleItem, 0, 0)
      compare(at.x + a.width, a.overX)
      compare(at.y + a.height, a.overY)
      // about half of it is outside the bubble across, as in Messages, and most of it up
      verify(a.overX < a.width * 0.65, "across: " + a.overX + " of " + a.width)
      verify(a.overY * 2 < a.height, "down: " + a.overY + " of " + a.height)
      // and the words' corner is outside it
      var words = sent.textItem.mapToItem(sent.bubbleItem, 0, 0)
      verify(clearOfPill(a, sent.bubbleItem, words.x, words.y), "the words begin outside the pill")
      // it stands no further over the bubble than the room the rows leave
      compare(-at.y, a.rise)
      // theirs: the same, off the right corner
      at = b.mapToItem(got.bubbleItem, 0, 0)
      compare(at.x, got.bubbleItem.width - b.overX)
      compare(at.y + b.height, b.overY)
      words = got.textItem.mapToItem(got.bubbleItem, 0, 0)
      verify(clearOfPill(b, got.bubbleItem, words.x + got.textItem.contentWidth, words.y), "the words end outside the pill")
      compare(b.rise, a.rise)
    }
    function test_a_pill_of_many_tapbacks_stays_in_the_row_and_over_the_words() {
      var got = row(12), sent = row(13), p = pillOf(12), q = pillOf(13)
      tryVerify(function() { return got.textItem.lineCount > 1 && sent.textItem.lineCount > 1 })
      verify(p.width > p.reach + p.overX, "wide enough to need the limit: " + p.width)
      // their bubble at its full width: the pill reaches out beside it by `reach` and no further, inside the row
      var edge = got.bubbleItem.mapToItem(content, got.bubbleItem.width, 0).x
      var right = p.mapToItem(content, p.width, 0).x
      compare(right - edge, p.reach)
      verify(right <= content.width, "inside the row: " + right + " of " + content.width)
      // mine: the same on the other side
      edge = sent.bubbleItem.mapToItem(content, 0, 0).x
      var left = q.mapToItem(content, 0, 0).x
      compare(edge - left, q.reach)
      verify(left >= 0, "inside the row: " + left)
      // the rest of it lies along the bubble's top, and ends above the first line of words
      verify(p.over > p.overX && q.over > q.overX)
      var bottom = p.mapToItem(got.bubbleItem, 0, 0).y + p.height
      compare(bottom, p.overY)
      verify(bottom <= got.textItem.mapToItem(got.bubbleItem, 0, 0).y, "above the words: " + bottom)
      bottom = q.mapToItem(sent.bubbleItem, 0, 0).y + q.height
      verify(bottom <= sent.textItem.mapToItem(sent.bubbleItem, 0, 0).y, "above the words: " + bottom)
      // and it stands as far over the bubble as any other pill, which is the room the rows leave
      compare(p.rise, pillOf(11).rise)
    }
    function tailOf(n) {
      var kids = row(n).bubbleItem.children
      for (var i = 0; i < kids.length; i++) if (kids[i].item && kids[i].item.objectName === "blipBubbleTail") return kids[i].item
      return null
    }
    function test_the_last_bubble_of_a_run_is_one_outline_with_its_tail() {
      compare(tailOf(10), null)                         // not the last: a plain bubble
      verify(row(10).bubbleItem.color.a > 0)
      for (var n = 14; n <= 15; n++) {
        var tail = tailOf(n), b = row(n).bubbleItem
        verify(tail !== null)
        compare(b.color.a, 0)                           // nothing under it to show through twice
        compare(tail.width, b.width); compare(tail.height, b.height)
        compare(tail.mine, n === 14)
        verify(Qt.colorEqual(tail.color, b.fill))
        // turned to the writer's side
        var tip = tail.mapToItem(b, tail.width, 0).x
        fuzzyCompare(tip, n === 14 ? b.width : 0, 0.5)
      }
      compare(tailOf(16), null)                         // an emoji alone has no bubble, so no tail
    }
    function dotsOf(pill) {
      var out = []
      for (var i = 0; i < pill.children.length; i++) if (pill.children[i].objectName === "blipTapbackDot") out.push(pill.children[i])
      return out
    }
    function test_one_tapback_is_a_circle_with_two_dots_going_down_and_out() {
      for (var n = 10; n <= 11; n++) {
        var p = pillOf(n), dots = dotsOf(p), out = n === 10 ? -1 : 1
        compare(dots.length, 2)
        fuzzyCompare(p.width, p.height, 3, "a circle: " + p.width + "x" + p.height)
        var middle = Qt.point(p.width / 2, p.height / 2), a = dots[0], b = dots[1]
        verify(a.width > b.width, "the nearer is the larger")
        var ax = (a.x + a.width / 2 - middle.x) * out, bx = (b.x + b.width / 2 - middle.x) * out
        verify(ax > 0 && bx > ax, "each further out, away from the bubble")
        verify(b.y + b.height / 2 > a.y + a.height / 2 && a.y + a.height / 2 > middle.y, "and further down")
        verify(Math.hypot(ax, a.y + a.height / 2 - middle.y) < p.height / 2 + a.width / 2, "the first touches the pill")
        // neither lies on the words
        var words = row(n).textItem.mapToItem(p, 0, 0), wide = row(n).textItem.contentWidth
        for (var d = 0; d < 2; d++) verify(out > 0 ? dots[d].x >= words.x + wide - 1 : dots[d].x + dots[d].width <= words.x + 1, "clear of the words")
      }
    }
    function test_zz_picture() {
      var img = grabImage(root)
      img.save("/tmp/blip-emoji-size.png")
    }
  }
}
'''
qml = qml.replace('@TAPBACKROW@', block('function tapbackRow(')).replace('@RICH@', block('function richMessageHtml('))
qml = qml.replace('@PILL@', pill).replace('@BUBBLE@', bubble)
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-emoji-size-') as folder:
    for name in ['EmojiText.mjs', 'Stickers.mjs', 'BubbleShape.qml', 'EditBubble.qml']:
        shutil.copy2(repo / name, Path(folder) / name)
    Path(folder, 'StickerLayer.qml').write_text("""import QtQuick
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
""")
    Path(folder, 'tst_emoji_size.qml').write_text(qml)
    result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], env={**os.environ, 'QT_QPA_PLATFORM':'offscreen', 'QT_QPA_PLATFORMTHEME':'generic'})
    raise SystemExit(result.returncode)
