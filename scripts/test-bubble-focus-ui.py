#!/usr/bin/env python3
"""Esc must still leave a conversation after the bubbles are rebuilt under the keyboard.

A bubble's text takes the keyboard on any press, a right-click included, and a reload that changes the
list destroys every bubble. The view's own handlers are run here (what a rebuild does to the focus flag,
where the keys are when a right-click's menu opens) behind a key catcher that blocks on `editorActive` as
the popout's does, with the shipping MessageMenu and a tapback picked with the mouse.

Only the bubble's looks, the draft and the host are stand-ins; nothing reaches a bridge.
"""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]
source = (repo / 'BlipView.qml').read_text()

def block(marker, after=''):
    begin = source.index('{', source.index(marker, source.index(after)))
    depth = 0
    for end in range(begin, len(source)):
        if source[end] == '{': depth += 1
        elif source[end] == '}':
            depth -= 1
            if depth == 0: return source[begin + 1:end]
    raise ValueError(marker)

def lines(marker, count=1):
    """Whole source lines from the one `marker` is on, so the harness runs the view's own code."""
    at = source.rindex('\n', 0, source.index(marker)) + 1
    end = at
    for _ in range(count): end = source.index('\n', end) + 1
    return source[at:end]

qml = '''import QtQuick
import QtQuick.Controls
import QtTest
import "."
import "MessageActions.mjs" as MessageActions
Item {
  id: root
  property bool editOpen: false; property bool editHasKeys: false; property var editing: null; property string editWords: ""; property int editCaret: -1
  width: 420; height: 620
  property bool inThread: true
  property bool peeking: false
  property var bubbles: []
  property string bubblesJson: ""
  property int bubbleCursor: -1
  property string bubbleCursorGuid: ""
  /** The bubble a selection is being dragged in; a rebuild clears it first (3.0.0). */
  property var selectingBubble: null
  function clearBubbleCursor() { bubbleCursor = -1 }
  function restoreBubbleCursor(guid) { }
  property var messageContext: null
  property var attachmentContext: null
  property var focusedAudio: null
  property string picked: ""
  /** Times Esc ended in back(): from the draft, or from the catcher's unwind(). */
  property int backs: 0
  signal navigationFocusRequested()
  onNavigationFocusRequested: navKeys.forceActiveFocus()
  QtObject { id: contactReview; property bool opened: false }
  QtObject { id: emojiPopup; property bool visible: false }
  QtObject { id: gifPopup; property bool visible: false; function close() { visible = false } }
  QtObject { id: historyKeys; property bool activeFocus: false }
  QtObject { id: contactMenu; property bool visible: false }
  QtObject { id: moreMenu; property bool visible: false }
  QtObject { id: trackMenu; property bool visible: false; function close() { visible = false } }
  QtObject { id: composerMenu; property bool visible: false }
  QtObject { id: quickLook; property bool visible: false; function close() { visible = false } }
  QtObject { id: eventCard; property bool visible: false; function close() { visible = false } }
  property var blockConfirmTarget: null
  property bool blockedDrawerOpen: false
@FLAG@
@EDITOR_ACTIVE@
  onBubblesChanged: { @BUBBLES_CHANGED@ }
  function keysHome() { @KEYS_HOME@ }
  function openMessageMenu(message, url) { @OPEN_MENU@ }
  function releaseBubbleKeys() { @RELEASE@ }
  function openLink(url) { }

  // The popout's PanelKeyCatcher as Panel.qml wires it: it has Esc before any
  // focused item, unless an editor has the keyboard (`blocked: view.editorActive`).
  Item {
    id: catcher
    anchors.fill: parent
    focus: true
    Keys.priority: Keys.BeforeItem
    Keys.onPressed: function(event) {
      if (root.editorActive) return
      if (event.key === Qt.Key_Escape) { root.backs++; event.accepted = true }
    }
    Item { id: navKeys; objectName: "navKeys" }
    TextInput { id: searchField; x: 320; width: 80; height: 20 }
    TextInput { id: newField; visible: false }
    Column {
      spacing: 8
      Repeater {
        id: bubbleRepeater
        model: root.bubbles
        delegate: Rectangle {
          id: bubble
          required property var modelData
          width: 300; height: 40
          color: "#2c2c2e"
          TextEdit {
            id: bubbleText
            anchors.fill: parent
            anchors.margins: 8
            color: "white"
            text: bubble.modelData.text
            readOnly: true
            selectByMouse: true
            persistentSelection: false
@BUBBLE_FOCUS@
@BUBBLE_ESC@
            // The text's own pointer handlers, as shipped. They are why a press
            // of ANY button reaches this item, and so why a right-click leaves
            // the keyboard here: without them the stand-in never takes it.
            HoverHandler { @HOVER@ }
            TapHandler { @TAP@ }
            // and the one that follows a drag-selection (3.0.0), with the alias the view reads it by
            property alias selectPoint: bubbleSelectPoint
            PointHandler { @SELECT_POINT@ }
          }
          TapHandler {
            acceptedButtons: Qt.RightButton
            onTapped: root.openMessageMenu(bubble.modelData, "")
          }
        }
      }
    }
    TextArea {
      id: composeField
      y: 560; width: 300
      // the draft's Esc, with nothing else to unwind, is back()
      Keys.onEscapePressed: root.backs++
    }
  }
  QtObject { id: renameCard; property bool visible: false; function close() { visible = false } }
  QtObject { id: deleteCard; property bool visible: false; function close() { visible = false } }
  MessageMenu {
    id: messageMenu
    tapbacksShown: true
    canQuote: true
    canCopy: true
    onTapbackRequested: function(kind) { root.picked = kind }
    onClosed: { @CLOSED@ }
  }

  TestCase {
    name: "BubbleFocus"
    when: windowShown
    function rows(tapback) {
      return [{ guid: "A", text: "first message" },
              { guid: "B", text: "second message", tapbacks: tapback ? [{ emoji: tapback, from_me: true }] : null }]
    }
    function init() {
      messageMenu.close()
      tryCompare(messageMenu, "visible", false)
      root.inThread = true
      root.peeking = false
      root.picked = ""
      root.bubbles = rows("")
      composeField.forceActiveFocus()
      root.backs = 0
      compare(root.bubbleFocused, false)
    }
    function second() { return bubbleRepeater.itemAt(1) }
    function test_a_failed_reload_cannot_leave_a_blank_thread_when_the_same_rows_return() {
      var previous = JSON.stringify(root.bubbles)
      root.bubblesJson = previous
      root.bubbles = []
      verify(root.bubblesJson !== previous)
      root.bubbles = rows("")
      root.bubblesJson = previous
      root.bubbles = root.bubbles.concat([{text:"queued", pending:true}])
      verify(root.bubblesJson !== previous)
    }
    /** Right-click the second bubble and wait for its menu. */
    function menuOn() {
      mouseClick(second(), 40, 20, Qt.RightButton)
      tryCompare(messageMenu, "opened", true)
    }
    /** Click the second classic tapback in the open menu, as the pointer would. */
    function clickTapback() {
      var strip = findChild(messageMenu, "blipReactionPicker")
      verify(strip !== null)
      // the row is laid out a frame after the menu opens
      tryVerify(function() { return strip.height > 40 })
      mouseClick(strip, strip.width / 7 * 1.5, 22)
      tryCompare(messageMenu, "visible", false)
      compare(root.picked, "like")
    }
    function test_a_right_click_puts_the_keyboard_on_the_bubble_and_the_menu_takes_it_back() {
      // what the rest of these depend on: the trap is real in this harness
      mousePress(second(), 40, 20, Qt.RightButton)
      compare(root.bubbleFocused, true)
      mouseRelease(second(), 40, 20, Qt.RightButton)
      compare(root.bubbleFocused, false)
      tryCompare(messageMenu, "opened", true)
      keyClick(Qt.Key_Escape)
      tryCompare(messageMenu, "visible", false)
    }
    function test_a_rebuild_does_not_leave_the_flag_up() {
      mouseClick(second(), 40, 20)
      compare(root.bubbleFocused, true)
      root.bubbles = rows("\\u2764\\uFE0F")            // a message arrived, a tapback landed: any change
      tryCompare(root, "bubbleFocused", false)
      tryCompare(composeField, "activeFocus", true)   // the bubble is gone; the draft has the keys
      keyClick(Qt.Key_Escape)
      compare(root.backs, 1)
    }
    function test_esc_leaves_after_a_tapback_picked_with_the_mouse() {
      menuOn()
      clickTapback()
      tryCompare(composeField, "activeFocus", true)
      compare(root.bubbleFocused, false)
      root.bubbles = rows("\\uD83D\\uDC4D")            // it lands: the rows are rebuilt
      wait(50)
      compare(root.bubbleFocused, false)
      verify(composeField.activeFocus)
      keyClick(Qt.Key_Escape)
      compare(root.backs, 1)
    }
    function test_esc_leaves_while_the_tapback_is_still_on_its_way() {
      menuOn()
      clickTapback()
      tryCompare(composeField, "activeFocus", true)
      keyClick(Qt.Key_Escape)
      compare(root.backs, 1)
    }
    function test_a_dismissed_menu_gives_the_keys_back_to_the_draft() {
      menuOn()
      keyClick(Qt.Key_Escape)
      tryCompare(messageMenu, "visible", false)
      tryCompare(composeField, "activeFocus", true)
      compare(root.backs, 0)                          // that Esc closed the menu and nothing else
      keyClick(Qt.Key_Escape)
      compare(root.backs, 1)
    }
    function test_a_peeked_thread_keeps_the_keys_in_the_list() {
      root.peeking = true
      navKeys.forceActiveFocus()
      menuOn()
      keyClick(Qt.Key_Escape)
      tryCompare(messageMenu, "visible", false)
      tryVerify(function() { return navKeys.activeFocus })
      verify(!composeField.activeFocus)               // the draft taking them would mark the thread read
      mouseClick(second(), 40, 20)
      compare(root.bubbleFocused, true)
      root.bubbles = rows("\\u2764\\uFE0F")
      tryCompare(root, "bubbleFocused", false)
      tryVerify(function() { return navKeys.activeFocus })
      verify(!composeField.activeFocus)
    }
    function test_a_click_elsewhere_that_closes_the_menu_keeps_the_keyboard_it_took() {
      menuOn()
      mouseClick(bubbleRepeater.itemAt(0), 40, 20)    // into another bubble's text: a selection starts there
      tryCompare(messageMenu, "visible", false)
      wait(50)
      compare(root.bubbleFocused, true)
      verify(!composeField.activeFocus)
    }
    function test_a_rebuild_leaves_the_keyboard_with_an_editor_that_took_it() {
      mouseClick(second(), 40, 20)
      compare(root.bubbleFocused, true)
      root.bubbles = rows("\u2764\uFE0F")
      searchField.forceActiveFocus()                  // in the same turn, before the keys are sent home
      wait(50)
      verify(searchField.activeFocus)
      compare(root.bubbleFocused, false)
    }
    function test_selecting_in_a_bubble_still_blocks_the_catcher() {
      mouseClick(second(), 40, 20)
      compare(root.bubbleFocused, true)
      verify(root.editorActive)
      keyClick(Qt.Key_Escape)                         // the bubble's own Esc: on to the draft
      compare(root.backs, 0)
      verify(composeField.activeFocus)
      compare(root.bubbleFocused, false)
    }
  }
}
'''
qml = qml.replace('@FLAG@', lines('  property bool bubbleFocused:'))
qml = qml.replace('@EDITOR_ACTIVE@', lines('  readonly property bool editorActive:', 2))
qml = qml.replace('@BUBBLES_CHANGED@', block('  onBubblesChanged:'))
qml = qml.replace('@KEYS_HOME@', block('  function keysHome('))
qml = qml.replace('@OPEN_MENU@', block('  function openMessageMenu('))
qml = qml.replace('@RELEASE@', block('  function releaseBubbleKeys('))
qml = qml.replace('@BUBBLE_FOCUS@', lines('onActiveFocusChanged: root.bubbleFocused'))
qml = qml.replace('@BUBBLE_ESC@', lines('Keys.onEscapePressed: { deselect()'))
text_at = '                    TextEdit {\n                      id: bubbleText'
qml = qml.replace('@HOVER@', block('HoverHandler {', text_at))
qml = qml.replace('@TAP@', block('TapHandler {', text_at))
qml = qml.replace('@SELECT_POINT@', block('PointHandler {', text_at))
qml = qml.replace('@CLOSED@', block('    onClosed:', '  MessageMenu {\n    id: messageMenu'))
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-bubble-focus-') as folder:
    # the menu and its picker, with every module beside them: which ones they import is theirs to change
    for source in [repo / 'MessageMenu.qml', repo / 'ReactionPicker.qml', repo / 'EmojiSearchField.qml', repo / 'EmojiCategory.qml', *sorted(repo.glob('*.mjs'))]:
        shutil.copy2(source, Path(folder) / source.name)
    Path(folder, 'tst_bubble_focus.qml').write_text(qml)
    env = {**os.environ, 'QT_QPA_PLATFORM': 'offscreen', 'QT_QUICK_CONTROLS_STYLE': 'Basic', 'QT_QPA_PLATFORMTHEME': ''}
    result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], env=env)
    raise SystemExit(result.returncode)
