#!/usr/bin/env python3
"""Right-click in the real draft field and read the real menu.

The field is the shipping ComposerInput.qml and the menu the shipping ComposerMenu.qml, wired by the
view's own lines (cut from BlipView.qml). Only the two helper processes are stand-ins: the test plays
hunspell's answer, late, never, or at once, and reads what the field would have written to it.
Synthetic text; no dictionary, no clipboard and no bridge are touched.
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

menu = block('  ComposerMenu {').replace('Commons.Color.background', 'root.background')
request = block('onMenuRequested: function(x, top, bottom)')
qml = '''import QtQuick
import QtQuick.Controls
import QtTest
import "."
Item {
  id: root
  width: 520; height: 640
  property color background: "#1e2030"
  property color foreground: "#c8d3f5"
  property color accent: "#0a84ff"
  property string fontFamily: "sans-serif"
  property int fontBody: 13
  property int fontBodySmall: 12
  property int pastes: 0
  property var copied: []
  function startPaste() { pastes++ }
  function copyText(text) { copied.push(text) }
  Rectangle { anchors.fill: parent; color: "#101010" }
  ComposerInput {
    id: composeField
    x: 20; y: 520; width: 480; height: 90
    wrapMode: TextEdit.Wrap
    color: root.foreground
    font.family: root.fontFamily
    font.pixelSize: root.fontBody
    onMenuRequested: function(x, top, bottom) { @REQUEST@ }
  }
  ComposerMenu { @MENU@ }
  Item { id: elsewhere; focus: false; width: 10; height: 10 }
  SignalSpy { id: asked; target: composeField; signalName: "menuRequested" }
  TestCase {
    name: "ComposerMenu"
    when: windowShown
    // rows of the menu, in the order ComposerMenu.qml declares them
    readonly property int noSuggestions: 5
    readonly property int cut: 7
    readonly property int copy: 8
    readonly property int paste: 9
    readonly property int selectAll: 11
    function init() {
      composerMenu.close()
      tryCompare(composerMenu, "visible", false)
      composeField.y = 520
      composeField.readOnly = false
      composeField.menuPending = false
      composeField.menuWord = null
      composeField.menuSuggestions = []
      suggester.running = false
      suggester.wrote = ""
      suggester.runs = 0
      root.pastes = 0
      root.copied = []
      asked.clear()
      draft("I saw teh dog", [{start: 6, end: 9}])
      composeField.forceActiveFocus()
    }
    /** The draft and what the spelling pass found in it (the pass itself is a stand-in). */
    function draft(text, ranges) {
      composeField.text = text
      composeField.misspelled = ranges
      composeField.cursorPosition = text.length
    }
    /** Right-click on the character at `position`. */
    function rightClick(position) {
      var a = composeField.positionToRectangle(position)
      var b = composeField.positionToRectangle(position + 1)
      mouseClick(composeField, (a.x + b.x) / 2, a.y + a.height / 2, Qt.RightButton)
    }
    /** hunspell's answer arrives. */
    function answer(list) {
      suggester.running = false
      composeField.suggested(suggester.asked, JSON.stringify(list))
    }
    function row(i) { return composerMenu.itemAt(i) }
    function shown(i) { return row(i).visible && row(i).height > 0 }

    function test_a_misspelled_word_leads_the_menu_with_its_suggestions() {
      rightClick(7)
      // the word is selected and asked about; the menu waits for the answer
      compare(composeField.selectedText, "teh")
      compare(suggester.runs, 1)
      compare(suggester.wrote, "teh")
      compare(composerMenu.visible, false)
      answer(["the", "tea", "ten"])
      tryCompare(composerMenu, "opened", true)
      compare(row(0).text, "the")
      compare(row(1).text, "tea")
      compare(row(2).text, "ten")
      verify(shown(0) && shown(1) && shown(2))
      verify(!shown(3) && !shown(4) && !shown(noSuggestions))
      verify(row(cut).enabled && row(copy).enabled && row(paste).enabled && row(selectAll).enabled)
    }
    function test_the_word_never_rides_the_helpers_argv() {
      rightClick(7)
      compare(suggester.command[suggester.command.length - 1], "--suggest")
      for (var i = 0; i < suggester.command.length; i++) verify(String(suggester.command[i]).indexOf("teh") < 0)
      // stdin is opened for the word and closed after it, as for the spelling pass
      compare(suggester.stdinEnabled, false)
      answer([])
    }
    function test_a_click_on_a_suggestion_replaces_the_word() {
      rightClick(7)
      answer(["the", "tea"])
      tryCompare(composerMenu, "opened", true)
      mouseClick(row(0))
      tryCompare(composerMenu, "visible", false)
      compare(composeField.text, "I saw the dog")
      compare(composeField.cursorPosition, 9)
      compare(composeField.selectedText, "")
      tryCompare(composeField, "activeFocus", true)
    }
    function test_the_keyboard_picks_a_suggestion_too() {
      rightClick(7)
      answer(["the", "tea"])
      tryCompare(composerMenu, "opened", true)
      keyClick(Qt.Key_Down)
      keyClick(Qt.Key_Down)
      keyClick(Qt.Key_Return)
      tryCompare(composerMenu, "visible", false)
      compare(composeField.text, "I saw tea dog")
      tryCompare(composeField, "activeFocus", true)
    }
    function test_esc_closes_it_and_the_draft_has_the_keyboard_again() {
      rightClick(7)
      answer(["the"])
      tryCompare(composerMenu, "opened", true)
      verify(!composeField.activeFocus)
      keyClick(Qt.Key_Escape)
      tryCompare(composerMenu, "visible", false)
      compare(composeField.text, "I saw teh dog")
      tryCompare(composeField, "activeFocus", true)
    }
    function test_a_word_hunspell_has_nothing_for_says_so() {
      rightClick(7)
      answer([])
      tryCompare(composerMenu, "opened", true)
      verify(shown(noSuggestions))
      compare(row(noSuggestions).enabled, false)
      verify(!shown(0))
      verify(row(paste).enabled)
    }
    function test_a_helper_that_never_answers_does_not_cost_the_menu() {
      rightClick(7)
      compare(composerMenu.visible, false)
      tryCompare(composerMenu, "opened", true, 2000)
      // and it is not about a word then: no rows that would be a guess
      verify(!shown(0) && !shown(noSuggestions))
      // the answer that arrives after all changes nothing under the pointer
      answer(["the"])
      verify(!shown(0))
    }
    function test_a_well_spelled_word_gets_the_editing_rows_at_once() {
      rightClick(2)
      compare(suggester.runs, 0)
      tryCompare(composerMenu, "opened", true)
      verify(!shown(0) && !shown(noSuggestions))
      // the caret went where a left click would have put it
      verify(composeField.cursorPosition === 2 || composeField.cursorPosition === 3)
      compare(row(cut).enabled, false)
      compare(row(copy).enabled, false)
      compare(row(paste).enabled, true)
      compare(row(selectAll).enabled, true)
    }
    function test_empty_space_beside_a_misspelled_word_is_not_the_word() {
      draft("teh", [{start: 0, end: 3}])
      mouseClick(composeField, composeField.width - 20, composeField.positionToRectangle(0).y + 6, Qt.RightButton)
      compare(suggester.runs, 0)
      tryCompare(composerMenu, "opened", true)
      verify(!shown(0) && !shown(noSuggestions))
    }
    function test_a_click_inside_the_selection_keeps_it_for_cut_and_copy() {
      draft("one\\ntwo teh", [{start: 8, end: 11}])
      composeField.select(1, 10)
      rightClick(9)
      // the selection is not traded for the word under the pointer
      compare(suggester.runs, 0)
      compare(composeField.selectionStart, 1)
      compare(composeField.selectionEnd, 10)
      tryCompare(composerMenu, "opened", true)
      mouseClick(row(copy))
      tryCompare(composerMenu, "visible", false)
      // through the view's copy, with the new line as the draft has it
      compare(root.copied, ["ne\\ntwo te"])
      compare(composeField.text, "one\\ntwo teh")
    }
    function test_cut_copies_through_the_view_and_removes_the_selection() {
      composeField.select(2, 5)
      rightClick(3)
      tryCompare(composerMenu, "opened", true)
      mouseClick(row(cut))
      tryCompare(composerMenu, "visible", false)
      compare(root.copied, ["saw"])
      compare(composeField.text, "I  teh dog")
    }
    function test_paste_goes_the_views_way() {
      rightClick(2)
      tryCompare(composerMenu, "opened", true)
      mouseClick(row(paste))
      tryCompare(composerMenu, "visible", false)
      compare(root.pastes, 1)
      compare(composeField.text, "I saw teh dog")
    }
    function test_select_all_selects_the_draft() {
      rightClick(2)
      tryCompare(composerMenu, "opened", true)
      mouseClick(row(selectAll))
      tryCompare(composerMenu, "visible", false)
      compare(composeField.selectedText, "I saw teh dog")
    }
    function test_a_row_that_is_not_offered_is_drawn_dimmed() {
      rightClick(2)                          // nothing selected: Cut and Copy have nothing to take
      tryCompare(composerMenu, "opened", true)
      verify(row(cut).opacity <= 0.5, "Cut is drawn at " + row(cut).opacity)
      verify(row(copy).opacity <= 0.5, "Copy is drawn at " + row(copy).opacity)
      compare(row(paste).opacity, 1)
      compare(row(selectAll).opacity, 1)
      composerMenu.close()
      tryCompare(composerMenu, "visible", false)
      composeField.select(6, 9)
      rightClick(7)
      tryCompare(composerMenu, "opened", true)
      compare(row(cut).opacity, 1)
      compare(row(copy).opacity, 1)
    }
    function test_no_suggestions_is_a_note_not_a_row_to_pick() {
      rightClick(7)
      answer([])
      tryCompare(composerMenu, "opened", true)
      verify(shown(noSuggestions))
      verify(row(noSuggestions).opacity <= 0.5)
    }
    function test_a_read_only_draft_offers_only_copy() {
      composeField.readOnly = true
      composeField.select(6, 9)
      rightClick(7)
      compare(suggester.runs, 0)
      tryCompare(composerMenu, "opened", true)
      verify(!shown(0) && !shown(noSuggestions))
      compare(row(cut).enabled, false)
      compare(row(copy).enabled, true)
      compare(row(paste).enabled, false)
    }
    function test_the_menu_key_opens_it_at_the_caret() {
      composeField.cursorPosition = 8
      keyClick(Qt.Key_Menu)
      compare(suggester.wrote, "teh")
      answer(["the"])
      tryCompare(composerMenu, "opened", true)
      compare(row(0).text, "the")
      mouseClick(row(0))
      tryCompare(composerMenu, "visible", false)
      compare(composeField.text, "I saw the dog")
    }
    function test_an_ampersand_in_a_suggestion_is_text_not_a_mnemonic() {
      draft("ATT", [{start: 0, end: 3}])
      rightClick(1)
      answer(["AT&T"])
      tryCompare(composerMenu, "opened", true)
      compare(row(0).text, "AT&&T")
      mouseClick(row(0))
      tryCompare(composerMenu, "visible", false)
      compare(composeField.text, "AT&T")
    }
    function test_a_draft_that_changed_under_the_menu_is_left_alone() {
      rightClick(7)
      answer(["the"])
      tryCompare(composerMenu, "opened", true)
      composeField.text = "I saw a dog"
      compare(composeField.replaceMenuWord("the"), false)
      compare(composeField.text, "I saw a dog")
    }
    function test_a_second_click_while_the_helper_runs_does_not_start_another() {
      rightClick(7)
      compare(suggester.runs, 1)
      rightClick(7)
      compare(suggester.runs, 1)
      tryCompare(composerMenu, "opened", true)
      verify(!shown(0) && !shown(noSuggestions))
    }
    /** The line the character at `position` is on, in the view's coordinates. */
    function line(position) {
      var r = composeField.positionToRectangle(position)
      var top = composeField.mapToItem(root, r.x, r.y).y
      return {top: top, bottom: top + r.height}
    }
    function test_it_opens_over_the_line_when_there_is_no_room_under_it() {
      // the draft is the last thing in the panel: slid up to fit, the menu would sit on the word
      rightClick(7)
      answer(["the", "eh", "tech", "tee", "tea"])
      tryCompare(composerMenu, "opened", true)
      verify(line(7).bottom + composerMenu.height > root.height, "the case needs a menu that does not fit under the line")
      fuzzyCompare(composerMenu.y + composerMenu.height, line(7).top, 1)
      compare(composerMenu.height, composerMenu.implicitHeight)
    }
    function test_it_opens_under_the_line_when_there_is_room() {
      composeField.y = 10
      rightClick(7)
      answer(["the", "eh", "tech", "tee", "tea"])
      tryCompare(composerMenu, "opened", true)
      fuzzyCompare(composerMenu.y, line(7).bottom, 1)
    }
    function test_beside_the_text_it_opens_at_the_pointer() {
      composeField.y = 10
      mouseClick(composeField, composeField.width - 30, composeField.height - 12, Qt.RightButton)
      tryCompare(composerMenu, "opened", true)
      fuzzyCompare(composerMenu.y, composeField.y + composeField.height - 12, 1)
    }
    function test_the_second_menu_is_placed_by_its_own_rows_not_the_firsts() {
      // five rows for the word, then none: placed by the height it had before, the
      // shorter menu would hang a hundred pixels over the line
      rightClick(7)
      answer(["the", "eh", "tech", "tee", "tea"])
      tryCompare(composerMenu, "opened", true)
      var tall = composerMenu.height
      composerMenu.close()
      tryCompare(composerMenu, "visible", false)
      rightClick(3)
      tryCompare(composerMenu, "opened", true)
      verify(composerMenu.height < tall - 60, "no word, so no rows for one: " + composerMenu.height + " against " + tall)
      fuzzyCompare(composerMenu.y + composerMenu.height, line(3).top, 1)
    }
    function test_it_is_blips_menu_in_the_themes_colours() {
      // Qt's own (6.9 on) is off: it would open over this one, white on every theme
      if (composeField.ContextMenu) compare(composeField.ContextMenu.menu, null)
      rightClick(7)
      answer(["the"])
      tryCompare(composerMenu, "opened", true)
      compare(composerMenu.popupType, Popup.Item)
      compare(composerMenu.palette.window, root.background)
      compare(composerMenu.palette.windowText, root.foreground)
      compare(composerMenu.background.color, root.background)
      // and it is drawn that way: the pixel just inside its corner is the theme's, not white
      var at = composerMenu.background.mapToItem(root, composerMenu.background.width / 2, 3)
      var image = grabImage(root)
      compare(image.pixel(Math.round(at.x), Math.round(at.y)), root.background)
      image.save("/tmp/blip-composer-menu.png")
    }
  }
}
'''
qml = qml.replace('@MENU@', menu).replace('@REQUEST@', request)
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-composer-menu-') as folder:
    for name in ['ComposerMenu.qml', 'EmojiPicker.mjs', 'EmojiText.mjs']:
        shutil.copy2(repo / name, Path(folder) / name)
    editor = (repo / 'ComposerInput.qml').read_text().replace('import Quickshell.Io\n', '')
    start = editor.index('  Process {')
    end = editor.index('  Canvas {', start)
    # the spelling pass is off (each case says what it found); the suggestion helper records what it was asked
    editor = editor[:start] + """  QtObject {
    id: checker
    property bool running: false
    property var command: []
    property bool stdinEnabled: false
    function write(text) {}
  }
  QtObject {
    id: suggester
    objectName: "suggester"
    property bool running: false
    property var command: []
    property bool stdinEnabled: false
    property string asked: ""
    property string wrote: ""
    property int runs: 0
    onRunningChanged: if (running) runs++
    function write(text) { wrote = stdinEnabled ? text : "" }
  }
  property alias suggesterStandIn: suggester
""" + editor[end:]
    Path(folder, 'ComposerInput.qml').write_text(editor)
    Path(folder, 'tst_composer_menu.qml').write_text(qml.replace('suggester.', 'composeField.suggesterStandIn.'))
    result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], env={**os.environ, 'QT_QPA_PLATFORM':'offscreen', 'QT_QPA_PLATFORMTHEME':'generic'})
    raise SystemExit(result.returncode)
