#!/usr/bin/env python3
"""Walking a conversation's messages by key: Page Up from anywhere in the draft, or Up from its very start,
takes the keyboard to the messages; there j/k and the arrows walk them, r opens the tapback menu, t replies, and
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
import "Inbox.mjs" as Inbox
Item {
  id: root
  width: 400; height: 400
  property bool splitView: false
  property string shareUrl: ""
  property var replyTarget: null
  property var bubbles: []
  property string bubblesJson: ""
  property bool bubbleFocused: false
  property bool editOpen: false
  property var selectingBubble: null
  property var messageContext: null
  property var attachmentContext: null
  property int bubbleCursor: -1
  property Item bubbleCursorItem: null
  property string bubbleCursorGuid: ""
  onBubbleCursorChanged: bubbleCursorGuid = bubbleCursor >= 0 && bubbleCursor < bubbles.length ? String(bubbles[bubbleCursor].guid || "") : ""
  @BUBBLES_CHANGED@
  property var did: []
  QtObject { id: eventCard; property bool visible: false }
  QtObject { id: deleteCard; property bool visible: false }
  function act(what, b) { did = did.concat([what + (b ? ":" + b.guid : "")]) }
  signal navigationFocusRequested()
  function back() { act("back") }
  function send() { act("send") }
  function commitPeek() { }
  function closeShare() { shareUrl = "" }
  function shareKey(key) { return false }
  function startThreadSearch() { act("find") }
  function startPaste() { act("paste") }
  function showShortcuts() { act("sheet") }
  function openBubble(b) { act("open", b) }
  function askDelete(b) { act("delete", b) }
  // (the card itself: test-tapback-people-ui.py)
  QtObject { id: tapbackCard; property bool visible: false; property bool held: false; function close() { visible = false } }
  function showTapbacksOf(b) { act("who", b) }
  function forwardBubble(b) { act("forward", b) }
  function hasEvent(b) { return !!b && b.dated === true }
  function openEvent(u, b) { act("event" + u, b) }
  function trackBubble(b) { act("track", b); return true }
  function copyBubble(b) { act("copy", b) }
  function replyToBubble(b) { act("reply", b); leaveBubbles() }
  function sendAsText(b) { act("text", b) }
  function startEdit(b) { act("edit", b) }
  function quoteBubble(b) { act("quote", b); leaveBubbles() }
  function canQuoteBubble(b) { return b.text !== "" }
  // the host keeps the saved list; here it answers when the test says so
  property string note: ""
  property var savedMessages: []
  property var hostWidget: QtObject {
    property var asked: []
    function saveItem(guid, action) { asked = asked.concat([action + ":" + guid]) }
  }
  function scrollConversation(d) { flick.contentY = Math.max(0, Math.min(flick.contentHeight - flick.height, flick.contentY + d)) }
  @FUNCTIONS@
  @KEYS@
  @SAVED@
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
      root.askedSave = null; root.savedMessages = []; root.hostWidget.asked = []; root.note = ""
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
    function test_the_menu_knows_the_messages_one_page() {
      var page = "https://example.com/a"
      var cases = [[{ text: "see " + page }, page], [{ text: page + " " + page }, page], [{ text: page + " https://example.org/b" }, ""],
                   [{ text: page + "?s=42", link: { url: page } }, page], [{ text: "", link: { url: page } }, page], [{ text: "hello" }, ""]]
      for (var i = 0; i < cases.length; i++) {
        root.openMessageMenuAt(cases[i][0], null)
        compare(messageMenu.linkUrl, cases[i][1], JSON.stringify(cases[i][0]))
        messageMenu.close()
      }
      messageMenu.linkUrl = ""
      var one = { id: "7", mime: "image/png" }
      root.openMessageMenuAt({ text: "", attachments: [one] }, null); compare(root.attachmentContext, one); messageMenu.close()
      root.openMessageMenuAt({ text: "", attachments: [one, one] }, null); compare(root.attachmentContext, null); messageMenu.close()
    }
    function test_w_says_who_reacted_once_for_a_held_key() {
      keyClick(Qt.Key_PageUp); root.did = []; keyClick("w"); compare(root.did, ["who:m14"])
      compare(composeField.text, "hello there"); compare(root.bubbleCursor, 14)
    }
    function test_f_forwards_the_message() {
      keyClick(Qt.Key_PageUp); root.did = []; keyClick("f")
      compare(root.did.length, 1); compare(root.did[0].indexOf("forward:"), 0)
    }
    function test_the_menu_data() {
      return [{ tag: "r", key: Qt.Key_R, mod: Qt.NoModifier }, { tag: "ctrl+e", key: Qt.Key_E, mod: Qt.ControlModifier }]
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
    function test_t_replies_and_d_asks_to_delete() {
      keyClick(Qt.Key_PageUp); keyClick("t"); compare(root.did, ["reply:m14"])
      keyClick(Qt.Key_PageUp); root.did = []; keyClick(Qt.Key_T, Qt.ShiftModifier); compare(root.did, ["text:m14"])
      keyClick(Qt.Key_Escape)
      keyClick(Qt.Key_PageUp); root.did = []; keyClick("d"); keyClick(Qt.Key_Delete)
      compare(root.did, ["delete:m14", "delete:m14"])
    }
    function test_edit_shortcut_is_distinct_from_the_menu() {
      keyClick(Qt.Key_PageUp)
      keyClick(Qt.Key_E, Qt.ControlModifier | Qt.ShiftModifier)
      compare(root.did, ["edit:m14"])
      verify(!messageMenu.visible)
      compare(composeField.text, "hello there")
    }
    function test_actions() {
      keyClick(Qt.Key_PageUp)
      keyClick(Qt.Key_Space); keyClick("o"); keyClick(Qt.Key_C, Qt.ControlModifier)
      compare(root.did, ["open:m14", "open:m14", "copy:m14"])
      keyClick("x"); compare(composeField.text, "hello there")
      keyClick("?"); compare(root.did.pop(), "sheet")
      keyClick(Qt.Key_Q, Qt.ControlModifier); compare(root.did[3], "quote:m14"); verify(composeField.activeFocus)
      keyClick(Qt.Key_PageUp); keyClick(Qt.Key_Q, Qt.ControlModifier | Qt.ShiftModifier)
      compare(root.did[4], "reply:m14")
    }
    function test_saving_and_reminding_say_so_once_it_is_done() {
      var ctrl = Qt.ControlModifier, both = Qt.ControlModifier | Qt.ShiftModifier
      keyClick(Qt.Key_PageUp)
      keyClick(Qt.Key_R, ctrl); compare(root.hostWidget.asked, ["hour:m14"])
      root.savedMessages = []; compare(root.note, "")       // the list came back without it: not done yet
      root.savedMessages = [{ guid: "m14", due: 5, starred: false }]; compare(root.note, "Reminder set for 1 hour")
      keyClick(Qt.Key_R, both); compare(root.hostWidget.asked.length, 1); compare(root.note, "Reminder already set")
      keyClick(Qt.Key_R, ctrl); compare(root.hostWidget.asked[1], "clear:m14")
      root.savedMessages = []; compare(root.note, "Reminder cancelled")
      keyClick(Qt.Key_R, both); compare(root.hostWidget.asked[2], "day:m14")
      root.savedMessages = [{ guid: "m14", due: 9, starred: false }]; compare(root.note, "Reminder set for 24 hours")
      keyClick(Qt.Key_S, ctrl); compare(root.hostWidget.asked[3], "star:m14")
      root.savedMessages = [{ guid: "m14", due: 9, starred: true }]; compare(root.note, "saved")
      keyClick(Qt.Key_S, ctrl)
      root.savedMessages = [{ guid: "m14", due: 9, starred: false }]; compare(root.note, "Removed from Saved")
      compare(root.bubbleCursor, 14); verify(historyKeys.activeFocus)   // still on it for the next key
      compare(composeField.text, "hello there")
    }
    function test_e_makes_an_event_only_of_a_message_with_a_day() {
      var some = rows(20); some[13].dated = true; root.bubbles = some
      waitForRendering(flick)
      keyClick(Qt.Key_PageUp); compare(root.bubbleCursor, 14)
      keyClick("e"); compare(root.did, [])
      keyClick("k"); keyClick("e")
      compare(root.did, ["event:" + some[13].guid]); compare(composeField.text, "hello there")
    }
    function test_p_tracks_the_package_of_the_message() {
      keyClick(Qt.Key_PageUp); compare(root.bubbleCursor, 14)
      keyClick("p"); compare(root.did, ["track:" + root.bubbles[14].guid])
      compare(composeField.text, "hello there")
    }
    function test_a_withdrawn_message_is_not_saved() {
      root.bubbles = [{ guid: "gone", text: "", retracted: true }]
      keyClick(Qt.Key_PageUp); keyClick(Qt.Key_S, Qt.ControlModifier); keyClick(Qt.Key_Q, Qt.ControlModifier)
      compare(root.hostWidget.asked, []); compare(root.did, [])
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
            "edgeVisible", "repeaterItems", "openMessageMenuAt", "allUrls", "canSaveBubble", "savedRow", "saveBubble")),
        "@SAVED@": "property var askedSave: null\n  " + handler("onSavedMessagesChanged: {", "property var askedSave"),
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
        shutil.copy2(REPO / "Inbox.mjs", folder)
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
