#!/usr/bin/env python3
"""Run the actual composer and emoji-popup wiring against a fake send counter.

Covers both ways into the popup: the smiley button, and a `:name` typed in the draft. And the size of
emoji in the draft: larger than the words, through every kind of edit, with undo and redo left whole.
And the emoji used lately: they lead the picker and the matches, and every way in records a use.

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

def line(marker):
    """The whole source line a declaration is on, so the harness runs the view's own expression."""
    at = source.index(marker)
    return source[source.rindex('\n', 0, at) + 1:source.index('\n', at)]

composer = block('              ComposerInput {')
# Theme math does not change the editor's behavior; no Omarchy shell is loaded.
composer = composer.replace('Style.', 'style.').replace('Border.', 'borderStyle.')
popup = block('  Popup {\n    id: emojiPopup')
popup = popup.replace('Style.', 'style.').replace('appearance.background', '"#202126"')
qml = '''import QtQuick
import QtQuick.Controls
import QtTest
import "."
import "EmojiPicker.mjs" as EmojiPicker
import "Inbox.mjs" as Inbox
Item {
  id: root
  width: 740; height: 540
  property color foreground: "white"
  property color dim: "#aaaaaa"
  property color urgent: "#ff4444"
  property color mineFill: "#0a84ff"
  property color accent: "#0a84ff"
  property string fontFamily: "sans-serif"
  property int fontBody: 13
  property int fontBodySmall: 13
  property int fontEmoji: 19
  property int fontCaption: 11
  property bool online: true
  property bool inThread: true
  property bool splitView: true
  property var active: ({chat:"synthetic"})
  property var drafts: ({})
  property string restoredSendId: ""
  property int attachCount: 0
  property string shareUrl: ""
  property int bubbleCursor: -1
  property var bubbles: []
  function clearBubbleCursor() { bubbleCursor = -1 }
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
  property var hostWidget: null
@RECENTS@
  function noteEmojiUse(emoji) { @NOTE@ }
  QtObject { id: voiceRecorder; property bool active: false; property int stops: 0; function finish() { stops++; active = false } function cancel() { active = false } }
  property bool voiceOn: false
  property int recordings: 0
  function toggleRecording() { recordings++ }
  QtObject {
    id: fakeHost
    property var draftCache: ({})
    property var emojiRecents: []
    property int saves: 0
    function setEmojiRecents(list) { emojiRecents = list; saves++ }
  }
  property bool emojiSuggesting: false
  readonly property bool emojiSuggestWanted: root.inThread && composeField.shortcode !== null
  onEmojiSuggestWantedChanged: { @WANTED@ }
  QtObject {
    id: style
    readonly property var spacing: ({ controlPaddingX: 8, inputPaddingY: 4 })
    function space(n) { return n }
    function selectionFillFor(a,b) { return b }
  }
  QtObject {
    id: borderStyle
    function controlSpec(a,b,c) { return {} }
    function left(spec) { return 0 }
    function right(spec) { return 0 }
    function top(spec) { return 0 }
    function bottom(spec) { return 0 }
  }
  Item {
    id: composeSlot
    anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
    anchors.leftMargin: 120; anchors.rightMargin: 90; anchors.bottomMargin: 14
    height: 46
    property real inset: 7
    Flickable {
      id: composeFlick
      anchors.fill: parent
      function showCaret() {}
      ComposerInput { @COMPOSER@ }
    }
  }
  Popup { @POPUP@ }
  Item { id: elsewhere; objectName: "elsewhere" }
  TextMetrics { id: wordSized; font: composeField.font }
  TextMetrics { id: emojiSized; font: composeField.emojiFont }
  SignalSpy { id: sizingSpy; target: composeField; signalName: "sizingChanged" }
  TestCase {
    name: "ComposerEmoji"
    when: windowShown
    function init() {
      emojiPopup.close()
      root.hostWidget = null
      root.emojiRecentsLocal = []
      fakeHost.emojiRecents = []
      fakeHost.saves = 0
      findChild(emojiPicker, "reactionEmojiSearch").text = ""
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
    /** The draft, one mark per character: "B" emoji-sized, "p" the size of words, "/" a new line.
     *  Read off where each character is drawn, so nothing is selected to find out. */
    function sizes() {
      var t = composeField.text
      var out = ""
      for (var i = 0; i < t.length; ) {
        var c = t.charCodeAt(i)
        var j = c >= 0xd800 && c <= 0xdbff ? i + 2 : i + 1
        var ch = t.slice(i, j)
        if (ch === "\n") { out += "/"; i = j; continue }
        var w = composeField.positionToRectangle(j).x - composeField.positionToRectangle(i).x
        wordSized.text = ch
        emojiSized.text = ch
        var asWord = Math.abs(w - wordSized.advanceWidth)
        var asEmoji = Math.abs(w - emojiSized.advanceWidth)
        out += asWord < 0.8 && asWord < asEmoji ? "p" : asEmoji < 0.8 ? "B" : "?"
        i = j
      }
      return out
    }
    function sized(marks) { if (composeField.sizesEmoji) compare(sizes(), marks) }
    /** For a case that is about nothing else. Qt before 6.7 has no way to size part of a field. */
    function needsSizing() { if (!composeField.sizesEmoji) skip("emoji in the draft are sized from Qt 6.7 on (cursorSelection)") }
    function undoKey() { keyClick(Qt.Key_Z, Qt.ControlModifier) }
    function redoKey() { keyClick(Qt.Key_Z, Qt.ControlModifier | Qt.ShiftModifier) }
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
      draft("on my way ")
      compare(emojiPopup.visible, false)
      type(":smi")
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
      // one letter is a search too
      compare(composeField.text, ":s")
      compare(emojiPopup.visible, true)
      verify(grid.count > 20 && grid.count <= 70)
      compare(grid.currentIndex, 0)
      // back at the colon the list is everything again, and without the colon it is gone
      keyClick(Qt.Key_Backspace)
      compare(composeField.text, ":")
      compare(emojiPopup.visible, true)
      compare(grid.count, EmojiPicker.everyShortcode().length)
      compare(grid.currentIndex, 0)
      keyClick(Qt.Key_Backspace)
      compare(composeField.text, "")
      tryCompare(emojiPopup, "visible", false)
    }
    // ---- the colon alone ----
    function test_a_colon_alone_opens_every_emoji_with_the_first_one_chosen() {
      draft("hi ")
      compare(emojiPopup.visible, false)
      type(":")
      tryCompare(emojiPopup, "visible", true)
      verify(root.emojiSuggesting)
      verify(composeField.activeFocus)
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      compare(grid.count, EmojiPicker.EMOJI_GROUPS.length > 0 ? EmojiPicker.everyShortcode().length : -1)
      verify(grid.count > 3000)
      compare(grid.currentIndex, 0)
      compare(shownCode(), ":grinning:")
      // five rows of it show, as in the picker, and no search field: the draft is the search
      compare(grid.height, 220)
      compare(findChild(emojiPicker, "reactionEmojiSearch").visible, false)
      grabImage(root).save("/tmp/blip-composer-colon.png")
      keyClick(Qt.Key_Return)
      compare(composeField.text, "hi 😀")
      compare(root.sends, 0)
      compare(emojiPopup.visible, false)
      verify(composeField.activeFocus)
      compare(root.emojiRecents, [{ emoji: "😀", count: 1 }])
    }
    function test_the_arrows_walk_the_whole_list_and_tab_inserts() {
      draft(":")
      tryCompare(emojiPopup, "visible", true)
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      keyClick(Qt.Key_Right)
      keyClick(Qt.Key_Right)
      compare(grid.currentIndex, 2)
      keyClick(Qt.Key_Down)
      keyClick(Qt.Key_Down)
      compare(grid.currentIndex, 16)
      keyClick(Qt.Key_Up)
      keyClick(Qt.Key_Left)
      compare(grid.currentIndex, 8)
      // far down the list the chosen one is scrolled into view
      for (var i = 0; i < 12; i++) keyClick(Qt.Key_Down)
      compare(grid.currentIndex, 92)
      verify(grid.contentY > 0)
      var want = grid.model[92]
      compare(shownCode(), ":" + want.code + ":")
      // the caret stayed behind the colon the whole time
      compare(composeField.cursorPosition, 1)
      compare(composeField.text, ":")
      keyClick(Qt.Key_Tab)
      compare(composeField.text, want.emoji)
      compare(root.sends, 0)
      compare(emojiPopup.visible, false)
    }
    function test_the_colon_opens_on_the_emoji_used_lately() {
      root.noteEmojiUse("🚀"); root.noteEmojiUse("🎉"); root.noteEmojiUse("🚀"); root.noteEmojiUse("🦀")
      compare(root.emojiFirst, ["🚀", "🦀", "🎉"])
      draft("go ")
      type(":")
      tryCompare(emojiPopup, "visible", true)
      compare(gridEmoji(5), ["🚀", "🦀", "🎉", "😀", "😃"])
      compare(shownCode(), ":rocket:")
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      compare(grid.count, EmojiPicker.everyShortcode().length)        // each emoji once
      keyClick(Qt.Key_Right)
      compare(shownCode(), ":crab:")
      keyClick(Qt.Key_Return)
      compare(composeField.text, "go 🦀")
      compare(root.emojiRecents[0], { emoji: "🦀", count: 2 })
      compare(root.emojiFirst, ["🦀", "🚀", "🎉"])                     // two uses each now: the more recent first
      // a letter narrows it, the ones used lately still in front
      type(" :r")
      tryCompare(emojiPopup, "visible", true)
      compare(gridEmoji(1), ["🚀"])
      verify(grid.count <= 70)
      keyClick(Qt.Key_Escape)
    }
    function test_escape_on_the_colon_keeps_it_and_what_follows_stays_quiet() {
      draft("ok :")
      tryCompare(emojiPopup, "visible", true)
      keyClick(Qt.Key_Escape)
      compare(emojiPopup.visible, false)
      compare(composeField.text, "ok :")
      compare(root.backs, 0)
      verify(composeField.activeFocus)
      // the online flag flipping, or anything else that looks again, does not bring it back
      composeField.refreshShortcode()
      compare(emojiPopup.visible, false)
      type("D")
      compare(emojiPopup.visible, false)
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
      compare(composeField.text, "ok :D")
    }
    function test_an_emoticon_is_kept_by_escape_or_whatever_is_typed_next() {
      // one letter after the colon is a name now, so `:D` has matches under Enter
      draft("ok :D")
      tryCompare(emojiPopup, "visible", true)
      keyClick(Qt.Key_Escape)
      compare(emojiPopup.visible, false)
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
      compare(composeField.text, "ok :D")
      // a space, or the mouth of a smile, ends the name without choosing anything
      draft("ok :D ")
      compare(emojiPopup.visible, false)
      compare(composeField.text, "ok :D ")
      draft("so :")
      tryCompare(emojiPopup, "visible", true)
      type(")")
      tryCompare(emojiPopup, "visible", false)
      compare(composeField.text, "so :)")
      root.sends = 0
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
      compare(root.emojiRecents, [])
    }
    function test_a_colon_the_caret_only_passes_opens_nothing() {
      // deleted back to: `:)` loses its mouth
      draft("so :")
      tryCompare(emojiPopup, "visible", true)
      type(")")
      tryCompare(emojiPopup, "visible", false)
      keyClick(Qt.Key_Backspace)
      compare(composeField.text, "so :")
      wait(50)
      compare(emojiPopup.visible, false)
      keyClick(Qt.Key_Return)
      compare(root.sends, 1)
      // walked past with the arrows
      draft("a : b")
      tryCompare(emojiPopup, "visible", false)
      keyClick(Qt.Key_Left)
      keyClick(Qt.Key_Left)
      compare(composeField.cursorPosition, 3)
      wait(50)
      compare(emojiPopup.visible, false)
      compare(composeField.shortcode, null)
      // and one that is not the start of a name never does
      var plain = ["at 10:", "see https:", "note:", "std::"]
      for (var i = 0; i < plain.length; i++) {
        draft(plain[i])
        compare(emojiPopup.visible, false)
      }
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
      undoKey()
      if (composeField.text !== ":tada:") undoKey()
      compare(composeField.text, ":tada:")
      wait(50)
      compare(composeField.text, ":tada:")
      // and redo puts the emoji back, at its size, without converting anything twice
      redoKey()
      if (composeField.text !== "🎉") redoKey()
      compare(composeField.text, "🎉")
      sized("B")
      type("!")
      compare(composeField.text, "🎉!")
      sized("Bp")
    }
    // ---- the size of emoji in the draft ----
    function test_an_emoji_in_the_draft_is_larger_than_the_words_around_it() {
      needsSizing()
      draft("hi ")
      sized("ppp")
      root.insertComposerEmoji("😀")
      compare(composeField.text, "hi 😀")
      sized("pppB")
      // the words typed after it are words again, and the caret is where it was left
      type(" ok")
      compare(composeField.text, "hi 😀 ok")
      sized("pppBppp")
      compare(composeField.cursorPosition, composeField.length)
      compare(composeField.selectedText, "")
      grabImage(root).save("/tmp/blip-composer-emoji-size.png")
    }
    function test_a_draft_that_arrives_whole_has_its_emoji_sized() {
      needsSizing()
      // what openThread does with a saved draft
      composeField.text = "on 🎉 my way 🚀🚀"
      composeField.cursorPosition = composeField.length
      sized("pppBppppppppBB")
      type("!")
      sized("pppBppppppppBBp")
      composeField.text = "no emoji here"
      sized("ppppppppppppp")
    }
    function test_the_next_draft_does_not_inherit_the_size_of_an_emoji_the_last_one_ended_in() {
      needsSizing()
      // Qt hands a newly assigned text the size the caret carried. Send a message that ends in an
      // emoji and the field is cleared with the caret behind it.
      draft("done ")
      root.insertComposerEmoji("🎉")
      sized("pppppB")
      composeField.text = ""
      type("next")
      sized("pppp")
      root.insertComposerEmoji("🎉")
      // ...and a saved draft opened from there
      composeField.text = "another draft, no emoji"
      sized("ppppppppppppppppppppppp")
      composeField.text = "one 🚀 here"
      sized("ppppBppppp")
      composeField.cursorPosition = 6
      composeField.text = "🚀 first"
      sized("Bpppppp")
    }
    function test_a_restored_draft_or_paste_with_an_emoji_still_offers_nothing_until_a_key_is_typed() {
      composeField.text = "🎉 on my way :smi"
      composeField.cursorPosition = composeField.length
      wait(50)
      compare(emojiPopup.visible, false)
      compare(composeField.shortcode, null)
      type("l")
      tryCompare(emojiPopup, "visible", true)
      compare(shownCode(), ":smile:")
      keyClick(Qt.Key_Escape)
      // what a paste does. Setting the emoji's size reports the text changed, by nothing: not a keystroke
      draft("so ")
      composeField.insert(composeField.cursorPosition, "🎉 pasted :smi")
      wait(50)
      compare(composeField.text, "so 🎉 pasted :smi")
      sized("pppBpppppppppppp")
      compare(emojiPopup.visible, false)
      compare(composeField.shortcode, null)
    }
    function test_a_name_closed_with_a_colon_arrives_at_emoji_size() {
      needsSizing()
      draft("nice :tada:")
      compare(composeField.text, "nice 🎉")
      sized("pppppB")
      type(" :fire: x")
      compare(composeField.text, "nice 🎉 🔥 x")
      sized("pppppBpBpp")
    }
    function test_matches_still_open_for_a_name_typed_after_an_emoji() {
      draft("")
      root.insertComposerEmoji("😀")
      type(" :smi")
      tryCompare(emojiPopup, "visible", true)
      compare(shownCode(), ":smile:")
      keyClick(Qt.Key_Return)
      compare(composeField.text, "😀 😄")
      sized("BpB")
      compare(root.sends, 0)
    }
    function test_a_letter_typed_where_an_emoji_was_deleted_is_a_letter() {
      needsSizing()
      // Qt's caret keeps the size of what Backspace removed
      draft("a")
      root.insertComposerEmoji("😀")
      keyClick(Qt.Key_Backspace)
      type("b")
      compare(composeField.text, "ab")
      sized("pp")
      // ...and at the start of a line it takes after what follows
      draft("")
      root.insertComposerEmoji("😀")
      composeField.cursorPosition = 0
      type("y")
      compare(composeField.text, "y😀")
      sized("pB")
      // ...and a new line after an emoji starts at the size of words
      composeField.cursorPosition = composeField.length
      keyClick(Qt.Key_Return, Qt.ShiftModifier)
      type("z")
      compare(composeField.text, "y😀\nz")
      sized("pB/p")
    }
    function test_text_typed_over_a_selection_holding_an_emoji_is_text() {
      needsSizing()
      composeField.text = "ok 😀 yes"
      composeField.select(0, 5)
      type("o")
      compare(composeField.text, "o yes")
      sized("ppppp")
      composeField.text = "😀😀"
      composeField.selectAll()
      type("z")
      compare(composeField.text, "z")
      sized("p")
      // the picker over a selection, and Blip's paste, which inserts at the caret and leaves the selection
      composeField.text = "ab 😀"
      composeField.select(0, 2)
      root.insertComposerEmoji("🚀")
      compare(composeField.text, "🚀 😀")
      sized("BpB")
      composeField.select(2, 5)
      composeField.insert(composeField.cursorPosition, "pasted 🎉")
      compare(composeField.text, "🚀 😀pasted 🎉")
      sized("BpBpppppppB")
    }
    function test_typing_on_selects_nothing() {
      needsSizing()
      draft("")
      root.insertComposerEmoji("😀")
      sizingSpy.clear()
      type("h")
      // the letter behind the emoji arrived large and was set: one selection made and dropped
      compare(sizingSpy.count, 2)
      type("ello there")
      compare(sizingSpy.count, 2)
      sized("Bppppppppppp")
      // a draft that never held an emoji is never touched
      draft("plain words only")
      sizingSpy.clear()
      type(" and more")
      compare(sizingSpy.count, 0)
    }
    function test_undo_and_redo_step_through_the_text_and_take_the_sizes_along() {
      needsSizing()
      draft("hi ")
      root.insertComposerEmoji("😀")
      type("x")
      compare(composeField.text, "hi 😀x")
      sized("pppBp")
      // one Ctrl+Z is one edit, never a size on its own: the x, with the size it was given...
      undoKey()
      compare(composeField.text, "hi 😀")
      sized("pppB")
      // ...then the emoji and its size together, with the words Qt kept in one step with it
      undoKey()
      compare(composeField.text, "")
      undoKey()
      compare(composeField.text, "")
      redoKey()
      compare(composeField.text, "hi 😀")
      sized("pppB")
      compare(composeField.cursorPosition, 5)
      redoKey()
      compare(composeField.text, "hi 😀x")
      sized("pppBp")
      redoKey()
      compare(composeField.text, "hi 😀x")
      // an edit after an undo starts from sizes that are right
      undoKey()
      type("y")
      compare(composeField.text, "hi 😀y")
      sized("pppBp")
    }
    function test_undo_in_a_restored_draft_leaves_its_emoji_alone() {
      needsSizing()
      composeField.text = "hey 😀"
      composeField.cursorPosition = 4
      undoKey()
      compare(composeField.text, "hey 😀")
      sized("ppppB")
      compare(composeField.cursorPosition, 4)
      type("!")
      compare(composeField.text, "hey !😀")
      undoKey()
      compare(composeField.text, "hey 😀")
      sized("ppppB")
    }
    function test_a_change_of_font_resizes_the_whole_draft() {
      needsSizing()
      draft("a")
      root.insertComposerEmoji("😀")
      type("b")
      sized("pBp")
      root.fontBody = 16
      root.fontEmoji = 23
      compare(composeField.font.pixelSize, 16)
      compare(composeField.emojiFont.pixelSize, 23)
      sized("pBp")
      // the history still holds the old sizes: undo must not bring them back
      type("c")
      undoKey()
      compare(composeField.text, "a😀b")
      sized("pBp")
      undoKey()
      compare(composeField.text, "a😀")
      sized("pB")
      root.fontBody = 13
      root.fontEmoji = 19
      sized("pB")
    }
    function test_no_emoji_size_means_no_sizing() {
      root.fontEmoji = 0
      draft("a")
      root.insertComposerEmoji("😀")
      sizingSpy.clear()
      type("b")
      compare(sizingSpy.count, 0)
      sized("ppp")
      root.fontEmoji = 19
    }
    function test_the_recording_keys() {
      composeField.forceActiveFocus()
      keyClick(Qt.Key_M, Qt.ControlModifier); compare(root.recordings, 0)   // voice_messages is off
      root.voiceOn = true
      keyClick(Qt.Key_M, Qt.ControlModifier); compare(root.recordings, 1)
      root.voiceOn = false
      var before = root.backs
      voiceRecorder.active = true
      keyClick(Qt.Key_Escape)
      verify(!voiceRecorder.active); compare(root.backs, before)            // the recording, not the conversation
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
      // (a colon that could open a name shows the list until the next key says otherwise)
      var plain = ["see you at 10:30", "at :30", "https://example.com:8080", "ok :-D", ":zzzzqq", "a :nosuchemoji:"]
      for (var i = 0; i < plain.length; i++) {
        draft(plain[i])
        tryCompare(emojiPopup, "visible", false)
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
    // ---- the emoji used lately ----
    function gridEmoji(n) {
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      var out = []
      for (var i = 0; i < n && i < grid.count; i++) out.push(grid.model[i].emoji)
      return out
    }
    /** Pick `emoji` from the full picker, by searching for its exact glyph. */
    function pick(emoji) {
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      var search = findChild(emojiPicker, "reactionEmojiSearch")
      search.text = emoji
      search.forceActiveFocus()
      keyClick(Qt.Key_Return)
      tryCompare(emojiPopup, "visible", false)
      search.text = ""
    }
    function test_the_picker_opens_on_the_emoji_used_lately() {
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      var untouched = gridEmoji(3)
      compare(untouched, ["😀", "😃", "😄"])
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", false)
      pick("🚀"); pick("🎉"); pick("🚀"); pick("🦀")
      compare(composeField.text, "A draft stays here🚀🎉🚀🦀")
      compare(root.emojiFirst, ["🚀", "🦀", "🎉"])          // most used first, then the more recent
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      compare(gridEmoji(6), ["🚀", "🦀", "🎉", "😀", "😃", "😄"])
      // the rest is the catalogue without them
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      var seen = 0
      for (var i = 3; i < grid.count; i++) if (grid.model[i].emoji === "🚀") seen++
      compare(seen, 0)
      grabImage(root).save("/tmp/blip-composer-emoji-recents.png")
      root.openEmojiPicker()
    }
    function test_the_full_grid_moves_every_way_and_up_from_its_top_row_is_the_search_field() {
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      var search = findChild(emojiPicker, "reactionEmojiSearch")
      var grid = findChild(emojiPicker, "reactionEmojiGrid")
      tryVerify(function() { return search.activeFocus })
      keyClick(Qt.Key_Down)
      verify(grid.activeFocus)
      compare(grid.currentIndex, 0)
      keyClick(Qt.Key_Right); keyClick(Qt.Key_Down)
      compare(grid.currentIndex, 8)
      keyClick(Qt.Key_Left); keyClick(Qt.Key_Up)
      compare(grid.currentIndex, 0)
      keyClick(Qt.Key_Up)                    // out the way in
      verify(search.activeFocus)
      verify(!grid.activeFocus)
      compare(composeField.text, "A draft stays here")
      // a short last row is reached from every column
      search.text = "heart"
      tryVerify(function() { return grid.count > 14 && grid.count % 7 !== 0 })
      var n = grid.count, lastRow = Math.floor((n - 1) / 7) * 7
      keyClick(Qt.Key_Down)
      grid.currentIndex = lastRow - 1
      keyClick(Qt.Key_Down)
      compare(grid.currentIndex, n - 1)
      keyClick(Qt.Key_Down)                  // nothing below: it stays, and the draft is not sent to
      compare(grid.currentIndex, n - 1)
      verify(grid.activeFocus)
      compare(root.sends, 0)
      root.openEmojiPicker()
    }
    function test_a_pick_does_not_reshuffle_the_open_grid() {
      pick("🎉")
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      compare(gridEmoji(2), ["🎉", "😀"])
      root.noteEmojiUse("🚀")
      compare(root.emojiFirst, ["🚀", "🎉"])
      compare(gridEmoji(2), ["🎉", "😀"])
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", false)
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      compare(gridEmoji(3), ["🚀", "🎉", "😀"])
      root.openEmojiPicker()
    }
    function test_no_more_than_three_rows_lead() {
      var all = EmojiPicker.searchReactionEmoji("", "Animals & Nature")
      for (var i = 0; i < 30; i++) root.noteEmojiUse(all[i].emoji)
      compare(root.emojiFirst.length, 21)
      compare(root.emojiFirst[0], all[29].emoji)
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      compare(gridEmoji(21), root.emojiFirst)
      compare(gridEmoji(22)[21], "😀")
      root.openEmojiPicker()
    }
    function test_the_matches_for_a_name_lead_with_the_ones_used_lately() {
      draft(":smi")
      tryCompare(emojiPopup, "visible", true)
      compare(shownCode(), ":smile:")
      keyClick(Qt.Key_Escape)
      // pick the third match twice, by its name
      draft(":smirk")
      keyClick(Qt.Key_Return)
      type(" :smirk:")
      compare(composeField.text, "😏 😏")
      compare(root.emojiFirst, ["😏"])
      type(" :smi")
      tryCompare(emojiPopup, "visible", true)
      compare(shownCode(), ":smirk:")
      compare(gridEmoji(2), ["😏", "😄"])
      // the whole name typed out still wins
      type("le")
      compare(shownCode(), ":smile:")
      keyClick(Qt.Key_Return)
      compare(composeField.text, "😏 😏 😄")
      compare(root.emojiFirst, ["😏", "😄"])
      compare(root.sends, 0)
    }
    function test_every_way_in_counts_and_typing_or_pasting_an_emoji_does_not() {
      draft("")
      pick("🎉")                                     // the picker
      type(" :tada:")                                // a closed name
      type(" :tad"); tryCompare(emojiPopup, "visible", true); keyClick(Qt.Key_Tab)   // a match
      compare(composeField.text, "🎉 🎉 🎉")
      compare(root.emojiRecents, [{ emoji: "🎉", count: 3 }])
      composeField.insert(composeField.length, " 🚀 pasted")
      composeField.text = "🦀 restored"
      composeField.undo()
      compare(root.emojiRecents, [{ emoji: "🎉", count: 3 }])
    }
    function test_the_list_lives_on_the_host_when_it_keeps_one() {
      fakeHost.emojiRecents = [{ emoji: "🦀", count: 5 }, { emoji: "🎉", count: 9 }]
      root.hostWidget = fakeHost
      compare(root.emojiFirst, ["🎉", "🦀"])
      pick("🚀")
      compare(fakeHost.saves, 1)
      compare(fakeHost.emojiRecents, [{ emoji: "🚀", count: 1 }, { emoji: "🦀", count: 5 }, { emoji: "🎉", count: 9 }])
      compare(root.emojiRecentsLocal, [])
      compare(root.emojiFirst, ["🎉", "🦀", "🚀"])
      // a list the host cannot vouch for is cleaned, not trusted
      fakeHost.emojiRecents = [{ emoji: "<b>bold</b>", count: 3 }, { emoji: "🎉", count: 2 }]
      compare(root.emojiFirst, ["🎉"])
      root.hostWidget = null
    }
    function test_the_category_list_is_whole_words_inside_the_picker() {
      root.openEmojiPicker()
      tryCompare(emojiPopup, "visible", true)
      var search = findChild(emojiPicker, "reactionEmojiSearch"), box = findChild(emojiPicker, "reactionEmojiCategory")
      tryCompare(emojiPopup, "opened", true)
      waitForRendering(root)
      compare(box.height, search.height)
      verify(box.height >= box.font.pixelSize * 2.4, "the fields have room above and under the words")
      mouseClick(box)
      tryCompare(box.popup, "opened", true)
      var list = box.popup.contentItem, names = []
      for (var i = 0; i < box.count; i++) {
        var row = list.itemAtIndex(i)
        verify(row, "every category is on show, row " + i)
        names.push(row.contentItem.text)
        compare(row.contentItem.textFormat, Text.PlainText)
        verify(row.height >= row.contentItem.contentHeight, "row " + i)
      }
      verify(names.indexOf("Food & Drink") > 0)
      var top = box.mapToItem(emojiPicker, 0, box.popup.y).y
      verify(top >= 0 && top + box.popup.height <= emojiPicker.height + 0.5, "the list ends at " + (top + box.popup.height) + " of " + emojiPicker.height)
      mouseClick(list.itemAtIndex(names.indexOf("Food & Drink")))
      tryCompare(box.popup, "visible", false)
      compare(box.displayText, "Food & Drink")
      box.currentIndex = 0
      box.forceActiveFocus()
      emojiPopup.close()
      tryCompare(emojiPopup, "visible", false)
      root.openEmojiPicker()                 // opened again, a letter is searched for
      tryVerify(function() { return search.activeFocus })
      emojiPopup.close()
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
qml = qml.replace('@NOTE@', block('function noteEmojiUse('))
qml = qml.replace('@RECENTS@', '\n'.join(line(m) for m in [
    '  property var emojiRecentsLocal:', '  readonly property bool emojiRecentsShared:',
    '  readonly property var emojiRecents:', '  readonly property var emojiFirst:']))
qml = qml.replace('@COMPOSER@', composer).replace('@POPUP@', popup)
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-composer-emoji-') as folder:
    for name in ['Inbox.mjs', 'ComposerInput.qml', 'ComposerEmojiPicker.qml', 'EmojiSearchField.qml', 'EmojiCategory.qml', 'EmojiPicker.mjs', 'EmojiText.mjs']:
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
