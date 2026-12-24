import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import qs.Commons as Commons
import "SidebarWidth.mjs" as SidebarWidth

// Blip window — the "actual app": a Messages.app-style two-pane window.
//
// Hosted INSIDE the Omarchy shell (like the dev-gallery's FloatingWindow), so
// it shares the bar widget's poller, push watcher, and read-state ledger —
// no daemon, no second collector. `hostWidget` is injected by BarWidget.
//
// The content is the SAME BlipView the bar popout renders, in splitView:
// sidebar + conversation side by side, with every feature the popout has
// (tapbacks, receipts, inline photos, replies, search, composer,
// attachments). No PanelKeyCatcher here — a normal window keeps normal
// editor/Tab behavior; Esc unwinds the view (thread → list, search → list)
// and closes the window only when there is nothing left to unwind. Up/Down
// and Enter walk the thread list while no editor has focus.
FloatingWindow {
  id: win
  property var hostWidget: null
  // "Blip (3)" while unread exists — selectors match the "Blip" PREFIX.
  property string restorationTitle: ""
  title: restorationTitle || "Blip" + (hostWidget && hostWidget.unread > 0 ? " (" + hostWidget.unread + ")" : "")
  // Same fill as Omarchy's other FloatingWindow (dev gallery). A 0.70
  // alpha assumed Hyprland blur, which Omarchy 4.x ships off.
  color: hostWidget && hostWidget.appearance ? hostWidget.appearance.background : Commons.Color.background
  // Style.space() carries Omarchy's spacing scale, which follows [font]
  // base-size: a bare literal here stays put while the text inside grows.
  implicitWidth: Style.space(1040)
  implicitHeight: Style.space(720)
  minimumSize: Qt.size(Style.space(720), Style.space(480))
  visible: false
  // Focused = Hyprland's active toplevel is this window (title prefix "Blip").
  // A visible-but-unfocused window keeps refreshing but does not mark read.
  // Exact title, not a prefix: a terminal or tab titled "Blip documentation"
  // used to count as this window being read (Astra A#6). The title is ours
  // ("Blip" or "Blip (N)"), so equality identifies it.
  readonly property bool focused: visible && Hyprland.activeToplevel !== null
    && String(Hyprland.activeToplevel.title || "") === win.title

  // Proxies BarWidget relies on (same names as the popout host).
  readonly property bool inThread: view.inThread
  readonly property var active: view.active
  readonly property bool loading: view.loading
  readonly property bool rendered: view.rendered && !view.historyOpen
  readonly property string seenTs: view.seenTs
  readonly property bool peeking: view.peeking
  readonly property string activeLastTs: view.activeLastTs
  function openThread(t) { view.openThread(t) }
  function prefillSmsDraft(chat, body) { return visible && view.prefillSmsDraft(chat, body) }
  function shareLink(url) { return view.shareLink(url) }
  function pushReload() { view.pushReload() }
  function cityStatus() { return view.cityStatus() }
  function navText(event) {
    if (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))
      return ""
    if (event.key === Qt.Key_Slash && !(event.modifiers & Qt.ShiftModifier)) return "/"
    if (event.key === Qt.Key_N) return "n"
    var typed = event.text
    if (typed && typed.length > 0) return typed
    if (event.modifiers & Qt.ShiftModifier)
      return ""
    if (event.key >= Qt.Key_1 && event.key <= Qt.Key_9) return String.fromCharCode(event.key)
    return typed
  }

  // ---- persistence: the window lives inside the shell process, so every
  // omarchy-restart-shell (every plugin deploy/update) would kill it. Remember
  // "was open", size and workspace in window.json; restore quietly on start.
  // Idle/DPMS remaps as a new client on the focused workspace — that is not a
  // new home. Only a user move updates savedWorkspace; a remap is sent back.
  readonly property string stateDir: Quickshell.env("HOME") + "/.local/state/blip"
  readonly property string restoreScript: Qt.resolvedUrl("window-restore.ts").toString().replace(/^file:\/\//, "")
  property bool restoring: true
  property bool restoreReady: false
  property bool explicitShow: false
  property string savedWorkspace: ""
  // Match this shell process and this exact window, never another app's title.
  readonly property var ownToplevel: Hyprland.toplevels.values.find(function(t) {
    return Number(t.lastIpcObject.pid) === Quickshell.processId && t.title === win.title
  }) || null
  readonly property string currentWorkspace: ownToplevel && ownToplevel.workspace
    ? String(ownToplevel.workspace.name) : ""
  function ourAddress() {
    return ownToplevel && ownToplevel.lastIpcObject ? String(ownToplevel.lastIpcObject.address || "") : ""
  }
  function sameAddress(a, b) {
    // Raw Hyprland IPC events give bare hex ("5b5a..."); lastIpcObject.address
    // is 0x-prefixed. Strip both before comparing or a real user move is
    // never recognized and gets reverted by strayReturn as a stray remap.
    function norm(x) { return String(x).toLowerCase().replace(/^0x/, "") }
    return !!a && !!b && norm(a) === norm(b)
  }
  function eventParts(event, count) {
    try { if (event && event.parse) return event.parse(count) } catch (e) { }
    return String(event && event.data ? event.data : "").split(",")
  }
  // Keep in lockstep with workspaceDecision() in window-restore.ts.
  function workspaceDecision(incoming, reason) {
    if (!incoming) return "ignore"
    // Lockstep with window-restore.ts: only a deliberate move claims a home.
    if (savedWorkspace === "") return reason === "move" ? "save" : "ignore"
    if (incoming === savedWorkspace) return "ignore"
    if (reason === "move") return "save"
    if (reason === "map" || reason === "monitor") return "return"
    return "ignore"
  }
  function runRestore() {
    var args = ["bun", restoreScript]
    for (var i = 0; i < arguments.length; i++) args.push(String(arguments[i]))
    Quickshell.execDetached(args)
  }
  // With every output gone Hyprland 0.56 segfaults moving a floating window,
  // so a stray waits for monitoradded (window-restore.ts moveIsSafe()).
  function hasRealScreen() {
    for (var i = 0; i < Quickshell.screens.length; i++) {
      var s = Quickshell.screens[i]
      if (s && s.name && s.width > 0 && s.height > 0) return true
    }
    return false
  }
  function applyWorkspaceDecision(incoming, reason, addr) {
    if (restoring) return
    var decision = workspaceDecision(incoming, reason)
    if (decision === "save") {
      savedWorkspace = incoming
      saveWinState()
      if (savedWorkspace !== "") runRestore("home", savedWorkspace)
    } else if (decision === "return" && savedWorkspace !== "" && hasRealScreen()) {
      runRestore("return", savedWorkspace, addr || ourAddress())
    }
  }
  Connections {
    target: Hyprland
    enabled: win.visible || win.restoring
    function onRawEvent(event) {
      var name = event.name
      // New toplevels initially have no IPC metadata (including their PID).
      if (name === "openwindow" || name === "movewindowv2" || name === "monitoradded" || name === "monitorremoved")
        Hyprland.refreshToplevels()
      if (name === "openwindow") {
        var open = win.eventParts(event, 4)
        var title = String(open[3] || "")
        if (String(open[2] || "") === "org.quickshell" && /^Blip( \([0-9]+\))?$/.test(title))
          win.applyWorkspaceDecision(String(open[1] || ""), "map", String(open[0] || ""))
      } else if (name === "movewindowv2") {
        var moved = win.eventParts(event, 3)
        if (win.sameAddress(moved[0], win.ourAddress()))
          win.applyWorkspaceDecision(String(moved[2] || ""), "move", String(moved[0] || ""))
      } else if (name === "monitoradded" || name === "monitorremoved") {
        Qt.callLater(function() {
          if (win.currentWorkspace !== "") win.applyWorkspaceDecision(win.currentWorkspace, "monitor", win.ourAddress())
        })
      }
    }
  }
  onCurrentWorkspaceChanged: {
    if (restoring || currentWorkspace === "") return
    if (savedWorkspace === "") applyWorkspaceDecision(currentWorkspace, "map", ourAddress())
    else if (currentWorkspace !== savedWorkspace) strayReturn.restart()
  }
  Timer {
    id: strayReturn
    interval: 400
    repeat: false
    onTriggered: {
      if (win.restoring || win.currentWorkspace === "" || win.currentWorkspace === win.savedWorkspace) return
      win.applyWorkspaceDecision(win.currentWorkspace, "map", win.ourAddress())
    }
  }
  onOwnToplevelChanged: {
    if (ownToplevel && restorationTitle !== "") Qt.callLater(function() { restorationTitle = "" })
  }
  function requestShow() {
    explicitShow = true
    if (restoreReady) visible = true
  }
  Process {
    id: prepareRestore
    command: ["bun", win.restoreScript, "prepare", win.savedWorkspace]
    property bool sawExit: false
    stdout: StdioCollector {
      onStreamFinished: {
        try { win.restorationTitle = JSON.parse(text).title || "" } catch (e) { }
      }
    }
    function finishRestore(code) {
      if (win.restoreReady) return
      win.restoreReady = true
      win.restoring = false
      // Failure leaves the window closed rather than stealing the workspace.
      // An explicit launch can still open it normally.
      if (code === 0 || win.explicitShow) win.visible = true
      if (win.hostWidget && win.visible) win.hostWidget.refresh(true, false)
    }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!prepareRestore.sawExit && !prepareRestore.running && !win.restoreReady) prepareRestore.finishRestore(-1)
    })
    onExited: (code, status) => {
      prepareRestore.sawExit = true
      Qt.callLater(function() { prepareRestore.finishRestore(code) })
    }
  }
  FileView {
    id: winState
    path: win.stateDir + "/window.json"
    blockLoading: true
    printErrors: false
  }
  Timer {
    id: saveSizeDebounce
    interval: 250
    repeat: false
    onTriggered: win.saveWinState()
  }
  function saveWinState() {
    if (restoring) return
    saveSizeDebounce.stop()
    var j = JSON.stringify({ visible: visible, width: Math.round(width), height: Math.round(height), workspace: savedWorkspace,
      sidebar: Math.round(view.userSidebarWidth) })
    // detached: a Process object drops writes while a previous one is alive,
    // and hideWindow() destroying this window mid-write lost the "hidden" state
    Quickshell.execDetached(["sh", "-c",
      "umask 077 && mkdir -p \"$1\" && printf '%s' \"$2\" > \"$1/window.json.tmp.$$\" && mv \"$1/window.json.tmp.$$\" \"$1/window.json\"",
      "blip", stateDir, j])
  }
  Component.onCompleted: {
    try {
      var d = JSON.parse(winState.text())
      // Against the scaled minimum, not the literal: a size saved at a smaller
      // base-size is too small for a larger one and falls back to the default.
      if (d && d.width >= win.minimumSize.width && d.height >= win.minimumSize.height) { implicitWidth = d.width; implicitHeight = d.height }
      if (d && typeof d.workspace === "string") savedWorkspace = d.workspace
      if (d) view.userSidebarWidth = SidebarWidth.savedSidebar(d.sidebar)
      if (d && d.visible === true) { prepareRestore.sawExit = false; prepareRestore.running = true; return }
    } catch (e) {} // No saved window state on first run.
    Qt.callLater(function() { win.restoring = false; win.restoreReady = true; if (win.explicitShow) win.visible = true })
  }
  // (land: the cursor starts on the newest received message's conversation,
  // which the sidebar then shows without marking it read, as any cursor row)
  onVisibleChanged: { saveWinState(); if (visible) { view.land(); Qt.callLater(view.focusDefault) } }
  onWidthChanged: if (visible) saveSizeDebounce.restart()
  onHeightChanged: if (visible) saveSizeDebounce.restart()

  FocusScope {
    id: scope
    anchors.fill: parent
    focus: true

    Keys.priority: Keys.AfterItem
    Keys.onPressed: function(event) {
      if (event.key === Qt.Key_Escape) {
        if (!view.unwind()) win.visible = false
        event.accepted = true
        return
      }
      if (view.catchNavText(win.navText(event), event.modifiers)) event.accepted = true
    }

    Item {
      id: navCatcher
      anchors.fill: parent
      focus: true
      Keys.priority: Keys.BeforeItem
      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Escape && view.catchEscape()) {
          event.accepted = true
          return
        }
        if (view.catchNavKey(event.key)) {
          event.accepted = true
          return
        }
        if (view.catchNavText(win.navText(event), event.modifiers)) event.accepted = true
      }

      BlipView {
        id: view
        anchors.fill: parent
        onUserSidebarWidthChanged: if (win.visible) saveSizeDebounce.restart()
        // Inset from the window edge: Hyprland rounds the corners, and text
        // flush to the border got clipped by the radius (Fred).
        anchors.margins: Style.space(12)
        cardInset: Style.space(12)
        hostWidget: win.hostWidget
        splitView: true
        surfaceOpen: win.visible
        readActive: win.focused
        foreground: Commons.Color.foreground
        urgent: Commons.Color.urgent
        themeFont: Style.font.family
        onNavigationFocusRequested: navCatcher.forceActiveFocus()
      }
    }
  }
}
