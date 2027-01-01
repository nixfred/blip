import QtQuick
import Quickshell.Io
import "Inbox.mjs" as Inbox
import "NewConversation.mjs" as NewConversation
import "SendState.mjs" as SendState
import "SourceId.mjs" as SourceId

// Sends what was written: texts, a draft's files and a new group's first message. It lives in BarWidget, because
// hiding the window destroys its view: a text that was still waiting there was gone, and nothing said so. The views
// show `pending` and hear how each send ended. Nothing here is ever sent twice, and what may have gone says so.
Item {
  id: queue
  property string binDir: ""
  property bool linkCard: false
  property string fileScript: ""
  property string groupScript: ""

  // Sends the Mac has not written a row for yet. Every thread load carries them to thread.ts (--pending-stdin,
  // never argv), which keeps their bubbles until the real row lands. Memory only, as all of this is.
  property var pending: []
  property var uncertain: []   // those of which nobody knows whether they went
  property var texts: []       // waiting, in the order they were sent
  property var text: null      // the one on its way: {chat, text, stamp, localId, target, from}
  // {chat, paths, caption, text, service, guid, replyGuid, from}, and `path`, the part on its way. What it goes to
  // and on is set when it starts: the conversation on screen can change under it (war room #2).
  property var batch: null
  property var group: null     // {thread, text, stamp, localId, from}
  property var refusedGroups: ({})
  property int lastId: 0

  /** `failure` is null when it went, else textSendFailure's answer: `restore` says that it certainly did not go. */
  signal textEnded(var job, var failure)
  signal partStarted(var batch, int left)
  /** `left`: how many of its files have not gone. The batch is over unless it goes on with the next one. */
  signal partEnded(var batch, var receipt, int left, bool over)
  signal groupEnded(var job, var created, string reason, bool uncertain)

  function newId() { return Date.now() + "-" + (++lastId) }
  function drop(id) { pending = pending.filter(function(p) { return String(p.localId || "") !== id }) }
  /** What a load of `chat` is still waiting for. The same answer leaves the list alone: a change makes a load
   *  that is under way in the other view start again. */
  function reconcile(chat, rows) {
    var next = pending.filter(function(p) { return p.chat !== chat }).concat(rows)
    if (JSON.stringify(next) !== JSON.stringify(pending)) pending = next
  }

  // ---- texts, one at a time
  function sendText(job, row) {
    pending = pending.concat([row])
    texts = texts.concat([job])
    nextText()
  }
  function nextText() {
    // running goes false before the deferred exit settles the job
    if (textProc.running || text || texts.length === 0) return
    text = texts[0]
    texts = texts.slice(1)
    textProc.lastErr = ""
    textProc.sawExit = false
    // Body on STDIN (--text-stdin), never argv: argv is readable by every process on this machine and travels
    // through ssh into the Mac's ps. Which program sends is source-id.ts's answer for this conversation.
    textProc.command = SourceId.bridgeArgv(text.chat, "imsg-send", binDir).concat(text.target)
      .concat(["--yes", "--text-stdin", "--text-stdin-bytes", String(SendState.messageBytes(text.text)), "--keep-dashes"])
      .concat(SendState.linkCardArg(linkCard, text.text, text.target))
    textProc.stdinEnabled = true
    textProc.running = true
    textProc.write(text.text)
    textProc.stdinEnabled = false
  }
  function endText(code, status) {
    var job = text
    if (!job) return
    text = null
    var failure = code === 0 && status === 0 ? null : SendState.textSendFailure(code, status, textProc.lastErr)
    if (!failure) pending = SendState.finishSend(pending, job.localId)
    else {
      fail(job.chat, job, failure.reason)
      if (!failure.restore) uncertain = Inbox.recoveries(uncertain, [],
        pending.filter(function(p) { return p.localId === job.localId }), SendState.UNCONFIRMED)
    }
    textEnded(job, failure)
    Qt.callLater(nextText)
  }
  function fail(chat, job, reason) {
    pending = SendState.markSendFailed(pending, job.localId, reason,
      { chat: chat, localId: job.localId, text: job.text, ts: job.stamp })
  }

  // ---- a draft's files, one part each, in order
  function sendFiles(job) {
    if (batch || text || texts.length > 0 || textProc.running || fileProc.running) return false
    batch = Object.assign({}, job, { path: "" })
    nextPart()
    return true
  }
  function nextPart() {
    if (fileProc.running || !batch || batch.path !== "" || batch.paths.length === 0) return
    var b = batch
    var caption = b.caption
    // The caption goes with the first part only: with each, the same sentence would be posted once a file.
    batch = Object.assign({}, b, { path: b.paths[0], paths: b.paths.slice(1), caption: "" })
    fileProc.part++
    fileProc.output = ""
    fileProc.sawExit = false
    // The file helper checks this batch's group against the latest cache.
    fileProc.command = ["bun", fileScript, b.chat, batch.path, "--caption-stdin"]
      .concat(b.service ? ["--service", b.service] : [])
      .concat(b.guid ? ["--group-guid", b.guid] : [])
      .concat(b.replyGuid ? ["--reply-guid", b.replyGuid] : [])
    fileProc.stdinEnabled = true
    fileProc.running = true
    fileProc.write(caption)
    fileProc.stdinEnabled = false
    partStarted(batch, batch.paths.length)
  }
  // Only the deferred exit consumes the receipt. The output stream can finish before or after running becomes
  // false; neither starts another part. A late callback cannot settle a later part.
  function endPart(part) {
    if (part !== fileProc.part || fileProc.running || !batch || batch.path === "") return
    var b = batch
    var receipt = SendState.fileSendReceipt(fileProc.output)
    if (!receipt.ok && !fileProc.sawExit) { receipt.error = "Could not start the file helper"; receipt.uncertain = false }
    var over = !receipt.ok || b.paths.length === 0
    batch = over ? null : Object.assign({}, b, { path: "", text: receipt.captionSent ? "" : b.text })
    partEnded(b, receipt, b.paths.length + (receipt.fileSent ? 0 : 1), over)
    if (!over) Qt.callLater(nextPart)
  }

  // ---- a new group's first message
  function sendGroup(job) {
    if (group || groupProc.running) return false
    group = job
    pending = pending.concat([{ chat: String(job.thread.chat), text: job.text, ts: job.stamp, localId: job.localId, inFlight: true }])
    groupProc.result = null
    groupProc.sawExit = false
    groupProc.command = ["bun", groupScript]
    groupProc.stdinEnabled = true
    groupProc.running = true
    groupProc.write(JSON.stringify({ recipients: job.thread.recipients.map(function(p) { return p.handle }), text: job.text }))
    groupProc.stdinEnabled = false
    return true
  }
  function endGroup(code, status) {
    var job = group
    if (!job) return
    var result = groupProc.result
    group = null
    groupProc.result = null
    var chat = String(job.thread.chat)
    var created = code === 0 && status === 0 ? NewConversation.createdGroup(result) : null
    if (created) {
      pending = NewConversation.remapPending(SendState.finishSend(pending, job.localId), chat, created.chat)
      groupEnded(job, created, "", false)
      return
    }
    var maybe = !result || result.uncertain !== false
    var reason = result && typeof result.error === "string" ? result.error.substring(0, 240)
      : "Send not confirmed. Check Messages on the Mac before trying again."
    fail(chat, job, maybe ? SendState.UNCONFIRMED : reason)
    groupEnded(job, null, reason, maybe)
  }
  function people(thread) { return (thread.recipients || []).map(function(p) { return String(p.handle) }).sort().join("\n") }
  /** A group that was refused has no conversation to keep its text in: it waits for the same people. */
  function keepRefused(job) {
    refusedGroups = Object.assign({}, refusedGroups)
    refusedGroups[people(job.thread)] = job.text
  }
  function takeRefused(thread) {
    var key = people(thread), kept = refusedGroups[key] || ""
    if (kept === "") return ""
    refusedGroups = Object.assign({}, refusedGroups)
    delete refusedGroups[key]
    return kept
  }

  Process {
    id: textProc
    objectName: "text"
    property string lastErr: ""
    property bool sawExit: false
    // imsg-send says WHY it refused (too long, not authorized, no SMS chat) on stderr (war room #24).
    stderr: StdioCollector { onStreamFinished: textProc.lastErr = text.trim().split("\n").filter(function(l) { return l.trim() !== "" }).pop() || "" }
    // a tool that is not there never exits
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!textProc.sawExit && !textProc.running) queue.endText(-1, 0)
    })
    onExited: function(code, status) {
      textProc.sawExit = true
      Qt.callLater(function() { queue.endText(code, status) })
    }
  }
  Process {
    id: fileProc
    objectName: "file"
    property int part: 0
    property string output: ""
    property bool sawExit: false
    stdout: StdioCollector { onStreamFinished: fileProc.output = text }
    onExited: function(code, status) {
      fileProc.sawExit = true
      Qt.callLater(queue.endPart, fileProc.part)
    }
    onRunningChanged: if (!running && !fileProc.sawExit) Qt.callLater(queue.endPart, fileProc.part)
  }
  Process {
    id: groupProc
    objectName: "group"
    property var result: null
    property bool sawExit: false
    stdout: StdioCollector {
      onStreamFinished: {
        if (text.length > 4096) return
        try { groupProc.result = JSON.parse(text) } catch (_) {}
      }
    }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!groupProc.sawExit && !groupProc.running) queue.endGroup(-1, 1)
    })
    onExited: function(code, status) {
      groupProc.sawExit = true
      Qt.callLater(function() { queue.endGroup(code, status) })
    }
  }
}
