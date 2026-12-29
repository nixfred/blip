#!/usr/bin/env python3
"""Whose tapback is whose: rest the pointer on a message's pill, click it, or press w on the selected message.

The card (TapbackPeople.qml), the avatars, the message menu, the pill and the view's own functions and message keys are
the shipping code, under real pointer events and keys. The rows, the draft and the theme are stand-ins; every person is
invented. --screenshot PATH saves the card over a pill of three."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
VIEW = (REPO / "BlipView.qml").read_text()


def braces(source, begin):
    depth = 0
    for end in range(begin, len(source)):
        depth += {"{": 1, "}": -1}.get(source[end], 0)
        if depth == 0:
            return source[begin:end + 1]
    raise ValueError("unbalanced")


def cut(marker):
    at = VIEW.index(marker)
    assert VIEW.count(marker) == 1, marker
    return VIEW[at:VIEW.index("{", at)] + braces(VIEW, VIEW.index("{", at))


FUNCTIONS = ["tapbackRow", "tapbackPeople", "tapbackNames", "pillEntered", "pillLeft", "pillPressed", "pillOf", "showTapbacksOf",
             "historyKey", "takeHistoryKeys", "openMessageMenuAt"]
CASE = r'''import QtQuick
import QtQuick.Controls
import QtTest
import qs.Commons
import qs.Commons as Commons
import "MessageActions.mjs" as MessageActions
import "TapbackActions.mjs" as TapbackActions
Rectangle {
  id: root
  width: 420; height: 560
  color: Commons.Color.background
  property color foreground: "#d8dee9"
  property color accent: "#0a84ff"
  property color mineFill: "#0a84ff"
  property color theirsFill: "#33ffffff"
  property string fontFamily: "sans-serif"
  property int fontBody: 13
  property int fontBodySmall: 12
  property int fontEmoji: 18
  property int avatarSize: 56
  property bool surfaceOpen: true
  property var avatarFiles: ({})
  property var asked: []
  function requestAvatar(h) { if (h !== "" && asked.indexOf(h) < 0) asked = asked.concat([h]) }
  function setAvatar(h, url) {}
  readonly property var crew: [{ handle: "+15550100001", name: "Ava Brooks" }, { handle: "+15550100002", name: "Dev Shah" }, { handle: "+15550100003", name: "Mara Lindqvist-Okonkwo" }]
  property var active: ({ chat: "chat900000000000000001", handle: "+15550100002", name: "Trail Crew", participants: crew })
  property bool activeIsGroup: true
  property var replyTarget: null
  property var messageContext: null
  property var attachmentContext: null
  property var bubbles: []
  property int bubbleCursor: -1
  property Item bubbleCursorItem: null
  property var did: []
  function act(what) { did = did.concat([what]) }
  function selectedBubble() { return bubbleCursor >= 0 ? bubbles[bubbleCursor] : null }
  function shareKey(key) { return false }
  function moveBubbleCursor(d) { bubbleCursor = Math.max(0, Math.min(bubbles.length - 1, bubbleCursor + d)) }
  function leaveBubbles() { act("left") }
  function openBubble(b) { act("open") }
  function hasEvent(b) { return false }
  function allUrls(t) { return [] }
  function scrollConversation(d) { flick.contentY = Math.max(0, Math.min(flick.contentHeight - flick.height, flick.contentY + d)) }
  @FUNCTIONS@
  @PILL@
  Item { id: historyKeys; Keys.onPressed: function(event) { if (root.historyKey(event)) event.accepted = true } }
  Flickable {
    id: flick
    property real headRoom: 40
    y: 0; width: 420; height: 480; contentHeight: content.height; interactive: false; clip: true
    Item {
      id: content
      width: 420; height: column.height
      Column {
        id: column
        topPadding: 40
        Repeater {
          id: bubbleRepeater
          model: root.bubbles
          delegate: Item {
            id: bubbleRow
            required property var modelData
            required property int index
            readonly property bool mine: modelData.from_me === true
            property Item pill: null
            readonly property bool hasCursor: root.bubbleCursor === index
            onHasCursorChanged: if (hasCursor) root.bubbleCursorItem = bubbleRow
            width: 420; height: modelData.tall || 80
            Rectangle {
              x: bubbleRow.mine ? 200 : 20; y: 34; width: 200; height: 40; radius: 16
              color: bubbleRow.mine ? root.mineFill : root.theirsFill
              TapHandler { onTapped: root.act("bubble") }
              TapHandler { acceptedButtons: Qt.RightButton; onTapped: root.act("menu") }
              TapbackPill { mine: bubbleRow.mine; tapbacks: bubbleRow.modelData.tapbacks || []; row: bubbleRow }
              // a message has one pill on show and others that are not: a picture's, a link card's
              TapbackPill { visible: false; tapbacks: bubbleRow.modelData.tapbacks || []; row: bubbleRow }
            }
          }
        }
      }
    }
  }
  TextArea { id: composeField; y: 490; width: 420; height: 60; Keys.onEscapePressed: root.act("back") }
  TapbackPeople { id: tapbackCard; view: root; list: flick; palette.window: Commons.Color.background }
  MessageMenu {
    id: messageMenu
    canSeeWho: !!root.messageContext && (root.messageContext.tapbacks || []).length > 0
    onWhoRequested: if (root.messageContext) Qt.callLater(root.showTapbacksOf, root.messageContext)
    onClosed: { root.messageContext = null; if (keyHints) historyKeys.forceActiveFocus() }
  }
  TestCase {
    name: "BlipTapbackPeople"
    when: windowShown
    readonly property var three: [{ emoji: "👍", from_me: false, by: "Dev Shah" }, { emoji: "👍", from_me: true, by: null }, { emoji: "❤️", from_me: false, by: "Ava Brooks" }]
    function rows() {
      var out = []
      for (var i = 0; i < 12; i++) out.push({ guid: "m" + i, from_me: false, tapbacks: [] })
      out[2].tapbacks = three
      out[4].tapbacks = [{ emoji: "😂", from_me: false, by: "Mara Lindqvist-Okonkwo" }]; out[4].from_me = true
      return out
    }
    function lay(list) { root.bubbles = list; waitForRendering(flick) }
    function init() {
      root.active = { chat: "chat900000000000000001", handle: "+15550100002", name: "Trail Crew", participants: root.crew }
      root.activeIsGroup = true; root.replyTarget = null; root.bubbleCursor = -1; root.bubbleCursorItem = null
      mouseMove(root, 5, 5)
      lay(rows()); flick.contentY = 0
      composeField.text = ""; composeField.forceActiveFocus(); root.did = []; root.asked = []
    }
    function cleanup() { messageMenu.close(); tapbackCard.close(); mouseMove(root, 5, 5); tryCompare(tapbackCard, "visible", false) }
    function pill(i) { var p = bubbleRepeater.itemAt(i).pill; verify(p, "the row knows its pill"); return p }
    function to(p) { mouseMove(p, p.width / 2, p.height / 2) }
    // A pointer is on what it presses. Pressed out of nowhere, a MouseArea never hears that it was left again.
    function click(p) { to(p); mouseClick(p) }
    function names() { return tapbackCard.people.map(function(p) { return p.emoji + p.name }) }
    function up() { return tapbackCard.visible && tapbackCard.held }
    function drawn() {
      var out = []
      var all = tapbackCard.contentItem.contentItem.children
      for (var i = 0; i < all.length; i++) if (all[i].objectName === "blipTapbackPerson") out.push(findChild(all[i], "blipTapbackName"))
      return out
    }
    /** Over its pill or under it, near it, and inside the view. */
    function inPlace(p) {
      var at = p.mapToItem(root, 0, 0), c = tapbackCard
      verify(c.x >= 0 && c.y >= 0 && c.x + c.width <= root.width && c.y + c.height <= root.height, "inside the view: " + [c.x, c.y, c.width, c.height])
      verify(Math.abs(c.y + c.height + c.gap - at.y) <= 1 || Math.abs(c.y - at.y - p.height - c.gap) <= 1, "beside the pill: " + [c.y, c.height, at.y])
      verify(c.x <= at.x + p.width / 2 && c.x + c.width >= at.x + p.width / 2, "its pill is within its width")
    }

    function test_resting_on_a_pill_says_whose_they_are_until_the_pointer_leaves() {
      to(pill(2)); verify(!tapbackCard.visible)                       // passing over it is not resting on it
      tryCompare(tapbackCard, "visible", true); verify(!tapbackCard.held)
      compare(names(), ["👍Dev Shah", "👍You", "❤️Ava Brooks"])        // the pill's own order
      compare(drawn().map(function(t) { return t.text }), ["Dev Shah", "You", "Ava Brooks"])
      for (var i = 0; i < 3; i++) verify(!drawn()[i].truncated, "a name has the room it needs")
      inPlace(pill(2)); verify(composeField.activeFocus)
      compare(root.asked.sort(), ["+15550100001", "+15550100002"])    // whose photos, and nobody else's
      if (SHOT !== "") { wait(120); grabImage(root).save(SHOT) }
      mouseMove(root, 5, 5); tryCompare(tapbackCard, "visible", false)
    }
    function test_passing_over_a_pill_shows_nothing() {
      to(pill(2)); wait(60); mouseMove(root, 5, 5); wait(400)
      verify(!tapbackCard.visible)
    }
    function test_the_pointer_may_go_on_to_the_card() {
      to(pill(2)); tryCompare(tapbackCard, "visible", true)
      mouseMove(root, tapbackCard.x + 20, tapbackCard.y + tapbackCard.height / 2); wait(400)
      verify(tapbackCard.visible)
      mouseMove(root, 5, 5); tryCompare(tapbackCard, "visible", false)
    }
    function test_from_one_pill_to_another() {
      to(pill(2)); tryCompare(tapbackCard, "visible", true)
      to(pill(4)); tryCompare(tapbackCard, "guid", "m4")
      compare(names(), ["😂Mara Lindqvist-Okonkwo"]); inPlace(pill(4))
      wait(300); verify(tapbackCard.visible)                          // leaving the first one does not take the second away
    }
    function test_a_click_keeps_it_and_a_second_one_puts_it_away() {
      click(pill(2)); verify(up()); inPlace(pill(2))
      compare(root.did, [])                                           // the message under it was not pressed
      mouseMove(root, 5, 5); wait(400); verify(up())
      click(pill(2)); verify(!tapbackCard.visible); wait(400); verify(!tapbackCard.visible)
      click(pill(2)); verify(up())                               // and a third brings it back
      click(pill(4)); verify(up()); compare(tapbackCard.guid, "m4")
      mouseClick(root, 210, 520); tryCompare(tapbackCard, "visible", false)
    }
    function test_a_click_while_it_shows_by_itself_keeps_it() {
      to(pill(2)); tryCompare(tapbackCard, "visible", true)
      click(pill(2)); verify(up())
    }
    function test_a_right_click_is_still_the_messages() {
      var p = pill(2); to(p); mouseClick(p, 4, p.height - 3, Qt.RightButton)
      compare(root.did, ["menu"]); verify(!tapbackCard.visible)
    }
    function test_the_draft_keeps_the_keyboard_and_esc_puts_only_the_card_away() {
      click(pill(2)); verify(up())
      keyClick("h"); keyClick("i"); compare(composeField.text, "hi"); verify(up())
      keyClick(Qt.Key_Escape); verify(!tapbackCard.visible); compare(root.did, [])
      keyClick(Qt.Key_Escape); compare(root.did, ["back"])            // the next one is the draft's own again
    }
    function test_esc_is_not_taken_by_a_card_the_pointer_brought() {
      to(pill(2)); tryCompare(tapbackCard, "visible", true)
      keyClick(Qt.Key_Escape); compare(root.did, ["back"])
    }
    function select(i) { root.bubbleCursor = i; root.takeHistoryKeys(); verify(historyKeys.activeFocus) }
    function test_w_on_the_selected_message_data() {
      return [{ tag: "w", key: Qt.Key_W }, { tag: "esc", key: Qt.Key_Escape }, { tag: "enter", key: Qt.Key_Return }, { tag: "space", key: Qt.Key_Space }]
    }
    function test_w_on_the_selected_message(row) {
      select(2); keyClick("w"); verify(up()); compare(names().length, 3); inPlace(pill(2))
      keyClick(row.key); verify(!tapbackCard.visible)
      compare(root.did, []); compare(root.bubbleCursor, 2); verify(historyKeys.activeFocus)   // still on the message
    }
    function test_any_other_key_does_what_it_does_and_the_card_is_gone() {
      select(2); keyClick("w"); verify(up())
      keyPress(Qt.Key_Shift); keyRelease(Qt.Key_Shift); verify(up())
      keyClick("j"); verify(!tapbackCard.visible); compare(root.bubbleCursor, 3)
      keyClick("w"); verify(!tapbackCard.visible)                     // nobody reacted to this one
      keyClick("j"); keyClick("w"); verify(up()); compare(tapbackCard.guid, "m4")
    }
    function test_w_brings_the_pill_of_a_long_message_into_view() {
      var list = rows(); list[2].tall = 900; lay(list)
      flick.contentY = 700; select(2); keyClick("w"); verify(up())
      var y = pill(2).mapToItem(flick, 0, 0).y
      verify(y >= flick.headRoom && y < flick.height, "at " + y); inPlace(pill(2))
    }
    function test_from_the_menu() {
      select(2); root.openMessageMenuAt(root.bubbles[2], root.bubbleCursorItem); tryCompare(messageMenu, "opened", true)
      keyClick("w"); tryCompare(messageMenu, "visible", false)
      tryVerify(up); compare(tapbackCard.guid, "m2")
      verify(historyKeys.activeFocus); keyClick("w"); verify(!tapbackCard.visible)
      root.openMessageMenuAt(root.bubbles[3], null); tryCompare(messageMenu, "opened", true)
      verify(!messageMenu.canSeeWho)                                  // nobody reacted: no such row
      keyClick("w"); verify(messageMenu.visible)
    }
    function test_it_goes_with_its_message_and_away_with_it() {
      click(pill(4)); mouseMove(root, 5, 5); var y = tapbackCard.y
      flick.contentY = 30; compare(tapbackCard.y, y - 30); inPlace(pill(4))
      flick.contentY = 480; verify(!tapbackCard.visible)
    }
    function test_a_pill_beside_the_header_is_in_view_too() {
      flick.contentY = pill(2).mapToItem(content, 0, 0).y - 8; verify(pill(2).mapToItem(flick, 0, 20).y < flick.headRoom)
      to(pill(2)); tryCompare(tapbackCard, "visible", true); inPlace(pill(2))
    }
    function test_a_reload_builds_the_rows_again_and_it_stays() {
      click(pill(2)); mouseMove(root, 5, 5)
      var x = tapbackCard.x, y = tapbackCard.y, list = rows()
      list[2].tapbacks = three.concat([{ emoji: "😂", from_me: false, by: "Mara Lindqvist-Okonkwo" }])
      root.bubbles = list
      tryCompare(tapbackCard, "pill", null, 0); verify(up())
      tryVerify(function() { return names().length === 4 }); verify(up()); inPlace(pill(2))
      compare(drawn().length, 4)
      root.bubbles = rows().slice(3); tryCompare(tapbackCard, "visible", false)              // the message went
    }
    function test_the_last_one_taken_back_leaves_nothing_to_say() {
      click(pill(4)); verify(up())
      var list = rows(); list[4].tapbacks = []; root.bubbles = list
      tryCompare(tapbackCard, "visible", false)
    }
    function test_one_to_one() {
      root.activeIsGroup = false; root.active = { chat: "+15550100001", handle: "+15550100001", name: "Ava Brooks" }
      var list = rows(); list[2].tapbacks = [{ emoji: "❤️", from_me: false, by: "ava@example.com" }]; lay(list)
      click(pill(2)); compare(tapbackCard.people[0].handle, "+15550100001"); compare(root.asked, ["+15550100001"])
    }
    function test_a_crowd_stays_inside_the_view_and_scrolls() {
      var many = []; for (var i = 0; i < 40; i++) many.push({ emoji: "🎉", from_me: false, by: "Person Number " + i })
      var list = rows(); list[2].tapbacks = many; lay(list)
      root.showTapbacksOf(root.bubbles[2]); verify(up())
      verify(tapbackCard.height <= root.height * 0.6 + 1 && tapbackCard.y >= 0 && tapbackCard.y + tapbackCard.height <= root.height)
      verify(tapbackCard.contentItem.interactive)
    }
    function test_a_long_name_is_cut_not_the_emoji() {
      var list = rows(); list[4].tapbacks = [{ emoji: "👍", from_me: false, by: new Array(30).join("Wolfeschlegel ") }]; lay(list)
      click(pill(4)); verify(drawn()[0].truncated); verify(tapbackCard.x >= 0 && tapbackCard.x + tapbackCard.width <= root.width)
    }
    function test_not_over_a_menu_or_a_reply() {
      root.replyTarget = { guid: "m2" }; to(pill(2)); wait(400); verify(!tapbackCard.visible)
    }
    function test_the_pill_says_it_to_a_screen_reader() {
      compare(findChild(pill(2), "blipTapbackPress").Accessible.name, "Tapbacks: 👍 Dev Shah, 👍 You, ❤️ Ava Brooks")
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
    shot = str(Path(sys.argv[sys.argv.index("--screenshot") + 1]).resolve()) if "--screenshot" in sys.argv else ""
    case = (CASE.replace("@FUNCTIONS@", "\n  ".join(cut(f"function {name}(") for name in FUNCTIONS))
            .replace("@PILL@", cut("component TapbackPill: Rectangle")).replace("SHOT", f'"{shot}"'))
    with tempfile.TemporaryDirectory(prefix="blip-who-") as directory:
        folder = Path(directory)
        for name in ("TapbackPeople.qml", "ThreadAvatar.qml", "GroupAvatar.qml", "Monogram.qml", "MessageMenu.qml", "ReactionPicker.qml", "EmojiSearchField.qml",
                     "EmojiCategory.qml", "GroupAvatar.mjs", "AvatarSize.mjs", "TapbackActions.mjs", "EmojiPicker.mjs", "MessageActions.mjs"):
            shutil.copy2(REPO / name, folder)
        shutil.copytree(REPO / "icons", folder / "icons")
        commons = folder / "modules/qs/Commons"
        commons.mkdir(parents=True)
        (commons / "qmldir").write_text("module qs.Commons\nsingleton Style 1.0 Style.qml\nsingleton Color 1.0 Color.qml\n")
        (commons / "Style.qml").write_text("pragma Singleton\nimport QtQuick\nQtObject { function space(n) { return n } }\n")
        (commons / "Color.qml").write_text('pragma Singleton\nimport QtQuick\nQtObject { property color background: "#2e3440" }\n')
        (folder / "tst_who.qml").write_text(case)
        return subprocess.run(
            [runner, "-import", str(folder / "modules"), "-input", str(folder / "tst_who.qml"), "-platform", "offscreen",
             *(f"BlipTapbackPeople::{a}" for a in sys.argv[1:] if a.startswith("test_"))],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120).returncode


if __name__ == "__main__":
    raise SystemExit(main())
