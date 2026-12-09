#!/usr/bin/env python3
"""Press real keys on the app window's shipping key handlers under QtTest.

In the window the list shows the cursor row's conversation beside it, so a key
typed while the LIST has the keyboard starts a reply: the draft takes the
keyboard and the character (window-keys.ts says which keys are typing). New
Message and Mark as Unread are on Ctrl there, and the slash still searches.

What runs here is cut out of the real files: BlipWindow.qml's two key handlers
(the FocusScope and the navCatcher inside it), and from BlipView.qml
catchListKey, typeReply, catchNavKey, handleTextKey, the peek and its commit,
openThread, markUnread, back, unwind, and the properties that gate all of it
(editorActive, replyByTyping). The draft is a real TextArea carrying the
shipping field's own placeholder, readOnly and focus lines, because the two
questions that matter are what a real text field does with a key it is given
and what it lets through. Its Enter is a stand-in that records what would be
sent; the rest of the view is stand-ins that record what they were asked, and
a function the cut code calls that nothing here defines is declared to do
nothing.

Requires Qt 6's qmltestrunner and the QtQuick, QtQuick.Controls and QtTest QML
modules. Optional arguments run the same checks against another BlipView.qml
and BlipWindow.qml.
"""
from pathlib import Path
import os
import re
import shutil
import subprocess
import sys
import tempfile

FUNCTIONS = ("typeReply", "catchListKey", "catchNavKey", "catchEscape", "unwind", "handleTextKey",
             "peekCursor", "commitPeek", "markRead", "isShowing", "openThread", "moveCursor",
             "cursorMoved", "activateCursor", "indexOfChat", "isSendable", "isGroupId", "markUnread",
             "back", "clearThread", "closeShare")
PROPERTIES = ("editorActive", "replyByTyping", "cursorShown", "inThread", "listShowing")
FIELD_LINES = ("onActiveFocusChanged", "onTextChanged", "readOnly", "placeholderText")


def harness(source, window):
    def function(name):
        start = source.index(f"  function {name}(")
        line = source[start:source.index("\n", start)]
        if line.rstrip().endswith("}"):      # a one-line function is its line
            return line
        return source[start:source.index("\n  }", start) + len("\n  }")]

    def declared(name):
        # a declaration, and the deeper-indented lines its expression runs on to
        found = re.search(rf"^  (?:readonly )?property \w+ {name}:.*(?:\n    +\S.*)*", source, re.M)
        if not found:
            sys.exit(f"BlipView.qml no longer declares {name}")
        return found.group(0)

    # The draft field's own lines, from its declaration down to its key handler.
    start = source.index("id: composeField")
    field = source[start:source.index("Keys.onPressed", start)]
    field_lines = []
    for name in FIELD_LINES:
        found = re.search(rf"^\s+{name}: .*$", field, re.M)
        if not found:
            sys.exit(f"the draft field no longer sets {name}")
        field_lines.append(found.group(0).strip())

    # The window's key handling: everything from the FocusScope to the view it
    # wraps. The view is replaced by the stand-in below, the handlers are not.
    start = window.index("  FocusScope {\n    id: scope")
    scope = window[start:window.index("      BlipView {", start)]
    if "onNavigationFocusRequested: navCatcher.forceActiveFocus()" not in window:
        sys.exit("BlipWindow.qml no longer returns list focus to navCatcher")
    timer = re.search(r"^  Timer \{ id: peekTimer; .*$", source, re.M)
    if not timer:
        sys.exit("BlipView.qml no longer declares peekTimer on one line")

    view = '''      Item {
        id: root
        anchors.fill: parent
        signal navigationFocusRequested()
        onNavigationFocusRequested: navCatcher.forceActiveFocus()

        property var threads: []
        property int cursor: -1
        property bool splitView: true
        property bool peeking: false
        property var active: null
        property bool online: true
        property bool searching: false
        property bool newMode: false
        property string shareUrl: ""
        property int attachCount: 0
        property bool bubbleFocused: false
        property var focusedAudio: null
        property bool loading: false
        property bool rendered: true     // a conversation that is shown has loaded
        property bool readActive: true
        property string seenTs: "seen"
        property var drafts: ({})

        // what the rest of the view was asked to do
        property var shown: []
        property var reads: []
        property var unreads: []
        property var sent: []
        property int searches: 0
        property int news: 0
        function showThread(t) {
          active = t
          shown = shown.concat([String(t.chat)])
          composeField.text = drafts[String(t.chat)] || ""
          composeField.cursorPosition = composeField.length
        }
        function startSearch() { searches++; searching = true; searchField.forceActiveFocus() }
        function exitSearch() { searching = false; navigationFocusRequested() }
        function startNew() { news++; newMode = true; newField.forceActiveFocus() }
        function exitNew() { newMode = false; navigationFocusRequested() }
        function stopAudio() {}
        function clearAttachments() {}
        function scrollCursorIntoView() {}
        function catchPagingKey(key) { return false }
        function markAllRead() {}
        QtObject { id: contactReview; property bool opened: false; function back() {} }
        QtObject { id: emojiPopup; property bool visible: false }
        QtObject { id: messageMenu; property bool visible: false; function close() {} }
        QtObject { id: contactMenu; property bool visible: false }
        property var blockConfirmTarget: null
        property bool blockedDrawerOpen: false
        function closeBlockConfirm() { blockConfirmTarget = null }
        function closeBlockedDrawer() { blockedDrawerOpen = false }
        property QtObject hostWidget: QtObject {
          function markThreadRead(chat, seen, act) { root.reads = root.reads.concat([chat]) }
          function markThreadUnread(chat) { root.unreads = root.unreads.concat([chat]) }
          function refresh(deep, read) {}
        }
        Item { id: threadFlick; property real contentY: 0 }
        TextInput { id: searchField }
        TextInput { id: newField }
        TextArea {
          id: composeField
          width: 300; height: 80
          @FIELD@
          // Stand-in for the field's own Enter: what would be sent.
          Keys.onPressed: function(event) {
            if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter)
                && !(event.modifiers & Qt.ShiftModifier)) {
              event.accepted = true
              root.sent = root.sent.concat([text])
            }
          }
        }
        @TIMER@

        @PROPERTIES@
        @STANDINS@
        @NOOPS@
        @FUNCTIONS@
      }
    }
  }
'''
    code = "\n".join(function(name) for name in FUNCTIONS)
    known = set(re.findall(r"^\s+(?:readonly )?property \w+ (\w+)", view, re.M)) | set(PROPERTIES)
    local = set(re.findall(r"\bvar (\w+)", code))
    # anything the cut code assigns that nothing here declares gets a stand-in
    # (comments are prose: "Right = into the right pane" assigns nothing)
    plain = re.sub(r"/\*.*?\*/|//[^\n]*", "", code, flags=re.S)
    assigned = set(re.findall(r"(?<![\w.])([a-z]\w*) = ", plain))
    standins = "\n        ".join(f"property var {name}" for name in sorted(assigned - known - local))
    # ... and anything it CALLS on the view that is neither cut out here nor
    # stood in for above does nothing: a function another change adds to
    # openThread or back is not this file's business
    called = set(re.findall(r"(?<![\w.])([a-z]\w*)\(", plain)) | set(re.findall(r"\broot\.([a-z]\w*)\(", plain))
    defined = set(FUNCTIONS) | set(re.findall(r"(?:function|signal) (\w+)\(", view + plain))
    language = {"function", "if", "for", "while", "switch", "return", "typeof", "catch",
                "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "qsTr"}
    noops = "\n        ".join(f"function {name}() {{}}" for name in sorted(called - defined - language - local))
    view = (view.replace("@FIELD@", "\n          ".join(field_lines))
            .replace("@TIMER@", timer.group(0).strip())
            .replace("@PROPERTIES@", "\n".join(declared(name) for name in PROPERTIES))
            .replace("@STANDINS@", standins)
            .replace("@NOOPS@", noops)
            .replace("@FUNCTIONS@", code))

    # The view's own modules that the cut code calls: WindowKeys here, and
    # whatever else a tree with more in it reaches from the same functions.
    modules = [(file, name) for file, name in re.findall(r'^import "(\w+\.mjs)" as (\w+)$', source, re.M)
               if re.search(rf"\b{name}\.", view)]
    if "WindowKeys.mjs" not in [file for file, _ in modules]:
        sys.exit("the window's key handling no longer asks WindowKeys.mjs")
    imports = "\n".join(f'import "{file}" as {name}' for file, name in modules)

    template = '''import QtQuick
import QtQuick.Controls
import QtTest
@IMPORTS@
Item {
  id: top
  width: 800; height: 600
  // the handlers below say win.visible and view.<function>
  QtObject { id: win; property bool visible: true }
  readonly property Item view: root

@SCOPE@@VIEW@
  TestCase {
    name: "BlipTypeToReply"
    when: windowShown
    readonly property string hint: "Start typing to focus and reply"
    readonly property string a: "+15550100001"
    readonly property string b: "+15550100002"
    readonly property string group: "chat000000000000000001"
    function rows() {
      return [{chat: a, name: "A", last_ts: "2026-12-08T12:10:00Z"},
              {chat: b, name: "B", last_ts: "2026-12-08T12:05:00Z"},
              // a group whose guid is not known yet cannot be sent to
              {chat: group, name: "G", last_ts: "2026-12-08T09:00:00Z"}]
    }
    function init() {
      win.visible = true
      root.splitView = true
      root.online = true
      root.searching = false
      root.newMode = false
      root.shareUrl = ""
      root.attachCount = 0
      root.bubbleFocused = false
      root.loading = false
      root.rendered = true
      root.drafts = ({})
      peekTimer.stop()
      root.peeking = false
      root.active = null
      composeField.text = ""
      searchField.text = ""
      root.threads = rows()
      root.cursor = 0
      root.shown = []; root.reads = []; root.unreads = []; root.sent = []
      root.searches = 0; root.news = 0
      navCatcher.forceActiveFocus()
      verify(navCatcher.activeFocus)
    }
    /** The cursor rests on a row and its conversation is beside the list. */
    function peekAt(i) {
      root.cursor = i
      peekTimer.stop()
      root.peekCursor()
      compare(root.peeking, true)
      compare(String(root.active.chat), String(root.threads[i].chat))
      verify(navCatcher.activeFocus)
    }
    function untouched() {
      compare(composeField.text, "")
      verify(!composeField.activeFocus)
      compare(root.peeking, true)
      compare(root.reads.length, 0)
      compare(root.sent.length, 0)
    }

    // ---- typing is a reply
    function test_a_letter_starts_the_reply() {
      peekAt(0)
      compare(root.replyByTyping, true)
      compare(composeField.placeholderText, hint)
      keyClick("h")
      verify(composeField.activeFocus)
      compare(composeField.text, "h")
      compare(composeField.cursorPosition, 1)
      // answering is reading: the peek is committed, by the field's own focus line
      compare(root.peeking, false)
      compare(root.reads, [a])
      // and the field no longer asks to be typed into
      compare(root.editorActive, true)
      compare(root.replyByTyping, false)
      compare(composeField.placeholderText, "iMessage")
      compare(root.drafts[a], "h")
    }
    function test_the_keys_after_it_are_the_fields_own() {
      peekAt(0)
      keyClick("h"); keyClick("i"); keyClick("!")
      compare(composeField.text, "hi!")
      compare(root.sent.length, 0)
      keyClick(Qt.Key_Return)
      compare(root.sent, ["hi!"])
    }
    function test_the_old_shortcut_letters_are_text_data() {
      return [{tag: "n", key: "n"}, {tag: "N", key: "N"}, {tag: "u", key: "u"}, {tag: "U", key: "U"},
              {tag: "1", key: "1"}, {tag: "2", key: "2"}, {tag: "9", key: "9"},
              {tag: "r", key: "r"}, {tag: "a", key: "a"}, {tag: "question", key: "?"},
              {tag: "colon", key: ":"}]
    }
    function test_the_old_shortcut_letters_are_text(data) {
      peekAt(0)
      keyClick(data.key)
      compare(composeField.text, data.key)
      verify(composeField.activeFocus)
      compare(root.news, 0)
      compare(root.searches, 0)
      compare(root.unreads.length, 0)
      compare(String(root.active.chat), a)   // "2" did not open the second conversation
      compare(root.shown, [a])
    }
    function test_it_goes_where_the_caret_is_after_the_draft_that_was_there() {
      root.drafts[a] = "see you "
      peekAt(0)
      compare(composeField.text, "see you ")
      keyClick("a"); keyClick("t")
      compare(composeField.text, "see you at")
    }
    function test_a_key_typed_before_the_peek_lands_answers_the_cursor_row() {
      root.drafts[a] = "for A"
      peekAt(0)
      keyClick(Qt.Key_Down)                  // the cursor moves; B is on screen 250 ms later
      compare(root.cursor, 1)
      compare(String(root.active.chat), a)
      verify(peekTimer.running)
      keyClick("h")
      compare(String(root.active.chat), b)
      compare(composeField.text, "h")
      compare(root.drafts[b], "h")
      compare(root.drafts[a], "for A")
      compare(root.reads, [b])
      verify(!peekTimer.running)
    }

    // ---- what is not typing
    function test_the_slash_searches() {
      peekAt(0)
      keyClick("/")
      compare(root.searches, 1)
      verify(searchField.activeFocus)
      compare(composeField.text, "")
      compare(root.reads.length, 0)
    }
    function test_ctrl_n_is_new_message() {
      peekAt(0)
      keyClick(Qt.Key_N, Qt.ControlModifier)
      compare(root.news, 1)
      verify(newField.activeFocus)
      compare(composeField.text, "")
      compare(root.reads.length, 0)
    }
    function test_ctrl_u_marks_the_cursor_row_unread() {
      peekAt(1)
      keyClick(Qt.Key_U, Qt.ControlModifier)
      compare(root.unreads, [b])
      compare(root.reads.length, 0)
      compare(root.active, null)             // markUnread leaves the conversation it marks
      compare(composeField.text, "")
    }
    function test_other_chords_do_nothing_data() {
      return [{tag: "Ctrl+Shift+N", key: Qt.Key_N, mods: Qt.ControlModifier | Qt.ShiftModifier},
              {tag: "Ctrl+Alt+U", key: Qt.Key_U, mods: Qt.ControlModifier | Qt.AltModifier},
              {tag: "Ctrl+A", key: Qt.Key_A, mods: Qt.ControlModifier},
              {tag: "Alt+N", key: Qt.Key_N, mods: Qt.AltModifier},
              {tag: "Super+U", key: Qt.Key_U, mods: Qt.MetaModifier},
              {tag: "Space", key: Qt.Key_Space, mods: Qt.NoModifier},
              {tag: "Backspace", key: Qt.Key_Backspace, mods: Qt.NoModifier},
              {tag: "F5", key: Qt.Key_F5, mods: Qt.NoModifier}]
    }
    function test_other_chords_do_nothing(data) {
      peekAt(0)
      keyClick(data.key, data.mods)
      untouched()
      compare(root.news, 0); compare(root.searches, 0); compare(root.unreads.length, 0)
      compare(String(root.active.chat), a)
    }
    function test_arrows_and_enter_are_the_lists() {
      peekAt(0)
      keyClick(Qt.Key_Down)
      compare(root.cursor, 1)
      verify(navCatcher.activeFocus)
      compare(composeField.text, "")
      keyClick(Qt.Key_Up)
      compare(root.cursor, 0)
      keyClick(Qt.Key_Return)                // opens the cursor row; it never sends
      tryVerify(function() { return composeField.activeFocus })
      compare(root.sent.length, 0)
      compare(composeField.text, "")
      compare(root.reads, [a])
    }
    function test_escape_still_unwinds() {
      peekAt(0)
      keyClick(Qt.Key_Escape)
      compare(root.active, null)
      compare(win.visible, true)
      keyClick(Qt.Key_Escape)
      compare(win.visible, false)
    }

    // ---- where there is nothing to reply to
    function test_no_conversation_showing() {
      compare(root.replyByTyping, false)
      keyClick("h")
      compare(composeField.text, "")
      verify(!composeField.activeFocus)
      compare(root.shown.length, 0)
    }
    function test_a_conversation_that_cannot_be_sent_to() {
      peekAt(2)
      compare(root.replyByTyping, false)
      compare(composeField.placeholderText, "Read-only — group id unknown")
      keyClick("h")
      untouched()
    }
    function test_offline() {
      root.online = false
      peekAt(0)
      compare(root.replyByTyping, false)
      compare(composeField.placeholderText, "iMessage")
      keyClick("h")
      untouched()
    }
    function test_a_share_sheet_over_the_conversation() {
      peekAt(0)
      root.shareUrl = "https://example.com"
      compare(composeField.placeholderText, "iMessage")
      keyClick("h")
      untouched()
    }
    function test_a_selected_bubble_keeps_its_keys() {
      peekAt(0)
      root.bubbleFocused = true
      compare(composeField.placeholderText, "iMessage")
      keyClick("h")
      untouched()
      keyClick(Qt.Key_N, Qt.ControlModifier)
      compare(root.news, 0)
    }
    function test_the_search_field_keeps_its_typing() {
      peekAt(0)
      keyClick("/")
      keyClick("n"); keyClick("u"); keyClick("1")
      compare(searchField.text, "nu1")
      compare(composeField.text, "")
      compare(root.news, 0)
    }
    function test_a_queued_file_keeps_its_own_words() {
      peekAt(0)
      root.attachCount = 1
      compare(composeField.placeholderText, "caption (optional) — Enter sends the file")
    }
    function test_the_popout_is_not_this() {
      root.splitView = false
      root.showThread(root.threads[0])
      compare(root.replyByTyping, false)
      compare(composeField.placeholderText, "iMessage")
      compare(root.typeReply("h"), false)
      compare(composeField.text, "")
    }

    // ---- with the draft holding the keyboard
    function test_an_empty_focused_draft_lets_ctrl_n_and_ctrl_u_through() {
      root.openThread(root.threads[0])
      tryVerify(function() { return composeField.activeFocus })
      compare(composeField.placeholderText, "iMessage")
      keyClick(Qt.Key_U, Qt.ControlModifier)
      compare(root.unreads, [a])
      compare(composeField.text, "")
      root.openThread(root.threads[0])
      tryVerify(function() { return composeField.activeFocus })
      keyClick(Qt.Key_N, Qt.ControlModifier)
      compare(root.news, 1)
      compare(composeField.text, "")
    }
    function test_a_draft_with_text_keeps_them() {
      root.openThread(root.threads[0])
      tryVerify(function() { return composeField.activeFocus })
      keyClick("x")
      keyClick(Qt.Key_N, Qt.ControlModifier)
      keyClick(Qt.Key_U, Qt.ControlModifier)
      keyClick("/")
      compare(composeField.text, "x/")       // and neither chord typed a letter
      compare(root.news, 0)
      compare(root.unreads.length, 0)
      compare(root.searches, 0)
      compare(String(root.active.chat), a)
    }
  }
}
'''
    return (template.replace("@IMPORTS@", imports).replace("@SCOPE@", scope).replace("@VIEW@", view),
            [file for file, _ in modules])


def main():
    repo = Path(__file__).resolve().parents[1]
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else repo / "BlipView.qml"
    window = Path(sys.argv[2]) if len(sys.argv) > 2 else repo / "BlipWindow.qml"
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(path) for path in (
            Path("/usr/lib/qt6/bin/qmltestrunner"),
            Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-type-reply-ui-") as directory:
        dest = Path(directory)
        test, modules = harness(source.read_text(), window.read_text())
        for module in modules:
            shutil.copyfile(source.parent / module, dest / module)
        (dest / "tst_type_reply.qml").write_text(test)
        if os.environ.get("BLIP_KEEP_HARNESS"):
            shutil.copyfile(dest / "tst_type_reply.qml", os.environ["BLIP_KEEP_HARNESS"])
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen",
                 "QT_QPA_PLATFORMTHEME": "generic", "QT_QUICK_CONTROLS_STYLE": "Basic"},
            check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
