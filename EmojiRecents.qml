import QtQuick
import Quickshell.Io

// The emoji picked in the composer lately, kept by the bar widget because the
// panel and the app window are both rebuilt on every show. The order and the
// counts are emoji-recents.ts' (through EmojiPicker.mjs, in the view); this
// only holds the list and has emoji-recents-store.ts keep it across restarts:
// emoji and counts, never text, never which conversation.
Item {
  id: store
  visible: false
  /** Only the leading widget reads and writes the file. */
  property bool active: false
  /** [{emoji, count}], the most recently used first. */
  property var recents: []
  property bool loaded: false
  /** The list changed and the file does not have it yet. */
  property bool dirty: false
  readonly property string script:
    decodeURIComponent(Qt.resolvedUrl("emoji-recents-store.ts").toString().replace(/^file:\/\//, ""))

  /** The view hands over the list after a pick. */
  function set(list) {
    if (!Array.isArray(list)) return
    recents = list
    dirty = true
    save()
  }
  function load() {
    if (!active || loaded || proc.running) return
    proc.action = "load"
    proc.reply = ""
    proc.sawExit = false
    proc.command = ["bun", script, "load"]
    proc.running = true
  }
  // One helper at a time: a pick made while it runs is saved when it exits,
  // and what is saved is always the whole list as it stands then.
  function save() {
    if (!active || !dirty || proc.running) return
    if (!loaded) { load(); return }
    dirty = false
    proc.action = "save"
    proc.reply = ""
    proc.sawExit = false
    proc.command = ["bun", script, "save"]
    proc.stdinEnabled = true
    proc.running = true
    proc.write(JSON.stringify(recents))
    proc.stdinEnabled = false
  }
  function finish(code) {
    var action = proc.action
    proc.action = ""
    if (action === "load") {
      var stored = []
      try {
        var reply = JSON.parse(proc.reply)
        if (reply && reply.ok === true && Array.isArray(reply.recents)) stored = reply.recents
      } catch (e) { }
      // picks made before the file was read stay in front of what it held
      var have = ({})
      for (var i = 0; i < recents.length; i++) have[recents[i].emoji] = true
      recents = recents.concat(stored.filter(function(r) { return r && typeof r.emoji === "string" && have[r.emoji] !== true }))
      loaded = true
    }
    if (dirty) save()
  }
  onActiveChanged: load()
  Component.onCompleted: load()
  Process {
    id: proc
    property string action: ""
    property string reply: ""
    property bool sawExit: false
    stdout: StdioCollector { onStreamFinished: proc.reply = text }
    // settle after the collector has delivered the stream
    onExited: function(code, status) {
      proc.sawExit = true
      Qt.callLater(function() { store.finish(code) })
    }
    // a helper that never started sends no exit; one started since is left alone
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!proc.sawExit && !proc.running && proc.action !== "") store.finish(-1)
    })
  }
}
