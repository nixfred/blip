#!/usr/bin/env python3
"""Exercise the shipping reaction picker with synthetic data in isolated QtTest.

Also the emoji used lately: a row of them under the classics, they lead the grid, and a tapback
given through the view's own sendTapback counts as a use.

No Blip host, bridge, message database, network, or real desktop keys are used.
Optionally save a PNG with --screenshot PATH for visual inspection.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


HARNESS = '''import QtQuick
import QtQuick.Controls
import QtTest
import "."
import "TapbackActions.mjs" as TapbackActions
import "EmojiPicker.mjs" as EmojiPicker
import "SourceId.mjs" as SourceId
Rectangle {
    id: root
    width: 380; height: 680
    color: "#202126"
    // ---- the view's own tapback send and its list of emoji used lately
    property var active: ({ chat: "+15550100001" })
    property bool activeIsGroup: false
    property string note: ""
    property var hostWidget: fakeHost
@VIEW@
    function sendTapback(message, kind) { @SEND@ }
    function noteEmojiUse(emoji) { @NOTE@ }
    QtObject {
        id: fakeHost
        property bool tapbacks: true
        property bool tapbackRunning: false
        property string binDir: "/nonexistent/bin"
        property bool starts: true
        property var ran: []
        function takeTapbackFailure(chat) { return "" }
        function runTapback(chat, argv, stdin) { if (starts) ran = ran.concat([{ chat: chat, argv: argv, stdin: stdin }]); return starts }
    }
    ReactionPicker {
        id: picker
        width: 314
        palette.window: "#292a30"
        palette.windowText: "#f4f4f5"
        palette.text: "#f4f4f5"
        palette.base: "#202126"
        palette.highlight: "#0a84ff"
        font.pixelSize: 13
    }
    MessageMenu {
        id: menu
        tapbacksShown: true
        canQuote: true
        canCopy: true
        palette: picker.palette
        font: picker.font
    }
    SignalSpy { id: choice; target: picker; signalName: "chosen" }
    SignalSpy { id: glyph; target: picker; signalName: "emojiChosen" }
    TestCase {
        name: "ReactionPicker"
        when: windowShown
        function init() {
            menu.close()
            picker.visible = true
            picker.showClassics = true
            picker.busy = false
            picker.currentKind = ""
            picker.first = []
            menu.reactionFirst = []
            picker.reset(true)
            picker.forceActiveFocus()
            choice.clear(); glyph.clear()
            root.emojiRecentsLocal = []
            root.pendingTapback = null
            root.note = ""
            fakeHost.starts = true
            fakeHost.ran = []
        }
        // ---- the emoji used lately ----
        function gridEmoji(grid, n) {
            var out = []
            for (var i = 0; i < n && i < grid.count; i++) out.push(grid.model[i].emoji)
            return out
        }
        /** The row's cells, once the column has put the row under the strip (a frame after it shows). */
        function recentRow(inside) {
            var row = findChild(inside, "reactionRecentRow")
            tryVerify(function() { return row.visible && row.y >= 44 })
            var out = []
            for (var i = 0; i < row.children.length; i++) if (row.children[i].objectName === "reactionRecent") out.push(row.children[i])
            return out
        }
        function test_no_row_and_the_plain_grid_until_something_was_used() {
            var row = findChild(picker, "reactionRecentRow")
            compare(row.visible, false)
            compare(row.height, 0)
            tryCompare(picker, "implicitHeight", 44)       // the strip alone, once the last case's grid is folded away
            var bare = picker.implicitHeight
            picker.first = ["🚀"]
            verify(row.visible)
            tryVerify(function() { return picker.implicitHeight > bare })
            picker.first = []
            tryCompare(picker, "implicitHeight", bare)
            picker.expanded = true
            var grid = findChild(picker, "reactionEmojiGrid")
            compare(gridEmoji(grid, 3), ["😀", "😃", "😄"])
            picker.first = "🚀"                      // not a list: nothing leads
            compare(picker.lead, [])
        }
        function test_a_row_of_them_sits_under_the_classics_without_the_classics() {
            // the order the view gives: most used first; ❤️ 👍 😂 are tapbacks of the strip above
            picker.first = ["👍", "🚀", "❤️", "🎉", "😂", "🦀", "🔥", "😀", "🙏", "💯", "👀", "🤔"]
            compare(picker.lead, ["🚀", "🎉", "🦀", "🔥", "😀", "🙏", "💯", "👀", "🤔"])
            var cells = recentRow(picker)
            compare(cells.length, 7)
            var shown = []
            for (var i = 0; i < cells.length; i++) shown.push(cells[i].modelData)
            compare(shown, ["🚀", "🎉", "🦀", "🔥", "😀", "🙏", "💯"])
            // the row fits the strip: seven across, inside the picker
            verify(cells[6].x + cells[6].width <= picker.width + 1)
            mouseClick(cells[1])
            compare(choice.count, 1)
            compare(choice.signalArguments[0][0], "emoji:🎉")
            compare(glyph.signalArguments[0][0], "🎉")
            // the one already on the message is marked, as a classic is
            picker.currentKind = "emoji:🦀"
            compare(cells[2].selected, true)
            compare(cells[1].selected, false)
            // one at a time
            picker.busy = true
            mouseClick(cells[0])
            compare(choice.count, 1)
        }
        function test_the_grid_leads_with_them_and_the_row_makes_way() {
            picker.first = ["👍", "🚀", "🎉"]
            var row = findChild(picker, "reactionRecentRow")
            verify(row.visible)
            picker.cursor = 6
            picker.forceActiveFocus(); keyClick(Qt.Key_Return)
            verify(picker.expanded)
            compare(row.visible, false)
            var grid = findChild(picker, "reactionEmojiGrid")
            compare(gridEmoji(grid, 4), ["🚀", "🎉", "😀", "😃"])
            // each emoji once: 🚀 is not also at its place in the catalogue
            var seen = 0
            for (var i = 0; i < grid.count; i++) if (grid.model[i].emoji === "🚀") seen++
            compare(seen, 1)
            // a search keeps only the matching ones in front
            var search = findChild(picker, "reactionEmojiSearch")
            search.text = "party"
            compare(grid.model[0].emoji, "🎉")
            search.text = ""
            // the keyboard reaches them: Down from the search field, Enter
            search.forceActiveFocus(); keyClick(Qt.Key_Down)
            grid.forceActiveFocus(); keyClick(Qt.Key_Return)
            compare(choice.signalArguments[0][0], "emoji:🚀")
        }
        function test_the_composers_picker_keeps_the_classics_in_its_lead() {
            picker.showClassics = false
            picker.first = ["👍", "🚀"]
            picker.reset(false)
            compare(picker.lead, ["👍", "🚀"])
            compare(picker.quick, [])
            compare(findChild(picker, "reactionRecentRow").visible, false)
            compare(gridEmoji(findChild(picker, "reactionEmojiGrid"), 3), ["👍", "🚀", "😀"])
        }
        function test_the_menu_hands_its_list_to_the_row() {
            picker.visible = false
            menu.reactionFirst = ["🚀", "👍", "🎉"]
            menu.popup(root, 20, 200)
            tryVerify(function() { return menu.visible })
            var inner = findChild(menu, "blipReactionPicker")
            tryVerify(function() { return inner.height > 80 })
            var cells = recentRow(inner)
            compare(cells.length, 2)
            compare(cells[0].modelData, "🚀")
            var asked = []
            var take = function(kind) { asked.push(kind) }
            menu.tapbackRequested.connect(take)
            mouseClick(cells[1])
            menu.tapbackRequested.disconnect(take)
            compare(asked, ["emoji:🎉"])
            tryVerify(function() { return !menu.visible })
        }
        // ---- a tapback given is an emoji used: the view's own sendTapback ----
        function bubble(mine) {
            return { guid: "p:0/11111111-2222-3333-4444-555555555555", text: "dinner?", from_me: false, pending: false,
                     tapbacks: mine ? [{ emoji: mine, from_me: true }] : [] }
        }
        function test_a_tapback_given_counts_and_one_taken_back_does_not() {
            verify(TapbackActions.canTapback(bubble(""), false))
            root.sendTapback(bubble(""), "like")
            compare(fakeHost.ran.length, 1)
            compare(root.emojiRecents, [{ emoji: "👍", count: 1 }])
            root.pendingTapback = null
            root.sendTapback(bubble(""), "emoji:🎉")
            compare(root.emojiRecents, [{ emoji: "🎉", count: 1 }, { emoji: "👍", count: 1 }])
            root.pendingTapback = null
            // a heart is the same heart however the bridge spells it
            root.sendTapback(bubble(""), "love")
            root.pendingTapback = null
            root.noteEmojiUse("\u2764")
            compare(root.emojiRecents[0], { emoji: "\u2764\uFE0F", count: 2 })
            // taking 👍 back off a message is not a use
            root.sendTapback(bubble("👍"), "like")
            compare(fakeHost.ran.length, 4)
            compare(root.emojiRecents.length, 3)
            compare(root.emojiRecents[0].emoji, "\u2764\uFE0F")
            root.pendingTapback = null
            // changing it to another one is
            root.sendTapback(bubble("👍"), "laugh")
            compare(root.emojiRecents[0], { emoji: "😂", count: 1 })
            // what leads everywhere: the composer's order, and the row without the strip's six
            picker.first = root.emojiFirst
            compare(root.emojiFirst, ["\u2764\uFE0F", "😂", "🎉", "👍"])
            compare(picker.lead, ["🎉"])
        }
        function test_a_tapback_that_did_not_go_counts_nothing() {
            fakeHost.starts = false
            root.sendTapback(bubble(""), "like")
            compare(root.pendingTapback, null)
            compare(root.emojiRecents, [])
            fakeHost.starts = true
            // busy, switched off, or a bubble that takes none: nothing runs, nothing counts
            root.pendingTapback = { chat: "x" }
            root.sendTapback(bubble(""), "like")
            root.pendingTapback = null
            fakeHost.tapbacks = false
            root.sendTapback(bubble(""), "like")
            fakeHost.tapbacks = true
            root.sendTapback({ guid: "", text: "", from_me: false, tapbacks: [] }, "like")
            root.sendTapback(bubble(""), "not a reaction")
            compare(fakeHost.ran.length, 0)
            compare(root.emojiRecents, [])
        }
        function test_classic_number_keys_and_busy_gate() {
            var kinds = ["love", "like", "dislike", "laugh", "emphasize", "question"]
            for (var n = 0; n < 6; n++) {
                picker.forceActiveFocus(); keyClick(Qt.Key_1 + n)
                compare(choice.signalArguments[n][0], kinds[n])
            }
            compare(choice.count, 6)
            picker.busy = true
            picker.forceActiveFocus(); keyClick(Qt.Key_1)
            compare(choice.count, 6)
        }
        function test_more_focus_search_and_exact_choice() {
            picker.cursor = 6
            picker.forceActiveFocus(); keyClick(Qt.Key_Return)
            verify(picker.expanded)
            var search = findChild(picker, "reactionEmojiSearch")
            var grid = findChild(picker, "reactionEmojiGrid")
            tryVerify(function() { return search.activeFocus })
            search.text = "👩🏽‍💻"
            tryCompare(grid, "count", 1)
            search.forceActiveFocus(); keyClick(Qt.Key_Return)
            compare(choice.signalArguments[0][0], "emoji:👩🏽‍💻")
            compare(glyph.signalArguments[0][0], "👩🏽‍💻")
        }
        function test_grid_navigation_and_choice() {
            picker.expanded = true
            var search = findChild(picker, "reactionEmojiSearch")
            var grid = findChild(picker, "reactionEmojiGrid")
            search.text = "rocket"
            search.forceActiveFocus()
            tryCompare(grid, "count", 1)
            search.forceActiveFocus(); keyClick(Qt.Key_Down)
            verify(grid.activeFocus)
            grid.forceActiveFocus(); keyClick(Qt.Key_Return)
            compare(glyph.count, 1)
            compare(glyph.signalArguments[0][0], "🚀")
        }
        function test_composer_has_catalogue_without_classic_strip() {
            picker.showClassics = false
            picker.reset(false)
            verify(picker.expanded)
            var search = findChild(picker, "reactionEmojiSearch")
            var grid = findChild(picker, "reactionEmojiGrid")
            search.text = "rocket"
            tryCompare(grid, "count", 1)
            search.forceActiveFocus()
            search.forceActiveFocus(); keyClick(Qt.Key_Return)
            compare(glyph.count, 1)
            compare(glyph.signalArguments[0][0], "🚀")
        }
        function test_menu_expansion_remains_in_window() {
            picker.visible = false
            menu.popup(root, 20, 620)
            tryVerify(function() { return menu.visible })
            var inner = findChild(menu, "blipReactionPicker")
            verify(inner !== null)
            inner.cursor = 6
            inner.forceActiveFocus()
            inner.forceActiveFocus(); keyClick(Qt.Key_Return)
            tryVerify(function() { return inner.expanded })
            wait(80)
            verify(menu.height > 400)
            // Popup's visual item is fitted independently of requested x/y.
            var visual = menu.contentItem.mapToItem(root, 0, 0)
            verify(visual.y >= 0)
            verify(visual.y + menu.contentItem.height <= root.height + 1)
            @SCREENSHOT@
        }
    }
}
'''


def view_parts(repo):
    """The view's own lines, so the harness runs what ships."""
    source = (repo / "BlipView.qml").read_text()

    def block(marker):
        begin = source.index("{", source.index(marker))
        depth = 0
        for end in range(begin, len(source)):
            if source[end] == "{":
                depth += 1
            elif source[end] == "}":
                depth -= 1
                if depth == 0:
                    return source[begin + 1:end]
        raise ValueError(marker)

    def line(marker):
        at = source.index(marker)
        return source[source.rindex("\n", 0, at) + 1:source.index("\n", at)]

    view = "\n".join(line(m) for m in [
        "  readonly property bool tapbacksOn:", "  property var pendingTapback:", "  readonly property bool tapbacksBusy:",
        "  property var emojiRecentsLocal:", "  readonly property bool emojiRecentsShared:",
        "  readonly property var emojiRecents:", "  readonly property var emojiFirst:"])
    return view, block("  function sendTapback("), block("  function noteEmojiUse(")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screenshot", type=Path)
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[1]
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(p) for p in (Path("/usr/lib/qt6/bin/qmltestrunner"), Path("/usr/lib/qt/bin/qmltestrunner")) if p.exists()), None)
    if not runner:
        parser.error("Qt 6 qmltestrunner is required")
    screenshot = ""
    if args.screenshot:
        path = args.screenshot.resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        screenshot = "menu.contentItem.grabToImage(function(result) { result.saveToFile(" + json.dumps(str(path)) + ") }); wait(120)"
    with tempfile.TemporaryDirectory(prefix="blip-reaction-ui-") as directory:
        dest = Path(directory)
        for name in ("ReactionPicker.qml", "MessageMenu.qml", "TapbackActions.mjs", "EmojiPicker.mjs", "SourceId.mjs"):
            shutil.copyfile(repo / name, dest / name)
        view, send, note = view_parts(repo)
        harness = HARNESS.replace("@VIEW@", view).replace("@SEND@", send).replace("@NOTE@", note)
        (dest / "tst_reactions.qml").write_text(harness.replace("@SCREENSHOT@", screenshot))
        env = dict(os.environ, QT_QPA_PLATFORM="offscreen", QT_QUICK_CONTROLS_STYLE="Basic", QT_QPA_PLATFORMTHEME="")
        return subprocess.run([runner, "-input", directory, "-o", "-,txt"], env=env, timeout=30).returncode


if __name__ == "__main__":
    raise SystemExit(main())
