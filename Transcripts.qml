import QtQuick
import Quickshell.Io

// The words of voice messages somebody asked for (transcribe.ts), one at a time. It lives in BarWidget, so the
// popout and the window share them and closing either loses nothing. Memory only: they are message text.
Item {
  id: root
  property bool on: false
  property string script: ""
  property bool available: false
  // attachment id → { state: "busy" | "done" | "failed", text }
  property var said: ({})
  property var waiting: []
  property string job: ""
  readonly property bool offered: on && available

  onOnChanged: {
    if (on) { check.running = false; check.running = true }
    else { available = false; waiting = []; said = ({}); job = ""; lost.stop(); proc.running = false }
  }
  function put(id, state, text) {
    var next = Object.assign({}, said)
    next[id] = { state: state, text: text }
    said = next
  }
  /** `url` is the fetched file. Asked again while it is on its way, it is the same request. */
  function add(id, url) {
    if (!offered || id === "" || url === "" || (said[id] || {}).state === "busy") return
    put(id, "busy", "")
    waiting = waiting.concat([{ id: id, url: url }])
    pump()
  }
  function pump() {
    if (job !== "" || proc.running || waiting.length === 0) return
    var next = waiting[0]
    waiting = waiting.slice(1)
    job = next.id
    proc.stdinEnabled = true
    proc.running = true
    proc.write(JSON.stringify({ url: next.url }))
    proc.stdinEnabled = false
  }
  function settle(answer) {
    lost.stop()
    if (job === "") return
    var id = job, d = null
    job = ""
    try { d = JSON.parse(answer) } catch (e) {}
    if (on) {
      if (d && d.ok === true) put(id, "done", String(d.text || ""))
      else put(id, "failed", String(d && d.error || "Voxtype didn't answer"))
    }
    Qt.callLater(pump)
  }

  Process {
    id: proc
    command: ["bun", root.script]
    stdout: StdioCollector { onStreamFinished: root.settle(text) }
    // its last output can come after its end, and one that never started has no output at all
    onRunningChanged: if (!running) { if (root.job !== "") lost.restart(); else Qt.callLater(root.pump) }
  }
  Timer { id: lost; interval: 1000; onTriggered: root.settle("") }
  Process {
    id: check
    command: ["bun", root.script, "--check"]
    stdout: StdioCollector {
      onStreamFinished: {
        var d = null
        try { d = JSON.parse(text) } catch (e) {}
        root.available = root.on && !!d && d.available === true
      }
    }
  }
}
