#!/usr/bin/env python3
"""Walking a conversation's messages by key: Page Up from anywhere in the draft, or Up from its very start,
takes the keyboard to the messages; there j/k and the arrows walk them, r and t open the tapback menu, and
Enter or Esc give the keyboard back to the draft with its caret where it was. The view's own functions and
the draft's own key handler run here, on real keys; the bubbles, the menu and the actions are stand-ins."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
VIEW = (REPO / "BlipView.qml").read_text()
INPUT = (REPO / "ComposerInput.qml").read_text()


def braces(source, begin):
    depth = 0
    for end in range(begin, len(source)):
        depth += {"{": 1, "}": -1}.get(source[end], 0)
        if depth == 0:
            return source[begin:end + 1]
    raise ValueError("unbalanced")


def function(name, source=VIEW):
    at = source.index(f"function {name}(")
    return source[at:source.index("{", at)] + braces(source, source.index("{", at))


def handler(marker, after):
    at = VIEW.index(marker, VIEW.index(after))
    return VIEW[at:VIEW.index("{", at)] + braces(VIEW, VIEW.index("{", at))


CASE = r'''import QtQuick
import QtQuick.Controls
import QtTest
import "MessageActions.mjs" as MessageActions
Item {
  id: root
  width: 400; height: 400
  property bool splitView: false
  property string shareUrl: ""
  property var replyTarget: null
  property var bubbles: []
  property string bubblesJson: ""
  property bool bubbleFocused: false
  property var selectingBubble: null
  property var messageContext: null
  property var attachmentContext: null
  property int bubbleCursor: -1
  property Item bubbleCursorItem: null
  property string bubbleCursorGuid: ""
  onBubbleCursorChanged: bubbleCursorGuid = bubbleCursor >= 0 && bubbleCursor < bubbles.length ? String(bubbles[bubbleCursor].guid || "") : ""
  @BUBBLES_CHANGED@
  property var did: []
  function act(what, b) { did = did.concat([what + (b ? ":" + b.guid : "")]) }
  signal navigationFocusRequested()
  function back() { act("back") }
  function send() { act("send") }
  function commitPeek() { }
  function closeShare() { shareUrl = "" }
  function shareKey(key) { return false }
  function startThreadSearch() { act("find") }
  function startPaste() { act("paste") }
  function openBubble(b) { act("open", b) }
  function copyBubble(b) { act("copy", b) }
  function replyToBubble(b) { act("reply", b); leaveBubbles() }
  function scrollConversation(d) { flick.contentY = Math.max(0, Math.min(flick.contentHeight - flick.height, flick.contentY + d)) }
  @FUNCTIONS@
  @KEYS@
  Menu {
    id: messageMenu
    property bool keyHints: false
    property string linkUrl: ""
    MenuItem { text: "one" }
    @CLOSED@
  }
  Flickable {
    id: flick
    property real headRoom: 0
    width: 400; height: 300; contentHeight: column.height; clip: true; interactive: false
    Column {
      id: column
      Repeater {
        id: bubbleRepeater
        model: root.bubbles
        delegate: Item {
          id: bubbleRow
          required property int index
          readonly property bool hasCursor: root.bubbleCursor === index
          onHasCursorChanged: if (hasCursor) root.bubbleCursorItem = bubbleRow
          width: 400; height: 50
        }
      }
    }
  }
  TextArea {
    id: composeField
    y: 310; width: 400; height: 80
    @BOUNDARY@
    @FOCUS@
    @ESCAPE@
    @PRESSED@
  }
  TestCase {
    name: "BlipMessageKeys"
    when: windowShown
    function rows(n) { var out = []; for (var i = 0; i < n; i++) out.push({ guid: "m" + i, text: "message " + i }); return out }
    function init() {
      root.bubbles = rows(20); waitForRendering(flick)
      flick.contentY = flick.contentHeight - flick.height
      composeField.text = "hello there"; composeField.cursorPosition = 5
      composeField.forceActiveFocus(); root.did = []
    }
    function cleanup() { messageMenu.close(); tryCompare(messageMenu, "visible", false) }
    function inDraft(at) { return composeField.activeFocus && composeField.cursorPosition === at && root.bubbleCursor === -1 && composeField.text === "hello there" }

    function test_up_from_the_very_start() {
      keyClick(Qt.Key_Up)                                  // the first line: to its start, as before
      verify(inDraft(0))
      keyClick(Qt.Key_Up)
      compare(root.bubbleCursor, 19); verify(historyKeys.activeFocus)
      keyClick(Qt.Key_Up); keyClick("k"); compare(root.bubbleCursor, 17)
      keyClick("j"); compare(root.bubbleCursor, 18)
      keyClick(Qt.Key_Down); compare(root.bubbleCursor, 19)
      keyClick(Qt.Key_Down); verify(inDraft(0))            // and down again, out the way it came
    }
    function test_an_empty_draft_is_at_its_start() {
      composeField.text = ""
      keyClick(Qt.Key_Up); compare(root.bubbleCursor, 19)
    }
    function test_a_conversation_with_nothing_in_it() {
      root.bubbles = []; composeField.cursorPosition = 0
      keyClick(Qt.Key_Up); keyClick(Qt.Key_PageUp)
      verify(composeField.activeFocus)
    }
    function test_up_after_scrolling_back_starts_from_what_is_on_screen() {
      composeField.cursorPosition = 0; flick.contentY = 200
      keyClick(Qt.Key_Up)
      compare(root.bubbleCursor, 9); verify(flick.contentY < 210)   // not down at the newest
    }
    function test_page_up_from_any_caret_and_back_to_it_data() {
      return [{ tag: "enter", key: Qt.Key_Return }, { tag: "keypad", key: Qt.Key_Enter }, { tag: "escape", key: Qt.Key_Escape }, { tag: "tab", key: Qt.Key_Tab }]
    }
    function test_page_up_from_any_caret_and_back_to_it(row) {
      keyClick(Qt.Key_PageUp)
      compare(root.bubbleCursor, 14); verify(historyKeys.activeFocus)
      keyClick("k"); compare(root.bubbleCursor, 13)
      keyClick(Qt.Key_PageUp); verify(root.bubbleCursor < 13)
      keyClick(row.key)
      verify(inDraft(5)); compare(root.did, [])            // nothing sent, nothing opened, not left
      compare(flick.contentY, flick.contentHeight - flick.height)
      keyClick("!"); compare(composeField.text, "hello! there")
    }
    function test_the_ends() {
      keyClick(Qt.Key_PageUp); keyClick(Qt.Key_Home); compare(root.bubbleCursor, 0); compare(flick.contentY, 0)
      keyClick("k"); compare(root.bubbleCursor, 0)
      keyClick(Qt.Key_End); compare(root.bubbleCursor, 19)
      keyClick("j"); keyClick("j")                         // never into the draft, as a letter
      compare(root.bubbleCursor, 19); compare(composeField.text, "hello there")
    }
    function test_the_menu_data() {
      return [{ tag: "r", key: Qt.Key_R, mod: Qt.NoModifier }, { tag: "t", key: Qt.Key_T, mod: Qt.NoModifier }, { tag: "ctrl+e", key: Qt.Key_E, mod: Qt.ControlModifier }]
    }
    function test_the_menu(row) {
      keyClick(Qt.Key_PageUp); keyClick("j")
      keyClick(row.key, row.mod)
      tryCompare(messageMenu, "opened", true)
      compare(root.messageContext.guid, "m15"); verify(messageMenu.keyHints)
      keyClick(Qt.Key_Escape); tryCompare(messageMenu, "visible", false)
      tryCompare(historyKeys, "activeFocus", true); compare(root.bubbleCursor, 15)   // still on it
      keyClick("j"); compare(root.bubbleCursor, 16)
    }
    function test_actions() {
      keyClick(Qt.Key_PageUp)
      keyClick(Qt.Key_Space); keyClick("o"); keyClick(Qt.Key_C, Qt.ControlModifier)
      compare(root.did, ["open:m14", "open:m14", "copy:m14"])
      keyClick("x"); compare(composeField.text, "hello there")
      keyClick(Qt.Key_R, Qt.ControlModifier); compare(root.did[3], "reply:m14"); verify(composeField.activeFocus)
    }
    function test_a_reload_keeps_the_message_and_the_keyboard() {
      keyClick(Qt.Key_PageUp)
      var more = rows(20); more.unshift({ guid: "older" }); root.bubbles = more
      tryCompare(root, "bubbleCursor", 15); verify(historyKeys.activeFocus)
    }
    function test_a_message_that_goes_gives_the_keyboard_back() {
      keyClick(Qt.Key_PageUp)
      root.bubbles = rows(3)
      tryVerify(function() { return inDraft(5) })
    }
    function test_a_click_in_the_draft_ends_it() {
      keyClick(Qt.Key_PageUp)
      mouseClick(composeField, 5, 10)
      verify(composeField.activeFocus); compare(root.bubbleCursor, -1)
    }
    function test_enter_still_sends_from_the_draft() {
      keyClick(Qt.Key_Return); compare(root.did, ["send"])
    }
  }
}
'''


def main():
    runner = (os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
              or next((p for p in ("/usr/lib/qt6/bin/qmltestrunner", "/usr/lib/qt6/libexec/qmltestrunner")
                       if Path(p).is_file()), None))
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    keys = VIEW.index("  Item {\n    id: historyKeys")
    case = CASE
    for mark, text in {
        "@BUBBLES_CHANGED@": handler("onBubblesChanged: {", "property string bubbleCursorGuid"),
        "@FUNCTIONS@": "\n  ".join(function(n) for n in (
            "enterBubbles", "takeHistoryKeys", "settleHistoryKeys", "historyKey", "moveBubbleCursor", "pageBubbles",
            "revealBubbleCursor", "clearBubbleCursor", "restoreBubbleCursor", "leaveBubbles", "selectedBubble",
            "edgeVisible", "repeaterItems", "openMessageMenuAt")),
        "@KEYS@": "Item " + braces(VIEW, VIEW.index("{", keys)),
        "@CLOSED@": handler("onClosed: {", "id: messageMenu"),
        "@BOUNDARY@": function("moveAtBoundary", INPUT),
        "@FOCUS@": handler("onActiveFocusChanged: if (activeFocus) {", "id: composeField"),
        "@ESCAPE@": re.search(r"Keys\.onEscapePressed: .*leaveBubbles.*", VIEW).group(0),
        "@PRESSED@": handler("Keys.onPressed: (event) => {", "id: composeField"),
    }.items():
        assert mark in case, mark
        case = case.replace(mark, text)
    with tempfile.TemporaryDirectory(prefix="blip-message-keys-") as directory:
        folder = Path(directory)
        shutil.copy2(REPO / "MessageActions.mjs", folder)
        # what a cut function names from the theme
        (folder / "tst_message_keys.qml").write_text(case.replace(
            "  width: 400; height: 400\n",
            "  width: 400; height: 400\n  QtObject { id: style; function space(n) { return n } }\n", 1).replace("Style.space(", "style.space("))
        return subprocess.run(
            [runner, "-input", str(folder / "tst_message_keys.qml"), "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 "QT_QUICK_CONTROLS_STYLE": "Basic"}, check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
