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
    // (the conversation keeps its place: test-reload-place-ui.py)
    property var bubbles: []
    function notePlace(list) { return null }
    function topPlace() { return null }
    function holdPlace(place) {}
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
    SignalSpy { id: linkCopied; target: menu; signalName: "copyLinkRequested" }
    SignalSpy { id: linkOpened; target: menu; signalName: "openRequested" }
    TestCase {
        name: "ReactionPicker"
        when: windowShown
        function init() {
            menu.close()
            // (as declared above: a case that stops half way must not leave its rows off for the next)
            menu.canQuote = true; menu.canCopy = true; menu.canUnsend = false; menu.unsendBusy = false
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
            menu.linkUrl = ""
            linkCopied.clear(); linkOpened.clear()
        }
        // ---- the emoji used lately ----
        function gridEmoji(grid, n) {
            var out = []
            for (var i = 0; i < n && i < grid.count; i++) out.push(grid.model[i].emoji)
            return out
        }
        /** The row's cells, once the column has put the row under the strip (a frame after it shows)
         *  and the picker has stopped moving. A picker shown before already has its row in place while
         *  the rest is still as it was left (the grid open, in a menu being fitted again), and a click
         *  aimed at a cell then lands beside it. */
        function recentRow(inside) {
            var row = findChild(inside, "reactionRecentRow")
            tryVerify(function() { return row.visible && row.y >= 44 })
            var was = ""
            tryVerify(function() {
                var at = row.mapToItem(null, 0, 0)
                var now = [at.x, at.y, row.width, inside.width, inside.height, row.children.length].join(",")
                var still = now === was
                was = now
                return still
            })
            var out = []
            for (var i = 0; i < row.children.length; i++) if (row.children[i].objectName === "reactionRecent") out.push(row.children[i])
            return out
        }
        function test_no_row_and_the_plain_grid_until_something_was_used() {
            var row = findChild(picker, "reactionRecentRow")
            compare(row.visible, false)
            compare(row.height, 0)
            tryCompare(picker, "implicitHeight", 40)       // the strip alone, once the last case's grid is folded away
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
        // ---- the row of emoji used lately, by key ----
        function test_down_from_the_strip_reaches_the_row_and_enter_picks_from_it() {
            picker.first = ["🚀", "🎉", "🦀", "🔥", "😀", "🙏", "💯"]
            picker.reset(true)
            var cells = recentRow(picker)
            compare(cells.length, 7)
            picker.forceActiveFocus()
            compare(picker.cursor, 0)
            keyClick(Qt.Key_Down)
            compare(picker.cursor, 7)                // the first of the row, under the first of the strip
            tryVerify(function() { return cells[0].background.border.width === 2 })
            keyClick(Qt.Key_Right); keyClick(Qt.Key_Right)
            compare(picker.cursor, 9)
            compare(cells[2].background.border.width, 2)
            compare(cells[0].background.border.width, 0)
            keyClick(Qt.Key_Return)
            compare(choice.count, 1)
            compare(choice.signalArguments[0][0], "emoji:🦀")
            keyClick(Qt.Key_Left); keyClick(Qt.Key_Space)
            compare(choice.signalArguments[1][0], "emoji:🎉")
            // round at the row's own ends, not on to the strip
            picker.cursor = 13
            keyClick(Qt.Key_Right)
            compare(picker.cursor, 7)
            keyClick(Qt.Key_Left)
            compare(picker.cursor, 13)
        }
        function test_up_comes_back_to_the_strip_in_the_same_column() {
            picker.first = ["🚀", "🎉", "🦀", "🔥", "😀", "🙏", "💯"]
            picker.reset(true)
            recentRow(picker)
            picker.forceActiveFocus()
            keyClick(Qt.Key_Right); keyClick(Qt.Key_Right); keyClick(Qt.Key_Right)
            compare(picker.cursor, 3)
            keyClick(Qt.Key_Down)
            compare(picker.cursor, 10)
            keyClick(Qt.Key_Up)
            compare(picker.cursor, 3)
            keyClick(Qt.Key_Return)                  // and the strip is still the strip
            compare(choice.signalArguments[0][0], "laugh")
            // the number keys are the classics from either row
            keyClick(Qt.Key_Down); keyClick(Qt.Key_2)
            compare(choice.signalArguments[1][0], "like")
        }
        function test_a_short_row_takes_its_last_cell() {
            picker.first = ["🚀", "🎉"]
            picker.reset(true)
            compare(recentRow(picker).length, 2)
            picker.forceActiveFocus()
            picker.cursor = 5
            keyClick(Qt.Key_Down)
            compare(picker.cursor, 8)
            keyClick(Qt.Key_Return)
            compare(choice.signalArguments[0][0], "emoji:🎉")
            keyClick(Qt.Key_Up)
            compare(picker.cursor, 1)
        }
        function test_with_no_row_or_no_marker_down_is_not_the_pickers() {
            picker.reset(true)                       // nothing used yet: no row
            picker.forceActiveFocus()
            keyClick(Qt.Key_Down)
            compare(picker.cursor, 0)
            picker.first = ["🚀", "🎉"]
            picker.reset(false)                      // opened with the mouse: no marker
            compare(picker.cursor, -1)
            keyClick(Qt.Key_Down)
            compare(picker.cursor, -1)
            compare(choice.count, 0)
        }
        function test_opening_the_grid_over_the_row_moves_the_marker_off_it() {
            picker.first = ["🚀", "🎉", "🦀"]
            picker.reset(true)
            recentRow(picker)
            picker.forceActiveFocus()
            keyClick(Qt.Key_Down)
            compare(picker.cursor, 7)
            picker.expanded = true                   // the row makes way for the grid
            compare(picker.cursor, 6)
            picker.expanded = false
            picker.forceActiveFocus()
            keyClick(Qt.Key_Return)                  // "more", never a cell that is gone
            verify(picker.expanded)
            compare(choice.count, 0)
        }
        function test_the_marker_starts_on_yours_when_it_is_in_the_row() {
            picker.first = ["🚀", "🎉", "🦀"]
            picker.currentKind = "emoji:🎉"
            picker.reset(false)
            compare(picker.cursor, 8)
            picker.currentKind = ""
        }
        function test_in_the_menu_down_goes_row_then_menu_and_up_comes_back() {
            picker.visible = false
            menu.reactionFirst = ["🚀", "🎉", "🦀"]
            menu.keyHints = true                     // opened from the keyboard
            menu.popup(root, 20, 200)
            tryVerify(function() { return menu.opened })
            var inner = findChild(menu, "blipReactionPicker")
            tryVerify(function() { return inner.activeFocus })
            recentRow(inner)
            compare(inner.cursor, 0)
            compare(menu.currentIndex, 0)
            keyClick(Qt.Key_Down)
            compare(inner.cursor, 7)                 // the row, not the menu's rows
            compare(menu.currentIndex, 0)
            verify(inner.activeFocus)
            keyClick(Qt.Key_Down)
            tryVerify(function() { return menu.currentIndex > 0 })   // now the menu's own
            verify(!inner.activeFocus)
            compare(inner.cursor, 7)
            keyClick(Qt.Key_Up)
            tryCompare(menu, "currentIndex", 0)
            tryVerify(function() { return inner.activeFocus })
            compare(inner.cursor, 7)                 // back where it was left
            var asked = []
            var take = function(kind) { asked.push(kind) }
            menu.tapbackRequested.connect(take)
            keyClick(Qt.Key_Right); keyClick(Qt.Key_Return)
            menu.tapbackRequested.disconnect(take)
            compare(asked, ["emoji:🎉"])
            tryVerify(function() { return !menu.visible })
            menu.keyHints = false
        }
        function test_in_the_menu_up_from_the_top_is_the_last_row_data() {
            return [{ tag: "tapbacks", strip: true, link: "" }, { tag: "opened with the mouse", strip: true, mouse: true, link: "" },
                    { tag: "a link, no tapbacks", strip: false, link: "https://example.com" }]
        }
        function test_in_the_menu_up_from_the_top_is_the_last_row(row) {
            picker.visible = false
            var strip = menu.tapbacksShown, save = menu.canSaveMessage
            menu.tapbacksShown = row.strip; menu.linkUrl = row.link; menu.canSaveMessage = true
            menu.keyHints = !row.mouse
            menu.popup(root, 20, 120)
            tryVerify(function() { return menu.opened })
            var rows = shownRows()
            keyClick(Qt.Key_Up)
            tryVerify(function() { return menu.itemAt(menu.currentIndex) === rows["Remind me in 24 hours"] })
            verify(rows["Remind me in 24 hours"].activeFocus)
            keyClick(Qt.Key_Up)                      // from there it is an ordinary list
            compare(menu.itemAt(menu.currentIndex), rows["Remind me in 1 hour"])
            keyClick(Qt.Key_Down)
            var asked = [], take = function(action) { asked.push(action) }
            menu.saveMessage.connect(take)
            keyClick(Qt.Key_Return)
            menu.saveMessage.disconnect(take)
            compare(asked, ["day"])
            tryCompare(menu, "visible", false)
            menu.tapbacksShown = strip; menu.linkUrl = ""; menu.canSaveMessage = save; menu.keyHints = false
        }
        function test_the_menus_letters_data() {
            return [{ tag: "c", key: Qt.Key_C, mod: 0, row: "Copy message", did: "copy" },
                    { tag: "q", key: Qt.Key_Q, mod: 0, row: "Quote and reply", did: "quote" },
                    { tag: "Q", key: Qt.Key_Q, mod: Qt.ShiftModifier, row: "Reply", did: "reply" },
                    { tag: "s", key: Qt.Key_S, mod: 0, row: "Save message", did: "star" },
                    { tag: "e", key: Qt.Key_E, mod: 0, row: "Add to calendar…", did: "event" },
                    { tag: "E", key: Qt.Key_E, mod: Qt.ShiftModifier, row: "Edit", did: "edit" },
                    { tag: "r", key: Qt.Key_R, mod: 0, row: "Remind me in 1 hour", did: "hour" },
                    { tag: "R", key: Qt.Key_R, mod: Qt.ShiftModifier, row: "Remind me in 24 hours", did: "day" },
                    { tag: "with ctrl", key: Qt.Key_R, mod: Qt.ControlModifier, row: "Remind me in 1 hour", did: "hour", shows: "r" },
                    { tag: "from a row", key: Qt.Key_C, mod: 0, row: "Copy message", did: "copy", down: true, shows: "c" }]
        }
        function test_the_menus_letters(row) {
            picker.visible = false
            var was = [menu.canReply, menu.canQuote, menu.canCopy, menu.canSaveMessage]
            menu.canReply = menu.canQuote = menu.canCopy = menu.canSaveMessage = menu.canAddEvent = true
            menu.canEdit = true
            menu.popup(root, 20, 20)
            tryVerify(function() { return menu.opened })
            var item = shownRows()[row.row] || shownRows()["Bookmark message"]
            compare(findChild(item, "letter").text, row.shows || row.tag)
            var did = []
            var event = function() { did.push("event") }
            var edit = function() { did.push("edit") }
            menu.editRequested.connect(edit)
            menu.eventRequested.connect(event)
            var copy = function() { did.push("copy") }, quote = function() { did.push("quote") }
            var reply = function() { did.push("reply") }, save = function(action) { did.push(action) }
            menu.copyRequested.connect(copy); menu.quoteRequested.connect(quote)
            menu.replyRequested.connect(reply); menu.saveMessage.connect(save)
            if (row.down) keyClick(Qt.Key_Up)
            keyClick(row.key, row.mod)
            menu.eventRequested.disconnect(event); menu.canAddEvent = false
            menu.editRequested.disconnect(edit); menu.canEdit = false
            menu.copyRequested.disconnect(copy); menu.quoteRequested.disconnect(quote)
            menu.replyRequested.disconnect(reply); menu.saveMessage.disconnect(save)
            compare(did, [row.did])
            tryCompare(menu, "visible", false)
            menu.canReply = was[0]; menu.canQuote = was[1]; menu.canCopy = was[2]; menu.canSaveMessage = was[3]
        }
        function test_a_link_has_its_rows_and_a_reply() {
            picker.visible = false
            var was = menu.canReply
            menu.canReply = true; menu.linkUrl = "https://example.com/a"; menu.canAddEvent = true
            function open(keys) { menu.keyHints = keys; menu.popup(root, 20, 20); tryVerify(function() { return menu.opened }); return shownRows() }
            var rows = open(true)
            for (var name of ["Reply", "Open in browser", "Copy link", "Share link…", "Add to calendar…"]) verify(rows[name] !== undefined, name)
            var copied = []
            var take = function(url) { copied.push(url) }
            menu.copyLinkRequested.connect(take)
            keyClick(Qt.Key_L)
            menu.copyLinkRequested.disconnect(take)
            compare(copied, ["https://example.com/a"])
            tryCompare(menu, "visible", false)
            rows = open(false)
            verify(rows["Reply"] !== undefined, "the link itself was right-clicked")
            verify(rows["Add to calendar…"] === undefined)
            menu.close(); tryCompare(menu, "visible", false)
            menu.canReply = was; menu.linkUrl = ""; menu.canAddEvent = false
        }
        function test_every_row_has_a_letter_of_its_own() {
            picker.visible = false
            var on = ["canReply", "canQuote", "canCopy", "canForward", "canSaveMessage", "canAddEvent", "canEdit", "canUnsend"], was = on.map(function(n) { return menu[n] })
            on.forEach(function(n) { menu[n] = true })
            menu.parcels = 1
            var file = { open: true, copy: true, save: true, saveLabel: "Save image…" }
            for (var c of [["", null], ["https://example.com/a", null], ["", file]]) {
                menu.linkUrl = c[0]; menu.attachmentRows = c[1]; menu.keyHints = true
                menu.popup(root, 20, 20); tryVerify(function() { return menu.opened })
                var rows = shownRows(), taken = {}
                for (var name in rows) {
                    var letter = rows[name].letter
                    verify(letter !== "" && taken[letter] === undefined, name + " shares " + letter + " with " + taken[letter])
                    taken[letter] = name
                }
                verify(taken.f === "Forward…")
                menu.close(); tryCompare(menu, "visible", false)
            }
            on.forEach(function(n, i) { menu[n] = was[i] })
            menu.parcels = 0; menu.linkUrl = ""; menu.attachmentRows = null; menu.keyHints = false
        }
        function test_letters_are_typed_in_the_catalogues_search() {
            picker.visible = false
            var was = menu.canSaveMessage; menu.canSaveMessage = true
            menu.popup(root, 20, 20)
            tryVerify(function() { return menu.opened })
            var inner = findChild(menu, "blipReactionPicker"), search = findChild(inner, "reactionEmojiSearch")
            keyClick(Qt.Key_0); tryVerify(function() { return search.activeFocus })
            keyClick("s"); keyClick("r"); compare(search.text, "sr"); verify(menu.opened)
            menu.close(); menu.canSaveMessage = was
        }
        function test_the_grid_in_the_menu_is_the_seven_the_keys_count() {
            picker.visible = false
            menu.popup(root, 20, 20)
            tryVerify(function() { return menu.opened })
            var inner = findChild(menu, "blipReactionPicker"), grid = findChild(inner, "reactionEmojiGrid")
            inner.toggleCatalogue()
            tryVerify(function() { return grid.itemAtIndex(7) !== null })
            compare(grid.itemAtIndex(6).y, grid.itemAtIndex(0).y)
            verify(grid.itemAtIndex(7).y > grid.itemAtIndex(0).y)
            menu.close()
        }
        // ---- the grid, every way, and back out the way in ----
        function openGrid(query) {
            picker.cursor = 6
            picker.forceActiveFocus(); keyClick(Qt.Key_Return)
            verify(picker.expanded)
            var search = findChild(picker, "reactionEmojiSearch")
            tryVerify(function() { return search.activeFocus })
            if (query) search.text = query
            return { search: search, grid: findChild(picker, "reactionEmojiGrid") }
        }
        function test_the_grid_moves_every_way() {
            var at = openGrid("")
            keyClick(Qt.Key_Down)
            verify(at.grid.activeFocus)
            compare(at.grid.currentIndex, 0)
            keyClick(Qt.Key_Right); keyClick(Qt.Key_Right)
            compare(at.grid.currentIndex, 2)
            keyClick(Qt.Key_Down); keyClick(Qt.Key_Down)
            compare(at.grid.currentIndex, 16)
            keyClick(Qt.Key_Left)
            compare(at.grid.currentIndex, 15)
            keyClick(Qt.Key_Up)
            compare(at.grid.currentIndex, 8)
            keyClick(Qt.Key_Up)
            compare(at.grid.currentIndex, 1)
            verify(at.grid.activeFocus)
            keyClick(Qt.Key_Return)
            compare(glyph.count, 1)
            compare(glyph.signalArguments[0][0], at.grid.model[1].emoji)
        }
        function test_up_from_the_grids_top_row_is_the_search_field_and_up_again_the_strip() {
            var at = openGrid("")
            keyClick(Qt.Key_Down); keyClick(Qt.Key_Right); keyClick(Qt.Key_Right); keyClick(Qt.Key_Right)
            compare(at.grid.currentIndex, 3)
            keyClick(Qt.Key_Up)                      // out the way in
            verify(at.search.activeFocus)
            verify(!at.grid.activeFocus)
            keyClick(Qt.Key_Up)                      // and on up to the button that opened the grid
            verify(picker.activeFocus)
            verify(!at.search.activeFocus)
            compare(picker.cursor, 6)
            keyClick(Qt.Key_Left)                    // the strip is the strip again
            compare(picker.cursor, 5)
            keyClick(Qt.Key_Down)                    // and with the grid open, down from it is the search field
            verify(at.search.activeFocus)
            compare(choice.count, 0)
            keyClick(Qt.Key_Down)
            verify(at.grid.activeFocus)
            compare(at.grid.currentIndex, 0)
        }
        function test_down_over_a_short_last_row_lands_on_its_last_cell() {
            var at = openGrid("heart")
            tryVerify(function() { return at.grid.count > 14 && at.grid.count % 7 !== 0 })
            var n = at.grid.count, lastRow = Math.floor((n - 1) / 7) * 7
            verify(n - lastRow < 7)                  // the fixture really has a short last row
            keyClick(Qt.Key_Down)
            at.grid.currentIndex = lastRow - 1       // the last column of the row above it: no cell under this one
            keyClick(Qt.Key_Down)
            compare(at.grid.currentIndex, n - 1)
            keyClick(Qt.Key_Up)
            compare(at.grid.currentIndex, n - 1 - 7)
            at.grid.currentIndex = n - 1
            keyClick(Qt.Key_Down)                    // nothing below: the marker stays
            compare(at.grid.currentIndex, n - 1)
            verify(at.grid.activeFocus)
        }
        function test_the_composers_grid_has_no_strip_above_its_search_field() {
            picker.showClassics = false
            picker.reset(false)
            var search = findChild(picker, "reactionEmojiSearch")
            var grid = findChild(picker, "reactionEmojiGrid")
            search.forceActiveFocus()
            keyClick(Qt.Key_Down)
            verify(grid.activeFocus)
            keyClick(Qt.Key_Up)
            verify(search.activeFocus)
            keyClick(Qt.Key_Up)                      // nothing above: the field keeps the keyboard
            verify(search.activeFocus)
            compare(picker.cursor, -1)
        }
        function test_in_the_menu_down_past_the_grids_last_row_is_the_menus_rows() {
            picker.visible = false
            menu.keyHints = true
            menu.popup(root, 20, 120)
            tryVerify(function() { return menu.visible })
            var inner = findChild(menu, "blipReactionPicker")
            tryVerify(function() { return inner.activeFocus })
            var search = findChild(inner, "reactionEmojiSearch")
            var grid = findChild(inner, "reactionEmojiGrid")
            inner.cursor = 6
            keyClick(Qt.Key_Return)
            tryVerify(function() { return search.activeFocus })
            search.text = "rocket"
            tryCompare(grid, "count", 1)
            keyClick(Qt.Key_Down)
            verify(grid.activeFocus)
            compare(menu.currentIndex, 0)
            keyClick(Qt.Key_Down)                    // one row of matches: below it are the menu's own
            tryVerify(function() { return menu.currentIndex > 0 })
            verify(!grid.activeFocus)
            keyClick(Qt.Key_Up)                      // and back to the picker
            tryCompare(menu, "currentIndex", 0)
            tryVerify(function() { return inner.activeFocus })
            menu.close()
            menu.keyHints = false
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
        function test_zero_is_the_plus() {
            var search = findChild(picker, "reactionEmojiSearch")
            picker.forceActiveFocus(); keyClick(Qt.Key_0)
            verify(picker.expanded); tryVerify(function() { return search.activeFocus })
            compare(search.text, "")                     // it opened the search, and is not in it
            keyClick(Qt.Key_0); compare(search.text, "0")   // there it is a letter like any other
            picker.forceActiveFocus(); keyClick(Qt.Key_0); verify(!picker.expanded)
            compare(choice.count, 0)
            picker.busy = true
            picker.cursor = 6
            keyClick(Qt.Key_0); keyClick(Qt.Key_Return)
            verify(!picker.expanded); compare(choice.count, 0)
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
        function shownRows() {
            var out = {}
            for (var i = 0; i < menu.count; i++) {
                var it = menu.itemAt(i)
                if (it && it.text !== undefined && it.visible && it.height > 0) out[it.text] = it
            }
            return out
        }
        function test_a_street_address_gets_the_maps_rows_and_a_page_keeps_its_own() {
            // an address is a geo: link (address-links.ts): it opens in a map, copies as an address,
            // and has no share sheet, which is a QR code and LocalSend for a page
            picker.visible = false
            var place = "geo:0,0?q=418%20W%20Juniper%20Hl,%20Eau%20Claire,%20WI%2054701"
            // open, and laid out: the list sizes the menu a frame after it opens, and a click before that misses
            function open(link) {
                menu.linkUrl = link
                menu.popup(root, 20, 120)
                tryVerify(function() { return menu.opened && menu.height > 60 })
                return shownRows()
            }
            var rows = open(place)
            verify(rows["Open in Maps"] !== undefined)
            verify(rows["Copy address"] !== undefined)
            verify(rows["Share link…"] === undefined)
            verify(rows["Open in browser"] === undefined && rows["Copy link"] === undefined)
            mouseClick(rows["Copy address"])
            tryCompare(linkCopied, "count", 1)
            compare(linkCopied.signalArguments[0][0], place)
            tryVerify(function() { return !menu.visible })
            mouseClick(open(place)["Open in Maps"])
            tryCompare(linkOpened, "count", 1)
            compare(linkOpened.signalArguments[0][0], place)
            tryVerify(function() { return !menu.visible })
            rows = open("https://example.com")
            verify(rows["Open in browser"] !== undefined && rows["Copy link"] !== undefined && rows["Share link…"] !== undefined)
            verify(rows["Open in Maps"] === undefined && rows["Copy address"] === undefined)
            menu.close()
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
        function test_a_row_shown_but_not_offered_is_drawn_dimmed() {
            // A text message's rows are shown whether or not they can be used. The
            // menu's palette gives every row the theme's text colour, the disabled
            // ones too, so a row that is not offered has to say so itself.
            picker.visible = false
            menu.canQuote = false
            menu.canCopy = false
            menu.canUnsend = true
            menu.unsendBusy = true
            menu.popup(root, 20, 120)
            tryVerify(function() { return menu.opened })
            var rows = {}
            for (var i = 0; i < menu.count; i++) {
                var it = menu.itemAt(i)
                if (it && it.text !== undefined && it.visible) rows[it.text] = it
            }
            var off = ["Quote and reply", "Copy message", "Undo Send"]
            for (var k = 0; k < off.length; k++) {
                verify(rows[off[k]] !== undefined, off[k] + " is shown")
                compare(rows[off[k]].enabled, false)
                verify(rows[off[k]].opacity <= 0.5, off[k] + " is drawn at " + rows[off[k]].opacity)
            }
            menu.canQuote = true
            menu.canCopy = true
            menu.unsendBusy = false
            for (k = 0; k < off.length; k++) {
                compare(rows[off[k]].enabled, true)
                compare(rows[off[k]].opacity, 1)
            }
            menu.close()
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
        for name in ("ReactionPicker.qml", "EmojiSearchField.qml", "EmojiCategory.qml", "MessageMenu.qml", "TapbackActions.mjs", "EmojiPicker.mjs", "SourceId.mjs"):
            shutil.copyfile(repo / name, dest / name)
        (dest / "icons").mkdir()
        shutil.copyfile(repo / "icons/smiley.svg", dest / "icons/smiley.svg")
        view, send, note = view_parts(repo)
        harness = HARNESS.replace("@VIEW@", view).replace("@SEND@", send).replace("@NOTE@", note)
        (dest / "tst_reactions.qml").write_text(harness.replace("@SCREENSHOT@", screenshot))
        env = dict(os.environ, QT_QPA_PLATFORM="offscreen", QT_QUICK_CONTROLS_STYLE="Basic", QT_QPA_PLATFORMTHEME="")
        return subprocess.run([runner, "-input", directory, "-o", "-,txt"], env=env, timeout=30).returncode


if __name__ == "__main__":
    raise SystemExit(main())
