import QtQuick
import Quickshell.Io

// The emoji used lately, kept by the bar widget because the panel and the app
// window are both rebuilt on every show. The order and the counts are
// emoji-recents.ts' (through EmojiPicker.mjs, in the view); this only holds the
// list and has emoji-recents-store.ts keep it across restarts: emoji and
// counts, never text, never which conversation.
//
// The list STARTS from the Mac: once the bridge answers, and once a day after,
// the helper counts the emoji in your own sent messages and tapbacks and puts
// those in front of what the file holds. What is used here in between moves to
// the front at once, and is in the next count if it was sent. So every machine
// on the same Mac shows the same emoji, and the phone's use counts too.
Item {
  id: store
  visible: false
  /** Only the leading widget reads and writes the file. */
  property bool active: false
  /** The Mac answers, so its history can be asked for. */
  property bool online: false
  /** [{emoji, count}], the most recently used first. */
  property var recents: []
  property bool loaded: false
  /** The list changed and the file does not have it yet. */
  property bool dirty: false
  /** The Mac's history is due: at start, a day after the last read, or a
   *  while after one that failed. */
  property bool historyDue: true
  /** Something was used here while the history was being read: that answer
   *  is older than the list, and is not taken. */
  property bool touched: false
  readonly property string script:
    decodeURIComponent(Qt.resolvedUrl("emoji-recents-store.ts").toString().replace(/^file:\/\//, ""))

  /** The view hands over the list after a use. */
  function set(list) {
    if (!Array.isArray(list)) return
    recents = list
    dirty = true
    touched = true
    next()
  }
  // One helper at a time. Whatever is waiting runs when it exits: a save
  // first (always the whole list as it stands then), the history after.
  function next() {
    if (!active || proc.running || proc.action !== "") return
    if (!loaded) load()
    else if (dirty) save()
    else if (historyDue && online) history()
  }
  function start(action, input) {
    proc.runId += 1
    proc.action = action
    proc.reply = ""
    proc.sawExit = false
    proc.command = ["bun", script, action]
    if (input === undefined) { proc.running = true; return }
    proc.stdinEnabled = true
    proc.running = true
    proc.write(input)
    proc.stdinEnabled = false
  }
  function load() { start("load") }
  function save() {
    dirty = false
    start("save", JSON.stringify(recents))
  }
  function history() {
    historyDue = false
    touched = false
    start("history")
  }
  function finish(code, runId) {
    if (runId !== proc.runId || proc.running || proc.action === "") return
    var action = proc.action
    proc.action = ""
    var reply = null
    try { reply = JSON.parse(proc.reply) } catch (e) { }
    var list = reply && reply.ok === true && Array.isArray(reply.recents) ? reply.recents : null
    if (action === "load") {
      // what was used before the file was read stays in front of what it held
      var have = ({})
      for (var i = 0; i < recents.length; i++) have[recents[i].emoji] = true
      recents = recents.concat((list || []).filter(function(r) { return r && typeof r.emoji === "string" && have[r.emoji] !== true }))
      loaded = true
    } else if (action === "history") {
      if (list === null || touched) {
        // offline, an older bridge, or an answer that predates a use: later
        retry.interval = list === null ? 600000 : 60000
        retry.restart()
      } else if (JSON.stringify(list) !== JSON.stringify(recents)) {
        // (the helper answered with the saved list behind the Mac's, and
        // nothing was used since it started, so nothing is lost by taking it)
        recents = list
        dirty = true
      }
    }
    next()
  }
  onActiveChanged: next()
  onOnlineChanged: next()
  Component.onCompleted: next()
  Timer { id: retry; onTriggered: { store.historyDue = true; store.next() } }
  Timer { interval: 86400000; repeat: true; running: store.active; onTriggered: { store.historyDue = true; store.next() } }
  Process {
    id: proc
    property int runId: 0
    property string action: ""
    property string reply: ""
    property bool sawExit: false
    stdout: StdioCollector { onStreamFinished: proc.reply = text }
    // settle after the collector has delivered the stream
    onExited: function(code, status) {
      proc.sawExit = true
      var id = proc.runId
      Qt.callLater(function() { store.finish(code, id) })
    }
    // a helper that never started sends no exit; one started since is left alone
    onRunningChanged: if (!running) {
      var id = proc.runId
      Qt.callLater(function() {
        if (id === proc.runId && !proc.sawExit && !proc.running && proc.action !== "") store.finish(-1, id)
      })
    }
  }
}
