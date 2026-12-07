#!/usr/bin/env python3
"""Run the actual composer and emoji-popup wiring against a fake send counter.

Covers both ways into the popup: the smiley button, and a `:name` typed in the draft.

Only theme tokens, the external spelling worker, and host actions are stubbed; the TextArea, shipping picker,
insert/close handlers and full composer key handler are the real source.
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

composer = block('              ComposerInput {')
# Theme math does not change the editor's behavior; no Omarchy shell is loaded.
composer = composer.replace('Style.', 'style.').replace('Border.', 'borderStyle.')
popup = block('  Popup {\n    id: emojiPopup')
popup = popup.replace('Style.', 'style.').replace('appearance.background', '"#202126"')
qml = '''import QtQuick
import QtQuick.Controls
import QtTest
import "."
Item {
  id: root
  width: 740; height: 540
  property color foreground: "white"
  property color dim: "#aaaaaa"
  property color urgent: "#ff4444"
  property color mineFill: "#0a84ff"
  property color accent: "#0a84ff"
  property string fontFamily: "sans-serif"
  property int fontBodySmall: 13
  property int fontCaption: 11
  property bool online: true
  property bool inThread: true
  property bool splitView: true
  property var active: ({chat:"synthetic"})
  property var drafts: ({})
  property int attachCount: 0
  property string shareUrl: ""
  property int bubbleCursor: -1
  property int sends: 0
  property int backs: 0
  function send() { sends++ }
  function isSendable(t) { return true }
  function commitPeek() {}
  function shareKey(key) { return false }
  function selectedBubble() { return null }
  function back() { backs++ }
  function openEmojiPicker() { @OPEN@ }
  function insertComposerEmoji(emoji) { @INSERT@ }
  property bool emojiSuggesting: false
  readonly property bool emojiSuggestWanted: root.inThread && composeField.shortcode !== null
  onEmojiSuggestWantedChanged: { @WANTED@ }
  QtObject {
    id: style
    function space(n) { return n }
    function selectionFillFor(a,b) { return b }
  }
  QtObject { id: borderStyle; function controlSpec(a,b,c) { return {} } }
  Item {
    id: composeSlot
    anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
    anchors.leftMargin: 120; anchors.rightMargin: 90; anchors.bottomMargin: 14
    height: 46
    Flickable {
      id: composeFlick
      anchors.fill: parent
      function showCaret() {}
      ComposerInput { @COMPOSER@ }
    }
  }
  Popup { @POPUP@ }
  Item { id: elsewhere; objectName: "elsewhere" }
  TestCase {
    name: "ComposerEmoji"
    when: windowShown
    function init() {
      emojiPopup.close()
      composeField.text = "A draft stays here"
      composeField.cursorPosition = composeField.length
      composeField.forceActiveFocus()
      root.sends = 0
      root.backs = 0
    }
    function type(keys) { for (var i = 0; i < keys.length; i++) keyClick(keys[i]) }
    /** An empty draft with `keys` typed into it. */
    function draft(keys) {
      composeField.text = ""
      type(keys)
    }
    function shownCode() { return findChild(emojiPicker, "emojiSuggestionCode").text }
    function chooseRocketByKeyboard() {
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      var search = findChild(emojiPicker, "reactionEmojiSearch")
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      search.text = "rocket"
      tryCompare(grid, "count", 1)
      grabImage(root).save("/tmp/blip-composer-emoji.png")
      search.forceActiveFocus()
      keyClick(Qt.Key_Return)
      tryCompare(emojiPopup, "visible", false)
    }
    function test_selected_text_is_replaced_and_enter_never_sends() {
      composeField.select(2,7)
      chooseRocketByKeyboard()
      compare(composeField.text, "A 🚀 stays here")
      compare(composeField.cursorPosition, 4)
      compare(root.sends, 0)
      verify(composeField.activeFocus)
    }
    function test_inserts_at_cursor_and_keeps_both_sides() {
      composeField.cursorPosition = 2
      chooseRocketByKeyboard()
      compare(composeField.text, "A 🚀draft stays here")
      compare(root.sends, 0)
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
    }
    function test_escape_retains_draft_and_restores_editor_focus() {
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      var search = findChild(emojiPicker, "reactionEmojiSearch")
      search.forceActiveFocus()
      keyClick(Qt.Key_Escape)
      tryCompare(emojiPopup, "visible", false)
      compare(composeField.text, "A draft stays here")
      verify(composeField.activeFocus)
      compare(root.sends, 0)
    }
    function test_typed_name_shows_matches_and_enter_picks_without_sending() {
      draft("on my way :s")
      compare(emojiPopup.visible, false)
      type("mi")
      tryCompare(emojiPopup, "visible", true)
      verify(root.emojiSuggesting)
      // the draft keeps the keyboard; the search field and category are away
      verify(composeField.activeFocus)
      compare(findChild(emojiPicker, "reactionEmojiSearch").visible, false)
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      verify(grid.count > 3)
      compare(grid.currentIndex, 0)
      compare(shownCode(), ":smile:")
      grabImage(root).save("/tmp/blip-composer-shortcode.png")
      keyClick(Qt.Key_Return)
      compare(composeField.text, "on my way 😄")
      compare(composeField.cursorPosition, composeField.length)
      compare(root.sends, 0)
      compare(emojiPopup.visible, false)
      compare(root.emojiSuggesting, false)
      verify(composeField.activeFocus)
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
    }
    function test_arrows_move_the_selection_and_tab_inserts() {
      draft(":smi")
      tryCompare(emojiPopup, "visible", true)
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      keyClick(Qt.Key_Right)
      compare(grid.currentIndex, 1)
      compare(shownCode(), ":smirk:")
      keyClick(Qt.Key_Down)
      compare(grid.currentIndex, 8)
      keyClick(Qt.Key_Up)
      keyClick(Qt.Key_Left)
      keyClick(Qt.Key_Left)
      compare(grid.currentIndex, 0)
      keyClick(Qt.Key_Right)
      // the arrows moved the selection, not the caret
      compare(composeField.cursorPosition, 4)
      keyClick(Qt.Key_Tab)
      compare(composeField.text, "😏")
      compare(root.sends, 0)
      compare(emojiPopup.visible, false)
    }
    function test_narrowing_the_name_narrows_the_matches() {
      draft(":sm")
      tryCompare(emojiPopup, "visible", true)
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      var wide = grid.count
      keyClick(Qt.Key_Right)
      type("ile")
      verify(grid.count < wide)
      // new matches start on the closest one again
      compare(grid.currentIndex, 0)
      compare(shownCode(), ":smile:")
      keyClick(Qt.Key_Backspace)
      keyClick(Qt.Key_Backspace)
      keyClick(Qt.Key_Backspace)
      keyClick(Qt.Key_Backspace)
      // one letter is not a search
      compare(composeField.text, ":s")
      compare(emojiPopup.visible, false)
    }
    function test_closing_colon_converts_an_exact_name() {
      draft("nice :tada")
      tryCompare(emojiPopup, "visible", true)
      type(":")
      compare(composeField.text, "nice 🎉")
      compare(composeField.cursorPosition, composeField.length)
      compare(emojiPopup.visible, false)
      compare(root.sends, 0)
      type(" :+1::fire:")
      compare(composeField.text, "nice 🎉 👍🔥")
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
    }
    function test_undo_brings_the_typed_name_back_and_keeps_it() {
      draft(":tada:")
      compare(composeField.text, "🎉")
      composeField.undo()
      if (composeField.text !== ":tada:") composeField.undo()
      compare(composeField.text, ":tada:")
      wait(50)
      compare(composeField.text, ":tada:")
    }
    function test_escape_puts_the_matches_away_and_keeps_the_text() {
      draft("see :smi")
      tryCompare(emojiPopup, "visible", true)
      keyClick(Qt.Key_Escape)
      compare(emojiPopup.visible, false)
      compare(composeField.text, "see :smi")
      // Esc closed the list, not the conversation
      compare(root.backs, 0)
      verify(composeField.activeFocus)
      // the same name stays quiet, so Enter sends what was typed
      type("le")
      compare(emojiPopup.visible, false)
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
      compare(composeField.text, "see :smile")
      // a new name is offered again, and Esc with no list still leaves
      type(" :fir")
      tryCompare(emojiPopup, "visible", true)
      keyClick(Qt.Key_Escape)
      keyClick(Qt.Key_Escape)
      compare(root.backs, 1)
    }
    function test_times_urls_and_unknown_names_are_plain_text() {
      var plain = ["see you at 10:30", "at :30", "https://example.com:8080", "ok :D", ":zzzzqq", "a :nosuchemoji:"]
      for (var i = 0; i < plain.length; i++) {
        draft(plain[i])
        compare(emojiPopup.visible, false)
        compare(composeField.text, plain[i])
        root.sends = 0
        keyClick(Qt.Key_Return)
        compare(root.sends, 1)
      }
    }
    function test_shift_enter_is_still_a_new_line() {
      draft(":smi")
      tryCompare(emojiPopup, "visible", true)
      keyClick(Qt.Key_Return, Qt.ShiftModifier)
      compare(composeField.text, ":smi\n")
      compare(emojiPopup.visible, false)
      compare(root.sends, 0)
    }
    function test_a_click_on_a_match_inserts_it_and_the_draft_keeps_the_keyboard() {
      draft("go :rocke")
      tryCompare(emojiPopup, "visible", true)
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      compare(grid.model[0].code, "rocket")
      var at = grid.mapToItem(root, grid.cellWidth / 2, grid.cellHeight / 2)
      mouseClick(root, at.x, at.y)
      compare(composeField.text, "go 🚀")
      compare(emojiPopup.visible, false)
      verify(composeField.activeFocus)
      type("!")
      compare(composeField.text, "go 🚀!")
      compare(root.sends, 0)
    }
    function test_a_click_elsewhere_puts_the_matches_away_like_escape() {
      draft(":smi")
      tryCompare(emojiPopup, "visible", true)
      mouseClick(root, 20, 20)
      tryCompare(emojiPopup, "visible", false)
      compare(composeField.text, ":smi")
      compare(root.emojiSuggesting, false)
      // the click did not move the keyboard, and the name stays quiet
      verify(composeField.activeFocus)
      type("le")
      compare(emojiPopup.visible, false)
    }
    function test_both_ways_in_open_above_the_draft_at_its_left_edge() {
      var corner = composeSlot.mapToItem(root, 0, 0)
      draft(":smi")
      tryCompare(emojiPopup, "visible", true)
      compare(emojiPopup.x, corner.x)
      verify(emojiPopup.y + emojiPopup.height <= corner.y)
      var suggestHeight = emojiPopup.height
      keyClick(Qt.Key_Escape)
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      compare(root.emojiSuggesting, false)
      compare(emojiPopup.x, corner.x)
      // the full picker has its search field back and is the taller of the two
      compare(findChild(emojiPicker, "reactionEmojiSearch").visible, true)
      tryVerify(function() { return emojiPopup.height > suggestHeight })
      verify(emojiPopup.y + emojiPopup.height <= corner.y)
      grabImage(root).save("/tmp/blip-composer-emoji-full.png")
      emojiPopup.close()
    }
    function test_a_restored_draft_or_paste_offers_nothing_until_a_key_is_typed() {
      // what openThread does with a saved draft
      composeField.text = "on my way :smi"
      composeField.cursorPosition = composeField.length
      wait(50)
      compare(emojiPopup.visible, false)
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
      type("l")
      tryCompare(emojiPopup, "visible", true)
      compare(shownCode(), ":smile:")
      keyClick(Qt.Key_Escape)
      // a saved draft one character longer than the one it replaces is still not a key
      composeField.text = "see you there :smi"
      composeField.text = "see you there! :smi"
      composeField.cursorPosition = composeField.length
      wait(50)
      compare(emojiPopup.visible, false)
      compare(composeField.shortcode, null)
    }
    function test_losing_the_keyboard_puts_the_matches_away_until_a_key_is_typed() {
      draft("hi :smi")
      tryCompare(emojiPopup, "visible", true)
      // the window lost the keyboard, or focus went to another field
      elsewhere.forceActiveFocus()
      tryCompare(emojiPopup, "visible", false)
      compare(root.emojiSuggesting, false)
      // nothing pulled the keyboard back, and the draft is as typed
      verify(elsewhere.activeFocus)
      compare(composeField.text, "hi :smi")
      composeField.forceActiveFocus()
      wait(50)
      compare(emojiPopup.visible, false)
      type("l")
      tryCompare(emojiPopup, "visible", true)
      compare(shownCode(), ":smile:")
      keyClick(Qt.Key_Escape)
    }
    function test_a_read_only_draft_offers_nothing() {
      root.online = false
      draft(":sm")
      compare(emojiPopup.visible, false)
      compare(composeField.shortcode, null)
      root.online = true
    }
    function test_button_toggles_closed_without_losing_focus() {
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", false)
      verify(composeField.activeFocus)
      compare(composeField.text, "A draft stays here")
      compare(root.sends, 0)
    }
  }
}
'''
qml = qml.replace('@OPEN@', block('function openEmojiPicker(')).replace('@INSERT@', block('function insertComposerEmoji('))
qml = qml.replace('@WANTED@', block('  onEmojiSuggestWantedChanged:'))
qml = qml.replace('@COMPOSER@', composer).replace('@POPUP@', popup)
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-composer-emoji-') as folder:
    for name in ['ComposerInput.qml', 'ComposerEmojiPicker.qml', 'EmojiPicker.mjs']:
        shutil.copy2(repo / name, Path(folder) / name)
    editor = (repo / 'ComposerInput.qml').read_text().replace('import Quickshell.Io\n', '')
    start = editor.index('  Process {')
    end = editor.index('  Canvas {', start)
    editor = editor[:start] + """  QtObject {
    id: checker
    property bool running: false
    property var command: []
    property bool stdinEnabled: false
    function write(text) {}
  }
""" + editor[end:]
    Path(folder, 'ComposerInput.qml').write_text(editor)
    Path(folder, 'tst_composer.qml').write_text(qml)
    result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], env={**os.environ, 'QT_QPA_PLATFORM':'offscreen', 'QT_QPA_PLATFORMTHEME':'generic'})
    raise SystemExit(result.returncode)
