import "Inbox.mjs" as Inbox
import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons

// Screenshot harness. Renders the REAL BlipView against the fake bridge, in a
// plain window, with no bar and no second Omarchy shell fighting the live one.
//
// It stands in for BarWidget: BlipView asks its host for twelve things, and this
// supplies all twelve — `threads` from a genuine `bun collector.ts --deep` run,
// which in the sandbox reaches scripts/demo/fake-imsg instead of a Mac. So the
// list, the avatars, the bubbles, the link card and the share sheet are all
// produced by the shipping code paths.
//
// Run it with scripts/demo/blip-shots, never by hand: it needs the sandbox
// HOME, or the collector would read a real chat.db.
ShellRoot {
  id: shell

  QtObject {
    id: host
    property var threads: []
    property bool online: true
    property string macSession: "unknown"   // "signed-out" shows the notice: `ipc call demo macsession signed-out`
    property int unread: 0
    property bool healthy: true
    property string lastError: ""
    property var readSync: null
    property string readPush: "off"
    property int macUnread: 0
    property string binDir: Quickshell.env("HOME") + "/bin"
    readonly property alias acts: actionQueue.acts
    signal actLanded(var act)
    signal actRefused(var act)
    function act(job) { actionQueue.add(job) }
    function retryAct(id) { actionQueue.retry(id) }
    function dismissAct(id) { actionQueue.dismiss(id) }
    function setActs(list) { if (list !== actionQueue.acts) actionQueue.acts = list }
    property var replyPending: []
    property var uncertainSends: []
    property var savedRows: []
    property bool watchAlive: true
    property bool checking: false
    property bool saveFailed: false
    property var syncSample: ({last:Date.now(),elapsed:245,recovery:1700,interrupted:0})
    property var bridgeHealth: ({mac:"27.2.1",helper:"3.2.0",session:"Signed in",compatibility:"Compatible"})
    function checkBridge() {}
    function reconnectBridge() {}
    function saveItem(guid, action) { host.savedRows = Inbox.changeSaved(host.savedRows, guid, action, Date.now()) }
    property var toastAllowlist: []
    property var typingState: ({})
    property var blockedList: []
    property bool blocklistBusy: false
    property string blocklistError: ""
    property var draftCache: ({})
    property var avatarCache: ({})
    signal replyExited(var job, int code, string reason)
    signal facetimeUpdated(string chat, string phase, bool ok)
    signal conversationBlocked(string chat)
    // The version, from the same manifest.json the shipped widget reads.
    property string version: ""
    // Clock and date patterns, as BarWidget would supply them (README defaults);
    // BLIP_DEMO_TIME_FORMAT etc. override, so a shot can show them configured.
    property string timeFormat: Quickshell.env("BLIP_DEMO_TIME_FORMAT") || "h:mm AP"
    property string dateFormat: Quickshell.env("BLIP_DEMO_DATE_FORMAT") || "MMM d"
    property string dateFormatWithYear: Quickshell.env("BLIP_DEMO_DATE_FORMAT_WITH_YEAR") || "MMM d, yyyy"
    function refresh(deep, markRead, readChat, seen, unreadChat) { collector.reload() }
    function markAllRead() { }
    function markThreadRead(chat) { }
    function markThreadUnread(chat) { }
    function conversationAct(kind, chat) { }
    function blockConversation(chat, handle, aliases) { return true }
    function unblockConversation(chat) { return true }
    function showApp() { }
    function takeFaceTimeFailure(chat) { return "" }
    function reconcileReplies(chat, pending) { }
    function reloadToastAllowlist() { }
    function openFaceTimeLink(u) { return false }
  }

  FileView {
    path: Qt.resolvedUrl("manifest.json").toString().replace(/^file:\/\//, "")
    onLoaded: { try { host.version = String(JSON.parse(text()).version || "") } catch (e) { host.version = "" } }
  }

  Process {
    id: collector
    property string script: Qt.resolvedUrl("collector.ts").toString().replace(/^file:\/\//, "")
    command: ["bun", script, "--deep"]
    running: true
    function reload() { if (!running) running = true }
    stdout: StdioCollector {
      onStreamFinished: {
        try {
          var d = JSON.parse(text.trim())
          if (d.ok === true) {
            host.threads = Array.isArray(d.threads) ? d.threads : []
            host.unread = host.threads.reduce(function (n, t) { return n + (Number(t.unread) || 0) }, 0)
            host.online = true
          }
        } catch (e) { console.log("demo collector: " + e) }
      }
    }
  }
  ActionQueue { id: actionQueue; binDir: host.binDir; onLanded: a => host.actLanded(a); onRefused: a => host.actRefused(a) }

  // A layer-shell panel, not a FloatingWindow: Hyprland TILES a floating
  // window to whatever the layout wants (1253x1375 here), and every shot came
  // out half empty. A layer surface is exactly the size asked for, at the
  // position asked for, so `grim -g` frames it identically every run.
  PanelWindow {
    id: win
    color: "transparent"
    // OVERLAY, above every panel and desk: a full-screen Infomarchy desk on
    // the "top" layer sat over this surface and four README screenshots
    // captured the desktop instead of Blip (2026-09-05). The crop is fixed;
    // what is under it must be ours.
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "blip-demo"
    exclusionMode: ExclusionMode.Ignore
    anchors { top: true; left: true }
    margins { top: win.originY; left: win.originX }
    readonly property int originX: 220
    readonly property int originY: 140
    /** narrow = the bar popout (one column); wide = the app window (two). */
    property bool narrow: false
    implicitWidth: narrow ? 560 : 1120
    implicitHeight: 760
    visible: true

    Rectangle {
      anchors.fill: parent
      color: Commons.Color.background
      radius: Style.space(12)

    BlipView {
      id: view
      anchors.fill: parent
      anchors.margins: Style.space(14)
      hostWidget: host
      surfaceOpen: true
      readActive: false          // a screenshot must never move a read mark
      splitView: !win.narrow
      foreground: Commons.Color.foreground
      urgent: Commons.Color.urgent
      themeFont: Style.font.family
    }

    }

    // Drive the shot from outside: `qs -p <demo shell> ipc call demo open <chat>`
    IpcHandler {
      target: "demo"
      function open(chat: string): string {
        for (var i = 0; i < host.threads.length; i++) {
          if (String(host.threads[i].chat) === chat) { view.openThread(host.threads[i]); return "opened" }
        }
        return "unknown chat"
      }
      function browse(section: string): string {
        view.showInbox(section, view.active ? String(view.active.chat) : "")
        return section
      }
      function filtered(): string { view.unreadOnly = !view.unreadOnly; return String(view.threads.length) }
      function match(): string {
        var index = view.bubbles.findIndex(function(b) { return b.guid && b.text })
        if (index < 0) return "waiting"
        view.searchResults = view.bubbles.map(function(b) { return Object.assign({}, b, {kind:"message", chat:view.active.chat}) })
        view.openSearchHit(view.searchResults[index])
        return "shown"
      }
      function list(): string { view.resetToList(); return "list" }
      function mode(m: string): string { win.narrow = (m === "narrow"); return m }
      function share(url: string): string { return view.shareLink(url) }
      function threads(): string { return String(host.threads.length) }
      function macsession(state: string): string { host.macSession = state; return state }
      function readsync(state: string): string {
        if (state === "locked") host.readSync = { pending: 1, reason: "locked", label: "Read sync paused (1)", detail: "Read updates are queued and will sync when unlocked. The Mac's screen is locked, so System Events can reach no window; unlock it, or set System Settings ▸ Lock Screen ▸ Start Screen Saver when inactive to Never (README, Keeping the Mac awake)" }
        else if (state === "pending") host.readSync = { pending: 2, reason: "pending", label: "Read sync pending (2)", detail: "2 read updates are queued and retrying automatically." }
        else host.readSync = null
        return state
      }
    }
  }
}
