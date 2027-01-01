import QtQuick
import "Inbox.mjs" as Inbox
import "AddressLinks.mjs" as AddressLinks
import "AvatarSize.mjs" as AvatarSize
import "ReadSync.mjs" as ReadSync
import "SendState.mjs" as SendState
import "Settings.mjs" as Settings
import "SourceId.mjs" as SourceId
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import Quickshell.Hyprland
import "BinDir.mjs" as BinDir
import "FaceTimeActions.mjs" as FaceTimeActions
import "ScreenLeader.mjs" as ScreenLeader
import "TapbackActions.mjs" as TapbackActions
import "MessageQueue.mjs" as MessageQueue
import "TypingState.mjs" as TypingState
import "SmsDraft.mjs" as SmsDraft

// blip — iMessage in the bar.
//
// iMessage is macOS-only: chat.db and the AppleScript send path both live on
// the Mac. This Linux box is a thin client over a multiplexed SSH socket (~47ms warm). This
// widget owns the single poller; the panel reads its state rather than running
// its own collector.
//
// Badge counts EVERY unread. Toasts fire only for allowlisted handles
// (~/.config/blip/allowlist.json) — chat.db is mostly bank alerts and 2FA codes,
// and none of that deserves an interruption.
//
// Left-click = panel · double-click = the app window · middle-click = refresh (bar_middle_click) · right-click = mark all read (bar_right_click).
BarWidget {
  id: root
  moduleName: "nixfred.blip"

  readonly property string home: Quickshell.env("HOME")
  // Every follower->leader forward runs `qs -p <shell> ipc call`, and `-p` has
  // to name the shell that is ACTUALLY running: `qs` matches instances by their
  // config path. The literal /usr/share/omarchy/shell is right only on a stock
  // install; with `omarchy dev link` the shell runs out of a checkout and every
  // forward exits 255 with "No running instances" while the shell's own summon
  // still reports ok, so a follower bar silently does nothing. Quickshell.shellDir
  // is that path on both, and is /usr/share/omarchy/shell on a stock box.
  readonly property string shellRoot: String(Quickshell.shellDir)
  readonly property string collectorPath:
    decodeURIComponent(Qt.resolvedUrl("collector.ts").toString().replace(/^file:\/\//, ""))

  readonly property string settingsScript:
    decodeURIComponent(Qt.resolvedUrl("settings-store.ts").toString().replace(/^file:\/\//, ""))
  readonly property string smsHandlerScript:
    decodeURIComponent(Qt.resolvedUrl("sms-handler.ts").toString().replace(/^file:\/\//, ""))
  readonly property string toastAllowlistScript:
    decodeURIComponent(Qt.resolvedUrl("toast-allowlist.ts").toString().replace(/^file:\/\//, ""))
  readonly property string renameGroupScript:
    decodeURIComponent(Qt.resolvedUrl("rename-group.ts").toString().replace(/^file:\/\//, ""))
  readonly property string screeningScript:
    decodeURIComponent(Qt.resolvedUrl("screening.ts").toString().replace(/^file:\/\//, ""))
  readonly property string blocklistScript:
    decodeURIComponent(Qt.resolvedUrl("blocklist.ts").toString().replace(/^file:\/\//, ""))
  readonly property string facetimeLaunchScript:
    decodeURIComponent(Qt.resolvedUrl("facetime-launch.ts").toString().replace(/^file:\/\//, ""))
  readonly property string avatarSizeScript:
    decodeURIComponent(Qt.resolvedUrl("avatar-size-store.ts").toString().replace(/^file:\/\//, ""))
  /** User-configurable pinned avatar size in px (`avatar_size=32..88` in bridge.conf, default 56). */
  property int avatarSize: AvatarSize.DEFAULT_AVATAR_SIZE
  function setAvatarSize(next) {
    var clamped = AvatarSize.clampAvatarSize(next)
    if (clamped === root.avatarSize) return
    root.avatarSize = clamped
    Quickshell.execDetached(["bun", root.avatarSizeScript, String(clamped)])
  }
  // Clock and date patterns from this widget's shell.json entry — Qt format
  // strings, exactly as Omarchy's clock takes `format`. Qt formats the list
  // with them and thread.ts formats the bubbles with the same strings, so the
  // two never disagree. Unset, the time follows the locale (an AM/PM marker
  // means 12-hour) and dates read the way Messages writes them.
  readonly property string localeTimeFormat:
    /ap/i.test(Qt.locale().timeFormat(Locale.ShortFormat)) ? "h:mm AP" : "HH:mm"
  readonly property string timeFormat: formatSetting("timeFormat", localeTimeFormat)
  readonly property string dateFormat: formatSetting("dateFormat", "MMM d")
  readonly property string dateFormatWithYear: formatSetting("dateFormatWithYear", "MMM d, yyyy")
  function formatSetting(name, fallback) { var v = String(setting(name, "")); return v === "" ? fallback : v }
  /** `smooth_scroll=on` in bridge.conf: mouse-wheel notches glide (BlipView's
   *  WheelGlide) instead of jumping. OFF by default: two animated wheel schemes
   *  collapsed under MX Master hi-res floods before (CLAUDE.md), and this one,
   *  from #115, is unproven on that mouse until Fred's hand says otherwise.
   *  Touchpads are never animated. Parsed with the other keys below. */
  property bool smoothScroll: false
  /** An address clicked in a message opens in a window of its own: the desktop's web map in a
   *  browser app window, floating, centred on the display, a quarter of it (map-window.ts). That is
   *  the default; `map_window=off` in bridge.conf opens the map the way the desktop opens any `geo:`
   *  link instead, which for a web map is a tab in the browser. */
  property bool mapWindow: true
  /** The same for a tracking number's page: `track_window=off` is a tab in the browser. */
  property bool trackWindow: true
  /** The map window Blip keeps track of, and the launch waited for. A launch is one click on an
   *  address: the view asks `mapBegin()` for its number before it starts the helper, and the helper
   *  says what the class of the window that launch opens will carry (`mapOpening`: the page's host and
   *  path, the address included where the page has it in its path). ONE launch is waited for at a
   *  time, for every view: a browser opened the windows of two launches handed to it at once in either
   *  order (one time in six, measured with Chromium 159), and a page with the address in its query
   *  gives every map the same class, so two launches waited for together could not be told apart. A
   *  click on another address meanwhile is held by its view and started when `mapBusy` falls
   *  (BlipView.openMap). The wait ends when that launch's window appears, when the helper says the
   *  browser did not start, or after 20 s, and the helper's rule is switched off then (`mapEnd`), so
   *  it floats nothing after the window it was set for. `mapAddress` is Hyprland's address of the map that is
   *  open, "" when there is none. The popout steps aside for that window (Panel.qml), and the next
   *  launch's window takes its place: one map, not a pile of them in the centre of the screen, and the
   *  one closed is always one Blip opened. `mapWindowEvent` (address-links.ts) is the whole rule for
   *  which window is the map; this only carries it out. */
  property int mapLaunch: 0
  property int mapLaunches: 0
  readonly property bool mapBusy: root.mapLaunch !== 0
  property string mapAwaited: ""
  property string mapAddress: ""
  /** Where the awaited map belongs when the helper put it beside the popout's card, else null. */
  property var mapPlace: null
  /** A number for a new launch, or 0 while another is waited for. */
  function mapBegin() {
    if (root.mapLaunch !== 0) return 0
    root.mapLaunches += 1
    root.mapLaunch = root.mapLaunches
    root.mapAwaited = ""
    root.mapPlace = null
    mapAwaitTimer.restart()
    return root.mapLaunch
  }
  /** The helper's line for `launch`: what its window's class will carry, and where it was put. */
  function mapOpening(launch, stem, at) {
    if (launch === 0 || launch !== root.mapLaunch) return
    root.mapAwaited = AddressLinks.mapClassStem(stem)
    root.mapPlace = root.mapAwaited !== "" ? AddressLinks.mapPlace(at) : null
    mapAwaitTimer.restart()
  }
  /** The wait for `launch` is over: its window appeared, its browser did not start, or it took too long. */
  function mapEnd(launch) {
    if (launch === 0 || launch !== root.mapLaunch) return
    root.mapLaunch = 0
    root.mapAwaited = ""
    root.mapPlace = null
    mapAwaitTimer.stop()
    Quickshell.execDetached(["hyprctl", "eval", AddressLinks.MAP_RULE_OFF])
  }
  // A browser that never put a window up: stop waiting, so no later window is taken for the map.
  Timer { id: mapAwaitTimer; interval: 20000; onTriggered: root.mapEnd(root.mapLaunch) }
  Connections {
    target: Hyprland
    enabled: root.mapAwaited !== "" || root.mapAddress !== ""
    function onRawEvent(event) {
      var name = String(event.name)
      if (name !== "openwindow" && name !== "closewindow") return
      var step = AddressLinks.mapWindowEvent({ awaited: root.mapAwaited, address: root.mapAddress, place: root.mapPlace }, name, String(event.data))
      if (!step) return
      root.mapAddress = step.address
      // the launch has its window: the wait is over, and a click held meanwhile may go
      if (step.focus !== "") root.mapEnd(root.mapLaunch)
      // An address is hex and nothing else (mapWindowEvent), so it is safe inside the Lua string.
      if (step.close !== "") Hyprland.dispatch('hl.dsp.window.close({ window = "address:0x' + step.close + '" })')
      if (step.move) Hyprland.dispatch('hl.dsp.window.move({ x = ' + step.move.x + ', y = ' + step.move.y + ', window = "address:0x' + step.focus + '" })')
      if (step.focus !== "") Hyprland.dispatch('hl.dsp.focus({ window = "address:0x' + step.focus + '" })')
    }
  }
  /** `tapbacks=on` in bridge.conf: the message menu offers the six classic
   *  tapbacks, sent through the Mac's imsg-react (#69). OFF by default: it
   *  drives Messages through Accessibility, by action names Apple can rename.
   *  The shim refuses the tool without the same key. */
  property bool tapbacks: false
  /** `replies=on` in bridge.conf: Reply in the message menu sends a native reply
   *  through the Mac's imsg-reply. OFF by default, like tapbacks. */
  property bool replies: false
  /** `facetime=on` in bridge.conf: thread header offers FaceTime Web Links
   *  created & silently anchored via the Mac's imsg-facetime. OFF by default. */
  property bool facetime: false
  /** `unsend=on` in bridge.conf: Undo Send in the message menu retracts one
   *  message you sent, through the Mac's imsg-unsend. OFF by default. The shim
   *  refuses the tool without the same key. */
  property bool unsend: false
  /** `edit=on`: Edit in the message menu, through imsg-edit. OFF by default, gated the same way. */
  property bool edit: false
  /** `delete=on`: Delete in the message menu, through imsg-delete. OFF by default, gated the same way. */
  property bool deletes: false
  /** `icloud_attachments=on`: a file the Mac does not have is fetched from iCloud by its Messages, through
   *  imsg-download. OFF by default, gated the same way. */
  property bool icloudAttachments: false
  /** `voice_messages=on`: the draft has a microphone (VoiceRecorder.qml). OFF by default. */
  property bool voiceMessages: false
  /** `transcripts=on`: a voice message offers its words, made on this machine by Voxtype. OFF by default. */
  property bool transcripts: false
  readonly property alias transcriptStore: voiceWords
  Transcripts {
    id: voiceWords
    on: root.transcripts
    script: root.collectorPath.replace(/collector\.ts$/, "transcribe.ts")
  }
  /** `link_card_send=on`: links go out through Messages' own window, with their card. OFF by default. */
  property bool linkCardSend: false
  /** `typing=on` in bridge.conf: streams incoming typing indicators ("...")
   *  from the Mac's imsg-typing (log stream trigger + background Native AX).
   *  OFF by default; the shim refuses the tool without the same key. */
  property bool typing: false
  property var typingState: ({})
  property var typingBaselineTs: ({})
  property bool typingAlive: false
  property int typingFails: 0
  function recordTypingBaseline(stateObj) {
    var next = {}
    var keys = Object.keys(stateObj || {})
    if (keys.length === 0) { root.typingBaselineTs = ({}); return }
    for (var i = 0; i < root.threads.length; i++) {
      var t = root.threads[i]
      var c = String(t.chat || "")
      if (stateObj[c] !== undefined) next[c] = String(t.last_ts || "")
      else if (Array.isArray(t.aliases)) {
        for (var k = 0; k < t.aliases.length; k++) {
          var a = String(t.aliases[k] || "")
          if (stateObj[a] !== undefined) next[a] = String(t.last_ts || "")
        }
      }
    }
    root.typingBaselineTs = next
  }
  function clearTypingOnInbound(list) {
    if (!TypingState.hasAnyTyping(root.typingState, Date.now())) return
    var nextTyping = root.typingState
    for (var i = 0; i < list.length; i++) {
      var t = list[i]
      if (t.last_from_me) continue
      var ts = String(t.last_ts || "")
      if (ts === "") continue
      var c = String(t.chat || "")
      var prev = root.typingBaselineTs[c]
      if (prev !== undefined && prev !== ts) {
        nextTyping = TypingState.clearChatTyping(nextTyping, c, t.aliases)
        continue
      }
      if (Array.isArray(t.aliases)) {
        for (var k = 0; k < t.aliases.length; k++) {
          var a = String(t.aliases[k] || "")
          if (root.typingBaselineTs[a] !== undefined && root.typingBaselineTs[a] !== ts) {
            nextTyping = TypingState.clearChatTyping(nextTyping, c, t.aliases)
            break
          }
        }
      }
    }
    if (nextTyping !== root.typingState) root.typingState = nextTyping
  }

  // Tapbacks, edits, Undo Send and Delete: shown at once by the views, carried out here one at a time
  // (message-queue.ts). What failed waits on its message; with that conversation out of sight a
  // notification says so too, in fixed words.
  readonly property alias acts: actionQueue.acts
  signal actLanded(var act)
  signal actRefused(var act)
  function act(job) { actionQueue.add(job) }
  function retryAct(id) { actionQueue.retry(id) }
  function dismissAct(id) { actionQueue.dismiss(id) }
  function setActs(list) { if (list !== actionQueue.acts) actionQueue.acts = list }
  ActionQueue {
    id: actionQueue
    binDir: root.binDir
    onLanded: a => root.actLanded(a)
    onRefused: a => {
      root.actRefused(a)
      var s = root.readingSurface()
      if (!s || String(s.active.chat) !== a.chat)
        root.fireToasts([{ chat: a.chat, name: "⚠ " + MessageQueue.refusal(a), refused: true,
                           stay: Settings.settingValue(root.confText, "notify_stay") === "on" }])
    }
  }
  property var fileSendFailures: ({})
  function recordFileSendFailure(chat, text) {
    var c = String(chat || "")
    var msg = String(text || "")
    if (c === "" || msg === "") return
    var f = Object.assign({}, root.fileSendFailures)
    f[c] = msg
    root.fileSendFailures = f
  }
  function takeFileSendFailure(chat) {
    var text = root.fileSendFailures[chat]
    if (text === undefined) return ""
    var f = Object.assign({}, root.fileSendFailures)
    delete f[chat]
    root.fileSendFailures = f
    return text
  }

  // Texts, files and a new group's first message are sent here: a view that is hidden takes nothing with it.
  readonly property alias sends: sendQueue
  /** A view, on screen or hidden, that has this conversation open. */
  function chatHeld(chat) {
    return [panelLoader.item, windowLoader.item].some(function(v) { return !!v && v.inThread === true && String(v.active.chat) === chat })
  }
  /** A send that failed where nobody is reading says so, in fixed words. */
  function tellSendFailed(chat, what) {
    var s = root.readingSurface()
    if (s && String(s.active.chat) === chat) return
    root.fireToasts([{ chat: chat, name: "⚠ " + what, refused: true, stay: Settings.settingValue(root.confText, "notify_stay") === "on" }])
  }
  SendQueue {
    id: sendQueue
    binDir: root.binDir
    linkCard: root.linkCardSend
    fileScript: root.collectorPath.replace(/collector\.ts$/, "send-file.ts")
    groupScript: root.collectorPath.replace(/collector\.ts$/, "send-group.ts")
    // One that Messages wrote down as failed is told by the collector.
    onTextEnded: (job, failure) => {
      if (failure && !failure.inMessages) root.tellSendFailed(job.chat, failure.restore ? "Message not sent" : "Delivery unconfirmed")
    }
    onPartEnded: (batch, receipt, left, over) => {
      if (receipt.captionSent && batch.text !== "" && root.draftCache[batch.chat] === batch.text) Inbox.setDraft(root, batch.chat, "")
      if (!over || receipt.ok) return
      if (!root.chatHeld(batch.chat))
        root.recordFileSendFailure(batch.chat, SendState.batchFailure(receipt.error, 0, batch.paths.length))
      root.tellSendFailed(batch.chat, receipt.uncertain ? "Delivery unconfirmed" : left > 1 ? "Files not sent" : "File not sent")
    }
    onGroupEnded: (job, created, reason, uncertain) => {
      var chat = String(job.thread.chat)
      if (created && root.draftCache[chat]) Inbox.setDraft(root, created.chat, root.draftCache[chat], chat)
      if (!created && !uncertain) sendQueue.keepRefused(job)
      if (!created) root.tellSendFailed(chat, uncertain ? "New group not confirmed" : "New group not created")
      if (created || uncertain) root.refresh(true, false)
    }
  }

  property var replyQueue: []
  property var replyPending: []
  property var replyJob: null
  signal replyExited(var job, int code, string reason)
  function queueReply(job, pending) {
    root.replyPending = root.replyPending.concat([Object.assign({}, pending, {inFlight: true})])
    root.replyQueue = root.replyQueue.concat([job])
    root.pumpReply()
  }
  function reconcileReplies(chat, pending) {
    var ids = pending.map(function(p) { return p.localId })
    root.replyPending = root.replyPending.filter(function(p) { return p.inFlight === true || p.chat !== chat || ids.indexOf(p.localId) >= 0 })
  }
  function pumpReply() {
    // The exit handler defers settlement so the stderr collector can finish.
    if (replyProc.running || root.replyJob || root.replyQueue.length === 0) return
    root.replyJob = root.replyQueue[0]
    root.replyQueue = root.replyQueue.slice(1)
    replyProc.lastErr = ""
    replyProc.sawExit = false
    replyProc.command = SourceId.bridgeArgv(root.replyJob.chat, "imsg-reply", root.binDir)
      .concat(["--guid", root.replyJob.reply.guid, "--yes", "--text-stdin",
               "--text-stdin-bytes", String(SendState.messageBytes(root.replyJob.text))])
    replyProc.stdinEnabled = true
    replyProc.running = true
    replyProc.write(root.replyJob.text)
    replyProc.stdinEnabled = false
  }
  function finishReply(code, defer) {
    replyProc.sawExit = true
    if (defer) { Qt.callLater(function() { root.finishReply(code) }); return }
    var job = root.replyJob
    if (!job) return
    root.replyJob = null
    root.replyPending = SendState.finishSend(root.replyPending, job.localId)
    var reason = code === 0 ? "" : SendState.replyFailure(code, replyProc.lastErr)
    if (code !== 0) root.replyPending = SendState.markSendFailed(root.replyPending, job.localId, reason)
    root.replyExited(job, code, reason)
    Qt.callLater(root.pumpReply)
  }
  Process {
    id: replyProc
    property string lastErr: ""
    property bool sawExit: false
    onRunningChanged: if (!running) Qt.callLater(function() { if (!replyProc.sawExit && !replyProc.running && root.replyJob) root.finishReply(SendState.REPLY_NOT_STARTED) })
    stderr: StdioCollector { onStreamFinished: replyProc.lastErr = text }
    onExited: function(code, status) { root.finishReply(SendState.replyExitCode(code, status), true) }
  }

  // FaceTime calls outlive either view, just like tapbacks and replies: closing
  // the Blip popout or app window never tears down the active FaceTime room.
  property string facetimeChat: ""
  property string facetimePhase: ""
  readonly property bool facetimeRunning: facetimeProc.running
  property var facetimeFailures: ({})
  signal facetimeUpdated(string chat, string phase, bool ok)
  function startFaceTime(chat, targetArgs) {
    if (facetimeProc.running || facetimeProc.pendingFail || !root.facetime) return false
    facetimeFailTimer.stop()
    var c = String(chat || "")
    if (c === "") return false
    root.takeFaceTimeFailure(c)
    root.facetimeChat = c
    root.facetimePhase = "creating"
    facetimeProc.lastErr = ""
    facetimeProc.command = ["bun", root.facetimeLaunchScript, "--start"]
    facetimeProc.stdinEnabled = true
    facetimeProc.running = true
    facetimeProc.write(JSON.stringify({ chat: c, targetArgs: targetArgs, binDir: root.binDir }) + "\n")
    return true
  }
  function stopFaceTime() {
    if (!facetimeProc.running) return
    root.facetimePhase = "ending"
    try {
      facetimeProc.write("leave\n")
      facetimeProc.stdinEnabled = false
    } catch (e) {}
  }
  function openFaceTimeLink(url) {
    var u = String(url || "").trim()
    if (!FaceTimeActions.isFaceTimeUrl(u)) return false
    if (facetimeOpenProc.running) facetimeOpenProc.running = false
    facetimeOpenProc.command = ["bun", root.facetimeLaunchScript, "--open-stdin"]
    facetimeOpenProc.stdinEnabled = true
    facetimeOpenProc.running = true
    facetimeOpenProc.write(u + "\n")
    facetimeOpenProc.stdinEnabled = false
    return true
  }
  function facetimeFailed(chat, text) {
    var f = Object.assign({}, root.facetimeFailures)
    f[chat] = text
    root.facetimeFailures = f
    root.facetimePhase = ""
    root.facetimeChat = ""
    root.facetimeUpdated(chat, "failed", false)
  }
  function takeFaceTimeFailure(chat) {
    var text = root.facetimeFailures[chat]
    if (text === undefined) return ""
    var f = Object.assign({}, root.facetimeFailures)
    delete f[chat]
    root.facetimeFailures = f
    return text
  }
  Process {
    id: facetimeOpenProc
  }
  Process {
    id: facetimeProc
    property string lastErr: ""
    property bool sawExit: false
    property bool sawStderr: false
    property bool pendingFail: false
    property int exitCode: 0
    onRunningChanged: {
      if (running) { sawExit = false; sawStderr = false; pendingFail = false; exitCode = 0; return }
      Qt.callLater(function() {
        if (!facetimeProc.sawExit && !facetimeProc.running) root.facetimeFailed(root.facetimeChat, FaceTimeActions.FACETIME_NOT_STARTED)
      })
    }
    stdout: SplitParser {
      onRead: function(line) {
        var s = String(line || "").trim()
        if (s === "") return
        try {
          var ev = JSON.parse(s)
          if (ev && typeof ev.event === "string") {
            root.facetimePhase = ev.event === "ended" ? "" : ev.event
            root.facetimeUpdated(root.facetimeChat, ev.event, true)
          }
        } catch (e) {}
      }
    }
    stderr: StdioCollector {
      onStreamFinished: {
        facetimeProc.lastErr = text
        facetimeProc.sawStderr = true
        if (facetimeProc.pendingFail) {
          facetimeProc.pendingFail = false
          root.facetimeFailed(root.facetimeChat, FaceTimeActions.facetimeFailure(facetimeProc.exitCode, facetimeProc.lastErr))
        }
      }
    }
    onExited: function(code, status) {
      facetimeProc.sawExit = true
      var c = root.facetimeChat
      if (code === 0) {
        root.facetimePhase = ""
        root.facetimeChat = ""
        root.facetimeUpdated(c, "ended", true)
      } else if (facetimeProc.sawStderr) {
        root.facetimeFailed(c, FaceTimeActions.facetimeFailure(code, facetimeProc.lastErr))
      } else {
        facetimeProc.exitCode = code
        facetimeProc.pendingFail = true
        facetimeFailTimer.restart()
      }
    }
  }
  Timer {
    id: facetimeFailTimer
    interval: 100
    onTriggered: {
      if (!facetimeProc.pendingFail) return
      facetimeProc.pendingFail = false
      root.facetimeFailed(root.facetimeChat, FaceTimeActions.facetimeFailure(facetimeProc.exitCode, facetimeProc.lastErr))
    }
  }

  // ---- the Settings sheet's half: bridge.conf as it stands, and one key at a time into it. The sheet
  // draws confText and nothing else, so an edit made in an editor shows up in it like one of its own.
  // The text names the Mac: it stays in memory, and no IPC or log ever has it.
  property string confText: ""
  // What the bar icon's other two buttons do: a pick of barMenuPick, "menu", or "off".
  readonly property string barRight: Settings.settingValue(confText, "bar_right_click")
  readonly property string barMiddle: Settings.settingValue(confText, "bar_middle_click")
  readonly property bool linkPreviews: Settings.settingValue(confText, "link_previews") !== "off"
  readonly property bool autoShareLinks: Settings.settingValue(confText, "auto_share_links") === "on"
  property var confPending: ({})
  property string confError: ""
  /** Which app the desktop opens `sms:` links with: "blip", "other", "none", or "" while that is not known.
   *  The Settings sheet asks when it opens, because `sms_links=on` alone does not make it so. */
  property string smsHandler: ""
  property int smsHandlerChanges: 0
  function checkSmsHandler() {
    if (smsHandlerProc.running) return
    smsHandlerProc.asked = root.smsHandlerChanges
    smsHandlerProc.running = true
  }
  Process {
    id: smsHandlerProc
    command: ["bun", root.smsHandlerScript, "status"]
    property int asked: 0
    stdout: StdioCollector {
      onStreamFinished: {
        if (smsHandlerProc.asked !== root.smsHandlerChanges) return      // the switch was turned meanwhile, and its own reply says
        try { root.smsHandler = String(JSON.parse(text).handler) } catch (e) { root.smsHandler = "" }
      }
    }
  }
  function setSetting(key, value) {
    if (key === "sms_links") { root.smsHandler = ""; root.smsHandlerChanges++ }
    var next = Object.assign({}, root.confPending)
    next[key] = value
    root.confPending = next
    root.confError = ""
    settingsProc.pump()
  }
  /** The file has been read: what was asked for is in it, or was refused. Who is kept out of Blip decides what
   *  the Mac is asked for, so the list is read again as soon as that changes, also by an editor. */
  property string keptOut: ""
  function confRead(text) {
    root.confText = text
    if (!settingsProc.busy) root.confPending = ({})
    var now = Settings.settingValue(text, "hide_unknown") + " " + Settings.settingValue(text, "hide_spam")
    if (now === root.keptOut) return
    var first = root.keptOut === ""        // the first reading is not a change: Blip is starting
    root.keptOut = now
    if (!first && root.leader) root.refresh(true, false)
  }

  // ---- the half of "Unknown senders" in that sheet which is not a line of bridge.conf: Messages' own "Screen
  // unknown senders", on the Mac. Every poll says how it stands ("" when the Mac did not say), and Blip keeps no copy.
  property string macScreening: ""
  /** Turned on the Mac itself, it makes other lists of the same conversations: read them all again. */
  function noteScreening(d) {
    var was = root.macScreening
    root.macScreening = d.ok === true && typeof d.macScreening === "boolean" ? (d.macScreening ? "on" : "off") : ""
    if (was !== "" && root.macScreening !== "" && was !== root.macScreening && d.deep !== true) root.refresh(true, false)
  }
  property string screeningAsked: ""       // the last answer asked for, shown until the Mac has it
  function setMacScreening(value) {
    if (root.macScreening === "" || (value !== "on" && value !== "off")) return
    if (root.screeningAsked === "" && value === root.macScreening) return
    root.confError = ""
    root.screeningAsked = value
    if (screeningProc.sent === "") sendScreening()      // else it goes when the Mac is done with the one before
  }
  function sendScreening() {
    screeningProc.sent = root.screeningAsked
    screeningProc.reply = ""
    screeningProc.running = true
  }
  function screeningDone() {
    if (screeningProc.sent === "") return
    var said = null
    try { said = JSON.parse(screeningProc.reply) } catch (e) { }
    if (said && said.ok === true) root.macScreening = screeningProc.sent
    else {
      root.confError = said && said.error ? String(said.error) : "Not changed on the Mac: no answer"
      root.screeningAsked = ""
    }
    screeningProc.sent = ""
    if (root.screeningAsked !== "" && root.screeningAsked !== root.macScreening) { sendScreening(); return }
    root.screeningAsked = ""
    root.refresh(true, false)              // the lists are different now, or the switch is not what was thought
  }
  Process {
    id: screeningProc
    command: ["bun", root.screeningScript, sent]
    property string sent: ""
    property string reply: ""
    // The exit and the end of its output come in either order: the answer is read when both have.
    property bool heard: false
    stdout: StdioCollector { onStreamFinished: { screeningProc.reply = text; screeningProc.heard = true; if (!screeningProc.running) Qt.callLater(root.screeningDone) } }
    onRunningChanged: {
      if (running) { heard = false; screeningUnheard.stop() }
      else if (heard) Qt.callLater(root.screeningDone)
      else screeningUnheard.restart()
    }
  }
  Timer { id: screeningUnheard; interval: 1000; onTriggered: root.screeningDone() }   // it never started, so it said nothing
  Timer { id: settingsUnheard; interval: 1000; onTriggered: settingsProc.finish() }
  Process {
    id: settingsProc
    command: ["bun", root.settingsScript]
    property bool busy: false
    property bool heard: false
    property string key: ""
    property string value: ""
    property var written: ({})
    property string reply: ""
    function pump() {
      if (busy) return
      for (var k in root.confPending) {
        if (written[k] === root.confPending[k]) continue
        busy = true; heard = false; key = k; value = root.confPending[k]; reply = ""
        settingsUnheard.stop()
        stdinEnabled = true
        running = true
        write(JSON.stringify({ key: key, value: value }))
        stdinEnabled = false
        return
      }
      written = ({})
      bridgeConf.reload()      // the watch says so too; this is for a file that was not there to watch
    }
    function finish() {
      if (!busy) return
      settingsUnheard.stop()
      var said = null
      try { said = JSON.parse(reply) } catch (e) { }
      busy = false
      if (said && said.ok === true) { var w = Object.assign({}, written); w[key] = value; written = w }
      else {
        root.confError = said && said.error ? String(said.error) : "Could not save bridge.conf"
        if (root.confPending[key] === value) { var p = Object.assign({}, root.confPending); delete p[key]; root.confPending = p }
      }
      if (key === "sms_links") root.smsHandler = said && said.handler ? String(said.handler) : ""
      pump()
    }
    stdout: StdioCollector {
      onStreamFinished: {
        settingsProc.reply = text
        settingsProc.heard = true
        if (!settingsProc.running) Qt.callLater(settingsProc.finish)
      }
    }
    // wait for both process exit and stdout completion (1s fallback if stdout never closes)
    onRunningChanged: if (!running) {
      if (heard) Qt.callLater(settingsProc.finish)
      else settingsUnheard.restart()
    }
  }
  function openSettingsFile() { Quickshell.execDetached(["omarchy-launch-editor", root.home + "/.config/blip/bridge.conf"]) }
  function openSettings(screenName) {
    if (!root.leader) {
      Quickshell.execDetached(["qs", "-p", root.shellRoot, "ipc", "call", root.moduleName, "settingson", screenName])
      return
    }
    var p = panelLoader.item
    if (!p) return
    if (!p.opened) root.anchorPanel(p, screenName)
    p.showSettings()
  }

  // ---- the bar icon's right-click menu (BarMenu.qml)
  readonly property bool canMarkRead: root.online && (root.unread > 0 || root.readPush !== "off" && root.macUnread !== 0)
  function barMenuEntries() {
    return [{ text: "Open Blip", pick: "open" }, { text: "Open app window", pick: "app" },
            // always there, dimmed when nothing is unread: a row that comes and goes looks missing
            { text: "Mark all as read", pick: "read", off: !root.leaderWidget().canMarkRead },
            { text: "Refresh", pick: "refresh" }, { text: "Settings", pick: "settings" }]
  }
  /** One of those two buttons. An Omarchy without the menu (BarMenu.qml) does what the button did before there was one. */
  function barPress(does, before) {
    if (does === "off") return
    if (does !== "menu") { root.barMenuPick(does); return }
    if (!barMenu.item) root.barMenuPick(before)
    else if (barMenu.item.open) barMenu.item.close()
    else barMenu.item.show()
  }
  function barMenuPick(pick) {
    var here = root.ownScreen ? String(root.ownScreen.name) : ""
    if (pick === "open") root.openOn(here)
    else if (pick === "settings") root.openSettings(here)
    else if (pick === "read") { var w = root.leaderWidget(); if (w.leader) w.markAllRead() }
    else if (pick === "refresh") root.askRefresh()
    else root.askApp()
  }
  /** The widget that owns the collector. Every screen's bar is in this one process, so another
   *  screen's menu asks it directly: the IPC `read` is for outside callers and needs automation=on. */
  function leaderWidget() {
    var list = root.bar && typeof root.bar.moduleWidgets === "function" ? root.bar.moduleWidgets(root.moduleName) : []
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].leader === true) return list[i]
    return root
  }
  function askApp() {
    if (root.leader) root.showApp()
    else Quickshell.execDetached(["qs", "-p", root.shellRoot, "ipc", "call", root.moduleName, "app"])
  }
  function askRefresh() {
    if (root.leader) root.refresh(root.anySurfaceOpen(), false)
    else Quickshell.execDetached(["qs", "-p", root.shellRoot, "ipc", "call", root.moduleName, "refresh"])
  }
  Loader {
    id: barMenu
    Component.onCompleted: setSource("BarMenu.qml", { host: root, anchorItem: button, bar: root.bar })
    onLoaded: item.bar = Qt.binding(function() { return root.bar })
  }

  // Local desktop-toast preferences outlive either view, just like tapbacks.
  // FileView only watches: the TypeScript helper owns parsing and private writes.
  property var toastAllowlist: []
  property var toastDenylist: []
  property bool toastEveryone: false      // notify=all in bridge.conf
  property bool toastAllowlistLoaded: false
  property string toastAllowlistAction: ""
  readonly property bool toastAllowlistBusy: toastAllowlistAction !== ""
  property bool toastAllowlistReloadPending: false
  readonly property bool toastAllowlistReady:
    toastAllowlistLoaded && !toastAllowlistBusy && !toastAllowlistReloadPending
  property string toastAllowlistLoadError: ""
  property string toastAllowlistSaveError: ""
  readonly property string toastAllowlistError: toastAllowlistSaveError || toastAllowlistLoadError

  function reloadToastAllowlist() {
    if (!root.leader) return
    root.toastAllowlistReloadPending = true
    toastAllowlistRefresh.restart()
  }
  function runToastAllowlist(request) {
    if (root.toastAllowlistBusy || toastAllowlistProc.running) return false
    root.toastAllowlistAction = request.action
    toastAllowlistProc.reply = ""
    toastAllowlistProc.lastErr = ""
    toastAllowlistProc.sawExit = false
    toastAllowlistProc.stdinEnabled = true
    toastAllowlistProc.running = true
    toastAllowlistProc.write(JSON.stringify(request))
    toastAllowlistProc.stdinEnabled = false
    return true
  }
  function setToastAllowed(chat, handle, enabled) {
    if (!root.leader || !root.toastAllowlistReady) return false
    root.toastAllowlistSaveError = ""
    return root.runToastAllowlist({ action: "set", chat: String(chat), handle: String(handle), enabled: enabled })
  }
  function finishToastAllowlist(code) {
    var action = root.toastAllowlistAction
    if (action === "") return
    var reply = null
    try { reply = JSON.parse(toastAllowlistProc.reply) } catch (e) {}
    if (code === 0 && reply && reply.ok === true && Array.isArray(reply.allow)) {
      root.toastAllowlist = reply.allow
      root.toastDenylist = Array.isArray(reply.deny) ? reply.deny : []
      root.toastEveryone = reply.all === true
      root.toastAllowlistLoaded = true
      root.toastAllowlistLoadError = ""
      if (action === "set") root.toastAllowlistSaveError = ""
    } else {
      var error = reply && typeof reply.error === "string" ? reply.error
        : code < 0 ? "Could not start the Blip notifications helper."
        : toastAllowlistProc.lastErr || (code === 0 ? "The Blip notifications helper returned an invalid reply."
          : "The Blip notifications helper failed (exit " + code + ").")
      if (action === "set") root.toastAllowlistSaveError = error
      else { root.toastAllowlistLoadError = error; root.toastAllowlistLoaded = false }
    }
    root.toastAllowlistAction = ""
    if (root.toastAllowlistReloadPending) toastAllowlistRefresh.restart()
  }
  Timer {
    id: toastAllowlistRefresh
    interval: 0
    onTriggered: {
      if (!root.leader || root.toastAllowlistBusy || !root.toastAllowlistReloadPending) return
      root.toastAllowlistReloadPending = false
      root.runToastAllowlist({ action: "load" })
    }
  }
  FileView {
    id: toastAllowlistFile
    path: root.leader ? root.home + "/.config/blip/allowlist.json" : ""
    watchChanges: root.leader
    printErrors: false
    onFileChanged: { reload(); root.reloadToastAllowlist() }
    Component.onCompleted: root.reloadToastAllowlist()
  }
  onLeaderChanged: if (root.leader) { root.reloadToastAllowlist(); root.reloadBlocklist() }
  Process {
    id: toastAllowlistProc
    command: ["bun", root.toastAllowlistScript]
    property string reply: ""
    property string lastErr: ""
    property bool sawExit: false
    stdout: StdioCollector { onStreamFinished: toastAllowlistProc.reply = text }
    stderr: StdioCollector { onStreamFinished: toastAllowlistProc.lastErr = text.trim() }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!toastAllowlistProc.sawExit && !toastAllowlistProc.running && root.toastAllowlistBusy)
        root.finishToastAllowlist(-1)
    })
    onExited: function(code, status) {
      toastAllowlistProc.sawExit = true
      // Settle after both output collectors have delivered their streams.
      Qt.callLater(function() { root.finishToastAllowlist(code) })
    }
  }

  // Local Blip blocklist (~/.config/blip/blocklist.json) + Mac Apple Messages sync.
  // Blocking saves locally first so the conversation vanishes immediately even if
  // the Mac is locked/offline, then asks collector/imsg-read to block on Apple too.
  property var blockedList: []
  property bool blocklistLoaded: false
  property string blocklistAction: ""
  readonly property bool blocklistBusy: blocklistAction !== ""
  property bool blocklistReloadPending: false
  property string blocklistError: ""
  property string pendingMacBlockTarget: ""
  property var localBlocks: ({})
  signal conversationBlocked(string chat)

  function reloadBlocklist() {
    if (!root.leader) return
    root.blocklistReloadPending = true
    blocklistRefresh.restart()
  }
  function runBlocklist(request) {
    if (root.blocklistBusy || blocklistProc.running) return false
    root.blocklistAction = request.action
    blocklistProc.reply = ""
    blocklistProc.lastErr = ""
    blocklistProc.sawExit = false
    blocklistProc.stdinEnabled = true
    blocklistProc.running = true
    blocklistProc.write(JSON.stringify(request))
    blocklistProc.stdinEnabled = false
    return true
  }
  function blockConversation(chat, handle, aliases) {
    if (!root.leader) return false
    var c = String(chat || "").trim()
    var h = String(handle || "").trim()
    var a = Array.isArray(aliases) ? aliases : []
    if (!c) return false
    if (root.blocklistBusy || blocklistProc.running) return false
    root.blocklistError = ""
    // Optimistically remove the conversation right away so it disappears on click
    // and stays hidden from any in-flight poll that finishes before disk sync.
    var drop = {}
    drop[c] = true
    if (h) drop[h] = true
    for (var i = 0; i < a.length; i++) drop[String(a[i])] = true
    var lb = Object.assign({}, root.localBlocks)
    var now = Date.now()
    for (var k in drop) lb[k] = now
    root.localBlocks = lb
    var notDropped = function(t) {
      return !drop[String(t.chat || "")] && !drop[String(t.handle || "")]
    }
    var nextDeep = root.deepThreads.filter(notDropped)
    if (nextDeep.length !== root.deepThreads.length) root.deepThreads = nextDeep
    var nextThreads = root.threads.filter(notDropped)
    if (nextThreads.length !== root.threads.length) {
      root.threads = nextThreads
      root.unread = root.unreadChatCount(nextThreads)
    }
    var nextTyping = TypingState.clearChatTyping(root.typingState, c, a)
    if (nextTyping !== root.typingState) root.typingState = nextTyping
    root.conversationBlocked(c)
    root.pendingMacBlockTarget = c
    if (!root.runBlocklist({ action: "block", chat: c, handle: h, aliases: a })) {
      root.pendingMacBlockTarget = ""
      return false
    }
    return true
  }
  function unblockConversation(chat) {
    if (!root.leader) return false
    var c = String(chat || "").trim()
    if (!c || root.blocklistBusy || blocklistProc.running) return false
    root.blocklistError = ""
    if (root.localBlocks[c]) {
      var lb = Object.assign({}, root.localBlocks)
      delete lb[c]
      root.localBlocks = lb
    }
    return root.runBlocklist({ action: "unblock", chat: c })
  }
  function finishBlocklist(code) {
    var action = root.blocklistAction
    if (action === "") return
    var macTarget = root.pendingMacBlockTarget
    root.pendingMacBlockTarget = ""
    var reply = null
    try { reply = JSON.parse(blocklistProc.reply) } catch (e) {}
    if (code === 0 && reply && reply.ok === true && Array.isArray(reply.block)) {
      root.blockedList = reply.block
      root.blocklistLoaded = true
      root.blocklistError = ""
      if (action === "block" && macTarget !== "") {
        root.refresh(true, false, "", "", "", "block", macTarget)
      } else if (action === "unblock") {
        root.refresh(true, false)
      }
    } else {
      var error = reply && typeof reply.error === "string" ? reply.error
        : code < 0 ? "Could not start the Blip blocklist helper."
        : blocklistProc.lastErr || (code === 0 ? "The Blip blocklist helper returned an invalid reply."
          : "The Blip blocklist helper failed (exit " + code + ").")
      root.blocklistError = error
      if (action === "block") root.refresh(true, false)
    }
    root.blocklistAction = ""
    if (root.blocklistReloadPending) blocklistRefresh.restart()
  }
  Timer {
    id: blocklistRefresh
    interval: 0
    onTriggered: {
      if (!root.leader || root.blocklistBusy || !root.blocklistReloadPending) return
      root.blocklistReloadPending = false
      root.runBlocklist({ action: "load" })
    }
  }
  FileView {
    id: blocklistFile
    path: root.leader ? root.home + "/.config/blip/blocklist.json" : ""
    watchChanges: root.leader
    printErrors: false
    onFileChanged: { reload(); root.reloadBlocklist() }
    Component.onCompleted: root.reloadBlocklist()
  }
  Process {
    id: blocklistProc
    command: ["bun", root.blocklistScript]
    property string reply: ""
    property string lastErr: ""
    property bool sawExit: false
    stdout: StdioCollector { onStreamFinished: blocklistProc.reply = text }
    stderr: StdioCollector { onStreamFinished: blocklistProc.lastErr = text.trim() }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!blocklistProc.sawExit && !blocklistProc.running && root.blocklistBusy)
        root.finishBlocklist(-1)
    })
    onExited: function(code, status) {
      blocklistProc.sawExit = true
      Qt.callLater(function() { root.finishBlocklist(code) })
    }
  }

  // ---- collector state
  property var threads: []           // [{chat,name,handle,service,last_ts,last_text,last_from_me,count,unread,pinned,pin_order}]
  readonly property string threadsJson: JSON.stringify(threads) // includes optimistic reads and edits
  property int unread: 0
  property bool online: false        // the Mac is reachable
  property bool healthy: false       // last collector run parsed cleanly
  // Which reads reach the Mac, straight from the collector (bridge.conf's
  // push_read). "all" is the default and pushes ONLY on the mark-all gesture,
  // so reading a conversation clears it here and leaves the phone's badge —
  // by design, and indistinguishable from a broken push until status said so.
  property string readPush: ""
  // Is anyone logged in at the Mac's screen? "signed-out": reads still work and sends cannot
  // (Messages cannot start without a GUI session). "unknown" is anything unclear, and never
  // shows a notice. Straight from the collector, which asks the Mac at most every 20 s.
  property string macSession: "unknown"
  // Since when polls have come in without a gap. A Mac that was away, asleep or signed out gets the receipts it missed in
  // its first minutes back. Until then a message that has arrived looks like one that has not, so the collector is asked
  // for those (--late) only after five minutes. Measured by the clock: a timer stands still while this machine sleeps.
  property double lastGoodPoll: 0
  property double steadySince: 0
  function notePoll(good) {
    var now = Date.now()
    if (!good || now - lastGoodPoll > 180000) steadySince = now
    if (good) lastGoodPoll = now
  }
  function steady() {
    var now = Date.now()
    return now - lastGoodPoll < 180000 && now - steadySince > 300000
  }
  // How many conversations the Mac itself still counts unread (the collector's macUnread), or
  // -1 when the last poll could not say. The view offers "mark all read" on it.
  property int macUnread: -1
  property string lastError: ""
  // Compact read-sync pause/pending notice ({pending, reason, label, detail}) or null.
  property var readSync: null
  // Owned by the bar so a popout and a window cannot independently notify,
  // or overwrite one another's changes. Only IDs and reminder metadata persist.
  property var savedRows: []
  property var savedQueue: []
  property bool saveFailed: false
  property alias uncertainSends: sendQueue.uncertain
  function saveItem(guid, action) {
    if (!root.leader) return
    savedQueue = savedQueue.concat([{guid:guid, action:action}])
    pumpSaved()
  }
  function pumpSaved() {
    if (!root.leader || savedProc.running || !savedQueue.length) return
    var job = savedQueue[0]
    savedQueue = savedQueue.slice(1)
    savedProc.stdinEnabled = true
    savedProc.running = true
    savedProc.write(JSON.stringify(job))
    savedProc.stdinEnabled = false
  }
  Process {
    id: savedProc
    command: ["bun", root.collectorPath.replace(/collector\.ts$/, "search.ts"), "--saved"]
    stdout: StdioCollector {
      onStreamFinished: {
        try {
          var result = JSON.parse(text)
          root.savedRows = Inbox.savedRows(result.rows)
          root.saveFailed = false
          if (root.leader && result.notify === true)
            Quickshell.execDetached(["notify-send", "--app-name=Blip", "--", "Blip reminder", "Open Reminders in Blip"])
        } catch (e) { root.saveFailed = true }
      }
    }
    onExited: function(code) {
      if (code !== 0) root.saveFailed = true
      Qt.callLater(root.pumpSaved)
    }
  }
  Timer {
    interval: 30000; running: root.leader; repeat: true; triggeredOnStart: true
    onRunningChanged: if (!running) first = true
    property bool first: true
    onTriggered: {
      if (first || root.saveFailed || root.savedRows.some(function(r) { return !r.notified && r.due && r.due <= Date.now() }))
        root.saveItem("", "tick")
      first = false
    }
  }

  property var bridgeReport: null
  // the Mac tools this copy came with, and its wizard: read once, a deploy restarts the shell
  property var shippedTools: ({digest:"", setup:""})
  readonly property var bridgeHealth: Inbox.bridgeInfo(bridgeReport, shippedTools.digest)
  readonly property bool canUpdateMac: bridgeHealth.stale && shippedTools.setup !== ""
  /** The wizard asks questions, so it gets a terminal. It names the Mac and waits before it changes anything. */
  function updateMac() {
    if (!canUpdateMac) return
    var quoted = "'" + shippedTools.setup.replace(/'/g, "'\\''") + "'"
    Quickshell.execDetached(["omarchy-launch-floating-terminal-with-presentation", quoted + " --update"])
    root.close()   // the popout lies over every window, the terminal too
  }
  Process {
    running: root.leader
    command: ["bun", decodeURIComponent(Qt.resolvedUrl("bridge-tools.ts").toString().replace(/^file:\/\//, ""))]
    stdout: StdioCollector {
      onStreamFinished: {
        try { root.shippedTools = JSON.parse(text) }
        catch (e) { console.warn("blip: bridge-tools gave no answer") }
      }
    }
  }
  property var syncSample: ({last:0, elapsed:0, interrupted:0, recovery:0})
  property bool checking: healthProc.running
  function checkBridge() {
    if (root.leader && root.bridgeConfLoaded && !healthProc.running) healthProc.running = true
  }
  function reconnectBridge() {
    // Only recycle the watch subscription. Never cancel or replay a send.
    watchRestart.stop()
    if (watchProc.running) watchProc.running = false
    else watchProc.running = Qt.binding(function() { return root.leader && root.bridgeConfLoaded })
    root.refresh(true, false)
    root.checkBridge()
  }
  Timer {
    interval: 300000; repeat: true; triggeredOnStart: true
    running: root.leader && root.bridgeConfLoaded && root.online
    onTriggered: root.checkBridge()
  }
  Process {
    id: healthProc
    command: ["timeout", "10", root.binDir + "/imsg", "--json", "session", "--health"]
    stdout: StdioCollector {
      onStreamFinished: {
        try { root.bridgeReport = JSON.parse(text) }
        catch (e) { root.bridgeReport = null }
      }
    }
    onExited: function(code) {
      if (code !== 0) root.bridgeReport = code === 2 ? { legacy:true } : null
    }
  }
  property string lastRun: ""
  // Unsent compose text per chat id, shared by the panel and the app window.
  // In memory only: message text never lands on disk.
  property var draftCache: ({})
  // Contact photo per handle (file:// url, "" = letters), shared by the panel
  // and the app window. The window is REBUILT on every show, so a map kept in
  // BlipView started empty on each SUPER+M and asked for every photo again.
  // Cache paths only, never image bytes.
  property var avatarCache: ({})
  // The emoji used lately, most recent first: they lead the emoji picker, the
  // `:name` matches and the reaction grid. Kept here for the same reason, and
  // across restarts by EmojiRecents.qml (emoji and counts only, never text),
  // which also starts the list from the Mac's own messages.
  readonly property var emojiRecents: emojiRecentsStore.recents
  function setEmojiRecents(list) { emojiRecentsStore.set(list) }
  EmojiRecents { id: emojiRecentsStore; active: root.leader; online: root.online }

  readonly property bool hasUnread: unread > 0

  // ---- one leader per session (war room #0): Omarchy builds one bar — and
  // therefore one of these widgets — PER SCREEN. Only the widget on the first
  // screen polls, watches, toasts, owns the app window and answers IPC; the
  // others show the badge from state.json and hand clicks to the leader.
  // QsWindow.window is still null when a freshly built bar completes its
  // widgets — on a hotplug every screen's widget therefore saw `!ownScreen`
  // and claimed the crown for the few hundred ms until the window resolved.
  // With one screen that default is right (and is what keeps a widget outside
  // any window working); with several it must be the opposite, so an
  // unresolved widget waits instead of racing.
  // With NO real screen nobody leads. When the last monitor goes (powered
  // off, or dropped off DisplayPort in its sleep) Qt substitutes a nameless
  // 0x0 placeholder, Omarchy builds a bar on it, and that widget used to crown
  // itself and restore the app window — a floating window mapped with no
  // output, which segfaults Hyprland 0.56 (screen-leader.ts).
  readonly property var ownScreen: QsWindow.window ? QsWindow.window.screen : null
  readonly property bool leader: ScreenLeader.isLeader(ownScreen, Quickshell.screens)
  FileView {
    id: followerState
    path: root.home + "/.local/state/blip/state.json"
    watchChanges: !root.leader
    printErrors: false
    onFileChanged: reload()
    onLoaded: if (!root.leader) {
      try {
        var st = JSON.parse(text())
        var counts = st.unreadCounts || {}
        var n = 0
        for (var k in counts) if ((Number(counts[k]) || 0) > 0) n++
        root.unread = n; root.online = true; root.healthy = true
      } catch (e) {}
    }
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // Omarchy's panel hotkeys (`omarchy-shell shell toggle nixfred.blip`,
  // SUPER+CTRL+<n> by bar position) find a bar widget's panel through open(),
  // close() AND this property — without it the shell logs "summon: no live
  // bar widget" and does nothing. Same line as Omarchy's clock widget.
  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false
  // Omarchy picks the copy on the FOCUSED screen for a hotkey, and only the
  // leader owns a panel. A follower used to do nothing here — silently, so no
  // "summon:" warning — and the leader opened wherever it was last anchored.
  // Both now go through openOn(): the leader re-anchors to the asked-for
  // screen, a follower forwards by IPC exactly like a click on its icon does.
  function open() { root.openOn(root.ownScreen ? String(root.ownScreen.name) : "") }
  function close() {
    if (panelLoader.item) panelLoader.item.close()
    else if (!root.leader) Quickshell.execDetached(["qs", "-p", root.shellRoot, "ipc", "call", root.moduleName, "close"])
  }
  function toggle() { root.toggleOn("") }
  property alias anchorButton: button
  // The panel exists only on the leader, so a click on another screen's bar
  // arrives here by IPC. Re-anchor the panel to the clicked bar's button (the
  // popout takes its screen from its anchor) or it always opens on the
  // leader's screen. Empty/unknown screen anchors to this widget's own button.
  function widgetOnScreen(name) {
    var list = root.bar && typeof root.bar.moduleWidgets === "function" ? root.bar.moduleWidgets(root.moduleName) : []
    for (var i = 0; i < list.length; i++) {
      var s = list[i] ? list[i].ownScreen : null
      if (s && list[i].anchorButton && String(s.name) === String(name)) return list[i]
    }
    return root
  }
  function anchorPanel(p, screenName) {
    var w = root.widgetOnScreen(screenName)
    p.bar = w.bar
    p.anchorItem = w.anchorButton
  }
  function toggleOn(screenName) {
    var p = panelLoader.item
    if (!p) return
    if (!p.opened) root.anchorPanel(p, screenName)
    p.toggle()
  }
  // Open-only sibling of toggleOn: a hotkey that means "open" must never close
  // a panel that is already up. An open panel stays where it is.
  function openOn(screenName) {
    if (!root.leader) {
      Quickshell.execDetached(["qs", "-p", root.shellRoot, "ipc", "call", root.moduleName, "openon", screenName])
      return
    }
    var p = panelLoader.item
    if (!p) return
    if (!p.opened) root.anchorPanel(p, screenName)
    p.open()
  }
  /** Open a conversation by chat id. Returns false when the id is not one —
   *  `goto ""` used to open a nameless thread with no header that nothing
   *  could send to, and a script with an unset variable is how you get there.
   *  The shape test is the one the toast's argv guard already uses; an id that
   *  LOOKS like a handle but is unknown still opens, on purpose, so you can
   *  start a conversation with a number you have never messaged. */
  function show(chat) {
    var raw = String(chat === undefined || chat === null ? "" : chat).trim()
    if (raw === "" || !/^[A-Za-z0-9._@:;$-]{1,256}$/.test(raw)) return false
    if (!panelLoader.item) return false
    panelLoader.item.open()
    // `qs ipc call` rejects a leading "+" as a flag, so accept the bare digits too.
    // Exact match FIRST, alias second: when both variants exist as threads,
    // the alias must never shadow the exact one (Codex HIGH, 1.2.0).
    var want = raw
    var t = null
    for (var i = 0; i < threads.length; i++) {
      if (String(threads[i].chat) === want) { t = threads[i]; break }
    }
    if (!t) for (var j = 0; j < threads.length; j++) {
      if (String(threads[j].chat) === "+" + want) { t = threads[j]; break }
    }
    // Only a FULL number gets a "+": short codes (99123) are their own chat id.
    if (!t && /^[0-9]{10,}$/.test(want)) want = "+" + want
    // Unknown to the current window: still open it, with the id as the name.
    panelLoader.item.openThread(t || { chat: want, handle: want, name: want })
    return true
  }

  /** An `sms:` link the user opened (sms-link.ts, through blip-sms.desktop).
   *  Off unless `sms_links=on`: this is the one IPC that shows ANY
   *  conversation without automation=on, and showing one reads it. It can do
   *  nothing else. No text comes in, nothing is sent, and the answer is the
   *  same whether or not the conversation exists.
   *  The launcher has already normalised the number: 3 to 6 digits is a short
   *  code, its own chat id; anything longer is a full international number
   *  that only lost its "+", which `qs ipc` would take for a flag. */
  function openSmsLink(number) {
    if (!root.smsLinks) return root.smsLinksOff
    var digits = String(number === undefined || number === null ? "" : number)
    if (!/^[0-9]{3,15}$/.test(digits)) return "not a phone number"
    if (!panelLoader.item) return "no panel"
    var chat = digits.length > 6 ? "+" + digits : digits
    var t = null
    for (var i = 0; i < threads.length; i++) {
      if (String(threads[i].chat) === chat) { t = threads[i]; break }
    }
    panelLoader.item.open()
    panelLoader.item.openThread(t || { chat: chat, handle: chat, name: chat })
    return "shown"
  }

  // Only the opt-in socket calls this; smslink itself remains number-only.
  function openSmsDraft(draft) {
    var chat = draft.digits.length > 6 ? "+" + draft.digits : draft.digits
    if ((root.draftCache[chat] || "") !== "") return "kept"
    // Prefer the matching visible app. A different popout is not its composer.
    var w = windowLoader.item
    if (w && root.windowVisible && w.inThread && String(w.active.chat) === chat) {
      if (!w.prefillSmsDraft(chat, draft.body)) return "kept"
      root.showApp()
      return "shown"
    }
    // Do not use openSmsLink: it commits a read before draft acceptance.
    var p = panelLoader.item
    if (!p) return "kept"
    var t = null
    for (var i = 0; i < threads.length; i++) {
      if (String(threads[i].chat) === chat) { t = threads[i]; break }
    }
    return p.openSmsDraft(t || { chat: chat, handle: chat, name: chat }, draft.body) ? "shown" : "kept"
  }

  /** Newest arriving link → the share sheet on whichever surface is open (opt-in: auto_share_links=on). */
  function shareArrivingLink(link) {
    if (!root.autoShareLinks || !link || !link.url) return
    // Every link of the message: the sheet steps through them.
    var urls = Array.isArray(link.urls) && link.urls.length > 0 ? link.urls.map(String) : [String(link.url)]
    var w = windowLoader.item
    if (w && root.windowVisible && typeof w.shareLink === "function") { w.shareLink(urls); return }
    var p = panelLoader.item
    if (p && p.opened === true && typeof p.shareLink === "function") p.shareLink(urls)
  }

  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    target.bar = root.bar
    target.anchorItem = button
    target.hostWidget = root
  }
  onBarChanged: injectPanel()

  Loader {
    id: panelLoader
    active: root.leader
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
  }

  // The app: a Messages-style FloatingWindow living in the same shell process,
  // sharing this widget's poller/push/read ledger (Tier 4, no daemon needed).
  // Quickshell never re-maps a FloatingWindow after it has been hidden once
  // (visible flips true, no client appears — found 2026-08-31 when SUPER+M
  // "did nothing"). So the window is RECREATED on every show and destroyed
  // on hide; it persists its own state to ~/.local/state/blip/window.json
  // and restores size + "was open" on creation.
  property bool windowWanted: true
  Loader {
    id: windowLoader
    active: root.leader && root.windowWanted // stays bound to root.leader across open/hide
    source: Qt.resolvedUrl("BlipWindow.qml")
    onLoaded: item.hostWidget = root
  }
  readonly property bool windowVisible: windowLoader.item ? windowLoader.item.visible === true : false
  function hideWindow() {
    if (!windowLoader.item) return
    windowLoader.item.visible = false  // writes visible:false to state
    root.windowWanted = false
  }
  function ensureWindow() {
    // An existing-but-hidden FloatingWindow is never re-mapped by Quickshell
    // (setting visible=true shows nothing). Recreate it instead — this also
    // covers a window the compositor closed (SUPER+M hide path).
    if (windowLoader.item && !windowLoader.item.visible) root.windowWanted = false
    if (!root.windowWanted) {
      root.windowWanted = true
      root.refresh(true, false)          // full list, like the panel
    }
    // A fresh BlipWindow honours window.json (which may say hidden) — this
    // call means SHOW, so make it so once its restore pass has run.
    Qt.callLater(function() { if (windowLoader.item) windowLoader.item.requestShow() })
  }
  /** Toggle the app window. Returns what it just DID, not what windowVisible
   *  says: ensureWindow() defers the actual `visible = true` to a callLater
   *  (a fresh BlipWindow has to run its restore pass first), so reading the
   *  property straight after showing still says hidden — IPC `window` reported
   *  "window hidden" on both paths and could never say it had shown one. */
  function toggleWindow() {
    if (root.windowVisible) { hideWindow(); return false }
    ensureWindow()
    return true
  }
  // Show AND focus: a window restored on another workspace is invisible to
  // the user, and a plain toggle would HIDE it ("SUPER+M doesn't load the
  // app"). Hyprland ≥0.56 dispatch takes Lua; classic focuswindow is rejected.
  function showApp() {
    // The popout gets out of the way first: the window is the same view,
    // larger. Here, once, so double-click, the ⇱ button and IPC `app` (a
    // SUPER+M bind) all agree — `app` used to leave the popout open.
    root.close()
    ensureWindow()
    if (!windowLoader.item) return
    // Fire-and-forget on purpose: a Process object silently ignores
    // `running = true` while it thinks a previous run is alive, which left
    // showApp() "succeeding" without ever focusing (SUPER+M "nothing at all").
    Quickshell.execDetached(["sh", "-c",
      'for i in 1 2 3 4 5 6 7 8; do a=$(hyprctl clients -j | jq -r \'.[] | select(.class == "org.quickshell" and (.title | test("^Blip( [(][0-9]+[)])?$"))) | .address\' | head -1); [ -n "$a" ] && break; sleep 0.15; done; ' +
      '[ -n "$a" ] && hyprctl dispatch "hl.dsp.focus({ window = \\"address:$a\\" })" >/dev/null'])
  }
  /** Either surface open → keep the deep (complete) thread list. */
  function anySurfaceOpen() {
    return (panelLoader.item && panelLoader.item.opened === true)
        || (windowLoader.item && windowLoader.item.visible === true)
  }

  // Single click = panel (opens immediately — no double-click lag); a second
  // click within the double-click window = close the panel and open the APP.
  Timer { id: dblClick; interval: 320 }
  function leftClick() {
    if (!root.leader) {
      // a follower bar: ask the leader (only it answers IPC)
      if (dblClick.running) { dblClick.stop(); Quickshell.execDetached(["qs", "-p", root.shellRoot, "ipc", "call", root.moduleName, "app"]); return }
      dblClick.restart()
      Quickshell.execDetached(["qs", "-p", root.shellRoot, "ipc", "call", root.moduleName, "toggleon", root.ownScreen ? String(root.ownScreen.name) : ""])
      return
    }
    if (dblClick.running) {
      dblClick.stop()
      root.showApp()
      return
    }
    dblClick.restart()
    root.toggle()
  }

  // ------------------------------------------------------------ collector
  // `deep` widens the fetch window for the panel; `markRead` clears the badge.
  // `readChat` clears one thread's blue dot — iMessage semantics: the dot
  // survives viewing the list and only goes when that conversation is opened.
  property var refreshQueue: []        // stateful requests are never overwritten
  // The complete conversation list (quiet chats, pins) only comes from a deep
  // run (`imsg chats`); a shallow poll returns the window's rows. Kept so a
  // shallow result can be overlaid rather than replacing the model.
  property var deepThreads: []
  function unreadChatCount(list) {
    var n = 0
    for (var i = 0; i < list.length; i++) {
      var folder = list[i].folder
      if (folder === "unknown" || folder === "spam") continue
      if ((Number(list[i].unread) || 0) > 0) n++
    }
    return n
  }
  function overlayThreads(deep, shallow) {
    var byChat = {}
    for (var i = 0; i < shallow.length; i++) byChat[String(shallow[i].chat)] = shallow[i]
    var out = []
    for (var j = 0; j < deep.length; j++) {
      var t = deep[j], c = String(t.chat)
      if (byChat[c] !== undefined) { out.push(byChat[c]); delete byChat[c]; continue }
      // Every unread conversation is inside the poll window (the ledger's
      // catch-up fetch guarantees it), so a row the poll did not return has
      // been read since the deep run.
      out.push(t.unread > 0 ? Object.assign({}, t, { unread: 0 }) : t)
    }
    for (var k in byChat) out.push(byChat[k])
    out.sort(root.compareThreads)   // mirrors collector.ts compareThreads
    return out
  }
  // The poll says which list each conversation is in. An older collector has no
  // map, and then nothing here changes. A shallow row replaces the deep one
  // whole, so this runs after that overlay: inbox ids lose a folder the window
  // had stamped, and a chat the deep list put in Spam stays there.
  function applyPollFolders(list, d) {
    if (!d.folders || typeof d.folders !== "object" || Array.isArray(d.folders)) return list
    var folders = d.folders
    var inboxSet = {}
    var inbox = Array.isArray(d.inbox) ? d.inbox : []
    for (var i = 0; i < inbox.length; i++) inboxSet[String(inbox[i])] = true
    return list.map(function(t) {
      var id = String(t.chat || "")
      var folder = folders[id]
      if (folder === "unknown" || folder === "spam")
        return t.folder === folder ? t : Object.assign({}, t, { folder: folder })
      if (!inboxSet[id] || !t.folder) return t
      var copy = Object.assign({}, t)
      delete copy.folder
      return copy
    })
  }
  // Conversations just marked known or not spam, each with the list it left, until the run that told the Mac has answered. A poll already
  // on its way still has them on that list and must not put them back for a moment; that
  // run's own answer is the Mac's, so a refusal puts them back for good.
  property var markedKnown: ({})
  property string actingKnown: ""     // the one the run in flight is about
  function outOfList(list) {
    return list.map(function(t) {
      if (!t.folder || t.folder !== root.markedKnown[String(t.chat)]) return t
      var copy = Object.assign({}, t)
      delete copy.folder
      return copy
    })
  }
  function settleKnown() {
    if (actingKnown === "") return
    var m = Object.assign({}, markedKnown)
    delete m[actingKnown]
    markedKnown = m
    actingKnown = ""
  }
  function compareThreads(a, b) {
    var ap = a.pinned === true, bp = b.pinned === true
    if (ap !== bp) return ap ? -1 : 1
    if (ap && bp) {
      var ao = a.pin_order, bo = b.pin_order
      var an = ao === null || ao === undefined, bn = bo === null || bo === undefined
      if (!an && !bn && ao !== bo) return ao - bo
      if (!an && bn) return -1
      if (an && !bn) return 1
    }
    var at = String(a.last_ts || ""), bt = String(b.last_ts || "")
    return at < bt ? 1 : at > bt ? -1 : 0
  }
  property bool collectorReserved: false // a queued run owns the next event-loop turn

  function refresh(deep, markRead, readChat, seen, unreadChat, act, actTarget) {
    var req = { deep: deep === true, markRead: markRead === true,
                readChat: String(readChat || ""), seen: String(seen || ""),
                unreadChat: String(unreadChat || ""),
                act: String(act || ""), actTarget: String(actTarget || "") }
    if (collector.running || collectorReserved) { enqueueRefresh(req); return }
    runRefresh(req)
  }
  function enqueueRefresh(req) {
    refreshQueue = ReadSync.enqueueRefresh(refreshQueue, req)
  }
  function runRefresh(req) {
    var args = ["bun", collectorPath]
    if (req.deep) args.push("--deep")
    if (steady()) args.push("--late")
    if (req.markRead) args.push("--mark-read")
    if (req.unreadChat) args.push("--mark-unread", req.unreadChat)
    if (req.act) { args.push("--act", req.act); if (req.actTarget) args.push("--target", req.actTarget) }
    if (req.readChat !== "" && req.readChat !== req.unreadChat) {
      args.push("--read", req.readChat)
      if (req.seen !== "") args.push("--seen", req.seen)
    }
    actingKnown = req.act === "known" || req.act === "notspam" ? req.actTarget : ""
    collector.command = args
    collector.running = true
  }
  // ---------------------------------------------------- read consistency
  //
  // Read state truly lives in state.json and moves via collector runs — but
  // a round-trip takes ~1s, and a poll already IN FLIGHT when the user opens
  // a thread can land after it and resurrect the dot (double-flash). So a
  // read is applied OPTIMISTICALLY to the local model, and remembered in
  // localReads[chat] = the thread's last_ts at read time. Every collector
  // result is then filtered: a chat read locally stays unread=0 unless a
  // genuinely NEWER inbound message exists. Entries expire once persisted
  // state has caught up (or after 60s, whichever first).
  property var localReads: ({})
  property var localUnreads: ({})

  function noteLocalRead(chat, lastTs) {
    var m = Object.assign({}, localReads)
    m[String(chat)] = { ts: String(lastTs || ""), at: Date.now() }
    localReads = m
    var u = Object.assign({}, localUnreads)
    if (u[String(chat)]) { delete u[String(chat)]; localUnreads = u }
  }

  function noteLocalUnread(chat) {
    var u = Object.assign({}, localUnreads)
    u[String(chat)] = { at: Date.now() }
    localUnreads = u
    var m = Object.assign({}, localReads)
    if (m[String(chat)]) { delete m[String(chat)]; localReads = m }
  }

  function applyLocalReads(list) {
    var now = Date.now()
    var m = Object.assign({}, localReads)
    var u = Object.assign({}, localUnreads)
    var lb = Object.assign({}, root.localBlocks || {})
    var dirty = false
    var lbDirty = false
    for (var bk in lb) {
      if (now - lb[bk] > 60000) { delete lb[bk]; lbDirty = true }
    }
    if (lbDirty) root.localBlocks = lb
    var filtered = list.filter(function(t) {
      var id = String(t.chat || "")
      var h = String(t.handle || "")
      return !lb[id] && !(h !== "" && lb[h])
    })
    var out = filtered.map(function(t) {
      var id = String(t.chat)
      var forced = u[id]
      if (forced) {
        if (now - forced.at > 60000) { delete u[id]; dirty = true }
        else if (Number(t.unread) > 0) { delete u[id]; dirty = true; return t }
        else return Object.assign({}, t, { unread: 1 })
      }
      var r = m[id]
      if (!r) return t
      // persistence caught up (or nothing left) — retire the entry so stale
      // suppression rules can't linger for the TTL (Codex #5)
      if (t.unread === 0) { delete m[String(t.chat)]; dirty = true; return t }
      if (now - r.at > 60000) { delete m[String(t.chat)]; dirty = true; return t }
      // ANY activity newer than what was read means the collector's count is
      // fresher than this suppression — trust it (direction-free: a
      // read→inbound→outbound sequence must not hide the inbound, Codex #2)
      if (String(t.last_ts) > r.ts) return t
      return Object.assign({}, t, { unread: 0 })
    })
    if (dirty) { localReads = m; localUnreads = u }
    return out
  }

  /** `seen` = the newest ts the surface actually rendered. Without it the
   *  mark went through the sidebar's last_ts, which can be a message that
   *  arrived after the snapshot the user is looking at (Astra A#3). */
  function markThreadRead(chat, seen, act) {
    var c = String(chat)
    var lastTs = seen ? String(seen) : ""
    var list = threads.map(function(t) {
      if (String(t.chat) !== c) return t
      if (lastTs === "") lastTs = String(t.last_ts || "")
      return t.unread > 0 ? Object.assign({}, t, { unread: 0 }) : t
    })
    noteLocalRead(c, lastTs)
    threads = list
    unread = unreadChatCount(list)
    refresh(true, false, c, lastTs, "", act || "", act ? c : "")
  }

  function markThreadUnread(chat) {
    var c = String(chat)
    var list = threads.map(function(t) {
      if (String(t.chat) !== c) return t
      return Number(t.unread) > 0 ? t : Object.assign({}, t, { unread: 1 })
    })
    noteLocalUnread(c)
    threads = list
    unread = unreadChatCount(list)
    refresh(true, false, "", "", c)
  }

  // ---- a group's name (rename-group.ts). Here and not in the view: it takes about ten seconds
  // on the Mac, and the popout may be closed and rebuilt before it has answered.
  property bool renameBusy: false
  property string renameTarget: ""
  signal groupRenamed(string chat, string name, string problem)
  function renameGroup(chat, name) {
    if (renameBusy || renameProc.running) return false
    renameBusy = true
    renameTarget = String(chat)
    renameProc.reply = ""
    renameProc.stdinEnabled = true
    renameProc.running = true
    renameProc.write(JSON.stringify({ chat: renameTarget, name: String(name) }))
    renameProc.stdinEnabled = false
    return true
  }
  /** What a rename changes in a row. With no name a group goes by its members, as the collector will say too. */
  function renamed(t, name) {
    if (name !== "") return { name: name, named: true }
    var people = (t.participants || []).map(function(p) { return String(p.name || p.handle || "") }).filter(function(n) { return n !== "" })
    return { name: people.length > 1 ? people.slice(0, -1).join(", ") + " & " + people[people.length - 1] : people[0] || String(t.name || ""), named: false }
  }
  function finishRename() {
    if (!renameBusy) return
    var r = null
    try { r = JSON.parse(renameProc.reply) } catch (e) {}
    var done = r !== null && r.ok === true
    var name = done ? String(r.name || "") : ""
    renameBusy = false
    if (done) threads = threads.map(function(t) {
      return String(t.chat) === renameTarget ? Object.assign({}, t, renamed(t, name)) : t
    })
    groupRenamed(renameTarget, name, done ? "" : String((r && r.error) || "the rename did not finish"))
    if (done) refresh(true)
  }
  Process {
    id: renameProc
    command: ["bun", root.renameGroupScript]
    property string reply: ""
    // The exit and the end of its output come in either order: the answer is read when both have.
    property bool heard: false
    stdout: StdioCollector { onStreamFinished: { renameProc.reply = text; renameProc.heard = true; if (!renameProc.running) Qt.callLater(root.finishRename) } }
    onRunningChanged: {
      if (running) { heard = false; renameUnheard.stop() }
      else if (heard) Qt.callLater(root.finishRename)
      else renameUnheard.restart()
    }
  }
  Timer { id: renameUnheard; interval: 1000; onTriggered: root.finishRename() }   // it never started, so it said nothing

  function conversationAct(kind, chat) {
    var c = String(chat)
    var k = String(kind)
    if (k === "pin" || k === "unpin") {
      var nextOrder = 0
      threads.forEach(function(t) { if (t.pinned && t.pin_order != null && t.pin_order >= nextOrder) nextOrder = Number(t.pin_order) + 1 })
      threads = threads.map(function(t) {
        if (String(t.chat) !== c) return t
        return Object.assign({}, t, { pinned: k === "pin", pin_order: k === "pin" ? nextOrder : null })
      }).sort(root.compareThreads)
    } else if (k === "mute" || k === "unmute") {
      threads = threads.map(function(t) {
        if (String(t.chat) !== c) return t
        return Object.assign({}, t, { muted: k === "mute" })
      })
    } else if (k === "known" || k === "notspam") {
      var m = Object.assign({}, markedKnown)
      m[c] = k === "known" ? "unknown" : "spam"
      markedKnown = m
      threads = outOfList(threads)
      unread = unreadChatCount(threads)
    }
    refresh(true, false, "", "", "", k, c)
  }

  function markAllRead() {
    localUnreads = ({})
    for (var i = 0; i < threads.length; i++)
      noteLocalRead(String(threads[i].chat), String(threads[i].last_ts || ""))
    threads = threads.map(function(t) {
      return t.unread > 0 ? Object.assign({}, t, { unread: 0 }) : t
    })
    unread = 0
    // deep when a surface shows the full list: a shallow result would replace
    // it with the 150-row window's chats (war room #17)
    refresh(anySurfaceOpen(), true)
  }

  /** The open conversation's chat, "" when the panel is closed or listing —
   *  refreshes carry it so a message arriving in the thread the user is
   *  LOOKING AT is counted read in the same collector run, not flashed
   *  unread and cleared a round-trip later. */
  /** The surface currently showing a conversation: the popout wins when open
   *  (it is in front), else the window when visible, else none. Both hosts
   *  expose the same proxies (inThread/active/loading/activeLastTs). */
  function readingSurface() {
    var p = panelLoader.item
    if (p && p.opened === true && p.inThread === true) return p
    var w = windowLoader.item
    // the window must be FOCUSED to count as being read (war room #25), and
    // a thread merely peeked from the sidebar cursor is not being read either
    if (w && w.visible === true && w.focused === true && w.inThread === true && w.peeking !== true) return w
    return null
  }
  function activeReadChat() {
    var s = readingSurface()
    // a still-LOADING conversation is not yet read (Codex #4), and neither is
    // one whose load FAILED — nothing was seen (Astra A#2) — or showed no message:
    // without a seenTs the collector marks it read through now
    return (s && s.loading !== true && s.rendered === true && activeSeenTs() !== "") ? String(s.active.chat) : ""
  }
  function activeSeenTs() {
    var s = readingSurface()
    // the newest ts that RENDERED, not the sidebar's (Astra A#3)
    return s ? String(s.seenTs || "") : ""
  }

  Process {
    id: collector
    property double began: 0
    property bool synced: false
    onStarted: { began = Date.now(); synced = false }
    command: ["bun", root.collectorPath]
    // A Process that FAILS TO START (bun not on the shell's PATH) emits only
    // runningChanged — no exited, no stream end — and the icon would say
    // "Mac unreachable" forever (war room #18). Detect the missing exit.
    property bool sawExit: false
    onRunningChanged: {
      if (running) { sawExit = false; return }
      Qt.callLater(function() {
        if (!collector.sawExit && !collector.running) {
          root.online = false; root.healthy = false; root.readSync = null
          root.lastError = "cannot start `bun` — it may be installed but missing from the PATH the bar sees (the graphical session does not read your shell rc); link it into ~/.local/bin and restart the shell"
        }
      })
    }
    stdout: StdioCollector {
      onStreamFinished: {
        // A garbled run keeps the last good thread list rather than flashing
        // the bar empty — same discipline as larry.status's session collector.
        try {
          var d = JSON.parse(text.trim())
          var wasReady = root.online && root.healthy
          root.online = d.online === true
          root.lastError = String(d.error || "")
          if (!wasReady && d.online === true && d.ok === true && root.leader && root.bridgeConfLoaded) {
            if (!root.watchAlive && !watchProc.running && watchRestart.running) {
              watchRestart.stop()
              root.watchFails = 0
              watchProc.running = Qt.binding(function() { return root.leader && root.bridgeConfLoaded })
            }
            if (root.typing && !root.typingAlive && !typingProc.running && typingRestart.running) {
              typingRestart.stop()
              root.typingFails = 0
              typingProc.running = Qt.binding(function() { return root.leader && root.bridgeConfLoaded && root.typing })
            }
          }
          root.readSync = (d.ok === true && d.readSync && typeof d.readSync === "object"
            && Number.isInteger(Number(d.readSync.pending)) && Number(d.readSync.pending) > 0
            && (d.readSync.reason === "locked" || d.readSync.reason === "pending")
            && typeof d.readSync.label === "string" && d.readSync.label !== "")
            ? {
                pending: Number(d.readSync.pending),
                reason: String(d.readSync.reason),
                label: String(d.readSync.label),
                detail: String(d.readSync.detail || "")
              }
            : null
          root.lastRun = String(d.ts || "")
          if (typeof d.readPush === "string") root.readPush = d.readPush
          root.macUnread = (d.ok === true && Number.isInteger(d.macUnread) && d.macUnread >= 0) ? d.macUnread : -1
          root.noteScreening(d)
          if (d.macSession === "ok" || d.macSession === "signed-out" || d.macSession === "unknown") root.macSession = d.macSession
          root.notePoll(d.ok === true && d.online === true && d.macSession !== "signed-out")
          if (d.ok === true) {
            // Filter through the optimistic-read ledger: a poll that was
            // already in flight when the user opened a thread must not
            // resurrect its dot for one round-trip (the double-flash).
            var list = Array.isArray(d.threads) ? d.threads : []
            // A shallow poll carries only the message window's rows. Overlay
            // it on the last complete list so the panel never opens onto a
            // dozen rows that grow (and re-pin) a deep run later.
            if (d.deep !== true && root.deepThreads.length > 0) list = root.overlayThreads(root.deepThreads, list)
            root.settleKnown()
            list = root.outOfList(root.applyPollFolders(list, d))
            if (d.deep === true) root.deepThreads = list
            if (d.unreadCounts || d.unreadOldest) list = list.map(function(t) {
              var chat = String(t.chat)
              return Object.assign({}, t, {
                unread: d.unreadCounts ? Number(d.unreadCounts[chat]) || 0 : t.unread,
                unreadOldest: (d.unreadOldest || {})[chat] || ""
              })
            })
            list = root.applyLocalReads(list)
            // Reassigning `threads` rebuilds the panel's list Repeater and
            // resets its scroll — with push, that was every few seconds.
            // Skip the assignment when nothing actually changed.
            var j = JSON.stringify(list)
            if (j !== root.threadsJson) {
              root.threads = list
            }
            root.unread = root.unreadChatCount(root.threads)
            root.healthy = d.persisted !== false && root.lastError === ""
            collector.synced = d.ok === true && d.online === true && d.persisted !== false
            root.clearTypingOnInbound(list)
            // A security code that just arrived: hold the newest, toast it. Before the others: they show one at a
            // time, and a code is waited for.
            if (Array.isArray(d.codes) && d.codes.length > 0) root.noteCode(d.codes[d.codes.length - 1])
            // A code gets a single notification with the copy action. The message is what they are paired by: another
            // one from the same sender in the same second keeps its own.
            var codeKeys = {}
            if (Array.isArray(d.codes)) d.codes.forEach(function(c) { codeKeys[String(c.key)] = true })
            if (Array.isArray(d.toast)) root.fireToasts(d.toast.filter(function(t) { return !codeKeys["code:" + String(t.key)] }))
            // A link that just arrived opens the share sheet only when opted in
            // (`auto_share_links=on`), and only onto a surface that is ALREADY
            // open: Omarchy runs focus_on_activate=false and Blip never steals
            // focus. Manual Share Link (link menu, Space / o) always works.
            if (root.autoShareLinks && Array.isArray(d.links) && d.links.length > 0) root.shareArrivingLink(d.links[d.links.length - 1])
            // A send of YOURS that died, or has yet to arrive after an hour — not allowlist-gated, interrupts once.
            if (Array.isArray(d.failures) && d.failures.length > 0)
              root.fireToasts(d.failures.map(function(f) {
                return { chat: f.chat, name: (f.late ? "Not delivered yet to " : "⚠ Not delivered to ") + f.name,
                         late: f.late, failureCode: f.failureCode, stay: f.stay, ts: f.ts, key: f.key }
              }))
          } else {
            root.healthy = false
            if (!root.online) root.unread = 0     // offline: no honest count to show
          }
        } catch (e) {
          root.healthy = false
          root.readSync = null
          root.lastError = "collector produced unparseable output"
        }
      }
    }
    onExited: function(code, status) {
      collector.sawExit = true
      root.settleKnown()       // also a run that said nothing at all
      root.syncSample = Inbox.syncSample(root.syncSample, collector.began, Date.now(), code === 0 && collector.synced)
      if (code !== 0) root.healthy = false
      if (root.refreshQueue.length > 0) {
        var q = root.refreshQueue.slice()
        var next = q.shift()
        root.refreshQueue = q
        root.collectorReserved = true
        Qt.callLater(function() {
          root.collectorReserved = false
          root.runRefresh(next)
        })
      }
    }
  }

  Timer {
    // With the push watcher connected this is only a safety net; without it
    // (Mac down, watcher restarting) it is the old 6 s poll.
    // offline: back off to 30 s — a Mac that is off for the night must not
    // eat a bun + ssh probe every 6 s (war room #19); "ready" restores 6 s
    // 60 s while the watcher is alive: the watcher pushes arrivals, so this
    // poll is only a safety net. #120 cut it to 10 s, six times the ssh cost.
    interval: root.watchAlive ? 60000 : (root.online ? 6000 : 30000)
    running: root.leader
    repeat: true
    triggeredOnStart: true
    // While the panel is open keep the wide window, or the list would shrink
    // from 40 threads to 14 on the next tick. Until ONE deep run has landed
    // (startup, or after a garbled one) go deep regardless, so the first
    // open finds the complete, pinned list already in memory.
    onTriggered: root.refresh(root.anySurfaceOpen() || root.deepThreads.length === 0, false,
                              root.activeReadChat(), root.activeSeenTs())
  }

  // ------------------------------------------------- the accelerator channel
  // blip-bridged holds `imsg serve` channels open to the Mac, so a query costs
  // the query instead of ~90 ms of ssh + two Python starts + opening a 218 MB
  // chat.db. Measured end to end: opening a conversation 223 → 103 ms, a poll
  // 160 → 38 ms. It rides here for the same reason the watcher does — the
  // shell is the process that outlives every one-shot script, which is why
  // Blip needs no daemon of its own — and only on the LEADER bar, or every
  // monitor would hold its own pair of Mac processes.
  //
  // Nothing depends on it: collector.ts and thread.ts fall back to the plain
  // one-shot ssh path whenever the socket is missing or a frame does not
  // parse, so a failure here costs speed and nothing else.
  Process {
    id: bridgeProc
    command: [root.binDir + "/blip-bridged"]
    // After bridge.conf is read, like the watcher: bin_dir= moves the daemon too.
    running: root.leader && root.bridgeConfLoaded
    onExited: bridgeRestart.restart()
  }
  Timer {
    id: bridgeRestart
    // It exits on its own when idle; the poller keeps it busy in practice, so
    // this is mostly the crash path. Slow enough not to spin if the binary is
    // missing entirely (a setup that never installed it).
    interval: 30000
    // Restore the BINDING, never a bare `true` (see watchRestart): a plain
    // assignment replaces `running: leader && bridgeConfLoaded` for the life of
    // the process, so a daemon restarted after a crash outlived losing leadership.
    onTriggered: bridgeProc.running = Qt.binding(function() { return root.leader && root.bridgeConfLoaded })
  }

  // ------------------------------------------------- real-time push
  // `imsg watch` blocks on the Mac and emits one line per chat.db change — an
  // INVALIDATION, no content (BlueFerry's design: session-visible push
  // channels carry "something changed", clients fetch privately). Each ping
  // debounces into the normal refresh, so a burst of messages costs one
  // fetch. This one call gets its OWN ssh connection and the shim execs it, so
  // ssh IS this Process: stopping it stops the connection owner and the Mac's
  // watcher goes with it. Multiplexing it (the old way) leaked one watcher per
  // restart — a mux is a process nothing here tracks, and it keeps the channel
  // open, so a watcher blocked by design on the Mac was immortal. If the
  // session dies (sleep, network), a timer restarts it and the 6 s poll
  // resumes in the meantime.
  property bool watchAlive: false
  property int watchFails: 0
  Process {
    id: watchProc
    command: [root.binDir + "/imsg", "watch"]
    running: root.leader && root.bridgeConfLoaded
    // arm liveness at START: a watcher that hangs before "ready" was never
    // killed or restarted (war room #20)
    onStarted: watchLiveness.restart()
    stdout: SplitParser {
      onRead: function(line) {
        var l = String(line).trim()
        watchLiveness.restart()          // any line proves the channel is real
        if (l === "ready") { root.watchAlive = true; root.watchFails = 0; return }
        if (l === "hb") return           // heartbeat only — no refresh
        pingDebounce.restart()
      }
    }
    onExited: {
      root.watchAlive = false
      watchLiveness.stop()
      root.watchFails = Math.min(root.watchFails + 1, 5)
      watchRestart.restart()
    }
  }
  // The server heartbeats every ~30 s; 90 s of total silence means a
  // half-open ssh channel — kill it so the restart path (and the fast poll)
  // takes over instead of trusting a dead pipe forever.
  Timer {
    id: watchLiveness
    interval: 90000
    onTriggered: { watchProc.running = false }
  }
  Timer {
    id: pingDebounce
    // 60 ms, not 250: this delay is paid on EVERY received message and on
    // every send (Messages writing the row is itself a chat.db change, so the
    // ping is what resolves the "Sending…" bubble). A burst still costs one
    // fetch — messages in a burst land milliseconds apart, far inside 60 ms —
    // but a single message no longer waits a quarter second before anything
    // starts. Measured: the fetch it triggers is ~116 ms, so the debounce was
    // more than twice the cost of the work it was coalescing.
    interval: 60
    onTriggered: {
      var panel = panelLoader.item
      // Carrying the open thread's chat means a message landing in the
      // conversation the user is READING is counted read in this same run —
      // no badge flash, no second round-trip.
      root.refresh(root.anySurfaceOpen(), false, root.activeReadChat(), root.activeSeenTs())
      // Reload the OPEN conversation in parallel — waiting for the collector
      // and then reloading serially added a visible second of latency.
      // Both surfaces: each gates itself on its own surfaceOpen.
      if (panel && panel.opened === true && typeof panel.pushReload === "function")
        panel.pushReload()
      var w = windowLoader.item
      if (w && w.visible === true && typeof w.pushReload === "function")
        w.pushReload()
    }
  }
  Timer {
    id: watchRestart
    // Exponential backoff on consecutive failures (8s → 128s cap): a Mac
    // that is off for the night must not eat an ssh probe every 8 seconds.
    // Any successful "ready" resets the ladder.
    interval: 8000 * Math.pow(2, root.watchFails)
    // Restore the BINDING, never a bare `true`: a plain assignment replaces
    // `running: root.leader` for the life of the process, so a follower whose
    // watcher was correctly killed by the leader gate restarted itself one
    // backoff later and then watched, refreshed and toasted forever — one
    // duplicate desktop notification per extra screen.
    onTriggered: watchProc.running = Qt.binding(function() { return root.leader && root.bridgeConfLoaded })
  }

  // Incoming typing indicator stream (`typing=on` in bridge.conf). Runs with
  // its own non-muxed ssh connection (like watchProc), so stopping it kills
  // imsg-typing and its child `log stream` cleanly on the Mac.
  Process {
    id: typingProc
    command: [root.binDir + "/imsg-typing"]
    running: root.leader && root.bridgeConfLoaded && root.typing
    onStarted: typingLiveness.restart()
    stdout: SplitParser {
      onRead: function(line) {
        var ev = TypingState.parseTypingLine(line)
        if (!ev) return
        typingLiveness.restart()
        if (ev.type === "ready") { root.typingAlive = true; root.typingFails = 0; return }
        if (ev.type === "hb") return
        if (ev.type === "typing") {
          var nextState = TypingState.applyTypingEvent(root.typingState, ev, Date.now())
          root.typingState = nextState
          root.recordTypingBaseline(nextState)
        }
      }
    }
    onExited: {
      root.typingAlive = false
      typingLiveness.stop()
      root.typingState = ({})
      if (root.leader && root.bridgeConfLoaded && root.typing) {
        root.typingFails = Math.min(root.typingFails + 1, 5)
        typingRestart.restart()
      } else {
        typingProc.running = Qt.binding(function() { return root.leader && root.bridgeConfLoaded && root.typing })
      }
    }
  }
  Timer {
    id: typingLiveness
    interval: 90000
    onTriggered: { typingProc.running = false }
  }
  Timer {
    id: typingRestart
    interval: 8000 * Math.pow(2, root.typingFails)
    onTriggered: typingProc.running = Qt.binding(function() { return root.leader && root.bridgeConfLoaded && root.typing })
  }
  Timer {
    id: typingPrune
    interval: 2000
    repeat: true
    running: TypingState.hasAnyTyping(root.typingState, Date.now())
    onTriggered: {
      var pruned = TypingState.pruneExpiredTyping(root.typingState, Date.now())
      if (pruned !== root.typingState) root.typingState = pruned
    }
  }

  // ------------------------------------------------------------ toasts
  // One notify-send per allowlisted inbound message. The collector has already
  // applied the allowlist and the dedupe ring, so anything arriving here is
  // meant to interrupt. Reuses the no-focus-steal notification behaviour.
  // With --wait + actions, clicking the toast (default) or its Reply button
  // opens the panel ON that conversation, compose focused — the daemon
  // advertises the "actions" capability (verified via GetCapabilities).
  Process {
    id: notifyProc
    stdout: StdioCollector {
      onStreamFinished: {
        var action = text.trim()
        if (action === "default" && notifyProc.toastCode !== "") { root.copyCode(notifyProc.toastCode); return }
        // Bare digits: show() refuses a leading "+" (qs ipc takes it as a flag)
        // and adds it back itself. Opening the panel is the floor when it declines.
        if ((action === "default" || action === "reply") && notifyProc.toastChat !== "")
          if (!root.show(notifyProc.toastChat.replace(/^\+/, ""))) root.open()
      }
    }
    property string said: ""         // the helper's stdin, never argv
    property var unsaid: null        // the same toast with a fixed label, for a desktop the helper cannot reach
    onStarted: if (said !== "") { write(said); said = ""; stdinEnabled = false }
    property string toastChat: ""
    property string toastCode: ""    // set for a code toast: click = copy, not open
    property double toastCodeAt: 0   // when that code was toasted — expiry applies here too (Astra A#9)
  }
  property var toastQueue: []

  function fireToasts(list) {
    if (!list || list.length === 0) return
    var q = toastQueue.slice()
    for (var i = 0; i < list.length; i++) q.push(list[i])
    // A hung notify-send must not grow the queue forever (Codex finding #14):
    // keep the newest 20 and drop the backlog — the badge still counts them.
    if (q.length > 20) q = q.slice(q.length - 20)
    toastQueue = q
    drainToasts()
  }
  function drainToasts() {
    if (notifyProc.running || toastAvatar.job || toastQueue.length === 0) return
    var q = toastQueue.slice()
    // A code toast that waited out its five minutes in the queue is stale: the
    // code it would offer has expired (Astra A#9).
    while (q.length > 0 && q[0].code && Date.now() - Number(q[0].at || 0) > 300000) q.shift()
    if (q.length === 0) { toastQueue = q; return }
    var t = q.shift()
    toastQueue = q
    toastAvatar.draw(String(t.face || t.chat || ""), String(t.name || ""), root.threads,
                     function(picture) { root.showToast(t, picture) })
  }
  ToastAvatar {
    id: toastAvatar
    host: root
    script: root.collectorPath.replace(/collector\.ts$/, "avatar.ts")
    folder: (Quickshell.env("XDG_CACHE_HOME") || root.home + "/.cache") + "/blip/avatars"
    foreground: Commons.Color.foreground
    fontFamily: blipAppearance.fontFamily
  }
  function showToast(t, picture) {
    notifyProc.toastChat = String(t.chat || "")
    notifyProc.toastCode = String(t.code || "")
    notifyProc.toastCodeAt = Number(t.at || 0)
    // Never pass a preview from an older collector to notify-send.
    // Its argv is public and displayed notifications can be saved to disk.
    var body = notifyProc.toastCode !== "" ? "Click to copy"
             : t.failureCode === 22 ? "Not on iMessage"
             : Number.isSafeInteger(t.failureCode) ? "Messages error " + t.failureCode
             : t.refused === true ? "Open the conversation to see why"
             : t.late === true ? "Sent over an hour ago"
             : t.group ? "New message from " + String(t.name || t.chat || "iMessage") : "New message"
    var title = String(t.group || t.name || t.chat || "iMessage")
    // Where this toast came from, in a form that outlives it.
    //
    // --action=default lives inside this notify-send process and dies with it
    // after eight seconds, so an old row in the notification center could
    // never reach Blip. Omarchy also reads a hint, `omarchy-exec-argv`, which
    // it persists with the notification, and that is the supported way for a
    // restored notification to stay clickable. The value is built here and
    // never contains anything a sender chose: the chat id is a handle Blip
    // already resolved, it travels as its own argv element rather than inside
    // a shell string, and a leading "+" is dropped because `qs ipc call` would
    // read it as a flag (show() matches the bare digits as an alias).
    var reopen = []
    var chatArg = notifyProc.toastChat.replace(/^\+/, "")
    if (notifyProc.toastCode !== "")
      // popup only: the daemon must not write the code into its on-disk
      // history (~/.local/state/omarchy/notifications/history). It expires
      // from memory in five minutes; there is nothing to restore.
      reopen = ["--hint=boolean:transient:true"]
    else if (chatArg !== "" && /^[A-Za-z0-9._@:;$-]{1,256}$/.test(chatArg))
      reopen = ["--hint=string:omarchy-exec-argv:" + JSON.stringify(
        ["qs", "-p", root.shellRoot, "ipc", "call",
         root.moduleName, "notified", chatArg])]
    var again = notifyProc.toastCode === "" && reopen.length > 0 ? reopen[0].replace("--hint=string:omarchy-exec-argv:", "") : ""
    if (reopen.length > 0 && notifyProc.toastCode === "") root.rememberToasted(chatArg)

    // notify_stay: the card waits for the user, so nothing may wait for the card. This queue sends one at a
    // time and would stop behind it. The sender leaves at once, and the click runs the hint above. A toast
    // without that way back (a code) keeps the ordinary eight seconds.
    var stay = t.stay === true && again !== ""

    // notify_preview: what the message says, on stdin, to a helper. It asks for it not to be kept unless
    // the file says keep; a kept one gets the way back too, as the fixed label has.
    var said = notifyProc.toastCode === "" && t.failureCode === undefined ? String(t.preview || "") : ""
    notifyProc.said = said === "" ? "" : JSON.stringify(
      { title: title, body: (t.group ? String(t.name || t.chat || "") + ": " : "") + said, picture: picture,
        keep: t.keep === true, stay: stay, open: t.keep === true || stay ? again : "" })
    notifyProc.unsaid = said === "" ? null : Object.assign({}, t, { preview: "" })
    notifyProc.stdinEnabled = said !== ""
    notifyProc.command = said !== "" ? ["/usr/bin/python3", "-I", root.collectorPath.replace(/collector\.ts$/, "notify-preview.py")] : [
      "notify-send",
      "--app-name=Blip",
      "--icon=mail-message-new",
      "--expire-time=8000",
      // --wait blocks until the toast closes and prints the chosen action.
      // Only `default` (clicking the card): the Omarchy notification daemon
      // renders no action BUTTONS and only ever invokes default — an
      // advertised Reply button would be a lie (Codex, read the daemon).
      // One that stays has neither: its click is the hint above.
    ].concat(stay ? ["--hint=boolean:omarchy-sticky:true"]
      : ["--wait", notifyProc.toastCode !== "" ? "--action=default=Copy" : "--action=default=Open"]).concat(reopen).concat(picture === "" ? [] : ["--hint=string:image-path:" + picture]).concat([
      "--",                                   // a name starting with "-" is data
      title,
      body
    ])
    notifyProc.running = true
    // The daemon PAUSES expiry while the pointer hovers a toast, and --wait
    // waits for closure — a toast parked under a stationary cursor must not
    // dam the whole serial queue (Codex, 1.2.0). 45 s is watchdog, not UX.
    toastWatchdog.restart()
  }
  // Chats this session has toasted, newest last. `notified` (the toast's
  // click) opens only these, or a chat that is still unread, so the ungated
  // door cannot open an arbitrary conversation for another local process.
  // Memory only: after a shell restart an old row opens its chat while it is
  // still unread, and the list otherwise.
  property var toastedChats: []
  function rememberToasted(chat) {
    var l = toastedChats.filter(function(c) { return c !== chat })
    l.push(chat)
    if (l.length > 64) l = l.slice(l.length - 64)
    toastedChats = l
  }
  /** A notification was clicked. Never refused for automation=off: before
   *  this the click ran the gated `goto`, which refused, and the toast
   *  closed having done nothing. The answer is always "opened": two
   *  answers would tell another local process whether a chat id is unread
   *  or was just toasted (Fred, #136). */
  function openNotified(chat) {
    var want = String(chat || "").replace(/^\+/, "")
    var ok = want !== "" && toastedChats.indexOf(want) >= 0
    for (var i = 0; !ok && want !== "" && i < threads.length; i++) {
      var c = String(threads[i].chat).replace(/^\+/, "")
      if (c === want && threads[i].unread > 0) ok = true
    }
    if (!(ok && show(want))) open()
    return "opened"
  }
  Timer {
    id: toastWatchdog
    interval: 45000
    onTriggered: if (notifyProc.running) notifyProc.running = false
  }
  Connections {
    target: notifyProc
    function onExited(code, status) {
      toastWatchdog.stop()
      notifyProc.said = ""
      var again = code !== 0 ? notifyProc.unsaid : null
      notifyProc.unsaid = null
      if (again) root.toastQueue = [again].concat(root.toastQueue)
      Qt.callLater(root.drainToasts)
    }
  }

  // Extension-free prompts use Blip's existing code event stream. When on,
  // only the private autofill helper owns a pending code; the legacy toast,
  // clipboard and typecode paths do not receive it.
  property bool otpAutofill: false
  OtpAutofill { id: otp; enabled: root.leader && root.otpAutofill; appearance: root.appearance }
  onOtpAutofillChanged: if (otpAutofill) {
    root.pendingCode = null
    codeExpiry.stop()
    root.toastQueue = root.toastQueue.filter(function(t) { return !t.code })
    notifyProc.toastCode = ""
  }

  // ------------------------------------------------------ security codes
  // macOS reads a 2FA code out of an SMS and offers it to the browser. Blip's
  // version: the collector spots the code, the widget holds it IN MEMORY for
  // five minutes (never state.json — it is message text), toasts it, and on
  // request copies it (click the toast, or `copycode`) or types it into
  // whatever has keyboard focus (`typecode`, bound to a hotkey). The code
  // reaches wl-copy through stdin, and the
  // focused window as key events over Hyprland's socket — never argv, where
  // any process could read it from /proc.
  //
  // NOT wtype. A virtual keyboard's key presses are merged with the physical
  // keyboard's modifier state, so the digits typed while the user's fingers
  // are still on Super+Shift became Super+Shift+<digit> — workspace binds.
  // `send_key_state` (what Omarchy's universal paste uses) hands the key
  // straight to the focused window without consulting binds.
  property var pendingCode: null         // {code, name, ts} or null
  Timer {
    id: codeExpiry
    interval: 300000
    onTriggered: root.pendingCode = null
  }
  function noteCode(c) {
    if (root.otpAutofill) { otp.receive(c); return }
    if (!c || !c.code) return
    pendingCode = { code: String(c.code), name: String(c.name || c.chat || ""), ts: String(c.ts || "") }
    codeExpiry.restart()
    var who = pendingCode.name !== "" ? pendingCode.name : "a message"
    // The digits are NOT in the body. Omarchy's daemon persists every displayed
    // toast's body to ~/.local/state/omarchy/notifications/history — its own
    // Service.qml says the transient hint only decides whether a DND-silenced
    // one is recorded — so a body with the code put the code on disk (Astra
    // #1). The toast says a code arrived; click copies it from memory.
    fireToasts([{ chat: "", face: String(c.chat || ""), name: "Security code from " + who, ts: pendingCode.ts, key: "", code: pendingCode.code, at: Date.now() }])
  }
  // The code goes straight to wl-copy on stdin. An environment variable
  // outlived the copy: wl-copy stays resident to serve the selection, so the
  // code sat readable in /proc/<wl-copy>/environ for as long as the clipboard
  // held it -- past the five minutes copyCode() enforces, and past the toast
  // that offered it. stdin is read once and closed.
  property string copyValue: ""          // what the NEXT copy hands to wl-copy
  property string copyQueued: ""
  Process {
    id: codeCopyProc
    command: ["wl-copy"]
    onStarted: {
      write(root.copyValue)
      stdinEnabled = false
    }
    onExited: {
      root.copyValue = ""
      if (root.copyQueued !== "") {
        root.copyValue = root.copyQueued
        root.copyQueued = ""
        codeCopyProc.stdinEnabled = true
        codeCopyProc.running = true
      }
    }
  }
  /** Copy a code. A toast passes the code it DISPLAYED, so clicking an older
   *  toast after a newer code arrived copies what was on the card, not the
   *  newer one (Astra #14). IPC `copycode` passes nothing: the newest. */
  function copyCode(code) {
    if (!pendingCode) return "no code pending"
    // An older toast's code is copied only within ITS five minutes (Astra A#9).
    if (code && String(code) !== pendingCode.code && Date.now() - notifyProc.toastCodeAt > 300000) return "code expired"
    if (codeCopyProc.running) {
      copyQueued = String(code || pendingCode.code)
      return "copied"
    }
    copyValue = String(code || pendingCode.code)
    codeCopyProc.stdinEnabled = true
    codeCopyProc.running = true
    return "copied"
  }
  // One key event per tick: down, then up, 20 ms apart (Omarchy's paste
  // helper uses 50 between the two). A single dispatch per event keeps the
  // socket write small and the order guaranteed.
  property var keyQueue: []
  Timer {
    id: keyPump
    interval: 20
    repeat: true
    onTriggered: {
      if (root.keyQueue.length === 0) { stop(); return }
      var q = root.keyQueue.slice()
      var k = q.shift()
      root.keyQueue = q
      Hyprland.dispatch('hl.dsp.send_key_state({ mods = "' + k.mods + '", key = "' + k.key + '", state = "' + k.state + '" })')
    }
  }
  /** xkb key name + modifiers for one character of a code, or null. */
  function keyFor(ch) {
    if (/^[0-9a-z]$/.test(ch)) return { key: ch, mods: "" }
    if (/^[A-Z]$/.test(ch)) return { key: ch.toLowerCase(), mods: "SHIFT" }
    if (ch === "-") return { key: "minus", mods: "" }
    return null
  }
  function typeCode() {
    if (!pendingCode) return "no code pending"
    var q = []
    var code = String(pendingCode.code)
    for (var i = 0; i < code.length; i++) {
      var k = keyFor(code.charAt(i))
      if (!k) continue
      q.push({ key: k.key, mods: k.mods, state: "down" })
      q.push({ key: k.key, mods: k.mods, state: "up" })
    }
    keyQueue = q
    keyPump.start()
    return "typed"
  }

  // ------------------------------------------------------------ IPC
  // IPC that sends or reads message content is a deputy for any local
  // process (Codex audit #3). It is opt-in: automation=on in bridge.conf.
  // status/open/close/toggle/window/app stay available — they expose nothing —
  // and so does notified, the toast's click, scoped to chats Blip toasted.
  property bool automationOn: false
  /** `ui_font=theme` in bridge.conf: never use SF Pro even when it is present. */
  property bool uiFontTheme: false
  /** `ui_font_size=N` in bridge.conf: bubble text in px (9–24). 0 = Omarchy default. */
  property int uiFontSize: 0
  /** `scroll_gain=` / `touchpad_scroll_gain=` in bridge.conf (0.05–10, default 1):
   *  multiply the wheel's angleDelta / the touchpad's pixelDelta in the
   *  conversation and the thread list. 1 is the delta Hyprland delivers, its
   *  own scroll_factor already applied (#114). One click of a hi-res wheel can
   *  be several notches (an MX Master 4 sends four, 480 px per click at 1:1),
   *  which is what the key is for. scroll-gain.ts is the tested twin. */
  property real scrollGain: 1.0
  property real touchpadScrollGain: 1.0
  /** `scroll_accel=N` in bridge.conf (1 to 10, default 1 = none): a wheel
   *  notch that comes at speed moves up to N times what a slow one does
   *  (wheel-travel.ts). Same parser as the gains; under 1 is 1. */
  property real scrollAccel: 1.0
  /** `touchpad_momentum=on` in bridge.conf: a list coasts on when a finger
   *  lifts from the touchpad at speed (wheel-travel.ts). OFF by default: a
   *  list stops where the finger leaves it. */
  property bool touchpadMomentum: false
  // The version, read from THIS plugin's manifest.json — the one place it is
  // written, so a release bump is the only thing that ever updates what the
  // header shows (Fred, 2.3.3: "keep it there forever updated"). Both surfaces
  // take it from here through BlipView, so they can never disagree.
  property string version: ""
  FileView {
    id: manifestFile
    path: Qt.resolvedUrl("manifest.json").toString().replace(/^file:\/\//, "")
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: {
      try { root.version = String(JSON.parse(text()).version || "") } catch (e) { root.version = "" }
    }
    onLoadFailed: root.version = ""
  }
  // Where the bridge shims live (`bin_dir=` in bridge.conf, default ~/bin). The
  // watcher waits for the first load so it never spawns from the wrong place.
  property string binDir: root.home + "/bin"
  property bool bridgeConfLoaded: false
  /** One gain key: unset, empty or nonsense reads as 1; clamped to 0.05–10 (last line wins). */
  function parseGain(t, key) {
    var val = TapbackActions.confValue(t, key)
    var g = /^\d*\.?\d+$/.test(val) ? parseFloat(val) : 1
    return (!isFinite(g) || g <= 0) ? 1 : Math.min(10, Math.max(0.05, g))
  }
  readonly property string automationOff: "blip: automation=off — set automation=on in ~/.config/blip/bridge.conf to allow ipc send/read"
  property bool smsLinks: false
  property bool smsLinkBodies: false
  // Only bind after the same private-directory check the launcher uses.
  Loader {
    id: smsDraftGuard
    active: root.leader && root.smsLinks && root.smsLinkBodies
    sourceComponent: Process {
      property string endpoint: ""
      command: ["bun", root.collectorPath.replace(/collector\.ts$/, "sms-draft-socket.ts")]
      running: true
      stdout: StdioCollector {
        onStreamFinished: if (smsDraftGuard.item) smsDraftGuard.item.endpoint = text
      }
    }
  }
  SocketServer {
    active: smsDraftGuard.active && path !== ""
    path: smsDraftGuard.item ? smsDraftGuard.item.endpoint : ""
    handler: Socket {
      id: smsDraftConnection
      property bool received: false
      parser: SplitParser {
        splitMarker: "\n"
        onRead: function(data) {
          if (smsDraftConnection.received) return
          smsDraftConnection.received = true
          var draft = SmsDraft.parseDraftFrame(String(data))
          var answer = smsDraftGuard.active && draft ? root.openSmsDraft(draft) : "kept"
          smsDraftConnection.write(answer + "\n")
          smsDraftConnection.flush()
          smsDraftConnection.connected = false
        }
      }
    }
  }
  readonly property string smsLinksOff: "blip: sms_links=off — set sms_links=on in ~/.config/blip/bridge.conf to open sms: links"
  FileView {
    id: bridgeConf
    path: root.home + "/.config/blip/bridge.conf"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: {
      var t = text()
      root.confRead(t)
      root.otpAutofill = TapbackActions.confOn(t, "otp_autofill")
      root.binDir = BinDir.parseBinDir(t, root.home)
      root.automationOn = TapbackActions.confOn(t, "automation")
      root.smsLinks = TapbackActions.confOn(t, "sms_links")
      root.smsLinkBodies = TapbackActions.confOn(t, "sms_link_bodies")
      // ui_font=theme keeps Omarchy's family even where SF Pro is installed.
      root.uiFontTheme = TapbackActions.confValue(t, "ui_font").toLowerCase() === "theme"
      var sf = TapbackActions.confValue(t, "ui_font_size")
      var n = /^\d+$/.test(sf) ? parseInt(sf, 10) : 0
      root.uiFontSize = (!isFinite(n) || n <= 0) ? 0 : Math.min(24, Math.max(9, n))
      root.avatarSize = AvatarSize.parseAvatarSize(t)
      root.scrollGain = root.parseGain(t, "scroll_gain")
      root.touchpadScrollGain = root.parseGain(t, "touchpad_scroll_gain")
      root.scrollAccel = Math.max(1, root.parseGain(t, "scroll_accel"))
      root.touchpadMomentum = TapbackActions.confOn(t, "touchpad_momentum")
      root.smoothScroll = TapbackActions.confOn(t, "smooth_scroll")
      root.mapWindow = AddressLinks.mapWindowWanted(TapbackActions.confValue(t, "map_window"))
      root.trackWindow = AddressLinks.mapWindowWanted(TapbackActions.confValue(t, "track_window"))
      root.tapbacks = TapbackActions.tapbacksOn(t)
      root.replies = TapbackActions.repliesOn(t)
      root.facetime = FaceTimeActions.facetimeOn(t)
      root.unsend = TapbackActions.unsendOn(t)
      root.edit = TapbackActions.editOn(t)
      root.deletes = TapbackActions.deleteOn(t)
      root.icloudAttachments = TapbackActions.icloudAttachmentsOn(t)
      root.transcripts = TapbackActions.confOn(t, "transcripts")
      root.voiceMessages = TapbackActions.confOn(t, "voice_messages")
      root.linkCardSend = TapbackActions.linkCardSendOn(t)
      root.typing = TypingState.typingOn(t)
      if (!root.typing) root.typingState = ({})
      root.bridgeConfLoaded = true
      root.reloadToastAllowlist()
    }
    onLoadFailed: { root.confRead(""); root.facetime = false; root.replies = false; root.unsend = false; root.edit = false; root.deletes = false; root.icloudAttachments = false; root.transcripts = false; root.voiceMessages = false; root.linkCardSend = false; root.typing = false; root.typingState = ({}); root.otpAutofill = false; root.automationOn = false; root.smsLinks = false; root.smsLinkBodies = false; root.uiFontTheme = false; root.uiFontSize = 0; root.avatarSize = AvatarSize.DEFAULT_AVATAR_SIZE; root.scrollGain = 1.0; root.touchpadScrollGain = 1.0; root.scrollAccel = 1.0; root.touchpadMomentum = false; root.smoothScroll = false; root.tapbacks = false; root.binDir = root.home + "/bin"; root.reloadToastAllowlist(); root.bridgeConfLoaded = true; root.trackWindow = true; root.mapWindow = true }
  }
  IpcHandler {
    target: root.moduleName
    enabled: root.leader
    function status(): string {
      var w = windowLoader.item
      return "online=" + root.online + " unread=" + root.unread + " leader=" + root.leader
        + " window=" + (w && w.visible ? (w.focused ? "focused" : "unfocused") : "hidden")
        + " threads=" + root.threads.length + " healthy=" + root.healthy
        + " watch=" + root.watchAlive
        + " app=" + root.version + " mac_tools=" + (root.bridgeHealth.stale ? "stale" : root.bridgeHealth.compatibility === "Up to date" ? "match" : "unknown")
        + " poll_ms=" + root.syncSample.elapsed + " recovery_ms=" + root.syncSample.recovery
        + " read_push=" + (root.readPush !== "" ? root.readPush : "?")
        + (root.macSession === "signed-out" ? " mac_session=signed-out" : "")
        + (root.macUnread >= 0 ? " mac_unread=" + root.macUnread : "")
        + (root.macScreening !== "" ? " mac_screening=" + root.macScreening : "")
        + (root.readSync ? " read_sync=" + root.readSync.reason + "(" + root.readSync.pending + ")" : "")
        + " autofill=" + (root.otpAutofill ? (otp.ready ? "ready" : "starting") : "off")
        + " scroll_gain=" + root.scrollGain + (root.touchpadScrollGain !== 1 ? "/" + root.touchpadScrollGain : "")
        + (root.scrollAccel > 1 ? " scroll_accel=" + root.scrollAccel : "")
        + (root.touchpadMomentum ? " touchpad_momentum=on" : "")
        + (root.smoothScroll ? " smooth_scroll=on" : "")
        + (root.tapbacks ? " tapbacks=on" : "")
        + (root.replies ? " replies=on" : "")
        + (root.facetime ? " facetime=on" : "")
        + (root.unsend ? " unsend=on" : "")
        + (root.edit ? " edit=on" : "")
        + (root.deletes ? " delete=on" : "")
        + (root.icloudAttachments ? " icloud_attachments=on" : "")
        + (root.voiceMessages ? " voice_messages=on" : "")
        + (root.transcripts ? " transcripts=" + (voiceWords.available ? "ready" : "unavailable") : "")
        + (root.linkCardSend ? " link_card_send=on" : "")
        + (root.typing ? " typing=on" : "")
        + (root.smsLinks ? " sms_links=on" : "")
        + (root.smsLinks && root.smsLinkBodies ? " sms_link_bodies=on" : "")
        + " map_window=" + (root.mapWindow ? "on" : "off")
        + " track_window=" + (root.trackWindow ? "on" : "off")
        + (root.toastEveryone ? " notify=all" : "")
        + (root.lastError !== "" ? " error=" + root.lastError : "")
    }
    function citystatus(): string {
      return JSON.stringify({
        panel: panelLoader.item ? panelLoader.item.cityStatus() : null,
        app: windowLoader.item ? windowLoader.item.cityStatus() : null
      })
    }
    function threads(): string { return root.automationOn ? JSON.stringify(root.threads) : root.automationOff }
    function refresh(): void { root.refresh(root.anySurfaceOpen(), false) }
    function read(): string { if (!root.automationOn) return root.automationOff; root.markAllRead(); return "read" }
    function open(): void { root.open() }
    function close(): void { root.close() }
    function toggle(): void { root.toggle() }
    function toggleon(screen: string): void { root.toggleOn(screen) }
    function openon(screen: string): void { root.openOn(screen) }
    function settings(): void { root.openSettings(root.ownScreen ? String(root.ownScreen.name) : "") }
    function settingson(screen: string): void { root.openSettings(screen) }
    function notified(chat: string): string { return root.openNotified(chat) }
    function smslink(number: string): string { return root.openSmsLink(number) }
    // Qt 6.8 reserves the token "goto". Escape the first o so Quickshell
    // keeps exporting the original IPC name on every supported parser.
    function g\u006fto(chat: string): string { if (!root.automationOn) return root.automationOff; return root.show(chat) ? "shown" : "not a conversation id" }
    function copycode(): string { if (!root.automationOn) return root.automationOff; return root.copyCode() }
    function typecode(): string { if (!root.automationOn) return root.automationOff; return root.typeCode() }
    function share(url: string): string { if (!root.automationOn) return root.automationOff; root.open(); return panelLoader.item ? panelLoader.item.shareLink(url) : "no panel" }
    function compose(text: string): string { if (!root.automationOn) return root.automationOff; return panelLoader.item ? panelLoader.item.composeAndSend(text) : "no panel" }
    function bubbles(): string { if (!root.automationOn) return root.automationOff; return panelLoader.item ? panelLoader.item.bubbleModel() : "[]" }
    function find(query: string): string { if (!root.automationOn) return root.automationOff; return panelLoader.item ? panelLoader.item.searchFor(query) : "no panel" }
    function newchat(query: string): string { if (!root.automationOn) return root.automationOff; return panelLoader.item ? panelLoader.item.newChatFor(query) : "no panel" }
    function blocked(): string { if (!root.automationOn) return root.automationOff; return JSON.stringify(root.blockedList) }
    function block(chat: string): string {
      if (!root.automationOn) return root.automationOff
      var want = String(chat || "").trim()
      for (var i = 0; i < root.threads.length; i++) {
        var c = String(root.threads[i].chat)
        if (c === want || c === "+" + want) {
          return root.blockConversation(c, String(root.threads[i].handle || ""), root.threads[i].aliases || [])
            ? "blocking" : "block unavailable"
        }
      }
      return root.blockConversation(want, "", []) ? "blocking" : "block unavailable"
    }
    function unblock(chat: string): string { if (!root.automationOn) return root.automationOff; return root.unblockConversation(chat) ? "unblocking" : "unblock unavailable" }
    function window(): string { return root.toggleWindow() ? "window shown" : "window hidden" }
    function app(): string { root.showApp(); return "app shown + focused" }
    function windowgoto(chat: string): string {
      if (!root.automationOn) return root.automationOff
      root.ensureWindow()
      var w = windowLoader.item
      if (!w) return "no window"
      var want = String(chat)
      for (var i = 0; i < root.threads.length; i++) {
        var c = String(root.threads[i].chat)
        if (c === want || c === "+" + want) { w.openThread(root.threads[i]); return "opened " + c }
      }
      return "unknown chat"
    }
  }

  // ------------------------------------------------------------ bar button
  function tooltip() {
    var parts = []
    if (!root.online) parts.push("Mac unreachable — iMessage bridge offline")
    else if (root.unread === 0) parts.push("No unread messages")
    else parts.push(root.unread + " unread")

    if (root.online && root.unread > 0) {
      var hot = root.threads.filter(function(t){ return t.unread > 0 }).slice(0, 4)
      for (var i = 0; i < hot.length; i++)
        parts.push("  " + hot[i].name + " (" + hot[i].unread + ")")
    }
    if (root.online && root.readSync) parts.push("↻ " + root.readSync.label)
    if (root.online && !root.healthy && root.lastError !== "") parts.push("⚠ " + root.lastError)
    var says = { read: "mark all read", refresh: "refresh", menu: "menu", app: "app window" }
    parts.push("", "Click: open Blip")
    if (says[root.barMiddle]) parts.push("Middle-click: " + says[root.barMiddle])
    if (says[root.barRight]) parts.push("Right-click: " + says[root.barRight])
    return parts.join("\n")
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: ""
    hasVisualContent: true
    labelVisible: false
    keepSpace: true
    fixedWidth: content.implicitWidth + Style.spaceReal(horizontalMargin) * 2
    dimmed: !root.online
    active: root.hasUnread
    useActiveColor: false
    tooltipText: root.tooltip()
    onPressed: function(code) {
      // A follower bar (second monitor) never starts a collector: a refresh or mark-all run HERE
      // raced the leader's over state.json (Astra #10). Each of these asks the leader.
      if (code === Qt.MiddleButton) root.barPress(root.barMiddle, "refresh")
      else if (code === Qt.RightButton) root.barPress(root.barRight, "read")
      else root.leftClick()
    }

    Row {
      id: content
      anchors.centerIn: parent
      spacing: Style.spaceReal(4)

      // Stock bar icons are drawn by OpticalGlyph, which scales the glyph's ink (not
      // its em box) to Style.bar.iconSize. As plain body-size text the speech bubble
      // sat visibly smaller than its neighbours, because Nerd Font glyphs carry
      // padding inside the em (#153, Jason Meller). OpticalGlyph only has paintedSize
      // from Omarchy 4.5: on 4.0.2 a file that assigns it does not compile, which
      // took the whole widget off the bar. So the optical glyph is its own file
      // behind a Loader. Where that file cannot compile the Loader reports Error
      // (one warning in the shell log) and the plain text below draws the same glyph
      // at body size, as it did before.
      Item {
        id: glyphSlot
        anchors.verticalCenter: parent.verticalCenter
        readonly property bool optical: opticalGlyph.status === Loader.Ready
        width: optical ? Style.bar.iconCanvas : plainGlyph.implicitWidth
        height: optical ? Style.bar.iconCanvas : plainGlyph.implicitHeight

        Loader {
          id: opticalGlyph
          anchors.fill: parent
          Component.onCompleted: setSource("OpticalBarGlyph.qml", {
            "text": Qt.binding(function() { return root.glyphText }),
            "fontFamily": Qt.binding(function() { return button.fontFamily }),
            "fontSize": Qt.binding(function() { return button.fontSize }),
            "color": Qt.binding(function() { return root.hasUnread ? root.blipAccent : button.foreground })
          })
        }
        Text {
          id: plainGlyph
          anchors.verticalCenter: parent.verticalCenter
          visible: !glyphSlot.optical
          text: root.glyphText
          textFormat: Text.PlainText
          color: root.hasUnread ? root.blipAccent : button.foreground
          font.family: button.fontFamily
          font.pixelSize: Style.font.body
          renderType: Text.NativeRendering
        }
      }

      Text {
        anchors.verticalCenter: parent.verticalCenter
        visible: root.online && root.unread > 0
        text: root.unread > 99 ? "99+" : root.unread
        textFormat: Text.PlainText
        color: root.blipAccent
        font.family: button.fontFamily
        font.pixelSize: Style.font.bodySmall
        font.bold: true
        renderType: Text.NativeRendering
      }
    }
  }

  // iMessage blue, always. The unread dot and the lit glyph are Blip's signal,
  // and the signal is "blue bubbles" — not whatever this theme uses for accent
  // (several Omarchy themes use red, which must stay reserved for alerts, and a
  // red dot on a messaging icon reads as an error). Fred, 2.3.3: "should ALWAYS
  // be BLUE no matter what."
  property alias appearance: blipAppearance
  BlipAppearance { id: blipAppearance; hostWidget: root; themeFont: button.fontFamily }
  readonly property color blipAccent: blipAppearance.accent
  // Nerd Font: filled speech bubble when unread, outline when quiet, slashed when
  // the bridge is down.
  readonly property string glyphText: !root.online ? "󰻞" : (root.hasUnread ? "󰭹" : "󰭻")
}
