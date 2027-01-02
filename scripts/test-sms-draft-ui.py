#!/usr/bin/env python3
"""Exercise actual QML routing, acceptance, peek and focus guards with fake chats, and one draft in two open fields."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]

def extract(file, name):
    source = (repo / file).read_text()
    start = source.index("  function " + name + "(")
    # Most functions are multiline; also support the single-line isShowing.
    line = source.index("\n", start)
    if source[start:line].rstrip().endswith("}"):
        return source[start:line]
    end = source.index("\n  }", start) + len("\n  }")
    return source[start:end]

view = '''import QtQuick
import "SmsDraft.mjs" as SmsDraft
import "Inbox.mjs" as Inbox
Item {
  id: root
  property var active: null
  property bool inThread: active !== null
  property bool historyOpen: false
  property bool contactsOpen: false
  property bool newMode: false
  property bool editOpen: false
  property var blockedList: []
  property var hostWidget
  readonly property var drafts: hostWidget.draftCache
  readonly property string preview: Inbox.sidebarDraftPreview(drafts, hostWidget.target)
  property int attachCount: 0
  property var replyTarget: null
  property bool sendable: true
  property bool peeking: false
  property bool loading: false
  property bool rendered: true
  property string seenTs: "synthetic"
  property int reads: 0
  property int switches: 0
  property int landEnds: 0
  property alias text: composeField.text
  property alias cursorPosition: composeField.cursorPosition
  property alias composerFocused: composeField.activeFocus
  property alias sidebarFocused: sidebar.activeFocus
  function isSendable(t) { return sendable && !t.readOnly }
  function markRead(chat, seen) { reads++ }
  function endLanding() { landEnds++ }
  function navigationFocusRequested() { sidebar.forceActiveFocus() }
  // The ordinary open's contract: set active, restore its cached text, load.
  function openThread(t) {
    switches++
    active = t
    peeking = false
    loading = true
    rendered = false
    composeField.text = drafts[String(t.chat)] || ""
    composeField.cursorPosition = composeField.length
    Qt.callLater(function() { composeField.forceActiveFocus() })
  }
  Timer { id: peekTimer }
  Item { id: contactReview; property bool opened: false }
  TextEdit { id: sidebar; width: 20; height: 20 }
  property alias field: composeField
  onDraftsChanged: followDraft()
  ComposerInput { id: composeField; width: 100; height: 30; y: 25
    onTextChanged: if (root.active) Inbox.setDraft(root.hostWidget, String(root.active.chat), text)
  }
''' + "\n".join(extract("BlipView.qml", name) for name in (
    "canOpenSmsDraft", "openSmsDraft", "prefillSmsDraft", "isShowing",
    "commitPeek", "focusDefault", "followDraft")) + "\n}\n"

qml = '''import QtQuick
import QtTest
Item {
  id: root
  width: 400; height: 300
  property string target: "+15551234567"
  property string other: "+15557654321"
  property var thread: ({chat: target, handle: target})
  property var threads: [thread]
  property var draftCache: ({})
  property bool windowVisible: false
  property int raises: 0
  function showApp() { raises++ }
  property var windowLoader: ({item: win})
  property var panelLoader: ({item: pop})
  DraftView { id: win; y: 100; hostWidget: root }
  DraftView { id: panelView; hostWidget: root }
  QtObject {
    id: pop
    property bool opened: false
    property var view: panelView
    property var panel: ({visible: opened})
    property var hostWidget: null
    property int shows: 0
    property int seats: 0
    property var controller: ({show: function() { pop.shows++; pop.opened = true }})
    function seatAnchor() { seats++ }
''' + "\n".join(extract("Panel.qml", name).replace("root.seatAnchor()", "pop.seatAnchor()").replace("root.open(true)", "pop.open(true)") for name in ("open", "openSmsDraft")) + '''
  }
''' + extract("BarWidget.qml", "openSmsDraft") + '''
  TestCase {
    name: "SmsDraft"
    when: windowShown
    function init() {
      for (const v of [win, panelView]) {
        v.active = null; v.text = ""; v.historyOpen = false
        v.contactsOpen = false; v.newMode = false; v.editOpen = false
        v.blockedList = []; v.attachCount = 0; v.replyTarget = null
        v.sendable = true; v.peeking = false; v.loading = false
        v.rendered = true; v.reads = 0; v.switches = 0; v.landEnds = 0
      }
      root.draftCache = ({})
      root.thread = {chat: root.target, handle: root.target}
      root.windowVisible = false; root.raises = 0
      pop.opened = false; pop.shows = 0; pop.seats = 0
    }
    function open(body) { return root.openSmsDraft({digits: "15551234567", body: body}) }
    function test_draft_previews_follow_both_surfaces() {
      win.active = root.thread
      win.text = "  first  line "
      compare(panelView.preview, "first line")
      win.text = "changed"
      compare(panelView.preview, "changed")
      win.text = ""
      compare(panelView.preview, "")
      panelView.active = root.thread
      panelView.text = "another"
      compare(win.preview, "another")
    }
    function both() { win.active = root.thread; panelView.active = root.thread }
    function test_an_open_field_follows_the_other_one() {
      both()
      win.text = "first"
      compare(panelView.text, "first"); compare(panelView.cursorPosition, 5)
      panelView.text = "first and newer"
      compare(win.text, "first and newer")
      win.text = ""                                          // sent from the window
      compare(panelView.text, ""); compare(root.draftCache, {})
    }
    function test_a_key_in_the_older_field_keeps_the_newer_words() {
      win.active = root.thread; win.text = "old"
      panelView.active = root.thread; panelView.followDraft()
      panelView.text = "old, then more"
      win.field.forceActiveFocus()
      keyClick("x")
      compare(win.text, "old, then morex")
      compare(panelView.text, "old, then morex")
      compare(root.draftCache[root.target], "old, then morex")
    }
    function test_the_caret_of_the_field_being_typed_in_stays() {
      both(); win.text = "ac"
      win.field.forceActiveFocus(); win.cursorPosition = 1
      keyClick("b")
      compare(win.text, "abc"); compare(win.cursorPosition, 2)
      compare(panelView.text, "abc")
    }
    function test_a_name_becomes_one_emoji_in_both() {
      both()
      win.field.forceActiveFocus()
      for (const c of "a :heart:") keyClick(c)
      verify(win.text.length > 2 && win.text.indexOf(":") < 0, win.text)
      compare(panelView.text, win.text)
      compare(root.draftCache[root.target], win.text)
      compare(panelView.field.shortcode, null)
    }
    function test_another_conversation_is_left_alone() {
      win.active = root.thread; win.text = "mine"
      panelView.active = {chat: root.other}; panelView.text = "theirs"
      win.text = ""
      compare(panelView.text, "theirs"); compare(root.draftCache[root.other], "theirs")
      panelView.active = null; panelView.text = ""           // left: the draft stays
      compare(root.draftCache[root.other], "theirs")
    }
    function test_visible_window_wins_over_busy_popout() {
      win.active = root.thread; win.peeking = true; root.windowVisible = true
      win.navigationFocusRequested()
      verify(win.sidebarFocused)
      panelView.active = {chat: root.other}; panelView.historyOpen = true
      panelView.attachCount = 1; panelView.replyTarget = {id:1}
      panelView.text = "keep me"; pop.opened = true
      compare(open("Hello ☀"), "shown")
      compare(win.text, "Hello ☀"); compare(win.cursorPosition, win.text.length)
      verify(!win.peeking); compare(win.reads, 1); verify(win.composerFocused)
      compare(root.raises, 1); compare(pop.shows, 0)
      compare(panelView.text, "keep me"); compare(panelView.attachCount, 1)
      compare(panelView.replyTarget.id, 1)
      compare(panelView.active.chat, root.other)
      compare(open("replace"), "kept")
      compare(win.text, "Hello ☀"); compare(root.raises, 1)
    }
    function test_loading_peek_and_failed_peek_never_read_early() {
      win.active = root.thread; root.windowVisible = true
      win.peeking = true; win.loading = true
      compare(open("loading"), "shown")
      verify(!win.peeking); compare(win.reads, 0); verify(win.composerFocused)
      win.text = ""; win.peeking = true; win.loading = false; win.rendered = false
      compare(open("failed load"), "shown")
      compare(win.reads, 0)
    }
    function test_refusal_preserves_surface_chat_and_focus() {
      panelView.active = {chat: root.other}; panelView.text = "keep"
      panelView.navigationFocusRequested()
      verify(panelView.sidebarFocused)
      root.thread = {chat: root.target, readOnly: true}
      compare(open("no"), "kept")
      compare(panelView.active.chat, root.other); compare(panelView.text, "keep")
      compare(panelView.switches, 0); compare(panelView.reads, 0)
      compare(pop.shows, 0); verify(!pop.opened); verify(panelView.sidebarFocused)
      root.thread = {chat: root.target}
      panelView.attachCount = 1
      compare(open("no"), "kept")
      panelView.attachCount = 0; panelView.replyTarget = {id:1}
      compare(open("no"), "kept")
      panelView.replyTarget = null; root.draftCache[root.target] = "saved"
      compare(open("no"), "kept")
      compare(panelView.switches, 0); compare(panelView.reads, 0)
      compare(pop.shows, 0); compare(root.draftCache[root.target], "saved")
    }
    function test_new_thread_stages_body_before_open() {
      panelView.active = {chat: root.other}; panelView.text = "previous"
      compare(open("new"), "shown")
      compare(panelView.active.chat, root.target); compare(panelView.text, "new")
      compare(root.draftCache[root.other], "previous")
      compare(panelView.switches, 1); compare(pop.shows, 1)
      compare(panelView.reads, 0); verify(pop.opened)
      tryVerify(function() { return panelView.composerFocused })
      compare(open("replace"), "kept"); compare(panelView.switches, 1)
      compare(open("/attach /tmp/file"), "kept"); compare(panelView.text, "new")
    }
    function test_window_refusal_does_not_fall_back_to_popout() {
      win.active = root.thread; win.peeking = true; root.windowVisible = true
      win.attachCount = 1
      compare(open("no"), "kept"); verify(win.peeking)
      compare(win.reads, 0); compare(root.raises, 0); compare(pop.shows, 0)
      win.attachCount = 0
      verify(!win.prefillSmsDraft(root.other, "wrong"))
      verify(!win.prefillSmsDraft(root.target, "/attach /tmp/file"))
      compare(win.text, "")
    }
  }
}
'''
runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner") or "/usr/lib/qt6/bin/qmltestrunner"
with tempfile.TemporaryDirectory(prefix="blip-sms-ui-") as d:
    folder = Path(d)
    shutil.copy2(repo / "SmsDraft.mjs", folder)
    shutil.copy2(repo / "Inbox.mjs", folder)
    for name in ("ComposerInput.qml", "EmojiPicker.mjs", "EmojiText.mjs"):
        shutil.copy2(repo / name, folder)
    io = folder / "imports/Quickshell/Io"
    io.mkdir(parents=True)
    (io / "qmldir").write_text("module Quickshell.Io\nProcess 1.0 Process.qml\nStdioCollector 1.0 StdioCollector.qml\n")
    (io / "StdioCollector.qml").write_text("import QtQuick\nQtObject { property string text: ''; signal streamFinished() }\n")
    (io / "Process.qml").write_text("""import QtQuick
QtObject {
  property var command: []
  property bool running: false
  property bool stdinEnabled: false
  property QtObject stdout
  signal exited(int code, int status)
  function write(s) {}
}
""")
    (folder / "DraftView.qml").write_text(view)
    (folder / "tst_smsdraft.qml").write_text(qml)
    subprocess.run([runner, "-input", d, "-import", str(folder / "imports")], check=True,
                   env=dict(os.environ, QT_QPA_PLATFORM="offscreen", QT_QUICK_BACKEND="software"))
