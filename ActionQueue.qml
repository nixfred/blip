import QtQuick
import Quickshell.Io
import "MessageQueue.mjs" as MessageQueue
import "SendState.mjs" as SendState
import "SourceId.mjs" as SourceId
import "TapbackActions.mjs" as TapbackActions

// Carries out what message-queue.ts holds, one tool at a time. It lives in BarWidget, so closing the popout or
// the window drops nothing. Words and emoji go in on stdin; the argv has the message's guid and nothing else.
Item {
  id: queue
  property string binDir: ""
  property var acts: []
  property int lastId: 0
  property var job: null
  signal landed(var act)
  signal refused(var act)

  function add(job) {
    lastId++
    acts = MessageQueue.enqueue(acts, job, lastId)
    next()
  }
  function retry(id) { acts = MessageQueue.retried(acts, id); next() }
  function dismiss(id) { acts = MessageQueue.dismissed(acts, id) }

  function request(a) {
    var tool = a.kind === "tapback" ? "imsg-react" : "imsg-" + a.kind
    var asked = { args: ["--guid", a.guid, "--yes"], stdin: "" }
    if (a.kind === "tapback") asked = TapbackActions.tapbackRequest(a.guid, a.want || a.base, a.base)
    if (a.kind === "text") { tool = "imsg-send"; asked.args = ["--as-text", a.guid, "--yes"] }
    if (a.kind === "edit") asked = { stdin: a.text,
      args: asked.args.concat(["--text-stdin", "--text-stdin-bytes", String(SendState.messageBytes(a.text))]) }
    return asked && { argv: SourceId.bridgeArgv(a.chat, tool, binDir).concat(asked.args), stdin: asked.stdin }
  }
  function next() {
    if (job || proc.running) return
    var a = MessageQueue.nextAct(acts)
    if (!a) return
    job = a
    acts = MessageQueue.started(acts, a.id)
    var asked = request(a)
    if (!asked) { finish(-1); return }
    proc.lastErr = ""
    proc.command = asked.argv
    proc.stdinEnabled = true
    proc.running = true
    if (asked.stdin !== "") proc.write(asked.stdin)
    proc.stdinEnabled = false
  }
  function why(kind, code) {
    var said = kind === "tapback" ? (code < 0 ? TapbackActions.TAPBACK_NOT_STARTED : TapbackActions.tapbackFailure(code, proc.lastErr))
      : kind === "unsend" ? TapbackActions.unsendFailure(code, proc.lastErr)
      : kind === "edit" ? TapbackActions.editFailure(code, proc.lastErr) : TapbackActions.deleteFailure(code, proc.lastErr)
    return said.replace(/^[a-z]+: /, "").replace(/; nothing was (done|changed)$/, "")   // "Not edited" says that
  }
  function finish(code) {
    var a = job
    if (!a) return
    job = null
    // a text whose end nobody saw may have gone, and is not offered again
    var text = a.kind === "text" && code !== 0 ? SendState.textSendFailure(code, proc.exitStatus, proc.lastErr.trim().split("\n").pop()) : null
    acts = MessageQueue.finished(acts, a.id, code === 0 ? "" : text ? text.reason : why(a.kind, code),
      text ? !text.restore : code === 65)   // 65: not a message it can be done to
    var now = acts.find(function(x) { return x.id === a.id })
    if (code === 0) landed(a)
    else if (now) refused(now)
    else landed(a)      // overtaken by something newer on the same message
    Qt.callLater(next)
  }

  Process {
    id: proc
    property string lastErr: ""
    property bool sawExit: false
    property bool sawStderr: false
    property int exitCode: 0
    property int exitStatus: 0
    onRunningChanged: {
      if (running) { sawExit = false; sawStderr = false; exitStatus = 0; return }
      Qt.callLater(function() {
        // a tool that is not there never exits: nothing else would say so
        if (proc.running) return
        if (!proc.sawExit) queue.finish(-1)
        else queue.next()
      })
    }
    stderr: StdioCollector {
      onStreamFinished: {
        proc.lastErr = text
        proc.sawStderr = true
        if (!noStderr.running) return
        noStderr.stop()
        queue.finish(proc.exitCode)
      }
    }
    onExited: function(code, status) {
      sawExit = true
      exitCode = code
      exitStatus = status
      if (sawStderr) queue.finish(code)
      else noStderr.restart()
    }
  }
  // the reason comes on stderr, which can close a moment after the exit
  Timer { id: noStderr; interval: 100; onTriggered: queue.finish(proc.exitCode) }
}
