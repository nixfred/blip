import QtQuick
import Quickshell.Io
import "MissingFiles.mjs" as MissingFiles
import "SourceId.mjs" as SourceId
import "TapbackActions.mjs" as TapbackActions

// Has the Mac's Messages get files back from iCloud, one at a time (missing-files.ts, imsg-download). It has a
// process of its own: the files that are there are fetched meanwhile.
Item {
  id: downloads
  property string binDir: ""
  /** The conversation on screen, and where in it the reader is. */
  property string chat: ""
  property real place: 0
  /** Whether a file is on screen. */
  property var inSight: function(file) { return false }
  /** Nothing but clicks: nobody is looking, or the conversation is only being glanced at. */
  property bool held: false
  property var jobs: []
  property var job: null
  signal landed(var job)
  signal refused(var job, string why)

  function add(job) {
    jobs = MissingFiles.added(jobs, job)
    if (job.action !== "") next()
    else rest.restart()
  }
  function holds(id) { return jobs.some(function(j) { return j.id === id }) }
  function waits(file) { return MissingFiles.waits(jobs, file, held) }
  onChatChanged: jobs = MissingFiles.clickedOnly(jobs)
  onPlaceChanged: if (jobs.length > 0) rest.restart()
  onHeldChanged: if (jobs.length > 0) rest.restart()
  Timer { id: rest; interval: 300; onTriggered: downloads.next() }    // what is only scrolled past is not asked for

  function next() {
    if (job || proc.running) return
    job = MissingFiles.nextJob(jobs, inSight, held)
    if (!job) return
    proc.ended = false; proc.heard = false; proc.code = -1; proc.said = ""
    proc.command = SourceId.bridgeArgv(job.chat || chat, "imsg-download", binDir).concat(["--id", MissingFiles.fileOf(job), "--yes"])
    proc.running = true
  }
  function finish() {
    if (!job) return
    var id = job.id
    var now = jobs.find(function(j) { return j.id === id })   // clicked since, or left behind with its conversation
    job = null
    jobs = jobs.filter(function(j) { return j.id !== id })
    if (now && proc.code === 0) landed(Object.assign({}, now, { asked: true }))
    else if (now) refused(now, TapbackActions.downloadFailure(proc.code, proc.said).replace(/^download: /, ""))
    Qt.callLater(next)
  }
  Process {
    id: proc
    property int code: -1
    property string said: ""
    property bool ended: false
    property bool heard: false
    // the reason can come a moment after the exit, and a tool that is not there never exits at all
    onExited: function(code, status) { proc.code = code; ended = true; if (heard) downloads.finish(); else late.restart() }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (proc.running) return
      if (proc.ended) downloads.next()
      else downloads.finish()
    })
    stderr: StdioCollector { onStreamFinished: { proc.said = text; proc.heard = true; if (proc.ended) downloads.finish() } }
  }
  Timer { id: late; interval: 100; onTriggered: downloads.finish() }
  // imsg-download gives up long before this; a connection that died with the computer asleep does not
  Timer {
    interval: 300000; running: proc.running
    onTriggered: { proc.code = 75; proc.said = "imsg-download: the Mac did not answer"; proc.ended = true; downloads.finish(); proc.running = false }
  }
}
