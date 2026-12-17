#!/usr/bin/env python3
"""Run the shipping message bubble against synthetic messages and check the emoji sizes.

The bubble Rectangle, its TextEdit, the tapback pill and richMessageHtml are the real source cut out of
BlipView.qml; EmojiText.mjs and Stickers.mjs are the real files. Only theme tokens, the host's actions and
the sticker layer (no message here carries one) are stubbed. What is checked: a message of one to three emoji is drawn large and without a
bubble, emoji among words are larger than the words without making the line taller, and a message without
emoji still takes the plain-text path.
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
pill = block('  component TapbackPill: Rectangle').replace('Style.', 'style.')
qml = '''import QtQuick
import QtQuick.Layouts
import QtTest
import "EmojiText.mjs" as EmojiText
import "Stickers.mjs" as Stickers
import "."
Item {
  id: root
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
    { text: "😥 face", from_me: false, plainTwin: true }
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
      compare(pill.children[0].font.pixelSize, root.fontEmoji)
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
    for name in ['EmojiText.mjs', 'Stickers.mjs']:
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
