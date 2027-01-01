#!/usr/bin/env python3
"""Open the shipping conversation menu under QtTest and read what it draws.

A row that is not offered must look it. Pin, Mark as Unread and Hide Alerts are
Messages' own actions on a conversation the Mac can select by its own id: a
direct message or a group. For any other conversation (a sender that is a
name) they are disabled, and they were drawn exactly like the rows that work:
the menu gives every row the theme's text colour, the disabled ones too, so
the style's own grey was gone. The highlight never lands on a disabled row and
a click on one does nothing, so with the pointer over three live-looking rows
the menu seemed to hold the mouse still. That was found on a group, which had
the three off until 2026-12-16; a group has them now, and its cases are here.

What runs here is cut out of BlipView.qml: the Menu itself, every row of it,
and the functions its rows ask (isDmChat, macAddressable, blipNotificationsAllowed, menuIcon).
The view around it is stand-ins that record what a row asked for. Hover
effects are switched on, as on a desktop (the offscreen platform has none),
because where the highlight goes is half of what is checked.

Requires Qt 6's qmltestrunner and the QtQuick, QtQuick.Controls and QtTest QML
modules. An optional argument runs the same checks against another
BlipView.qml.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

FUNCTIONS = ("isDmChat", "macAddressable", "isGroupThread", "listOf", "canMarkKnown", "canMarkNotSpam", "markKnown", "canRename", "blipNotificationsAllowed", "toastsOffered", "menuIcon")


def function(source, name):
    start = source.index(f"  function {name}(")
    line = source[start:source.index("\n", start)]
    if line.rstrip().endswith("}"):      # a one-line function is its line
        return line
    return source[start:source.index("\n  }", start) + len("\n  }")]


def harness(source):
    start = source.index("  Menu {\n    id: contactMenu")
    menu = source[start:source.index("\n  }\n", start) + len("\n  }\n")]
    for line in ('text: "Review contact"', "enabled: root.macAddressable(root.contactContext)", "popupType: Popup.Item"):
        if line not in menu:
            sys.exit(f"the conversation menu no longer says: {line}")
    menu = menu.replace("Commons.Color.background", "root.background")
    template = '''import QtQuick
import QtQuick.Controls
import QtTest
Rectangle {
  id: root
  width: 560; height: 720
  color: "#101418"                       // the panel behind the menu: not the menu's own colour
  property color background: "#2e3440"
  property color foreground: "#d8dee9"
  property color accent: "#0a84ff"
  property string fontFamily: "sans-serif"
  property int fontBodySmall: 13
  property var contactContext: null
  property var toastAllowlist: []
  property var toastDenylist: []
  property bool toastEveryone: false
  property bool toastAllowlistReady: true
  property bool toastAllowlistLoaded: true
  property bool toastAllowlistBusy: false
  property bool blocklistBusy: false
  property bool online: true
  property var allThreads: []
  property string folder: ""
  property int cursor: 0
  property bool peeking: false
  property string showing: ""
  function isShowing(t) { return showing === String(t.chat) }
  function indexOfChat(chat) { return 7 }
  // what a row asked the rest of the view to do
  property var asked: []
  function note(what) { asked = asked.concat([what]) }
  // and which conversation it named
  property var named: []
  function name(chat) { named = named.concat([String(chat)]) }
  property QtObject hostWidget: QtObject {
    property string toastAllowlistAction: ""
    function conversationAct(kind, chat) { root.note(kind); root.name(chat) }
    function setToastAllowed(chat, handle, allowed) { root.note(allowed ? "allow" : "stop"); root.name(chat) }
  }
  QtObject { id: contactReview; function review(t) { root.note("review") } }
  function markUnread(t) { note("unread"); name(t.chat) }
  function markContextRead(t) { note("read") }
  QtObject { id: renameCard; function show(t) { root.note("rename"); root.name(t.chat) } }
  function requestBlock(t) { note("block") }
@FUNCTIONS@
@MENU@
  TestCase {
    name: "BlipConversationMenu"
    when: windowShown
    // a group under the id a thread carries for it, in both shapes that id comes in
    readonly property var group: ({chat: "0123456789abcdef0123456789abcdef", handle: "+15550100002", name: "A, B & C", unread: 0, service: "iMessage"})
    readonly property var textGroup: ({chat: "chat900000000000000001", handle: "+15550100003", name: "D & E", unread: 0, service: "RCS"})
    readonly property var person: ({chat: "+15550100001", handle: "+15550100001", name: "A", unread: 0})
    // a sender that is a name: the Mac has no link that selects it
    readonly property var sender: ({chat: "TRAILBANK", handle: "TRAILBANK", name: "Trail Bank", unread: 0})

    function init() {
      root.asked = []
      root.named = []
      root.toastAllowlist = []
      root.toastDenylist = []
      root.toastEveryone = false
      root.toastAllowlistReady = true
      root.toastAllowlistLoaded = true
      root.toastAllowlistBusy = false
      root.blocklistBusy = false
      root.online = true
      root.allThreads = []
      root.folder = ""
      root.cursor = 0
      root.peeking = false
      root.showing = ""
      mouseMove(root, 2, 2)                  // off every row: nothing is highlighted by where a test left it
    }
    function cleanup() {
      contactMenu.close()
      tryVerify(function() { return !contactMenu.visible })
    }
    function open(t) {
      root.contactContext = t
      contactMenu.popup(root, 150, 80)
      tryVerify(function() { return contactMenu.opened })
    }
    /** The row with this label, as long as it is shown. */
    function row(text) {
      for (var i = 0; i < contactMenu.count; i++) {
        var it = contactMenu.itemAt(i)
        if (it && it.text === text && it.visible) return it
      }
      return null
    }
    function shown() {
      var out = []
      for (var i = 0; i < contactMenu.count; i++) {
        var it = contactMenu.itemAt(i)
        if (it && it.text !== undefined && it.visible) out.push(it.text)
      }
      return out
    }
    function over(it) { mouseMove(it, it.width / 2, it.height / 2); wait(20) }
    /** How bright the brightest thing drawn in this row is, 0 to 1: its text. */
    function brightest(image, it) {
      var at = it.mapToItem(null, 0, 0), most = 0
      for (var y = 2; y < it.height - 2; y++) {
        for (var x = 2; x < it.width - 2; x++) {
          var c = image.pixel(Math.round(at.x + x), Math.round(at.y + y))
          most = Math.max(most, c.r, c.g, c.b)
        }
      }
      return most
    }

    function test_a_group_is_offered_pin_mark_as_unread_and_hide_alerts() {
      var groups = [group, textGroup]
      for (var g = 0; g < groups.length; g++) {
        open(groups[g])
        // what is a person's (Blip's own toasts, Block) is not a group's
        compare(shown(), ["Review contact", "Pin", "Rename group…", "Mark as unread", "Hide alerts"])
        var rows = shown()
        for (var i = 0; i < rows.length; i++) {
          if (rows[i] === "Rename group…") continue      // iMessage only, below
          compare(row(rows[i]).enabled, true, rows[i])
          compare(row(rows[i]).opacity, 1, rows[i])
        }
        contactMenu.close()
        tryVerify(function() { return !contactMenu.visible })
      }
    }
    function test_a_groups_rows_name_the_group_never_its_last_speaker() {
      var picks = ["Pin", "Mark as unread", "Hide alerts"]
      for (var i = 0; i < picks.length; i++) {
        open(group)
        over(row(picks[i]))
        compare(row(picks[i]).highlighted, true, picks[i])
        mouseClick(row(picks[i]))
        tryVerify(function() { return !contactMenu.visible })
      }
      compare(root.asked, ["pin", "unread", "mute"])
      compare(root.named, [group.chat, group.chat, group.chat])
      open({chat: textGroup.chat, handle: textGroup.handle, name: textGroup.name, unread: 0, pinned: true, muted: true})
      compare(shown(), ["Review contact", "Unpin", "Rename group…", "Mark as unread", "Show alerts"])
      mouseClick(row("Unpin"))
      tryVerify(function() { return !contactMenu.visible })
      compare(root.asked, ["pin", "unread", "mute", "unpin"])
      compare(root.named[3], textGroup.chat)
    }
    function test_a_sender_that_is_a_name_is_offered_one_row_and_the_rest_look_it() {
      open(sender)
      compare(shown(), ["Review contact", "Pin", "Mark as unread", "Hide alerts"])
      compare(row("Review contact").enabled, true)
      compare(row("Review contact").opacity, 1)
      var off = ["Pin", "Mark as unread", "Hide alerts"]
      for (var i = 0; i < off.length; i++) {
        compare(row(off[i]).enabled, false)
        verify(row(off[i]).opacity <= 0.5, off[i] + " is drawn at " + row(off[i]).opacity)
      }
    }
    function test_a_row_not_offered_is_drawn_dimmer_than_one_that_is() {
      open(sender)
      waitForRendering(root)
      var image = grabImage(root.Window.window.contentItem)
      // the picture holds the menu: just inside its corner is the menu's colour, not the panel's
      var corner = contactMenu.contentItem.mapToItem(null, 1, 1)
      compare(image.pixel(Math.round(corner.x), Math.round(corner.y)), root.background)
      var live = brightest(image, row("Review contact"))
      verify(live > 0.75, "Review contact's text is drawn at " + live)
      var off = ["Pin", "Mark as unread", "Hide alerts"]
      for (var i = 0; i < off.length; i++) {
        var dim = brightest(image, row(off[i]))
        // text and icon both: nothing in the row is as bright as a live row's text
        verify(dim < live - 0.2, off[i] + " is drawn at " + dim + " beside " + live)
        verify(dim > 0.3, off[i] + " can still be read: " + dim)
      }
    }
    function test_a_person_is_offered_every_row() {
      open(person)
      compare(shown(), ["Review contact", "Pin", "Mark as unread", "Hide alerts", "Allow Blip notifications", "Block…"])
      var rows = shown()
      for (var i = 0; i < rows.length; i++) {
        compare(row(rows[i]).enabled, true)
        compare(row(rows[i]).opacity, 1)
      }
    }
    function test_the_highlight_follows_the_pointer_over_rows_that_are_offered() {
      open(person)
      over(row("Review contact"))
      compare(row("Review contact").highlighted, true)
      over(row("Pin"))
      compare(row("Pin").highlighted, true)
      compare(row("Review contact").highlighted, false)
    }
    function test_the_highlight_never_lands_on_a_row_not_offered() {
      // Qt's own rule, and why such a row has to look it: the highlight stays
      // where it was while the pointer is over a row that cannot be picked
      open(sender)
      over(row("Review contact"))
      compare(row("Review contact").highlighted, true)
      var off = ["Pin", "Mark as unread", "Hide alerts"]
      for (var i = 0; i < off.length; i++) {
        over(row(off[i]))
        compare(row(off[i]).highlighted, false)
        verify(row(off[i]).opacity <= 0.5)
      }
    }
    function test_a_click_on_a_row_not_offered_does_nothing() {
      open(sender)
      mouseClick(row("Pin"))
      wait(50)
      compare(root.asked, [])
      compare(contactMenu.opened, true)
    }
    function test_a_click_on_a_row_that_is_offered_does_it() {
      open(sender)
      mouseClick(row("Review contact"))
      tryVerify(function() { return !contactMenu.visible })
      compare(root.asked, ["review"])
      open(person)
      mouseClick(row("Pin"))
      tryVerify(function() { return !contactMenu.visible })
      compare(root.asked, ["review", "pin"])
    }
    function test_a_group_is_renamed_where_messages_keeps_a_name_for_it() {
      open(group)
      over(row("Rename group…"))
      mouseClick(row("Rename group…"))
      tryVerify(function() { return !contactMenu.visible })
      compare(root.asked, ["rename"])
      compare(root.named, [group.chat])
      open(textGroup)                        // RCS: shown, dimmed, and nothing on a click
      compare(row("Rename group…").enabled, false)
      verify(row("Rename group…").opacity <= 0.5)
      mouseClick(row("Rename group…"))
      compare(root.asked, ["rename"])
      contactMenu.close()
      open(person)                           // a person's name is Contacts'
      compare(row("Rename group…"), null)
    }
    function test_mark_as_known_is_for_unknown_senders() {
      var stranger = {chat: person.chat, handle: person.handle, name: "A", unread: 0, folder: "unknown"}
      open(stranger)
      compare(shown(), ["Review contact", "Pin", "Mark as unread", "Hide alerts", "Mark as known", "Allow Blip notifications", "Block…"])
      root.online = false
      compare(row("Mark as known").enabled, false)
      verify(row("Mark as known").opacity <= 0.5)
      root.online = true
      over(row("Mark as known"))
      mouseClick(row("Mark as known"))
      tryVerify(function() { return !contactMenu.visible })
      compare(root.asked, ["known"])
      compare(root.named, [person.chat])
      var others = [person, {chat: person.chat, name: "A", unread: 0, folder: "spam"},
                    {chat: sender.chat, name: "Trail Bank", unread: 0, folder: "unknown"}]   // no link selects it
      for (var i = 0; i < others.length; i++) {
        open(others[i])
        compare(row("Mark as known"), null)
        contactMenu.close()
        tryVerify(function() { return !contactMenu.visible })
      }
      root.allThreads = [person]             // the open conversation's own copy is older than the list
      open(stranger)
      compare(row("Mark as known"), null)
    }
    function test_not_spam_is_for_spam() {
      var junk = {chat: person.chat, handle: person.handle, name: "A", unread: 0, folder: "spam"}
      open(junk)
      compare(shown(), ["Review contact", "Pin", "Mark as unread", "Hide alerts", "Not spam", "Allow Blip notifications", "Block…"])
      root.online = false
      compare(row("Not spam").enabled, false)
      root.online = true
      over(row("Not spam"))
      mouseClick(row("Not spam"))
      tryVerify(function() { return !contactMenu.visible })
      compare(root.asked, ["notspam"])
      compare(root.named, [person.chat])
      var others = [person, {chat: person.chat, name: "A", unread: 0, folder: "unknown"},
                    {chat: sender.chat, name: "Trail Bank", unread: 0, folder: "spam"}]
      for (var i = 0; i < others.length; i++) {
        open(others[i])
        compare(row("Not spam"), null)
        contactMenu.close()
        tryVerify(function() { return !contactMenu.visible })
      }
      root.folder = "spam"
      root.showing = junk.chat
      root.markKnown(junk)                   // being read: the list goes along
      compare(root.folder, "")
    }
    function test_the_list_follows_a_conversation_being_read_and_not_one_peeked_at() {
      var stranger = {chat: person.chat, name: "A", unread: 0, folder: "unknown"}
      root.folder = "unknown"
      root.markKnown(stranger)               // another conversation is open
      compare(root.folder, "unknown")
      root.showing = stranger.chat
      root.peeking = true
      root.markKnown(stranger)
      compare(root.folder, "unknown")
      root.peeking = false
      root.markKnown(stranger)
      compare(root.folder, "")
      compare(root.cursor, 7)
    }
    function test_a_row_that_is_busy_looks_it_until_it_is_not() {
      root.toastAllowlistReady = false
      root.blocklistBusy = true
      open(person)
      compare(row("Allow Blip notifications").enabled, false)
      verify(row("Allow Blip notifications").opacity <= 0.5)
      compare(row("Block…").enabled, false)
      verify(row("Block…").opacity <= 0.5)
      root.toastAllowlistReady = true
      root.blocklistBusy = false
      compare(row("Allow Blip notifications").opacity, 1)
      compare(row("Block…").opacity, 1)
    }
    function test_with_everyone_let_in_any_conversation_can_be_told_to_stop() {
      root.toastEveryone = true
      root.toastAllowlist = [group.handle]
      var all = [person, group, sender]
      for (var i = 0; i < all.length; i++) {
        root.toastDenylist = []
        open(all[i])
        compare(row("Silence Blip notifications").enabled, true)
        over(row("Silence Blip notifications"))
        mouseClick(row("Silence Blip notifications"))
        tryVerify(function() { return !contactMenu.visible })
        root.toastDenylist = [all[i].chat]
        open(all[i])
        compare(row("Allow Blip notifications").enabled, true)
        contactMenu.close()
        tryVerify(function() { return !contactMenu.visible })
      }
      compare(root.asked, ["stop", "stop", "stop"])
      compare(root.named, [person.chat, group.chat, sender.chat])
      // whoever spoke last in the group is quiet, and the group is not
      root.toastDenylist = [group.handle]
      open(group)
      verify(row("Silence Blip notifications") !== null)
    }
    function test_an_unread_conversation_is_offered_mark_as_read_group_or_not() {
      open({chat: group.chat, name: group.name, unread: 2})
      compare(shown(), ["Review contact", "Pin", "Rename group…", "Mark as read", "Hide alerts"])
      compare(row("Mark as read").enabled, true)
      compare(row("Mark as read").opacity, 1)
    }
  }
}
'''
    return (template.replace("@FUNCTIONS@", "\n".join(function(source, name) for name in FUNCTIONS))
            .replace("@MENU@", menu))


def main():
    repo = Path(__file__).resolve().parents[1]
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else repo / "BlipView.qml"
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(path) for path in (
            Path("/usr/lib/qt6/bin/qmltestrunner"),
            Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-conversation-menu-ui-") as directory:
        dest = Path(directory)
        shutil.copytree(repo / "icons", dest / "icons")
        (dest / "tst_conversation_menu.qml").write_text(harness(source.read_text()))
        if os.environ.get("BLIP_KEEP_HARNESS"):
            shutil.copyfile(dest / "tst_conversation_menu.qml", os.environ["BLIP_KEEP_HARNESS"])
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic",
                 # Basic, as the other menu tests (the fix is the row's own opacity, whatever the
                 # style: this passes under Fusion, the desktop's default, too); hover is what a desktop has
                 "QT_QUICK_CONTROLS_STYLE": "Basic", "QT_QUICK_CONTROLS_HOVER_ENABLED": "1"},
            check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
