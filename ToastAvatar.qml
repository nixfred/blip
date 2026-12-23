import QtQuick
import Quickshell.Io
import "SendState.mjs" as SendState

// The picture a desktop notification carries: the conversation's own avatar (ThreadAvatar, the same
// one the list draws), as a file, because a notification takes a picture only from a file.
// It is drawn in the bar's window, out of sight beside the bar. The notification never waits long
// for it: no photo yet, no bar on screen, a disk that is full, and it goes out with what there is.
Item {
  id: root
  property var host: null
  property string script: ""
  property string folder: ""
  property color foreground: "white"
  property string fontFamily: "sans-serif"
  property int patience: 1500          // ms, for all of it
  property var job: null               // { thread, group, path, done, at }
  property var drawn: ({})             // paths this session has written
  readonly property var files: host ? host.avatarCache : ({})
  x: -10000
  y: -10000
  width: 96; height: 96

  /** done(path) once, with "" when there is nothing to show. One at a time, as the notifications are. */
  function draw(chat, name, threads, done) {
    if (chat === "" || root.job) { done(""); return }
    var thread = null
    for (var i = 0; i < threads.length && !thread; i++) {
      var t = threads[i]
      if (String(t.chat) === chat || Array.isArray(t.aliases) && t.aliases.indexOf(chat) >= 0) thread = t
    }
    if (!thread) thread = { chat: chat, handle: chat, name: name }
    root.job = {
      thread: thread, group: SendState.isGroupChat(String(thread.chat)), done: done, at: Date.now(),
      // a digest, as the photos beside it are named: a path says no number and no name
      path: root.folder + "/toast-" + Qt.md5(String(thread.chat)) + ".png"
    }
    tick.calm = 0
    tick.restart()
  }
  function finish(path) {
    var job = root.job
    if (!job) return
    tick.stop()
    root.job = null
    job.done(path)
  }
  /** What there is without a fresh drawing: the last one, or the person's photo as it is. */
  function fallback() {
    var job = root.job
    if (root.drawn[job.path]) return job.path
    var url = job.group ? "" : String(root.files[String(job.thread.handle || job.thread.chat)] || "")
    return url.indexOf("file:///") === 0 ? decodeURIComponent(url.slice(7)) : ""
  }
  Timer {
    id: tick
    property int calm: 0
    interval: 30; repeat: true
    onTriggered: {
      var job = root.job, waited = Date.now() - job.at
      if (waited > root.patience) { root.finish(root.fallback()); return }
      if (calm < 0) return                                    // being written
      // two quiet ticks: a photo that has loaded still needs a frame before it is on the texture
      calm = picture.item && picture.item.settled() || waited > root.patience * 0.6 ? calm + 1 : 0
      if (calm < 3 || !picture.item) return
      calm = -1
      picture.item.grabToImage(function(result) {
        if (root.job !== job) return                          // too late: it has gone out
        var saved = result.saveToFile(job.path)
        if (saved) { var d = Object.assign({}, root.drawn); d[job.path] = true; root.drawn = d }
        root.finish(saved ? job.path : root.fallback())
      }, Qt.size(192, 192))
    }
  }
  Loader {
    id: picture
    active: root.job !== null
    sourceComponent: ThreadAvatar {
      use: "pin"
      thread: root.job ? root.job.thread : null
      group: root.job ? root.job.group : false
      avatarFiles: root.files
      foreground: root.foreground
      fontFamily: root.fontFamily
      onRequestAvatar: handle => root.want(handle)
      onPhotoFailed: handle => root.put(handle, "")
    }
  }

  // ---- photos nobody has asked for yet: Blip may not have been opened since the shell started
  property var wanted: []
  property var asked: []
  function put(handle, url) {
    var m = Object.assign({}, root.files)
    m[handle] = url
    if (root.host) root.host.avatarCache = m
  }
  function want(handle) {
    handle = String(handle || "")
    if (handle === "" || root.files[handle] !== undefined || wanted.indexOf(handle) >= 0 || asked.indexOf(handle) >= 0) return
    wanted.push(handle)
    Qt.callLater(root.pump)
  }
  function pump() {
    if (fetch.running || asked.length > 0 || wanted.length === 0) return
    asked = wanted
    wanted = []
    fetch.command = ["bun", root.script, "--batch", "--retry"]
    fetch.stdinEnabled = true
    fetch.running = true
    fetch.write(asked.join("\n") + "\n")
    fetch.stdinEnabled = false
  }
  Process {
    id: fetch
    stdout: SplitParser {
      onRead: function(line) {
        try {
          var d = JSON.parse(String(line))
          if (root.asked.indexOf(d.handle) >= 0) root.put(d.handle, d.ok === true ? String(d.url || "") : "")
        } catch (e) { }
      }
    }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (fetch.running) return
      // never answered: letters, which the next open of Blip asks for again
      root.asked.forEach(function(h) { if (root.files[h] === undefined) root.put(h, "") })
      root.asked = []
      root.pump()
    })
  }
}
