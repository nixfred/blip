import "Inbox.mjs" as Inbox
import "EmojiText.mjs" as EmojiText
import "AddressLinks.mjs" as AddressLinks
import "EventLinks.mjs" as EventLinks
import "TrackLinks.mjs" as TrackLinks
import "EmojiPicker.mjs" as EmojiPicker
import "Stickers.mjs" as Stickers
import "SendState.mjs" as SendState
import "SmsDraft.mjs" as SmsDraft
import "MessageActions.mjs" as MessageActions
import "ListLanding.mjs" as ListLanding
import "ListKeys.mjs" as ListKeys
import "SidebarWidth.mjs" as SidebarWidth
import "SourceId.mjs" as SourceId
import "NewConversation.mjs" as NewConversation
import "TapbackActions.mjs" as TapbackActions
import "MessageQueue.mjs" as MessageQueue
import "MissingFiles.mjs" as MissingFiles
import "FaceTimeActions.mjs" as FaceTimeActions
import "TypingState.mjs" as TypingState
import "WheelTravel.mjs" as WheelTravel
import "CardColor.mjs" as CardColor
import "AvatarSize.mjs" as AvatarSize
import QtQuick
import QtQuick.Controls
import QtQuick.Controls as QQC
import QtQuick.Layouts
import QtQuick.Shapes
import Quickshell
import Quickshell.Io
import QtQuick.Effects
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Blip panel — threads, then an iMessage-style conversation with a compose box.
//
//   list         → every thread, newest first, unread marked
//   conversation → bubbles: mine blue on the right, theirs grey on the left,
//                  grouped by sender with one timestamp per run, day dividers,
//                  compose box pinned at the bottom. Esc goes back.
//
// Reads its thread list from the host widget so there is exactly one poller.
// Bubble decoration (grouping, day labels, times) is computed in thread.ts,
// where it is unit-tested; this file only renders.
FocusScope {
  id: root

  PinnedShortcuts {
    pins: root.pinnedThreads
    active: root.surfaceOpen && !root.contactsOpen && !root.historyOpen && !eventCard.visible && root.shareUrl === ""
    onChosen: function(thread) {
      if (root.blockConfirmTarget !== null || root.blockedDrawerOpen) return
      if (root.newMode) root.exitNew()
      if (root.searching) root.exitSearch()
      if (root.inThread && !root.peeking && String(root.active.chat) === String(thread.chat)) root.focusDefault()
      else root.openThread(thread)
    }
  }

  // ---- host contract (docs/app-design-review.md) ----------------------
  property var hostWidget: null
  /** Wheel/touchpad scroll gain for the conversation and the thread list.
   *  1.0 applies the delta the compositor sends: one wheel notch (angleDelta
   *  120) moves 120 px and touchpad pixelDelta moves 1:1, so the system
   *  scroll setting (e.g. Hyprland input:scroll_factor) decides the speed.
   *  `scroll_gain=` / `touchpad_scroll_gain=` in bridge.conf (read by the
   *  host, re-read on save) lower it for wheels whose one click is several
   *  notches; no host, or no key, is 1.0. */
  property real wheelMultiplier: (hostWidget && hostWidget.scrollGain > 0) ? hostWidget.scrollGain : 1.0
  property real touchpadMultiplier: (hostWidget && hostWidget.touchpadScrollGain > 0) ? hostWidget.touchpadScrollGain : 1.0
  /** How far a scroll event moves the conversation or the thread list, in
   *  pixels, and whether a mouse wheel sent it. A wheel is told from a finger
   *  by the event's PHASE (a finger's scroll is a gesture, a notch is not),
   *  never by whether the event has a pixel distance: from Qt 6.12 a wheel's
   *  notch has one too, 15 px, and taking that for a touchpad's made a notch
   *  an eighth of itself. wheel-travel.ts has the measurements. */
  function wheelTravel(wheel, list) {
    var d = WheelTravel.wheelTravel(wheel.pixelDelta.y, wheel.angleDelta.y, wheel.phase, wheelMultiplier, touchpadMultiplier)
    if (wheelAccel <= 1 || !fromWheel(wheel)) return d
    var pace = WheelTravel.paceAfter(wheelPaces[list], wheel.angleDelta.y, Date.now())
    wheelPaces[list] = pace
    return d * WheelTravel.paceGain(pace.level, wheelAccel)
  }
  function fromWheel(wheel) { return WheelTravel.fromWheel(wheel.pixelDelta.y, wheel.phase) }
  /** `scroll_accel=N` in bridge.conf (read by the host): the gain above is
   *  what a SLOW notch moves, and a notch that comes at speed moves up to N
   *  times as far (WheelTravel.paceGain). 1, and no host, is no acceleration:
   *  every notch its own distance, as before. Still direct, never animated:
   *  each event moves the list at once. A finger on a touchpad is not paced. */
  property real wheelAccel: (hostWidget && hostWidget.scrollAccel > 1) ? hostWidget.scrollAccel : 1.0
  /** Each list's pace between its wheel events (WheelTravel.paceAfter). Plain
   *  data, changed in place: nothing binds to it. */
  readonly property var wheelPaces: ({ conversation: null, list: null })
  /** OPT-IN: with `touchpad_momentum=on` in bridge.conf (read by the host) a
   *  list coasts on when a finger lifts from the touchpad at speed, from the
   *  speed it had (WheelTravel.coastFrom), over WheelTravel.COAST_MS. Off,
   *  and without a host, a list stops where the finger leaves it, as always.
   *  The finger's own pixels are never animated either way; a wheel is not
   *  part of this. */
  property bool touchpadMomentum: hostWidget ? hostWidget.touchpadMomentum === true : false
  /** Each list's finger speed through a gesture (WheelTravel.speedAfter).
   *  Plain data, changed in place: nothing binds to it. */
  readonly property var fingerSpeeds: ({ conversation: null, list: null })
  /** One finger event's part in the coast: how far the list coasts on from
   *  this event, in pixels with the event's sign. That is 0 for every event
   *  but the end of a gesture, and for that one too when the finger was slow
   *  or had rested. A gesture's begin forgets the last one's speed. */
  function fingerCoast(wheel, list) {
    if (!touchpadMomentum || fromWheel(wheel)) return 0
    var now = Date.now()
    if (wheel.phase === Qt.ScrollEnd) {
      var coast = WheelTravel.coastFrom(fingerSpeeds[list], now)
      fingerSpeeds[list] = null
      return coast
    }
    fingerSpeeds[list] = wheel.phase === Qt.ScrollBegin
      ? null : WheelTravel.speedAfter(fingerSpeeds[list], wheel.pixelDelta.y * touchpadMultiplier, now)
    return 0
  }
  /** OPT-IN: with `smooth_scroll=on` in bridge.conf (read by the host),
   *  mouse-wheel notches (fromWheel: an event with no scroll phase) glide to their target
   *  over smoothWheelDuration ms (OutCubic) instead of jumping; see
   *  WheelGlide. Off, and without a host, every notch jumps, as always.
   *  Touchpads (pixelDelta) stay 1:1 and immediate either way. */
  property bool smoothWheel: hostWidget ? hostWidget.smoothScroll === true : false
  property int smoothWheelDuration: 180
  /** Qt format strings, owned by the host widget (see BarWidget). Empty when no host is
   *  attached or the host has none, which thread.ts and Qt both read as "use the defaults". */
  readonly property string timeFormat: (hostWidget && hostWidget.timeFormat) || ""
  readonly property string dateFormat: (hostWidget && hostWidget.dateFormat) || ""
  readonly property string dateFormatWithYear: (hostWidget && hostWidget.dateFormatWithYear) || ""
  /** The surface hosting this view is showing (popout: opened; window:
   *  visible). Gates reads, reloads, and autofocus — a hidden surface must
   *  never mark anything read. */
  property bool surfaceOpen: false
  // The window may be visible but unfocused / on another workspace: it still
  // renders and refreshes, but must not mark conversations read (war room #25).
  property bool readActive: true
  onReadActiveChanged: {
    if (readActive && surfaceOpen && inThread && !peeking && !loading && rendered && seenTs !== "" && active) {
      markRead(String(active.chat), seenTs)
    }
  }
  property color foreground: Commons.Color.foreground
  property color urgent: Commons.Color.urgent
  /** The theme's font, injected by whichever surface hosts this view. */
  property string themeFont: Style.font.family
  BlipAppearance { id: appearance; hostWidget: root.hostWidget; themeFont: root.themeFont; foreground: root.foreground }
  readonly property string fontFamily: appearance.fontFamily
  readonly property real uiFontScale: appearance.uiFontScale
  readonly property int fontTitle: appearance.fontTitle
  readonly property int fontCaption: appearance.fontCaption
  readonly property int fontBodySmall: appearance.fontBodySmall
  readonly property int fontBody: appearance.fontBody
  readonly property int fontEmoji: appearance.fontEmoji
  readonly property int fontEmojiJumbo: appearance.fontEmojiJumbo
  readonly property color dim: appearance.muted
  /** An editor owns the keyboard — the host's key catcher must stand down. */
  readonly property bool editorActive:
    editOpen && editHasKeys || root.historyOpen || eventCard.visible || renameCard.visible || deleteCard.visible || quickLook.visible || emojiPopup.visible || gifPopup.visible || messageMenu.visible || trackMenu.visible || contactMenu.visible || moreMenu.visible || composerMenu.visible || contactReview.opened || blockConfirmTarget !== null || blockedDrawerOpen || composeField.activeFocus || historyKeys.activeFocus || searchField.activeFocus || newField.activeFocus || bubbleFocused || focusedAudio !== null
  property var focusedAudio: null
  readonly property alias composeEditor: composeField
  readonly property real contentHeightHint: listContent.implicitHeight
  /** The view wants keyboard navigation focus back (list mode). */
  signal navigationFocusRequested()
  /** Tab went past the last of Blip's own stops (popout): the bar's next panel, or its previous one. */
  signal tabbedOut(int direction)
  // How far the host's card reaches past this view, and its corners: what a modal layer dims.
  property real cardInset: 0
  property real cardRadius: 0
  // Foreground and background follow the Omarchy theme (Color.* is the live
  // theme singleton and hot-reloads on switch). The ACCENT does not: it is
  // iMessage blue, always. Bubbles followed the theme accent until 2.3.3, and
  // on the themes where that accent is red "my" messages read as errors;
  // Fred, 2026-09-04: "Yes make the bubbles blue too" — blue bubbles are the
  // look, not a theme preference. White text on that blue, as Messages does.
  readonly property color accent: appearance.accent
  readonly property color cyan: accent            // legacy name; accents/links
  readonly property color okColor: accent

  readonly property color mineFill: accent
  readonly property color mineText: appearance.accentText
  /** Whether the theme is a dark one: a post's card has a colour for each. */
  readonly property bool darkTheme: appearance.background.hslLightness < 0.5
  readonly property color theirsFill: Qt.rgba(foreground.r, foreground.g, foreground.b, 0.14)
  // Omarchy's hover-cursor fill for rows and the bubble band alike: the theme's
  // colour and alpha (foreground at 0.08 by default), not a hard-coded copy of them.
  readonly property color hoverFill: Style.hoverFillFor(foreground, accent)
  readonly property color selectedFill: Style.selectedFillFor(foreground, accent)
  readonly property color theirsText: foreground

  // Links inside a bubble take the bubble's readable text color instead of
  // Qt's default theme blue, which is illegible on the accent fill.
  // TextEdit has no linkColor property in Qt Quick, so wrap the anchor text
  // in <font color="..."> alongside the inline style.
  function richMessageHtml(html, linkColor) {
    var color = String(linkColor || "").toLowerCase()
    if (/^#[0-9a-f]{8}$/.test(color)) color = "#" + color.slice(3)
    if (!/^#[0-9a-f]{6}$/.test(color)) color = "#ffffff"
    return String(html || "").replace(
      /<a href="([^"]*)">([\s\S]*?)<\/a>/g,
      '<a style="color: ' + color + '; text-decoration: underline;" href="$1"><font color="' + color + '">$2</font></a>'
    )
  }

  readonly property string home: Quickshell.env("HOME")
  readonly property string threadScript:
    decodeURIComponent(Qt.resolvedUrl("thread.ts").toString().replace(/^file:\/\//, ""))
  readonly property string fetchScript:
    decodeURIComponent(Qt.resolvedUrl("fetch.ts").toString().replace(/^file:\/\//, ""))
  readonly property string pasteScript:
    decodeURIComponent(Qt.resolvedUrl("paste.ts").toString().replace(/^file:\/\//, ""))
  readonly property string voiceRecordScript:
    decodeURIComponent(Qt.resolvedUrl("voice-record.ts").toString().replace(/^file:\/\//, ""))
  readonly property string gifSearchScript:
    decodeURIComponent(Qt.resolvedUrl("gif-search.ts").toString().replace(/^file:\/\//, ""))
  readonly property string previewScript:
    decodeURIComponent(Qt.resolvedUrl("linkpreview.ts").toString().replace(/^file:\/\//, ""))
  readonly property string sendFileScript:
    decodeURIComponent(Qt.resolvedUrl("send-file.ts").toString().replace(/^file:\/\//, ""))
  readonly property string searchScript:
    decodeURIComponent(Qt.resolvedUrl("search.ts").toString().replace(/^file:\/\//, ""))

  readonly property string saveAttachmentScript:
    decodeURIComponent(Qt.resolvedUrl("save-attachment.ts").toString().replace(/^file:\/\//, ""))

  readonly property string contactScript:
    decodeURIComponent(Qt.resolvedUrl("contact-search.ts").toString().replace(/^file:\/\//, ""))

  // ---- new-conversation state (`n` opens, Esc closes)
  property var newRecipients: []
  property bool groupSendBusy: false
  property bool groupSendUncertain: false
  readonly property string groupSendScript:
    decodeURIComponent(Qt.resolvedUrl("send-group.ts").toString().replace(/^file:\/\//, ""))
  property bool newMode: false
  property var newResults: []
  property string newNote: ""
  property int newCursor: 0
  property string newQueryRan: ""

  // ---- list search state. InboxPanel owns conversation search.
  property bool searching: false
  property var searchResults: []
  property string searchNote: ""
  property int searchCursor: 0
  property string searchQueryRan: ""
  property string flashGuid: ""
  // Results replace the thread list only once a search has actually produced
  // something to show — focusing the box alone must not blank the list.
  readonly property bool searchShowing:
    searching && (searchResults.length > 0 || searchNote !== "")
  // Something is typed: its results are a stop of their own, under the field.
  readonly property bool searchTyped: searching && searchField.text.trim() !== ""
  // The keyboard was last on the results, not in the field: where a closed match box gives it back.
  property bool onResults: false

  // Fetched attachments: id → file:// url; "" = fetch failed (chip shows ⚠).
  // The cache under ~/.cache/blip/att is global, so results never go stale on
  // a thread switch — no ownership tracking needed, unlike thread loads.
  property var attFiles: ({})
  // attachment id → {pixelRatio, pixelWidth, pixelHeight} from fetch.ts, so
  // Retina media can draw at its intended logical size (a 144-DPI screenshot
  // is a 2x image, not a wall of pixels).
  property var attMetrics: ({})
  property var fetchQueue: []
  property string fetchingId: ""
  // Queued attachments, oldest first: [{ path, label }]. A single draft could
  // only ever ship the first of five dropped photos, silently discarding the
  // rest — a drop that loses four files with no message is worse than a
  // refusal. Sends go out one part per file, in this order.
  property var attachDrafts: []
  readonly property int attachCount: attachDrafts.length
  /** How many files one message may carry. A stray drop of a whole folder
   *  should be refused, not turned into eighty sends. */
  readonly property int attachMax: 10
  // What the in-flight file send / paste belong to, so late completions
  // can't clobber a NEWER draft or land in a DIFFERENT conversation.
  property string sendDraftPath: ""
  property string pasteChat: ""

  property bool unreadOnly: false
  // "" is Messages. "unknown" and "spam" are the other two lists Messages keeps.
  property string folder: ""
  readonly property var allThreads: hostWidget ? hostWidget.threads : []
  readonly property var folderStats: Inbox.folderStats(allThreads)
  readonly property int unknownCount: folderStats.unknown
  readonly property int spamCount: folderStats.spam
  readonly property int unknownUnread: folderStats.unknownUnread
  readonly property int spamUnread: folderStats.spamUnread
  readonly property int folderUnread: folder === "unknown" ? unknownUnread : folder === "spam" ? spamUnread : unread
  property bool draftsOnly: false
  readonly property string sidebarDraftKeys: Inbox.sidebarDraftKeys(drafts)
  readonly property var draftThreads: Inbox.sidebarDraftRows(allThreads, sidebarDraftKeys, folder)
  readonly property int draftCount: draftThreads.length
  onDraftCountChanged: if (!draftCount) draftsOnly = false
  readonly property var threads: draftsOnly && !searching ? draftThreads
    : Inbox.filterThreads(allThreads, unreadOnly && !searching, searching ? "*" : folder)
  onDraftsOnlyChanged: resetListFilter()
  function resetListFilter() {
    endLanding()
    unreadOnly = false
    cursor = -1
    threadFlick.contentY = 0
    peekTimer.stop()
  }
  onFolderChanged: {
    if (draftsOnly) draftsOnly = false
    else resetListFilter()
  }
  readonly property bool historyOpen: inbox.visible || settingsSheet.visible || shortcutSheet.visible
  /** bridge.conf, drawn (SettingsPanel.qml): from the ⋯ menu, the bar icon's menu, or Ctrl+comma. */
  function showSettings() {
    if (settingsSheet.visible) return
    inbox.close()
    shortcutSheet.close()
    if (typeof root.dismissTransients === "function") root.dismissTransients()
    settingsSheet.show()
  }
  Shortcut {
    sequence: "Ctrl+,"
    context: Qt.WindowShortcut
    enabled: root.surfaceOpen && root.blockConfirmTarget === null && root.shareUrl === ""
    onActivated: root.showSettings()
  }
  SettingsPanel {
    id: settingsSheet
    view: root
    palette.window: Commons.Color.background
  }
  // a picture opened from a conversation; Esc or Space puts it away
  QuickLook { id: quickLook; view: root }
  function closeSheets() { if (shortcutSheet.visible) shortcutSheet.close(); else if (settingsSheet.visible) settingsSheet.close(); else inbox.close() }
  readonly property var savedMessages: hostWidget && hostWidget.savedRows || []
  readonly property var selectedSave: messageContext && messageContext.guid
    ? savedMessages.find(function(r) { return r.guid === root.messageContext.guid }) : null
  function showInbox(section, chat) { inbox.showSection(section, chat) }
  /** The keys, on a sheet: ? on the list or a message, Ctrl+/ while writing too, or the ⋯ menu. */
  function showShortcuts() { if (!historyOpen) shortcutSheet.show() }
  Shortcut {
    sequence: "Ctrl+/"
    context: Qt.WindowShortcut
    enabled: root.surfaceOpen && !eventCard.visible && root.blockConfirmTarget === null && root.shareUrl === ""
    onActivated: if (shortcutSheet.visible) shortcutSheet.close(); else root.showShortcuts()
  }
  ShortcutsPanel {
    id: shortcutSheet
    view: root
    palette.window: Commons.Color.background
  }
  InboxPanel {
    id: inbox
    view: root
    palette.window: Commons.Color.background
    palette.windowText: root.foreground
    palette.text: root.foreground
    palette.base: Commons.Color.background
    palette.buttonText: root.foreground
    onClosed: if (root.searching) Qt.callLater(function() {
      if (root.onResults) root.navigationFocusRequested()
      else searchField.forceActiveFocus()
    })
  }
  onUnreadOnlyChanged: { cursor = -1; threadFlick.contentY = 0; peekTimer.stop() }
  // Stand-in for a row whose thread is gone for a tick (see the list delegate).
  readonly property var absentThread: ({ chat: "", handle: "", name: "", unread: 0, participants: [] })
  readonly property var pinnedThreads: root.threads.filter(function(t) { return t.pinned === true })
  readonly property var unpinnedThreads: root.threads.filter(function(t) { return t.pinned !== true })
  // The conversations drawn as tiles: the pins, and in the rail every one of them.
  readonly property var tiles: railed ? pinnedThreads.concat(unpinnedThreads) : pinnedThreads
  readonly property int tileCount: pinnedThreads.length + (railed ? rowsBuilt : 0)
  readonly property bool online: hostWidget ? hostWidget.online : false
  /** The Mac is reachable but nobody is logged in at its screen: reading works, sending cannot. */
  readonly property bool macSignedOut: online && hostWidget ? hostWidget.macSession === "signed-out" : false
  readonly property string macSignedOutText: "The Mac is signed out: Blip can read, but cannot send until you log in at the Mac."
  /** Compact read-sync pause/pending indicator when updates are queued waiting on a locked Mac or retry. */
  readonly property var readSync: (online && hostWidget && hostWidget.readSync && Number(hostWidget.readSync.pending) > 0)
    ? hostWidget.readSync : null
  property bool readSyncExpanded: false
  onReadSyncChanged: if (!readSync) readSyncExpanded = false
  readonly property int unread: hostWidget ? hostWidget.unread : 0
  // The unread filter is over when there is nothing left for it to show: the whole list comes back.
  onUnreadChanged: if (unread === 0) unreadOnly = false
  onFolderUnreadChanged: if (folderUnread === 0) unreadOnly = false
  // So is one of the other lists: Messages can stop keeping it while it is in front.
  onUnknownCountChanged: if (unknownCount === 0 && folder === "unknown") folder = ""
  onSpamCountChanged: if (spamCount === 0 && folder === "spam") folder = ""
  readonly property var toastAllowlist: hostWidget ? hostWidget.toastAllowlist : []
  readonly property var toastDenylist: hostWidget && hostWidget.toastDenylist ? hostWidget.toastDenylist : []
  readonly property bool toastEveryone: hostWidget ? hostWidget.toastEveryone === true : false
  readonly property bool toastAllowlistLoaded: hostWidget ? hostWidget.toastAllowlistLoaded === true : false
  readonly property bool toastAllowlistBusy: hostWidget ? hostWidget.toastAllowlistBusy === true : false
  readonly property bool toastAllowlistReady: hostWidget ? hostWidget.toastAllowlistReady === true : false
  readonly property string toastAllowlistError: hostWidget ? String(hostWidget.toastAllowlistError || "") : ""
  readonly property var blockedList: hostWidget && Array.isArray(hostWidget.blockedList) ? hostWidget.blockedList : []
  readonly property bool blocklistBusy: hostWidget ? hostWidget.blocklistBusy === true : false
  readonly property string blocklistError: hostWidget ? String(hostWidget.blocklistError || "") : ""
  property var blockConfirmTarget: null
  property bool blockedDrawerOpen: false
  function closeBlockConfirm() {
    blockConfirmTarget = null
    focusDefault()
  }
  function closeBlockedDrawer() {
    blockedDrawerOpen = false
    focusDefault()
  }
  function requestBlock(t) {
    if (!t || !isDmChat(t)) return
    blockConfirmTarget = t
    Qt.callLater(function() { blockConfirmCard.forceActiveFocus() })
  }
  function confirmBlock() {
    var t = blockConfirmTarget
    if (!t || !hostWidget || hostWidget.blocklistBusy) {
      if (!t || !hostWidget) { blockConfirmTarget = null; focusDefault() }
      return
    }
    var c = String(t.chat || "")
    var h = String(t.handle || "")
    var a = Array.isArray(t.aliases) ? t.aliases : []
    var started = typeof hostWidget.blockConversation === "function" ? hostWidget.blockConversation(c, h, a) : false
    if (!started) return
    blockConfirmTarget = null
    if (active && String(active.chat || "") === c) {
      root.stopAudio()
      clearAttachments()
      clearThread()
      if (!splitView) cursor = -1
    }
    if (cursor >= threads.length) cursor = threads.length - 1
    if (splitView && !inThread && cursor >= 0) peekTimer.restart()
    focusDefault()
  }
  function dismissTransients() {
    blockConfirmTarget = null
    blockedDrawerOpen = false
    closeShare()
    contactReview.selectedCard = null
    contactReview.savingHandle = ""
    contactMenu.close()
    moreMenu.close()
    messageMenu.close()
    trackMenu.close()
    renameCard.close()
    deleteCard.close()
    gifPopup.close()
    tapbackCard.close()
  }
  /** Whether the Mac still counts something unread: its own number, from the complete
   *  read-state snapshot each poll takes. True as well when there is no saying (no snapshot,
   *  senders hidden from it, a host that does not report it): not knowing keeps the link. */
  readonly property bool macHasUnread: !hostWidget || Number(hostWidget.macUnread) !== 0
  /** Mark-all is offered while it has something to do, not only while Blip counts an unread.
   *  Under the default push_read=all a conversation read in Blip clears Blip's dot and tells
   *  the iPhone nothing, so "ALL CAUGHT UP" here can sit beside unread dots on the phone, and
   *  this is the one gesture that reaches it. So with nothing unread in Blip the question is
   *  the Mac's: while it still counts one the link stays, under every policy that lets the Mac
   *  be told (a read still queued for it counts, the Mac has not got it), and when the Mac is
   *  caught up too the link has nothing left to do and goes. push_read=off keeps the Mac out. */
  readonly property bool canMarkAllRead: root.online && (root.unread > 0 || !hostWidget || hostWidget.readPush !== "off" && root.macHasUnread)
  /** The plugin's version, from the host (manifest.json). "" hides the tag. */
  readonly property string version: hostWidget && hostWidget.version ? String(hostWidget.version) : ""
  /** User-configurable pinned avatar size (`avatar_size=32..88` in bridge.conf, default 56). */
  readonly property int avatarSize: hostWidget && hostWidget.avatarSize ? hostWidget.avatarSize : 56
  function setAvatarSize(next) { if (hostWidget && typeof hostWidget.setAvatarSize === "function") hostWidget.setAvatarSize(next) }
  function stepAvatarSize(delta) { setAvatarSize(avatarSize + delta) }

  // ---- share sheet (right-click a link in a bubble, or a link card)
  property string shareUrl: ""        // "" = closed
  property string shareQr: ""         // file:// of the rendered QR, "" while rendering
  readonly property string shareDir: Quickshell.env("XDG_RUNTIME_DIR") + "/blip"
  /** Open the share sheet for one http(s) URL. Anything else is ignored. The
   *  URL is message content: it reaches qrencode and the LocalSend temp file
   *  on STDIN, never argv (CLAUDE.md: message text never rides argv). */
  property var shareUrls: []       // the links the sheet was opened on
  property int shareIndex: 0       // which of them it shows; ←/→ and ‹ › step
  property int shareCursor: 0      // highlighted action (mouse and keys agree)
  property real shareKeysFrom: 0   // Enter and digits act from this time on
  /** Open the sheet on one URL or a list (a message's links, first showing).
   *  `auto`: it opened by itself — a link that arrived, IPC.
   *  The sheet is the warning either way (host, full URL, a button that says
   *  what Enter does), but for 700 ms after an auto sheet appears Enter and
   *  digits still belong to the draft, so a link landing as Enter is pressed
   *  to send is never opened by it. False when nothing in `u` is http(s). */
  function openShare(u, auto) {
    var urls = (Array.isArray(u) ? u : [u]).map(function(x) { return String(x || "") })
      .filter(function(x) { return /^https?:\/\//i.test(x) })
    if (urls.length === 0) return false
    shareUrls = urls
    shareIndex = 0
    shareCursor = 0
    shareKeysFrom = Date.now() + (auto === true ? 700 : 0)
    shareQr = ""
    showShareUrl(urls[0])
    return true
  }
  function shareStep(d) {
    var n = shareUrls.length
    if (n < 2) return
    shareIndex = (shareIndex + d + n) % n
    showShareUrl(shareUrls[shareIndex])
  }
  /** The QR for `u`. The box keeps the previous code until this one is
   *  written, so stepping swaps the image instead of re-flowing the card. */
  function showShareUrl(u) {
    shareUrl = u
    // A sheet opened over a still-rendering one: the old job's exit would have
    // published ITS result under the new outFile (Astra A#8). Kill it; the
    // non-zero exit keeps its result out. Stepping between links re-runs this,
    // so it matters more here than it did for one link.
    if (qrProc.running) qrProc.running = false
    var out = shareDir + "/qr-" + Date.now() + ".png"
    qrProc.outFile = out
    qrProc.command = ["sh", "-c", 'mkdir -p "$1" && chmod 700 "$1" && umask 077 && exec qrencode -o "$2" -s 6 -m 2 -l M', "blip", shareDir, out]
    qrProc.stdinEnabled = true
    qrProc.running = true
    qrProc.write(u)
    qrProc.stdinEnabled = false
  }
  function closeShare() { shareUrl = ""; shareQr = ""; shareUrls = [] }
  /** First http(s) or www. URL in a string, or "" — matches allUrls/linkify. */
  function firstUrl(t) {
    var urls = allUrls(t)
    return urls.length > 0 ? urls[0] : ""
  }
  /** A message that is one link and nothing else. */
  function onlyUrl(t) { return /^\S+$/.test(String(t || "").trim()) && firstUrl(t) !== "" }
  /** The share sheet lists each destination once. */
  function allUrls(t) {
    return MessageActions.distinctUrls(String(t || ""))
  }
  /** IPC `share <url>` (host gates it behind automation=on), and the host's
   *  arriving-link path, which hands over every link of the message. */
  function shareLink(u) {
    return openShare(u, true) ? "share sheet" : "not an http(s) url"
  }
  /** The full app window. The host owns creation (Quickshell never re-maps a
   *  hidden FloatingWindow), so this asks the widget, exactly like SUPER+M.
   *  The popout closes behind it — the same order the bar's own double-click
   *  uses, and leaving both up put the same conversation on screen twice. */
  function openApp() {
    closeShare()
    if (!hostWidget) return
    if (typeof hostWidget.showApp === "function") hostWidget.showApp()
  }
  /** The sheet's keys: Esc closes, ←/→ step links, ↑/↓ move the highlight,
   *  Enter takes it, 1/2/3 pick directly. Anything else falls through to the
   *  field (a sheet over a draft never blocks typing); see openShare for
   *  the grace on an auto sheet. True when the key was the sheet's. */
  function shareKey(key) {
    if (shareUrl === "") return false
    var acts = [shareOpen, shareCopy, shareSend]
    if (key === Qt.Key_Escape) { closeShare(); return true }
    // ←/→ are the sheet's only when there is something to step through; a
    // draft keeps its caret keys otherwise.
    if ((key === Qt.Key_Left || key === Qt.Key_Right) && shareUrls.length > 1) { shareStep(key === Qt.Key_Right ? 1 : -1); return true }
    if (key === Qt.Key_Up || key === Qt.Key_Down) { shareCursor = Math.max(0, Math.min(2, shareCursor + (key === Qt.Key_Down ? 1 : -1))); return true }
    if (Date.now() < shareKeysFrom) return false
    if (key === Qt.Key_Return || key === Qt.Key_Enter) { acts[shareCursor](); return true }
    if (key >= Qt.Key_1 && key <= Qt.Key_3) { acts[key - Qt.Key_1](); return true }
    return false
  }
  function shareOpen() { var u = shareUrl; closeShare(); openLink(u) }
  function shareCopy() { var u = shareUrl; closeShare(); copyText(u) }
  /** Omarchy's share sheet. Same path as `omarchy-menu-share clipboard`: the
   *  text lands in a temp .txt and LocalSend's device picker takes it from
   *  there (the official headless CLI sends files, not text). */
  function shareSend() {
    var u = shareUrl; closeShare()
    var f = shareDir + "/share-" + Date.now() + ".txt"
    var cmd = ["sh", "-c", 'mkdir -p "$1" && chmod 700 "$1" && umask 077 && cat > "$2" && exec systemd-run --user --quiet --collect localsend --headless send "$2"', "blip", shareDir, f]
    if (sendShareProc.running) {
      sendShareProc.queued = { cmd: cmd, text: u }
    } else {
      sendShareProc.command = cmd
      sendShareProc.stdinEnabled = true
      sendShareProc.running = true
      sendShareProc.write(u)
      sendShareProc.stdinEnabled = false
    }
    note = "sent to LocalSend"
    noteTimer.restart()
  }
  Process {
    id: qrProc
    property int runId: 0
    property string outFile: ""
    onStarted: runId += 1
    onExited: function(code) {
      var id = qrProc.runId
      var f = qrProc.outFile
      if (code === 0 && id === qrProc.runId && root.shareUrl !== "" && f !== "") root.shareQr = "file://" + f
    }
  }
  Process {
    id: sendShareProc
    property var queued: null
    onExited: {
      if (!sendShareProc.queued) return
      var next = sendShareProc.queued
      sendShareProc.queued = null
      sendShareProc.command = next.cmd
      sendShareProc.stdinEnabled = true
      sendShareProc.running = true
      sendShareProc.write(next.text)
      sendShareProc.stdinEnabled = false
    }
  }

  // ---- view state
  property var active: null          // selected thread object, null = list view
  property var bubbles: []           // decorated messages for `active` (see thread.ts)
  property bool loading: false
  // A conversation is READ only after a snapshot of it actually rendered.
  // `rendered` is false from openThread until bubbles land; a failed load
  // (timeout, bad JSON) leaves it false, so a later refresh cannot mark the
  // conversation read unseen (Astra A#2). `seenTs` is the newest ts IN that
  // snapshot — what the eye saw — and is what every read mark carries; the
  // sidebar's last_ts can be newer than anything on screen (Astra A#3).
  property bool rendered: false
  property string seenTs: ""
  property string note: ""           // transient status line (send result, errors)
  property int threadLimit: 80
  property real earlierAnchorH: -1
  property real earlierAnchorY: 0
  onNoteChanged: {
    if (noteBrief(note)) {
      noteTimer.restart()
    }
  }
  function composePlaceholder() {
    if (!root.isSendable(root.active)) return "Read-only — group id unknown"
    if (root.activeIsGroup || !root.active) return "iMessage"
    var svc = root.sendServiceFor(root.active.chat)
    return svc === "RCS" ? "Text Message · RCS" : svc === "SMS" ? "Text Message · SMS" : "iMessage"
  }
  function loadEarlierMessages() {
    if (!root.inThread || !root.active || root.loading || root.threadLimit >= 1600) return
    if (NewConversation.isDraftChat(root.active.chat)) return
    root.placeItem = null
    root.earlierAnchorH = flick.contentHeight
    root.earlierAnchorY = flick.contentY
    root.pinToBottom = false
    flick.stick = false
    root.threadLimit = Math.min(1600, root.threadLimit + 120)
    root.requestThreadLoad(String(root.active.chat))
  }
  property int cursor: -1            // keyboard row selection in list view
  // Split view: the thread on screen because the cursor RESTED on its row, not
  // because the reader chose it. Read marks wait until they commit — Enter, a
  // click or typing all put focus in the compose field, which clears this.
  property bool peeking: false
  // Chat of the cursor row, so every row answers "am I the cursor?" with one
  // string compare instead of an O(n) scan of threads per row per keypress.
  readonly property string cursorChat: cursor >= 0 && cursor < threads.length ? String(threads[cursor].chat) : ""
  // The row drawing the keyboard cursor right now — a thread row, pinned tile,
  // search hit or contact hit registers itself when its hasCursor turns true,
  // so the move functions never translate indexes between the four models.
  // A destroyed row reads back as null (guarded QObject property).
  property Item cursorRow: null
  // The cursor is kept while the search field holds focus (Esc and Down
  // return to it), but a row must not LOOK selected while typing happens
  // elsewhere — Up from the top and a click in the field both got here.
  readonly property bool cursorShown: !searchField.activeFocus
  // ---- the pinned tiles are a grid to the keys, as they are to the eye (Jon,
  // 2026-12-16). The cursor is one index over tiles and rows, pins first, and
  // a key used to be "one index on": Down walked the tiles left to right, row
  // after row. ListKeys.stepList says where each arrow goes instead.
  /** How many tiles the grid holds in a row. */
  readonly property int pinColumns: railed ? 1 : 3
  /** The tiles: the pinned conversations that lead the list, which the cursor's first indexes address. */
  readonly property int pinCount: ListKeys.leadingPins(threads)
  /** Where the cursor was last PUT: by Left or Right, a click, the landing,
   *  anything but Up and Down, whose own steps leave this alone. */
  property int cursorPut: -1
  /** The column Up and Down aim for among the tiles: the one the cursor was put
   *  in. So Down onto a short row, or off the tiles, and Up again is the tile it
   *  left. Worked out from the index when a key asks, not when the cursor is put:
   *  the landing puts it while the list is still arriving, before the tiles are
   *  counted. */
  readonly property int pinGoal: ListKeys.columnOf(cursorPut, pinCount, pinColumns)
  /** Up or Down is moving the cursor: where it was put stays. */
  property bool pinStepping: false

  // ---- how many conversation rows actually exist ----------------------
  //
  // The list is a Repeater inside a Flickable, so every row it is handed is
  // instantiated AND rendered every frame — the ~290 below the fold included.
  // The popout's layer surface is destroyed on close, which releases the
  // scene graph, so opening rebuilt all of them from scratch: ~500 ms of
  // blocked GUI thread, during which the card's 140 ms fade froze half-way
  // and the panel sat there translucent before snapping in. Measured
  // 2026-09-15 with a FrameAnimation frame-gap probe, 300 conversations:
  // 441/476/484/496/580/627 ms of gap on open. Capped at 20 rows: no gap at
  // all, and the model assignment fell from 228 ms to 19 ms.
  //
  // So only the rows near the viewport exist. `rowBudget` grows as the reader
  // scrolls toward the end of what is built, and resets when the surface
  // closes — the next open is cheap again. The model is the COUNT, not a
  // slice: a Repeater given a new array destroys and rebuilds every delegate,
  // which is the cost being avoided, while an int model only appends the new
  // ones (and a `threads` refresh now re-evaluates bindings instead of
  // rebuilding 300 rows).
  readonly property int rowBatch: 24        // ≈2 viewports at either density
  property int rowBudget: rowBatch
  readonly property int rowsBuilt: Math.min(rowBudget, unpinnedThreads.length)
  /** Make sure row `n` exists. True when that actually built anything, so the
   *  caller can defer the work that needs the new row laid out. */
  function ensureRows(n) {
    if (n <= rowBudget || rowBudget >= unpinnedThreads.length) return false
    rowBudget = Math.min(Math.max(n, rowBudget + rowBatch), unpinnedThreads.length)
    return true
  }
  /** Within a viewport of the last built row → build the next batch. */
  function growRowsForScroll() {
    if (!listShowing || searchShowing || newMode || rowBudget >= unpinnedThreads.length) return
    if (threadFlick.contentY + threadFlick.height * 2 < threadFlick.contentHeight) return
    rowBudget = Math.min(rowBudget + rowBatch, unpinnedThreads.length)
    // One batch per frame, re-checked once it has been laid out: a jump
    // straight to the end (the scrollbar dragged down) needs several, and
    // contentHeight only catches up after the layout pass, so a synchronous
    // loop here would build every row it was trying not to build.
    rowGrowth.restart()
  }
  Timer { id: rowGrowth; interval: 16; onTriggered: root.growRowsForScroll() }
  // scrollCursorIntoView is synchronous because a cursor move does not
  // normally touch the model. When it just built the row, it does — give the
  // layout a frame before measuring where the row landed.
  Timer { id: cursorCatchUp; interval: 16; onTriggered: root.scrollCursorIntoView() }
  // A cursor jump (End, paging) can address a row past what is built. Pinned
  // threads sort ahead of unpinned in `threads`, so the cursor index is never
  // smaller than the row's index here — over-asking is safe.
  onCursorChanged: {
    // the reader moved it: the landing below has nothing more to say
    if (!landMoving) endLanding()
    // wherever it was put, that is the column Up and Down aim for
    if (!pinStepping) cursorPut = cursor
    if (ensureRows(cursor + 2)) cursorCatchUp.restart()
  }
  // The bubble the arrows have selected in a conversation (-1 = none) and the
  // delegate drawing it — registered by the row itself, like cursorRow. The
  // selection is a TARGET for actions (copy, open, reply), not a scroll state.
  property int bubbleCursor: -1
  property Item bubbleCursorItem: null
  // A reload renumbers the rows: the selection follows its bubble by guid
  // (a tapback landing on it is a reload too), and goes when the bubble does.
  property string bubbleCursorGuid: ""
  onBubbleCursorChanged: bubbleCursorGuid = bubbleCursor >= 0 && bubbleCursor < bubbles.length ? String(bubbles[bubbleCursor].guid || "") : ""
  onBubblesChanged: {
    // The cache describes the list on screen. A failed reload clears that
    // list and local sends change it before the next Mac snapshot arrives.
    root.bubblesJson = ""
    selectingBubble = null
    var keep = bubbleCursorGuid
    clearBubbleCursor()
    // an open menu follows its message into the new rows (a landed tapback
    // changes which one is yours), or closes when the message is gone
    var menuGuid = messageMenu.opened && messageContext ? String(messageContext.guid || "") : ""
    if (menuGuid !== "") {
      var m = MessageActions.bubbleIndexByGuid(bubbles, menuGuid)
      if (m >= 0) messageContext = bubbles[m]
      else messageMenu.close()
    }
    // after the Repeater has its new rows, so the row's hasCursor change registers it
    if (keep !== "") Qt.callLater(root.restoreBubbleCursor, keep)
    if (historyKeys.activeFocus) Qt.callLater(root.settleHistoryKeys)
    // The old rows are gone, and a bubble destroyed while its text had the
    // keyboard never reports losing it: the flag stayed up, `editorActive`
    // with it, and the popout's key catcher passed every key on to nothing.
    // Esc was dead from then on. A tapback picked with the mouse did it every
    // time (the right-click left the keyboard on that bubble, and the tapback
    // landing is a reload), and so does a message arriving mid-selection.
    if (editOpen && bubbles.length > 0 && MessageActions.bubbleIndexByGuid(bubbles, editing.guid) < 0) endEdit()
    if (bubbleFocused) {
      bubbleFocused = false
      Qt.callLater(function() { if (!root.editorActive) root.keysHome() })
    }
  }
  property bool pinToBottom: false   // scroll to the newest bubble once layout settles
  // A send in flight is the newest sent message, so the status line is its own ("Sending…") and no
  // other bubble shows a receipt while it is on screen (send-state.ts says why).
  readonly property bool receiptHeld: SendState.sendInFlight(root.bubbles)
  property bool bubbleFocused: false // a bubble's TextEdit has focus (text selection in progress)
  property string threadRunningChat: "" // chat owned by the current threadProc
  property string bubblesJson: ""       // last rendered bubbles, for no-op reload detection
  property bool firstLoad: true         // first load of the open thread pins to bottom
  property string pendingThreadChat: "" // latest chat requested while it runs
  property string sendChat: ""          // immutable context for the current send
  property string sendText: ""
  property string sendLocalId: ""
  property string restoredSendId: ""   // identifies an untouched, restored draft
  property int nextSendId: 0
  property int pendingRevision: 0
  property int threadPendingRevision: 0
  property var threadActsDone: []  // what the Mac had already done when this load started
  property string sendStamp: ""         // local "YYYY-MM-DD HH:mm:ss" the current send was typed at
  // Text sends queue instead of refusing while one is on the wire; each gets
  // its bubble the instant Enter is pressed (see pendingSends).
  property var sendQueue: []
  // Files still to ship for the send in flight: one part per file, in order.
  // The caption rides the FIRST part only — repeating it on each would post
  // the same sentence five times. Keep fileSendChat/fileSendText separate
  // from sendChat/sendText so concurrent text and file sends never clobber.
  property var fileQueue: []
  property string fileSendChat: ""
  property string fileReplyGuid: ""   // the message this file answers (replies=on), or none
  property string fileSendText: ""
  property string sendCaption: ""
  // The service is captured when the batch STARTS, never re-read per part:
  // root.active can change under a multi-part send, and a later part must not
  // go out on a different service from the first (war room #2).
  property string sendService: ""
  property string sendGroupGuid: ""
  // What the open conversation's own rows say to send on (thread.ts `service`)
  // and the chat they were loaded for. SendState.sendServiceArg prefers it over
  // the list row's service, which is the Mac's chat label and goes stale when a
  // contact moves to Android.
  property string threadSendService: ""
  property string threadSendServiceChat: ""

  /** Keep thread.ts's `service` with the chat it was loaded for. It is "" when
   *  the rows named none: a group, or no rows under the id we send to. */
  function noteThreadService(chat, service) {
    root.threadSendServiceChat = String(chat || "")
    root.threadSendService = String(service || "")
  }

  /** The --service a send to `chat` carries, through SendState.sendServiceArg:
   *  the loaded rows' answer when they belong to `chat`, else the list label. */
  function sendServiceFor(chat) {
    return MessageQueue.textGoing(root.acts, String(chat)) || SendState.sendServiceArg(String(chat), root.activeIsGroup,
      String(root.active.service || ""), root.threadSendServiceChat, root.threadSendService)
  }
  function sendTargetFor(t, service) {
    return SendState.resolveSendTarget(t.chat, t.guid || "", service || "", t.aliases)
  }
  // Sends the Mac has not written a row for yet, {chat, text, ts}. Every
  // thread reload carries them to thread.ts (--pending-stdin, never argv),
  // which keeps their bubbles until the real row lands. Memory only.
  property var pendingSends: []
  property var checkingSends: []
  onOnlineChanged: if (online && surfaceOpen && inThread && hostWidget && hostWidget.uncertainSends &&
      hostWidget.uncertainSends.some(function(p) { return p.chat === String(root.active.chat) }))
    requestThreadLoad(String(active.chat))
  property int reloadTries: 0            // post-send reloads still waiting for the row
  property string reloadChat: ""

  readonly property bool contactsOpen: contactReview.opened
  readonly property bool inThread: active !== null && !contactReview.opened
  // last_ts and activity_ts of the open conversation as of its last load — the
  // push watcher and polls refresh the thread list, and when OUR thread advances
  // (including a tapback/sticker that leaves last_ts unchanged), the bubbles
  // reload themselves. The guard makes unchanged refreshes free.
  property string activeLastTs: ""
  property string activeActivityTs: ""   // (a tapback moves this one alone)
  // A message came in below a reader who is up in the history. The button down there says so.
  property bool newBelow: false
  function noteActivity(t) {
    if (!flick.stick && String(t.last_ts || "") > activeLastTs) newBelow = true
    activeLastTs = String(t.last_ts || "")
    activeActivityTs = String(t.activity_ts || t.last_ts || "")
  }
  onThreadsChanged: {
    // the cursor an open landed stays on its conversation as the list fills in
    settleLanding()
    // LIST view (including splitView sidebar): a rebuilt Repeater collapses
    // contentHeight for a frame and StopAtBounds clamps contentY to 0.
    // Restore it once layout settles without skipping the open-thread check below.
    if (listShowing && surfaceOpen) {
      var y = threadFlick.contentY
      if (y > 0) Qt.callLater(function() {
        if (root.listShowing)
          threadFlick.contentY = Math.max(0, Math.min(y, Math.max(0, threadFlick.contentHeight - threadFlick.height)))
      })
      if (!inThread) return
    }
    // `opened` too, not just inThread: a CLOSED panel still holds `active`,
    // and reloading a hidden thread marks it read without it ever being
    // seen (Codex HIGH, 1.1.0 review).
    if (!inThread || !surfaceOpen) return
    for (var i = 0; i < allThreads.length; i++) {
      var t = allThreads[i]
      if (String(t.chat) !== String(active.chat)) continue
      var curActivity = String(t.activity_ts || t.last_ts || "")
      if (String(t.last_ts) !== activeLastTs || curActivity !== activeActivityTs) {
        noteActivity(t)
        active = t              // fresher name/guid too (a group can BECOME sendable)
        // The push ping usually started this exact load already — don't
        // stack a second one behind it.
        var busyHere = (threadProc.running && threadRunningChat === String(t.chat))
                       || pendingThreadChat === String(t.chat)
        if (!busyHere) pushReload()
      } else if (["muted", "pinned", "folder", "unread"].some(function(k) { return (t[k] || 0) !== (active[k] || 0) })) {
        active = t              // nothing to load, but its own menu and the line under its name say these
      }
      return
    }
  }
  function isGroupId(c) { return SendState.isGroupChat(String(c || "")) }
  readonly property bool activeIsGroup: inThread && isGroupId(active.chat)

  SharedCity {
    id: sharedCity
    chat: root.inThread ? String(root.active.chat) : ""
    active: root.surfaceOpen && root.inThread && !root.activeIsGroup
  }

  // The header lies over the messages, unless something has to be said between the two.
  readonly property bool headerFloats: inThread && !facetimeBanner.visible
    && (listShowing || (toastAllowlistError === "" && blocklistError === ""))

  function cityStatus() {
    return { surfaceOpen: surfaceOpen, inThread: inThread, group: activeIsGroup,
      headerVisible: conversationHero.visible,
      headerUsesCity: sharedCity.city !== "" && conversationHero.place === sharedCity.city,
      headerShowsLocationState: sharedCity.stateLabel !== "" && conversationHero.place === sharedCity.stateLabel,
      lookup: sharedCity.diagnostic() }
  }

  /**
   * DMs send --to the chat id (a phone/email). Groups send --chat-id with the
   * full AppleScript GUID ("any;+;<id>") that `imsg groups` supplies; a group
   * whose GUID is not cached yet stays read-only rather than guess. Never the
   * handle: a group's handle is whichever member spoke last, and sending to it
   * would DM that one person while the panel shows the group.
   */
  function isSendable(t) {
    if (!t) return false
    if (NewConversation.isDraftChat(t.chat)) return true
    return root.sendTargetFor(t, "").error === ""
  }
  /** Sendable, and a conversation that already exists. A group that is still
   *  a draft takes its first text and nothing else: it has no GUID to address
   *  until that message creates it, so nothing else may be started in it. */
  function isLiveSendable(t) { return isSendable(t) && !NewConversation.isDraftChat(t.chat) }

  // Unsent compose text per chat id. It lives on the host (BarWidget.draftCache)
  // so the panel and the app window share it, and in memory only: message text
  // never lands on disk. Inbox.setDraft replaces the map to refresh both views.
  readonly property var drafts: hostWidget ? hostWidget.draftCache : ({})

  /** Drop the thread on screen, peeked or opened: the pane is empty again, a
   *  load still in flight is ignored when it lands, and a share sheet over it
   *  goes too (it belonged to the link you were looking at). */
  function clearThread() {
    if (editing) { editing = null; editWords = ""; editHasKeys = false }
    messageMenu.close()
    closeShare()
    peekTimer.stop()
    peeking = false
    active = null
    activeLastTs = ""
    activeActivityTs = ""
    bubbles = []
    note = ""
    loading = false
    pendingThreadChat = ""
  }
  /** Leaving the list for the search or new-message field: a thread that was
   *  only peeked goes; one opened on purpose stays. */
  function endPeek() {
    peekTimer.stop()
    if (peeking) clearThread()
  }

  /** Back to the list view, scrolled to top — the host calls this on open. */
  function resetToList() {
    clearThread()
    contactReview.selectedCard = null
    contactReview.savingHandle = ""
    contactReview.opened = false
    blockConfirmTarget = null
    blockedDrawerOpen = false
    cursor = -1
    composeField.text = ""
    searching = false
    searchResults = []
    searchNote = ""
    searchField.text = ""
    forwarding = null
    newMode = false
    newRecipients = []
    newResults = []
    newNote = ""
    newField.text = ""
    // Deep fetch for a real thread list. Does NOT clear dots: like iMessage,
    // a thread stays marked until that conversation is opened.
    if (hostWidget) hostWidget.refresh(true, false)
    Qt.callLater(function() { threadFlick.contentY = 0 })
  }

  // ---- where the cursor starts (list-landing.ts). Opening Blip puts the list
  // cursor on the conversation the newest RECEIVED message is in, so Enter
  // opens it and the arrows go from there (Jon, 2026-12-08). The cursor is an
  // INDEX, and the list an open starts with is rarely the one it ends with:
  // the deep fetch that open asks for lands a moment later with every
  // conversation and the pins in front. So the landing remembers the CHAT and
  // puts the cursor back on it whenever the list changes, until the reader
  // does something of their own: moves the cursor, opens a conversation,
  // searches. It never moves on to a NEWER message. In the window the cursor
  // row is the conversation on screen (peeked), and a text from somebody else
  // would swap the one being read.
  /** An open asked for a landing and the list held nothing received yet. */
  property bool landWanted: false
  /** The conversation the open put the cursor on. */
  property string landChat: ""
  /** The landing itself is moving the cursor (not the reader). */
  property bool landMoving: false
  /** Bring the landed row into view. The wheel turns this off: once the
   *  reader scrolls, a refresh must not pull the list back. */
  property bool landScrolls: false
  // ---- hidden and shown again (Jon, 2026-12-08). The popout keeps this view
  // while it is closed, so a panel hidden on a conversation (its hotkey again,
  // a click outside, another panel taking over) can come back on it: the
  // bubbles, the place in the history and the draft were never dropped, it
  // was the next open that reset to the list. Esc out to the list first, and
  // the next open is the list again.
  /** A conversation was open when the surface was hidden. A peek does not
   *  count: nobody opened it. */
  readonly property bool resumable: active !== null && !peeking
  /** The host calls this INSTEAD of resetToList() and land() when the surface
   *  opens on the conversation it was hidden on. */
  function resume() {
    contactReview.opened = false
    dismissTransients()
    // If the hidden conversation was blocked while the surface was closed, drop it.
    if (active) {
      var ac = String(active.chat || "")
      var ah = String(active.handle || "")
      if (blockedList.indexOf(ac) >= 0 || (ah !== "" && blockedList.indexOf(ah) >= 0)) {
        clearThread()
        if (hostWidget) hostWidget.refresh(true, false)
        return
      }
    }
    // the whole list, as any open asks for: Esc goes back to it
    if (hostWidget) hostWidget.refresh(true, false)
    var chat = String(active.chat)
    // What arrived while it was hidden. onThreadsChanged left the conversation
    // alone (reloading one nobody can see would read it), so the list row may
    // be ahead of the bubbles: note that, or the list this open fetches asks
    // for the same load again.
    var row = threads[indexOfChat(chat)]
    if (row) noteActivity(row)
    // A turn later, and only for the conversation still open then: a toast or
    // an sms: link calls the host's open() and then openThread() for ANOTHER
    // conversation in the same turn, and must not load the one it is leaving.
    // pushReload() keeps a reader who was up in the history where they were,
    // as it does for any message that arrives.
    Qt.callLater(function() {
      if (root.inThread && String(root.active.chat) === chat) root.pushReload()
    })
  }

  /** The host calls this when the surface opens, after resetToList(). */
  function land() {
    // a conversation opened on the way in (a toast, `windowgoto`) is where
    // the reader is: the window shows it before it becomes visible
    if (inThread && !peeking) return
    landChat = ""
    landWanted = true
    landScrolls = true
    settleLanding()
  }
  function endLanding() {
    landWanted = false
    landChat = ""
  }
  function settleLanding() {
    if (!landWanted && landChat === "") return
    var chat = landChat
    // (a landed conversation that left the list, deleted or hidden: look again)
    if (chat === "" || indexOfChat(chat) < 0) chat = ListLanding.latestReceivedChat(threads)
    var i = chat === "" ? -1 : indexOfChat(chat)
    if (i < 0) { landChat = ""; landWanted = true; return }
    landWanted = false
    landChat = chat
    if (i !== cursor) {
      landMoving = true
      cursor = i
      landMoving = false
      if (splitView) peekTimer.restart()
    }
    if (!landScrolls) return
    // now, and once more when the row has been laid out: resetToList() is
    // still to put the list at its top, and a row just built has no place yet
    scrollCursorIntoView()
    cursorCatchUp.restart()
  }

  function back() {
    root.stopAudio() // leaving the conversation stops its voice message
    if (splitView && keepAsPeek()) return
    clearThread()
    composeField.text = ""
    clearAttachments()   // a queued file must never survive into another thread
    pinToBottom = false
    // Top of the list for a mouse user; the cursor row for a keyboard user.
    Qt.callLater(function() {
      threadFlick.contentY = 0
      scrollCursorIntoView()
      root.navigationFocusRequested()
    })
    // the window's right pane shows the cursor row's conversation, never nothing
    if (splitView) peekTimer.restart()
  }
  /** The window's way back to the list: the conversation stays beside it as
   *  the peek of its own row, the cursor on that row and the keyboard on the
   *  list. A peek is not reading (markRead and the host's readingSurface both
   *  skip it), so a message arriving now stays unread until Enter. The draft
   *  stays in its field, as a peek shows it. False when the conversation has
   *  no row to rest on (one not in the list yet): back() closes it instead. */
  function keepAsPeek() {
    if (!active) return false
    var i = indexOfChat(String(active.chat))
    if (i < 0) return false
    messageMenu.close()
    closeShare()
    clearAttachments()   // a queued file must never survive into another thread
    clearBubbleCursor()
    replyTarget = null
    peekTimer.stop()
    cursor = i
    peeking = true
    Qt.callLater(function() {
      scrollCursorIntoView()
      root.navigationFocusRequested()
    })
    return true
  }

  // Validate everything before changing the active thread, visibility or read state.
  function canOpenSmsDraft(t, body) {
    if (!t || !SmsDraft.validDraftBody(body) || !root.isSendable(t)
        || root.historyOpen || root.contactsOpen || root.newMode || root.editOpen
        || root.blockedList.indexOf(String(t.chat)) >= 0
        || root.blockedList.indexOf(String(t.handle || "")) >= 0) return false
    var chat = String(t.chat)
    return SmsDraft.canPrefillDraft(root.drafts[chat], root.attachCount, !!root.replyTarget)
        && (!root.isShowing(t) || SmsDraft.canPrefillDraft(composeField.text, root.attachCount, !!root.replyTarget))
  }
  function openSmsDraft(t, body) {
    if (!root.canOpenSmsDraft(t, body)) return false
    if (root.isShowing(t)) {
      root.endLanding()
      peekTimer.stop()
      composeField.text = body
      composeField.cursorPosition = composeField.length
      root.commitPeek()
      root.focusDefault()
    } else {
      // The ordinary thread open loads its draft from this shared in-memory
      // cache. There is no second validation that could refuse after the switch.
      Inbox.setDraft(root.hostWidget, String(t.chat), body)
      root.openThread(t)
    }
    return true
  }
  function prefillSmsDraft(chat, body) {
    return root.inThread && String(root.active.chat) === chat && root.openSmsDraft(root.active, body)
  }

  function isShowing(t) { return inThread && String(active.chat) === String(t.chat) }
  function openThread(t) {
    root.stopAudio() // another conversation: the last one's voice message stops

    if (!t) return
    var wantFolder = (t.folder === "unknown" || t.folder === "spam") ? t.folder : ""
    if (typeof root.folder === "string" && root.folder !== wantFolder) root.folder = wantFolder
    endLanding()
    if (searching && searchFieldQuery() === "" && !searchShowing) searching = false
    // A click or direct open must move the sidebar highlight too. Do not use
    // cursorMoved(): this is a committed open, not another delayed preview.
    peekTimer.stop()
    cursor = indexOfChat(t.chat)
    // A sheet opened over the PREVIOUS conversation (an arriving link opens it
    // by itself) otherwise floats over this one, offering a QR for a link that
    // is no longer on screen. Found by driving the live panel, 2026-09-07.
    closeShare()
    renameCard.close()   // and a name typed for that group is not for this one
    deleteCard.close()
    blockConfirmTarget = null
    blockedDrawerOpen = false
    contactMenu.close()
    moreMenu.close()
    messageMenu.close()
    trackMenu.close()
    // Enter on the row already peeked commits it (the compose field's focus
    // handler marks it read) without reloading what is on screen — unless the
    // peeked load failed, in which case reload it.
    if (!(peeking && isShowing(t) && (rendered || loading))) { peeking = false; showThread(t) }
    Qt.callLater(function() { composeField.forceActiveFocus() })
  }
  /** peekTimer fired (split view only): show the cursor row's thread the way
   *  Messages' sidebar does, but leave focus in the list and the dot alone. */
  function peekCursor() {
    var t = threads[cursor]
    if (!t || !cursorShown || searching || newMode || isShowing(t)) return   // no cursor shown, no peek
    peeking = true
    showThread(t)
  }
  function commitPeek() {
    if (!peeking) return
    peeking = false
    // A load still running marks it on completion (peeking is false by then);
    // a failed load (!rendered) must never mark unread messages read unseen.
    if (!loading && rendered) markRead(String(active.chat), seenTs)
  }
  /** The one gate for "this thread was looked at": a surface that marks read,
   *  and not a thread merely peeked. */
  function markRead(chat, seen, act) {
    if (root.historyOpen) return
    if (NewConversation.isDraftChat(chat)) return
    if (hostWidget && readActive && !peeking) hostWidget.markThreadRead(chat, seen, act)
  }
  /** Explicit "Mark as Read" from the conversation context menu: marks ONLY
   *  that row and clears peeking only if that same row is the one peeked. */
  function markContextRead(t) {
    if (!t) return
    if (isShowing(t)) peeking = false
    if (hostWidget) hostWidget.markThreadRead(String(t.chat), String(t.last_ts || ""), macAddressable(t) ? "read" : "")
  }
  function showThread(t) {
    messageMenu.close()
    // what the Mac has already done here is in chat.db, not carried along
    if (hostWidget && hostWidget.setActs) hostWidget.setActs(MessageQueue.forgetDone(root.acts, String(t.chat)))
    active = t
    activeLastTs = String(t.last_ts || "")
    activeActivityTs = String(t.activity_ts || t.last_ts || "")
    bubbles = []
    bubblesJson = ""
    rendered = false
    seenTs = ""
    firstLoad = true
    pushPending = false
    newBelow = false
    threadLimit = 80
    earlierAnchorH = -1
    note = ""
    var ftFailed = hostWidget && typeof hostWidget.takeFaceTimeFailure === "function" ? hostWidget.takeFaceTimeFailure(String(t.chat)) : ""
    if (ftFailed !== "" && note === "") note = ftFailed
    var fileFailed = hostWidget && typeof hostWidget.takeFileSendFailure === "function" ? hostWidget.takeFileSendFailure(String(t.chat)) : ""
    if (fileFailed !== "" && note === "") note = fileFailed
    loading = true
    composeField.text = drafts[String(t.chat)] || ""   // this conversation's unsent text
    composeField.cursorPosition = composeField.length
    clearAttachments()   // a queued file must never survive into another thread
    if (NewConversation.isDraftChat(t.chat)) {
      loading = false
      note = "Send the first message to create this group"
    } else requestThreadLoad(String(t.chat))
  }

  function requestThreadLoad(chat) {
    if (NewConversation.isDraftChat(chat)) return
    pendingThreadChat = String(chat || "")
    if (!threadProc.running && root.threadRunningChat === "") startNextThreadLoad()
  }

  function startNextThreadLoad() {
    if (threadProc.running || root.threadRunningChat !== "" || pendingThreadChat === "") return
    threadProc.runId += 1
    threadRunningChat = pendingThreadChat
    pendingThreadChat = ""
    root.threadPendingRevision = root.pendingRevision
    root.threadActsDone = MessageQueue.doneIds(root.acts)
    var pending = root.pendingSends.concat(hostWidget ? hostWidget.replyPending : []).filter(function(p) { return p.chat === threadRunningChat })
    root.checkingSends = (hostWidget && hostWidget.uncertainSends || []).filter(function(p) { return p.chat === threadRunningChat })
    pending = pending.concat(root.checkingSends.filter(function(p) {
      return !pending.some(function(other) { return other.localId === p.localId })
    }))
    threadProc.command = ["bun", root.threadScript, threadRunningChat, String(root.threadLimit),
                          "--time-format", root.timeFormat,
                          "--date-format", root.dateFormat,
                          "--date-format-with-year", root.dateFormatWithYear]
                         .concat(pending.length ? ["--pending-stdin"] : [])
    threadProc.sawExit = false
    if (pending.length) {
      // In-flight sends ride stdin (message text never in argv) so their
      // bubbles survive the reload until the Mac has the row.
      threadProc.stdinEnabled = true
      threadProc.running = true
      threadProc.write(JSON.stringify(pending))
      threadProc.stdinEnabled = false
    } else {
      threadProc.running = true
    }
  }

  /** IPC test hook: drive the exact user send path minus the keyboard.
   *  Keystroke injection (wtype) proved non-deterministic — a virtual
   *  keyboard's events can land on whatever surface Hyprland favors. */
  /** Clear every badge/dot locally. Read state never goes back to iMessage. */
  /** Move the conversation by dy pixels — the wheel and the keys share this,
   *  so the bottom-stick (which gates the deferred push reload) behaves the
   *  same whichever way the reader moves. */
  function scrollConversation(dy) {
    placeItem = null
    var max = Math.max(0, flick.contentHeight - flick.height)
    flick.contentY = Math.max(0, Math.min(max, flick.contentY + dy))
    flick.stick = flick.contentY >= max - 4
  }
  // A reload builds every row again (a tapback landing is one), and a reader up in the history must not
  // move for it: the message at the top of the view stays where it is, whatever loads above it or
  // drops off the far end, until the reader scrolls. At the newest message the bottom-stick rules, but
  // for a tapback given there: its pill needs room, and the stick took that from everything above it.
  // The newest row's time goes under the edge instead, until something arrives or the reader scrolls.
  property Item placeItem: null
  property real placeAt: 0
  /** Where the reader is. `list`: what is about to be shown, for a reader at the newest message. */
  function notePlace(list) {
    if (firstLoad || earlierAnchorH >= 0) return null
    if (flick.stick || pinToBottom) {
      var last = bubbles.length > 0 ? String(bubbles[bubbles.length - 1].guid || "") : ""
      if (!placeItem || last === "" || list.length === 0 || String(list[list.length - 1].guid || "") !== last) return null
    }
    return topPlace()
  }
  function topPlace() {
    var items = repeaterItems(bubbleRepeater), i = edgeVisible(flick, items, -1)
    while (i >= 0 && i < items.length && !(items[i] && bubbles[i] && bubbles[i].guid)) i++
    return i >= 0 && i < items.length ? { guid: String(bubbles[i].guid), at: items[i].y - flick.contentY } : null
  }
  function holdPlace(place) {
    placeItem = null
    if (!place) return
    var i = MessageActions.bubbleIndexByGuid(bubbles, place.guid)
    if (i < 0) return
    placeAt = place.at
    placeItem = bubbleRepeater.itemAt(i)
  }
  Connections {
    target: root.placeItem
    // (the row is laid out after it is made, and again as a picture above it finishes)
    function onYChanged() { root.keepPlace() }
  }
  function keepPlace() {
    if (placeItem && !pinToBottom) flick.contentY = Math.max(0, placeItem.y - placeAt)
  }
  /** How large each picture came out, {w, h} by attachment id. A row built again takes its height from
   *  here at once, not from the placeholder until the file is decoded. Written, never bound to. */
  readonly property var pictureSizes: ({})

  /** The wheel's animated twin of scrollConversation: the stick follows where
   *  the glide is HEADING, so a glide toward the newest re-arms it at once
   *  (a new message then snaps to the bottom and ends the glide) and one
   *  away releases it before anything can pull the view back down. */
  function glideConversation(dy, ms) {
    placeItem = null
    var max = Math.max(0, flick.contentHeight - flick.height)
    flick.stick = convGlide.by(dy, ms) >= max - 4
  }
  /** Currently drag-selected bubble TextEdit (if left mouse button is held). */
  property var selectingBubble: null
  /** Extend the active bubble's text selection to the current pointer position
   *  after the conversation scrolls underneath it (edge auto-scroll or wheel). */
  function extendBubbleSelection() {
    var te = selectingBubble
    if (!te || !te.selectPoint || !te.selectPoint.active) return
    var sp = te.selectPoint.point.scenePosition
    var local = te.mapFromItem(null, sp.x, sp.y)
    var x = Math.max(0, Math.min(te.width, local.x))
    var y = Math.max(0, Math.min(te.height, local.y))
    var pos = te.positionAt(x, y)
    if (pos >= 0) te.moveCursorSelection(pos, TextEdit.SelectCharacters)
  }

  /** Smooth mouse-wheel scrolling for one Flickable. by(dy) animates contentY
   *  toward a target clamped to the content; a notch that arrives mid-glide
   *  moves the TARGET (not the current position), so fast spinning
   *  accumulates and never loses distance, and the glide is retargeted rather
   *  than restarted from scratch (the old restarted-easing scheme fought
   *  hi-res wheels). Any contentY write that is not the glide's own (keys,
   *  a jump, the bottom-stick, the scrollbar, a touchpad) cancels it; the
   *  Flickable's own sub-pixel rounding on a contentHeight change does not. */
  component WheelGlide: Item {
    id: glide
    property Flickable flick: null
    property int duration: 180
    property real target: 0
    property real pos: 0
    property real last: 0          // the contentY the glide itself wrote
    property bool writing: false
    readonly property bool running: anim.running
    onPosChanged: { writing = true; flick.contentY = pos; last = flick.contentY; writing = false }
    Connections {
      target: glide.flick
      function onContentYChanged() {
        if (!glide.writing && Math.abs(glide.flick.contentY - glide.last) > 1) anim.stop()
      }
    }
    NumberAnimation { id: anim; target: glide; property: "pos"; easing.type: Easing.OutCubic }
    function stop() { anim.stop() }
    /** Returns the contentY this glide is heading for. `ms` is how long this
     *  one takes (a finger's coast); without it, `duration`. */
    function by(dy, ms) {
      var max = Math.max(0, flick.contentHeight - flick.height)
      var to = Math.max(0, Math.min(max, (anim.running ? target : flick.contentY) + dy))
      var span = ms > 0 ? ms : duration
      anim.stop()
      target = to
      if (span <= 0) flick.contentY = to
      else if (Math.abs(to - flick.contentY) >= 0.5) {
        anim.duration = span
        last = flick.contentY
        anim.from = flick.contentY
        anim.to = to
        anim.start()
      }
      return to
    }
    /** Content above the viewport grew by d (an image decoded): keep the
     *  reader anchored and carry a running glide along instead of dropping it. */
    function shift(d) {
      if (!anim.running) { flick.contentY = Math.max(0, flick.contentY + d); return }
      var to = Math.max(0, target + d)
      anim.stop()
      flick.contentY = Math.max(0, flick.contentY + d)
      target = to
      last = flick.contentY
      anim.from = flick.contentY
      anim.to = to
      anim.start()
    }
  }
  WheelGlide { id: threadGlide; flick: threadFlick; duration: root.smoothWheelDuration }
  WheelGlide { id: convGlide; flick: flick; duration: root.smoothWheelDuration }
  // ---- walking the messages by key. Selecting one takes the keyboard OUT of the draft
  // (historyKeys), so plain letters and arrows are free to act on it, and the draft keeps its
  // caret. While the draft kept the keyboard every action here had to be a Ctrl chord.
  Item {
    id: historyKeys
    objectName: "blipHistoryKeys"
    Keys.onPressed: function(event) { if (root.historyKey(event)) event.accepted = true }
  }
  /** Up from the very start of the draft: the message just above it, which is the newest
   *  unless the reader has scrolled back. */
  function enterBubbles() {
    if (bubbles.length === 0) return
    var edge = edgeVisible(flick, repeaterItems(bubbleRepeater), 1)
    bubbleCursor = edge >= 0 ? edge : bubbles.length - 1
    revealBubbleCursor()
    takeHistoryKeys()
  }
  function takeHistoryKeys() { if (bubbleCursor >= 0) historyKeys.forceActiveFocus() }
  /** The selected message went with a reload: the keyboard must not stay on nothing. */
  function keysToMessages() { historyKeys.forceActiveFocus(); Qt.callLater(root.settleHistoryKeys) }
  function settleHistoryKeys() {
    if (historyKeys.activeFocus && bubbleCursor < 0) composeField.forceActiveFocus()
  }
  /** A key while a message is selected; true when it was one of these. */
  function historyKey(event) {
    if (shareKey(event.key)) return true
    var key = event.key, b = selectedBubble()
    // whose tapbacks they are is up: the next key puts that away, and then does what it always does
    if (tapbackCard.visible && tapbackCard.held && [Qt.Key_Shift, Qt.Key_Control, Qt.Key_Alt, Qt.Key_AltGr, Qt.Key_Meta].indexOf(key) < 0) {
      if (key === Qt.Key_W && event.isAutoRepeat) return true
      tapbackCard.close()
      if (key === Qt.Key_W || key === Qt.Key_Escape || key === Qt.Key_Space || key === Qt.Key_Return || key === Qt.Key_Enter) return true
    }
    if (event.matches(StandardKey.Copy)) { if (b) copyBubble(b); return true }
    if (event.modifiers & Qt.ControlModifier) {
      if (key === Qt.Key_F) { startThreadSearch(); return true }
      // the menu's letters, without opening it
      var shift = !!(event.modifiers & Qt.ShiftModifier), once = b && !event.isAutoRepeat
      if (key === Qt.Key_R) { if (once) saveBubble(b, shift ? "day" : "hour"); return true }
      if (key === Qt.Key_S) { if (once) saveBubble(b, "star"); return true }
      if (key === Qt.Key_Q) { if (once) { if (shift) replyToBubble(b); else if (canQuoteBubble(b)) quoteBubble(b) } return true }
      if (key === Qt.Key_E) { if (shift) { if (once) startEdit(b) } else if (b) openMessageMenuAt(b, bubbleCursorItem); return true }
      return false
    }
    if (event.modifiers & (Qt.AltModifier | Qt.MetaModifier)) return false
    if (event.text === "?") { showShortcuts(); return true }
    var newest = bubbleCursor >= bubbles.length - 1
    if (key === Qt.Key_Up || key === Qt.Key_K) moveBubbleCursor(-1)
    // j stops at the newest, and so does a held Down: one step on is the draft, and the next j
    // would be typed into it
    else if (key === Qt.Key_J || key === Qt.Key_Down) { if (!newest || key === Qt.Key_Down && !event.isAutoRepeat) moveBubbleCursor(1) }
    else if (key === Qt.Key_PageUp || key === Qt.Key_PageDown) {
      var dir = key === Qt.Key_PageUp ? -1 : 1
      if (event.modifiers & Qt.ShiftModifier) moveBubbleCursor(dir)
      else pageBubbles(dir)
    }
    else if (key === Qt.Key_Home || key === Qt.Key_End) { bubbleCursor = key === Qt.Key_Home ? 0 : bubbles.length - 1; revealBubbleCursor() }
    // as in Slack: r reacts, t answers in the thread
    else if (key === Qt.Key_T) { if (b && !event.isAutoRepeat) { if (event.modifiers & Qt.ShiftModifier) sendAsText(b); else replyToBubble(b) } }
    else if (key === Qt.Key_D || key === Qt.Key_Delete) { if (b && !event.isAutoRepeat) askDelete(b) }
    else if (key === Qt.Key_R) { if (b && !event.isAutoRepeat) openMessageMenuAt(b, bubbleCursorItem) }
    else if (key === Qt.Key_E) { if (hasEvent(b) && !event.isAutoRepeat) openEvent("", b) }
    else if (key === Qt.Key_P) { if (b && !event.isAutoRepeat) trackBubble(b) }
    else if (key === Qt.Key_F) { if (b && !event.isAutoRepeat) forwardBubble(b) }
    else if (key === Qt.Key_W) { if (b && !event.isAutoRepeat) showTapbacksOf(b) }
    else if (key === Qt.Key_Space || key === Qt.Key_O) { if (b && !event.isAutoRepeat) openBubble(b) }
    else if (key === Qt.Key_Return || key === Qt.Key_Enter || key === Qt.Key_Escape
             || key === Qt.Key_Tab || key === Qt.Key_Backtab) leaveBubbles()
    else return false
    return true
  }
  /** One message up or down, kept in view. Down past the newest drops the selection
   *  and re-sticks to the bottom, so the conversation follows new messages
   *  again — the reader is back where they started. */
  function moveBubbleCursor(dy) {
    var n = bubbles.length
    if (n === 0) return
    if (bubbleCursor < 0) {
      if (dy > 0) return
      bubbleCursor = n - 1
    } else if (dy > 0 && bubbleCursor >= n - 1) {
      leaveBubbles()
      return
    } else {
      bubbleCursor = Math.max(0, bubbleCursor + dy)
    }
    revealBubbleCursor()
  }
  /** PgUp/PgDn walk the bubbles a screen at a time, from the draft too,
   *  wherever its caret is (they move no caret). PgUp
   *  selects the topmost visible bubble; already there, it pages up first.
   *  PgDn mirrors it with the bottommost, and past the newest leaves. */
  function pageBubbles(dy) {
    if (bubbles.length === 0) return
    var items = repeaterItems(bubbleRepeater)
    var edge = edgeVisible(flick, items, dy)
    if (edge === bubbleCursor && bubbleCursorItem) {
      if (dy > 0 && edge === bubbles.length - 1) { leaveBubbles(); return }
      // Page so the selected row lands at the OPPOSITE edge — a screen with
      // one row of overlap, the way a pager turns a page.
      var it = bubbleCursorItem, margin = Style.space(6)
      scrollConversation(dy < 0 ? it.y + it.height + margin - flick.height - flick.contentY
                                : it.y - margin - flick.headRoom - flick.contentY)
      edge = edgeVisible(flick, items, dy)
    }
    if (edge < 0) return
    bubbleCursor = edge
    revealBubbleCursor()
  }
  function revealBubbleCursor() {
    var it = bubbleCursorItem   // set synchronously by the row's hasCursor binding
    if (!it) return
    var margin = Style.space(6)
    if (it.y < flick.contentY + flick.headRoom + margin)
      scrollConversation(it.y - margin - flick.headRoom - flick.contentY)
    else if (it.y + it.height > flick.contentY + flick.height - margin)
      scrollConversation(it.y + it.height + margin - flick.height - flick.contentY)
  }
  function clearBubbleCursor() { bubbleCursor = -1; bubbleCursorItem = null }
  function restoreBubbleCursor(guid) {
    if (bubbleCursor >= 0) return   // the arrows moved meanwhile
    if (composeField.activeFocus) return   // back in the draft meanwhile: nothing is selected there
    var i = MessageActions.bubbleIndexByGuid(bubbles, guid)
    if (i >= 0) bubbleCursor = i
  }
  /** Out of the selection and back where reading started: newest at the
   *  bottom, stick re-armed, the keyboard in the draft with the caret where it
   *  was. Down past the newest, Enter and Esc all land here. */
  function leaveBubbles() {
    clearBubbleCursor()
    scrollConversation(flick.contentHeight)
    if (historyKeys.activeFocus) composeField.forceActiveFocus()
  }
  function selectedBubble() {
    return bubbleCursor >= 0 && bubbleCursor < bubbles.length ? bubbles[bubbleCursor] : null
  }
  /** Space or o on the selected bubble: its first attachment, else its link card,
   *  else the first URL in its text, else the first address — the same handlers a click reaches. */
  function openBubble(b) {
    if (b.attachments && b.attachments.length > 0) { activateAttachment(b.attachments[0]); return }
    // A link goes to the share sheet, not straight to the browser: the sheet
    // shows the host and the URL and makes opening a deliberate second step.
    var urls = allUrls(b.text)
    if (b.link && b.link.url && urls.indexOf(String(b.link.url)) < 0) urls.unshift(String(b.link.url))
    if (openShare(urls, false)) return
    // An address has nowhere to lead but the map, so it opens there at once.
    var places = AddressLinks.mapLinks(b.html)
    if (places.length > 0) { openLink(places[0]); return }
    if (trackBubble(b)) return
    if (hasEvent(b)) openEvent("", b)
  }
  /** Ctrl+C on the selected bubble: its text, or — for a bubble that is only
   *  a picture — the first image attachment, as an image. */
  function copyBubble(b) {
    var t = String(b.text || "")
    if (t !== "") { copyText(t); return }
    var atts = b.attachments || []
    for (var i = 0; i < atts.length; i++) {
      if (isImageMime(atts[i].mime)) { copyAttachment(atts[i]); return }
    }
  }
  // ---- native replies: replies=on in bridge.conf, the Mac's imsg-reply. The
  // composer holds one target at a time; send() hands it to the send queue.
  readonly property bool repliesOn: hostWidget ? hostWidget.replies === true : false
  property var replyTarget: null
  // The rows that stay sharp while one is answered. None: the message is not loaded, and the banner says which it is.
  readonly property var replyRows: replyTarget && inThread ? MessageActions.replyThread(bubbles, replyTarget.guid) : []
  onActiveChanged: if (root.replyTarget && (!root.active || String(root.active.chat) !== root.replyTarget.chat)) root.replyTarget = null
  function canReplyTo(b) {
    return root.repliesOn && root.online && !!root.active && root.isSendable(root.active) && MessageActions.canReply(b, root.activeIsGroup)
  }
  function startReply(b) {
    var target = MessageActions.replyTarget(b)
    target.chat = String(root.active.chat)
    root.replyTarget = target
    if (target.attachment && root.isImageMime(target.attachment.mime)) root.enqueueFetch(target.attachment, "", true)
    else if (target.attachment) root.enqueuePoster(target.attachment)
    clearBubbleCursor()   // not leaveBubbles(): given up, the list is where the reader left it
    Qt.callLater(function() { composeField.forceActiveFocus() })
  }
  /** t, or Ctrl+Shift+Q: a native reply where the Mac can send one, otherwise a "> quote". */
  function replyToBubble(b) {
    if (root.canReplyTo(b)) root.startReply(b)
    else if (root.canQuoteBubble(b)) root.quoteBubble(b)
  }
  // ---- undo send: unsend=on in bridge.conf, the Mac's imsg-unsend. The menu
  // offers it; the tool refuses past two minutes before it touches Messages.
  readonly property bool unsendOn: hostWidget ? hostWidget.unsend === true : false
  // ---- what was done to a message shows at once; the Mac catches up behind it (message-queue.ts).
  // A refusal takes it back and stays on the message, with the reason, until it is tried again.
  readonly property var acts: hostWidget && hostWidget.acts ? hostWidget.acts : []
  readonly property var refusals: active ? MessageQueue.refusals(acts, String(active.chat)) : ({})
  onActsChanged: showActs()
  function showActs() {
    if (!inThread || !active) return
    var next = MessageQueue.overlay(bubbles, acts, String(active.chat))
    if (next === bubbles) return
    var place = notePlace(next)
    // the selection goes on to the message that takes the place of a deleted one
    if (bubbleCursorGuid !== "" && next.length > 0 && MessageActions.bubbleIndexByGuid(next, bubbleCursorGuid) < 0)
      bubbleCursorGuid = String(next[Math.min(bubbleCursor, next.length - 1)].guid || "")
    bubbles = next
    bubblesJson = JSON.stringify(next)   // the next load brings the same, and builds nothing again
    holdPlace(place)
  }
  // The reason is on the message. The status line has it as well only when that message is not in sight.
  function refusalInSight(guid) {
    var it = bubbleRepeater.itemAt(MessageActions.bubbleIndexByGuid(bubbles, guid))
    if (!it) return false
    var end = it.mapToItem(flick.contentItem, 0, 0).y + it.height
    return end > flick.contentY + (flick.headRoom || 0) && end <= flick.contentY + flick.height + 1
  }
  Timer {
    id: unseenRefusal
    interval: 1200     // the message is back by then
    property var act: null
    onTriggered: {
      var a = act
      act = null
      if (a && root.inThread && root.active && String(root.active.chat) === a.chat && !root.refusalInSight(a.guid))
        root.note = MessageQueue.refusal(a) + ": " + a.reason
    }
  }
  readonly property var typingState: hostWidget ? hostWidget.typingState : ({})
  function isChatTyping(t, stateObj) {
    if (!t) return false
    var st = stateObj !== undefined ? stateObj : root.typingState
    var chat = typeof t === "string" ? t : String(t.chat || "")
    var aliases = typeof t === "string" ? null : (t.aliases || null)
    return TypingState.isChatTyping(st, chat, Date.now(), aliases)
  }
  readonly property bool activeChatTyping: root.inThread && !!root.active
    && TypingState.isChatTyping(root.typingState, String(root.active.chat || ""), Date.now(), root.active.aliases || null)
  function canUnsendTo(b) {
    return root.unsendOn && root.online && !!root.active && MessageActions.canUnsend(b, Date.now())
  }
  function sendUnsend(message) {
    if (hostWidget && root.canUnsendTo(message))
      hostWidget.act({ kind: "unsend", chat: String(root.active.chat), guid: String(message.guid) })
  }
  // ---- a message their phone has yet to get says so after some minutes, and Messages can make a text of it
  // (`sendAsText`). Only an open conversation looks at the clock, and only while it has one.
  property real lateClock: Date.now()
  Timer {
    interval: 15000; repeat: true; triggeredOnStart: true
    running: root.surfaceOpen && root.inThread && root.bubbles.some(function(b) { return b.undelivered === true })
    onTriggered: root.lateClock = Date.now()
  }
  /** "Send as Text Message", or "" when it is not offered. */
  function asText(b) {
    var refused = b ? root.refusals[String(b.guid || "")] : null     // says why, and offers another try itself
    return root.online && root.isLiveSendable(root.active) && !(refused && refused.kind === "text")
      ? MessageActions.sendAsText(b, root.lateClock) : ""
  }
  function sendAsText(b) {
    if (hostWidget && asText(b) !== "")
      hostWidget.act({ kind: "text", chat: String(root.active.chat), guid: String(b.guid), text: String(b.text || "") })
  }
  // ---- deleting: delete=on, the Mac's imsg-delete. It goes from the reader's own devices, so DeleteMessage.qml
  // asks first.
  readonly property bool deletesOn: !!hostWidget && hostWidget.deletes === true
  function canDeleteThis(b) { return root.deletesOn && root.online && !!root.active && MessageActions.canDelete(b) }
  function askDelete(b) { if (canDeleteThis(b)) deleteCard.show(b, historyKeys.activeFocus) }
  /** A message in one line: its words, its page or what kind of file it is. */
  function quotedLine(b) { return MessageActions.replyTarget(b).text }
  function sendDelete(guid) {
    if (!hostWidget || !root.active) return
    var i = MessageActions.bubbleIndexByGuid(root.bubbles, guid), b = i < 0 ? null : root.bubbles[i]
    hostWidget.act({ kind: "delete", chat: String(root.active.chat), guid: guid,
      like: b ? { text: b.text, link: !!b.link, ts: b.ts, from_me: b.from_me === true } : undefined })
  }
  // ---- editing: edit=on, the Mac's imsg-edit. The bubble itself becomes the field
  // (EditBubble.qml). Saved, the new words stand at once; refused, they are kept for Try again and
  // for the next Edit. The draft is not touched. What is typed lives here: a reload builds every bubble again.
  property var editing: null        // {chat, guid}
  property string editWords: ""
  property int editCaret: -1
  property bool editHasKeys: false     // the field has the keyboard, or had it when a reload took it
  readonly property bool editOpen: !!editing && inThread && !!active && String(active.chat) === editing.chat
  readonly property bool editsOn: !!hostWidget && hostWidget.edit === true
  function canEditTo(b) {
    return !!hostWidget && hostWidget.edit === true && root.online && !!root.active && !root.editOpen
      && MessageActions.canEdit(b, Date.now())
      && ["SMS", "RCS"].indexOf(root.sendServiceFor(root.active.chat)) < 0
  }
  function startEdit(b) {
    if (!canEditTo(b)) return
    composeField.forceActiveFocus()   // a peeked conversation is being used now
    var refused = root.refusals[String(b.guid)]
    root.editWords = refused && refused.kind === "edit" ? refused.text : String(b.text || "")
    root.editCaret = -1
    root.editHasKeys = true
    root.note = ""
    root.editing = { chat: String(root.active.chat), guid: String(b.guid) }
  }
  function endEdit() {
    var had = root.editHasKeys
    root.editing = null
    root.editWords = ""
    root.editHasKeys = false
    if (had) root.keysHome()
  }
  function saveEdit(words) {
    var e = root.editing
    if (!e || !hostWidget) return
    var i = MessageActions.bubbleIndexByGuid(root.bubbles, e.guid)
    if (i < 0 || String(root.bubbles[i].text || "").trim() === words) { endEdit(); return }
    var bytes = SendState.messageBytes(words)
    if (bytes < 0) { root.note = "Use valid text with at most 4000 characters"; return }
    endEdit()
    hostWidget.act({ kind: "edit", chat: e.chat, guid: e.guid, text: words })
  }
  function canQuoteBubble(b) {
    return !!b && MessageActions.quoteText(b) !== "" && root.online && root.isSendable(root.active)
  }
  function canSaveBubble(b) { return !!b && !b.retracted && Inbox.validId(b.guid) }
  // Saving and reminding, from the menu or its keys. The keys show nothing of their own, so the
  // status line says what happened, once the saved list has it and not before.
  property var askedSave: null
  function savedRow(guid) { return savedMessages.find(function(r) { return r.guid === guid }) || null }
  function saveBubble(b, action) {
    if (!canSaveBubble(b) || !root.hostWidget) return
    var row = savedRow(b.guid), due = !!row && row.due > 0
    // as the menu's rows read: with a reminder set, r cancels it and there is no R
    if (action === "hour" && due) action = "clear"
    if (action === "day" && due) { root.note = "Reminder already set"; return }
    askedSave = { guid: b.guid, action: action, starred: !!row && row.starred }
    root.hostWidget.saveItem(b.guid, action)
  }
  onSavedMessagesChanged: {
    var ask = askedSave
    if (!ask) return
    var row = savedRow(ask.guid), due = !!row && row.due > 0, starred = !!row && row.starred
    if (ask.action === "star" ? starred === ask.starred : due === (ask.action === "clear")) return
    askedSave = null
    root.note = ask.action === "star" ? (starred ? "saved" : "Removed from Saved")
      : ask.action === "clear" ? "Reminder cancelled"
      : ask.action === "hour" ? "Reminder set for 1 hour" : "Reminder set for 24 hours"
  }
  /** Said once and taken away by itself. */
  function noteBrief(note) {
    return ["copied", "saved", "sent to LocalSend", "Removed from Saved", "Opened audio externally",
            "Send the first message before adding attachments"].indexOf(note) >= 0
      || /^(Saved |saved .* to |Reminder |attached |Replied message is older)/.test(note) || note.indexOf("files attached") > 0
  }
  /** Not a problem. (What is still going on, or to be done, stays until it is over.) */
  function noteCalm(note) {
    return noteBrief(note) || note.indexOf("sending…") === 0 || note === icloudNote
      || ["Creating group…", "Undoing send…", "Saving edit…", "Send the first message to create this group"].indexOf(note) >= 0
  }
  function quoteBubble(b) {
    composeField.text = MessageActions.quotedDraft(b, composeField.text)
    composeField.cursorPosition = composeField.length
    leaveBubbles()
    Qt.callLater(function() { composeField.forceActiveFocus() })
  }
  function markAllRead() {
    if (!root.hostWidget || !root.canMarkAllRead) return
    root.hostWidget.markAllRead()
  }
  /** `u` on a row: Mark as Unread, or Mark as Read when the row is unread.
   *  One key for both, as Messages has one shortcut (Shift-Command-U) and as
   *  the conversation menu has one slot that reads `unread` this same way, so
   *  the key always does what the menu would offer. Both cases of the letter:
   *  Caps Lock must not turn one into the other. */
  function toggleRead(t) {
    if (!t) return
    if (Number(t.unread || 0) > 0) markContextRead(t)
    else markUnread(t)
  }
  function markUnread(t) {
    if (!t || !root.hostWidget || !macAddressable(t)) return
    if (isShowing(t) || (inThread && String(active.chat) === String(t.chat))) back()
    root.hostWidget.markThreadUnread(String(t.chat))
  }

  /** Chip icon for an attachment's mime type. */
  function attachmentIcon(mime) {
    var m = String(mime || "").toLowerCase()
    if (m.indexOf("image/") === 0) return "📷"
    if (m.indexOf("video/") === 0) return "🎬"
    if (m.indexOf("audio/") === 0) return "🎤"
    if (m === "application/pdf") return "📄"
    return "📎"
  }

  // A button at the top: the composer's + and smiley over again, a filled circle with no outline. In
  // the square with an outline that Omarchy's small button draws, the icon had 3 px around it.
  component TopButton: PanelActionButton {
    id: topButton
    property string icon: ""
    size: Style.space(28)
    radius: height / 2
    color: Qt.alpha(_hot || activeFocus ? root.accent : root.foreground, _hot || activeFocus ? 0.28 : 0.15)
    focusable: true
    foreground: root.foreground
    hoverColor: root.accent
    fontFamily: root.fontFamily
    BarIcon { name: topButton.icon; color: root.foreground }
  }

  /** "❤️👍" — the emoji string for a bubble's tapback pill. */
  function tapbackRow(list) {
    var s = ""
    for (var i = 0; i < (list || []).length; i++) s += list[i].emoji
    return s
  }
  // ---- whose tapback is whose (TapbackPeople.qml)
  function tapbackPeople(list) {
    var a = root.active
    return TapbackActions.tapbackPeople(list, !a ? [] : root.activeIsGroup ? a.participants : [{ handle: String(a.handle || a.chat || ""), name: String(a.name || "") }])
  }
  function tapbackNames(list) { return TapbackActions.tapbackSentence(root.tapbackPeople(list)) }
  function pillEntered(pill) { if (!messageMenu.visible && !root.replyTarget) tapbackCard.rest(pill) }
  function pillLeft(pill) { tapbackCard.leave(pill) }
  function pillPressed(pill) { tapbackCard.press(pill) }
  function pillOf(guid) {
    var i = MessageActions.bubbleIndexByGuid(root.bubbles, guid), row = i < 0 ? null : bubbleRepeater.itemAt(i)
    return row ? row.pill : null
  }
  /** w on the selected message, or its menu. The end of the message the pill is on comes into view first. */
  function showTapbacksOf(b) {
    var pill = b ? root.pillOf(String(b.guid || "")) : null
    if (!pill) return
    var y = pill.mapToItem(content, 0, 0).y, margin = Style.space(6)
    if (y < flick.contentY + flick.headRoom + margin) scrollConversation(y - margin - flick.headRoom - flick.contentY)
    else if (y + pill.height > flick.contentY + flick.height - margin) scrollConversation(y + pill.height + margin - flick.height - flick.contentY)
    tapbackCard.show(pill, true)
  }
  /** "2 Replies", under a message that was answered and under the quotation of one. */
  component ReplyCount: Text {
    id: replyLabel
    property var replies: null
    signal pressed()
    opacity: root.replyTarget ? 0 : 1   // the thread is on show
    text: replies ? replies.n + (replies.n === 1 ? " Reply" : " Replies") : ""
    textFormat: Text.PlainText
    color: root.accent
    font.family: root.fontFamily
    font.pixelSize: root.fontCaption
    font.bold: true
    font.underline: countHover.hovered
    Accessible.role: Accessible.Link
    Accessible.name: text
    HoverHandler { id: countHover; cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: replyLabel.pressed() }
  }

  // The tapback pill, on the top corner opposite the tail. One
  // definition for the text bubble and for the attachments: a picture-only
  // message hides its text bubble, so the pill sits on the picture (or the
  // file chip) itself, or the reaction is never seen.
  //
  // It hangs OFF the corner and lies over what carries it by a corner's worth
  // only, overX across and overY down, which leaves the words' corner outside
  // its round end. It used to be placed from its own far corner, a fixed 6 px
  // out and 12 px up, which suited a pill the size of small text; at the
  // emoji's present size most of it lay inside the bubble, over the first
  // word (Jon, 2026-12-16).
  // A pill of many tapbacks grows AWAY from the bubble, but no further out
  // than `reach`: a bubble at its full width leaves a fifth of the row free
  // beside it. What is left of such a pill lies along the bubble's top edge,
  // and less far down than a bubble's top padding, so it stays above the words.
  //
  // One tapback is a circle, and two dots go down from its outer end, as from a
  // thought: Messages' shape, its places and sizes measured on macOS 27.
  component LinkText: Text {
    id: linkText
    signal pressed()
    textFormat: Text.PlainText
    color: root.accent
    font.family: root.fontFamily
    font.pixelSize: root.fontBodySmall
    font.bold: true
    Accessible.role: Accessible.Button
    Accessible.name: text
    Accessible.onPressAction: linkText.pressed()
    MouseArea { anchors.fill: parent; anchors.margins: -Style.space(4); cursorShape: Qt.PointingHandCursor; onClicked: linkText.pressed() }
  }
  component TapbackPill: Rectangle {
    id: pill
    property bool mine: false
    property var tapbacks: []
    property Item row: null       // its message's row, which knows the pill it shows by this
    readonly property string guid: row ? String(row.modelData.guid || "") : ""
    function noteRow() { if (row && visible) row.pill = pill; else if (row && row.pill === pill) row.pill = null }
    onVisibleChanged: noteRow()
    Component.onCompleted: noteRow()
    readonly property real overX: Style.space(16)
    readonly property real reach: Style.space(84)
    // how much of its width lies over what carries it, and how far down
    readonly property real over: Math.max(overX, width - reach)
    readonly property real overY: Style.space(6)
    // how far it stands over the top of what carries it
    readonly property real rise: height - overY
    visible: (tapbacks || []).length > 0
    width: Math.max(height, Math.ceil(pillText.implicitWidth) + Style.space(8))
    height: Math.ceil(pillText.implicitHeight) + Style.space(10)
    radius: height / 2
    // on our own message it is somebody else's, in the grey of their bubbles (solid: it lies over ours)
    color: mine ? Qt.tint(Commons.Color.background, root.theirsFill) : root.mineFill
    z: 2
    // a rim of the background parts it from the bubble, behind all of it, so the dots join on
    Rectangle { z: -2; anchors.fill: parent; anchors.margins: -Style.space(1.5); radius: height / 2; color: Commons.Color.background }
    Repeater {
      model: [{ size: 8, x: 9, y: 12.6 }, { size: 4, x: 14.2, y: 19.2 }]
      Rectangle {
        required property var modelData
        objectName: "blipTapbackDot"
        z: -1
        width: Style.space(modelData.size); height: width; radius: width / 2
        color: pill.color
        // from the middle of the pill's outer end, which is the left one on a sent message
        x: (pill.mine ? pill.height / 2 - Style.space(modelData.x) : pill.width - pill.height / 2 + Style.space(modelData.x)) - width / 2
        y: pill.height / 2 + Style.space(modelData.y) - height / 2
      }
    }
    anchors.top: parent.top
    anchors.topMargin: -rise
    anchors.right: mine ? parent.left : undefined
    anchors.rightMargin: mine ? -over : 0
    anchors.left: mine ? undefined : parent.right
    anchors.leftMargin: mine ? 0 : -over
    Text {
      id: pillText
      anchors.centerIn: parent
      text: root.tapbackRow(pill.tapbacks)
      textFormat: Text.PlainText
      font.pixelSize: root.fontEmoji
    }
    // Whose they are (TapbackPeople.qml): resting on it, or a click. A MouseArea, because it takes its press:
    // under a TapHandler the picture this lies on would open as well. A right-click is still the message's.
    MouseArea {
      objectName: "blipTapbackPress"
      anchors.fill: parent
      enabled: pill.guid !== ""
      acceptedButtons: Qt.LeftButton
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onEntered: root.pillEntered(pill)
      onExited: root.pillLeft(pill)
      onPressed: root.pillPressed(pill)
      Accessible.role: Accessible.Button
      Accessible.name: "Tapbacks: " + root.tapbackNames(pill.tapbacks)
      Accessible.onPressAction: root.pillPressed(pill)
    }
  }
  // The room a row leaves above itself for its pill is the most a pill stands
  // over what carries it, read off one that nobody sees: every pill is one
  // line of emoji, so they are all as tall. The pill's place and the room come
  // from the same height, or the pill stands on the message above.
  TapbackPill { id: pillMeter; visible: false; tapbacks: [{ emoji: "👍" }] }
  readonly property real pillRise: pillMeter.rise

  // ---------------------------------------------------- attachment fetching

  function isImageMime(m) { return String(m || "").trim().toLowerCase().indexOf("image/") === 0 }
  /** Videos drawn and played in the conversation (video-playback.ts takes only these containers). */
  function isVideoMime(m) { return ["video/mp4", "video/quicktime", "video/x-m4v"].indexOf(String(m || "").toLowerCase()) >= 0 }
  /** A video's first frame has a place of its own in attFiles: the video itself may be there as well. */
  function posterKey(att) { return String(att.id || "") + "-poster" }
  /** The picture an attachment is drawn with: itself, or a video's first frame. "" until there is one. */
  function pictureOf(att) {
    if (!att || att.sticker) return ""
    return String((isImageMime(att.mime) ? attFiles[String(att.id || "")] : isVideoMime(att.mime) ? attFiles[posterKey(att)] : "") || "")
  }
  /** Formats that MOVE — they render through AnimatedImage, not Image, and
   *  fetch.ts keeps them off the resampling path that would flatten them.
   *  Mirrors isAnimatedMime() in fetch.ts; keep the two in step. */
  function isAnimatedMime(m) { return String(m || "").toLowerCase() === "image/gif" }
  function linkHost(u) { var m = /^https?:\/\/([^/?#]+)/i.exec(String(u || "")); return (m ? m[1] : String(u || "")).replace(/^www\./, "").toLowerCase() }
  /** Only http(s) ever reaches xdg-open from a card (thread.ts filters too).
   *  Incoming facetime.apple.com join links launch in Blip's standalone app window. */
  /** A click on a link. A web link goes to the browser; a street address (a `geo:` link, which
   *  only address-links.ts makes) goes to the desktop's map. Nothing else is opened. */
  function openLink(u) {
    u = String(u || "")
    if (AddressLinks.isMapLink(u)) { openMap(u); return }
    if (TrackLinks.isTrackLink(u)) { openMap(u); return }      // the same window, on its carrier's page
    if (EventLinks.isEventLink(u)) { openEvent(u, null); return }
    if (!/^https?:\/\//i.test(u)) return
    if (FaceTimeActions.isFaceTimeUrl(u) && hostWidget && hostWidget.openFaceTimeLink(u)) return
    // Open, then FOCUS the default browser's window: Omarchy sets
    // focus_on_activate=false (no focus stealing), so a new tab in an existing
    // browser on another workspace is invisible — "clicking links does
    // nothing" (Fred, 2.1.4). The class is derived from the default handler's
    // .desktop name (brave-browser, firefox, chromium, google-chrome…).
    if (!root.splitView && root.hostWidget && typeof root.hostWidget.close === "function") root.hostWidget.close()
    Quickshell.execDetached(["sh", "-c",
      'xdg-open "$1" >/dev/null 2>&1; b=$(xdg-settings get default-web-browser 2>/dev/null | sed "s/[.]desktop$//" | tr "[:upper:]" "[:lower:]"); [ -n "$b" ] || exit 0; ' +
      focusWindowOf, "blip", u, windowOfClass])
  }
  /** A day or a time in a message: the card that makes an event of it. `b` is the message; a click
   *  names only the link, and the newest message on show that has it is the one. No link ("") is the
   *  message's first day or time that is not over; the card has the others beside it. */
  function openEvent(u, b) {
    for (var i = root.bubbles.length - 1; !b && i >= 0; i--) if (EventLinks.eventLinks(root.bubbles[i].html).indexOf(u) >= 0) b = root.bubbles[i]
    if (!b) return
    var places = AddressLinks.mapLinks(b.html), whens = EventLinks.eventLinks(b.html)
    eventCard.show(u !== "" ? u : whens[EventLinks.firstAhead(whens, Date.now())], EventLinks.eventTitle(b.html, root.active && !root.activeIsGroup ? root.active.name : ""),
                   places.length > 0 ? AddressLinks.mapQuery(places[0]) : "", whens)
  }
  /** p on a message, or its menu's row: the package it names, on its carrier's page. Several are a
   *  list to choose from, by digit, arrow or click. */
  function trackBubble(b) {
    var parcels = TrackLinks.trackLinks(b.html)
    if (parcels.length === 1) openLink(parcels[0])
    else if (parcels.length > 1) {
      trackMenu.parcels = parcels
      var it = bubbleCursorItem, at = it ? it.mapToItem(root, Math.max(0, (it.width - trackMenu.implicitWidth) / 2), it.height)
                                         : Qt.point((width - trackMenu.implicitWidth) / 2, height / 2)
      trackMenu.popup(root, at.x, at.y)
    }
    return parcels.length > 0
  }
  function hasEvent(b) { return !!b && EventLinks.eventLinks(b.html).length > 0 }
  /** The event card has closed: back to the message it was about, when one is selected. */
  function leaveCard() { if (bubbleCursor >= 0) takeHistoryKeys(); else focusDefault() }
  /** The calendar has the event: bring its window forward, and take the popout off it. */
  function eventAdded(reply) {
    if (!reply.app) { root.note = "Saved to Downloads: " + String(reply.saved || ""); return }
    var name = String(reply.wmClass || "").toLowerCase()
    if (name !== "") Quickshell.execDetached(["sh", "-c", 'b=$1; ' + focusWindowOf, "blip", name, windowOfClass])
    if (!root.splitView && root.hostWidget) root.hostWidget.close()
  }
  /** The end of an open: bring forward the window whose class holds $b. */
  readonly property string focusWindowOf:
      'for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do a=$(hyprctl clients -j 2>/dev/null | jq -r --arg b "$b" "$2"); ' +
      '[ -n "$a" ] && { hyprctl dispatch "hl.dsp.focus({ window = \\"address:$a\\" })" >/dev/null 2>&1; exit 0; }; sleep 0.2; done'
  // the jq filter travels as $2 so no quote ever nests inside a QML string
  readonly property string windowOfClass:
      '[.[] | select(((.class // "") | ascii_downcase | contains($b)) or ((.initialClass // "") | ascii_downcase | contains($b)))] | sort_by(.focusHistoryID) | .[0].address // empty'
  // Pick the viewer window xdg-open just mapped (any non-Blip address not in $before, preferring
  // one matching the handler class $b), or — once a new window had time to appear ($fb == "1") —
  // an existing single-instance viewer window matching $b.
  readonly property string viewerWindowOf:
      '($before | split("\n") | map(select(length > 0))) as $old | ' +
      '[.[] | select(((.class // "") == "org.quickshell" and ((.title // "") | test("^Blip"))) | not)] as $all | ' +
      '[$all[] | select(.address as $a | ($old | index($a) | not))] as $fresh | ' +
      '($fresh | map(select($b != "" and (((.class // "") | ascii_downcase | contains($b)) or ((.initialClass // "") | ascii_downcase | contains($b))))) | .[0].address) // ' +
      '($fresh | .[0].address) // ' +
      '(if ($fb == "1" and $b != "") then ($all | map(select(((.class // "") | ascii_downcase | contains($b)) or ((.initialClass // "") | ascii_downcase | contains($b)))) | sort_by(.focusHistoryID) | .[0].address) else empty end) // empty'
  /** What the window's helper is told of a link: a map's address, or a parcel's own link. */
  function windowQuery(u) { return TrackLinks.isTrackLink(u) ? String(u) : AddressLinks.mapQuery(u) }
  function windowFailed(u) { root.note = TrackLinks.isTrackLink(u) ? "Tracking page unavailable. Use Copy tracking number." : "Map unavailable. Use Copy address." }
  // Browser fallback uses the same private handoff as the window.
  function openMapDesktop(u) {
    var query = windowQuery(u)
    if (query === "" || mapBrowserProc.running) return
    mapBrowserProc.command = ["bun", root.mapWindowScript, "--browser"]
    mapBrowserProc.link = u
    mapBrowserProc.stdinEnabled = true
    mapBrowserProc.running = true
    mapBrowserProc.write(query + "\n")
    mapBrowserProc.stdinEnabled = false
  }
  /** An address opens in a window of its own (Jon, 2026-12-16: "a real floating window like 1/4
   *  screen size ... centered in the display", with Blip left open). map-window.ts does it: the
   *  desktop's web map in a browser app window, placed by a Hyprland rule before the browser starts.
   *  It prints one line, what the window's class will hold, which the host needs before the window
   *  opens (that is how it knows the window, and the popout steps aside for it), and then its exit
   *  status says whether the browser started. Anything but 0 is "not here": a map application, a
   *  handler it cannot read, no Hyprland, no browser for an app window. Then the address opens the
   *  desktop's way (`openMapDesktop`), as it did before there was a window, and as it always does
   *  with `map_window=off`. The address goes to the helper on stdin. One click is one map: a click
   *  on the address already on its way (its helper running, or the host waiting for its window) is
   *  the same click again. And one map is on its way at a time, for every view (the host's
   *  `mapBegin`), because two launches waited for together cannot be told apart: a click on another
   *  address meanwhile is held here, the newest one, and started when the host stops waiting and this
   *  view's helper has exited (`mapHeld`). The helper lives as long as the launcher, up to a second,
   *  and the window can be up before then, so the host being free is not enough: a Process that is
   *  still running does not start again. */
  readonly property string mapWindowScript: fetchScript.replace(/fetch\.ts$/, "map-window.ts")
  /** What the map keeps clear of, as the popout says it (`AddressLinks.mapAvoidLine`: its card on its
   *  display). The popout is a layer and is drawn over every window, so a map that reached under the
   *  card was covered by it, and no window can be raised over a layer ("the map window isn't above
   *  the blip window", Jon, 2026-12-16). So the helper puts the map beside the card when the centre
   *  is under it. "" in the window, which the map simply opens over. */
  property string mapAvoid: ""
  /** The map link of a click held while another map was on its way, "" when none is. */
  property string mapHeld: ""
  /** The map link this view started last, and the host's number for that launch. */
  property string mapSent: ""
  property int mapSentLaunch: 0
  function openMap(u) {
    var query = windowQuery(u)
    if (query === "") return
    if (!(root.hostWidget && (TrackLinks.isTrackLink(u) ? root.hostWidget.trackWindow : root.hostWidget.mapWindow) === true)) { openMapDesktop(u); return }
    var link = TrackLinks.isTrackLink(u) ? query : AddressLinks.mapHref(query)
    if (link === root.mapSent && (mapWindowProc.running || root.hostWidget.mapLaunch === root.mapSentLaunch)) {
      root.mapHeld = ""                               // the newest click is the one on its way
      return
    }
    if (mapWindowProc.running) { root.mapHeld = link; return }
    var launch = root.hostWidget.mapBegin()
    if (!(launch > 0)) { root.mapHeld = link; return }
    root.mapSent = link
    root.mapSentLaunch = launch
    mapWindowProc.launch = launch
    mapWindowProc.link = link
    mapWindowProc.sawExit = false
    mapWindowProc.command = ["bun", root.mapWindowScript]
    mapWindowProc.stdinEnabled = true
    mapWindowProc.running = true
    mapWindowProc.write(query + "\n" + (root.mapAvoid !== "" ? root.mapAvoid + "\n" : ""))
    mapWindowProc.stdinEnabled = false
  }
  function mapWindowSaid(line) {
    var stem = "", at = null
    try { var said = JSON.parse(String(line)); stem = String(said["class"] || ""); at = said["at"] } catch (e) { stem = "" }
    if (root.hostWidget && stem !== "") root.hostWidget.mapOpening(mapWindowProc.launch, stem, at)
  }
  function mapWindowDone(code) {
    var link = mapWindowProc.link, launch = mapWindowProc.launch
    mapWindowProc.link = ""
    mapWindowProc.launch = 0
    if (root.mapHeld !== "") Qt.callLater(root.mapHeldGo)
    if (link === "" || code === 0) return
    if (root.hostWidget) root.hostWidget.mapEnd(launch)
    if (code === 3) openMapDesktop(link)
    else windowFailed(link)
  }
  // The host stopped waiting for a map: a click held meanwhile is started, a turn later, once this
  // view's helper has exited too (mapWindowDone asks again then). Started in the handler it would
  // change `mapBusy` while that change is still being told, which Qt refuses as a binding loop and
  // leaves `mapBusy` false with a launch waited for. Every view hears it, and the first to ask the
  // host for a launch has it; another one keeps its click held.
  Connections {
    target: root.hostWidget
    ignoreUnknownSignals: true
    function onMapBusyChanged() { if (root.mapHeld !== "" && !root.hostWidget.mapBusy) Qt.callLater(root.mapHeldGo) }
  }
  function mapHeldGo() {
    if (root.mapHeld === "" || !root.hostWidget || root.hostWidget.mapBusy || mapWindowProc.running) return
    var link = root.mapHeld
    root.mapHeld = ""
    root.openMap(link)
  }


  // ---------------------------------------------------- contact photos
  // Sidebar avatars: `imsg avatar <handle>` via avatar.ts (7-day cache, negative
  // markers). One request in flight; rows ask on creation; groups never ask.
  readonly property string avatarScript: fetchScript.replace(/fetch\.ts$/, "avatar.ts")
  // ---- link previews for URLs Messages never decorated
  // Apple builds an LPLinkMetadata balloon for some links and not others (on
  // this Mac: 7 of 27). linkpreview.ts fetches the page's own Open Graph card
  // for the rest, so a bare URL still shows its picture and title.
  property var linkCards: ({})       // url → {title,summary,image,host}, null = none
  readonly property bool previewsOn: !hostWidget || hostWidget.linkPreviews !== false
  property var previewQueue: []
  CardTints { id: cardTints }
  property var previewMine: ({})     // url → true: a link the reader sent, whose card the Mac may make
  function requestPreview(url, mine) {
    url = String(url || "")
    if (url === "" || !/^https?:\/\//i.test(url)) return
    if (mine === true) previewMine[url] = true
    if (linkCards[url] !== undefined || previewQueue.indexOf(url) >= 0) return
    previewQueue.push(url)
    pumpPreview()
  }
  function pumpPreview() {
    if (previewProc.running || previewProc.url !== "" || previewQueue.length === 0) return
    previewProc.runId += 1
    previewProc.url = previewQueue.shift()
    previewProc.reply = ""
    previewProc.sawExit = false
    // The URL is message content: stdin, never argv (Astra #6).
    previewProc.command = ["bun", root.previewScript, "--stdin"]
    previewProc.stdinEnabled = true
    previewProc.running = true
    previewProc.write(previewProc.url + (previewMine[previewProc.url] ? "\nmine" : ""))
    previewProc.stdinEnabled = false
  }
  Process {
    id: mapBrowserProc
    property string link: ""
    onExited: function(code) {
      if (code !== 0) root.windowFailed(link)
    }
  }
  Process {
    id: mapWindowProc
    property string link: ""        // the map link being opened, "" when none is
    property int launch: 0          // its number from the host (mapBegin), 0 when none
    property bool sawExit: false
    stdout: SplitParser { onRead: function(line) { root.mapWindowSaid(line) } }
    // a helper that could not be started at all never says it exited
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!mapWindowProc.sawExit && !mapWindowProc.running) root.mapWindowDone(-1)
    })
    onExited: function(exitCode) {
      mapWindowProc.sawExit = true
      root.mapWindowDone(exitCode)
    }
    Component.onDestruction: {
      if (launch > 0 && root.hostWidget && root.hostWidget.mapAwaited === "")
        root.hostWidget.mapEnd(launch)
    }
  }
  Process {
    id: previewProc
    property int runId: 0
    property string url: ""
    property string reply: ""
    property bool sawExit: false
    stdout: StdioCollector { onStreamFinished: previewProc.reply = text }
    function settle(runId) {
      if (runId !== previewProc.runId || previewProc.running) return
      var u = previewProc.url
      if (u === "") return
      var raw = previewProc.reply
      previewProc.url = ""
      previewProc.reply = ""
      var card = null
      try {
        var d = JSON.parse(raw.trim())
        if (d.ok === true) card = { title: String(d.title || ""), summary: String(d.summary || ""),
                                    image: String(d.image || ""), url: String(d.url || u), icon: d.icon === true, badge: String(d.badge || ""), post: d.post === true }
      } catch (e) {}
      var m = Object.assign({}, root.linkCards)
      m[u] = card
      root.linkCards = m
      Qt.callLater(root.pumpPreview)
    }
    onRunningChanged: if (!running) {
      var id = previewProc.runId
      Qt.callLater(function() {
        if (id === previewProc.runId && !previewProc.sawExit && !previewProc.running && previewProc.url !== "") previewProc.settle(id)
      })
    }
    onExited: {
      previewProc.sawExit = true
      var id = previewProc.runId
      Qt.callLater(function() { previewProc.settle(id) })
    }
  }

  // handle → file:// url, "" = no photo. Lives on the host (BarWidget.avatarCache)
  // like the drafts: the app window is rebuilt on every show, and a map kept
  // here started empty each time, so every SUPER+M fetched every photo again.
  property var localAvatarFiles: ({})
  readonly property var avatarFiles: hostWidget ? hostWidget.avatarCache : localAvatarFiles
  function putAvatarFiles(m) {
    if (hostWidget) hostWidget.avatarCache = m
    else localAvatarFiles = m
  }
  function setAvatar(handle, url) {
    var m = Object.assign({}, root.avatarFiles)
    m[handle] = url
    root.putAvatarFiles(m)
  }
  property var avatarQueue: []
  property var avatarInFlight: []
  function requestAvatar(handle) {
    handle = String(handle || "")
    if (handle === "") return          // groups are welcome: avatar.ts asks for the group's own photo
    if (avatarFiles[handle] !== undefined || avatarQueue.indexOf(handle) >= 0 || avatarInFlight.indexOf(handle) >= 0) return
    avatarQueue.push(handle)
    // Rows ask as they are created; callLater lets one frame's worth of rows
    // share a single batch instead of the first row going alone.
    Qt.callLater(root.pumpAvatar)
  }
  // Letters stick in avatarFiles as "". Opening the panel/window again drops
  // those and re-asks, so a photo set a few minutes ago is not stuck until tomorrow.
  function retryBareAvatars() {
    var m = Object.assign({}, root.avatarFiles)
    var keys = []
    for (var k in m) {
      if (m[k] === "") { keys.push(k); delete m[k] }
    }
    if (keys.length === 0) return
    root.putAvatarFiles(m)
    for (var i = 0; i < keys.length; i++) root.requestAvatar(keys[i])
  }
  onSurfaceOpenChanged: {
    if (surfaceOpen) root.retryBareAvatars()
    // Closed: drop the rows scrolling built, so the next open is cheap again.
    else rowBudget = rowBatch
    // windowgoto can call openThread before win.visible flips true; recover if the first load was dropped.
    if (surfaceOpen && root.inThread && !root.rendered && !root.loading && root.active
        && (typeof NewConversation === "undefined" || !NewConversation.isDraftChat(root.active.chat)))
      root.requestThreadLoad(String(root.active.chat))
    // (and a landing nobody acted on: a closed list has no cursor to keep)
    if (!surfaceOpen) root.endLanding()
    // One being recorded stops too, and waits in the draft: a microphone never stays open out of sight.
    if (!surfaceOpen) voiceRecorder.finish()
    // Closing the surface stops a voice message (Fred, 2026-09-26: it kept
    // talking after he clicked away) and dismisses transient sheets/menus.
    if (!surfaceOpen) root.stopAudio()
    // Each by itself: in a window that is gone a sheet says it is not visible, and would come back with it.
    if (!surfaceOpen) { shortcutSheet.close(); settingsSheet.close(); inbox.close() }
    if (!surfaceOpen) quickLook.close()
    if (!surfaceOpen) eventCard.close()
    if (!surfaceOpen && typeof root.dismissTransients === "function") root.dismissTransients()
  }
  function pumpAvatar() {
    if (avatarProc.running || root.avatarInFlight.length > 0 || avatarQueue.length === 0) return
    avatarProc.runId += 1
    avatarInFlight = avatarQueue.slice(0, 1024)
    avatarQueue = avatarQueue.slice(avatarInFlight.length)
    // One process answers the whole batch: disk hits first, the Mac only for
    // the rest. --retry trusts a "no photo" marker for 15 minutes rather than
    // a day, so a picture set after the first ask still shows up. Handles go
    // on stdin, one per line.
    avatarProc.command = ["bun", root.avatarScript, "--batch", "--retry"]
    avatarProc.stdinEnabled = true
    avatarProc.running = true
    avatarProc.write(avatarInFlight.join("\n") + "\n")
    avatarProc.stdinEnabled = false
  }
  Process {
    id: avatarProc
    property int runId: 0
    // One JSON line per handle, as each is answered, so cached photos land
    // while the misses still wait on the Mac. The handle rides in the line.
    stdout: SplitParser {
      onRead: function(line) {
        try {
          var d = JSON.parse(String(line))
          if (typeof d.handle === "string" && root.avatarInFlight.indexOf(d.handle) >= 0)
            root.setAvatar(d.handle, d.ok === true ? String(d.url || "") : "")
        } catch (e) {}
      }
    }
    onExited: {
      var id = avatarProc.runId
      Qt.callLater(function() {
        if (id !== avatarProc.runId || avatarProc.running) return
        // Anything the run never answered (it crashed, bun is missing) becomes
        // letters, which the next open retries, instead of never being asked again.
        var m = null
        for (var i = 0; i < root.avatarInFlight.length; i++) {
          var h = root.avatarInFlight[i]
          if (root.avatarFiles[h] === undefined) { m = m || Object.assign({}, root.avatarFiles); m[h] = "" }
        }
        if (m) root.putAvatarFiles(m)
        root.avatarInFlight = []
        Qt.callLater(root.pumpAvatar)
      })
    }
  }
  // Exactly one inline audio message plays. A paused source keeps its
  // position; leaving the conversation resets every player and pending intent.
  property bool audioMuted: false // synthetic demo/test playback only
  property string playingAudio: ""
  property bool audioPlaying: false
  property int audioResetToken: 0
  property string pendingAudioId: ""
  property string pendingAudioChat: ""
  Loader {
    id: audioPlayback
    active: root.playingAudio !== ""
    source: "AudioPlayback.qml"
    onStatusChanged: {
      if (status === Loader.Error && root.playingAudio !== "") {
        var id = root.playingAudio
        var metadata = (root.attMetrics[id] || {}).audio
        if (metadata && metadata.externalDemuxer) root.playExternalAudio(metadata.externalDemuxer, String(root.attFiles[id] || ""))
        else {
          var mine = root.draftVoice(id) !== ""
          root.stopAudio()
          root.note = mine ? "Playing it here needs Qt Multimedia. It can still be sent" : "Audio preview unavailable — right-click to save"
        }
      }
    }
    onLoaded: {
      item.source = Qt.binding(function() { return root.draftVoice(root.playingAudio) || ((root.attMetrics[root.playingAudio] || {}).audio || {}).playbackUrl || "" })
      item.playing = Qt.binding(function() { return root.audioPlaying })
      item.muted = Qt.binding(function() { return root.audioMuted })
      item.resetToken = Qt.binding(function() { return root.audioResetToken })
    }
  }
  Connections {
    target: audioPlayback.item
    function onPlaybackEnded() { root.audioPlaying = false }
    function onPlaybackFailed() { root.failAudio(root.playingAudio) }
  }
  // ---- a video plays in its bubble. As with a voice message there is one player, and it is the view's, not
  // the bubble's: a reload builds every bubble again and must not stop what plays. The bubble that shows it
  // only lends the surface it is drawn on. Whatever stops a voice message stops a video (stopAudio).
  property string playingVideo: ""
  property bool videoPlaying: false
  property bool videoMuted: false
  property string pendingVideoId: ""
  property string pendingVideoChat: ""
  readonly property bool videoReady: videoPlayer.item !== null && videoPlayer.item.ready
  Loader {
    id: videoPlayer
    active: root.playingVideo !== ""
    source: "AudioPlayback.qml"
    onStatusChanged: if (status === Loader.Error && root.playingVideo !== "") root.playVideoElsewhere()
    onLoaded: {
      item.source = Qt.binding(function() { return ((root.attMetrics[root.playingVideo] || {}).video || {}).playbackUrl || "" })
      item.playing = Qt.binding(function() { return root.videoPlaying })
      item.muted = Qt.binding(function() { return root.videoMuted || root.audioMuted })
    }
  }
  Connections {
    target: videoPlayer.item
    function onPlaybackEnded() { root.stopVideo() }   // back to its first frame
    function onPlaybackFailed() { root.playVideoElsewhere() }
  }
  function toggleVideo(att) {
    var id = String(att.id || "")
    if (id === "" || !root.inThread || !root.surfaceOpen) return
    if (root.pendingVideoId === id) { root.stopVideo(); return }
    if (root.playingVideo === id) { root.videoPlaying = !root.videoPlaying; return }
    root.stopAudio()
    root.pendingVideoId = id
    root.pendingVideoChat = String(root.active.chat)
    root.enqueueFetch(att, "video-play", false)
  }
  function settleVideoFetch(id, ok, error) {
    if (id === "" || root.pendingVideoId !== id) return
    var belongsHere = root.surfaceOpen && root.inThread && String(root.active.chat) === root.pendingVideoChat
    root.pendingVideoId = ""
    root.pendingVideoChat = ""
    if (!belongsHere) return
    if (!ok) { root.note = "fetch failed — " + String(error || "could not load the video").replace(/^error:\s*/, ""); return }
    var video = (root.attMetrics[id] || {}).video
    if (!video || video.playable !== true) {
      var u = String(root.attFiles[id] || "")
      if (u !== "") root.openInViewer(u)
      return
    }
    root.playingVideo = id
    root.videoPlaying = true
  }
  /** What cannot be played here is still the desktop's player's to open. */
  function playVideoElsewhere() {
    var url = String(root.attFiles[root.playingVideo] || "")
    root.stopVideo()
    if (url !== "") root.openInViewer(url)
  }
  function stopVideo() {
    root.videoPlaying = false
    root.playingVideo = ""
    root.pendingVideoId = ""
    root.pendingVideoChat = ""
  }
  /** A click on what is drawn in a bubble, and Space or o on the selected one: a video plays there. */
  function activateAttachment(att) {
    if (isVideoMime(att.mime) && pictureOf(att) !== "") toggleVideo(att)
    else openAttachment(att)
  }
  function toggleAudio(att) {
    var id = String(att.id || "")
    if (id === "" || !root.inThread || !root.surfaceOpen) return
    if (root.pendingAudioId === id) { root.stopAudio(); return }
    if (root.playingAudio === id && root.attFiles[id]) {
      root.audioPlaying = !root.audioPlaying
      return
    }
    root.stopAudio()
    root.pendingAudioId = id
    root.pendingAudioChat = String(root.active.chat)
    // Fetch again before a fresh play: the cache may have been evicted.
    // An in-flight auto-fetch also satisfies this captured play intent.
    root.enqueueFetch(att, "audio-play", false)
  }
  // ---- what a voice message says (transcripts=on). The file is fetched as for a play, then BarWidget's
  // Transcripts asks Voxtype, once, when it is asked for: opening a conversation never does.
  readonly property var transcriptStore: hostWidget && hostWidget.transcriptStore ? hostWidget.transcriptStore : null
  readonly property bool transcriptsOffered: !!transcriptStore && transcriptStore.offered === true
  property var transcriptFetches: ({})
  onIcloudOnChanged: if (!icloudOn) transcriptFetches = ({})   // what waited on the Mac was dropped with it
  function askTranscript(att) {
    var id = String(att.id || "")
    if (id === "" || !transcriptsOffered || transcriptFetches[id]) return
    var asked = Object.assign({}, transcriptFetches)
    asked[id] = true
    transcriptFetches = asked
    enqueueFetch(att, "transcribe", false)
  }
  function settleTranscriptFetch(id, ok) {
    if (!transcriptFetches[id]) return
    var asked = Object.assign({}, transcriptFetches)
    delete asked[id]
    transcriptFetches = asked
    if (ok && transcriptStore) transcriptStore.add(id, String(attFiles[id] || ""))
  }
  function settleAudioFetch(id, ok, error) {
    root.settleTranscriptFetch(id, ok)
    if (root.pendingAudioId !== id) return
    var belongsHere = root.surfaceOpen && root.inThread
      && String(root.active.chat) === root.pendingAudioChat
    root.pendingAudioId = ""
    root.pendingAudioChat = ""
    if (ok && belongsHere && root.attFiles[id]) {
      var metadata = (root.attMetrics[id] || {}).audio
      if (metadata && metadata.playable === true) {
        root.playingAudio = id
        root.audioPlaying = true
      } else if (metadata && metadata.externalDemuxer) {
        root.playExternalAudio(metadata.externalDemuxer, String(root.attFiles[id]))
        root.note = "Opened audio externally"
      } else root.note = "Audio preview unavailable — right-click to save the file"
    } else if (!ok && belongsHere) {
      // Play can attach to an automatic fetch whose action remains empty.
      // Its captured intent still deserves the failure reason before clearing.
      root.note = "fetch failed — " + String(error || "could not load audio message").replace(/^error:\s*/, "")
    }
  }
  function failAudio(id) {
    var requested = root.playingAudio === id || root.pendingAudioId === id
    if (requested) root.stopAudio()
    // Clear the source so retry reloads even when the cache URL is unchanged.
    var files = Object.assign({}, root.attFiles)
    files[id] = ""
    root.attFiles = files
    if (requested) root.note = root.draftVoice(id) !== "" ? "Could not play the recording" : "Could not play this audio message — try again or save the file"
  }
  function playExternalAudio(format, path) {
    root.stopAudio()
    externalAudio.command = ["mpv", "--no-video", "--demuxer=lavf", "--demuxer-lavf-format=" + format, "--", path]
    externalAudio.running = true
  }
  Process { id: externalAudio }
  function stopAudio() {
    root.stopVideo()
    externalAudio.running = false
    root.audioPlaying = false
    root.playingAudio = ""
    root.pendingAudioId = ""
    root.pendingAudioChat = ""
    root.audioResetToken++
  }
  Component.onDestruction: {
    root.stopAudio()
    // Closing a detached window can interrupt a request already sent over SSH.
    if (hostWidget && hostWidget.uncertainSends && root.sendLocalId !== "") {
      var interrupted = root.pendingSends.filter(function(p) { return p.localId === root.sendLocalId })
      hostWidget.uncertainSends = Inbox.recoveries(hostWidget.uncertainSends, [],
        SendState.markSendFailed(interrupted, root.sendLocalId, SendState.UNCONFIRMED), SendState.UNCONFIRMED)
    }
  }

  /** Only safe allowlisted media/documents are handed to xdg-open (never .bin
   *  fallbacks or SVG). Shares the exact list with MessageActions.saveableMime. */
  function openableMime(m) {
    return MessageActions.openableMime(m)
  }

  /** action: "" = just cache it, "open" = xdg-open when it lands, "copy" =
   *  put it on the clipboard when it lands, "save" = hand the original to
   *  save-attachment.ts (picker, then a copy that never overwrites). */
  function enqueueFetch(att, action, auto) {
    var id = String(att.id || "")
    var act = action || ""
    // A user gesture (open/copy/save/play) while an auto-fetch for the same id is in flight
    // must not be dropped: queue it at the front so it runs as soon as the current fetch ends.
    if (id === "" || fetchingId === id && (!act || act === fetchJobAction)) return
    if (attFiles[id] !== undefined && !act) return
    var job = { id: id, name: String(att.name || "file"), mime: String(att.mime || ""), sticker: !!att.sticker, action: act,
                auto: auto === true, bytes: att.bytes, chat: root.active ? String(root.active.chat) : "" }
    if (downloads.holds(id)) { downloads.add(job); return }
    for (var i = 0; i < fetchQueue.length; i++) {
      if (fetchQueue[i].id === id) {
        // A gesture on a queued auto-pull wants the ORIGINAL: drop the
        // transfer cap, or a save is handed the -prev- preview it refuses.
        if (act) {
          fetchQueue[i].action = act; fetchQueue[i].auto = false
          if (i > 0) fetchQueue.unshift(fetchQueue.splice(i, 1)[0])
        }
        return
      }
    }
    if (act) fetchQueue.unshift(job)
    else fetchQueue.push(job)
    pumpFetch()
  }

  /** A video's first frame, made on the Mac. One that cannot be had leaves the file's name, without a mark. */
  function enqueuePoster(att) {
    var bytes = att.bytes
    if (!isVideoMime(att.mime) || att.sticker || String(att.id || "") === "") return
    if (typeof bytes !== "number" || bytes <= 0 || bytes > root.videoMaxSource) return
    var key = posterKey(att)
    if (attFiles[key] !== undefined || fetchingId === key || downloads.holds(key) || fetchQueue.some(function(job) { return job.id === key })) return
    fetchQueue.push({ id: key, source: String(att.id), name: String(att.name || "video"), mime: String(att.mime),
                      sticker: false, action: "", auto: true, poster: true, bytes: bytes, chat: root.active ? String(root.active.chat) : "" })
    pumpFetch()
  }

  // ---- a file the Mac does not have: its Messages gets it back from iCloud, and it is fetched again as it was
  // asked for (missing-files.ts). icloud_attachments=on; without it the file has its ⚠ at once.
  readonly property bool icloudOn: !!hostWidget && hostWidget.icloudAttachments === true
  readonly property string icloudNote: "getting it from iCloud…"
  AttachmentDownloads {
    id: downloads
    allowed: root.icloudOn
    binDir: root.hostWidget ? String(root.hostWidget.binDir || "") : ""
    chat: root.active ? String(root.active.chat) : ""
    place: flick.contentY
    inSight: root.fileInSight
    // a glance at a conversation with something new in it leaves it alone on the Mac as well
    held: !root.surfaceOpen || !root.inThread || !root.online || root.peeking && Number(root.active.unread || 0) > 0
    onLanded: function(job) { root.fileThere(job) }
    onRefused: function(job, why) { root.fileRefused(job, why) }
  }
  function askForFile(job) {
    if (!root.icloudOn || !job || !MissingFiles.canAsk(job)) return false
    downloads.add(job)
    if (job.action !== "") root.note = root.icloudNote
    return true
  }
  function fileInSight(id) {
    for (var i = 0; i < bubbles.length; i++) {
      if (!(bubbles[i].attachments || []).concat(bubbles[i].replyAttachment || []).some(function(a) { return String(a.id) === id })) continue
      var row = bubbleRepeater.itemAt(i)
      var top = row ? row.mapToItem(flick.contentItem, 0, 0).y : 0
      if (row && top + row.height > flick.contentY + flick.headRoom && top < flick.contentY + flick.height) return true
    }
    return false
  }
  function fileThere(job) {
    if (root.note === root.icloudNote) root.note = ""
    fetchQueue.unshift(job)
    // while the file was away its first frame could not be made either
    if (job.poster !== true && root.attFiles[posterKey(job)] === "") {
      var files = Object.assign({}, root.attFiles)
      delete files[posterKey(job)]
      root.attFiles = files
      enqueuePoster(job)
    }
    pumpFetch()
  }
  function fileRefused(job, why) {
    if (!root.attFiles[job.id]) {
      var files = Object.assign({}, root.attFiles)
      files[job.id] = ""
      root.attFiles = files
    }
    root.settleAudioFetch(job.id, false, why)
    root.settleVideoFetch(job.id, false, why)
    if (job.action !== "") root.note = "fetch failed — " + why
  }

  property var fetchJob: null
  property bool fetchJobSticker: false
  property string fetchJobAction: ""
  property string fetchJobMime: ""
  property string fetchJobName: ""
  function pumpFetch() {
    if (fetchProc.running || root.fetchingId !== "" || fetchQueue.length === 0) return
    var job = fetchQueue.shift()
    fetchProc.runId += 1
    fetchJob = job
    fetchingId = job.id
    fetchJobAction = job.action
    fetchJobMime = job.mime
    fetchJobName = job.name
    fetchJobSticker = job.sticker === true
    fetchProc.sawExit = false
    fetchProc.streamDone = false
    // Auto-pulls carry a hard transfer cap: claimed metadata is not the limit.
    fetchProc.command = ["bun", root.fetchScript, job.source || job.id, job.name, job.mime, job.auto ? "5242880" : ""]
      .concat(job.sticker ? ["--sticker"] : job.poster ? ["--poster"] : job.action === "video-play" ? ["--play"] : [])
    fetchProc.running = true
  }

  /** Images ≤ 5 MB in the open conversation fetch themselves (Fred's call —
   *  it's what makes the panel feel like Messages, and cached hits are free). */
  /** Source-size ceiling for an auto-fetch. Bigger than any photo a phone
   *  produces, small enough that a raw camera dump is still a click. */
  readonly property int autoFetchMaxSource: 32 * 1024 * 1024
  /** The bridge's own ceiling. A first frame of a longer video would promise what cannot be fetched. */
  readonly property int videoMaxSource: 100 * 1024 * 1024
  function autoFetchImages() {
    if (!inThread) return
    var answered = bubbles.map(function(b) { return String(b.replyGuid || "") })
    for (var i = 0; i < bubbles.length; i++) {
      var atts = (bubbles[i].attachments || []).concat((bubbles[i].stickers || []).map(function(sticker) { return sticker.attachment }))
      var replied = bubbles[i].replyAttachment
      if (replied && isImageMime(replied.mime) && typeof replied.bytes === "number" && replied.bytes > 0 && replied.bytes <= root.autoFetchMaxSource) enqueueFetch(replied, "", true)
      if (replied) enqueuePoster(replied)
      for (var j = 0; j < atts.length; j++) {
        enqueuePoster(atts[j])
        // Bytes must be KNOWN — null/0 must not slip through and auto-pull
        // something the click-path 100 MB ceiling would allow. The SOURCE cap
        // is generous because the Mac resamples an auto-fetch to 1600 px
        // before sending: the old 5 MB gate was measured against the source,
        // while sips turns a 5.07 MB HEIC into a 7.80 MB JPEG, so full-size
        // iPhone photos were rejected at both ends and simply never appeared.
        var b = atts[j].bytes
        if ((isImageMime(atts[j].mime) || (atts[j].sticker && String(atts[j].mime || "").indexOf("video/") === 0)) && typeof b === "number" && b > 0 && b <= root.autoFetchMaxSource)
          enqueueFetch(atts[j], "", true)
      }
      // link-card preview PNGs are small; the auto-fetch transfer cap bounds them
      var l = bubbles[i].link
      if (l && l.image_id) enqueueFetch({ id: String(l.image_id), name: "preview.png", mime: "image/png", bytes: 0 }, "", true)
      // the site's icon: beside a post, and in the quotation a reply has of a page
      if (l && l.icon_id && (l.post || (bubbles[i].guid && answered.indexOf(String(bubbles[i].guid)) !== -1))) enqueueFetch({ id: String(l.icon_id), name: "icon.png", mime: "image/png", bytes: 0 }, "", true)
    }
  }

  /** Chip/image click: fetch-then-open. ALWAYS round-trips fetch.ts, even
   *  when attFiles already has a url — the LRU may have evicted the file
   *  since (Codex finding #5); a cache hit is instant anyway. */
  function stickerLoading(id) {
    return id !== "" && (root.fetchingId === id || root.fetchQueue.some(function(job) { return job.id === id }))
  }
  function activateSticker(att) {
    var id = String(att.id || "")
    if (!id) return
    if (!root.attFiles[id]) root.enqueueFetch(att, "preview", true)
    else root.openAttachment(att)
  }
  /** The desktop's own viewer or player, for a file openableMime has let through.
   *  Closes the bar popout (its WlrLayer.Overlay sits above every window) and focuses + raises
   *  the viewer window in Hyprland so it never opens behind Blip under focus_on_activate=false. */
  function openInViewer(url) {
    var target = String(url || "")
    if (target === "") return
    var filePath = target
    if (target.indexOf("file://") === 0) {
      var stripped = target.replace(/^file:\/\/(?:localhost)?/, "")
      try { filePath = decodeURIComponent(stripped) } catch (e) { filePath = stripped }
    }
    if (!root.splitView && root.hostWidget && typeof root.hostWidget.close === "function") root.hostWidget.close()
    Quickshell.execDetached(["sh", "-c",
      'before=$(hyprctl clients -j 2>/dev/null | jq -r ".[].address" 2>/dev/null); ' +
      'xdg-open "$1" >/dev/null 2>&1 & ' +
      'command -v hyprctl >/dev/null 2>&1 && command -v jq >/dev/null 2>&1 || exit 0; ' +
      'm=$([ -n "$2" ] && xdg-mime query filetype "$2" 2>/dev/null); ' +
      'd=$([ -n "$m" ] && xdg-mime query default "$m" 2>/dev/null); ' +
      'b=""; ' +
      'if [ -n "$d" ]; then ' +
      '  for dir in "${XDG_DATA_HOME:-$HOME/.local/share}/applications" /usr/local/share/applications /usr/share/applications; do ' +
      '    [ -f "$dir/$d" ] || continue; ' +
      '    b=$(sed -n "s/^StartupWMClass=//p" "$dir/$d" | head -1); break; ' +
      '  done; ' +
      '  [ -z "$b" ] && b=${d%.desktop}; ' +
      '  b=$(printf "%s" "$b" | tr "[:upper:]" "[:lower:]"); ' +
      'fi; ' +
      'for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do ' +
      '  sleep 0.15; ' +
      '  fb=0; [ "$i" -ge 4 ] && fb=1; ' +
      '  a=$(hyprctl clients -j 2>/dev/null | jq -r --arg before "$before" --arg b "$b" --arg fb "$fb" "$3" 2>/dev/null); ' +
      '  if [ -n "$a" ]; then ' +
      '    hyprctl dispatch "hl.dsp.focus({ window = \\"address:$a\\" })" >/dev/null 2>&1; ' +
      '    hyprctl dispatch "hl.dsp.window.bring_to_top()" >/dev/null 2>&1; ' +
      '    exit 0; ' +
      '  fi; ' +
      'done', "blip", target, filePath, viewerWindowOf])
  }
  function openAttachment(att) {
    if (String(att.mime || "").toLowerCase().indexOf("audio/") === 0 && audioPlayback.status !== Loader.Error) { root.toggleAudio(att); return }
    var id = String(att.id || "")
    if (id === "") return
    if (attFiles[id] === "") {   // failed marker — clear it so a retry runs
      var m = Object.assign({}, attFiles); delete m[id]; attFiles = m
    }
    enqueueFetch(att, "open")
  }
  /** Ctrl+C on an image bubble: fetch-then-clipboard, the same round trip as
   *  a click, ending in wl-copy with the image's own MIME type. */
  function copyAttachment(att) {
    if (String(att.id || "") === "") return
    enqueueFetch(att, "copy")
  }
  /** Save image… / Save… from the attachment menu: fetch the ORIGINAL (the
   *  same non-auto fetch as Copy image, never the inline preview), then
   *  save-attachment.ts shows the picker. One picker at a time. Only the
   *  types openableMime would open are offered (MessageActions.saveableMime). */
  function saveAttachment(att) {
    if (String(att.id || "") === "" || !MessageActions.saveableMime(att.mime)) return
    if (saveProc.running) { root.note = "a save dialog is already open"; return }
    // enqueueFetch drops a request for the id already in flight (the inline
    // preview being pulled); say so instead of doing nothing.
    if (fetchingId === String(att.id) && fetchJobAction === "save") { root.note = "still loading — try Save again in a moment"; return }
    enqueueFetch(att, "save")
  }

  // ------------------------------------------------------ compose attachment

  /** Queue one more file on the draft. The same path twice is one attachment. */
  function addAttachment(path, label) {
    if (root.inThread && NewConversation.isDraftChat(root.active.chat)) {
      root.note = "Send the first message before adding attachments"
      return
    }
    var p = String(path || "")
    if (p === "") return
    for (var i = 0; i < root.attachDrafts.length; i++) if (root.attachDrafts[i].path === p) return
    if (root.attachDrafts.length >= root.attachMax) {
      root.note = "at most " + root.attachMax + " files per message"
      return
    }
    var parts = p.split("/")
    var shown = label && String(label).trim() !== ""
      ? MessageActions.sentFileName(String(label))
      : MessageActions.sentFileName(parts[parts.length - 1])
    root.attachDrafts = root.attachDrafts.concat([{ path: p, label: shown || "file" }])
    Qt.callLater(function() { composeField.forceActiveFocus() })
  }

  /** Queue several at once — a multi-file drop. Reports what would not fit
   *  rather than dropping it on the floor. */
  function addAttachments(paths) {
    var before = root.attachDrafts.length
    for (var i = 0; i < (paths || []).length; i++) {
      if (root.attachDrafts.length >= root.attachMax) {
        root.note = "attached " + (root.attachDrafts.length - before) + " — at most "
                  + root.attachMax + " files per message"
        return
      }
      root.addAttachment(paths[i])
    }
  }

  function removeAttachment(path) {
    root.attachDrafts = root.attachDrafts.filter(function(d) { return d.path !== String(path) })
  }

  function clearAttachments() {
    root.attachDrafts = []
    // Between parts the process is idle but the batch still owns its queue.
    if (root.fileSendChat === "") root.fileQueue = []
  }

  // ---- a voice message for the draft (voice_messages=on): Ctrl+M or the microphone starts and stops it, Esc
  // drops it, and Enter while it records stops it. The next Enter sends, as with any file.
  readonly property bool voiceOn: hostWidget ? hostWidget.voiceMessages === true : false
  readonly property bool canRecord: voiceOn && online && inThread && isLiveSendable(active)
  function toggleRecording() {
    if (voiceRecorder.active) { voiceRecorder.finish(); return }
    if (!canRecord) return
    if (attachCount >= attachMax) { note = "at most " + attachMax + " files per message"; return }
    stopAudio()   // or the microphone hears it
    composeField.forceActiveFocus()
    voiceRecorder.start()
  }

  /** The address of a recording that waits in the draft, or "": only a file voice-record.ts made is played from there. */
  function draftVoice(path) {
    var p = String(path || "")
    return /^\/.*\/draft-\d+-\d+-[0-9a-f]+\.m4a$/.test(p) ? "file://" + p : ""
  }
  /** Listen before sending. The one player has it, under its path, so whatever stops a voice message stops this. */
  function toggleDraftVoice(path) {
    if (draftVoice(path) === "" || !inThread || !surfaceOpen || voiceRecorder.active) return
    if (playingAudio === path) { audioPlaying = !audioPlaying; return }
    stopAudio()
    playingAudio = path
    audioPlaying = true
  }
  // sent or taken off: it is not heard any more
  onAttachDraftsChanged: if (draftVoice(playingAudio) !== "" && !attachDrafts.some(function(d) { return d.path === playingAudio })) stopAudio()

  function startPaste() {
    if (pasteProc.running || !inThread) return
    pasteChat = String(active.chat)
    pasteProc.command = ["bun", root.pasteScript]
    pasteProc.running = true
  }

  // ------------------------------------------------- new conversation

  function startNew() {
    if (inThread && !splitView) return   // split view: the list pane is right there
    endLanding()
    endPeek()
    exitSearch()
    threadFlick.contentY = 0   // the field sits above the rows
    forwarding = null
    newMode = true
    newRecipients = []
    newResults = []
    newNote = ""
    newCursor = 0
    newQueryRan = ""
    Qt.callLater(function() {
      newField.forceActiveFocus()
      newField.selectAll()
    })
  }

  /** Down in an empty search or new-message field: back to the list, cursor
   *  on the first row — the list is showing its top, so that is where the eye
   *  is. Esc keeps the old cursor instead. */
  function listFromTop() {
    if (newMode) exitNew()
    else exitSearch()
    cursor = 0
  }
  // Forward: what is on its way, and the conversation it is from. New Message then offers the conversations
  // there are, groups too, and picking one puts it in that draft. Nothing is sent until Enter there.
  property var forwarding: null
  property string forwardFilesTo: ""
  function forwardBubble(b) {
    var what = online ? MessageActions.forwardOf(b) : null
    if (!what) return
    for (var i = 0; i < what.files.length; i++)
      if (fetchingId === String(what.files[i].id)) { note = "still loading — try Forward again in a moment"; return }
    what.from = active
    clearBubbleCursor()
    if (!splitView) back()
    startNew()
    forwarding = what
    newResults = forwardChoices("")
  }
  /** The conversations a forward can go to: the latest, or with words typed the groups of that name (people come from Contacts). */
  function forwardChoices(q) {
    var words = q.toLowerCase()
    var list = typeof allThreads !== "undefined" ? allThreads : threads
    return list.filter(function(t) {
      return t.folder !== "spam" && isSendable(t) && (words === "" || !isDmChat(t) && String(t.name || "").toLowerCase().indexOf(words) >= 0)
    }).slice(0, 8).map(function(t) {
      return { name: String(t.name || t.chat), handle: isDmChat(t) ? String(t.handle || t.chat) : "group", kind: "conversation", thread: t }
    })
  }
  function forwardTo(hit) {
    var what = forwarding
    forwarding = null
    exitNew()
    if (hit.thread) openThread(hit.thread)
    else openContact(hit)
    replyTarget = null
    if (what.text !== "") {
      composeField.text = composeField.text.trim() === "" ? what.text : composeField.text + "\n\n" + what.text
      composeField.cursorPosition = composeField.length
    }
    forwardFilesTo = String(active.chat)
    what.files.forEach(function(f) { enqueueFetch(f, "forward") })
  }

  function exitNew() {
    var from = forwarding && !splitView ? forwarding.from : null   // the popout went to the list for this: go back
    forwarding = null
    newMode = false
    newRecipients = []
    newResults = []
    newNote = ""
    newCursor = 0
    newQueryRan = ""
    newField.text = ""
    newField.focus = false
    root.navigationFocusRequested()
    if (from) { openThread(from); return }
    // the window's right pane shows the cursor row again, unless a
    // conversation opened on purpose is still there
    if (splitView && !inThread) peekTimer.restart()
    // The field pushed the list to the top; bring the cursor row back once
    // the rows have been rebuilt and laid out.
    Qt.callLater(scrollCursorIntoView)
  }

  // Same identity discipline as message search: a stale completion must
  // never surface Alice's results under Bob's query (Codex HIGH, 1.2.0).
  property int contactSeq: 0
  property string contactPending: ""
  function threadRecencyJson() {
    var rec = {}
    for (var i = 0; i < allThreads.length; i++) {
      var t = allThreads[i]
      var ts = String(t.last_ts || "")
      if (ts === "") continue
      if (t.handle) rec[String(t.handle)] = ts
      if (t.chat) rec[String(t.chat)] = ts
    }
    return JSON.stringify(rec)
  }
  function newFieldQuery() {
    var d = String(newField.displayText || "")
    var t = String(newField.text || "")
    return (d !== "" ? d : t).trim()
  }
  function scheduleContactSearch() {
    if (!newMode) return
    if (newFieldQuery() === "") {
      newSearchTimer.stop()
      contactSeq++                      // an in-flight answer must not repopulate an emptied field (Astra A#5)
      newResults = forwarding ? forwardChoices("") : []
      newNote = ""
      newQueryRan = ""
      newCursor = 0
      return
    }
    if (newFieldQuery() !== newQueryRan) contactSeq++
    newNote = "searching…"
    newSearchTimer.restart()
  }
  function runContactSearch() {
    var q = newFieldQuery()
    if (q === "") return
    // Bump the generation NOW so the in-flight (older) result is rejected,
    // never shown as clickable rows under the newer query (Codex audit #5).
    if (contactProc.running) { contactSeq++; contactPending = q; return }
    contactSeq++
    // The previous query's rows are not answers to THIS query: clear them so
    // nothing stale is clickable — or Enter-able, since acceptNewField gates on
    // newQueryRan, which is about to become q (Astra A#5).
    if (q !== newQueryRan) { newResults = []; newCursor = 0 }
    newQueryRan = q
    newNote = "searching…"
    // The recency map names every conversation you have. argv is world-readable
    // through `ps`, so it goes on stdin — the same rule message text follows.
    contactProc.command = ["bun", root.contactScript, q, "--recency-stdin"]
    contactProc.stdinEnabled = true
    contactProc.running = true
    contactProc.write(root.threadRecencyJson())
    contactProc.stdinEnabled = false
  }
  function acceptNewField() {
    var q = newFieldQuery()
    if ((q !== "" || forwarding) && q === newQueryRan && newResults.length > 0) {
      var i = Math.max(0, Math.min(newCursor, newResults.length - 1))
      addNewRecipient(newResults[i])
      return
    }
    if (q === "" && newRecipients.length > 0) { startSelectedConversation(); return }
    runContactSearch()
  }
  function moveNewCursor(dy) {
    if (newResults.length === 0 || dy === 0) return
    // Up from the first hit brings the field (which already has focus) back
    // into view, as moveCursor does for the thread list.
    if (dy < 0 && newCursor <= 0) { threadFlick.contentY = 0; return }
    newCursor = Math.max(0, Math.min(newResults.length - 1, newCursor + dy))
    scrollCursorIntoView()
  }

  function addNewRecipient(hit) {
    if (forwarding) { forwardTo(hit); return }
    var result = NewConversation.addRecipient(newRecipients, hit)
    newRecipients = result.recipients
    if (result.error !== "") { newNote = result.error; return }
    newField.text = ""
    newResults = []
    newQueryRan = ""
    newNote = ""
    contactSeq++
    newField.forceActiveFocus()
  }
  function removeNewRecipient(handle) {
    newRecipients = NewConversation.removeRecipient(newRecipients, handle)
    newField.forceActiveFocus()
  }
  function startSelectedConversation() {
    if (newRecipients.length === 0 || newFieldQuery() !== "") return
    var selected = newRecipients
    if (selected.length === 1) { exitNew(); openContact(selected[0]); return }
    var draft = NewConversation.groupDraft(selected, String(Date.now()))
    if (!draft) { newNote = "Choose valid recipients"; return }
    exitNew()
    groupSendUncertain = false
    openThread(draft)
  }

  /** Start (or resume) a DM with a picked handle. An existing thread is
   *  reused so history shows; otherwise a synthetic DM thread — sendable,
   *  because DMs only need --to <handle>. */
  function openContact(hit) {
    newMode = false
    for (var i = 0; i < allThreads.length; i++) {
      if (String(allThreads[i].chat) === String(hit.handle)) { openThread(allThreads[i]); return }
    }
    openThread({ chat: hit.handle, guid: "", name: hit.name, handle: hit.handle,
                 service: "iMessage", last_ts: "", last_text: "",
                 last_from_me: false, count: 0, unread: 0 })
  }

  // ------------------------------------------------------------- search

  function startSearch() {
    if (inThread && !splitView) return
    endLanding()
    endPeek()
    threadFlick.contentY = 0   // the field sits above the rows
    searching = true
    searchResults = []
    searchNote = ""
    searchCursor = 0
    searchQueryRan = ""
    searchWatch.lastQ = ""
    Qt.callLater(function() { searchField.forceActiveFocus(); searchField.selectAll() })
  }

  // Keep the underlying thread and its scroll position intact on both surfaces.
  function startThreadSearch() {
    if (!inThread || !active || !active.chat) { startSearch(); return }
    showInbox("Find", String(active.chat))
  }

  /** The field again, with what was typed and what it found kept (startSearch begins a new one). */
  function refocusSearch() {
    if (!searchTyped) { startSearch(); return }
    threadFlick.contentY = 0
    searchField.forceActiveFocus()
    searchField.selectAll()
  }
  /** From the field to the results: j, k and the arrows walk them, Enter opens one, / comes back. */
  function focusResults() {
    onResults = true
    navigationFocusRequested()
    if (searchShowing) scrollCursorIntoView()
  }
  function exitSearch() {
    searching = false
    searchResults = []
    searchNote = ""
    searchCursor = 0
    searchQueryRan = ""
    searchField.text = ""
    searchField.focus = false
    if (!newMode) root.navigationFocusRequested()
    if (splitView && !inThread) peekTimer.restart()   // as exitNew
    Qt.callLater(scrollCursorIntoView)   // no-op while the rows are gone
  }

  // Instant sidebar preview. search.ts matchConversations ranks the list
  // once bun returns. Haystack is name, handle, and chat id only.
  function fuzzyScore(query, text) {
    var q = String(query || "").trim().toLowerCase()
    var t = String(text || "").toLowerCase()
    if (q === "" || t === "") return 0
    if (t.indexOf(q) >= 0) return 1000 + (t.indexOf(q) === 0 ? 100 : 0) - Math.min(t.length, 100)
    var ti = 0, score = 0, consec = 0
    for (var qi = 0; qi < q.length; qi++) {
      var idx = t.indexOf(q.charAt(qi), ti)
      if (idx < 0) return 0
      if (idx === ti) { consec += 1; score += 10 + consec }
      else { consec = 0; score += 1 }
      if (idx === 0 || /\s/.test(t.charAt(idx - 1))) score += 20
      ti = idx + 1
    }
    return score
  }
  function searchFieldQuery() {
    var d = String(searchField.displayText || "")
    var t = String(searchField.text || "")
    return (d !== "" ? d : t).trim()
  }
  function conversationHits(q) {
    var scored = []
    for (var i = 0; i < threads.length; i++) {
      var th = threads[i]
      var hay = [th.name, th.handle, th.chat].filter(function(x) { return x }).join(" ")
      var s = fuzzyScore(q, hay)
      if (s <= 0) continue
      scored.push({ s: s, t: th })
    }
    scored.sort(function(a, b) { return b.s - a.s })
    var out = []
    var n = Math.min(scored.length, 8)
    for (var j = 0; j < n; j++) {
      var t = scored[j].t
      out.push({
        kind: "conversation",
        chat: String(t.chat || ""),
        name: String(t.name || t.handle || t.chat || ""),
        handle: String(t.handle || ""),
        service: String(t.service || ""),
        ts: String(t.last_ts || ""),
        from_me: t.last_from_me === true,
        text: String(t.last_text || ""),
        group: isGroupId(String(t.chat || ""))
      })
    }
    return out
  }
  function scheduleSearch() {
    var q = searchFieldQuery()
    if (q === "") {
      searchTimer.stop()
      searchSeq++                       // same rule as the contact search (Astra A#5)
      searchResults = []
      searchNote = ""
      searchQueryRan = ""
      searchCursor = 0
      return
    }
    searching = true
    if (q !== searchQueryRan) searchSeq++
    searchResults = conversationHits(q)
    searchCursor = 0
    searchNote = searchResults.length === 0 ? "searching…" : ""
    searchTimer.restart()
  }
  function moveSearchCursor(dy) {
    if (searchResults.length === 0 || dy === 0) return
    if (dy < 0 && searchCursor <= 0) { threadFlick.contentY = 0; return }
    searchCursor = Math.max(0, Math.min(searchResults.length - 1, searchCursor + dy))
    scrollCursorIntoView()
  }
  function acceptSearchField() {
    var q = searchFieldQuery()
    if (searchResults.length > 0 && (searchQueryRan === "" || searchQueryRan === q)) {
      var i = Math.max(0, Math.min(searchCursor, searchResults.length - 1))
      openSearchHit(searchResults[i])
      return
    }
    runSearch()
  }

  // Monotonic id so a stale completion can never label itself with a newer
  // query; a query typed while one runs is queued (latest wins) and fires
  // when the runner frees up — same pattern as thread loads.
  property int searchSeq: 0
  property string searchPending: ""
  function threadIdentitiesJson() {
    var out = []
    for (var i = 0; i < threads.length; i++) {
      var t = threads[i]
      out.push({
        chat: t.chat, name: t.name, handle: t.handle, service: t.service,
        last_ts: t.last_ts, last_from_me: t.last_from_me, last_text: t.last_text
      })
    }
    return JSON.stringify(out)
  }
  function runSearch() {
    var q = searchFieldQuery()
    if (q === "") return
    if (searchProc.running) { searchSeq++; searchPending = q; return }
    searchSeq++
    searchQueryRan = q
    if (searchResults.length === 0) searchNote = "searching…"
    // The query is message text once a sentence is pasted in: it rides the
    // same stdin payload as the sidebar identities, never argv (Astra B#2).
    searchProc.command = ["bun", root.searchScript, "--stdin", "40"]
    searchProc.stdinEnabled = true
    searchProc.running = true
    searchProc.write(JSON.stringify({ query: q, threads: JSON.parse(threadIdentitiesJson()) }))
    searchProc.stdinEnabled = false
  }

  /** Push ping while this conversation is open: reload its bubbles now,
   *  without waiting for the collector round-trip. Cheap when nothing
   *  changed; the thread loader already serializes concurrent requests. */
  // A reload REBUILDS every bubble and (when pinned) yanks the view to the
  // bottom — doing that on every push ping made reading history impossible
  // (Fred: "FIX SCROLLING!"). While the user is scrolled up, defer; the
  // reload fires the moment they return to the bottom.
  property bool pushPending: false
  function pushReload() {
    if (!inThread || !surfaceOpen) return
    if (!flick.stick) {
      pushPending = true
      if (replyRows.length === 0) return   // a thread on show takes its new replies now
    }
    if (threadProc.running && pendingThreadChat === String(active.chat)) return
    pinToBottom = flick.stick && !placeItem
    requestThreadLoad(String(active.chat))
  }

  /** IPC hook (`newchat <query>`): drive the composer path minus the keyboard. */
  function newChatFor(query) {
    if (inThread) back()
    startNew()
    newField.text = String(query || "")
    runContactSearch()
    return "contact search: " + newField.text
  }

  /** IPC hook (`find <query>`): drive the exact search path minus the keyboard. */
  function searchFor(query) {
    if (inThread) back()
    startSearch()
    searchField.text = String(query || "")
    runSearch()
    return "searching: " + searchField.text
  }

  /** Open the conversation a search hit belongs to. Prefer the live thread
   *  object (sendable, has the group guid); an old conversation outside the
   *  poll window opens read-mostly from the hit's identity. */
  function openSearchHit(hit) {
    if (hit.kind === "message" && Inbox.validId(hit.guid)) {
      var index = searchResults.indexOf(hit)
      if (index < 0) index = searchResults.findIndex(function(r) { return r.guid === hit.guid })
      if (index >= 0) { searchCursor = index; inbox.showMatches(searchResults, index); return }
    }
    searching = false
    for (var i = 0; i < allThreads.length; i++) {
      if (String(allThreads[i].chat) === String(hit.chat)) { openThread(allThreads[i]); return }
    }
    openThread({ chat: hit.chat, guid: "", name: hit.name, handle: hit.handle,
                 service: hit.service, last_ts: hit.ts, last_text: "",
                 last_from_me: false, count: 0, unread: 0 })
  }

  function composeAndSend(text) {
    if (!inThread) return "not in a thread"
    composeField.text = String(text || "")
    send()
    return note === "" ? "sent-dispatch" : note
  }

  /** Model truth for the bubble view, for automated verification. */
  function bubbleModel() {
    return JSON.stringify(bubbles.map(function(b) {
      return { mine: b.from_me === true, text: String(b.text || "").substring(0, 30) }
    }))
  }

  function send() {
    var text = composeField.text
    if (!root.inThread) return
    if (voiceRecorder.active) { voiceRecorder.finish(); return }
    if (!root.online) {
      note = "Mac offline. Your draft is still here."
      return
    }

    // "/attach <path>" queues a file from anywhere on this machine as the draft.
    var trimmed = text.trim()
    if (trimmed.indexOf("/attach ") === 0) {
      if (NewConversation.isDraftChat(root.active.chat)) {
        note = "Send the first message before adding attachments"
        return
      }
      var p = trimmed.slice(8).trim()
      if (p.indexOf("~/") === 0) p = root.home + p.slice(1)
      addAttachment(p)
      composeField.text = ""
      note = root.attachCount > 1
        ? root.attachCount + " files attached — caption, or Enter to send"
        : "attached — type a caption or press Enter to send"
      return
    }

    if (root.attachCount === 0 && trimmed === "") return
    if (SendState.messageBytes(text) < 0) {
      note = "Use valid text with at most 4000 characters"
      return
    }
    if (!isSendable(root.active)) {
      note = "Read-only — group id unknown — send from your phone"
      return
    }

    if (NewConversation.isDraftChat(root.active.chat)) { sendNewGroup(trimmed); return }

    if (root.replyTarget && root.attachCount > 1) {
      note = "a reply carries one file: remove the others or cancel the reply"
      return
    }

    if (root.attachCount > 0) {
      if (sendProc.running || root.sendChat !== "" || root.fileSendChat !== "" || fileSendProc.running) {
        note = "a message is already sending"
        return
      }
      root.fileSendChat = String(root.active.chat)
      root.fileSendText = text
      // One part per file, in the order they were queued; the caption goes
      // with the first only. fileSendProc is a single Process, so they ship
      // strictly one at a time — onExited pumps the next part via Qt.callLater.
      root.fileQueue = root.attachDrafts.map(function(d) { return d.path })
      root.sendCaption = trimmed
      root.sendService = root.sendServiceFor(root.fileSendChat)
      root.sendGroupGuid = root.activeIsGroup ? String(root.active.guid) : ""
      root.fileReplyGuid = root.replyTarget ? String(root.replyTarget.guid) : ""
      pumpFileSend()
      return
    }

    // The bubble appears NOW; the Mac round trip (ssh, osascript, Messages
    // writing the row) happens behind it. The field clears at once, so a
    // second message can follow without waiting — sends queue in order.
    var chat = String(root.active.chat)
    var stamp = root.wireStamp()
    var target = root.sendTargetFor(root.active, root.sendServiceFor(chat)).args
    var localId = String(Date.now()) + "-" + String(++root.nextSendId)
    root.pendingRevision++
    var reply = root.replyTarget
    root.replyTarget = null
    var pendingSend = { chat: chat, text: text, ts: stamp, localId: localId, inFlight: true,
                        afterGuid: SendState.lastMessageGuid(root.bubbles) }
    if (reply) {
      pendingSend.replyGuid = reply.guid
      pendingSend.replyText = reply.text
      pendingSend.replyMine = reply.mine
      pendingSend.replyAttachment = reply.attachment
    }
    if (!reply) root.pendingSends = root.pendingSends.concat([pendingSend])
    root.bubbles = root.appendPendingBubble(root.bubbles, text, stamp, localId, reply)
    root.pinToBottom = true
    composeField.text = ""
    note = ""
    if (reply) {
      hostWidget.queueReply({ chat: chat, text: text, stamp: stamp, localId: localId, reply: reply }, pendingSend)
      return
    }
    root.sendQueue = root.sendQueue.concat([{ chat: chat, text: text, stamp: stamp, localId: localId, target: target, reply: null }])
    pumpSend()
  }

  /** Requeue one definitively failed text bubble without clobbering the draft.
   *  Uncertain deliveries ("Check Messages before sending again") are refused
   *  by SendState.canRetryFailedSend so nothing is ever sent twice. */
  function retryFailedBubble(b) {
    if (!root.inThread || !root.online || !root.isLiveSendable(root.active)) return
    var chat = String(root.active.chat)
    if (!b || !SendState.retryCandidate(b, chat, root.bubbles, root.pendingSends)) return
    var text = String(b.text || "")
    var retryOf = SendState.retryOrigin(b, root.pendingSends)
    var oldId = String(b.localId || "")
    if (oldId !== "") {
      if (root.restoredSendId === oldId && composeField.text.trim() === text.trim()
          && !root.replyTarget && !root.attachCount) composeField.text = ""
      root.pendingSends = root.pendingSends.filter(function(p) { return String(p.localId || "") !== oldId })
      root.bubbles = root.bubbles.filter(function(item) { return String(item.localId || "") !== oldId })
    }
    var stamp = root.wireStamp()
    var target = root.sendTargetFor(root.active, root.sendServiceFor(chat)).args
    var localId = String(Date.now()) + "-" + String(++root.nextSendId)
    root.pendingRevision++
    var pendingSend = { chat: chat, text: text, ts: stamp, localId: localId,
                        inFlight: true, retryOf: retryOf, afterGuid: SendState.lastMessageGuid(root.bubbles) }
    root.pendingSends = root.pendingSends.concat([pendingSend])
    root.bubbles = root.appendPendingBubble(root.bubbles, text, stamp, localId, null)
    root.pinToBottom = true
    note = ""
    root.sendQueue = root.sendQueue.concat([{ chat: chat, text: text, stamp: stamp, localId: localId, target: target, reply: null }])
    pumpSend()
  }

  /** Scroll the open transcript to the bubble matching `guid` and flash it briefly. */
  readonly property var replyCounts: MessageActions.replyCounts(bubbles)
  /** The card a quoted link had: its title, site and small picture. Null for a message that says more than the link. */
  function quotedCard(b) {
    var text = String(b.text || (b.link && b.link.url) || ""), host = MessageActions.quoteLabel(text)
    if (host === text) return null
    var link = b.link && b.link.title ? b.link : linkCards[firstUrl(text)]
    if (!link || !link.title) return null
    var id = link.icon_id || link.image_id
    return { title: String(link.title).split("\n")[0], host: host, image: id ? String(attFiles[String(id)] || attFiles[String(link.image_id)] || "") : String(link.badge || link.image || "") }
  }
  function jumpToBubbleGuid(guid) {
    var target = String(guid || "")
    if (target === "" || !root.inThread) return
    for (var i = 0; i < root.bubbles.length; i++) {
      if (String(root.bubbles[i].guid || "") !== target) continue
      var item = bubbleRepeater.itemAt(i)
      if (!item) return
      root.pinToBottom = false
      root.scrollConversation(item.y - Math.round(flick.height * 0.25) - flick.contentY)
      root.flashGuid = target
      flashGuidTimer.restart()
      return
    }
    root.note = "Replied message is older — load earlier messages to view"
  }

  function sendNewGroup(text) {
    if (groupSendBusy) { note = "Creating group…"; return }
    if (groupSendUncertain) { note = "Check Messages on the Mac before trying again"; return }
    var chat = String(active.chat)
    var stamp = wireStamp()
    var localId = String(++nextSendId)
    groupSendProc.job = { thread: active, text: text, stamp: stamp, localId: localId }
    groupSendProc.result = null
    groupSendProc.sawExit = false
    pendingRevision++
    pendingSends = pendingSends.concat([{ chat: chat, text: text, ts: stamp, localId: localId, inFlight: true }])
    bubbles = appendPendingBubble(bubbles, text, stamp, localId)
    pinToBottom = true
    composeField.text = ""
    note = "Creating group…"
    groupSendBusy = true
    groupSendProc.command = ["bun", groupSendScript]
    groupSendProc.stdinEnabled = true
    groupSendProc.running = true
    groupSendProc.write(JSON.stringify({ recipients: active.recipients.map(function(p) { return p.handle }), text: text }))
    groupSendProc.stdinEnabled = false
  }

  Process {
    id: groupSendProc
    property var job: null
    property var result: null
    property bool sawExit: false
    stdout: StdioCollector {
      onStreamFinished: {
        if (text.length > 4096) return
        try { groupSendProc.result = JSON.parse(text) } catch (_) {}
      }
    }
    function settle(code, status) {
      var job = groupSendProc.job
      var result = groupSendProc.result
      groupSendProc.job = null
      groupSendProc.result = null
      root.groupSendBusy = false
      if (!job) return
      var chat = String(job.thread.chat)
      var belongsHere = root.inThread && String(root.active.chat) === chat
      var created = code === 0 && status === 0 ? NewConversation.createdGroup(result) : null
      if (created) {
        root.pendingRevision++
        root.pendingSends = SendState.finishSend(root.pendingSends, job.localId)
        root.pendingSends = NewConversation.remapPending(root.pendingSends, chat, created.chat)
        if (root.drafts[chat]) Inbox.setDraft(root.hostWidget, created.chat, root.drafts[chat], chat)
        if (belongsHere) {
          root.active = Object.assign({}, job.thread, created, { recipients: undefined })
          root.note = ""
          root.requestThreadLoad(created.chat)
        }
        if (root.hostWidget) root.hostWidget.refresh(true, false)
      } else {
        var reason = result && typeof result.error === "string" ? result.error.substring(0, 240)
          : "Send not confirmed. Check Messages on the Mac before trying again."
        var uncertain = !result || result.uncertain !== false
        root.failPending(chat, job.localId, uncertain ? SendState.UNCONFIRMED : reason, job.text, job.stamp)
        if (belongsHere) {
          root.groupSendUncertain = uncertain
          root.note = reason
          if (!root.groupSendUncertain && composeField.text === "") composeField.text = job.text
        }
      }
      if (belongsHere && root.surfaceOpen && !root.peeking) composeField.forceActiveFocus()
    }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!groupSendProc.sawExit && !groupSendProc.running && groupSendProc.job) groupSendProc.settle(-1, 1)
    })
    onExited: function(code, status) {
      groupSendProc.sawExit = true
      Qt.callLater(function() { groupSendProc.settle(code, status) })
    }
  }

  /** Now in the bridge's WIRE format (UTC ISO-8601): the pending bubble's ts.
   *  It is compared against real message stamps — which are UTC — so a local
   *  wall clock here would put every in-flight bubble hours out of order. */
  function wireStamp() {
    return new Date().toISOString().replace(/\.\d{3}Z$/, "Z")
  }

  /** Wire stamp → epoch ms. Mirrors stampMs() in thread.ts, including the
   *  fallback that reads a pre-UTC stamp as local. */
  function stampMs(ts) {
    var t = String(ts || "")
    if (t === "") return NaN
    return Date.parse(t.indexOf("T") >= 0 ? t : t.replace(" ", "T"))
  }

  /** The LOCAL calendar date a wire stamp falls on — day dividers break at
   *  the reader's midnight, never UTC's. Mirrors localDay() in thread.ts. */
  function localDay(ts) {
    var ms = stampMs(ts)
    if (isNaN(ms)) return ""
    return Qt.formatDate(new Date(ms), "yyyy-MM-dd")
  }

  /** The instant echo: thread.ts's pendingBubble() in miniature — enough to
   *  draw the bubble in the right run with the right clock. Every reload
   *  replaces it with the TypeScript version until the real row lands. */
  function appendPendingBubble(list, text, stamp, localId, reply) {
    var out = (list || []).slice()
    var prev = out.length ? out[out.length - 1] : null
    var newDay = !prev || root.localDay(prev.ts) !== root.localDay(stamp)
    var gapMin = prev ? (root.stampMs(stamp) - root.stampMs(prev.ts)) / 60000 : Infinity
    var start = !prev || newDay || prev.from_me !== true || !(gapMin <= 15)
    if (!start) { var p = Object.assign({}, prev); p.groupEnd = false; p.time = ""; out[out.length - 1] = p }
    out.push({ localId: localId, ts: stamp, from_me: true, name: "", text: String(text).trim(), day: newDay ? "Today" : "",
               groupStart: start, groupEnd: true, time: Qt.formatTime(new Date(), root.timeFormat),
               receipt: "", tapbacks: [], attachments: [], replyText: reply ? reply.text : "", replyGuid: reply ? reply.guid : "",
               replyMine: reply ? reply.mine : false, replyAttachment: reply ? reply.attachment : null, edited: false,
               link: null, retracted: false, effect: "", audio: false, html: "", cut: MessageActions.cardWords(String(text).trim()), failed: false, pending: true })
    return out
  }

  function failPending(chat, localId, reason, text, stamp, reply) {
    root.pendingRevision++
    root.pendingSends = SendState.markSendFailed(root.pendingSends, localId, reason,
      {chat: chat, localId: localId, text: text, ts: stamp, replyText: reply ? reply.text : "", replyMine: reply ? reply.mine : false, replyAttachment: reply ? reply.attachment : null})
    if (root.inThread && String(root.active.chat) === chat) {
      if (!root.bubbles.some(function(b) { return b.localId === localId }))
        root.bubbles = root.appendPendingBubble(root.bubbles, text, stamp, localId, reply)
      root.bubbles = SendState.markSendFailed(root.bubbles, localId, reason)
    }
  }

  /** Start the next queued text send when the wire is free. */
  function pumpSend() {
    // running goes false before the deferred exit handler settles the job.
    if (sendProc.running || root.sendChat !== "" || root.sendQueue.length === 0) return
    var job = root.sendQueue[0]
    root.sendQueue = root.sendQueue.slice(1)
    root.sendChat = job.chat
    root.sendText = job.text
    root.sendStamp = job.stamp
    root.sendLocalId = job.localId
    sendProc.lastErr = ""
    sendProc.sawExit = false
    root.reloadTries = 0
    // Body on STDIN (--text-stdin), never argv: argv is readable by every
    // process on this machine and travels through ssh into the Mac's ps.
    // Which program sends is source-id.ts's answer for this conversation — in
    // stock Blip always the Mac's imsg-send in bin_dir, exactly as before.
    var binDir = hostWidget ? hostWidget.binDir : root.home + "/bin"
    sendProc.command = SourceId.bridgeArgv(job.chat, "imsg-send", binDir).concat(job.target)
      .concat(["--yes", "--text-stdin", "--text-stdin-bytes", String(SendState.messageBytes(job.text)), "--keep-dashes"])
      .concat(SendState.linkCardArg(!!hostWidget && hostWidget.linkCardSend === true, job.text, job.target))
    sendProc.stdinEnabled = true
    sendProc.running = true
    sendProc.write(job.text)
    sendProc.stdinEnabled = false
  }

  /** Ship the next queued file. The caption rides the FIRST part only, and
   *  goes over stdin — never this process's argv (audit #4, war room #1/#13). */
  function pumpFileSend() {
    if (fileSendProc.running) return
    if (root.sendDraftPath !== "" || root.fileQueue.length === 0 || !root.fileSendChat) return
    var path = root.fileQueue[0]
    root.fileQueue = root.fileQueue.slice(1)
    root.sendDraftPath = path
    var left = root.fileQueue.length
    if (root.inThread && String(root.active.chat) === root.fileSendChat) {
      root.note = left > 0 ? "sending… (" + (left + 1) + " left)" : "sending…"
    }
    // The file helper checks this batch's group against the latest cache.
    fileSendProc.part++
    fileSendProc.output = ""
    fileSendProc.sawExit = false
    fileSendProc.command = ["bun", root.sendFileScript, root.fileSendChat, path, "--caption-stdin"]
      .concat(root.sendService !== "" ? ["--service", root.sendService] : [])
      .concat(root.sendGroupGuid !== "" ? ["--group-guid", root.sendGroupGuid] : [])
      .concat(root.fileReplyGuid !== "" ? ["--reply-guid", root.fileReplyGuid] : [])
    fileSendProc.stdinEnabled = true
    fileSendProc.running = true
    fileSendProc.write(root.sendCaption)
    fileSendProc.stdinEnabled = false
    // Spent: only the first part carries it.
    root.sendCaption = ""
  }

  property string copyFeedback: ""
  property string copyQueuedText: ""
  Process {
    id: copyProc
    onExited: function(code, status) {
      copyTimeout.stop()
      root.copyFeedback = code === 0 && status === 0 ? "Copied to clipboard" : "Could not copy to clipboard"
      copyFeedbackTimer.restart()
      if (root.copyQueuedText !== "") {
        var next = root.copyQueuedText
        root.copyQueuedText = ""
        root.copyText(next)
      }
    }
  }
  Timer {
    id: copyTimeout
    interval: 5000
    onTriggered: {
      copyProc.running = false
      root.copyFeedback = "Could not copy to clipboard"
      copyFeedbackTimer.restart()
    }
  }
  Timer { id: copyFeedbackTimer; interval: 2200; onTriggered: root.copyFeedback = "" }
  function copyText(t) {
    if (t === "") return
    if (copyProc.running) {
      copyQueuedText = t
      return
    }
    // stdin, not argv: message text can be long and can start with "-".
    copyFeedback = ""
    copyFeedbackTimer.stop()
    copyTimeout.restart()
    copyProc.command = ["/usr/bin/wl-copy"]
    copyProc.stdinEnabled = true
    copyProc.running = true
    copyProc.write(t)
    copyProc.stdinEnabled = false
  }
  Timer {
    id: noteTimer
    interval: 2600
    onTriggered: if (root.noteBrief(root.note)) root.note = ""
  }
  Process {
    id: pickAttachProc
    property string chat: ""
    stdout: StdioCollector {
      onStreamFinished: {
        if (!root.inThread || !root.active || String(root.active.chat) !== pickAttachProc.chat) return
        var lines = String(text || "").split("\n").map(function(s) { return s.trim() }).filter(function(s) { return s !== "" })
        if (lines.length > 0) root.addAttachments(lines)
      }
    }
  }
  function openAttachPicker() {
    if (!root.online || !root.inThread || !root.active || !root.isSendable(root.active)) return
    if (NewConversation.isDraftChat(root.active.chat)) {
      note = "Send the first message before adding attachments"
      return
    }
    if (pickAttachProc.running) return
    pickAttachProc.chat = String(root.active.chat)
    pickAttachProc.command = ["zenity", "--file-selection", "--multiple", "--separator=\n", "--title=Attach files"]
    pickAttachProc.running = true
  }

  // The same patterns as the bubbles: today the time, older rows the date and
  // the time, with the year once it is not this year.
  function fmtTime(ts) {
    var ms = root.stampMs(ts)
    if (isNaN(ms)) return String(ts || "")
    var now = new Date()
    // The stamp is UTC; every label below is the reader's local time. Reading
    // the digits out of the string (as this did) showed a Mac's clock, and
    // compared it against a Linux date.
    var at = new Date(ms)
    var clock = Qt.formatTime(at, root.timeFormat)
    if (Qt.formatDate(at, "yyyy-MM-dd") === Qt.formatDate(now, "yyyy-MM-dd")) return clock
    // Messages stamps a row "Yesterday", then the weekday for the last week,
    // then a date — never a date-plus-clock, which is what a mail client does.
    var midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    var days = Math.floor((midnight - new Date(at.getFullYear(), at.getMonth(), at.getDate())) / 86400000)
    if (days === 1) return "Yesterday"
    if (days > 1 && days < 7) return Qt.formatDate(at, "ddd")
    var date = at.getFullYear() === now.getFullYear() ? root.dateFormat : root.dateFormatWithYear
    return Qt.formatDate(at, date)
  }

  // ------------------------------------------------------------ processes
  Process {
    id: threadProc
    property bool sawExit: false
    stdout: StdioCollector {
      onStreamFinished: {
        // `opened` matters: a load finishing after the panel closed must not
        // render into a hidden view or mark the thread read unseen.
        var belongsHere = root.surfaceOpen && root.inThread && String(root.active.chat) === root.threadRunningChat
        if (!belongsHere) return
        // A send or failure happened after this request took its snapshot.
        // Keep the current bubbles and request a fresh snapshot on exit.
        if (root.threadPendingRevision !== root.pendingRevision) {
          root.requestThreadLoad(root.threadRunningChat)
          return
        }
        root.loading = false
        try {
          var d = JSON.parse(text.trim())
          if (d.ok === true) {
            var list = Array.isArray(d.bubbles) ? d.bubbles : []
            root.noteThreadService(root.threadRunningChat, d.service)
            var left = MessageQueue.afterLoad(root.acts, root.threadRunningChat, list, root.threadActsDone, TapbackActions.myTapback)
            if (hostWidget && hostWidget.setActs) hostWidget.setActs(left.acts)
            // the tool is done but chat.db does not show it yet (a self-thread's echo lags): look again
            if (left.again) {
              root.reloadChat = root.threadRunningChat
              reloadTimer.restart()
            }
            list = MessageQueue.overlay(list, left.acts, root.threadRunningChat)
            var j = JSON.stringify(list)
            // What the eye can now see: the newest ts in THIS snapshot — of
            // real rows; a pending bubble carries this machine's clock.
            var seen = ""
            for (var k = 0; k < list.length; k++) {
              if (list[k].pending === true || list[k].scheduled === true) continue
              var ts = String(list[k].seen_ts || list[k].ts || ""); if (ts > seen) seen = ts
            }
            // Nothing below a reader who is up in the history. It is loaded again when they come back down.
            if (!flick.stick && !root.firstLoad) seen = root.seenTs
            // thread.ts hands back the sends it is still waiting on for this
            // chat; keep asking for a few seconds, then leave it to the next
            // ordinary reload (the bubble stays up either way).
            if (Array.isArray(d.pending)) {
              var chat = root.threadRunningChat
              if (hostWidget && hostWidget.uncertainSends && root.checkingSends.length)
                hostWidget.uncertainSends = Inbox.recoveries(hostWidget.uncertainSends, root.checkingSends,
                  d.pending.filter(function(p) { return root.checkingSends.some(function(q) { return p.localId === q.localId }) }), SendState.UNCONFIRMED)
              root.pendingSends = root.pendingSends.filter(function(p) { return p.chat !== chat })
                .concat(d.pending.filter(function(p) { return !p.replyGuid && !p.replyText && !p.replyAttachment }))
              if (hostWidget && typeof hostWidget.reconcileReplies === "function") hostWidget.reconcileReplies(chat, d.pending)
              if (d.pending.some(function(p) { return p.failed !== true }) && root.reloadTries < 8) {
                root.reloadTries++
                root.reloadChat = chat
                reloadTimer.restart()
              } else {
                root.reloadTries = 0
              }
            }
            if (j === root.bubblesJson) {
              // Nothing changed — do NOT rebuild the Repeater (a rebuild
              // resets scroll and re-decodes every image). Push pings mostly
              // produce identical content; this makes them free. Clear
              // pinToBottom so a later image decode never yanks a reader who
              // scrolled up after this no-op reload.
              root.pinToBottom = false
              root.rendered = true
              root.seenTs = seen
              root.markRead(root.threadRunningChat, seen)
              return
            }
            var place = root.notePlace(list)
            root.bubbles = list
            root.bubblesJson = j
            root.holdPlace(place)
            root.rendered = true
            root.seenTs = seen
            // Pin only on the thread's FIRST load or when the user was
            // already at the bottom — never while they read history.
            root.pinToBottom = root.firstLoad || (flick.stick && !root.placeItem)
            root.firstLoad = false
            Qt.callLater(root.autoFetchImages)
            // A dot means "looked at", so clear it only after content loaded —
            // and only through what loaded, never the sidebar's newer ts.
            root.markRead(root.threadRunningChat, seen)
          } else {
            root.bubbles = []
            root.rendered = false
            root.note = String(d.error || "could not load this thread")
          }
        } catch (e) {
          root.bubbles = []
          root.rendered = false
          root.note = "could not load this thread"
        }
      }
    }
    property int runId: 0
    function finishExit(code, runId) {
      if (runId !== threadProc.runId || threadProc.running) return
      var completedChat = root.threadRunningChat
      if (completedChat === "") return
      var belongsHere = root.inThread && String(root.active.chat) === completedChat
      root.threadRunningChat = ""
      if (belongsHere && root.pendingThreadChat === "") root.loading = false
      if (belongsHere && code !== 0) root.note = "thread loader failed (exit " + code + ")"
      if (root.pendingThreadChat !== "") Qt.callLater(root.startNextThreadLoad)
    }
    onRunningChanged: if (!running) {
      var id = threadProc.runId
      Qt.callLater(function() {
        if (id === threadProc.runId && !threadProc.sawExit && !threadProc.running && root.threadRunningChat !== "") threadProc.finishExit(-1, id)
      })
    }
    onExited: function(code, status) {
      threadProc.sawExit = true
      var id = threadProc.runId
      Qt.callLater(function() { threadProc.finishExit(code, id) })
    }
  }

  Process {
    id: sendProc
    property string lastErr: ""
    property bool sawExit: false
    // imsg-send says WHY it refused (too long, not authorized, no SMS chat) on
    // stderr; "send failed (exit 1)" told the user nothing (war room #24).
    stderr: StdioCollector { onStreamFinished: sendProc.lastErr = text.trim().split("\n").filter(function(l) { return l.trim() !== "" }).pop() || "" }
    function settle(code, status) {
      var completedChat = root.sendChat
      if (completedChat === "") return
      var completedText = root.sendText
      var completedStamp = root.sendStamp
      var completedId = root.sendLocalId
      var belongsHere = root.inThread && String(root.active.chat) === completedChat
      root.sendChat = ""
      root.sendText = ""
      root.sendStamp = ""
      root.sendLocalId = ""
      if (code === 0 && status === 0) {
        // The bubble is already up; reload to swap it for the real row.
        root.pendingRevision++
        root.pendingSends = SendState.finishSend(root.pendingSends, completedId)
        root.reloadChat = completedChat
        reloadTimer.restart()
      } else {
        var failure = SendState.textSendFailure(code, status, sendProc.lastErr)
        var reason = failure.reason
        root.failPending(completedChat, completedId, reason, completedText, completedStamp)
        if (!failure.restore && hostWidget && hostWidget.uncertainSends) {
          hostWidget.uncertainSends = Inbox.recoveries(hostWidget.uncertainSends, [],
            root.pendingSends.filter(function(p) { return p.localId === completedId }), SendState.UNCONFIRMED)
          root.reloadChat = completedChat
          reloadTimer.restart()
        }
        if (belongsHere) {
          if (failure.restore && composeField.text === "" && !root.replyTarget && !root.attachCount) {
            composeField.text = completedText
            root.restoredSendId = completedId
          }
          root.note = failure.restore ? "send failed: " + reason : reason
        }
      }
      if (belongsHere && root.surfaceOpen && !root.peeking) composeField.forceActiveFocus()
      Qt.callLater(root.pumpSend)
    }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!sawExit && !running && root.sendChat !== "") sendProc.settle(-1, 0)
    })
    onExited: function(code, status) {
      sendProc.sawExit = true
      Qt.callLater(function() { sendProc.settle(code, status) })
    }
  }

  // imsg-react runs in hostWidget (BarWidget), which outlives this view.
  Connections {
    target: root.hostWidget
    function onReplyPendingChanged() { root.pendingRevision++ }
    function onReplyExited(job, code, reason) {
      if (root.surfaceOpen && root.inThread && String(root.active.chat) === job.chat) {
        root.note = reason
        if (SendState.replyCanRestore(code) && composeField.text === "" && !root.replyTarget && !root.attachCount) {
          composeField.text = job.text
          root.replyTarget = job.reply
        }
        root.requestThreadLoad(job.chat)
      }
    }
    function onActLanded(act) { if (root.surfaceOpen && root.inThread && root.active && String(root.active.chat) === act.chat) root.requestThreadLoad(act.chat) }
    function onActRefused(act) {
      if (!root.surfaceOpen || !root.inThread || !root.active || String(root.active.chat) !== act.chat) return
      unseenRefusal.act = act
      unseenRefusal.restart()
      root.requestThreadLoad(act.chat)     // as it was before
    }
    function onFacetimeUpdated(chat, phase, ok) {
      if (ok) {
        if (phase === "opening" && root.surfaceOpen && root.inThread && root.active && String(root.active.chat) === chat) {
          root.requestThreadLoad(chat)
        }
      } else if (root.surfaceOpen && root.inThread && root.active && String(root.active.chat) === chat) {
        var ftWhy = root.hostWidget && typeof root.hostWidget.takeFaceTimeFailure === "function" ? root.hostWidget.takeFaceTimeFailure(chat) : ""
        if (ftWhy !== "") root.note = ftWhy
      }
    }
    function onConversationBlocked(chat) {
      if (root.active && String(root.active.chat || "") === chat) {
        root.stopAudio()
        root.clearAttachments()
        root.clearThread()
      }
    }
  }

  // Attachment fetcher: one job at a time off root.fetchQueue.
  Process {
    id: fetchProc
    property int runId: 0
    property bool sawExit: false
    property bool streamDone: false
    stdout: StdioCollector {
      onStreamFinished: {
        fetchProc.streamDone = true
        var id = root.fetchingId
        try {
          var d = JSON.parse(text.trim())
          if (d.missing === true) {
            if (root.askForFile(root.fetchJob)) return
            if (!root.icloudOn) d.error = "the Mac does not have this file; Settings ▸ Messages has it fetched from iCloud"
          }
          // A copy fetches the ORIGINAL for the clipboard; the bubble keeps
          // the preview it already draws. Swapping its source and metrics
          // re-decodes and re-lays out the picture under the reader's eyes.
          var keepInline = (root.fetchJobAction === "open" || root.fetchJobAction === "copy" || root.fetchJobAction === "save" || root.fetchJobAction === "forward") && !!root.attFiles[id]
          var m = Object.assign({}, root.attFiles)
          if (!keepInline) m[id] = d.ok === true ? String(d.url || "") : ""
          root.attFiles = m
          var ratio = Number(d.pixelRatio)
          var pixelWidth = Number(d.pixelWidth)
          var pixelHeight = Number(d.pixelHeight)
          if (!isFinite(ratio) || ratio < 1 || ratio > 4) ratio = 1
          if (!isFinite(pixelWidth) || pixelWidth < 1 || pixelWidth > 100000) pixelWidth = 0
          if (!isFinite(pixelHeight) || pixelHeight < 1 || pixelHeight > 100000) pixelHeight = 0
          if (!keepInline) {
            var metrics = Object.assign({}, root.attMetrics)
            metrics[id] = { pixelRatio: ratio, pixelWidth: pixelWidth, pixelHeight: pixelHeight, animated: d.animated === true, renderMime: String(d.renderMime || ""), animationUnavailable: d.animationUnavailable === true, audio: d.audio || null, video: d.video || (root.attMetrics[id] || {}).video || null }
            root.attMetrics = metrics
          }
          root.settleAudioFetch(id, d.ok === true, d.error || "")
          if (root.fetchJobAction === "video-play") root.settleVideoFetch(id, d.ok === true, d.error || "")
          if (d.ok === true && root.fetchJobAction === "copy") {
            // The Mac converts HEIC/HEIF to JPEG on the way (fetch.ts wantsJpeg),
            // so the clipboard type must say what the bytes are. Path and type
            // travel as arguments, never interpolated into the script.
            var mime = root.fetchJobMime === "image/heic" || root.fetchJobMime === "image/heif" ? "image/jpeg" : root.fetchJobMime
            Quickshell.execDetached(["sh", "-c", 'wl-copy --type "$1" < "$2"', "sh", mime, String(d.path || "")])
            root.note = "copied"
            noteTimer.restart()
          } else if (d.ok === true && root.fetchJobAction === "forward") {
            if (root.active && String(root.active.chat) === root.forwardFilesTo) root.addAttachment(String(d.path || ""))
          } else if (d.ok === true && root.fetchJobAction === "save") {
            // Path and name are arguments; the script only accepts a fetched
            // original inside the media cache and writes without replacing.
            if (!saveProc.running) {
              saveProc.command = ["bun", root.saveAttachmentScript, String(d.path || ""), root.fetchJobName]
              saveProc.running = true
            } else root.note = "a save dialog is already open"
          } else if (d.ok === true && root.fetchJobAction === "open") {
            // The ordinary Open route remains the fallback when QtMultimedia cannot load.
            if (String(root.fetchJobMime || "").toLowerCase().indexOf("audio/") === 0) {
              if (d.audio && d.audio.externalDemuxer)
                root.playExternalAudio(d.audio.externalDemuxer, String(d.path || ""))
              else root.note = "Audio format unavailable — right-click to save"
            } else if (!String(d.path || "").endsWith(".bin") && root.openableMime(d.renderMime || root.fetchJobMime)) {
              if (root.surfaceOpen && root.isImageMime(d.renderMime || root.fetchJobMime))
                quickLook.show(d.url, root.fetchJobName, d.animated === true, d.pixelWidth, d.pixelHeight)
              else root.openInViewer(String(d.url || ""))
            } else {
              root.note = "saved, not opened (" + (root.fetchJobMime || "unknown type") + "): " + String(d.path || "")
            }
          }
          if (d.ok !== true && d.online === false) root.note = "fetch failed — Mac unreachable"
          // A click deserves the reason (a photo Messages in iCloud has not
          // brought to the Mac yet reads as "no such attachment" otherwise);
          // auto-pulls stay quiet so a scroll through old media is not a toast storm.
          else if (d.ok !== true && root.fetchJobAction !== "")
            root.note = "fetch failed — " + String(d.error || "unknown error").replace(/^error:\s*/, "")
        } catch (e) {
          root.settleAudioFetch(id, false, "invalid fetch response")
          root.settleVideoFetch(id, false, "invalid fetch response")
          var m2 = Object.assign({}, root.attFiles)
          m2[id] = ""
          root.attFiles = m2
        }
      }
    }
    function finishFetch(runId) {
      if (runId !== fetchProc.runId || fetchProc.running || root.fetchingId === "") return
      if (!fetchProc.streamDone) root.settleAudioFetch(root.fetchingId, false, "fetch process ended")
      if (!fetchProc.streamDone) root.settleVideoFetch(root.fetchingId, false, "fetch process ended")
      root.fetchingId = ""
      Qt.callLater(root.pumpFetch)
    }
    onRunningChanged: if (!running) {
      var id = fetchProc.runId
      Qt.callLater(function() {
        if (id === fetchProc.runId && !fetchProc.sawExit && !fetchProc.running && root.fetchingId !== "") fetchProc.finishFetch(id)
      })
    }
    onExited: function(code, status) {
      fetchProc.sawExit = true
      var id = fetchProc.runId
      Qt.callLater(function() { fetchProc.finishFetch(id) })
    }
  }

  // Save image… / Save…: zenity picker + no-overwrite copy (save-attachment.ts).
  Process {
    id: saveProc
    stdout: StdioCollector {
      onStreamFinished: {
        try {
          var r = JSON.parse(text.trim())
          root.note = r.ok === true ? String(r.detail || "saved") : "save failed — " + String(r.error || "unknown error")
        } catch (e) {
          root.note = "save failed"
        }
      }
    }
  }

  // Clipboard snapshot (Ctrl+V): image → draft chip, text → insert at cursor.
  Process {
    id: pasteProc
    stdout: StdioCollector {
      onStreamFinished: {
        // A slow clipboard read must never attach content to a conversation
        // the user has since navigated away from (Codex finding #2).
        if (!root.inThread || String(root.active.chat) !== root.pasteChat) return
        try {
          var d = JSON.parse(text.trim())
          if (d.kind === "image" || d.kind === "file") root.addAttachment(String(d.path || ""))
          else if (d.kind === "text") {
            composeField.insert(composeField.cursorPosition, String(d.text || ""))
          }
        } catch (e) { /* clipboard empty or helper failed — nothing to paste */ }
      }
    }
  }

  function applyFileReceipt(receipt, belongsHere) {
    if (receipt.fileSent) {
      if (belongsHere) root.removeAttachment(root.sendDraftPath)
      root.reloadChat = root.fileSendChat
      reloadTimer.restart()
    }
    // The first part owns the caption. A later failure must not offer it
    // again. Leave any newer draft or same-path chip in another chat alone.
    if (receipt.captionSent && root.fileSendText !== "") {
      if (belongsHere && composeField.text === root.fileSendText) composeField.text = ""
      if (root.drafts[root.fileSendChat] === root.fileSendText) Inbox.setDraft(root.hostWidget, root.fileSendChat, "")
      root.fileSendText = ""
    }
  }

  // Only the deferred exit consumes the receipt. The output stream can
  // finish before or after running becomes false. Neither starts another
  // part or clears the queue. A late callback cannot settle a later part.
  function finishFileSend(part) {
    if (part !== fileSendProc.part || fileSendProc.running || root.sendDraftPath === "") return
    var belongsHere = root.inThread && String(root.active.chat) === root.fileSendChat
    var receipt = SendState.fileSendReceipt(fileSendProc.output)
    root.applyFileReceipt(receipt, belongsHere)
    root.sendDraftPath = ""
    // Sent, the reply is over; refused, its target stays beside the file for another try.
    if (receipt.fileSent && root.replyTarget && String(root.replyTarget.guid) === root.fileReplyGuid) {
      root.replyTarget = null
      root.scrollConversation(flick.contentHeight)   // to where it lands, as a text does
    }
    if (receipt.ok) {
      if (root.fileQueue.length > 0) {
        Qt.callLater(root.pumpFileSend)
        return
      }
      if (belongsHere) root.note = ""
    } else {
      var left = root.fileQueue.length + (receipt.fileSent ? 0 : 1)
      var err = fileSendProc.sawExit ? receipt.error : "Could not start the file helper"
      if (belongsHere) {
        root.note = left > 0 ? err + " · " + left + " still attached" : err
      } else if (root.hostWidget && typeof root.hostWidget.recordFileSendFailure === "function") {
        root.hostWidget.recordFileSendFailure(root.fileSendChat, err)
      }
    }
    root.fileQueue = []
    root.sendCaption = ""
    root.sendService = ""
    root.sendGroupGuid = ""
    root.fileReplyGuid = ""
    root.fileSendChat = ""
    root.fileSendText = ""
    if (belongsHere && root.surfaceOpen && !root.peeking) composeField.forceActiveFocus()
  }

  Process {
    id: fileSendProc
    property int part: 0
    property string output: ""
    property bool sawExit: false
    stdout: StdioCollector { onStreamFinished: fileSendProc.output = text }
    onExited: function(code, status) {
      fileSendProc.sawExit = true
      Qt.callLater(root.finishFileSend, fileSendProc.part)
    }
    onRunningChanged: if (!running && !fileSendProc.sawExit) {
      // A helper which failed to start may never emit exited.
      Qt.callLater(root.finishFileSend, fileSendProc.part)
    }
  }

  Process {
    id: contactProc
    property int seq: 0
    onStarted: seq = root.contactSeq
    stdout: StdioCollector {
      onStreamFinished: {
        if (!root.newMode || contactProc.seq !== root.contactSeq) return // Esc'd or superseded
        try {
          var d = JSON.parse(text.trim())
          if (d.ok === true) {
            root.newResults = (root.forwarding ? root.forwardChoices(root.newQueryRan) : []).concat(Array.isArray(d.results) ? d.results : [])
            root.newCursor = 0
            root.newNote = root.newResults.length === 0 ? "no matches — try a number or email" : ""
          } else {
            root.newNote = String(d.error || "contact search failed")
          }
        } catch (e) {
          root.newNote = "contact search failed"
        }
      }
    }
    onExited: if (root.contactPending !== "") {
      root.contactPending = ""
      if (root.newMode) Qt.callLater(root.runContactSearch)
    }
  }

  Process {
    id: searchProc
    property int seq: 0
    onStarted: seq = root.searchSeq
    stdout: StdioCollector {
      onStreamFinished: {
        if (!root.searching || searchProc.seq !== root.searchSeq) return // Esc'd or superseded
        try {
          var d = JSON.parse(text.trim())
          if (d.ok === true) {
            root.searchResults = Array.isArray(d.results) ? d.results : []
            root.searchNote = root.searchResults.length === 0 ? "no matches" : ""
            if (root.searchCursor >= root.searchResults.length)
              root.searchCursor = Math.max(0, root.searchResults.length - 1)
          } else {
            root.searchNote = String(d.error || "search failed")
          }
        } catch (e) {
          root.searchNote = "search failed"
        }
      }
    }
    // A query queued mid-run fires now; runSearch reads the LIVE field, so
    // anything typed since supersedes the queued text automatically.
    onExited: if (root.searchPending !== "") {
      root.searchPending = ""
      if (root.searching) Qt.callLater(root.runSearch)
    }
  }

  // TextField textChanged never reached this window. Poll the field
  // while composing. Enter still opens the highlight.
  Timer {
    id: newSearchWatch
    interval: 50
    repeat: true
    running: root.newMode && root.surfaceOpen
    property string lastQ: ""
    onRunningChanged: lastQ = ""
    onTriggered: {
      var q = root.newFieldQuery()
      if (q === lastQ) return
      lastQ = q
      root.scheduleContactSearch()
    }
  }
  Timer {
    id: newSearchTimer
    interval: 150
    repeat: false
    onTriggered: {
      if (!root.newMode) return
      if (root.newFieldQuery() === "") {
        root.newResults = []
        root.newNote = ""
        root.newQueryRan = ""
        root.newCursor = 0
        return
      }
      root.runContactSearch()
    }
  }
  Timer {
    id: searchWatch
    interval: 50
    repeat: true
    running: (searchField.activeFocus || root.searching) && root.surfaceOpen
    property string lastQ: ""
    onRunningChanged: lastQ = ""
    onTriggered: {
      var q = root.searchFieldQuery()
      if (q === lastQ) return
      lastQ = q
      root.scheduleSearch()
    }
  }
  Timer {
    id: searchTimer
    interval: 150
    repeat: false
    onTriggered: {
      if (root.searchFieldQuery() === "") return
      root.runSearch()
    }
  }
  // A cursor that rests on a row for a beat shows that thread (Messages'
  // sidebar behaviour). Restarted on every move, so a held arrow key does not
  // start a load per row; the thread loader's latest-wins queue drops whatever
  // a fast scroll still managed to start.
  Timer { id: peekTimer; interval: 250; onTriggered: root.peekCursor() }
  Timer { id: flashGuidTimer; interval: 1400; onTriggered: root.flashGuid = "" }
  Timer {
    id: reloadTimer
    // Messages usually has the row within a few hundred ms of osascript
    // returning; a reload that beats it keeps the pending bubble (thread.ts)
    // and tries again. No `loading` flag: the bubble is already on screen,
    // and a "loading…" flash after every send is the thing we are removing.
    //
    // This is now the FALL-BACK, not the mechanism: Messages writing the row
    // is a chat.db change, so `imsg watch` pings and the 60 ms push debounce
    // reloads the open conversation well before this fires. It stays for the
    // case where the watcher is down (sleep, network) and the 6 s poll is all
    // there is — 250 ms rather than 600 because a retry that arrives early
    // costs one cheap reload and keeps the pending bubble anyway.
    interval: 250
    onTriggered: if (root.inThread && String(root.active.chat) === root.reloadChat) {
      root.requestThreadLoad(root.reloadChat)
    }
  }

  // ---- keyboard navigation (the host's PanelKeyCatcher calls these).
  // The cursor stops at the ends rather than wrapping: with 300 threads a
  // press past the last row landing at the top reads as a jump, not a loop
  // (Omarchy's Dropdown clamps the same way).
  // `dx` is a step along a row of pinned tiles (the popout's catcher hands it
  // over for Left, Right, h and l; the window asks through catchNavKey and
  // handleTextKey). It answers whether the key was the list's: false means
  // there is no tile that way, and in the window Right then means the pane.
  function moveCursor(dy, dx) {
    var across = dx ? (dx > 0 ? 1 : -1) : 0, down = across !== 0 || !dy ? 0 : (dy > 0 ? 1 : -1)
    if (searchShowing && listShowing) {
      if (down === 0) return false
      onResults = true
      if (down < 0 && searchCursor <= 0) refocusSearch()
      else moveSearchCursor(down)
      return true
    }
    if (contactReview.opened || !listShowing || threads.length === 0 || (across === 0 && down === 0)) return false
    var next = ListKeys.stepList(cursor, across, down, threads.length, pinCount, pinColumns, pinGoal)
    // Up from the top row hands focus to the search field above the list,
    // and Down in an empty field hands it back (Omarchy's SearchableDropdown).
    if (next === ListKeys.LIST_ABOVE) { startSearch(); return true }
    if (next === cursor && across !== 0) return false
    pinStepping = down !== 0
    cursor = next
    pinStepping = false
    cursorMoved()
    return true
  }
  /** Every way the thread cursor moves ends here: keep the row in view and,
   *  in split view, arm the preview — arrows, paging and Home/End alike. */
  function cursorMoved() {
    scrollCursorIntoView()
    if (splitView) peekTimer.restart()
  }
  // Keep the cursor row inside threadFlick's viewport. The list is a
  // multi-section Column (pinned grid, headers, three Repeaters), so there is
  // no ListView.positionViewAtIndex — same helper as Omarchy's audio and
  // tailscale panels. Synchronous: a cursor move does not touch the model, so
  // the row is already laid out, and the binding that set cursorRow ran
  // before the caller reached this line.
  function scrollCursorIntoView() {
    var row = cursorRow
    if (!row || threadFlick.height <= 0) return   // (a surface still opening has no viewport to measure against)
    var margin = Style.space(6)
    var top = row.mapToItem(threadFlick.contentItem, 0, 0).y
    var bottom = top + row.height
    var maxY = Math.max(0, threadFlick.contentHeight - threadFlick.height)
    if (top < threadFlick.contentY + margin)
      threadFlick.contentY = Math.max(0, top - margin)
    else if (bottom > threadFlick.contentY + threadFlick.height - margin)
      threadFlick.contentY = Math.min(maxY, bottom + margin - threadFlick.height)
  }
  function activateCursor() {
    if (searchShowing && listShowing) {
      // (the popout's catcher sends one Return as two of these: the match box is open by the second)
      if (searchResults.length > 0 && !historyOpen) { onResults = true; acceptSearchField() }
      return
    }
    if (listShowing && cursor >= 0) openThread(threads[cursor])
  }
  // ---- paging: PgUp/PgDn select the row at the edge of the viewport, and
  // page a screen (one row of overlap) when the cursor is already there;
  // Home/End take the first/last row. Omarchy's menu, clipboard and emoji
  // lists bind the same four keys. Whichever of the three lists is showing
  // — new-message hits, search hits, threads — is the one that moves.
  function repeaterItems(rep) {
    var out = []
    for (var i = 0; i < rep.count; i++) out.push(rep.itemAt(i))
    return out
  }
  /** Index into `items` of the topmost (dy < 0) or bottommost (dy > 0) row
   *  wholly inside `fl`'s viewport; a partly visible row is the fallback
   *  (a row taller than the view); -1 when nothing is laid out. Wholly, not
   *  partly: a sliver of the neighbour above the cursor must not count, or
   *  the next PgUp steps one row instead of paging. */
  function edgeVisible(fl, items, dy) {
    var top = fl.contentY + (fl.headRoom || 0), bottom = fl.contentY + fl.height, partial = -1   // (headRoom: under the header is not in view)
    for (var k = 0; k < items.length; k++) {
      var i = dy < 0 ? k : items.length - 1 - k
      var it = items[i]
      if (!it) continue
      var y = it.mapToItem(fl.contentItem, 0, 0).y
      if (y >= bottom || y + it.height <= top) continue
      if (partial < 0) partial = i
      if (dy < 0 ? y >= top - 1 : y + it.height <= bottom + 1) return i
    }
    return partial
  }
  /** The row PgUp/PgDn lands on: the edge row, or — when the cursor already
   *  sits there — the edge row after paging so the cursor row lands at the
   *  opposite edge. null when the list has nothing laid out. */
  function pageTo(fl, items, currentItem, dy) {
    var edge = edgeVisible(fl, items, dy)
    if (edge >= 0 && items[edge] === currentItem) {
      var y = currentItem.mapToItem(fl.contentItem, 0, 0).y, m = Style.space(6)
      var max = Math.max(0, fl.contentHeight - fl.height)
      fl.contentY = Math.max(0, Math.min(max, dy < 0 ? y + currentItem.height + m - fl.height : y - m))
      edge = edgeVisible(fl, items, dy)
    }
    return edge >= 0 ? items[edge] : null
  }
  function indexOfChat(chat) {
    for (var i = 0; i < threads.length; i++) if (String(threads[i].chat) === String(chat)) return i
    return -1
  }
  // Which of the three lists the paging keys drive, answered once per press:
  // its rows, its length, how a landed row maps back to a cursor index
  // (search/new rows carry their model index; a thread row is found by chat,
  // since the thread list is two Repeaters), and how its cursor is set.
  function activeList() {
    if (newMode) return { items: repeaterItems(newRepeater), count: newResults.length,
      indexOf: function(it) { return it.index }, set: function(i) { newCursor = i; scrollCursorIntoView() } }
    if (searchShowing) return { items: repeaterItems(searchRepeater), count: searchResults.length,
      indexOf: function(it) { return it.index }, set: function(i) { searchCursor = i; scrollCursorIntoView() } }
    return { items: repeaterItems(pinnedRepeater).concat(repeaterItems(chronologicalRepeater)), count: threads.length,
      indexOf: function(it) { return indexOfChat(it.modelData.chat) }, set: function(i) { cursor = i; cursorMoved() } }
  }
  function pageActive(dy) {
    var l = activeList(), it = pageTo(threadFlick, l.items, cursorRow, dy)
    if (it) l.set(l.indexOf(it))
  }
  function jumpActive(toEnd) {
    var l = activeList()
    if (l.count > 0) l.set(toEnd ? l.count - 1 : 0)
  }
  /** PgUp/PgDn/Home/End for whichever list is showing; true if consumed. */
  function catchPagingKey(key) {
    if (key === Qt.Key_PageUp) { pageActive(-1); return true }
    if (key === Qt.Key_PageDown) { pageActive(1); return true }
    if (key === Qt.Key_Home) { jumpActive(false); return true }
    if (key === Qt.Key_End) { jumpActive(true); return true }
    return false
  }
  /** The list's letters, for the popout and the window alike. The popout
   *  reaches this through Omarchy's PanelKeyCatcher (which takes j and k itself,
   *  as the arrows, and hands every other character here); the window through
   *  catchNavText. A letter for the list goes here and nowhere else. */
  function handleTextKey(text, modifiers) {
    if (text === "?") { showShortcuts(); return true }
    // Shift+U is every conversation, u the one under the cursor. Shift itself is asked, never the
    // letter's case: Caps Lock must not turn one into the other.
    if ((text === "u" || text === "U") && (modifiers & Qt.ShiftModifier) && !(modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) && !searching && !newMode) { markAllRead(); return true }
    if (text === "j" || text === "k") { moveCursor(text === "j" ? 1 : -1); return true }
    // (the tile beside this one, and nothing more: Right's other meaning in the window is the arrow's alone)
    if (text === "h" || text === "l") { moveCursor(0, text === "l" ? 1 : -1); return true }
    if (text === "/") { refocusSearch(); return true }
    if (text === "n" || text === "N") { startNew(); return true }
    if ((text === "m" || text === "M") && listShowing) { openMore(true); return true }
    // (the popout's alone, as its button is: in the window it is open already)
    if ((text === "o" || text === "O") && online && listShowing && !splitView) { openApp(); return true }
    if (text >= "1" && text <= "9") {
      if (searching || newMode) return false
      var i = Number(text) - 1
      if (i < 0 || i >= threads.length) return false
      openThread(threads[i])
      return true
    }
    if (text === "u" || text === "U") {
      if (searching || newMode) return false
      var t = threads[cursor]
      if (t) toggleRead(t)
      return true
    }
    if ((inThread && !splitView) || searching || newMode) return false
    if (text === "r" || text === "R") { if (hostWidget) hostWidget.refresh(true, false); return true }
    if (text === "a" || text === "A") { markAllRead(); return true }
    return false
  }
  /** A character typed on the window's list (BlipWindow's handlers, through
   *  navText, which drops every Ctrl, Alt and Super chord). The window has no
   *  PanelKeyCatcher, so this is its catcher: the same gate as the popout's
   *  (`blocked: view.editorActive`, which covers every field, the draft with
   *  or without text or a queued file, every menu, popup and selected bubble),
   *  plus the share sheet. What a letter does is handleTextKey's alone: keep no
   *  list of letters here, or the window and the popout drift apart again. */
  function catchNavText(text, modifiers) {
    if (editorActive || shareUrl !== "") return false
    return handleTextKey(text, modifiers) === true
  }
  /** Arrow/Enter/Space list navigation for a host without a PanelKeyCatcher
   *  (the window), as the catcher gives them to the popout: true if the key
   *  was consumed. A focused editor keeps its arrows
   *  — the search and new-message fields drive their own cursors. */
  function catchNavKey(key) {
    if (editorActive) return false
    if (shareUrl !== "") return shareKey(key) === true
    if (key === Qt.Key_Down || key === Qt.Key_Up || key === Qt.Key_Left || key === Qt.Key_Right) leaveButton()
    if (key === Qt.Key_Down) { moveCursor(1); return true }
    if (key === Qt.Key_Up) { moveCursor(-1); return true }
    if (key === Qt.Key_Return || key === Qt.Key_Enter || key === Qt.Key_Space) { if (!pressFocused()) activateCursor(); return true }
    if (key === Qt.Key_Backtab && searchTyped && !focusedButton()) { refocusSearch(); return true }
    // Left and Right are the pinned tile beside this one. Where there is none
    // (a row, or the end of a row of tiles), Right = into the right pane:
    // focus the compose field of the thread on screen (which commits a peek).
    // Left in an EMPTY compose field comes back.
    if ((key === Qt.Key_Left || key === Qt.Key_Right) && moveCursor(0, key === Qt.Key_Right ? 1 : -1)) return true
    if (key === Qt.Key_Right && inThread) { composeField.forceActiveFocus(); return true }
    return listShowing && catchPagingKey(key)
  }
  /** List-mode focus holder. The panel's PanelKeyCatcher takes the arrows,
   *  Enter and letters BEFORE the focused item and lets the rest fall
   *  through; parking focus here (rather than on the catcher itself) is what
   *  lets PgUp/PgDn/Home/End reach the list. The window's navCatcher does
   *  the same job with its own handler. */
  readonly property alias navigationKeys: navKeys
  Item {
    id: navKeys
    // the popout's list is a stop of its own on the way round (the window's is the navCatcher)
    activeFocusOnTab: root.listShowing && !root.splitView && !root.newMode
    Keys.onPressed: function(event) { if (root.catchTab(event) || root.catchNavKey(event.key)) event.accepted = true }
  }
  // ---- the buttons, by keyboard. A key a button does not take itself goes on to the host, where
  // Enter opens the cursor's row: the hosts ask these first.
  property bool justPressed: false
  /** The button (or link) that has the keyboard, or null. */
  function focusedButton() {
    var it = root.Window.activeFocusItem
    // (`visible`: an item that is hidden keeps the keyboard until something else takes it)
    return it && it.visible && it.activeFocusOnTab && (typeof it.press === "function" || typeof it.clicked === "function") ? it : null
  }
  /** Enter or Space on it. True for the rest of the turn as well: the popout's catcher sends one
   *  Return as two signals, and the first may have moved the keyboard on. */
  function pressFocused() {
    if (justPressed) return true
    var it = focusedButton()
    if (!it) return false
    justPressed = true
    Qt.callLater(function() { root.justPressed = false })
    if (typeof it.press === "function") it.press()
    else it.clicked()
    return true
  }
  /** The popout's Tab on the list and in the search field; between the buttons Qt moves it. The list is
   *  the first stop, then the title line and the search field; past either end the bar's next panel,
   *  which is what Tab does at once in Omarchy's own panels. */
  function tabTo(direction) {
    var at = searchField.activeFocus ? searchField : null
    var next = (at || navKeys).nextItemInFocusChain(direction > 0)
    // What a search found is under its field, so there the results are the last stop, not the first.
    if (searchTyped && listShowing) {
      if (at === searchField && direction > 0) { focusResults(); return }
      if (!at && direction < 0) { refocusSearch(); return }
      if (!at) { tabbedOut(direction); return }
    }
    if (listShowing && !newMode && (direction > 0 ? next === navKeys : !at)) { tabbedOut(direction); return }
    if (next) next.forceActiveFocus(direction > 0 ? Qt.TabFocusReason : Qt.BacktabFocusReason)
  }
  /** Tab on a stop that would hand it to Qt's own way round, which has no ends: the list and the search
   *  field, the first and the last. The window has no panel beside it and keeps Qt's. */
  function catchTab(event) {
    if (event.key !== Qt.Key_Tab && event.key !== Qt.Key_Backtab) return false
    if (splitView) {
      // (but a search's results are the next stop there too)
      if (event.key === Qt.Key_Backtab || (event.modifiers & Qt.ShiftModifier) || !searchTyped || !searchField.activeFocus) return false
      focusResults()
      return true
    }
    tabTo(event.key === Qt.Key_Backtab || (event.modifiers & Qt.ShiftModifier) ? -1 : 1)
    return true
  }
  /** An arrow on a button is the list's again, and takes the keyboard back with it. */
  function leaveButton() { if (listShowing && focusedButton()) navigationFocusRequested() }
  /** A button that went away with the keyboard on it (its last unread was read). */
  function buttonGone() { Qt.callLater(function() { if (!root.editorActive && !root.focusedButton()) root.keysHome() }) }
  function catchEscape() {
    if (root.historyOpen) { root.closeSheets(); return true }
    if (blockConfirmTarget !== null || blockedDrawerOpen || contactReview.opened || shareUrl !== "") return false
    if (newField.activeFocus || newMode) { exitNew(); return true }
    if (searchField.activeFocus || searching) { exitSearch(); return true }
    if (listShowing && (!inThread || peeking) && focusedButton()) { navigationFocusRequested(); return true }
    return false
  }
  /** Esc semantics for a host without a PanelKeyCatcher (the window): true if
   *  something was unwound, false if the host should close. */
  function unwind() {
    if (voiceRecorder.active) { voiceRecorder.cancel(); return true }
    if (gifPopup.visible) { gifPopup.close(); return true }
    if (root.historyOpen) { root.closeSheets(); return true }
    if (blockConfirmTarget !== null) { closeBlockConfirm(); return true }
    if (blockedDrawerOpen) { closeBlockedDrawer(); return true }
    if (contactReview.opened) { contactReview.back(); return true }
    if (shareUrl !== "") { closeShare(); return true }
    if (catchEscape()) return true
    // a conversation only peeked is the list's: Esc there closes, as the popout's list does
    if (inThread && !peeking) { back(); return true }
    return false
  }
  function focusDefault() {
    if (contactReview.opened) contactReview.forceActiveFocus()
    else if (inThread && !peeking) composeField.forceActiveFocus()
    else navigationFocusRequested()
  }
  /** The keyboard back where a conversation keeps it, after something in the
   *  bubbles had it: the draft, or the list while the thread is only peeked
   *  (the draft taking the keyboard is what commits a peek). */
  function keysHome() {
    if (contactReview.opened) return
    if (inThread && !peeking) composeField.forceActiveFocus()
    else navigationFocusRequested()
  }

  // ---- layout: one pane (popout) or two (window). Both panes always exist —
  // hiding, not unloading, keeps image state, selection, and scroll position.
  property bool splitView: false
  // Scaled like the text it holds, so names do not start eliding sooner
  // when `omarchy display text size` goes up.
  property int sidebarWidth: Style.space(320)
  property real userSidebarWidth: 0
  readonly property real sidebarUnit: Style.space(100) / 100
  readonly property real settledSidebarWidth: SidebarWidth.sidebarWidth(userSidebarWidth > 0 ? userSidebarWidth : sidebarWidth, width, sidebarUnit)
  // The list as Messages has it pulled all the way in: a column of avatars with the names under
  // them. Searching and New Message need a field, the unread filter its button and an offline Mac
  // its words, so each has the list back at its narrowest for as long as it lasts.
  readonly property bool railed: splitView && SidebarWidth.isRail(settledSidebarWidth, sidebarUnit)
    && online && !searching && !searchShowing && !newMode && !unreadOnly && !draftsOnly && folder === ""
  readonly property real effectiveSidebarWidth: railed ? settledSidebarWidth
    : Math.max(settledSidebarWidth, Style.space(SidebarWidth.LEAST))
  readonly property bool listShowing: splitView || !inThread

  RowLayout {
    anchors.fill: parent
    visible: !contactReview.opened
    spacing: 0

    // ------------------------------------------------------- thread pane
    Item {
      id: threadPane
      visible: root.listShowing
      Layout.fillHeight: true
      Layout.fillWidth: !root.splitView
      Layout.preferredWidth: root.splitView ? root.effectiveSidebarWidth : -1
      ColumnLayout {
        anchors.fill: parent
        // Gutters for the app: the popout's card supplies its own padding,
        // the window's panes had text flush against the borders (Fred).
        anchors.leftMargin: root.railed ? Style.space(8) : root.splitView ? Style.space(18) : 0
        anchors.rightMargin: root.railed ? Style.space(8) : root.splitView ? Style.space(18) : 0
        anchors.topMargin: root.splitView ? Style.space(10) : 0
        anchors.bottomMargin: root.splitView ? Style.space(10) : 0
        spacing: Style.space(root.splitView ? 14 : 8)
        // One line: what is unread, what to do about it, and the way to everything else. The words in
        // the middle come and go; the line they are on is always there, so nothing under it moves.
        RowLayout {
          id: titleLine
          visible: !root.railed
          Layout.fillWidth: true
          spacing: Style.space(8)
          RowLayout {
            spacing: Style.space(5)
            Text {
              text: "Blip"
              textFormat: Text.PlainText
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: root.fontTitle
              font.bold: true
            }
            // Standing rule (2026-12-23): the running version MUST stay visibly rendered on the app
            // header in both the popout and the full window so updates are always verifiable at a glance.
            Text {
              id: versionLabel
              objectName: "blipVersion"
              visible: root.version !== ""
              Layout.alignment: Qt.AlignBaseline
              text: "v" + root.version
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontCaption
            }
          }
          // What is unread and what to do about it. This takes the room the title and the buttons leave,
          // never more: a line wider than its column would push the whole list out of the pane. Short of
          // room, the sync mark loses its word, then goes; then "Mark all read" moves into the menu.
          Item {
            id: titleState
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            implicitWidth: 0
            implicitHeight: unreadPill.implicitHeight
            readonly property real gap: Style.space(8)
            readonly property bool wantsMark: root.canMarkAllRead && !root.searchShowing && !root.newMode
            readonly property bool wantsSync: root.readSync !== null && !root.newMode && !root.searchShowing
            readonly property real lead: unreadPill.visible ? unreadPill.implicitWidth : Math.ceil(stateText.implicitWidth)
            // The current list's unread. Messages uses the bar badge; the other two use their own counts.
            readonly property int shownUnread: root.folder === "unknown" ? root.unknownUnread : root.folder === "spam" ? root.spamUnread : root.unread
            // Mark and the sync mark keep their room first. An Unknown chip that does not fit is a menu row.
            // Spam is always one: Messages keeps it a menu away too, and it is not worth a place on this line.
            readonly property real markReserve: wantsMark ? gap + markAllBtn.implicitWidth : 0
            readonly property real syncReserve: wantsSync ? gap + syncRow.shortWidth : 0
            readonly property real chipBudget: width - lead - markReserve - syncReserve
            readonly property bool wantUnknown: root.online && !root.newMode && !root.searchShowing && root.folder === "" && root.unknownCount > 0
            readonly property bool wantSpam: root.online && !root.newMode && !root.searchShowing && root.folder === "" && root.spamCount > 0
            readonly property bool wantBack: root.folder === "unknown" || root.folder === "spam"
            readonly property bool unknownShown: !root.railed && wantUnknown && gap + unknownWidth <= chipBudget
            readonly property bool backShown: !root.railed && wantBack && gap + backWidth <= chipBudget
            readonly property real chipsShown: (unknownShown ? gap + unknownWidth : 0) + (backShown ? gap + backWidth : 0)
            readonly property bool markFits: lead + chipsShown + gap + markAllBtn.implicitWidth <= width
            readonly property real used: lead + chipsShown + (wantsMark && markFits ? gap + markAllBtn.implicitWidth : 0) + gap
            readonly property bool syncFits: used + syncRow.shortWidth <= width
            readonly property bool syncWordFits: used + syncRow.shortWidth + Style.space(4) + syncWord.implicitWidth <= width
            // the words' own height, not the text's: the ✕ can come from a taller font
            FontMetrics { id: pillFont; font: unreadPillText.font }
            TextMetrics { id: pillFull; font: unreadPillText.font; text: root.draftsOnly ? "DRAFTS  ✕" : titleState.shownUnread + " UNREAD" + (root.unreadOnly ? "  ✕" : "") }
            // Measured apart from the chip: hiding one must not change the width the fit just used.
            FontMetrics { id: chipFont; font: unreadPillText.font }
            TextMetrics { id: unknownMeasure; font: chipFont.font; text: "Unknown" + (root.unknownUnread > 0 ? " " + root.unknownUnread : "") }
            TextMetrics { id: backMeasure; font: chipFont.font; text: (root.folder === "spam" ? "Spam" : "Unknown") + " \u2715" }
            readonly property real unknownWidth: Math.ceil(Math.max(unknownMeasure.width, unknownMeasure.advanceWidth)) + Style.space(16)
            readonly property real backWidth: Math.ceil(Math.max(backMeasure.width, backMeasure.advanceWidth)) + Style.space(16)
            // The count is the filter: click it for the unread conversations alone, again for all.
            Rectangle {
              id: unreadPill
              objectName: "blipUnreadFilter"
              readonly property bool on: root.unreadOnly || root.draftsOnly
              readonly property bool full: Math.ceil(pillFull.advanceWidth) + Style.space(16) <= titleState.width
              visible: root.online && !root.newMode && (titleState.shownUnread > 0 || on)
              anchors.verticalCenter: parent.verticalCenter
              width: Math.min(implicitWidth, titleState.width)
              height: implicitHeight
              clip: true
              implicitWidth: Math.ceil(unreadPillText.implicitWidth) + Style.space(16)
              implicitHeight: Math.ceil(pillFont.height) + Style.space(6)
              radius: height / 2
              color: on ? root.mineFill : Qt.alpha(root.mineFill, unreadPillHover.hovered ? 0.42 : 0.26)
              Accessible.role: Accessible.Button
              Accessible.name: on ? "Show all conversations" : "Show only unread conversations"
              Accessible.onPressAction: press()
              activeFocusOnTab: true
              onVisibleChanged: if (!visible && focus) root.buttonGone()
              border.width: activeFocus ? 2 : 0
              border.color: on ? root.foreground : root.accent
              function press() {
                if (root.searching) root.exitSearch()
                if (root.draftsOnly) root.draftsOnly = false
                else root.unreadOnly = !root.unreadOnly
              }
              Text {
                id: unreadPillText
                anchors.centerIn: parent
                width: Math.min(implicitWidth, Math.max(0, parent.width - Style.space(6)))
                horizontalAlignment: Text.AlignHCenter
                elide: Text.ElideRight
                text: unreadPill.full ? pillFull.text
                  : root.draftsOnly ? "✕" : titleState.shownUnread + (unreadPill.on ? " ✕" : "")
                textFormat: Text.PlainText
                color: unreadPill.on ? root.mineText : root.foreground
                font.family: root.fontFamily
                font.pixelSize: root.fontCaption
                font.bold: true
                font.letterSpacing: 1.2
              }
              HoverHandler { id: unreadPillHover; cursorShape: Qt.PointingHandCursor }
              TapHandler { onTapped: unreadPill.press() }
              PanelToolTip {
                visible: unreadPillHover.hovered
                text: unreadPill.on ? "Show all conversations" : "Show only unread conversations"
                fontFamily: root.fontFamily
              }
            }
            Text {
              id: stateText
              visible: !unreadPill.visible
              anchors.verticalCenter: parent.verticalCenter
              width: Math.min(Math.ceil(implicitWidth) + 1, parent.width)
              text: (!root.online ? "Mac unreachable — bridge offline" : root.forwarding ? "forward to" : root.newMode ? "new message" : "all caught up").toUpperCase()
              textFormat: Text.PlainText
              color: !root.online ? root.urgent : root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontCaption
              font.bold: true
              font.letterSpacing: 1.2
              elide: Text.ElideRight
            }
            component FolderChip: Rectangle {
              id: chip
              property string label: ""
              property string tip: ""
              property bool filled: false
              property bool shown: false
              property string folderId: ""
              property real measured: 0
              visible: shown
              anchors.verticalCenter: parent.verticalCenter
              width: implicitWidth
              height: implicitHeight
              implicitWidth: measured
              implicitHeight: unreadPill.implicitHeight
              radius: height / 2
              color: filled ? root.mineFill : Qt.alpha(root.mineFill, chipHover.hovered ? 0.42 : 0.26)
              Accessible.role: Accessible.Button
              Accessible.name: label
              Accessible.onPressAction: press()
              activeFocusOnTab: shown
              onVisibleChanged: if (!visible && focus) root.buttonGone()
              border.width: activeFocus ? 2 : 0
              border.color: filled ? root.foreground : root.accent
              function press() {
                if (root.searching) root.exitSearch()
                root.folder = folderId
              }
              Text {
                id: chipText
                anchors.centerIn: parent
                text: chip.label
                textFormat: Text.PlainText
                color: chip.filled ? root.mineText : root.foreground
                font: unreadPillText.font
              }
              HoverHandler { id: chipHover; cursorShape: Qt.PointingHandCursor }
              TapHandler { onTapped: chip.press() }
              PanelToolTip { visible: chipHover.hovered; text: chip.tip; fontFamily: root.fontFamily }
            }
            FolderChip {
              id: unknownChip
              objectName: "blipUnknownChip"
              x: titleState.lead + titleState.gap
              measured: titleState.unknownWidth
              label: "Unknown" + (root.unknownUnread > 0 ? " " + root.unknownUnread : "")
              tip: "Unknown senders"
              shown: titleState.unknownShown
              folderId: "unknown"
            }
            FolderChip {
              id: backChip
              objectName: "blipFolderBack"
              x: titleState.lead + titleState.gap
              measured: titleState.backWidth
              label: (root.folder === "spam" ? "Spam" : "Unknown") + " \u2715"
              tip: "Messages"
              filled: true
              shown: titleState.backShown
              folderId: ""
            }
            Text {
              id: markAllBtn
              visible: titleState.wantsMark && titleState.markFits
              x: titleState.lead + titleState.chipsShown + titleState.gap
              anchors.verticalCenter: parent.verticalCenter
              text: "Mark all read"
              textFormat: Text.PlainText
              color: markAllHover.hovered ? root.mineFill : root.cyan
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
              font.underline: markAllHover.hovered || activeFocus
              Accessible.role: Accessible.Button
              Accessible.name: "Mark all read"
              Accessible.onPressAction: press()
              activeFocusOnTab: true
              onVisibleChanged: if (!visible && focus) root.buttonGone()
              function press() { root.markAllRead() }
              HoverHandler { id: markAllHover; cursorShape: Qt.PointingHandCursor }
              PanelToolTip {
                text: "Mark every conversation read (Shift+U)"
                visible: markAllHover.hovered
                fontFamily: root.fontFamily
              }
              TapHandler { onTapped: markAllBtn.press() }
            }
            // Reads waiting for the Mac (its screen is locked, say): how many. Hover for the sentence;
            // a click opens it under this line, the one thing here that makes room for itself.
            Row {
              id: syncRow
              objectName: "blipReadSyncIndicator"
              readonly property real shortWidth: syncIcon.width + spacing + Math.ceil(syncCount.implicitWidth)
              visible: titleState.wantsSync && titleState.syncFits
              onVisibleChanged: {
                if (visible) return
                root.readSyncExpanded = false
                if (focus) root.buttonGone()
              }
              readonly property color ink: activeFocus ? root.foreground : root.dim
              Accessible.onPressAction: press()
              activeFocusOnTab: true
              function press() { root.readSyncExpanded = !root.readSyncExpanded }
              x: titleState.used
              anchors.verticalCenter: parent.verticalCenter
              spacing: Style.space(4)
              Accessible.role: Accessible.Button
              Accessible.name: root.readSync ? String(root.readSync.label || "") : ""
              // drawn, as the search glass is: the font's own arrow is a speck at this size
              Canvas {
                id: syncIcon
                anchors.verticalCenter: parent.verticalCenter
                width: Style.space(12); height: width
                readonly property color strokeColor: syncRow.ink
                onStrokeColorChanged: requestPaint()
                onPaint: {
                  var ctx = getContext("2d")
                  ctx.reset()
                  ctx.scale(width / 16, height / 16)
                  ctx.strokeStyle = strokeColor
                  ctx.lineWidth = 1.5
                  ctx.lineCap = "round"
                  ctx.lineJoin = "round"
                  ctx.beginPath()
                  ctx.arc(8, 8, 5.2, 0, Math.PI * 1.74)
                  ctx.stroke()
                  ctx.beginPath()
                  ctx.moveTo(13.4, 1.9)
                  ctx.lineTo(13.4, 4.8)
                  ctx.lineTo(10.5, 4.8)
                  ctx.stroke()
                }
              }
              Text {
                id: syncCount
                anchors.verticalCenter: parent.verticalCenter
                text: root.readSync ? String(root.readSync.pending) : ""
                textFormat: Text.PlainText
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: root.fontBodySmall
              }
              Text {
                id: syncWord
                visible: titleState.syncWordFits
                anchors.verticalCenter: parent.verticalCenter
                text: "waiting"
                textFormat: Text.PlainText
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: root.fontBodySmall
              }
              HoverHandler { id: readSyncHover; cursorShape: Qt.PointingHandCursor }
              TapHandler { onTapped: syncRow.press() }
              PanelToolTip {
                visible: root.readSync !== null && !root.readSyncExpanded && readSyncHover.hovered
                width: Math.min(Style.space(280), Math.max(Style.space(180), listContent.width))
                text: root.readSync ? String(root.readSync.detail || "") : ""
                fontFamily: root.fontFamily
              }
            }
          }
          TopButton {
            id: moreBtn
            objectName: "blipMore"
            icon: "more"
            tooltipText: moreMenu.visible ? "" : "Saved, reminders, Mac connection (m)"
            Accessible.role: Accessible.Button
            Accessible.name: "More"
            Accessible.onPressAction: clicked()
            onClicked: root.openMore(activeFocus)
            // something in the menu wants a look: the bridge, or reads there was no room to show
            Rectangle {
              visible: root.healthAsks
              anchors.horizontalCenter: parent.right
              anchors.verticalCenter: parent.top
              anchors.horizontalCenterOffset: -1
              anchors.verticalCenterOffset: 1
              width: Style.space(8); height: width; radius: width / 2
              color: root.accent
              border.width: 1
              border.color: Commons.Color.background
            }
          }
          TopButton {
            id: newBtn
            visible: root.online && !root.newMode && !root.searchShowing
            onVisibleChanged: if (!visible && focus) root.buttonGone()
            icon: "plus"
            tooltipText: "New message (n)"
            Accessible.role: Accessible.Button
            Accessible.name: "New message"
            Accessible.onPressAction: clicked()
            onClicked: root.startNew()
          }
          TopButton {
            id: appBtn
            visible: root.online && !root.splitView
            icon: "window"
            tooltipText: "Open the app window (o)"
            Accessible.role: Accessible.Button
            Accessible.name: "Open the app window"
            Accessible.onPressAction: clicked()
            onClicked: root.openApp()
          }
        }
        Text {
          objectName: "blipReadSyncDetail"
          Layout.fillWidth: true
          visible: root.readSync !== null && root.readSyncExpanded
          text: root.readSync ? String(root.readSync.detail || "") : ""
          textFormat: Text.PlainText
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: root.fontCaption
          wrapMode: Text.WordWrap
        }
        Text {
          objectName: "blipToastErrorList"
          Layout.fillWidth: true
          visible: root.toastAllowlistError !== ""
          text: "Blip notifications: " + root.toastAllowlistError
          textFormat: Text.PlainText
          color: root.urgent
          font.family: root.fontFamily
          font.pixelSize: root.fontBodySmall
          wrapMode: Text.WordWrap
        }
        Text {
          objectName: "blipBlockErrorList"
          Layout.fillWidth: true
          visible: root.blocklistError !== ""
          text: "Blocklist: " + root.blocklistError
          textFormat: Text.PlainText
          color: root.urgent
          font.family: root.fontFamily
          font.pixelSize: root.fontBodySmall
          wrapMode: Text.WordWrap
        }

        // ---------------------------------------------------- scroll body
        Flickable {
          id: threadFlick
          Layout.fillWidth: true
          Layout.fillHeight: true
          Layout.topMargin: root.splitView ? 0 : Style.space(4)
          contentWidth: width
          contentHeight: listContent.implicitHeight
          clip: true
          boundsBehavior: Flickable.StopAtBounds
          interactive: contentHeight > height
          // The edge the list slides under, there once something has. It takes no row of its own.
          Rectangle {
            parent: threadFlick
            width: parent.width; height: 1; z: 5
            visible: threadFlick.contentY > 0
            color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12)
          }
          ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
          onContentYChanged: root.growRowsForScroll()

          // Wheel scrolling is DIRECT, 1:1 — no animation by default. Two
          // animated schemes (restarted easing, SmoothedAnimation chase) both
          // fought the MX Master's hi-res event flood and felt broken; hi-res
          // wheels are smooth by HARDWARE, so applying each delta immediately
          // is what a browser does. OPT-IN (`smooth_scroll=on`): a mouse-wheel
          // notch glides (smoothWheel, WheelGlide), retargeted rather than
          // restarted, so a flood of notches accumulates instead of fighting
          // itself. Touchpad pixel deltas are never animated.
          // The handler owns the event outright so the Flickable's own
          // wheel path can never double-apply it.
          // MouseArea.onWheel, NOT WheelHandler: instrumentation proved the
          // WheelHandler never received a single event on this stack — every
          // "stride" tweak was a placebo and the Flickable's native kinetic
          // path (the decaying one) was doing the scrolling. Omarchy's own
          // panels use MouseArea.onWheel; it works. NoButton + z:-1 so it
          // never steals clicks/hover from the rows above it.
          MouseArea {
            anchors.fill: parent
            z: -1
            acceptedButtons: Qt.NoButton
            onWheel: function(wheel) {
              root.landScrolls = false   // the reader is scrolling: a refresh must not pull the list back
              var d = root.wheelTravel(wheel, "list")
              var max = Math.max(0, threadFlick.contentHeight - threadFlick.height)
              var coast = root.fingerCoast(wheel, "list")
              // a finger back on the touchpad ends what the last one left coasting
              if (wheel.phase === Qt.ScrollBegin) threadGlide.stop()
              if (coast !== 0) threadGlide.by(-coast, WheelTravel.COAST_MS)
              else if (root.fromWheel(wheel) && root.smoothWheel) threadGlide.by(-d)
              else if (d !== 0) threadFlick.contentY = Math.max(0, Math.min(max, threadFlick.contentY - d))
              wheel.accepted = true
            }
          }

          ColumnLayout {
            id: listContent
            width: parent.width
            // One spacing in split view: inThread flips there with every preview,
            // and the sidebar must not shift. The popout tightens up in a thread.
            spacing: root.splitView ? Style.space(10) : (root.inThread ? Style.space(2) : Style.space(6))

            // ------------------------------------------------- OFFLINE
            Text {
              Layout.fillWidth: true
              visible: !root.online
              text: "The Mac is not reachable, so there is no iMessage bridge right now. "
                  + "chat.db and the AppleScript send path both live on the Mac — this machine is only a client. "
                  + "Wake the Mac (or check the network) and Blip reconnects on its own."
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
              wrapMode: Text.WordWrap
            }
            // Reachable, but signed out at the screen: the one failure that reads fine and
            // sends not at all (-10810). Said before anyone loses a draft to it.
            Text {
              Layout.fillWidth: true
              visible: root.macSignedOut
              text: "⚠ " + root.macSignedOutText
              textFormat: Text.PlainText
              color: root.urgent
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
              wrapMode: Text.WordWrap
            }
            // Reachable but broken — say exactly what to fix (Full Disk Access,
            // Automation, blip-setup). collector.explainBridgeError writes it.
            Text {
              Layout.fillWidth: true
              visible: root.online && root.hostWidget && !root.hostWidget.healthy
                       && String(root.hostWidget.lastError || "") !== ""
              text: "⚠ " + String(root.hostWidget ? root.hostWidget.lastError : "")
              textFormat: Text.PlainText
              color: root.urgent
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
              wrapMode: Text.WordWrap
            }

            // ------------------------------------------------ SEARCH
            // The box is ALWAYS visible in list view — a hidden search
            // behind a key nobody presses is a search that does not exist
            // (Fred: "I don't see search"). Click it or press `/`.
            // ---------------------------------------- NEW CONVERSATION
            Flow {
              Layout.fillWidth: true
              visible: root.newMode && root.newRecipients.length > 0
              spacing: Style.space(6)
              Repeater {
                model: root.newRecipients
                delegate: ContactButton {
                  required property var modelData
                  width: Math.min(implicitWidth, parent.width)
                  text: modelData.name + "  ×"
                  Accessible.name: "Remove " + modelData.name + ", " + modelData.handle
                  ToolTip.text: modelData.handle
                  ToolTip.visible: hovered
                  ToolTip.delay: 600
                  foreground: root.foreground
                  fontFamily: root.fontFamily
                  fontSize: root.fontBodySmall
                  onClicked: root.removeNewRecipient(modelData.handle)
                }
              }
            }
            RowLayout {
              Layout.fillWidth: true
              visible: root.newMode && root.newRecipients.length > 0
              Text {
                Layout.fillWidth: true
                text: "Add more people or start the conversation"
                textFormat: Text.PlainText
                wrapMode: Text.WordWrap
                font.family: root.fontFamily
                font.pixelSize: root.fontCaption
                color: root.dim
              }
              ContactButton {
                text: "Start conversation"
                enabled: root.newFieldQuery() === ""
                foreground: root.foreground
                fontFamily: root.fontFamily
                fontSize: root.fontBodySmall
                onClicked: root.startSelectedConversation()
              }
            }

            TextField {
              id: newField
              Layout.fillWidth: true
              // round ends, as the draft's
              horizontalPadding: Style.spacing.controlPaddingX + Style.space(4)
              Component.onCompleted: background.radius = Qt.binding(function() { return height / 2 })
              visible: root.online && root.listShowing && root.newMode
              placeholderText: "name, number, or email"
              foreground: root.foreground
              accent: root.accent
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
              onAccepted: root.acceptNewField()
              Keys.onEscapePressed: root.exitNew()
              Keys.onPressed: function(event) {
                if (event.key === Qt.Key_Down) {
                  if (root.forwarding) root.moveNewCursor(1)
                  else if (text === "" && root.newRecipients.length === 0) root.listFromTop()
                  else if (text !== "") root.moveNewCursor(1)
                  event.accepted = true
                }
                else if (event.key === Qt.Key_Up) { root.moveNewCursor(-1); event.accepted = true }
                else if (root.catchPagingKey(event.key)) event.accepted = true
              }
              onVisibleChanged: if (visible) {
                forceActiveFocus()
                selectAll()
              }
            }

            Text {
              Layout.fillWidth: true
              visible: root.newMode && root.newNote !== ""
              text: root.newNote
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
            }

            Repeater {
              id: newRepeater
              model: root.online && root.listShowing && root.newMode ? root.newResults : []
              delegate: Rectangle {
                id: contactHit
                required property var modelData
                required property int index
                readonly property bool hasCursor: root.newCursor === index
                onHasCursorChanged: if (hasCursor) root.cursorRow = contactHit
                Layout.fillWidth: true
                implicitHeight: contactRow.implicitHeight + Style.space(12)
                radius: Style.cornerRadius
                color: contactHover.hovered || hasCursor
                  ? root.hoverFill
                  : "transparent"
                HoverHandler { id: contactHover }
                TapHandler { onTapped: root.addNewRecipient(modelData) }
                RowLayout {
                  id: contactRow
                  anchors.left: parent.left
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  anchors.leftMargin: Style.space(8)
                  anchors.rightMargin: Style.space(8)
                  spacing: Style.space(8)
                  Text {
                    Layout.maximumWidth: Math.round(contactRow.width * 0.55)
                    text: String(modelData.name || "")
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: root.fontBody
                    font.bold: true
                  }
                  Text {
                    Layout.fillWidth: true
                    text: String(modelData.handle || "") + "  ·  " + String(modelData.kind || "")
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: root.fontBodySmall
                  }
                }
              }
            }

            TextField {
              id: searchField
              Layout.fillWidth: true
              // round ends, as the draft's
              horizontalPadding: Style.spacing.controlPaddingX + Style.space(4)
              Component.onCompleted: background.radius = Qt.binding(function() { return height / 2 })
              visible: root.online && root.listShowing && !root.newMode && !root.railed
              placeholderText: "Search"
              Accessible.name: "Search"
              leftPadding: horizontalPadding + searchGlyph.width + Style.space(7)
              rightPadding: horizontalPadding + (searchClearBtn.visible ? searchClearBtn.width + Style.space(6) : 0)
              Canvas {
                id: searchGlyph
                anchors.left: parent.left
                anchors.leftMargin: searchField.horizontalPadding
                anchors.verticalCenter: parent.verticalCenter
                width: Style.space(16)
                height: width
                readonly property color strokeColor: searchField.placeholderTextColor
                onStrokeColorChanged: requestPaint()
                onPaint: {
                  var ctx = getContext("2d")
                  ctx.reset()
                  ctx.scale(width / 16, height / 16)
                  ctx.strokeStyle = strokeColor
                  ctx.lineWidth = 1.5
                  ctx.lineCap = "round"
                  ctx.beginPath()
                  ctx.arc(6.5, 6.5, 5, 0, Math.PI * 2)
                  ctx.moveTo(10.1, 10.1)
                  ctx.lineTo(14.5, 14.5)
                  ctx.stroke()
                }
              }
              Rectangle {
                id: searchClearBtn
                visible: searchField.text !== ""
                anchors.right: parent.right
                anchors.rightMargin: searchField.horizontalPadding
                anchors.verticalCenter: parent.verticalCenter
                width: Style.space(18)
                height: width
                radius: width / 2
                color: searchClearHover.hovered ? Qt.alpha(root.foreground, 0.16) : "transparent"
                Accessible.role: Accessible.Button
                Accessible.name: "Clear search"
                Text {
                  anchors.centerIn: parent
                  text: "✕"
                  textFormat: Text.PlainText
                  color: searchClearHover.hovered ? root.foreground : root.dim
                  font.family: root.fontFamily
                  font.pixelSize: root.fontBodySmall
                }
                HoverHandler { id: searchClearHover; cursorShape: Qt.PointingHandCursor }
                TapHandler { onTapped: root.exitSearch() }
              }
              foreground: root.foreground
              accent: root.accent
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
              onAccepted: root.acceptSearchField()
              onActiveFocusChanged: {
                if (activeFocus) {
                  root.onResults = false
                  if (root.searchFieldQuery() !== "" && !root.searching) root.searching = true
                } else if (root.searching && root.searchFieldQuery() === "" && !root.searchShowing) {
                  root.searching = false
                }
              }
              Keys.onEscapePressed: root.exitSearch()
              Keys.onPressed: function(event) {
                if (event.key === Qt.Key_Down) {
                  if (text === "") root.listFromTop()
                  else root.moveSearchCursor(1)
                  event.accepted = true
                }
                else if (event.key === Qt.Key_Up) { root.moveSearchCursor(-1); event.accepted = true }
                else if (root.catchTab(event)) event.accepted = true
                else if (root.catchPagingKey(event.key)) event.accepted = true
              }
            }

            // Read-only mirror of Messages' pinned section. These tiles have
            // no preview: the Mac owns pinning, while Blip only renders the
            // ordered avatars and names above the ordinary conversation rows.
            GridLayout {
              id: pinnedGrid
              Layout.fillWidth: true
              visible: root.online && root.listShowing && !root.searchShowing && !root.newMode
                       && root.tileCount > 0
              columns: root.pinColumns
              columnSpacing: Style.space(8)
              rowSpacing: Style.space(10)
              Layout.topMargin: Style.space(8)
              Layout.bottomMargin: Style.space(8)

              Repeater {
                id: pinnedRepeater
                // the COUNT, as in the rows below: a new list on every refresh would rebuild every tile
                model: pinnedGrid.visible ? root.tileCount : 0
                delegate: Rectangle {
                  id: pinnedTile
                  required property int index
                  readonly property var modelData: root.tiles[index] || root.absentThread
                  // pinned threads sit first in root.threads, so the cursor
                  // walks these tiles before the rows below. (No cursor is "", and so is the chat
                  // of a tile that is briefly past the end of the list: it must not claim the cursor.)
                  readonly property bool hasCursor: root.cursorChat !== "" && root.cursorChat === String(modelData.chat)
                  readonly property bool selected: root.splitView && root.isShowing(modelData)
                  onHasCursorChanged: if (hasCursor) root.cursorRow = pinnedTile
                  Layout.fillWidth: true
                  Layout.alignment: Qt.AlignTop
                  Layout.preferredWidth: Math.max(1, (pinnedGrid.width - pinnedGrid.columnSpacing * (root.pinColumns - 1)) / root.pinColumns)
                  implicitHeight: pinnedColumn.implicitHeight + Style.space(12)
                  radius: Style.cornerRadius
                  color: selected ? root.selectedFill
                    : pinnedHover.hovered || (hasCursor && root.cursorShown)
                    ? root.hoverFill
                    : "transparent"

                  HoverHandler { id: pinnedHover }
                  TapHandler { onTapped: root.openThread(modelData) }
                  TapHandler {
                    acceptedButtons: Qt.RightButton
                    onTapped: root.openContactMenu(modelData)
                  }

                  ColumnLayout {
                    id: pinnedColumn
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.leftMargin: Style.space(4)
                    anchors.rightMargin: Style.space(4)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Style.space(4)

                    ThreadAvatar {
                      id: pinnedAvatar
                      use: root.railed ? "row" : "pin"
                      pinCap: root.avatarSize
                      Layout.alignment: Qt.AlignHCenter
                      thread: modelData
                      group: root.isGroupId(String(modelData.chat || ""))
                      // Messages' own rule: a list 239, 320 and 399 wide has pins of 46, 73 and 88. From the
                      // pane's known width, not the tile's: hidden layouts defer their first measurement.
                      room: root.railed ? Infinity : ((root.splitView ? root.effectiveSidebarWidth : root.width + 2 * Style.spacing.popupPadding)
                        - Style.space(40)) / 3 - Style.space(20)
                      avatarFiles: root.avatarFiles
                      foreground: root.foreground
                      fontFamily: root.fontFamily
                      onRequestAvatar: handle => root.requestAvatar(handle)
                      onPhotoFailed: handle => root.setAvatar(handle, "")

                      // The unread dot. Pinned threads live ONLY here — the list
                      // below is unpinnedThreads — so this is the one place a
                      // pinned conversation can say it has something new. The
                      // count under the tile went in 2.3.1 and took the signal
                      // with it: a bold caption at 11px is not a signal (2.3.2,
                      // one unread in a pinned group, badge 1, "nothing new in
                      // the app"). Messages puts a blue dot at the top-left of
                      // the pinned circle; the ring keeps it readable on a photo.
                      Rectangle {
                        id: pinnedUnreadDot
                        visible: modelData.unread > 0
                        width: Style.space(14); height: width; radius: width / 2
                        anchors.left: parent.left
                        anchors.top: parent.top
                        anchors.leftMargin: -Style.space(1)
                        anchors.topMargin: -Style.space(1)
                        color: Commons.Color.background
                        Rectangle {
                          anchors.centerIn: parent
                          width: Style.space(9); height: width; radius: width / 2
                          color: root.mineFill
                        }
                      }

                      // Muted ("Hide Alerts") indicator at bottom-left of pinned avatar.
                      Rectangle {
                        visible: modelData.muted === true
                        width: Style.space(16); height: width; radius: width / 2
                        anchors.left: parent.left
                        anchors.bottom: parent.bottom
                        anchors.leftMargin: -Style.space(2)
                        anchors.bottomMargin: -Style.space(1)
                        color: Commons.Color.background
                        Text {
                          anchors.centerIn: parent
                          text: "☾"
                          textFormat: Text.PlainText
                          color: root.dim
                          font.family: root.fontFamily
                          font.pixelSize: Style.space(10)
                        }
                      }

                      // Pinned typing pill ("...") at bottom-right of avatar.
                      Rectangle {
                        id: pinnedTypingPill
                        visible: root.isChatTyping(modelData, root.typingState)
                        width: Style.space(22); height: Style.space(14); radius: height / 2
                        anchors.right: parent.right
                        anchors.bottom: parent.bottom
                        anchors.rightMargin: -Style.space(2)
                        anchors.bottomMargin: -Style.space(1)
                        color: Commons.Color.background
                        Rectangle {
                          anchors.fill: parent
                          anchors.margins: Style.space(2)
                          radius: height / 2
                          color: root.mineFill
                          Row {
                            anchors.centerIn: parent
                            spacing: Style.space(2)
                            Repeater {
                              model: 3
                              Rectangle {
                                width: Style.space(3); height: width; radius: width / 2
                                color: "#ffffff"
                                opacity: 0.45
                                SequentialAnimation on opacity {
                                  running: pinnedTypingPill.visible && root.surfaceOpen && root.listShowing
                                  loops: Animation.Infinite
                                  PauseAnimation { duration: index * 180 }
                                  NumberAnimation { to: 1.0; duration: 360; easing.type: Easing.InOutSine }
                                  NumberAnimation { to: 0.45; duration: 360; easing.type: Easing.InOutSine }
                                  PauseAnimation { duration: (2 - index) * 180 + 180 }
                                }
                              }
                            }
                          }
                        }
                      }
                    }

                    // No number under the tile (Fred, 2.3.1). 1-9 still jumps —
                    // handleTextKey indexes threads[] directly and never needed
                    // the label; the digit was a hint, not the mechanism.
                    Text {
                      Layout.fillWidth: true
                      text: String(modelData.name || modelData.chat)
                      textFormat: Text.PlainText
                      horizontalAlignment: Text.AlignHCenter
                      elide: Text.ElideRight
                      color: root.foreground
                      font.family: root.fontFamily
                      font.pixelSize: root.fontBodySmall
                      font.bold: modelData.unread > 0
                    }
                    Text {
                      Layout.fillWidth: true
                      visible: Inbox.sidebarDraftPreview(root.drafts, String(modelData.chat)) !== ""
                      text: "Draft"
                      textFormat: Text.PlainText
                      horizontalAlignment: Text.AlignHCenter
                      elide: Text.ElideRight
                      color: root.accent
                      font.family: root.fontFamily
                      font.pixelSize: root.fontBodySmall
                      font.bold: true
                    }
                  }
                }
              }
            }

            Text {
              Layout.fillWidth: true
              visible: root.searching && root.searchNote !== ""
              text: root.searchNote
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
            }

            Repeater {
              id: searchRepeater
              model: root.online && root.listShowing && root.searchShowing ? root.searchResults : []
              delegate: Rectangle {
                id: searchHit
                required property var modelData
                required property int index
                readonly property bool hasCursor: root.searchCursor === index
                onHasCursorChanged: if (hasCursor) root.cursorRow = searchHit
                Layout.fillWidth: true
                implicitHeight: hitCol.implicitHeight + Style.space(12)
                radius: Style.cornerRadius
                color: hitHover.hovered || hasCursor
                  ? root.hoverFill
                  : "transparent"
                HoverHandler { id: hitHover }
                TapHandler { onTapped: root.openSearchHit(modelData) }

                ColumnLayout {
                  id: hitCol
                  anchors.left: parent.left
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  anchors.leftMargin: Style.space(8)
                  anchors.rightMargin: Style.space(8)
                  spacing: Style.space(2)
                  RowLayout {
                    Layout.fillWidth: true
                    Text {
                      Layout.fillWidth: true
                      text: String(modelData.name || modelData.chat)
                            + (modelData.kind === "conversation" ? "  ·  conversation"
                              : modelData.group ? "  ·  group" : "")
                      textFormat: Text.PlainText
                      elide: Text.ElideRight
                      color: root.foreground
                      font.family: root.fontFamily
                      font.pixelSize: root.fontBody
                      font.bold: true
                    }
                    Text {
                      text: root.fmtTime(modelData.ts)
                      textFormat: Text.PlainText
                      color: root.dim
                      font.family: root.fontFamily
                      font.pixelSize: root.fontBodySmall
                    }
                  }
                  Text {
                    Layout.fillWidth: true
                    text: modelData.kind === "conversation"
                      ? String(modelData.text || modelData.handle || "")
                      : ((modelData.from_me ? "you: " : "") + String(modelData.text || ""))
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    maximumLineCount: 2
                    wrapMode: Text.WordWrap
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: root.fontBodySmall
                  }
                }
              }
            }

            Text {
              Layout.fillWidth: true
              visible: root.online && root.listShowing && !root.searchShowing && !root.newMode && root.threads.length === 0
              text: root.unreadOnly ? "No unread conversations" : "No threads in the current window yet — press r to refresh."
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
              wrapMode: Text.WordWrap
            }

            ColumnLayout {
              id: chronologicalRows
              property int hoveredRow: -1
              Layout.fillWidth: true
              visible: root.online && root.listShowing && !root.searchShowing && !root.newMode
              spacing: 0
              Repeater {
                id: chronologicalRepeater
                model: root.online && root.listShowing && !root.searchShowing && !root.newMode && !root.railed ? root.rowsBuilt : 0
                delegate: Rectangle {
                  id: threadRow
                  required property int index
                  // The count and the array change in either order; a row that
                  // is briefly past the end of the list renders as nothing
                  // rather than throwing on every binding it has.
                  readonly property var modelData: root.unpinnedThreads[index] || root.absentThread
                  readonly property bool selected: root.splitView && root.isShowing(modelData)
                  readonly property bool highlighted: selected || rowHover.hovered || (hasCursor && root.cursorShown)
                  // cursorChat is "" when there is no cursor, which is also an
                  // absent row's chat — without the first test a placeholder
                  // would light up and claim cursorRow.
                  readonly property bool hasCursor: root.cursorChat !== "" && root.cursorChat === String(modelData.chat)
                  onHasCursorChanged: if (hasCursor) root.cursorRow = threadRow

                  Layout.fillWidth: true
                  implicitHeight: rowRow.implicitHeight + Style.space(root.splitView ? 30 : 18)
                  radius: Style.cornerRadius
                  color: selected ? root.selectedFill : highlighted
                    ? root.hoverFill
                    : "transparent"

                  HoverHandler {
                    id: rowHover
                    onHoveredChanged: {
                      if (hovered) chronologicalRows.hoveredRow = index
                      else if (chronologicalRows.hoveredRow === index) chronologicalRows.hoveredRow = -1
                    }
                  }
                  TapHandler { onTapped: root.openThread(modelData) }
                    TapHandler {
                      acceptedButtons: Qt.RightButton
                      onTapped: root.openContactMenu(modelData)
                    }

                  RowLayout {
                    id: rowRow
                    anchors.fill: parent
                    anchors.margins: Style.space(6)
                    spacing: Style.space(8)

                    // the iMessage blue dot — present only while the thread has
                    // unread inbound; the slot stays so names line up.
                    Rectangle {
                      width: Style.space(9); height: width; radius: width / 2
                      color: root.mineFill
                      opacity: modelData.unread > 0 ? 1 : 0
                    }

                    // avatar circle — the contact's photo when Contacts has one,
                    // initials otherwise (the iMessage sidebar look)
                    ThreadAvatar {
                      id: avatarCircle
                      pinCap: root.avatarSize
                      thread: modelData
                      group: root.isGroupId(String(modelData.chat || ""))
                      avatarFiles: root.avatarFiles
                      foreground: root.foreground
                      fontFamily: root.fontFamily
                      onRequestAvatar: handle => root.requestAvatar(handle)
                      onPhotoFailed: handle => root.setAvatar(handle, "")
                    }

                    ColumnLayout {
                      id: rowTextCol
                      readonly property string draft: Inbox.sidebarDraftPreview(root.drafts, String(modelData.chat))
                      readonly property bool rowTyping: root.isChatTyping(modelData, root.typingState)
                      Layout.fillWidth: true
                      spacing: Style.space(1)
                      RowLayout {
                        Layout.fillWidth: true
                        spacing: Style.space(6)
                        Text {
                          Layout.fillWidth: true
                          text: String(modelData.name || modelData.chat)
                          textFormat: Text.PlainText
                          elide: Text.ElideRight
                          color: root.foreground
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBody
                          // Messages keeps the name semibold ALWAYS; unread is
                          // carried by the dot and the blue timestamp, not by
                          // the name suddenly changing weight.
                          font.weight: modelData.unread > 0 ? Font.Bold : Font.DemiBold
                        }
                        Text {
                          visible: modelData.muted === true
                          text: "☾"
                          textFormat: Text.PlainText
                          color: root.dim
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBodySmall
                        }
                        Text {
                          text: root.fmtTime(modelData.last_ts)
                          textFormat: Text.PlainText
                          color: modelData.unread > 0 ? root.mineFill : root.dim
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBodySmall
                        }
                      }
                      Row {
                        visible: rowTextCol.rowTyping
                        spacing: Style.space(5)
                        Row {
                          anchors.verticalCenter: parent.verticalCenter
                          spacing: Style.space(3)
                          Repeater {
                            model: 3
                            Rectangle {
                              width: Style.space(5); height: width; radius: width / 2
                              color: root.mineFill
                              opacity: 0.35
                              SequentialAnimation on opacity {
                                running: rowTextCol.rowTyping && root.surfaceOpen && root.listShowing
                                loops: Animation.Infinite
                                PauseAnimation { duration: index * 180 }
                                NumberAnimation { to: 0.95; duration: 360; easing.type: Easing.InOutSine }
                                NumberAnimation { to: 0.35; duration: 360; easing.type: Easing.InOutSine }
                                PauseAnimation { duration: (2 - index) * 180 + 180 }
                              }
                            }
                          }
                        }
                        Text {
                          text: "Typing…"
                          textFormat: Text.PlainText
                          color: root.mineFill
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBodySmall
                          font.italic: true
                        }
                      }
                      RowLayout {
                        visible: !rowTextCol.rowTyping && rowTextCol.draft !== ""
                        Layout.fillWidth: true
                        spacing: Style.space(4)
                        Text {
                          Layout.alignment: Qt.AlignTop
                          text: "Draft:"
                          textFormat: Text.PlainText
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBodySmall
                          font.bold: true
                          color: root.accent
                          lineHeight: 1.15
                        }
                        Text {
                          Layout.fillWidth: true
                          Layout.minimumWidth: 0
                          text: rowTextCol.draft
                          textFormat: Text.PlainText
                          wrapMode: Text.Wrap
                          elide: Text.ElideRight
                          maximumLineCount: 2
                          color: root.dim
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBodySmall
                          lineHeight: 1.15
                        }
                      }
                      // TWO lines, wrapped — the single most recognisable thing
                      // about the Messages sidebar. One elided line reads like a
                      // mail client; two lines of preview reads like Messages.
                      Text {
                        Layout.fillWidth: true
                        visible: !rowTextCol.rowTyping && rowTextCol.draft === ""
                        text: (modelData.last_from_me ? "You: " : "") + String(modelData.last_text || "")
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        elide: Text.ElideRight
                        maximumLineCount: 2
                        color: modelData.unread > 0 ? Qt.alpha(root.foreground, 0.85) : root.dim
                        font.family: root.fontFamily
                        font.pixelSize: root.fontBodySmall
                        lineHeight: 1.15
                      }
                    }

                  }
                  Rectangle {
                    anchors.bottom: parent.bottom
                    anchors.right: parent.right
                    // Align the hairline with the text, beyond the dot and avatar.
                    anchors.left: parent.left
                    anchors.leftMargin: rowRow.x + avatarCircle.x + avatarCircle.width + rowRow.spacing
                    height: 1
                    color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12)
                    visible: !threadRow.highlighted
                      && chronologicalRows.hoveredRow !== index + 1
                      && !(root.splitView && root.unpinnedThreads[index + 1]
                        && root.isShowing(root.unpinnedThreads[index + 1]))
                      && !(root.cursorShown && root.unpinnedThreads[index + 1]
                        && root.cursorChat === String(root.unpinnedThreads[index + 1].chat))
                  }

                }
              }
            }

          }
        }
      }
    }

    Item {
      id: splitDivider
      visible: root.splitView
      Layout.preferredWidth: 1
      Layout.fillHeight: true
      z: 10
      Rectangle {
        anchors.fill: parent
        color: splitDrag.containsMouse || splitDrag.pressed
          ? Qt.alpha(root.accent, 0.65)
          : Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12)
      }
      MouseArea {
        id: splitDrag
        x: -Style.space(3)
        width: Style.space(7)
        height: parent.height
        hoverEnabled: true
        cursorShape: Qt.SplitHCursor
        property real startX: 0
        property real startW: 0
        onPressed: function(mouse) {
          startX = mapToItem(root, mouse.x, 0).x
          startW = root.effectiveSidebarWidth
        }
        onPositionChanged: function(mouse) {
          if (!pressed) return
          var dx = mapToItem(root, mouse.x, 0).x - startX
          // (where the list settles, so that a drag begins again from what is on screen)
          root.userSidebarWidth = SidebarWidth.sidebarWidth(startW + dx, root.width, root.sidebarUnit)
        }
        onDoubleClicked: root.userSidebarWidth = 0
      }
    }

    // ------------------------------------------------- conversation pane
    Item {
      id: conversationPane
      visible: root.splitView || root.inThread
      Layout.fillHeight: true
      Layout.fillWidth: true
      // The conversation's header lies OVER the messages, as in Messages: whose it is in the middle, the
      // name in a pill under the avatar, and what scrolls up shows through the glass of both. `flick`
      // leaves it room at the top (headRoom), and only the pill and the buttons take the pointer.
      Item {
        id: conversationHeader
        objectName: "blipConversationHeader"
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.leftMargin: conversationColumn.anchors.leftMargin
        anchors.rightMargin: conversationColumn.anchors.rightMargin
        anchors.topMargin: conversationColumn.anchors.topMargin
        height: conversationHero.y + conversationHero.height
        z: 5

        // The shapes that are glass, each where the thing it is under is.
        component GlassShapes: Item {
          id: shapes
          property color color: "white"
          anchors.fill: parent
          Repeater {
            model: [conversationHero, backButton, galleryButton, facetimeButton, conversationActions, newButton]
            Rectangle {
              required property Item modelData
              // (not `visible`: the mask is a hidden item, and one said to be visible is not drawn in it)
              opacity: modelData.visible ? 1 : 0
              x: modelData.x; y: modelData.y; width: modelData.width; height: modelData.height
              radius: height / 2
              color: shapes.color
            }
          }
        }
        // what scrolls away goes into the card's own colour before it reaches the edge
        Rectangle {
          visible: root.headerFloats
          x: 0; y: -flick.overhang
          width: parent.width; height: flick.overhang + parent.height
          gradient: Gradient {
            GradientStop { position: 0; color: Commons.Color.background }
            GradientStop { position: 0.45; color: Qt.alpha(Commons.Color.background, 0.72) }
            GradientStop { position: 1; color: Qt.alpha(Commons.Color.background, 0) }
          }
        }
        GlassShapes { color: Commons.Color.background }
        ShaderEffectSource {
          id: underHeader
          visible: false
          anchors.fill: parent
          sourceItem: root.headerFloats && root.surfaceOpen ? flick : null
          sourceRect: Qt.rect(0, flick.overhang, conversationHeader.width, conversationHeader.height)
        }
        GlassShapes { id: glassMask; visible: false; layer.enabled: true }
        MultiEffect {
          anchors.fill: parent
          visible: underHeader.sourceItem !== null
          source: underHeader
          autoPaddingEnabled: false
          blurEnabled: true
          blur: 1; blurMax: Style.space(32)
          opacity: 0.6   // the name is read over it
          maskEnabled: true
          maskSource: glassMask
          maskThresholdMin: 0.5
          maskSpreadAtMin: 1
        }

        RowLayout {
          id: headerButtons
          width: parent.width
          spacing: Style.space(8)
          TopButton {
            id: backButton
            visible: root.inThread && !root.splitView
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: Style.space(4)
            icon: "back"
            tooltipText: "Back to messages (Esc)"
            Accessible.name: "Back to messages"
            onClicked: root.back()
          }
          Item { Layout.fillWidth: true }
          TopButton {
            id: galleryButton
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: Style.space(4)
            visible: root.inThread
            icon: "media"
            tooltipText: "Find messages, photos, files and links"
            Accessible.name: "Conversation gallery"
            onClicked: root.showInbox("Photos", String(root.active.chat))
          }
          // Self-contained SVG icon button (do not rely on PanelActionButton.iconSource,
          // which is absent on older Omarchy shells and breaks BlipView compilation).
          Rectangle {
            id: facetimeButton
            objectName: "blipFaceTimeButton"
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: Style.space(4)
            visible: root.inThread && root.facetimeOn && FaceTimeActions.canStartFaceTime(root.active, root.online, root.isLiveSendable(root.active))
            readonly property real btnSize: Style.space(28)
            implicitWidth: btnSize
            implicitHeight: btnSize
            radius: height / 2
            activeFocusOnTab: visible
            Accessible.role: Accessible.Button
            Accessible.name: root.facetimeRunning ? "End FaceTime call" : "Start FaceTime call"
            function press() { root.startOrStopFaceTime() }
            Keys.onReturnPressed: root.startOrStopFaceTime()
            Keys.onEnterPressed: root.startOrStopFaceTime()
            Keys.onSpacePressed: root.startOrStopFaceTime()
            color: (facetimeMouse.containsMouse || activeFocus)
              ? Qt.alpha(root.facetimeRunning ? root.urgent : root.accent, 0.28)
              : Qt.alpha(root.foreground, 0.15)
            border.width: activeFocus ? 1 : 0
            border.color: root.facetimeRunning ? root.urgent : root.accent
            Behavior on color { ColorAnimation { duration: Style.duration(60) } }
            Image {
              id: facetimeIcon
              anchors.centerIn: parent
              width: Math.round(Style.font.icon * 1.15)
              height: width
              sourceSize: Qt.size(width * 2, height * 2)
              source: root.facetimeRunning ? root.menuIcon("facetime-active") : root.menuIcon("facetime")
              fillMode: Image.PreserveAspectFit
              smooth: true
              visible: root.facetimeRunning
            }
            MultiEffect {
              anchors.fill: facetimeIcon
              source: facetimeIcon
              visible: !root.facetimeRunning
              colorization: 1.0
              colorizationColor: root.foreground
            }
            MouseArea {
              id: facetimeMouse
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: root.startOrStopFaceTime()
            }
            PanelToolTip {
              visible: facetimeMouse.containsMouse
              text: root.facetimeRunning
                ? (FaceTimeActions.facetimeStatusLabel(root.facetimePhase) || "FaceTime active") + " · click to end"
                : "Start FaceTime video call"
              fontFamily: root.fontFamily
            }
          }
          TopButton {
            id: conversationActions
            objectName: "blipConversationActions"
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: Style.space(4)
            visible: root.inThread
            icon: "more"
            tooltipText: "Conversation actions"
            Accessible.name: "Conversation actions"
            onClicked: root.openContactMenu(root.active, conversationActions)
          }
          // The app's NEW button lives up here (where "Esc = back" used to be).
          TopButton {
            id: newButton
            visible: root.splitView && !root.newMode
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: Style.space(4)
            icon: "plus"
            tooltipText: "New message (n)"
            Accessible.role: Accessible.Button
            Accessible.name: "New message"
            Accessible.onPressAction: clicked()
            onClicked: root.startNew()
          }
        }

        Rectangle {
          id: conversationHero
          objectName: "blipConversationName"
          readonly property string title: root.inThread ? String(root.active.name || root.active.chat) : "Select a conversation"
          readonly property string service: {
            var svc = root.inThread && !root.activeIsGroup ? root.sendServiceFor(root.active.chat) : ""
            return svc === "SMS" || svc === "RCS" ? svc : ""
          }
          readonly property string place: root.activeIsGroup ? "" : (sharedCity.city || sharedCity.stateLabel || "")
          // beside the name only what the name does not say; the rest is in the tooltip
          readonly property string tag: !root.inThread ? "" : [place, service,
            root.activeIsGroup && !root.isSendable(root.active) ? "read-only" : "",
            root.active.muted === true ? "alerts hidden" : ""].filter(function(t) { return t !== "" }).join(" · ")
          readonly property string about: {
            if (!root.inThread) return ""
            var pc = (root.active.participants || []).length
            return [root.activeIsGroup ? (pc > 0 ? pc + " people" : "group") : String(root.active.handle || ""), place, service,
              root.activeIsGroup && !root.isSendable(root.active) ? "read-only (id unknown)" : "",
              root.active.muted === true ? "alerts hidden" : ""].filter(function(t) { return t !== "" }).join(" · ")
          }
          function press() { if (root.active) contactReview.review(root.active) }
          y: root.inThread ? Style.space(36) : Style.space(4)      // the avatar's foot lies over its top edge
          anchors.horizontalCenter: parent.horizontalCenter
          width: Math.min(parent.width, Math.ceil(heroRow.implicitWidth) + Style.space(24))
          height: Style.space(28)
          radius: height / 2
          color: !root.inThread ? "transparent"
            : Qt.alpha(heroMouse.containsMouse || activeFocus ? root.accent : root.foreground, heroMouse.containsMouse || activeFocus ? 0.28 : 0.13)
          border.width: root.inThread ? 1 : 0
          border.color: activeFocus ? root.accent : Qt.alpha(root.foreground, 0.12)
          activeFocusOnTab: root.inThread
          Accessible.role: Accessible.Button
          Accessible.name: title + (about !== "" ? ", " + about : "")
          Accessible.onPressAction: press()
          Keys.onReturnPressed: press()
          Keys.onEnterPressed: press()
          Keys.onSpacePressed: press()
          MouseArea {
            id: heroMouse
            anchors.fill: parent
            enabled: root.inThread
            hoverEnabled: enabled
            cursorShape: Qt.PointingHandCursor
            onClicked: conversationHero.press()
          }
          PanelToolTip {
            visible: heroMouse.containsMouse && conversationHero.about !== ""
            text: conversationHero.about
            fontFamily: root.fontFamily
          }
          Row {
            id: heroRow
            anchors.centerIn: parent
            spacing: Style.space(6)
            readonly property real room: conversationHeader.width - Style.space(24) - (heroMore.visible ? heroMore.implicitWidth + spacing : 0)
            Text {
              id: heroName
              text: conversationHero.title
              textFormat: Text.PlainText
              width: Math.min(implicitWidth, heroRow.room - (heroTag.visible ? heroTag.width + heroRow.spacing : 0))
              elide: Text.ElideRight
              color: root.inThread ? root.foreground : root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
              font.bold: true
            }
            Text {
              id: heroTag
              visible: text !== ""
              text: conversationHero.tag
              textFormat: Text.PlainText
              width: Math.min(implicitWidth, heroRow.room * 0.45)
              elide: Text.ElideRight
              anchors.baseline: heroName.baseline
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontCaption
            }
            Text {
              id: heroMore
              visible: root.inThread
              text: "›"
              textFormat: Text.PlainText
              anchors.baseline: heroName.baseline
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
              font.bold: true
            }
          }
        }
        Loader {
          active: root.inThread
          anchors.horizontalCenter: parent.horizontalCenter
          sourceComponent: Rectangle {
            implicitWidth: headAvatar.size; implicitHeight: headAvatar.size
            radius: width / 2
            color: Commons.Color.background
            ThreadAvatar {
              id: headAvatar
              objectName: "blipHeaderAvatar"
              anchors.fill: parent
              pinCap: root.avatarSize
              thread: root.active
              group: root.activeIsGroup
              avatarFiles: root.avatarFiles
              foreground: root.foreground
              fontFamily: root.fontFamily
              onRequestAvatar: handle => root.requestAvatar(handle)
              onPhotoFailed: handle => root.setAvatar(handle, "")
            }
          }
        }
        Rectangle {
          visible: root.splitView && root.peeking && root.inThread && Number(root.active.unread || 0) > 0
          anchors.horizontalCenter: parent.horizontalCenter
          anchors.top: conversationHero.bottom
          anchors.topMargin: Style.space(4)
          width: Math.min(parent.width, previewNote.implicitWidth + Style.space(16)); height: previewNote.implicitHeight + Style.space(6)
          radius: height / 2
          color: Commons.Color.background
          border.width: 1; border.color: Qt.alpha(root.foreground, 0.12)
          Text {
            id: previewNote
            anchors.centerIn: parent
            width: Math.min(implicitWidth, conversationHeader.width - Style.space(16))
            elide: Text.ElideRight
            text: "Preview · Enter or click draft to mark read"
            textFormat: Text.PlainText
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: root.fontCaption
          }
        }
      }
      ColumnLayout {
        id: conversationColumn
        anchors.fill: parent
        // Gutters for the app: the popout's card supplies its own padding,
        // the window's panes had text flush against the borders (Fred).
        anchors.leftMargin: root.splitView ? Style.space(18) : 0
        anchors.rightMargin: root.splitView ? Style.space(18) : 0
        anchors.topMargin: root.splitView ? Style.space(10) : 0
        // under the draft as much as the popout's card has, whatever the window's own inset gives of it
        anchors.bottomMargin: root.splitView ? Math.max(0, Style.spacing.popupPadding - root.cardInset) : 0
        spacing: Style.space(8)
        // Said between the header and the messages, these need the header's room above them.
        Item { visible: !root.headerFloats; implicitHeight: conversationHeader.height }
        Rectangle {
          id: facetimeBanner
          objectName: "blipFaceTimeBanner"
          Layout.fillWidth: true
          visible: root.facetimeRunning && FaceTimeActions.facetimeStatusLabel(root.facetimePhase) !== ""
          implicitHeight: visible ? facetimeBannerRow.implicitHeight + Style.space(10) : 0
          radius: Style.space(8)
          color: Qt.alpha("#34D399", 0.14)
          border.width: 1
          border.color: Qt.alpha("#34D399", 0.35)
          RowLayout {
            id: facetimeBannerRow
            anchors.fill: parent
            anchors.leftMargin: Style.space(10)
            anchors.rightMargin: Style.space(8)
            spacing: Style.space(8)
            Image {
              source: root.menuIcon("facetime-active")
              sourceSize: Qt.size(28, 28)
              width: Style.space(14)
              height: Style.space(14)
              fillMode: Image.PreserveAspectFit
            }
            Text {
              Layout.fillWidth: true
              text: {
                var lbl = FaceTimeActions.facetimeStatusLabel(root.facetimePhase)
                if (hostWidget && String(hostWidget.facetimeChat || "") !== "" && root.active && String(hostWidget.facetimeChat) !== String(root.active.chat || "")) {
                  return lbl + " (other chat)"
                }
                return lbl
              }
              textFormat: Text.PlainText
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
              elide: Text.ElideRight
            }
            PanelActionButton {
              iconText: "✕"
              tooltipText: "End FaceTime call"
              Accessible.name: "End FaceTime call"
              foreground: root.foreground
              hoverColor: root.urgent
              fontFamily: root.fontFamily
              onClicked: if (root.hostWidget) root.hostWidget.stopFaceTime()
            }
          }
        }

        Text {
          objectName: "blipToastErrorThread"
          Layout.fillWidth: true
          visible: !root.listShowing && root.toastAllowlistError !== ""
          text: "Blip notifications: " + root.toastAllowlistError
          textFormat: Text.PlainText
          color: root.urgent
          font.family: root.fontFamily
          font.pixelSize: root.fontBodySmall
          wrapMode: Text.WordWrap
        }
        Text {
          objectName: "blipBlockErrorThread"
          Layout.fillWidth: true
          visible: !root.listShowing && root.blocklistError !== ""
          text: "Blocklist: " + root.blocklistError
          textFormat: Text.PlainText
          color: root.urgent
          font.family: root.fontFamily
          font.pixelSize: root.fontBodySmall
          wrapMode: Text.WordWrap
        }

        // ---------------------------------------------------- scroll body
        Flickable {
          id: flick
          // Under the header, and up to the edge of the card or the window: nothing is cut off short of it.
          readonly property real overhang: root.headerFloats
            ? root.cardInset + conversationColumn.anchors.topMargin - Style.space(2) : 0   // (the border is the card's)
          readonly property real headRoom: root.headerFloats ? overhang + conversationHeader.height + Style.space(6) : 0
          Layout.topMargin: -overhang
          Layout.fillWidth: true
          Layout.fillHeight: true
          contentWidth: width
          contentHeight: content.implicitHeight
          clip: !replyFocus.active   // that draws the messages itself, and its blur runs past them
          boundsBehavior: Flickable.StopAtBounds
          // NOT interactive: wheel scrolling is MouseArea.onWheel (see CLAUDE.md),
          // and an interactive Flickable grabs every drag — which is exactly what
          // selecting text in a bubble is; a slightly-moving click on a link
          // became a flick instead of an activation.
          interactive: false
          ScrollBar.vertical: ScrollBar {
            policy: ScrollBar.AsNeeded
            onPressedChanged: {
              if (pressed) { root.placeItem = null; flick.stick = false; root.pinToBottom = false }
              else flick.stick = flick.atYEnd
            }
          }
          // stick-to-bottom (BlueFerry's pattern): once pinned, KEEP the
          // view at the bottom through late content growth — async images
          // finishing their decode were pushing the newest bubble below
          // the fold. Scrolling up releases the stick; scrolling back to
          // the end re-arms it.
          property bool stick: false
          onContentHeightChanged: {
            if (!root.inThread) return
            if (root.earlierAnchorH >= 0) {
              var delta = contentHeight - root.earlierAnchorH
              root.earlierAnchorH = -1
              if (delta > 0) contentY = Math.max(0, Math.min(Math.max(0, contentHeight - height), root.earlierAnchorY + delta))
              return
            }
            if (root.pinToBottom) {
              root.placeItem = null
              stick = true
              contentY = Math.max(0, contentHeight - height)
              if (!root.loading) root.pinToBottom = false
            } else if (root.placeItem) {
              root.keepPlace()
              // (a tapback taken back at the newest message leaves nothing under it)
              contentY = Math.min(contentY, Math.max(0, contentHeight - height))
            } else if (stick) {
              contentY = Math.max(0, contentHeight - height)
            }
          }
          onMovementStarted: stick = false
          onMovementEnded: stick = atYEnd
          // A reload deferred while the user read history fires the moment
          // they return to the bottom.
          onStickChanged: if (stick) {
            root.newBelow = false
            if (root.pushPending) {
              root.pushPending = false
              Qt.callLater(root.pushReload)
            }
          }

          // Wheel scrolling is DIRECT, 1:1 — no animation by default. Two
          // animated schemes (restarted easing, SmoothedAnimation chase) both
          // fought the MX Master's hi-res event flood and felt broken; hi-res
          // wheels are smooth by HARDWARE, so applying each delta immediately
          // is what a browser does. OPT-IN (`smooth_scroll=on`): a mouse-wheel
          // notch glides (smoothWheel, WheelGlide), retargeted rather than
          // restarted, so a flood of notches accumulates instead of fighting
          // itself. Touchpad pixel deltas are never animated.
          // The handler owns the event outright so the Flickable's own
          // wheel path can never double-apply it.
          // MouseArea.onWheel, NOT WheelHandler: instrumentation proved the
          // WheelHandler never received a single event on this stack — every
          // "stride" tweak was a placebo and the Flickable's native kinetic
          // path (the decaying one) was doing the scrolling. Omarchy's own
          // panels use MouseArea.onWheel; it works. NoButton + z:-1 so it
          // never steals clicks/hover from the rows above it.
          Timer {
            id: selectAutoScroll
            interval: 20
            repeat: true
            running: root.selectingBubble !== null && root.selectingBubble.selectPoint && root.selectingBubble.selectPoint.active
            onTriggered: {
              var te = root.selectingBubble
              if (!te || !te.selectPoint || !te.selectPoint.active) return
              var sp = te.selectPoint.point.scenePosition
              var p = flick.mapFromItem(null, sp.x, sp.y)
              var edge = Style.space(36)
              var step = 0
              if (p.y > flick.height - edge) {
                step = Math.min(28, Math.max(4, Math.round((p.y - (flick.height - edge)) * 0.45)))
              } else if (p.y < flick.headRoom + edge) {
                step = -Math.min(28, Math.max(4, Math.round((flick.headRoom + edge - p.y) * 0.45)))
              }
              if (step !== 0) {
                root.scrollConversation(step)
                root.extendBubbleSelection()
              }
            }
          }
          MouseArea {
            anchors.fill: parent
            z: -1
            acceptedButtons: Qt.NoButton
            onWheel: function(wheel) {
              var d = root.wheelTravel(wheel, "conversation")
              // the wheel bypasses Flickable movement signals — the helper
              // maintains the bottom-stick too
              var coast = root.fingerCoast(wheel, "conversation")
              // a finger back on the touchpad ends what the last one left
              // coasting, and the stick is where the list stopped, not where
              // it was heading
              if (wheel.phase === Qt.ScrollBegin && convGlide.running) { convGlide.stop(); root.scrollConversation(0) }
              if (coast !== 0) root.glideConversation(-coast, WheelTravel.COAST_MS)
              else if (root.fromWheel(wheel) && root.smoothWheel) root.glideConversation(-d)
              // an event that moves nothing (a gesture's begin and end) must not
              // set the stick from where the list is while a coast is taking it on
              else if (d !== 0) root.scrollConversation(-d)
              if (root.selectingBubble !== null && root.selectingBubble.selectPoint && root.selectingBubble.selectPoint.active) {
                root.extendBubbleSelection()
              }
              wheel.accepted = true
            }
          }

          Loader {
            id: replyFocus
            readonly property bool open: root.replyRows.length > 0
            property bool showing: false
            onOpenChanged: if (open) showing = true; else if (!item) showing = false
            onActiveChanged: if (!active && !open) showing = false
            parent: flick
            anchors.fill: parent
            z: 4
            // until the thread has slid back, unless what it slides over is gone
            active: root.surfaceOpen && root.inThread && showing
            sourceComponent: ReplyFocus {
              list: flick
              rows: bubbleRepeater
              held: root.replyRows
              target: MessageActions.bubbleIndexByGuid(root.bubbles, root.replyTarget ? root.replyTarget.guid : "")
              headRoom: flick.headRoom
              unit: Style.space(100) / 100
              travel: function(wheel) { return root.wheelTravel(wheel, "conversation") }
              open: replyFocus.open
              onClosed: replyFocus.showing = false
              bleed: root.splitView ? conversationColumn.anchors.leftMargin : root.cardInset
              onCancelled: { root.replyTarget = null; composeField.forceActiveFocus() }
            }
          }
          // The bubble cursor: one translucent band behind the selected row,
          // the list rows' fill. A sibling of `content`, not a child of the
          // layout, so no delegate carries a background of its own; the row's
          // y/height are in `content` space, which sits at the origin here.
          Rectangle {
            visible: root.bubbleCursorItem !== null
            width: content.width
            y: root.bubbleCursorItem ? root.bubbleCursorItem.y - Style.space(2) : 0
            height: root.bubbleCursorItem ? root.bubbleCursorItem.height + Style.space(4) : 0
            radius: Style.cornerRadius
            color: root.hoverFill
          }
          ColumnLayout {
            id: content
            width: parent.width
            spacing: root.inThread ? Style.space(2) : Style.space(6)

            // what the header lies over, when the conversation is at its beginning
            Item { visible: flick.headRoom > 0; implicitHeight: flick.headRoom }

            // ------------------------------------------- CONVERSATION
            RowLayout {
              Layout.fillWidth: true
              visible: root.inThread && !root.loading && root.bubbles.length >= root.threadLimit && root.threadLimit < 1600
              Item { Layout.fillWidth: true }
              Rectangle {
                implicitWidth: loadEarlierText.implicitWidth + Style.space(20)
                implicitHeight: loadEarlierText.implicitHeight + Style.space(10)
                radius: implicitHeight / 2
                color: loadEarlierHover.hovered ? root.hoverFill : Qt.alpha(root.foreground, 0.06)
                border.width: 1
                border.color: Qt.alpha(root.foreground, 0.14)
                Text {
                  id: loadEarlierText
                  anchors.centerIn: parent
                  text: "Load earlier messages"
                  textFormat: Text.PlainText
                  color: loadEarlierHover.hovered ? root.foreground : root.dim
                  font.family: root.fontFamily
                  font.pixelSize: root.fontBodySmall
                }
                HoverHandler { id: loadEarlierHover; cursorShape: Qt.PointingHandCursor }
                TapHandler { onTapped: root.loadEarlierMessages() }
              }
              Item { Layout.fillWidth: true }
            }
            Text {
              Layout.fillWidth: true
              visible: root.inThread && root.loading
              text: "loading…"
              textFormat: Text.PlainText
              horizontalAlignment: Text.AlignHCenter
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
            }

            Repeater {
              id: bubbleRepeater
              model: root.inThread ? root.bubbles : []
              delegate: ColumnLayout {
                id: bubbleRow
                required property var modelData
                required property int index
                readonly property bool mine: modelData.from_me === true
                readonly property bool hasCursor: root.bubbleCursor === index
                property Item pill: null      // its tapbacks' pill, on whichever piece of the message has it
                // with a tapback on its way drawn in (message-queue.ts)
                readonly property var shownTapbacks: TapbackActions.shownTapbacks(modelData, root.active ? MessageQueue.tapbackOn(root.acts, String(root.active.chat), String(modelData.guid || "")) : null)
                readonly property string receipt: root.receiptHeld ? "" : String(modelData.receipt || "")
                readonly property string late: modelData.resending === true ? "Sending as " + modelData.textAs + "…"
                  : modelData.undelivered === true && MessageActions.isLate(modelData, root.lateClock) ? "Not Delivered Yet" : ""
                // In a group, whoever wrote a received message is drawn beside it: the room for
                // that, and the width the message has left.
                readonly property real gutter: root.activeIsGroup && !mine ? Style.space(28 + 7) : 0
                readonly property real lane: content.width - gutter
                // Which piece of the last message of a run has the tail: the lowest one, whatever it is.
                // One answered right under it has its own, too. An emoji alone and a sticker have no bubble for one to be on.
                // Beside its card a link is not written out again (thread.ts cutLink).
                readonly property var words: linkRow.visible && modelData.cut ? modelData.cut : modelData
                readonly property var lastFile: (modelData.attachments || []).slice(-1)[0] || null
                // So has one where a thread begins or ends under it.
                readonly property bool parted: MessageActions.threadBreak(root.bubbles, index)
                readonly property bool parting: index > 0 && MessageActions.threadBreak(root.bubbles, index - 1)
                readonly property string tailOn: (modelData.groupEnd !== true && !parted) || modelData.retracted ? ""
                  : linkRow.visible ? "card"
                  : textBubbleRow.visible ? (bubble.jumbo || bubble.editing ? "" : "text")
                  : lastFile && !lastFile.sticker ? "file" : ""
                readonly property bool tailed: tailOn !== ""
                // A picture's tail is cut out of the picture; any other hangs below its row.
                readonly property bool tailInside: tailOn === "file" && root.pictureOf(lastFile) !== ""
                // how far in from the bubble's side the time line starts: past a tail, as in Messages
                readonly property real metaIn: Style.space(!mine && gutter === 0 && goesOn ? 22 : tailed ? 16 : mine ? 6 : 11)   // (22: clear of a thread's line)
                // the name, once for as long as they are the one writing, and again on a new day
                readonly property var before: index > 0 ? root.bubbles[index - 1] : null
                readonly property bool named: gutter > 0 && (modelData.groupStart === true || parting)
                  && (!before || parting || before.from_me === true || before.sender !== modelData.sender || String(modelData.day || "") !== "")
                onHasCursorChanged: if (hasCursor) root.bubbleCursorItem = bubbleRow
                readonly property bool joined: !modelData.retracted && MessageActions.replyJoined(root.bubbles, index)
                // where the reply view starts to draw it: under the message it repeats, which is there itself
                readonly property real focusTop: ghostRow.visible && replyChip.original ? (ghostCount.visible
                  ? ghostCount.y + ghostCount.height + ghostCount.Layout.bottomMargin : ghostRow.y + ghostRow.height + ghostRow.Layout.bottomMargin) + spacing : 0
                // the room of "2 Replies", which is not shown there: what is under it moves up (`focusGap`)
                readonly property real focusGap: replyCount.visible ? replyCount.height + spacing : 0
                // ---- the line down a thread, always at the left (measured in Messages, macOS 27.3): beside the reader's
                // own messages and through the column of faces in a group, clear of a face or a received bubble.
                readonly property bool goesOn: MessageActions.replyJoined(root.bubbles, index + 1)   // to the row under this one
                readonly property bool faced: gutter > 0 && (modelData.groupEnd === true || parted)
                readonly property bool passed: mine || (gutter > 0 && !faced)
                readonly property string lineStart: !mine || !goesOn ? "" : modelData.replyGuid ? (index + 1 < root.bubbles.length && root.bubbles[index + 1].from_me !== true ? "loop" : "") : "bend"
                readonly property real pieceTop: Math.min(linkRow.visible ? linkRow.y : height, textBubbleRow.visible ? textBubbleRow.y : height, files.count > 0 && files.itemAt(0) ? files.itemAt(0).y : height)
                readonly property real pieceEnd: Math.max(linkRow.visible ? linkRow.y + linkRow.height : 0, textBubbleRow.visible ? textBubbleRow.y + textBubbleRow.height : 0,
                  files.count > 0 && files.itemAt(files.count - 1) ? files.itemAt(files.count - 1).y + files.itemAt(files.count - 1).height : 0)
                readonly property real lineIn: passed ? middle : (faced ? senderFace.y + senderFace.start : pieceTop) - Style.space(7)
                readonly property real lineOut: passed ? middle : (faced ? senderFace.y + senderFace.finish : pieceEnd) + Style.space(7)
                // the middle of the message itself, where the line meets it
                readonly property real middle: {
                  var piece = linkRow.visible ? linkRow : textBubbleRow.visible ? textBubbleRow : files.itemAt(files.count - 1)
                  return piece ? piece.y + piece.height / 2 : height / 2
                }

                Layout.fillWidth: true
                spacing: Style.space(2)

                // day divider — "Today", "Yesterday", "Aug 28"
                Text {
                  Layout.fillWidth: true
                  visible: String(modelData.day || "") !== ""
                  text: String(modelData.day || "")
                  textFormat: Text.PlainText
                  horizontalAlignment: Text.AlignHCenter
                  color: root.dim
                  font.family: root.fontFamily
                  font.pixelSize: root.fontBodySmall
                  font.bold: true
                  topPadding: Style.space(10)
                  bottomPadding: Style.space(4)
                }

                // What a reply answers, as Messages shows it (macOS 27.3). Right under it nothing is repeated.
                // Further down it is there again, small and in outline, on its own side with its writer beside it.
                RowLayout {
                  id: ghostRow
                  Layout.fillWidth: true
                  visible: !modelData.retracted && String(modelData.replyText || "") !== "" && !bubbleRow.joined
                  // 33 points under what is above it; a time line there is most of that
                  Layout.topMargin: Style.space(bubbleRow.parting && bubbleRow.before.groupEnd !== true ? 29 : 8)
                  Layout.bottomMargin: Style.space(ghostCount.visible ? 2 : 6)   // clear of its tail
                  spacing: 0
                  Item { Layout.fillWidth: true; visible: modelData.replyMine === true }
                  Item {
                    id: ghostSender
                    visible: root.activeIsGroup && !modelData.replyMine
                    implicitWidth: Style.space(28 + 7)
                    implicitHeight: 1
                    Layout.alignment: Qt.AlignBottom
                    Loader {
                      active: ghostSender.visible && ghostRow.visible && !!replyChip.original
                      sourceComponent: ThreadAvatar {
                        use: "sender"
                        pinCap: root.avatarSize
                        // drawn at a sender's size and made small: its sizes are its own
                        scale: Style.space(18) / Math.max(1, width)
                        transformOrigin: Item.BottomLeft
                        x: (Style.space(28) - Style.space(18)) / 2
                        y: Style.space(5) - height
                        thread: ({ handle: replyChip.original.sender, name: replyChip.original.name })
                        avatarFiles: root.avatarFiles
                        foreground: root.foreground
                        fontFamily: root.fontFamily
                        onRequestAvatar: handle => root.requestAvatar(handle)
                        onPhotoFailed: handle => root.setAvatar(handle, "")
                      }
                    }
                  }
                  Item {
                    id: replyChip
                    readonly property var original: root.bubbles[MessageActions.bubbleIndexByGuid(root.bubbles, String(modelData.replyGuid || ""))] || null
                    readonly property var card: original ? root.quotedCard(original) : null
                    readonly property var att: modelData.replyAttachment || null
                    readonly property string thumb: card ? card.image : root.pictureOf(att)
                    readonly property real inset: thumb !== "" ? Style.space(6 + 26 + 6) : Style.space(11)
                    // the reader's own words are in their bubble's blue; a card is grey, whoever sent it
                    readonly property bool blue: modelData.replyMine === true && !card
                    readonly property bool leads: String(modelData.replyGuid || "") !== ""
                    readonly property bool lit: leads && replyChipHover.hovered
                    Layout.preferredWidth: Math.min(Math.ceil(Math.max(replySnippet.implicitWidth, replySite.visible ? replySite.implicitWidth : 0)) + inset + Style.space(11),
                      Math.round(bubbleRow.width * 0.7))
                    Layout.preferredHeight: Math.max(Math.ceil(ghostWords.implicitHeight) + Style.space(12), thumb !== "" ? Style.space(26 + 14) : 0)
                    opacity: lit ? 1 : 0.8
                    HoverHandler { id: replyChipHover; enabled: replyChip.leads }
                    Loader {
                      anchors.fill: parent
                      active: ghostRow.visible
                      sourceComponent: BubbleShape {
                        objectName: "blipReplyGhost"
                        mine: modelData.replyMine === true
                        color: "transparent"
                        line: replyChip.lit ? root.accent : replyChip.blue ? Qt.alpha(root.accent, 0.55) : Qt.alpha(root.foreground, 0.3)
                        lineWidth: Math.max(1, Style.space(1))
                        unit: Style.space(100) / 100
                      }
                    }
                    MouseArea {
                      anchors.fill: parent
                      enabled: replyChip.leads
                      cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
                      onClicked: root.jumpToBubbleGuid(modelData.replyGuid)
                    }
                    Image {
                      id: ghostThumb
                      visible: false
                      width: Style.space(26); height: width
                      source: replyChip.thumb
                      fillMode: Image.PreserveAspectCrop
                      asynchronous: true
                      autoTransform: true
                      sourceSize.width: width * 2; sourceSize.height: height * 2
                    }
                    Rectangle {
                      id: ghostThumbMask
                      visible: false
                      layer.enabled: true
                      width: ghostThumb.width; height: width
                      radius: Style.space(5)
                    }
                    MultiEffect {
                      visible: replyChip.thumb !== ""
                      x: Style.space(6)
                      anchors.verticalCenter: parent.verticalCenter
                      width: ghostThumb.width; height: width
                      source: ghostThumb
                      maskEnabled: true
                      maskSource: ghostThumbMask
                    }
                    Column {
                      id: ghostWords
                      x: replyChip.inset
                      anchors.verticalCenter: parent.verticalCenter
                      width: parent.width - x - Style.space(11)
                      Text {
                        id: replySnippet
                        width: parent.width
                        text: replyChip.card ? replyChip.card.title : MessageActions.quoteLabel(String(modelData.replyText || ""), replyChip.original)
                        textFormat: Text.PlainText
                        wrapMode: replyChip.card ? Text.NoWrap : Text.Wrap
                        elide: Text.ElideRight
                        maximumLineCount: replyChip.card ? 1 : 3
                        color: replyChip.blue ? Qt.alpha(root.accent, 0.85) : root.dim
                        font.family: root.fontFamily
                        font.pixelSize: replyChip.card ? root.fontBodySmall : root.fontCaption
                        font.bold: !!replyChip.card
                      }
                      Text {
                        id: replySite
                        visible: !!replyChip.card
                        width: parent.width
                        text: replyChip.card ? replyChip.card.host : ""
                        textFormat: Text.PlainText
                        elide: Text.ElideRight
                        color: root.dim
                        opacity: 0.8
                        font.family: root.fontFamily
                        font.pixelSize: root.fontBodySmall
                      }
                    }
                  }
                  Item { Layout.fillWidth: true; visible: modelData.replyMine !== true }
                }

                // how many replies the quoted message has, when this is not the only one
                ReplyCount {
                  id: ghostCount
                  objectName: "blipGhostCount"
                  replies: root.replyCounts[String(modelData.replyGuid || "")] || null
                  visible: ghostRow.visible && !!replies && replies.n > 1
                  Layout.alignment: modelData.replyMine === true ? Qt.AlignRight : Qt.AlignLeft
                  Layout.leftMargin: Style.space(root.activeIsGroup ? 28 + 7 + 12 : 24)
                  Layout.rightMargin: Style.space(12)
                  Layout.topMargin: Style.space(3)
                  Layout.bottomMargin: Style.space(4)
                  onPressed: if (root.canReplyTo(modelData)) root.startReply(modelData); else root.jumpToBubbleGuid(modelData.replyGuid)
                }

                // The line to this message from the one above it in the thread, or from the quotation of the first.
                Item {
                  id: threadLine
                  objectName: "blipThreadLine"
                  property Item above: null
                  Component.onCompleted: if (bubbleRow.index > 0) above = bubbleRepeater.itemAt(bubbleRow.index - 1)
                  readonly property bool joins: bubbleRow.joined && !!above
                  readonly property real from: joins ? above.y + above.lineOut - bubbleRow.y
                    : modelData.replyMine === true ? ghostRow.y + ghostRow.height / 2 : ghostRow.y + ghostRow.height + Style.space(root.activeIsGroup ? 12 : 10)
                  visible: joins || ghostRow.visible || bubbleRow.parting
                  opacity: root.replyTarget ? 0 : 1   // its room stays, or the reply view would move the list
                  // Messages leaves 24 points between a bubble and its reply, 9 under a card, and 33 after a thread
                  Layout.topMargin: ghostRow.visible || !bubbleRow.parting || !above || above.modelData.groupEnd === true ? 0
                    : Style.space(!joins ? 29 : above.tailOn === "card" ? 5 : 20)
                  Layout.fillWidth: true
                  Layout.preferredHeight: 0
                  Shape {
                    id: threadStroke
                    objectName: "blipThreadStroke"
                    readonly property string start: threadLine.joins ? threadLine.above.lineStart : modelData.replyMine === true ? "bend" : ""
                    readonly property string end: !bubbleRow.mine ? "" : bubbleRow.goesOn ? bubbleRow.lineStart : "bend"
                    visible: (threadLine.joins || ghostRow.visible) && height >= Style.space(3)
                    y: threadLine.from - threadLine.y
                    width: Style.space(44)
                    height: bubbleRow.lineIn - threadLine.from
                    preferredRendererType: Shape.CurveRenderer
                    ShapePath {
                      strokeWidth: Style.space(3)
                      // not see-through: two stretches meet beside a message, and would be darker there
                      strokeColor: Qt.tint(appearance.background, Qt.alpha(root.foreground, 0.18))
                      fillColor: "transparent"
                      capStyle: ShapePath.RoundCap
                      joinStyle: ShapePath.RoundJoin
                      PathSvg {
                        path: MessageActions.threadLine(Math.max(1, threadStroke.height), root.activeIsGroup ? senderFace.across : Style.space(14),
                          threadStroke.start, threadStroke.end, Style.space(100) / 100)
                      }
                    }
                  }
                }

                // in a group, iMessage names the sender above each run of theirs
                Text {
                  id: senderName
                  Layout.alignment: Qt.AlignLeft
                  Layout.leftMargin: bubbleRow.gutter + Style.space(11)
                  Layout.topMargin: Style.space(6)
                  visible: bubbleRow.named
                  text: String(modelData.name || "")
                  textFormat: Text.PlainText
                  // A name is untrusted width: unconstrained, a long one is the
                  // "delegate wider than the panel" bug (CLAUDE.md) — Astra A#10.
                  Layout.maximumWidth: Math.max(1, bubbleRow.lane - Style.space(40))
                  elide: Text.ElideRight
                  color: root.dim
                  font.family: root.fontFamily
                  font.pixelSize: root.fontBodySmall
                }

                // "You unsent a message" tombstone replaces a retracted bubble
                RowLayout {
                  Layout.fillWidth: true
                  Layout.leftMargin: bubbleRow.gutter
                  visible: modelData.retracted === true
                  spacing: 0
                  Item { Layout.fillWidth: true; visible: bubbleRow.mine }
                  Text {
                    text: (bubbleRow.mine ? "You" : String(modelData.name || "They")) + " unsent a message"
                    textFormat: Text.PlainText
                    Layout.maximumWidth: Math.max(1, bubbleRow.lane - Style.space(40))
                    elide: Text.ElideRight
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: root.fontBodySmall
                    font.italic: true
                    padding: Style.space(4)
                  }
                  Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
                }


                // attachment chips — metadata only, the file itself is on the
                // Mac. One chip per ROW: a single horizontal run of chips once
                // summed its implicit widths into the delegate and stretched
                // the whole column past the panel edge (a URL message can
                // carry several attachments).
                Repeater {
                  id: files
                  model: modelData.retracted ? [] : (modelData.attachments || [])
                  delegate: RowLayout {
                    id: chipRow
                    required property var modelData
                    required property int index
                    // THE scroll killer (Fred: "each scroll gets smaller and
                    // smaller until it stops"): while reading history, image
                    // fetches complete and each chip ABOVE the viewport grows
                    // ~10× — content expansion visually cancels every wheel
                    // motion. Compensate: when this row grows above the
                    // viewport top, shift contentY by the same delta so the
                    // reader's position is anchored.
                    property real prevH: -1
                    onHeightChanged: {
                      if (prevH < 0) { prevH = height; return }
                      var d = height - prevH
                      prevH = height
                      if (d === 0 || flick.stick || root.pinToBottom || root.placeItem) return
                      var yc = chipRow.mapToItem(content, 0, 0).y
                      if (yc < flick.contentY)
                        convGlide.shift(d)
                    }
                    readonly property string attId: String(modelData.id || "")
                    readonly property bool tailed: bubbleRow.tailOn === "file" && index === bubbleRow.modelData.attachments.length - 1
                    readonly property color fill: bubbleRow.mine ? root.mineFill : root.theirsFill
                    // the pill lands here when neither the text bubble nor link card carries it
                    readonly property bool pillHere: index === 0 && !textBubbleRow.visible && !linkRow.visible
                                                     && bubbleRow.shownTapbacks.length > 0
                    // undefined = not fetched, "" = failed, else file:// url
                    readonly property var fileUrl: root.attFiles[chipRow.attId]
                    readonly property bool failed: chipRow.fileUrl === ""
                    readonly property var imageMetrics: root.attMetrics[root.isVideoMime(modelData.mime) && !modelData.sticker ? root.posterKey(modelData) : chipRow.attId] || ({})
                    readonly property bool isSticker: !!modelData.sticker
                    readonly property bool isAudio: String(modelData.mime || "").toLowerCase().indexOf("audio/") === 0
                    readonly property bool isVideo: !isSticker && root.isVideoMime(modelData.mime)
                    readonly property string pictureUrl: root.pictureOf(modelData)
                    readonly property bool showImage: pictureUrl !== ""
                    // this is the video that is playing, or paused part-way
                    readonly property bool onAir: isVideo && root.playingVideo === attId
                    readonly property bool inView: bubbleRow.y + y + height >= flick.contentY
                      && bubbleRow.y + y <= flick.contentY + flick.height
                    // nothing talks on from a place nobody can see
                    onInViewChanged: if (!inView && onAir) root.videoPlaying = false
                    Layout.fillWidth: true
                    Layout.leftMargin: bubbleRow.gutter
                    Layout.topMargin: (index === 0 && bubbleRow.modelData.groupStart ? Style.space(6) : 0)
                                      + (pillHere ? root.pillRise : 0)
                    spacing: 0
                    Item { Layout.fillWidth: true; visible: bubbleRow.mine }

                    // fetched image renders inline, like Messages; click = full view.
                    // A GIF has to MOVE, and Image paints frame one and stops,
                    // so animated formats go through AnimatedImage instead.
                    // Static formats stay on Image: it is the one that applies
                    // autoTransform, the EXIF fall-back for anything cached
                    // before fetch.ts started baking orientation in. Sizing is
                    // computed ONCE here so the two can never disagree — a
                    // delegate whose implicit width outgrows the panel takes
                    // every right-aligned element off-screen with it.
                    Item {
                      id: attImage
                      StickerLayer {
                        anchors.fill: parent
                        z: 3
                        visible: chipRow.index === 0 && !textBubbleRow.visible
                        stickers: visible ? Stickers.placedStickers(bubbleRow.modelData.stickers) : []
                        files: root.attFiles; metrics: root.attMetrics
                        fetchingId: root.fetchingId; fetchQueue: root.fetchQueue
                        textColor: root.dim
                        playing: root.surfaceOpen && bubbleRow.y + chipRow.y + height >= flick.contentY && bubbleRow.y + chipRow.y <= flick.contentY + flick.height
                        onOpenRequested: function(att) { root.activateSticker(att) }
                        onContextRequested: function(att) { root.openAttachmentMenu(bubbleRow.modelData, att) }
                      }
                      TapbackPill { visible: chipRow.pillHere; mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks; row: bubbleRow }
                      visible: chipRow.showImage
                      readonly property bool animated: root.isAnimatedMime(chipRow.modelData.mime)
                      readonly property var view: animated ? attAnimated : attStill
                      readonly property int status: view.status
                      readonly property real maxW: Math.round(content.width * 0.6)
                      // Retina PNGs carry their density in the header (read by
                      // fetch.ts); divide it out so a 2x screenshot draws at
                      // its intended logical size. sourceSize bounds the decode
                      // below, so implicitWidth alone can't be trusted here.
                      readonly property real pixelRatio:
                        Number(chipRow.imageMetrics.pixelRatio || 1)
                      readonly property real naturalWidth:
                        Number(chipRow.imageMetrics.pixelWidth || 0) > 0
                          ? Number(chipRow.imageMetrics.pixelWidth) / pixelRatio
                          : status === Image.Ready ? view.implicitWidth : known ? known.w : 0
                      readonly property real naturalHeight:
                        Number(chipRow.imageMetrics.pixelHeight || 0) > 0
                          ? Number(chipRow.imageMetrics.pixelHeight) / pixelRatio
                          : status === Image.Ready ? view.implicitHeight : known ? known.h : 0
                      // what it came out as the last time this conversation was drawn
                      readonly property var known: root.pictureSizes[chipRow.attId]
                      readonly property bool sized: naturalWidth > 0
                      function remember() { root.pictureSizes[chipRow.attId] = { w: view.implicitWidth, h: view.implicitHeight } }

                      Layout.preferredWidth: sized ? Math.min(maxW, naturalWidth) : maxW
                      Layout.preferredHeight: sized
                        ? Layout.preferredWidth * naturalHeight / naturalWidth
                        : Style.space(120)

                      // LRU eviction or a corrupt file: fall back to the chip
                      // (⚠ marker); a click re-fetches through fetch.ts.
                      function forget() {
                        var m = Object.assign({}, root.attFiles)
                        m[chipRow.isVideo ? root.posterKey(chipRow.modelData) : chipRow.attId] = ""
                        root.attFiles = m
                      }

                      Rectangle {
                        anchors.fill: parent
                        radius: Style.space(14)
                        color: root.theirsFill
                        visible: attImage.status !== Image.Ready
                        Text {
                          anchors.centerIn: parent
                          text: "Loading image…"
                          textFormat: Text.PlainText
                          color: root.dim
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBodySmall
                        }
                      }

                      Item {
                        id: attImageMedia
                        anchors.fill: parent
                        visible: false
                        Image {
                          id: attStill
                          anchors.fill: parent
                          visible: !attImage.animated
                          // Only the ACTIVE renderer loads: two sources would
                          // decode every photo twice.
                          source: chipRow.showImage && !attImage.animated ? chipRow.pictureUrl : ""
                          asynchronous: true
                          fillMode: Image.PreserveAspectFit
                          // iPhone photos store rotation as an EXIF tag, not in
                          // the pixels (sips keeps the tag when it converts HEIC);
                          // Qt ignores it unless asked, so portraits came out on
                          // their side. implicitWidth/Height follow the transform.
                          autoTransform: true
                          // bound the DECODE in BOTH axes, not just the paint — a
                          // 12MP photo (or a 100×100000 sliver) must not cost
                          // 50 MB of texture (Codex review points 19 and #3)
                          sourceSize.width: 800
                          sourceSize.height: 800
                          onStatusChanged: if (status === Image.Error) attImage.forget(); else if (status === Image.Ready && attImage.view === attStill) attImage.remember()
                        }

                        AnimatedImage {
                          id: attAnimated
                          anchors.fill: parent
                          visible: attImage.animated
                          source: chipRow.showImage && attImage.animated ? chipRow.fileUrl : ""
                          asynchronous: true
                          fillMode: Image.PreserveAspectFit
                          // The same decode ceiling, for a GIF known to be larger. Qt makes a moving
                          // picture EXACTLY this size, where a still one keeps its shape inside it:
                          // 800 x 800 drew every GIF as a square (measured, 6.12).
                          readonly property real pw: Number(chipRow.imageMetrics.pixelWidth || 0)
                          readonly property real ph: Number(chipRow.imageMetrics.pixelHeight || 0)
                          readonly property real shrink: 800 / Math.max(800, pw, ph)
                          sourceSize: shrink < 1 ? Qt.size(Math.max(1, Math.round(pw * shrink)), Math.max(1, Math.round(ph * shrink))) : undefined
                          // Nothing animates off-screen or while hidden: a thread full
                          // of GIFs would otherwise decode frames nobody is looking at.
                          // Asked of the row: this item is hidden (the mask draws it), so its own `visible` is false.
                          playing: attImage.visible && attImage.animated && root.surfaceOpen && root.inThread
                            && bubbleRow.y + chipRow.y + height >= flick.contentY
                            && bubbleRow.y + chipRow.y <= flick.contentY + flick.height
                          onStatusChanged: if (status === Image.Error) attImage.forget(); else if (status === Image.Ready && attImage.view === attAnimated) attImage.remember()
                        }
                      }
                      Item {
                        id: attImageMask
                        anchors.fill: parent
                        visible: false
                        layer.enabled: true
                        Rectangle { anchors.fill: parent; radius: Style.space(16); visible: !chipRow.tailed }
                        // Messages cuts the tail out of the picture's own height, so nothing is cropped.
                        Loader {
                          active: chipRow.showImage && chipRow.tailed
                          width: parent.width
                          height: Math.max(0, parent.height - Style.space(5))
                          sourceComponent: BubbleShape { objectName: "blipPictureTail"; mine: bubbleRow.mine; unit: Style.space(100) / 100 }
                        }
                      }
                      MultiEffect {
                        anchors.fill: parent
                        source: attImageMedia
                        visible: attImage.status === Image.Ready
                        maskEnabled: true
                        maskSource: attImageMask
                        maskThresholdMin: 0.5   // a smooth edge, as in GroupAvatar
                        maskSpreadAtMin: 1
                      }
                      // The video itself, over its first frame and cut to the same outline. Never inside
                      // attImageMedia: that is hidden, and a hidden video is not redrawn (VideoSurface.qml).
                      Loader {
                        anchors.fill: parent
                        active: chipRow.onAir && videoPlayer.status === Loader.Ready
                        source: "VideoSurface.qml"
                        onLoaded: { item.outline = attImageMask; videoPlayer.item.output = item }
                      }

                      Loader {
                        anchors.fill: parent
                        // clear of a tail, which is cut out of the picture's own height
                        anchors.bottomMargin: chipRow.tailed ? Style.space(5) : 0
                        active: chipRow.isVideo && chipRow.showImage && attImage.status === Image.Ready
                        sourceComponent: VideoControls {
                          started: chipRow.onAir && root.videoReady
                          playing: chipRow.onAir && root.videoPlaying
                          loading: root.pendingVideoId === chipRow.attId
                          muted: root.videoMuted
                          positionMs: started ? videoPlayer.item.position : 0
                          durationMs: started ? videoPlayer.item.duration : 0
                          seekable: started && videoPlayer.item.seekable
                          fontFamily: root.fontFamily
                          fontSize: root.fontCaption
                          unit: Style.space(100) / 100
                          onToggleRequested: root.toggleVideo(chipRow.modelData)
                          onSeekRequested: function(ms) { if (started) videoPlayer.item.seek(Math.round(ms)) }
                          onMuteRequested: root.videoMuted = !root.videoMuted
                        }
                      }
                      HoverHandler { cursorShape: Qt.PointingHandCursor }
                      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.activateAttachment(chipRow.modelData) }
                      TapHandler {
                        acceptedButtons: Qt.RightButton
                        onTapped: root.openAttachmentMenu(bubbleRow.modelData, chipRow.modelData)
                      }
                    }

                    StickerImage {
                      visible: chipRow.isSticker
                      Layout.preferredWidth: Math.min(Style.space(160), content.width * 0.50)
                      Layout.preferredHeight: Layout.preferredWidth
                      attachment: chipRow.modelData
                      source: chipRow.isSticker ? (chipRow.fileUrl || "") : ""
                      loading: root.stickerLoading(chipRow.attId)
                      failed: chipRow.attId === "" || chipRow.failed
                      animated: chipRow.imageMetrics.animated === true
                      animationUnavailable: chipRow.imageMetrics.animationUnavailable === true
                      pixelWidth: Number(chipRow.imageMetrics.pixelWidth || 0)
                      pixelHeight: Number(chipRow.imageMetrics.pixelHeight || 0)
                      playing: root.surfaceOpen && chipRow.y + bubbleRow.y + height >= flick.contentY && chipRow.y + bubbleRow.y <= flick.contentY + flick.height
                      textColor: root.dim
                      fontSize: root.fontCaption
                      onTapped: root.activateSticker(chipRow.modelData)
                      onContextRequested: root.openAttachmentMenu(bubbleRow.modelData, chipRow.modelData)
                      StickerLayer {
                        anchors.fill: parent
                        z: 3
                        visible: chipRow.index === 0 && !textBubbleRow.visible
                        stickers: visible ? Stickers.placedStickers(bubbleRow.modelData.stickers) : []
                        files: root.attFiles; metrics: root.attMetrics
                        fetchingId: root.fetchingId; fetchQueue: root.fetchQueue
                        textColor: root.dim
                        playing: root.surfaceOpen && bubbleRow.y + chipRow.y + height >= flick.contentY && bubbleRow.y + chipRow.y <= flick.contentY + flick.height
                        onOpenRequested: function(att) { root.activateSticker(att) }
                        onContextRequested: function(att) { root.openAttachmentMenu(bubbleRow.modelData, att) }
                      }
                      TapbackPill { visible: chipRow.pillHere; mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks; row: bubbleRow }
                    }
                    Loader {
                      id: audioCardLoader
                      active: chipRow.isAudio && audioPlayback.status !== Loader.Error
                      visible: active
                      Layout.preferredWidth: Math.min(Style.space(270), content.width * 0.80)
                      Layout.preferredHeight: Style.space(64) + (item ? item.wordsHeight : 0)
                      sourceComponent: Component { AudioMessage {
                      anchors.fill: parent
                      objectName: chipRow.isAudio ? "blipAudio:" + chipRow.attId : ""
                      Layout.preferredWidth: Math.min(Style.space(270), content.width * 0.80)
                      Layout.preferredHeight: Style.space(64)
                      // Only recognized audio containers reach the media
                      // decoder; an audio MIME alone could conceal a playlist.
                      playback: root.playingAudio === chipRow.attId ? audioPlayback.item : null
                      waveform: (chipRow.imageMetrics.audio || {}).waveform || []
                      durationMs: Number((chipRow.imageMetrics.audio || {}).durationMs || 0)
                      playing: root.playingAudio === chipRow.attId && root.audioPlaying
                      muted: root.audioMuted
                      resetToken: root.audioResetToken
                      loading: root.fetchingId === chipRow.attId || downloads.waits(chipRow.attId) || root.fetchQueue.some(function(job) { return job.id === chipRow.attId })
                      failed: chipRow.attId === "" || chipRow.failed || (!!chipRow.fileUrl && (chipRow.imageMetrics.audio || {}).playable !== true)
                      fillColor: chipRow.tailed ? "transparent" : chipRow.fill
                      textColor: bubbleRow.mine ? root.mineText : root.theirsText
                      fontFamily: root.fontFamily
                      fontSize: root.fontCaption
                      id: audioMessage
                      onControlsFocusedChanged: {
                        if (controlsFocused) root.focusedAudio = audioMessage
                        else if (root.focusedAudio === audioMessage) root.focusedAudio = null
                      }
                      Component.onDestruction: {
                        if (root.focusedAudio === audioMessage) root.focusedAudio = null
                      }
                      onEscapeRequested: { root.focusedAudio = null; root.keysHome() }
                      readonly property var said: (root.transcriptStore ? root.transcriptStore.said[chipRow.attId] : null) || ({})
                      transcriptOffered: root.transcriptsOffered && chipRow.attId !== ""
                      transcriptState: root.transcriptFetches[chipRow.attId] ? "busy" : String(said.state || "")
                      transcript: String(said.text || "")
                      wordsFontSize: root.fontBody
                      onTranscriptRequested: root.askTranscript(chipRow.modelData)
                      onCopyRequested: root.copyText(transcript)
                      onToggleRequested: root.toggleAudio(chipRow.modelData)
                      onContextRequested: root.openAttachmentMenu(bubbleRow.modelData, chipRow.modelData)
                      Loader {
                        z: -1
                        anchors.fill: parent
                        active: chipRow.tailed
                        sourceComponent: BubbleShape { objectName: "blipAudioTail"; mine: bubbleRow.mine; color: chipRow.fill; corner: Style.space(18); unit: Style.space(100) / 100 }
                      }
                      TapbackPill { visible: chipRow.pillHere; mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks; row: bubbleRow }
                    } } }
                    Rectangle {
                      TapbackPill { visible: chipRow.pillHere; mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks; row: bubbleRow }
                      visible: !chipRow.showImage && !chipRow.isSticker && (!chipRow.isAudio || audioPlayback.status === Loader.Error)
                      Layout.preferredWidth: Math.min(Math.ceil(chipText.implicitWidth) + Style.space(18), Math.round(content.width * 0.78))
                      Layout.preferredHeight: Math.ceil(chipText.implicitHeight) + Style.space(12)
                      radius: Style.space(14)
                      color: chipRow.tailed ? "transparent" : chipRow.fill
                      opacity: 0.85
                      Loader {
                        z: -1
                        anchors.fill: parent
                        active: parent.visible && chipRow.tailed
                        sourceComponent: BubbleShape { objectName: "blipFileTail"; mine: bubbleRow.mine; color: chipRow.fill; corner: Style.space(14); unit: Style.space(100) / 100 }
                      }
                      Text {
                        id: chipText
                        anchors.centerIn: parent
                        width: Math.min(implicitWidth, Math.max(0, parent.width - Style.space(18)))
                        elide: Text.ElideMiddle
                        text: (chipRow.failed ? "⚠ " : "") +
                              (root.fetchingId === chipRow.attId || downloads.waits(chipRow.attId) ? "⏳ " : "") +
                              root.attachmentIcon(chipRow.modelData.mime) + " " +
                              String(chipRow.modelData.name || "file")
                        textFormat: Text.PlainText
                        color: bubbleRow.mine ? root.mineText : root.theirsText
                        font.family: root.fontFamily
                        font.pixelSize: root.fontBodySmall
                      }
                      HoverHandler { cursorShape: Qt.PointingHandCursor }
                      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.openAttachment(chipRow.modelData) }
                      TapHandler {
                        acceptedButtons: Qt.RightButton
                        onTapped: root.openAttachmentMenu(bubbleRow.modelData, chipRow.modelData)
                      }
                    }
                    Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
                  }
                }

                // the bubble in an explicit spacer row: a stretchy Item on
                // the sender's far side guarantees right/left placement even
                // when the delegate's own width collapses to its content.
                RowLayout {
                  id: textBubbleRow
                  Layout.fillWidth: true
                  // a tapback pill stands over the top edge — leave it its room
                  Layout.leftMargin: bubbleRow.gutter
                  // The name's own line is that room, when the name ends short of the pill.
                  readonly property bool besideName: senderName.visible
                    && (modelData.attachments || []).length === 0 && (String(modelData.replyText || "") === "" || bubbleRow.joined)
                    && bubbleRow.shownTapbacks.length <= 1
                    && senderName.implicitWidth + Style.space(11 + 24) < bubble.width
                  Layout.topMargin: (modelData.groupStart && !senderName.visible ? Style.space(6) : 0)
                                    + (bubbleRow.shownTapbacks.length === 0 ? 0
                                      : Math.max(0, root.pillRise - (besideName ? senderName.height + bubbleRow.spacing : 0)))
                  visible: !modelData.retracted &&
                           (String(modelData.text || "") !== "" || (modelData.attachments || []).length === 0) &&
                           // a message that is ONLY the URL (with or without https://) shows just the card,
                           // like Messages — for Apple's card and for ours. Apple's own link is the page's, not
                           // always the one that was sent (a shared post's "?s=42" is gone from it).
                           !(modelData.link && root.onlyUrl(modelData.text)) &&
                           !(!modelData.link && (!!linkRow.fetched || linkRow.loading)
                             && String(modelData.text || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "") === linkRow.bareUrl.toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, ""))
                  spacing: 0

                  Item { Layout.fillWidth: true; visible: bubbleRow.mine }

                  Rectangle {
                    id: bubble
                    readonly property real maxInner: Math.round(bubbleRow.lane * 0.78) - Style.space(22)
                    // One to three emoji and nothing else: Messages draws them
                    // three times the size and without a bubble (emoji-text.ts
                    // decides which messages those are). The Rectangle stays, clear,
                    // because the tapback pill and the stickers hang on it.
                    readonly property bool jumbo: EmojiText.jumboEmoji(String(bubbleRow.words.text || "")) > 0
                    readonly property real padX: jumbo ? Style.space(2) : Style.space(11)
                    readonly property real padY: jumbo ? Style.space(2) : Style.space(7)
                    readonly property bool editing: root.editOpen && String(modelData.guid || "") === root.editing.guid
                    Layout.preferredWidth: editing ? maxInner + Style.space(22) : Math.ceil(bubbleText.contentWidth) + padX * 2
                    Layout.preferredHeight: editing && editor.item ? editor.item.implicitHeight : Math.ceil(bubbleText.contentHeight) + padY * 2
                    radius: Style.space(16)
                    readonly property color fill: jumbo || editing ? "transparent" : bubbleRow.mine ? root.mineFill : root.theirsFill
                    color: bubbleRow.tailOn === "text" ? "transparent" : fill
                    border.color: root.flashGuid !== "" && String(modelData.guid || "") === root.flashGuid ? root.accent : "transparent"
                    border.width: root.flashGuid !== "" && String(modelData.guid || "") === root.flashGuid ? 2 : 0

                    // the last bubble of a run has the tail, and is drawn whole by BubbleShape
                    Loader {
                      anchors.fill: parent
                      active: bubbleRow.tailOn === "text"
                      sourceComponent: BubbleShape { objectName: "blipBubbleTail"; mine: bubbleRow.mine; color: bubble.fill; unit: Style.space(100) / 100 }
                    }

                    Loader {
                      id: editor
                      anchors.fill: parent
                      active: bubble.editing
                      sourceComponent: EditBubble {
                        words: root.editWords; caret: root.editCaret; takeKeys: root.editHasKeys
                        foreground: root.foreground; accent: root.accent
                        fontFamily: root.fontFamily; fontSize: root.fontBody; unit: Style.space(100) / 100
                        onChanged: function(text, caret) { root.editWords = text; root.editCaret = caret }
                        onKeysChanged: function(has) { root.editHasKeys = has }
                        onSaveRequested: function(text) { root.saveEdit(text) }
                        onCancelRequested: root.endEdit()
                      }
                    }

                    // TextEdit, not Text: read-only but selectable, so a message
                    // can be highlighted and Ctrl+C'd like any other text.
                    TextEdit {
                      id: bubbleText
                      visible: !bubble.editing
                      x: bubble.padX; y: bubble.padY
                      width: bubble.maxInner
                      // html is pre-escaped + linkified in thread.ts (tested);
                      // plain messages keep the cheap PlainText path.
                      readonly property bool hasLink: String(bubbleRow.words.html || "") !== ""
                      // Emoji among words are drawn larger than the words, which
                      // Qt can only do as rich text: emoji-text.ts escapes the
                      // message and sizes its emoji, or returns "" when it has none.
                      readonly property string emojiHtml: bubble.jumbo ? ""
                        : EmojiText.emojiHtml(String(bubbleRow.words.text || ""), String(bubbleRow.words.html || ""), root.fontEmoji)
                      readonly property bool rich: hasLink || emojiHtml !== ""
                      text: rich
                        ? root.richMessageHtml(
                            emojiHtml !== "" ? emojiHtml : bubbleRow.words.html,
                            bubbleRow.mine ? root.mineText : root.theirsText
                          )
                        : String(bubbleRow.words.text || "")
                      textFormat: rich ? TextEdit.RichText : TextEdit.PlainText
                      // The TapHandler below opens links (it survives selectByMouse);
                      // opening them here as well opened every link twice. What this
                      // handler does is undo Qt's mark: a link activated by the mouse is
                      // left SELECTED, as a focus indicator, and stays so while the window
                      // is merely inactive, which it is the moment a browser or a map
                      // takes the keyboard. On a sent bubble the selection is white, so
                      // the clicked address became a white block ("it also seems to color
                      // the text white when you click it", Jon, 2026-12-16). A selection
                      // the reader dragged is not touched: Qt activates no link then.
                      onLinkActivated: bubbleText.deselect()
                      wrapMode: TextEdit.Wrap
                      readOnly: true
                      selectByMouse: true
                      persistentSelection: false
                      color: bubbleRow.mine ? root.mineText : root.theirsText
                      selectionColor: bubbleRow.mine ? "#ffffff" : root.mineFill
                      selectedTextColor: bubbleRow.mine ? root.mineFill : "#ffffff"
                      font.family: root.fontFamily
                      font.pixelSize: bubble.jumbo ? root.fontEmojiJumbo : root.fontBody
                      property alias selectPoint: bubbleSelectPoint
                      onActiveFocusChanged: root.bubbleFocused = activeFocus
                      Component.onDestruction: if (root.selectingBubble === bubbleText) root.selectingBubble = null
                      PointHandler {
                        id: bubbleSelectPoint
                        acceptedButtons: Qt.LeftButton
                        grabPermissions: PointerHandler.ApprovesTakeOverByAnything
                        onActiveChanged: {
                          if (active) root.selectingBubble = bubbleText
                          else if (root.selectingBubble === bubbleText) root.selectingBubble = null
                        }
                      }
                      Keys.onEscapePressed: { deselect(); root.keysHome() }
                      // Ctrl+C through wl-copy: Qt's own clipboard does not reliably
                      // reach Wayland from a layer-shell popout.
                      Keys.onPressed: function(e) {
                        if ((e.modifiers & Qt.ControlModifier) && (e.key === Qt.Key_C || e.key === Qt.Key_Insert)) {
                          if (selectedText !== "") root.copyText(selectedText)
                          e.accepted = true
                        }
                      }
                      HoverHandler {
                        cursorShape: bubbleText.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor
                      }
                      // Explicit: TextEdit's own linkActivated is unreliable once
                      // selectByMouse owns the press. A tap (no drag) on a link
                      // opens it; a drag still selects text.
                      TapHandler {
                        acceptedButtons: Qt.LeftButton
                        onTapped: function(eventPoint) {
                          var l = bubbleText.linkAt(eventPoint.position.x, eventPoint.position.y)
                          if (l && l !== "") root.openLink(String(l))
                        }
                      }
                    }

                    // Right-click offers message actions or actions for the clicked link.
                    TapHandler {
                      acceptedButtons: Qt.RightButton
                      onTapped: function(eventPoint) {
                        var p = bubbleText.mapFromItem(bubble, eventPoint.position.x, eventPoint.position.y)
                        var l = bubbleText.hasLink ? bubbleText.linkAt(p.x, p.y) : ""
                        root.openMessageMenu(modelData, String(l || ""))
                      }
                    }

                    StickerLayer {
                      anchors.fill: parent
                      z: 3
                      stickers: Stickers.placedStickers(bubbleRow.modelData.stickers)
                      files: root.attFiles; metrics: root.attMetrics
                      fetchingId: root.fetchingId; fetchQueue: root.fetchQueue
                      textColor: root.dim
                      playing: root.surfaceOpen && bubbleRow.y + height >= flick.contentY && bubbleRow.y <= flick.contentY + flick.height
                      onOpenRequested: function(att) { root.activateSticker(att) }
                      onContextRequested: function(att) { root.openAttachmentMenu(bubbleRow.modelData, att) }
                    }
                    TapbackPill { mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks; row: bubbleRow }
                  }

                  Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
                }

                // rich-link card (URL balloons): preview image + title + host;
                // click opens the link. Under the message's own words, as Messages has it. A message that is ONLY the URL shows
                // just the card, like Messages.
                RowLayout {
                  id: linkRow
                  // Apple's card if it has metadata; otherwise fetch the page's
                  // Open Graph card (for bare URLs or empty Apple URL stubs).
                  readonly property bool appleHasMeta: !!modelData.link
                    && (String(modelData.link.title || "") !== ""
                        || String(modelData.link.summary || "") !== ""
                        || String(modelData.link.image_id || "") !== "")
                  // Several links stay links, with no card, as in Messages.
                  readonly property var urls: appleHasMeta ? [] : MessageActions.findUrls(String((modelData.link ? modelData.link.url : modelData.text) || ""))
                  readonly property string bareUrl: urls.length === 1 ? urls[0].href : ""
                  readonly property var fetched: bareUrl !== "" ? root.linkCards[bareUrl] : null
                  // URL-only messages hide textBubbleRow, so the link card carries the pill.
                  readonly property bool pillHere: !textBubbleRow.visible && bubbleRow.shownTapbacks.length > 0
                  Component.onCompleted: if (bareUrl !== "") root.requestPreview(bareUrl, bubbleRow.mine)
                  onBareUrlChanged: if (bareUrl !== "") root.requestPreview(bareUrl, bubbleRow.mine)
                  // A link you sent is its card from the start, only the site until the page has been
                  // read. With no card to be had the address goes back into the words.
                  readonly property bool loading: bubbleRow.mine && root.previewsOn && !modelData.link
                    && bareUrl !== "" && root.linkCards[bareUrl] === undefined
                  // The card a send was drawn with: its picture stays while Apple's is on its way.
                  readonly property var early: appleHasMeta && root.linkCards[root.firstUrl(modelData.text)] || null
                  visible: !modelData.retracted && (!!modelData.link || !!fetched || loading)
                  Layout.fillWidth: true
                  Layout.leftMargin: bubbleRow.gutter
                  Layout.topMargin: (modelData.groupStart && !textBubbleRow.visible ? Style.space(6) : 0)
                                    + (linkRow.pillHere ? root.pillRise : 0)
                  spacing: 0
                  // same anchoring as the chips: a card image completing ABOVE
                  // the viewport must not shove the reader's position.
                  property real prevH: -1
                  onHeightChanged: {
                    if (prevH < 0) { prevH = height; return }
                    var d = height - prevH
                    prevH = height
                    if (d === 0 || flick.stick || root.pinToBottom || root.placeItem) return
                    var yc = linkRow.mapToItem(content, 0, 0).y
                    if (yc < flick.contentY)
                      convGlide.shift(d)
                  }
                  Item { Layout.fillWidth: true; visible: bubbleRow.mine }
                  // The card, with its tail behind it and the pill in front.
                  Item {
                    id: linkCardWrap
                    Layout.preferredWidth: CardColor.cardWidth(Math.min(Math.round(content.width * 0.62), Style.space(380)),
                      linkImage.visible ? linkImage.implicitWidth : 0, linkImage.implicitHeight, linkCard.link.post === true)
                    Layout.preferredHeight: linkCol.implicitHeight
                    Loader {
                      anchors.fill: parent
                      active: bubbleRow.tailOn === "card"
                      sourceComponent: BubbleShape { objectName: "blipCardTail"; mine: bubbleRow.mine; color: linkCard.fill; unit: Style.space(100) / 100 }
                    }
                    Rectangle {
                      id: linkCard
                      // Messages colours the card from its picture, whoever sent it; without one it is a quiet grey
                      readonly property var tint: CardColor.cardColors(cardTints.colors[imgUrl], link.post === true, root.darkTheme)
                      readonly property color fill: tint ? tint.fill : root.theirsFill
                      readonly property color ink: tint ? tint.text : root.theirsText
                      anchors.fill: parent
                      Component.onCompleted: cardTints.want(imgUrl)
                      onImgUrlChanged: cardTints.want(imgUrl)
                      readonly property var link: linkRow.appleHasMeta ? modelData.link : (linkRow.fetched || modelData.link || ({ url: linkRow.bareUrl }))
                      // Apple's preview is an attachment id fetched over ssh;
                      // ours is already a file on disk.
                      readonly property string imgUrl: linkRow.appleHasMeta
                        ? (linkRow.early && linkRow.early.image && linkRow.early.icon !== true && link.icon !== true ? String(linkRow.early.image)
                          : link.image_id ? String(root.attFiles[String(link.image_id)] || "") : "")
                        : String((linkRow.fetched && linkRow.fetched.image) || "")
                      // Only an icon to show (a post's author): small beside the title, as in
                      // Messages, and what a post says comes first.
                      readonly property bool small: link.icon === true
                      readonly property bool post: link.post === true && String(link.summary || "") !== ""
                      readonly property string iconUrl: small ? imgUrl : link.post !== true ? "" : linkRow.appleHasMeta
                        ? String((link.icon_id && root.attFiles[String(link.icon_id)]) || (linkRow.early && linkRow.early.badge) || "")
                        : String(link.badge || "")
                      radius: Style.space(16)
                      color: bubbleRow.tailOn === "card" ? "transparent" : fill
                      // the picture's top corners are the card's (`clip` cuts to a rectangle)
                      Item {
                        id: linkImageMask
                        width: linkImage.width; height: linkImage.height
                        visible: false
                        layer.enabled: true
                        Rectangle { anchors.fill: parent; topLeftRadius: linkCard.radius; topRightRadius: linkCard.radius }
                      }
                      Item {
                        id: linkIconMask
                        width: Style.space(36); height: width
                        visible: false
                        layer.enabled: true
                        Rectangle { anchors.fill: parent; radius: Style.space(4) }
                      }
                      ColumnLayout {
                        id: linkCol
                        width: parent.width
                        spacing: 0
                        Image {
                          id: linkImage
                          visible: !linkCard.small && linkCard.imgUrl !== "" && status === Image.Ready
                          Layout.fillWidth: true
                          // Link artwork is often portrait or square. Preserve
                          // its natural aspect ratio instead of clipping every
                          // preview to the old shallow 220-unit banner.
                          Layout.preferredHeight: visible && implicitWidth > 0
                            // the whole picture from edge to edge, never bars beside it; only a very tall one is cut
                            ? Math.ceil(linkCard.width * Math.min(2, implicitHeight / implicitWidth))   // up: rounded down, a line of the card shows beside it
                            : 0
                          source: linkCard.small ? "" : linkCard.imgUrl
                          // Never on `visible`: a new display scale reloads the picture, so `visible` falls while
                          // Qt is walking these items, and a layer switched off deletes two of them there and then.
                          layer.enabled: true
                          layer.effect: MultiEffect { maskEnabled: true; maskSource: linkImageMask; maskThresholdMin: 0.5; maskSpreadAtMin: 1 }
                          asynchronous: true
                          fillMode: Image.PreserveAspectCrop
                          autoTransform: true
                          sourceSize.width: 960
                          sourceSize.height: 960
                        }
                        Text {
                          visible: linkCard.post
                          Layout.fillWidth: true
                          Layout.margins: Style.space(10)
                          Layout.bottomMargin: 0
                          text: linkCard.post ? String(linkCard.link.summary) : ""
                          textFormat: Text.PlainText
                          wrapMode: Text.Wrap
                          maximumLineCount: 12
                          elide: Text.ElideRight
                          color: linkCard.ink
                          font.family: root.fontFamily
                          font.pixelSize: root.fontBody
                        }
                        RowLayout {
                          Layout.fillWidth: true
                          Layout.margins: Style.space(10)
                          spacing: Style.space(10)
                          Image {
                            objectName: "blipLinkIcon"
                            visible: linkCard.iconUrl !== "" && status === Image.Ready
                            Layout.preferredWidth: Style.space(36)
                            Layout.preferredHeight: Style.space(36)
                            source: linkCard.iconUrl
                            asynchronous: true
                            fillMode: Image.PreserveAspectFit
                            autoTransform: true
                            sourceSize.width: 144
                            sourceSize.height: 144
                            layer.enabled: true
                            layer.effect: MultiEffect { maskEnabled: true; maskSource: linkIconMask; maskThresholdMin: 0.5; maskSpreadAtMin: 1 }
                          }
                          ColumnLayout {
                            Layout.fillWidth: true
                            spacing: Style.space(2)
                            Text {
                              Layout.fillWidth: true
                              visible: text !== ""
                              // the title and the site, as Messages has it: what the page says of itself only without a title
                              text: String(linkCard.link.title || (linkCard.post ? "" : linkCard.link.summary) || "")
                              textFormat: Text.PlainText
                              wrapMode: Text.Wrap
                              maximumLineCount: linkCard.post ? 3 : 2   // a post's ends in a line of its likes
                              elide: Text.ElideRight
                              color: linkCard.ink
                              font.family: root.fontFamily
                              font.pixelSize: root.fontBody
                              font.bold: true
                            }
                            Text {
                              Layout.fillWidth: true
                              text: root.linkHost(String(linkCard.link.url || ""))
                              textFormat: Text.PlainText
                              elide: Text.ElideRight
                              color: linkCard.ink
                              opacity: 0.6
                              font.family: root.fontFamily
                              font.pixelSize: root.fontBodySmall
                            }
                          }
                        }
                      }
                      HoverHandler { cursorShape: Qt.PointingHandCursor }
                      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.openLink(String(linkCard.link.url || "")) }
                      TapHandler { acceptedButtons: Qt.RightButton; onTapped: root.openMessageMenu(modelData, String(linkCard.link.url || "")) }
                    }
                    TapbackPill { visible: linkRow.pillHere; mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks; row: bubbleRow }
                  }
                  Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
                }

                // Whoever wrote it, beside the end of their run, level with the tail's tip. It hangs up
                // from a line of no height: the last thing above may be text, a picture or a card.
                Item {
                  id: senderFace
                  // the face from its own top to its end, counted from this line, and its middle across
                  readonly property real size: Style.space(AvatarSize.avatarSizes(root.avatarSize).sender)
                  readonly property real finish: bubbleRow.tailed && !bubbleRow.tailInside ? Style.space(5) : 0
                  readonly property real start: finish - size
                  readonly property real across: size / 2
                  visible: bubbleRow.faced
                  Layout.topMargin: -bubbleRow.spacing
                  implicitWidth: 1
                  implicitHeight: 0
                  Loader {
                    active: parent.visible
                    sourceComponent: ThreadAvatar {
                      objectName: "blipSender"
                      use: "sender"
                      pinCap: root.avatarSize
                      y: (bubbleRow.tailed && !bubbleRow.tailInside ? Style.space(5) : 0) - height
                      thread: ({ handle: bubbleRow.modelData.sender, name: bubbleRow.modelData.name })
                      avatarFiles: root.avatarFiles
                      foreground: root.foreground
                      fontFamily: root.fontFamily
                      onRequestAvatar: handle => root.requestAvatar(handle)
                      onPhotoFailed: handle => root.setAvatar(handle, "")
                    }
                  }
                }

                // answered further down: how often. A click opens the thread to read or answer, as in Messages.
                ReplyCount {
                  id: replyCount
                  objectName: "blipReplyCount"
                  replies: root.replyCounts[String(modelData.guid || "")] || null
                  visible: !!replies && !modelData.retracted
                  Layout.alignment: bubbleRow.mine ? Qt.AlignRight : Qt.AlignLeft
                  Layout.leftMargin: bubbleRow.gutter + bubbleRow.metaIn
                  Layout.rightMargin: bubbleRow.metaIn
                  onPressed: if (root.canReplyTo(modelData)) root.startReply(modelData); else root.jumpToBubbleGuid(replies.last)
                }

                // What the Mac refused to do to this message: why, and another try.
                RowLayout {
                  id: refusedRow
                  objectName: "blipRefused"
                  readonly property var refused: root.refusals[String(modelData.guid || "")] || null
                  visible: !!refused
                  Layout.fillWidth: true
                  spacing: Style.space(8)
                  Item { Layout.fillWidth: true; visible: bubbleRow.mine }
                  Text {
                    objectName: "blipRefusedWhy"
                    Layout.leftMargin: bubbleRow.mine ? 0 : bubbleRow.gutter + bubbleRow.metaIn
                    // what the two links, the three gaps and the bubble's own inset leave: a row wider than the
                    // panel stretches the whole conversation
                    Layout.maximumWidth: Math.max(1, Math.floor(content.width - bubbleRow.gutter - bubbleRow.metaIn - Style.space(8) * 3
                      - Math.ceil(refusedAgain.implicitWidth) - Math.ceil(refusedClose.implicitWidth)))
                    text: refusedRow.refused ? "⚠ " + MessageQueue.refusal(refusedRow.refused) + " · " + refusedRow.refused.reason : ""
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                    color: Qt.tint(root.urgent, Qt.alpha(root.foreground, 0.22))
                    font.family: root.fontFamily
                    font.pixelSize: root.fontBodySmall
                    font.bold: true
                  }
                  LinkText {
                    id: refusedAgain
                    objectName: "blipRefusedAgain"
                    visible: !!refusedRow.refused && refusedRow.refused.final !== true
                    text: "Try again"
                    onPressed: hostWidget.retryAct(refusedRow.refused.id)
                  }
                  LinkText {
                    id: refusedClose
                    objectName: "blipRefusedClose"
                    text: "✕"
                    Layout.rightMargin: bubbleRow.mine ? bubbleRow.metaIn : 0
                    Accessible.name: "Dismiss"
                    onPressed: hostWidget.dismissAct(refusedRow.refused.id)
                  }
                  Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
                }

                // timestamp under the last bubble of a run, same spacer trick;
                // carries the "Edited" and "sent with <effect>" tags too, the receipt of
                // the newest sent message, and that one has yet to arrive
                RowLayout {
                  Layout.fillWidth: true
                  transform: Translate { y: root.replyTarget ? -bubbleRow.focusGap : 0 }
                  Layout.topMargin: bubbleRow.tailed && !bubbleRow.tailInside ? Style.space(4) : 0   // clear of the tail
                  visible: String(modelData.time || "") !== "" ||
                           modelData.edited === true || String(modelData.effect || "") !== "" ||
                           modelData.failed === true || modelData.pending === true ||
                           modelData.scheduled === true || bubbleRow.receipt !== "" || bubbleRow.late !== ""
                  spacing: 0
                  Item { Layout.fillWidth: true; visible: bubbleRow.mine }
                  Text {
                    id: metaText
                    objectName: "blipBubbleMeta"
                    Layout.rightMargin: bubbleRow.mine && !receiptText.visible && !retryText.visible ? bubbleRow.metaIn : 0
                    Layout.leftMargin: bubbleRow.mine ? 0 : bubbleRow.gutter + bubbleRow.metaIn
                    // beside a receipt the two share the column and no more: a row
                    // wider than the panel stretches the whole conversation (CLAUDE.md).
                    // Whole pixels, because the layout rounds each of the two up.
                    Layout.maximumWidth: Math.max(1, receiptText.visible
                      ? Math.floor(content.width - bubbleRow.metaIn - Math.ceil(Math.min(receiptText.implicitWidth, content.width * 0.78)))
                      : retryText.visible
                      ? Math.floor(Math.min(content.width * 0.78, content.width - Style.space(6) - bubbleRow.metaIn - Math.ceil(retryText.implicitWidth)))
                      : Math.floor(Math.min(content.width * 0.78, content.width - (bubbleRow.mine ? 0 : bubbleRow.gutter) - bubbleRow.metaIn)))
                    wrapMode: Text.Wrap
                    text: [modelData.failed === true ? (modelData.failureReason === SendState.UNCONFIRMED ? "⚠ Delivery unconfirmed" : "⚠ Not Delivered") : "",
                           modelData.failed === true ? String(modelData.failureReason || "")
                             : modelData.pending === true ? "Sending…"
                             : modelData.scheduled === true ? "Scheduled for " + String(modelData.scheduledFor || "")
                             : String(modelData.time || ""),
                           bubbleRow.late,
                           modelData.edited === true ? "Edited" : "",
                           String(modelData.effect || "") !== "" ? "sent with " + modelData.effect : ""]
                          .filter(function(s) { return s !== "" }).join(" · ")
                    textFormat: Text.PlainText
                    // a failed send is the one thing here that must not be dim
                    color: modelData.failed === true ? Qt.tint(root.urgent, Qt.alpha(root.foreground, 0.22)) : root.dim
                    font.bold: modelData.failed === true || bubbleRow.late !== ""
                    font.family: root.fontFamily
                    font.pixelSize: modelData.failed === true ? root.fontBodySmall : root.fontCaption
                    bottomPadding: Style.space(4)
                  }
                  Text {
                    id: retryText
                    objectName: "blipRetry"
                    readonly property string asText: bubbleRow.late !== "" ? root.asText(modelData) : ""
                    function press() { if (asText !== "") root.sendAsText(modelData); else root.retryFailedBubble(modelData) }
                    visible: asText !== "" || modelData.failed === true && !receiptText.visible && root.online && root.isLiveSendable(root.active)
                             && SendState.retryCandidate(modelData, String(root.active.chat), root.bubbles, root.pendingSends)
                    Layout.leftMargin: Style.space(6)
                    Layout.rightMargin: bubbleRow.mine ? bubbleRow.metaIn : 0
                    text: asText === "" ? "Try again" : content.width < Style.space(280) ? asText.replace(" Message", "") : asText
                    textFormat: Text.PlainText
                    color: root.accent
                    font.family: root.fontFamily
                    font.pixelSize: asText === "" ? root.fontBodySmall : root.fontCaption     // no higher than the time beside it
                    font.bold: true
                    font.underline: true
                    Accessible.role: Accessible.Button
                    Accessible.name: text
                    Accessible.onPressAction: press()
                    bottomPadding: Style.space(4)
                    MouseArea {
                      anchors.fill: parent
                      cursorShape: Qt.PointingHandCursor
                      onClicked: retryText.press()
                    }
                  }
                  // Delivered, then Read, ON this line and never on one of its own. As a
                  // line of its own it was 20 px that came and went: every send stepped
                  // the conversation down when the row landed (the message before gave
                  // its receipt up) and back up at "Delivered". The line is here from
                  // "Sending…" on, so a receipt arriving changes words, not heights.
                  Text {
                    id: receiptText
                    objectName: "blipReceipt"
                    visible: bubbleRow.receipt !== ""
                    Layout.alignment: Qt.AlignBottom
                    Layout.rightMargin: bubbleRow.metaIn
                    Layout.maximumWidth: Math.max(1, content.width * 0.78)
                    text: (metaText.text !== "" ? " · " : "") + bubbleRow.receipt
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: root.fontCaption
                    font.bold: true
                    bottomPadding: Style.space(4)
                  }
                  Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
                }

                RowLayout {
                  Layout.fillWidth: true
                  Layout.leftMargin: bubbleRow.gutter
                  visible: unplacedStickerFlow.stickers.length > 0
                  Item { Layout.fillWidth: true; visible: bubbleRow.mine }
                  Flow {
                    id: unplacedStickerFlow
                    readonly property bool imageSurface: (bubbleRow.modelData.attachments || []).length > 0 && (bubbleRow.modelData.attachments[0].sticker ? !!root.attFiles[String(bubbleRow.modelData.attachments[0].id)] : root.pictureOf(bubbleRow.modelData.attachments[0]) !== "")
                    readonly property var stickers: textBubbleRow.visible || imageSurface ? (bubbleRow.modelData.stickers || []).filter(function(sticker) { return sticker.reaction === true || !sticker.placement || sticker.part !== 0 }) : (bubbleRow.modelData.stickers || [])
                    Layout.preferredWidth: Math.min(content.width * 0.78, stickers.length * Style.space(58))
                    Layout.preferredHeight: childrenRect.height
                    spacing: Style.space(6)
                    Repeater {
                      model: unplacedStickerFlow.stickers
                      delegate: StickerImage {
                        required property var modelData
                        readonly property string attachmentId: String(modelData.attachment.id || "")
                        width: Style.space(52); height: width
                        attachment: modelData.attachment
                        source: root.attFiles[attachmentId] || ""
                        loading: root.stickerLoading(attachmentId)
                        failed: attachmentId === "" || root.attFiles[attachmentId] === ""
                        animated: (root.attMetrics[attachmentId] || {}).animated === true
                        animationUnavailable: (root.attMetrics[attachmentId] || {}).animationUnavailable === true
                        pixelWidth: Number((root.attMetrics[attachmentId] || {}).pixelWidth || 0)
                        pixelHeight: Number((root.attMetrics[attachmentId] || {}).pixelHeight || 0)
                        playing: root.surfaceOpen && bubbleRow.y + height >= flick.contentY && bubbleRow.y <= flick.contentY + flick.height
                        compact: true
                        textColor: root.dim
                        Accessible.description: (animationUnavailable ? "Static preview; animation unavailable. " : "") + "Sticker attached to message part " + String(modelData.part + 1)
                        onTapped: root.activateSticker(modelData.attachment)
                        onContextRequested: root.openAttachmentMenu(bubbleRow.modelData, modelData.attachment)
                      }
                    }
                  }
                  Item { Layout.fillWidth: true; visible: !bubbleRow.mine }
                }
              }
            }

            // Incoming typing indicator bubble ("...") at the bottom of the open thread.
            RowLayout {
              id: typingBubbleRow
              Layout.fillWidth: true
              Layout.leftMargin: root.activeIsGroup ? Style.space(28 + 7) : 0   // under the group's messages
              Layout.topMargin: Style.space(6)
              Layout.bottomMargin: Style.space(2)
              visible: root.inThread && root.activeChatTyping
              spacing: 0
              Rectangle {
                id: typingBubble
                Layout.preferredWidth: typingDotsRow.implicitWidth + Style.space(24)
                Layout.preferredHeight: Style.space(32)
                implicitWidth: typingDotsRow.implicitWidth + Style.space(24)
                implicitHeight: Style.space(32)
                radius: Style.space(16)
                color: root.theirsFill
                Accessible.role: Accessible.StaticText
                Accessible.name: "Typing"
                Row {
                  id: typingDotsRow
                  anchors.centerIn: parent
                  spacing: Style.space(5)
                  Repeater {
                    model: 3
                    Rectangle {
                      width: Style.space(7)
                      height: width
                      radius: width / 2
                      color: root.foreground
                      opacity: 0.35
                      SequentialAnimation on opacity {
                        running: typingBubbleRow.visible && root.surfaceOpen
                        loops: Animation.Infinite
                        PauseAnimation { duration: index * 180 }
                        NumberAnimation { to: 0.92; duration: 360; easing.type: Easing.InOutSine }
                        NumberAnimation { to: 0.35; duration: 360; easing.type: Easing.InOutSine }
                        PauseAnimation { duration: (2 - index) * 180 + 180 }
                      }
                    }
                  }
                }
              }
              Item { Layout.fillWidth: true }
            }

            Text {
              Layout.fillWidth: true
              visible: root.inThread && !root.loading && root.bubbles.length === 0
              text: "No messages loaded for this thread."
              horizontalAlignment: Text.AlignHCenter
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBody
            }
          }
          // Floating jump-to-latest / new messages pill. `parent: flick`, or it lies at the end of the
          // messages and nobody who is up in them sees it. Not over a thread on show.
          Rectangle {
            id: jumpBottomPill
            objectName: "blipJumpLatestPill"
            parent: flick
            z: 20
            visible: root.inThread && !flick.stick && !replyFocus.active
              && (root.newBelow || flick.contentHeight - flick.height - flick.contentY > Style.space(120))
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.rightMargin: Style.space(12)
            anchors.bottomMargin: Style.space(10)
            width: jumpBottomLabel.implicitWidth + Style.space(18)
            height: jumpBottomLabel.implicitHeight + Style.space(10)
            radius: height / 2
            color: root.newBelow ? root.mineFill : Commons.Color.background
            border.width: root.newBelow ? 0 : 1
            border.color: jumpBottomArea.containsMouse ? root.accent : Qt.alpha(root.foreground, 0.22)
            Accessible.role: Accessible.Button
            Accessible.name: root.newBelow ? "Jump to new messages" : "Jump to latest message"
            Text {
              id: jumpBottomLabel
              anchors.centerIn: parent
              text: root.newBelow ? "↓ New messages" : "↓"
              textFormat: Text.PlainText
              color: root.newBelow ? root.mineText : (jumpBottomArea.containsMouse ? root.foreground : root.dim)
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
              font.bold: root.newBelow
            }
            MouseArea {   // a TapHandler only watches: the picture or link under the button would open as well
              id: jumpBottomArea
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: root.scrollConversation(flick.contentHeight)
            }
            PanelToolTip {
              visible: jumpBottomArea.containsMouse && !root.newBelow
              text: "Jump to latest"
              fontFamily: root.fontFamily
            }
          }
        }
        // ------------------------------------------------------ COMPOSE
        PanelSeparator {
          Layout.fillWidth: true
          visible: root.inThread
          foreground: root.foreground
        }

        // The message a native reply is answering. ✕ or Escape cancels it.
        Rectangle {
          id: replyBanner
          readonly property var target: root.replyTarget
          readonly property var att: target ? target.attachment : null
          readonly property string thumb: root.pictureOf(att)
          Layout.fillWidth: true
          Layout.preferredHeight: Math.max(replyBannerText.implicitHeight, thumb !== "" ? Style.space(28) : 0) + Style.space(12)
          visible: root.inThread && target !== null && root.replyRows.length === 0
          radius: Style.space(12)
          color: Qt.alpha(root.foreground, 0.08)
          clip: true
          Rectangle {
            anchors.left: parent.left
            anchors.top: parent.top
            anchors.bottom: parent.bottom
            width: Style.space(3)
            color: root.accent
          }
          RowLayout {
            anchors.fill: parent
            anchors.leftMargin: Style.space(12)
            anchors.rightMargin: Style.space(6)
            spacing: Style.space(6)
            Image {
              visible: replyBanner.thumb !== ""
              Layout.preferredWidth: Style.space(28)
              Layout.preferredHeight: Style.space(28)
              source: replyBanner.thumb
              fillMode: Image.PreserveAspectCrop
              asynchronous: true
              sourceSize.width: Style.space(56); sourceSize.height: Style.space(56)
            }
            Text {
              id: replyBannerText
              Layout.fillWidth: true
              text: replyBanner.target
                ? "Replying to " + (replyBanner.target.mine ? "yourself" : (replyBanner.target.name || "message")) + ": " + replyBanner.target.text
                : ""
              textFormat: Text.PlainText
              elide: Text.ElideRight
              maximumLineCount: 1
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
            }
            Rectangle {
              Layout.preferredWidth: Style.space(22)
              Layout.preferredHeight: Style.space(22)
              radius: Style.space(11)
              color: replyCancelHover.hovered ? Qt.alpha(root.foreground, 0.14) : "transparent"
              Accessible.role: Accessible.Button
              Accessible.name: "Cancel reply"
              Text {
                anchors.centerIn: parent
                text: "✕"
                textFormat: Text.PlainText
                color: replyCancelHover.hovered ? root.foreground : root.dim
                font.family: root.fontFamily
                font.pixelSize: root.fontBodySmall
              }
              HoverHandler { id: replyCancelHover; cursorShape: Qt.PointingHandCursor }
              TapHandler { onTapped: { root.replyTarget = null; composeField.forceActiveFocus() } }
            }
          }
        }
        VoiceRecorder {
          id: voiceRecorder
          objectName: "blipVoiceRecorder"
          Layout.fillWidth: true
          script: root.voiceRecordScript
          chat: root.inThread && !root.peeking ? String(root.active.chat) : ""
          unit: Style.space(100) / 100
          textColor: root.foreground
          dimColor: root.dim
          fontFamily: root.fontFamily
          fontSize: root.fontBodySmall
          onRecorded: function(path, label) { root.addAttachment(path, label) }
          onFailed: function(why) { root.note = why }
        }
        // queued attachments — ✕ removes one. ONE CHIP PER ROW, never a
        // RowLayout of N: summed implicit widths stretch the whole column
        // past the panel and take every right-aligned element off-screen
        // with it (CLAUDE.md; the same rule the received chips follow).
        ColumnLayout {
          id: attachList
          Layout.fillWidth: true
          visible: root.inThread && root.attachCount > 0
          spacing: Style.space(4)
          Repeater {
            model: root.attachDrafts
            delegate: RowLayout {
              required property var modelData
              required property int index
              readonly property string draftPath: String(modelData.path || "")
              readonly property bool isImg: /\.(?:png|jpe?g|webp|gif|heic|heif)$/i.test(draftPath)
              readonly property bool isGif: /\.gif$/i.test(draftPath)
              readonly property bool isVoice: root.draftVoice(draftPath) !== ""
              // Blue, a recording read as one already sent. It is grey, as the strip it came from, with its own send button.
              readonly property color ink: isVoice ? root.foreground : root.mineText
              Layout.fillWidth: true
              spacing: 0
              Rectangle {
                clip: true
                Layout.preferredWidth: Math.min(
                  (isImg ? Style.space(42) : isVoice ? Style.space(36) : 0) + Math.ceil(attachChipText.implicitWidth) + Style.space(46) + (draftSend.visible ? Style.space(36) : 0),
                  attachList.width)
                Layout.preferredHeight: Math.max(isImg ? Style.space(42) : isVoice ? Style.space(36) : 0, Math.ceil(attachChipText.implicitHeight) + Style.space(12))
                radius: Style.space(12)
                color: isVoice ? Qt.alpha(root.foreground, 0.08) : Qt.alpha(root.mineFill, 0.9)
                RowLayout {
                  anchors.fill: parent
                  anchors.leftMargin: isImg || isVoice ? Style.space(4) : Style.space(10)
                  anchors.rightMargin: Style.space(6)
                  spacing: Style.space(8)
                  Rectangle {
                    id: draftPlay
                    objectName: "draftPlay"
                    readonly property bool playing: root.audioPlaying && root.playingAudio === draftPath
                    visible: isVoice
                    Layout.preferredWidth: Style.space(28)
                    Layout.preferredHeight: Style.space(28)
                    radius: width / 2
                    color: Qt.alpha(ink, draftPlayHover.hovered ? 0.3 : 0.18)
                    Accessible.role: Accessible.Button
                    Accessible.name: playing ? "Pause the recording" : "Play the recording"
                    Accessible.onPressAction: root.toggleDraftVoice(draftPath)
                    Canvas {
                      anchors.centerIn: parent
                      width: Style.space(12); height: width
                      readonly property color sign: ink
                      readonly property bool bars: draftPlay.playing
                      onSignChanged: requestPaint()
                      onBarsChanged: requestPaint()
                      onPaint: {
                        var c = getContext("2d")
                        c.reset(); c.fillStyle = sign
                        if (bars) { c.fillRect(width * 0.12, 0, width * 0.28, height); c.fillRect(width * 0.6, 0, width * 0.28, height) }
                        else { c.moveTo(width * 0.15, 0); c.lineTo(width, height / 2); c.lineTo(width * 0.15, height); c.closePath(); c.fill() }
                      }
                    }
                    HoverHandler { id: draftPlayHover; cursorShape: Qt.PointingHandCursor }
                    TapHandler { onTapped: root.toggleDraftVoice(draftPath) }
                  }
                  Item {
                    visible: isImg
                    Layout.preferredWidth: Style.space(34)
                    Layout.preferredHeight: Style.space(34)
                    Image {
                      id: stagedThumb
                      anchors.fill: parent
                      visible: false
                      source: isImg && !isGif ? ("file://" + draftPath) : ""
                      asynchronous: true
                      fillMode: Image.PreserveAspectCrop
                      autoTransform: true
                      sourceSize.width: 96; sourceSize.height: 96
                    }
                    AnimatedImage {
                      id: stagedGifThumb
                      anchors.fill: parent
                      visible: false
                      source: isGif ? ("file://" + draftPath) : ""
                      asynchronous: true
                      fillMode: Image.PreserveAspectCrop
                      playing: isGif && root.surfaceOpen && root.inThread
                    }
                    Item {
                      id: stagedThumbMask
                      anchors.fill: parent
                      visible: false
                      layer.enabled: true
                      Rectangle { anchors.fill: parent; radius: Style.space(8) }
                    }
                    MultiEffect {
                      anchors.fill: parent
                      source: isGif ? stagedGifThumb : stagedThumb
                      visible: (isGif ? stagedGifThumb.status : stagedThumb.status) === Image.Ready
                      maskEnabled: true
                      maskSource: stagedThumbMask
                    }
                  }
                  Text {
                    id: attachChipText
                    Layout.fillWidth: true
                    readonly property string label: String(modelData.label || "file")
                    // and it says that it is not sent
                    text: (isImg || isVoice ? "" : "📎 ") + label + (isVoice && root.fileSendChat === "" ? " · Enter to send" : "")
                    textFormat: Text.PlainText
                    elide: Text.ElideMiddle
                    color: ink
                    font.family: root.fontFamily
                    font.pixelSize: root.fontBodySmall
                    HoverHandler { enabled: isVoice; cursorShape: Qt.PointingHandCursor }
                    TapHandler { enabled: isVoice; onTapped: root.toggleDraftVoice(draftPath) }
                  }
                  Rectangle {
                    objectName: "draftRemove"
                    Layout.preferredWidth: Style.space(20)
                    Layout.preferredHeight: Style.space(20)
                    radius: Style.space(10)
                    color: attachRemHover.hovered ? Qt.alpha("#000000", 0.25) : "transparent"
                    Accessible.role: Accessible.Button
                    Accessible.name: "Remove attachment"
                    Text {
                      anchors.centerIn: parent
                      text: "✕"
                      textFormat: Text.PlainText
                      color: ink
                      font.family: root.fontFamily
                      font.pixelSize: root.fontBodySmall
                    }
                    HoverHandler { id: attachRemHover; cursorShape: Qt.PointingHandCursor }
                    TapHandler { onTapped: root.removeAttachment(modelData.path) }
                  }
                  // Sends the draft as Enter does, all of it, so only the last one has it.
                  Rectangle {
                    id: draftSend
                    objectName: "draftSend"
                    visible: isVoice && index === root.attachCount - 1
                    enabled: root.fileSendChat === ""
                    opacity: enabled ? 1 : 0.4
                    Layout.preferredWidth: Style.space(28)
                    Layout.preferredHeight: Style.space(28)
                    radius: width / 2
                    color: draftSendHover.hovered ? Qt.lighter(root.mineFill, 1.15) : root.mineFill
                    Accessible.role: Accessible.Button
                    Accessible.name: "Send"
                    Accessible.onPressAction: root.send()
                    Canvas {
                      anchors.centerIn: parent
                      width: Style.space(12); height: width
                      readonly property color sign: root.mineText
                      onSignChanged: requestPaint()
                      onPaint: {
                        var c = getContext("2d")
                        c.reset(); c.strokeStyle = sign; c.lineWidth = width / 6; c.lineCap = "round"; c.lineJoin = "round"
                        c.moveTo(width / 2, height * 0.92); c.lineTo(width / 2, height * 0.1)
                        c.moveTo(width * 0.14, height * 0.46); c.lineTo(width / 2, height * 0.1); c.lineTo(width * 0.86, height * 0.46)
                        c.stroke()
                      }
                    }
                    HoverHandler { id: draftSendHover; cursorShape: Qt.PointingHandCursor }
                    TapHandler { onTapped: root.send() }
                  }
                }
              }
              Item { Layout.fillWidth: true }
            }
          }
        }

        RowLayout {
          Layout.fillWidth: true
          Layout.maximumWidth: parent.width
          visible: root.inThread
          // Match the popup's bottom inset above the composer as well.
          Layout.topMargin: Math.max(0, Style.spacing.popupPadding - Style.space(8))
          spacing: Style.space(6)

          // The two buttons are circles as tall as a draft of one line, and stay beside its LAST line.
          Button {
            id: attachBtn
            horizontalPadding: 0
            verticalPadding: 0
            radius: height / 2
            background: Qt.alpha(root.foreground, 0.15)
            Layout.preferredWidth: composeSlot.oneLine
            Layout.preferredHeight: composeSlot.oneLine
            Layout.alignment: Qt.AlignBottom
            // Drawn, not typed: the font's own "+" is small and sits off the middle.
            Repeater {
              model: 2
              Rectangle {
                required property int index
                readonly property real reach: 2 * Math.round(attachBtn.height * 0.23)
                readonly property real stroke: 2 * Math.max(1, Math.round(attachBtn.height / 28))
                anchors.centerIn: parent
                width: index === 0 ? reach : stroke
                height: index === 0 ? stroke : reach
                radius: stroke / 2
                color: root.foreground
                opacity: attachBtn.enabled ? 1 : 0.4
              }
            }
            enabled: root.online && root.inThread && root.isSendable(root.active) && !NewConversation.isDraftChat(root.active ? root.active.chat : "")
            Accessible.name: "Attach files"
            tooltipText: "Attach files"
            onClicked: root.openAttachPicker()
          }

          // Width must be assigned by the layout *before* wrap can happen.
          // A bare TextArea's implicitWidth is the unwrapped line, so RowLayout
          // otherwise grows with the text and the caret scrolls sideways.
          Item {
            id: composeSlot
            Layout.fillWidth: true
            Layout.preferredWidth: 0
            Layout.minimumWidth: 0
            Layout.alignment: Qt.AlignBottom
            // a line is tall enough for an emoji, so typing one does not move the draft
            readonly property real line: Math.max(Math.ceil(composeField.font.pixelSize * 1.35), root.fontEmoji)
            // The field with one line in it is as tall as the buttons beside it. It grows to 300 points, and never
            // to more than 43% of the view: both measured in Messages (macOS 27.3). In a small popout, five lines.
            readonly property real oneLine: Math.round(Math.max(Style.space(30), line + Style.space(12)))
            // over and under the text, so that one line of it is in the middle
            readonly property real inset: Math.round((oneLine - composeMetrics.height) / 2)
            readonly property real pad: 2 * inset
            FontMetrics { id: composeMetrics; font: composeField.font }
            readonly property real tallest: Math.max(line * 5 + pad, Math.min(Style.space(300), root.height * 0.43))
            Layout.preferredHeight: Math.round(composeField.contentHeight <= line ? oneLine : Math.min(composeField.contentHeight + pad, tallest))
            clip: true

            // The border belongs to the SLOT, not the field: inside composeFlick
            // the TextArea is as tall as its text, so a background there would
            // scroll away and its rounded bottom edge would be clipped off.
            BorderSurface {
              anchors.fill: parent
              color: Style.controlFill(composeField.activeFocus, composeField.hovered, root.foreground, root.mineFill)
              borderSpec: composeField._composeBorder
              radius: composeSlot.oneLine / 2   // round ends, like the buttons; the same corners on a longer draft
            }

            // A long draft reads back with the wheel (#62). The caret keeps what
            // you type in view; this is for the lines above it. Direct 1:1
            // MouseArea.onWheel like the conversation. NoButton, so clicks and
            // selection still reach the field; a draft that fits passes the
            // wheel on to whatever is behind it.
            MouseArea {
              anchors.fill: parent
              z: 1
              acceptedButtons: Qt.NoButton
              cursorShape: Qt.IBeamCursor   // it lies over the field, and a MouseArea's own is the arrow
              onWheel: function(wheel) {
                var max = Math.max(0, composeFlick.contentHeight - composeFlick.height)
                if (max === 0) { wheel.accepted = false; return }
                var line = Math.ceil(composeField.font.pixelSize * 1.35)
                var d = WheelTravel.wheelTravel(wheel.pixelDelta.y, wheel.angleDelta.y, wheel.phase, line / 120, 1)
                composeFlick.contentY = Math.max(0, Math.min(max, composeFlick.contentY - d))
                wheel.accepted = true
              }
            }

            // A TextArea scrolls to its caret ONLY when it lives in a Flickable.
            // Anchored to fill this clipped slot it did not: past the last line it shows
            // the text was still laid out, just below the visible area, and you
            // typed blind (Fred, 2026-09-07).
            Flickable {
              id: composeFlick
              anchors.fill: parent
              contentWidth: width
              contentHeight: composeField.height
              // Same reason the conversation's Flickable is not interactive: a
              // drag here IS text selection. The caret does the scrolling.
              interactive: false
              boundsBehavior: Flickable.StopAtBounds

              /** Keep the caret inside the viewport, both directions. */
              function showCaret() {
                // not after the selections that set an emoji's size: the caret comes back
                if (composeField.sizing) return
                var c = composeField.cursorRectangle
                var max = Math.max(0, contentHeight - height)
                if (c.y < contentY) contentY = Math.max(0, c.y)
                else if (c.y + c.height > contentY + height)
                  contentY = Math.min(max, c.y + c.height - height)
                else if (contentY > max) contentY = max
              }

              ComposerInput {
                id: composeField
                // (a selected message has the keyboard; the draft having it means none is)
                onActiveFocusChanged: if (activeFocus) { root.commitPeek(); root.clearBubbleCursor() }
                spellingColor: root.urgent
                width: composeFlick.width
                // At least the viewport, so a click in empty space still lands in
                // the field; taller than it once the text outgrows the slot.
                height: Math.max(composeFlick.height, contentHeight + topPadding + bottomPadding)
                background: null
                onCursorRectangleChanged: composeFlick.showCaret()
                onSizingChanged: if (!sizing) composeFlick.showCaret()
                wrapMode: TextEdit.Wrap
                // Every edit is kept under the open conversation, so switching
                // threads does not lose it. A send clears the field and with it
                // the draft; leaving a thread nulls active BEFORE clearing, so the
                // draft stays. Loading a draft in openThread fires this too and
                // writes the same text back, which is harmless.
                onTextChanged: {
                  root.restoredSendId = ""
                  if (root.active && root.hostWidget) Inbox.setDraft(root.hostWidget, String(root.active.chat), text)
                }
                // NEVER disabled: this field is the panel's exclusive keyboard-focus
                // holder, and disabling the focused editor dismisses the whole
                // panel (0.7.2 postmortem; Codex design review #8). readOnly
                // instead; send() is the authoritative online/sendability guard.
                enabled: true
                readOnly: !root.online || !root.isSendable(root.active)
                placeholderText: root.attachCount > 0
                  ? "caption (optional) — Enter sends the file"
                  : root.replyTarget ? "Reply"
                  : typeof root.composePlaceholder === "function" ? root.composePlaceholder()
                  : root.isSendable(root.active) ? "iMessage" : "Read-only — group id unknown"
                color: root.foreground
                placeholderTextColor: root.dim
                selectionColor: Style.selectionFillFor(root.foreground, root.mineFill)
                selectedTextColor: root.foreground
                font.family: root.fontFamily
                font.pixelSize: root.fontBody
                emojiPixelSize: root.fontEmoji
                emojiFirst: root.emojiFirst
                onEmojiTyped: function(emoji) { root.noteEmojiUse(emoji) }
                // its own menu, drawn here like the other two (see ComposerMenu.qml)
                // Under the line when there is room, else over it. The draft is the last thing in
                // the panel, so there is seldom room, and a menu Qt slides up to fit lands on
                // the word it is about.
                onMenuRequested: function(x, top, bottom) {
                  var under = composeField.mapToItem(root, x, bottom)
                  var tall = composerMenu.settledHeight()
                  var over = composeField.mapToItem(root, x, top).y - tall
                  composerMenu.popup(root, under.x, under.y + tall <= root.height || over < 0 ? under.y : over)
                }
                readonly property var _composeBorder: Border.controlSpec(
                  activeFocus ? "focus" : (hovered ? "hover-cursor" : "normal"),
                  root.foreground, root.mineFill)
                leftPadding: Style.spacing.controlPaddingX + Border.left(_composeBorder) + Style.space(4)
                rightPadding: Style.spacing.controlPaddingX + Border.right(_composeBorder) + Style.space(4)
                topPadding: composeSlot.inset
                bottomPadding: composeSlot.inset
                // While a typed `:name` shows its matches, the picker gets
                // first refusal on the draft's keys: the arrows, Tab, Enter
                // (so Enter picks instead of sending) and Esc. Forwarding
                // runs ahead of every handler below, and a closed popup is
                // not visible, so it takes nothing then.
                Keys.forwardTo: [emojiPicker]
                // Esc drops a bubble selection first (back to the bottom), then
                // leaves the thread — the two-step Esc a text selection gets.
                Keys.onEscapePressed: if (root.shareUrl !== "") root.closeShare(); else if (voiceRecorder.active) voiceRecorder.cancel(); else if (root.bubbleCursor >= 0) root.leaveBubbles(); else if (root.replyTarget) root.replyTarget = null; else root.back()
                // Left from the START of the text (or an empty field) hands focus
                // back to the sidebar (split view); anywhere else it moves the
                // caret as usual — the arrows' edge rule. Not while the share
                // sheet is up: a specific-key handler runs before Keys.onPressed
                // and counts as accepted, and there Left is the sheet's.
                Keys.onLeftPressed: function(event) {
                  if (root.splitView && cursorPosition === 0 && root.shareUrl === "") root.navigationFocusRequested()
                  else event.accepted = false
                }
                // Ctrl+V goes through paste.ts: an image on the clipboard becomes
                // a draft chip; text falls through to a manual insert. One process
                // snapshots types AND data — probing then re-reading races.
                // Enter sends (iMessage); Shift+Enter inserts a newline.
                Keys.onPressed: (event) => {
                  if (root.shareKey(event.key)) { event.accepted = true; return }
                  if (event.key === Qt.Key_F && (event.modifiers & Qt.ControlModifier)) {
                    event.accepted = true
                    root.startThreadSearch()
                    return
                  }
                  if (event.key === Qt.Key_G && (event.modifiers & Qt.ControlModifier)) {
                    event.accepted = true
                    if (typeof root.openGifPicker === "function") root.openGifPicker()
                    return
                  }
                  if (event.key === Qt.Key_M && event.modifiers === Qt.ControlModifier && root.voiceOn) {
                    event.accepted = true
                    if (!event.isAutoRepeat) root.toggleRecording()
                    return
                  }
                  if (event.matches(StandardKey.Paste)) {
                    event.accepted = true
                    root.startPaste()
                    return
                  }
                  // Up with nowhere left to go in the draft: on to the messages above it.
                  // Not a held key, which only meant to reach the start of the text.
                  if (event.key === Qt.Key_Up && !(event.modifiers & ~Qt.KeypadModifier) && !event.isAutoRepeat
                      && cursorPosition === 0 && selectedText === "" && root.bubbles.length > 0) {
                    event.accepted = true
                    root.enterBubbles()
                    return
                  }
                  // Every other editing key belongs to the draft, including at its boundaries.
                  if (event.key === Qt.Key_Up || event.key === Qt.Key_Down
                      || event.key === Qt.Key_Home || event.key === Qt.Key_End) {
                    event.accepted = composeField.moveAtBoundary(event.key, event.modifiers)
                    return
                  }
                  // PgUp/PgDn work with a draft in the field (they move no caret):
                  // a screen at a time, or one bubble at a time with Shift held.
                  if (event.key === Qt.Key_PageUp || event.key === Qt.Key_PageDown) {
                    event.accepted = true
                    var dir = event.key === Qt.Key_PageUp ? -1 : 1
                    if (event.modifiers & Qt.ShiftModifier) root.moveBubbleCursor(dir)
                    else root.pageBubbles(dir)
                    root.takeHistoryKeys()
                    return
                  }
                  if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter)
                      && !(event.modifiers & Qt.ShiftModifier)) {
                    event.accepted = true
                    // (held: the Enter that came back from the messages must not send the draft)
                    if (!event.isAutoRepeat) root.send()
                  }
                }
              }
            }
          }

          Rectangle {
            id: gifBtn
            Layout.preferredWidth: Math.max(composeSlot.oneLine, Math.ceil(gifBtnLabel.implicitWidth) + Style.space(14))
            Layout.preferredHeight: composeSlot.oneLine
            Layout.alignment: Qt.AlignBottom
            enabled: root.online && root.inThread && root.isSendable(root.active) && !NewConversation.isDraftChat(root.active ? root.active.chat : "")
            opacity: enabled ? 1 : 0.4
            radius: height / 2
            color: Qt.alpha(root.foreground, gifHover.hovered || gifPopup.visible ? 0.24 : 0.15)
            Accessible.role: Accessible.Button
            Accessible.name: "Search GIFs"
            Accessible.onPressAction: root.openGifPicker()
            Text {
              id: gifBtnLabel
              anchors.centerIn: parent
              text: "GIF"
              textFormat: Text.PlainText
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
              font.bold: true
            }
            HoverHandler { id: gifHover; cursorShape: Qt.PointingHandCursor }
            TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.openGifPicker() }
          }

          Rectangle {
            id: voiceBtn
            visible: root.voiceOn
            Layout.preferredWidth: composeSlot.oneLine
            Layout.preferredHeight: composeSlot.oneLine
            Layout.alignment: Qt.AlignBottom
            enabled: root.canRecord
            opacity: enabled ? 1 : 0.4
            radius: height / 2
            color: voiceRecorder.active ? "#ff453a" : Qt.alpha(root.foreground, voiceHover.hovered ? 0.24 : 0.15)
            Accessible.role: Accessible.Button
            Accessible.name: voiceRecorder.active ? "Stop recording" : "Record a voice message"
            Accessible.onPressAction: root.toggleRecording()
            Image {
              anchors.centerIn: parent
              width: 2 * Math.round(voiceBtn.width * 0.27)
              height: width
              source: root.menuIcon("mic")
              sourceSize: Qt.size(width * 4, height * 4)
              smooth: true
              mipmap: true
              layer.enabled: true
              layer.smooth: true
              layer.effect: MultiEffect { colorization: 1; colorizationColor: voiceRecorder.active ? "#ffffff" : root.foreground }
            }
            HoverHandler { id: voiceHover; cursorShape: Qt.PointingHandCursor }
            TapHandler { onTapped: root.toggleRecording() }
          }

          // As Messages draws it: a plain smiley in the circle the + has, always there. Nothing
          // follows it: Enter sends, as on the Mac, and every way to attach a file ends in the draft.
          Rectangle {
            id: emojiBtn
            Layout.preferredWidth: composeSlot.oneLine
            Layout.preferredHeight: composeSlot.oneLine
            Layout.alignment: Qt.AlignBottom
            enabled: root.online && root.inThread && root.isSendable(root.active)
            opacity: enabled ? 1 : 0.4
            radius: height / 2
            color: Qt.alpha(root.foreground, emojiHover.hovered ? 0.24 : 0.15)
            Accessible.role: Accessible.Button
            Accessible.name: "Choose emoji"
            Accessible.onPressAction: root.openEmojiPicker()
            Image {
              anchors.centerIn: parent
              width: 2 * Math.round(emojiBtn.width * 0.27)   // even, as the circle is, so it sits in its middle
              height: width
              source: root.menuIcon("smiley")
              sourceSize: Qt.size(width * 4, height * 4)
              smooth: true
              mipmap: true
              layer.enabled: true
              layer.smooth: true
              layer.effect: MultiEffect { colorization: 1; colorizationColor: root.foreground }
            }
            HoverHandler { id: emojiHover; cursorShape: Qt.PointingHandCursor }
            TapHandler { onTapped: root.openEmojiPicker() }
          }
        }

        // No status row below the composer: what happened floats over the messages (StatusToast). The resize grip overlays
        // the panel corner independently of this layout.
        Text {
          visible: root.macSignedOut
          Layout.fillWidth: true
          text: "⚠ " + root.macSignedOutText
          textFormat: Text.PlainText
          color: root.urgent
          font.family: root.fontFamily
          font.pixelSize: root.fontBodySmall
          wrapMode: Text.WordWrap
        }
      }
    }
  }

  property var messageContext: null
  /** The right-clicked attachment; null for the text and link menus. */
  property var attachmentContext: null
  function openMessageMenu(message, url) {
    messageContext = message
    attachmentContext = null
    messageMenu.linkUrl = url
    messageMenu.keyHints = false
    releaseBubbleKeys()
    messageMenu.popup()
  }
  /** A right-click is not a selection, but its press put the keyboard on the
   *  bubble's text all the same (the text's own handlers make it the target of
   *  every press). Hand it back BEFORE the menu opens: the menu returns the
   *  keyboard to whatever had it, and from a bubble Esc only moves it on to the
   *  draft, so leaving the conversation took a second press. */
  function releaseBubbleKeys() {
    if (bubbleFocused) keysHome()
  }
  /** r, t or Ctrl+E on the selected bubble: the same menu, under the bubble, with the
   *  tapbacks' number keys shown. Closing it hands the keys back to that message. */
  function openMessageMenuAt(message, item) {
    messageContext = message
    attachmentContext = null
    // its one page, as a right-click on it has; several are a choice, which o makes (the share sheet)
    var pages = allUrls(message.text), card = message.link ? String(message.link.url || "") : ""
    messageMenu.linkUrl = card !== "" && pages.length < 2 ? card : pages.length === 1 ? pages[0] : ""
    // and its one picture or file, as a right-click on that has
    var files = message.attachments || []
    if (messageMenu.linkUrl === "" && files.length === 1 && String(files[0].id || "") !== "") attachmentContext = files[0]
    messageMenu.keyHints = true
    // placed under the bubble but parented to the view: a reload rebuilds the
    // bubble's row, and a menu parented to it would close with it
    if (item) {
      var at = item.mapToItem(root, Math.max(0, (item.width - messageMenu.implicitWidth) / 2), item.height)
      messageMenu.popup(root, at.x, at.y)
    } else messageMenu.popup()
  }

  /** Right-click on a picture or file chip: Open / Copy image / Save… (plus
   *  the message's tapback row), the same menu as a text bubble. */
  function openAttachmentMenu(message, att) {
    messageContext = message
    attachmentContext = att
    messageMenu.linkUrl = ""
    messageMenu.keyHints = false
    releaseBubbleKeys()
    messageMenu.popup()
  }

  // ---- outgoing tapbacks: tapbacks=on in bridge.conf, the Mac's imsg-react
  // (#69). The tool decides from chat.db and verifies there. The choice is
  // drawn at once and settled by a thread load; a failure takes it away and says so on the message.
  readonly property bool facetimeOn: hostWidget ? hostWidget.facetime === true : false
  readonly property bool facetimeRunning: hostWidget ? hostWidget.facetimeRunning === true : false
  readonly property string facetimePhase: hostWidget ? String(hostWidget.facetimePhase || "") : ""
  function startOrStopFaceTime() {
    if (!hostWidget) return
    if (root.facetimeRunning) { hostWidget.stopFaceTime(); return }
    if (!root.facetimeOn || !FaceTimeActions.canStartFaceTime(root.active, root.online, root.isLiveSendable(root.active))) return
    var chat = String(root.active.chat)
    var target = root.sendTargetFor(root.active, root.sendServiceFor(chat)).args
    if (root.note.indexOf("facetime: ") === 0) root.note = ""
    if (typeof hostWidget.takeFaceTimeFailure === "function") hostWidget.takeFaceTimeFailure(chat)
    hostWidget.startFaceTime(chat, target)
  }

  readonly property bool tapbacksOn: hostWidget ? hostWidget.tapbacks === true : false
  function sendTapback(message, kind) {
    if (!root.tapbacksOn || !hostWidget || !TapbackActions.canTapback(message, root.activeIsGroup)) return
    var chat = String(root.active.chat), guid = String(message.guid), mine = root.myTapbackOn(message)
    if (!TapbackActions.tapbackRequest(guid, kind, mine)) { root.note = "That reaction is not supported"; return }
    root.holdPlace(root.notePlace(root.bubbles) || root.topPlace())
    hostWidget.act({ kind: "tapback", chat: chat, guid: guid, want: mine === kind ? "" : kind, base: TapbackActions.myTapback(message) })
    // a tapback given is an emoji used (taking one back is not)
    if (mine !== kind) root.noteEmojiUse(TapbackActions.reactionEmoji(kind))
  }
  /** Yours on this message, the one on its way included. */
  function myTapbackOn(message) {
    var act = message && root.active ? MessageQueue.tapbackOn(root.acts, String(root.active.chat), String(message.guid || "")) : null
    return act ? act.want : TapbackActions.myTapback(message)
  }
  function openEmojiPicker() {
    if (typeof gifPopup !== "undefined" && gifPopup.visible) gifPopup.close()
    if (emojiPopup.visible) { emojiPopup.close(); return }
    root.emojiSuggesting = false
    emojiPopup.open()
  }
  function openGifPicker() {
    if (!root.online || !root.inThread || !root.isSendable(root.active) || NewConversation.isDraftChat(root.active ? root.active.chat : "")) return
    if (gifPopup.visible) { gifPopup.close(); return }
    if (emojiPopup.visible) emojiPopup.close()
    gifPopup.open()
  }
  // ---- `:name:` emoji in the draft, as Slack types them. ComposerInput finds
  // the name at the caret and converts an exact `:name:` on its closing colon;
  // from the colon on, the SAME popup as the smiley shows the list (every
  // emoji, the ones used lately first, then the matches as letters follow)
  // while the draft keeps the keyboard.
  /** The popup is showing a typed name's matches, not the full picker. */
  property bool emojiSuggesting: false
  // (the draft drops `shortcode` itself when it loses the keyboard)
  readonly property bool emojiSuggestWanted: root.inThread && composeField.shortcode !== null
  onEmojiSuggestWantedChanged: {
    if (root.emojiSuggestWanted) {
      if (emojiPopup.visible) return
      root.emojiSuggesting = true
      emojiPopup.open()
    } else if (root.emojiSuggesting) emojiPopup.close()
  }
  // ---- the emoji used lately lead the picker and the `:name` matches: the 21
  // most recently picked, the most picked of those first (emoji-recents.ts).
  // The list lives on the host, because this view is rebuilt on every show; a
  // host without one (the demo shell) still gets the order for the session.
  property var emojiRecentsLocal: []
  readonly property bool emojiRecentsShared: !!hostWidget && typeof hostWidget.setEmojiRecents === "function"
  readonly property var emojiRecents: emojiRecentsShared ? hostWidget.emojiRecents : emojiRecentsLocal
  readonly property var emojiFirst: EmojiPicker.frequentEmoji(emojiRecents)
  /** An emoji was used: it went into the draft from the picker, the matches
   *  or a `:name:`, or onto a message as a tapback. */
  function noteEmojiUse(emoji) {
    var next = EmojiPicker.recordEmojiUse(root.emojiRecents, emoji)
    if (root.emojiRecentsShared) hostWidget.setEmojiRecents(next)
    else root.emojiRecentsLocal = next
  }
  function insertComposerEmoji(emoji) {
    // chosen from a typed name's matches: it replaces `:name`
    if (root.emojiSuggesting) {
      if (composeField.applyShortcode(emoji)) root.noteEmojiUse(emoji)
      emojiPopup.close()
      composeField.forceActiveFocus()
      return
    }
    var start = composeField.selectionStart
    var end = composeField.selectionEnd
    var at = start !== end ? start : composeField.cursorPosition
    if (start !== end) composeField.remove(start, end)
    composeField.insert(at, emoji)
    composeField.cursorPosition = at + emoji.length
    root.noteEmojiUse(emoji)
    emojiPopup.close()
    composeField.forceActiveFocus()
  }
  Popup {
    id: emojiPopup
    parent: root
    width: Math.min(Style.space(340), root.width - Style.space(16))
    height: Math.min(emojiPicker.implicitHeight + padding * 2, root.height - Style.space(16))
    // One spot for both ways in, the smiley and a typed `:name`: just above
    // the draft and flush with its left edge, where the text is being
    // written. mapToItem is not a binding, so the sizes it depends on are
    // named, and every opening measures again.
    property int placed: 0
    readonly property point draftCorner: {
      placed; root.width; root.height; composeSlot.width; composeSlot.height
      return composeSlot.mapToItem(root, 0, 0)
    }
    // The order the emoji used lately lead in, as it stood when the popup
    // opened: a pick must not reshuffle the grid while it closes.
    property var first: []
    onAboutToShow: { placed++; first = root.emojiFirst }
    x: Math.max(0, Math.min(draftCorner.x, root.width - width))
    y: Math.max(Style.space(8), draftCorner.y - height - Style.space(8))
    padding: Style.space(8)
    // The full picker takes the keyboard for its search field; suggestions
    // must not, or the name being typed would stop mid-word.
    focus: !root.emojiSuggesting
    // a popup gives the keyboard back to whatever had it last, which may be the category or the grid
    onOpened: if (!root.emojiSuggesting) emojiPicker.focusSearch()
    onClosed: {
      var picker = !root.emojiSuggesting
      // matches closed by a click elsewhere: the same as Esc, the name is
      // left alone. (Closed because the name went away: nothing to do.)
      if (!picker && root.emojiSuggestWanted) composeField.dismissShortcode()
      root.emojiSuggesting = false
      // Only the full picker held the keyboard, so only it hands it back.
      // The matches never took it: forcing it here would also re-enter
      // emojiSuggestWanted when the window itself lost the keyboard.
      if (picker) {
        if (typeof root.keysHome === "function") root.keysHome()
        else if (root.inThread) composeField.forceActiveFocus()
      }
    }
    closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
    background: Rectangle {
      color: appearance.background
      border.color: Qt.alpha(root.foreground, 0.18)
      border.width: 1
      radius: Style.space(16)
    }
    contentItem: ComposerEmojiPicker {
      id: emojiPicker
      font.family: root.fontFamily
      font.pixelSize: root.fontBodySmall
      palette.text: root.foreground
      palette.windowText: root.foreground
      palette.base: appearance.background
      palette.window: appearance.background
      palette.highlight: root.accent
      first: emojiPopup.first
      suggesting: root.emojiSuggesting
      suggestions: composeField.shortcode ? composeField.shortcode.choices : []
      onSuggestionDismissed: composeField.dismissShortcode()
      onEmojiChosen: function(emoji) {
        root.insertComposerEmoji(emoji)
      }
    }
  }
  property int gifSearchSeq: 0
  property int gifDownloadSeq: 0
  property var gifSearchPending: null
  function runGifSearch(tab, query, cursor, provider, append) {
    root.gifSearchSeq += 1
    if (gifSearchProc.running) {
      root.gifSearchPending = { tab: tab, query: query, cursor: cursor, provider: provider, append: append === true }
      return
    }
    gifSearchProc.seq = root.gifSearchSeq
    gifSearchProc.appendMode = append === true
    gifSearchProc.command = ["bun", root.gifSearchScript, "search"]
    gifSearchProc.stdinEnabled = true
    gifSearchProc.running = true
    gifSearchProc.write(JSON.stringify({ tab: tab, query: query, cursor: cursor, provider: provider }))
    gifSearchProc.stdinEnabled = false
  }
  Process {
    id: gifStatusProc
    stdout: StdioCollector {
      onStreamFinished: {
        if (!gifPopup.visible) return
        try { gifPicker.applyStatus(JSON.parse(text.trim())) } catch (e) {}
      }
    }
  }
  Process {
    id: gifSearchProc
    property int seq: 0
    property bool appendMode: false
    stdout: StdioCollector {
      onStreamFinished: {
        if (!gifPopup.visible || gifSearchProc.seq !== root.gifSearchSeq) return
        try { gifPicker.applySearch(JSON.parse(text.trim()), gifSearchProc.appendMode) }
        catch (e) { gifPicker.applySearch({ ok: false, error: "Could not read GIF search output" }, gifSearchProc.appendMode) }
      }
    }
    onExited: {
      if (root.gifSearchPending !== null) {
        var req = root.gifSearchPending
        root.gifSearchPending = null
        if (gifPopup.visible) Qt.callLater(function() { root.runGifSearch(req.tab, req.query, req.cursor, req.provider, req.append) })
      }
    }
  }
  Process {
    id: gifDownloadProc
    property int seq: 0
    stdout: StdioCollector {
      onStreamFinished: {
        if (!gifPopup.visible || gifDownloadProc.seq !== root.gifDownloadSeq) return
        try {
          var d = JSON.parse(text.trim())
          if (gifPicker.applyDownload(d)) {
            root.addAttachment(String(d.path || ""), String(d.label || "animation.gif"))
            gifPopup.close()
            composeField.forceActiveFocus()
          }
        } catch (e) {
          gifPicker.applyDownload({ ok: false, error: "Could not stage GIF" })
        }
      }
    }
  }
  Process {
    id: gifSaveKeyProc
    stdout: StdioCollector {
      onStreamFinished: {
        if (!gifPopup.visible) return
        try { gifPicker.applySaveKey(JSON.parse(text.trim())) }
        catch (e) { gifPicker.applySaveKey({ ok: false, error: "Could not save GIF API key" }) }
      }
    }
  }
  Popup {
    id: gifPopup
    parent: root
    popupType: Popup.Item
    width: Math.min(Style.space(360), root.width - Style.space(16))
    height: Math.min(Style.space(384), root.height - Style.space(16))
    property int placed: 0
    readonly property point draftCorner: {
      placed; root.width; root.height; composeSlot.width; composeSlot.height
      return composeSlot.mapToItem(root, 0, 0)
    }
    onAboutToShow: placed++
    x: Math.max(Style.space(8), Math.min(draftCorner.x, root.width - width - Style.space(8)))
    y: Math.max(Style.space(8), draftCorner.y - height - Style.space(8))
    padding: Style.space(8)
    focus: true
    closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
    onOpened: gifPicker.openFresh()
    onClosed: {
      root.gifSearchSeq += 1
      root.gifDownloadSeq += 1
      root.gifSearchPending = null
      gifPicker.resetTransient()
      if (typeof root.keysHome === "function") root.keysHome()
      else if (root.inThread) composeField.forceActiveFocus()
    }
    background: Rectangle {
      color: appearance.background
      border.color: Qt.alpha(root.foreground, 0.18)
      border.width: 1
      radius: Style.space(16)
    }
    contentItem: GifPicker {
      id: gifPicker
      font.family: root.fontFamily
      font.pixelSize: root.fontBodySmall
      palette.text: root.foreground
      palette.windowText: root.foreground
      palette.base: appearance.background
      palette.window: appearance.background
      palette.highlight: root.accent
      animationsActive: gifPopup.visible && root.surfaceOpen
      onStatusRequested: {
        if (gifStatusProc.running) return
        gifStatusProc.command = ["bun", root.gifSearchScript, "status"]
        gifStatusProc.running = true
      }
      onSearchRequested: function(tab, query, cursor, provider, append) {
        root.runGifSearch(tab, query, cursor, provider, append)
      }
      onDownloadRequested: function(item) {
        if (gifDownloadProc.running) return
        root.gifDownloadSeq += 1
        gifDownloadProc.seq = root.gifDownloadSeq
        gifDownloadProc.command = ["bun", root.gifSearchScript, "download"]
        gifDownloadProc.stdinEnabled = true
        gifDownloadProc.running = true
        gifDownloadProc.write(JSON.stringify({ item: item }))
        gifDownloadProc.stdinEnabled = false
      }
      onSaveKeyRequested: function(provider, key) {
        if (gifSaveKeyProc.running) return
        gifSaveKeyProc.command = ["bun", root.gifSearchScript, "save-key"]
        gifSaveKeyProc.stdinEnabled = true
        gifSaveKeyProc.running = true
        gifSaveKeyProc.write(JSON.stringify({ provider: provider, key: key }))
        gifSaveKeyProc.stdinEnabled = false
      }
      onClosedRequested: gifPopup.close()
    }
  }
  EventCard {
    id: eventCard
    view: root
    script: root.fetchScript.replace(/fetch\.ts$/, "calendar-event.ts")
    onAdded: function(reply) { root.eventAdded(reply) }
  }
  TrackMenu {
    id: trackMenu
    font.family: root.fontFamily
    font.pixelSize: root.fontBodySmall
    palette.window: Commons.Color.background
    palette.windowText: root.foreground
    palette.highlight: root.accent
    palette.highlightedText: "#ffffff"
    onChosen: function(link) { root.openLink(link) }
    onClosed: root.leaveCard()
  }
  TapbackPeople {
    id: tapbackCard
    view: root
    list: flick
    unit: Style.space(100) / 100
    palette.window: Commons.Color.background
  }
  MessageMenu {
    id: messageMenu
    canSeeWho: !!root.messageContext && (root.messageContext.tapbacks || []).length > 0
    onWhoRequested: if (root.messageContext) Qt.callLater(root.showTapbacksOf, root.messageContext)
    canSaveMessage: root.canSaveBubble(root.messageContext)
    messageSaved: !!root.selectedSave && root.selectedSave.starred
    reminderSet: !!root.selectedSave && root.selectedSave.due > 0
    onSaveMessage: function(action) {
      if (root.messageContext) root.saveBubble(root.messageContext, action === "clear" ? "hour" : action)
    }
    objectName: "blipMessageMenu"
    font.family: root.fontFamily
    font.pixelSize: root.fontBodySmall
    palette.window: Commons.Color.background
    palette.base: Commons.Color.background
    palette.text: root.foreground
    palette.windowText: root.foreground
    palette.buttonText: root.foreground
    palette.highlight: root.accent
    palette.highlightedText: "#ffffff"
    canReply: root.canReplyTo(root.messageContext)
    onReplyRequested: if (root.messageContext) root.startReply(root.messageContext)
    canQuote: root.canQuoteBubble(root.messageContext)
    canCopy: root.messageContext !== null && String(root.messageContext.text || "") !== ""
    onQuoteRequested: if (root.messageContext) root.quoteBubble(root.messageContext)
    onCopyRequested: if (root.messageContext) root.copyBubble(root.messageContext)
    canForward: root.online && MessageActions.forwardOf(root.messageContext) !== null
    onForwardRequested: if (root.messageContext) Qt.callLater(root.forwardBubble, root.messageContext)
    onOpenRequested: function(url) { if (EventLinks.isEventLink(url)) root.openEvent(url, root.messageContext); else root.openLink(url) }
    // an address copies as the address, not as the link that opens it
    onCopyLinkRequested: function(url) { root.copyText(TrackLinks.isTrackLink(url) ? TrackLinks.trackOf(url).number : AddressLinks.isMapLink(url) ? AddressLinks.mapQuery(url) : url) }
    onShareRequested: function(url) { root.openShare(url) }
    attachmentRows: root.attachmentContext ? MessageActions.attachmentActions(root.attachmentContext) : null
    onOpenAttachmentRequested: if (root.attachmentContext) root.openAttachment(root.attachmentContext)
    onCopyImageRequested: if (root.attachmentContext) root.copyAttachment(root.attachmentContext)
    onSaveAttachmentRequested: if (root.attachmentContext) root.saveAttachment(root.attachmentContext)
    canAddEvent: root.hasEvent(root.messageContext)
    parcels: root.messageContext ? TrackLinks.trackLinks(root.messageContext.html).length : 0
    onTrackRequested: if (root.messageContext) Qt.callLater(root.trackBubble, root.messageContext)
    onEventRequested: root.openEvent("", root.messageContext)
    tapbacksShown: root.tapbacksOn && TapbackActions.canTapback(root.messageContext, root.activeIsGroup)
    myTapback: root.myTapbackOn(root.messageContext)
    // as it stood when the menu opened: the pick that closes it must not
    // reshuffle the grid on its way out
    onAboutToShow: reactionFirst = root.emojiFirst
    onTapbackRequested: function(kind) { if (root.messageContext) root.sendTapback(root.messageContext, kind) }
    canUnsend: root.canUnsendTo(root.messageContext)
    canEdit: root.canEditTo(root.messageContext)
    onEditRequested: if (root.messageContext) { var b = root.messageContext; Qt.callLater(function() { root.startEdit(b) }) }
    canDelete: root.canDeleteThis(root.messageContext)
    onDeleteRequested: if (root.messageContext) { var gone = root.messageContext; Qt.callLater(function() { root.askDelete(gone) }) }
    onUnsendRequested: if (root.messageContext) root.sendUnsend(root.messageContext)
    asText: root.asText(root.messageContext)
    onTextRequested: if (root.messageContext) root.sendAsText(root.messageContext)
    onClosed: {
      root.messageContext = null
      root.attachmentContext = null
      if (keyHints && !eventCard.visible && !deleteCard.visible) {
        historyKeys.forceActiveFocus()
        Qt.callLater(root.settleHistoryKeys)
      }
    }
  }

  RenameGroup { id: renameCard; view: root }
  DeleteMessage { id: deleteCard; view: root; onConfirmed: guid => root.sendDelete(guid) }
  Connections {
    target: root.hostWidget
    ignoreUnknownSignals: true
    // The title of an open conversation is its own copy of the row.
    function onGroupRenamed(chat, name, problem) {
      if (problem === "" && root.active && String(root.active.chat) === chat)
        root.active = Object.assign({}, root.active, root.hostWidget.renamed(root.active, name))
    }
  }
  ComposerMenu {
    id: composerMenu
    objectName: "blipComposerMenu"
    editor: composeField
    font.family: root.fontFamily
    font.pixelSize: root.fontBodySmall
    palette.window: Commons.Color.background
    palette.base: Commons.Color.background
    palette.text: root.foreground
    palette.windowText: root.foreground
    palette.buttonText: root.foreground
    palette.highlight: root.accent
    palette.highlightedText: "#ffffff"
    onPasteRequested: root.startPaste()
    onCopyRequested: function(text) { root.copyText(text) }
  }

  property var contactContext: null
  function isDmChat(t) {
    var c = t ? String(t.chat || "").replace(/\(filtered\)$/i, "") : ""
    return /^\+?[0-9]{3,15}$/.test(c) || c.indexOf("@") > 0
  }
  /** A conversation the Mac can select by its own id: a direct message, or a group under the id
   *  the group has (either shape), never under a member's handle. Pin, Mark as Unread and Hide
   *  Alerts are Messages' own actions on the SELECTED conversation, so they are offered for
   *  exactly these. They were off for a group until 2026-12-16, when each was run on an iMessage
   *  group and an RCS group and read back from Messages' own records. A sender that is a name has
   *  no link that selects it and stays off. The collector's canPushChat is this rule. */
  function macAddressable(t) {
    var c = t ? String(t.chat || "").replace(/\(filtered\)$/i, "") : ""
    return isDmChat(t) || /^(?:chat[0-9]{1,40}|[a-fA-F0-9]{32})$/.test(c)
  }
  function isGroupThread(t) {
    return t !== null && t !== undefined && root.macAddressable(t) && !root.isDmChat(t)
  }
  /** Messages has Mark as Known for a conversation in Unknown Senders. The row is asked, not `t`:
   *  an open conversation's own copy can be older than the last poll. */
  function canMarkKnown(t) {
    if (!t || !root.macAddressable(t)) return false
    var row = root.allThreads.find(function(r) { return String(r.chat) === String(t.chat) }) || t
    return row.folder === "unknown"
  }
  function markKnown(t) {
    if (!root.canMarkKnown(t) || !root.hostWidget) return
    var chat = String(t.chat)
    root.hostWidget.conversationAct("known", chat)
    // The list goes along with a conversation that is being read, not with one only peeked at:
    // whoever is going through Unknown Senders stays there.
    if (root.isShowing(t) && !root.peeking && root.folder === "unknown") {
      root.folder = ""
      root.cursor = root.indexOfChat(chat)
    }
  }
  function canRename(t) { return root.isGroupThread(t) && root.online && String(t.service || "") === "iMessage" }
  function blipNotificationsAllowed(t) {
    if (!t) return false
    // a group's handle is whoever spoke last, and says nothing about the group
    var ids = [String(t.chat || "")].concat(root.isDmChat(t) ? [String(t.handle || "")] : [])
    function on(list) { return ids.some(function(id) { return id !== "" && list.indexOf(id) >= 0 }) }
    return !on(root.toastDenylist) && (root.toastEveryone || on(root.toastAllowlist))
  }
  /** Who the menu's notifications row is for: a person, and with notify=all any conversation. */
  function toastsOffered(t) { return root.isDmChat(t) || (root.toastEveryone && !!t && String(t.chat || "") !== "") }
  function openContactMenu(t, item) {
    if (!t) return
    root.contactContext = t
    if (root.hostWidget && typeof root.hostWidget.reloadToastAllowlist === "function") root.hostWidget.reloadToastAllowlist()
    if (item) {
      var at = item.mapToItem(root, Math.max(0, item.width - contactMenu.width), item.height)
      contactMenu.popup(root, at.x, at.y)
    } else contactMenu.popup()
  }

  // ---- the title line's menu: everything that is neither the list nor a new message
  readonly property bool toolsOld: !!(hostWidget && hostWidget.bridgeHealth && hostWidget.bridgeHealth.stale)
  readonly property bool healthAsks: !online || toolsOld || (titleState.wantsSync && !titleState.syncFits)
  readonly property int remindersWaiting: (hostWidget && hostWidget.savedRows || []).filter(function(r) { return r.due > 0 && !r.notified }).length
  /** Under its button, right edges together, and never past the left of the view. The button is the
   *  menu's parent and a press on it does not close the menu, so a second click is what closes it.
   *  Opened from the keyboard, its first row is marked. */
  function openMore(byKey) {
    if (moreMenu.visible) { moreMenu.close(); return }
    if (root.railed) {   // no button to hang it from
      moreMenu.popup(root, Style.space(8), Style.space(8))
      if (byKey) moreMenu.currentIndex = moreMenu.offersMark ? 0 : 2
      return
    }
    moreMenu.popup(moreBtn, Math.max(-moreBtn.mapToItem(root, 0, 0).x, moreBtn.width - moreMenu.width),
      moreBtn.height + Style.space(6))
    if (byKey) moreMenu.currentIndex = moreMenu.offersMark ? 0 : 2
  }
  Menu {
    id: moreMenu
    objectName: "blipMoreMenu"
    // Rows that come and go. Their height asks this, never their own `visible`: in a closed menu
    // that is false for every row, and the list lays out once a frame, so the menu would open at
    // the wrong height with its rows in the wrong places.
    readonly property bool offersMark: titleState.wantsMark && !titleState.markFits
    readonly property bool offersBlocked: root.blockedList.length > 0
    readonly property bool offersUnknown: titleState.wantUnknown && !titleState.unknownShown
    readonly property bool offersSpam: titleState.wantSpam
    readonly property bool offersMessages: titleState.wantBack && !titleState.backShown
    readonly property bool offersDrafts: root.draftCount > 0 && !root.newMode && !root.draftsOnly
    readonly property bool offersFolders: offersDrafts || offersUnknown || offersSpam || offersMessages
    onAboutToShow: contentItem.forceLayout()
    // the health row's note is drawn over the row, so the row's own width does not count it, and a row that is
    // no MenuItem is not counted at all
    width: Math.min(root.width, Math.max(Style.space(210), implicitWidth, avatarSizeRow.implicitWidth + 2 * padding,
      healthRow.contentItem.implicitWidth + healthRow.leftPadding + healthNote.implicitWidth + Style.space(44)))
    padding: 6
    closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutsideParent
    popupType: Popup.Item
    font.family: root.fontFamily
    font.pixelSize: root.fontBodySmall
    palette.window: Commons.Color.background
    palette.base: Commons.Color.background
    palette.text: root.foreground
    palette.windowText: root.foreground
    palette.buttonText: root.foreground
    palette.highlight: root.accent
    palette.highlightedText: "#ffffff"
    background: Rectangle {
      color: moreMenu.palette.window
      border.color: Qt.alpha(moreMenu.palette.windowText, 0.25)
      radius: 7
      // A click on the menu ends here. One on Photo size's buttons, or between the rows, went on to
      // the conversation behind as well, and opening that closed the menu.
      TapHandler { acceptedButtons: Qt.AllButtons; gesturePolicy: TapHandler.ReleaseWithinBounds }
    }
    MenuItem {
      visible: moreMenu.offersMark
      activeFocusOnTab: moreMenu.offersMark   // the arrows stop on a hidden row otherwise
      height: moreMenu.offersMark ? implicitHeight : 0
      text: "Mark all as read"
      icon.source: root.menuIcon("read-all"); icon.color: root.foreground
      onTriggered: root.markAllRead()
    }
    MenuSeparator { visible: moreMenu.offersMark; height: moreMenu.offersMark ? implicitHeight : 0 }
    MenuItem {
      text: "Saved messages"
      icon.source: root.menuIcon("bookmark"); icon.color: root.foreground
      onTriggered: root.showInbox("Saved", "")
    }
    MenuItem {
      text: "Reminders" + (root.remindersWaiting > 0 ? " (" + root.remindersWaiting + ")" : "")
      icon.source: root.menuIcon("reminder"); icon.color: root.foreground
      onTriggered: root.showInbox("Reminders", "")
    }
    MenuItem {
      visible: moreMenu.offersBlocked
      activeFocusOnTab: moreMenu.offersBlocked   // the arrows stop on a hidden row otherwise
      height: moreMenu.offersBlocked ? implicitHeight : 0
      text: "Blocked senders (" + root.blockedList.length + ")"
      icon.source: root.menuIcon("block"); icon.color: root.foreground
      onTriggered: { root.blockedDrawerOpen = true; Qt.callLater(function() { blockedDrawerCard.forceActiveFocus() }) }
    }
    MenuSeparator {}
    MenuItem {
      id: healthRow
      text: "Mac connection"
      icon.source: root.menuIcon("health"); icon.color: root.foreground
      onTriggered: root.showInbox("Mac connection", "")
      Text {
        id: healthNote
        anchors.right: parent.right
        anchors.rightMargin: Style.space(10)
        anchors.verticalCenter: parent.verticalCenter
        text: !root.online ? "offline" : root.toolsOld ? "update Mac tools"
          : titleState.wantsSync && !titleState.syncFits ? root.readSync.pending + (root.readSync.pending === 1 ? " read" : " reads") + " waiting" : root.version
        textFormat: Text.PlainText
        color: healthRow.highlighted ? "#ffffff" : root.healthAsks ? root.accent : root.dim
        font.family: root.fontFamily
        font.pixelSize: root.fontCaption
      }
    }
    MenuItem {
      objectName: "blipSettingsRow"
      text: "Settings"
      icon.source: root.menuIcon("gear"); icon.color: root.foreground
      onTriggered: root.showSettings()
    }
    MenuItem {
      text: "Keyboard shortcuts"
      icon.source: root.menuIcon("keyboard"); icon.color: root.foreground
      onTriggered: root.showShortcuts()
      Text {
        anchors.right: parent.right
        anchors.rightMargin: Style.space(10)
        anchors.verticalCenter: parent.verticalCenter
        text: "?"
        textFormat: Text.PlainText
        color: parent.highlighted ? "#ffffff" : root.dim
        font.family: root.fontFamily
        font.pixelSize: root.fontBodySmall
      }
    }
    MenuSeparator { visible: moreMenu.offersFolders; height: moreMenu.offersFolders ? implicitHeight : 0 }
    MenuItem {
      objectName: "blipDraftsFilter"
      visible: moreMenu.offersDrafts
      activeFocusOnTab: activeFocus || moreMenu.offersDrafts
      height: moreMenu.offersDrafts ? implicitHeight : 0
      text: "Drafts (" + root.draftCount + ")"
      icon.source: root.menuIcon("rename"); icon.color: root.foreground
      onTriggered: {
        if (root.searching) root.exitSearch()
        root.draftsOnly = true
      }
    }
    MenuItem {
      objectName: "blipUnknownFolder"
      visible: moreMenu.offersUnknown
      activeFocusOnTab: moreMenu.offersUnknown
      height: moreMenu.offersUnknown ? implicitHeight : 0
      text: "Unknown senders (" + root.unknownCount + ")"
      icon.source: root.menuIcon("stranger"); icon.color: root.foreground
      onTriggered: root.folder = "unknown"
    }
    MenuItem {
      objectName: "blipSpamFolder"
      visible: moreMenu.offersSpam
      activeFocusOnTab: moreMenu.offersSpam
      height: moreMenu.offersSpam ? implicitHeight : 0
      text: "Spam (" + root.spamCount + ")"
      icon.source: root.menuIcon("spam"); icon.color: root.foreground
      onTriggered: root.folder = "spam"
    }
    MenuItem {
      objectName: "blipMessagesFolder"
      visible: moreMenu.offersMessages
      activeFocusOnTab: moreMenu.offersMessages
      height: moreMenu.offersMessages ? implicitHeight : 0
      text: "Back to messages"
      icon.source: root.menuIcon("messages"); icon.color: root.foreground
      onTriggered: root.folder = ""
    }
    MenuSeparator {}
    Item {
      id: avatarSizeRow
      objectName: "blipAvatarSizeRow"
      implicitWidth: Math.max(Style.space(200), avatarSizeLayout.implicitWidth + Style.space(20))
      implicitHeight: Style.space(32)
      RowLayout {
        id: avatarSizeLayout
        anchors.fill: parent
        anchors.leftMargin: Style.space(10)
        anchors.rightMargin: Style.space(10)
        spacing: Style.space(6)
        Text {
          objectName: "blipAvatarSizeLabel"
          text: "Contact photo size"
          elide: Text.ElideRight
          textFormat: Text.PlainText
          color: root.foreground
          font.family: root.fontFamily
          font.pixelSize: root.fontBodySmall
          Layout.fillWidth: true
        }
        Rectangle {
          id: avatarSmallerBtn
          objectName: "blipAvatarSmaller"
          implicitWidth: Style.space(24); implicitHeight: Style.space(22)
          radius: Style.space(5)
          readonly property bool enabledBtn: root.avatarSize > 32
          color: enabledBtn && smallerHover.hovered ? Qt.alpha(root.foreground, 0.16) : Qt.alpha(root.foreground, 0.08)
          opacity: enabledBtn ? 1.0 : 0.4
          Text {
            anchors.centerIn: parent
            text: "-"
            textFormat: Text.PlainText
            color: root.foreground
            font.family: root.fontFamily
            font.pixelSize: root.fontBodySmall
            font.bold: true
          }
          HoverHandler { id: smallerHover; cursorShape: parent.enabledBtn ? Qt.PointingHandCursor : Qt.ArrowCursor }
          TapHandler { onTapped: if (parent.enabledBtn) root.stepAvatarSize(-4) }
        }
        Text {
          id: avatarSizeValue
          objectName: "blipAvatarSizeValue"
          text: root.avatarSize + "px"
          textFormat: Text.PlainText
          color: valueHover.hovered ? root.accent : root.dim
          font.family: root.fontFamily
          font.pixelSize: root.fontCaption
          Layout.minimumWidth: Style.space(32)
          horizontalAlignment: Text.AlignHCenter
          HoverHandler { id: valueHover; cursorShape: Qt.PointingHandCursor }
          TapHandler { onTapped: root.setAvatarSize(56) }
          PanelToolTip { visible: valueHover.hovered; text: "Reset contact photo size (56px)"; fontFamily: root.fontFamily }
        }
        Rectangle {
          id: avatarLargerBtn
          objectName: "blipAvatarLarger"
          implicitWidth: Style.space(24); implicitHeight: Style.space(22)
          radius: Style.space(5)
          readonly property bool enabledBtn: root.avatarSize < 88
          color: enabledBtn && largerHover.hovered ? Qt.alpha(root.foreground, 0.16) : Qt.alpha(root.foreground, 0.08)
          opacity: enabledBtn ? 1.0 : 0.4
          Text {
            anchors.centerIn: parent
            text: "+"
            textFormat: Text.PlainText
            color: root.foreground
            font.family: root.fontFamily
            font.pixelSize: root.fontBodySmall
            font.bold: true
          }
          HoverHandler { id: largerHover; cursorShape: parent.enabledBtn ? Qt.PointingHandCursor : Qt.ArrowCursor }
          TapHandler { onTapped: if (parent.enabledBtn) root.stepAvatarSize(4) }
        }
      }
    }
  }
  function menuIcon(name) { return Qt.resolvedUrl("icons/" + name + ".svg") }
  Menu {
    id: contactMenu
    objectName: "blipContactMenu"
    width: Math.max(260, implicitWidth)
    padding: 6
    popupType: Popup.Item
    onOpened: if (contactMenu.contentItem && !contactMenu.contentItem.activeFocus) contactMenu.contentItem.forceActiveFocus()
    contentItem: ListView {
      implicitHeight: contentHeight
      model: contactMenu.contentModel
      interactive: Window.window ? contentHeight + contactMenu.topPadding + contactMenu.bottomPadding > contactMenu.height : false
      clip: true
      currentIndex: contactMenu.currentIndex
      focus: true
      Keys.priority: Keys.BeforeItem
      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Alt || event.key === Qt.Key_AltGr) {
          event.accepted = true
          return
        }
      }
      ScrollIndicator.vertical: ScrollIndicator {}
    }
    font.family: root.fontFamily
    font.pixelSize: root.fontBodySmall
    palette.window: Commons.Color.background
    palette.base: Commons.Color.background
    palette.text: root.foreground
    palette.windowText: root.foreground
    palette.buttonText: root.foreground
    palette.highlight: root.accent
    palette.highlightedText: "#ffffff"
    background: Rectangle {
      color: contactMenu.palette.window
      border.color: Qt.alpha(contactMenu.palette.windowText, 0.25)
      radius: 7
    }
    // A row that is not offered is drawn so: dimmed, icon and all. The palette
    // above gives every row the theme's text colour, the disabled ones too, so
    // the style's own grey is gone, and a group's Pin, Mark as Unread and Hide
    // Alerts, off at the time, looked live while the highlight stayed off them
    // and a click did nothing ("this menu seems to freeze the mouse", Jon,
    // 2026-12-16). A group has those three now (macAddressable); a sender that
    // is a name does not, and is what still draws them so.
    MenuItem {
      text: "Review contact"
      icon.source: root.menuIcon("contact")
      icon.color: root.foreground
      onTriggered: if (root.contactContext) contactReview.review(root.contactContext)
    }
    MenuItem {
      text: root.contactContext && root.contactContext.pinned ? "Unpin" : "Pin"
      icon.source: root.menuIcon("pin")
      icon.color: root.foreground
      enabled: root.macAddressable(root.contactContext)
      opacity: enabled ? 1 : 0.4
      onTriggered: {
        var t = root.contactContext
        if (t && root.hostWidget) root.hostWidget.conversationAct(t.pinned ? "unpin" : "pin", t.chat)
      }
    }
    MenuItem {
      // Off, not hidden, for a group Messages keeps no name for: it offers one for iMessage
      // groups only (27.3; an RCS group's Edit menu has the background and nothing else).
      objectName: "blipRenameGroup"
      visible: root.isGroupThread(root.contactContext)
      height: root.isGroupThread(root.contactContext) ? implicitHeight : 0
      text: "Rename group…"
      icon.source: root.menuIcon("rename")
      icon.color: root.foreground
      enabled: visible && root.canRename(root.contactContext)
      opacity: enabled ? 1 : 0.4
      onTriggered: renameCard.show(root.contactContext)
    }
    MenuSeparator {}
    MenuItem {
      visible: !(root.contactContext && Number(root.contactContext.unread || 0) > 0)
      height: visible ? implicitHeight : 0
      text: "Mark as unread"
      icon.source: root.menuIcon("unread")
      icon.color: "transparent"
      enabled: root.macAddressable(root.contactContext)
      opacity: enabled ? 1 : 0.4
      onTriggered: if (root.contactContext) root.markUnread(root.contactContext)
    }
    MenuItem {
      visible: root.contactContext && Number(root.contactContext.unread || 0) > 0
      height: visible ? implicitHeight : 0
      text: "Mark as read"
      icon.source: root.menuIcon("read")
      icon.color: root.foreground
      onTriggered: if (root.contactContext) root.markContextRead(root.contactContext)
    }
    MenuItem {
      text: root.contactContext && root.contactContext.muted ? "Show alerts" : "Hide alerts"
      icon.source: root.menuIcon("moon")
      icon.color: root.foreground
      enabled: root.macAddressable(root.contactContext)
      opacity: enabled ? 1 : 0.4
      onTriggered: {
        var t = root.contactContext
        if (t && root.hostWidget) root.hostWidget.conversationAct(t.muted ? "unmute" : "mute", t.chat)
      }
    }
    MenuItem {
      objectName: "blipMarkKnown"
      visible: root.canMarkKnown(root.contactContext)
      height: root.canMarkKnown(root.contactContext) ? implicitHeight : 0
      text: "Mark as known"
      icon.source: root.menuIcon("person")
      icon.color: root.foreground
      enabled: visible && root.online
      opacity: enabled ? 1 : 0.4
      onTriggered: root.markKnown(root.contactContext)
    }
    MenuSeparator {
      visible: root.toastsOffered(root.contactContext)
      height: visible ? implicitHeight : 0
    }
    MenuItem {
      objectName: "blipToastNotifications"
      visible: root.toastsOffered(root.contactContext)
      height: visible ? implicitHeight : 0
      enabled: visible && root.toastAllowlistReady
      opacity: enabled ? 1 : 0.4
      icon.source: root.menuIcon("bell")
      icon.color: root.foreground
      text: !root.toastAllowlistLoaded
        ? (root.toastAllowlistBusy ? "Loading Blip notifications…" : "Blip notifications unavailable")
        : (root.blipNotificationsAllowed(root.contactContext) ? "Silence Blip notifications" : "Allow Blip notifications")
          + (root.toastAllowlistBusy
            ? (root.hostWidget.toastAllowlistAction === "set" ? " (Saving…)" : " (Loading…)") : "")
      onTriggered: {
        var t = root.contactContext
        if (!root.toastsOffered(t) || !root.toastAllowlistReady || !root.hostWidget) return
        root.hostWidget.setToastAllowed(String(t.chat), String(t.handle || ""), !root.blipNotificationsAllowed(t))
      }
    }
    MenuSeparator {
      visible: root.isDmChat(root.contactContext)
      height: visible ? implicitHeight : 0
    }
    MenuItem {
      objectName: "blipBlockSender"
      visible: root.isDmChat(root.contactContext)
      height: visible ? implicitHeight : 0
      enabled: visible && !root.blocklistBusy
      opacity: enabled ? 1 : 0.4
      text: "Block…"
      icon.source: root.menuIcon("block")
      icon.color: root.foreground
      onTriggered: {
        var t = root.contactContext
        if (t && root.isDmChat(t)) root.requestBlock(t)
      }
    }
  }
  ContactReview {
    id: contactReview
    objectName: "blipContactReview"
    anchors.fill: parent
    threads: root.allThreads
    foreground: root.foreground
    accent: root.accent
    fontFamily: root.fontFamily
    fontSize: root.fontBody
    onClosed: root.focusDefault()
    onCopyRequested: function(text) { root.copyText(text) }
    onContactSaved: if (root.hostWidget) root.hostWidget.refresh(true)
  }

  // Behind the saved messages, reminders, gallery, health and a group's rename: this card (or
  // window) dimmed, edge to edge, and nothing outside it.
  Rectangle {
    id: inboxScrim
    objectName: "blipInboxScrim"
    anchors.fill: parent
    anchors.margins: -root.cardInset
    visible: root.historyOpen || renameCard.visible || deleteCard.visible || eventCard.visible
    z: 700
    radius: root.cardRadius
    color: Qt.rgba(0, 0, 0, 0.5)
  }

  // Above the contact review and the other subviews too, where something can be copied. Only fixed
  // status text is shown; copied contents never enter it.
  readonly property real toastRoom: Math.max(0, (inThread ? flick.width : width) - Style.space(24))
  StatusToast {
    view: root
    message: root.copyFeedback !== "" ? root.copyFeedback : root.note
    bad: root.copyFeedback !== "" ? root.copyFeedback !== "Copied to clipboard" : !root.noteCalm(root.note)
    // the conversation's lower edge, whatever is under it: the draft, its files, what it replies to
    spot: {
      var follow = [root.width, root.height, root.inThread, flick.x, flick.y, flick.width, flick.height]
      return root.inThread ? flick.mapToItem(root, flick.width / 2, flick.height) : Qt.point(root.width / 2, root.height)
    }
    onDismissed: { root.copyFeedback = ""; root.note = "" }
  }

    // drag a file from a file manager onto the open conversation → draft chip
    DropArea {
      id: fileDropArea
      anchors.fill: parent
      enabled: root.inThread
      keys: ["text/uri-list"]
      onDropped: (drop) => {
        if (!drop.hasUrls || drop.urls.length === 0) return
        // EVERY dropped file, not just urls[0]: dropping five photos used to
        // attach one and discard four without saying so.
        var paths = []
        for (var i = 0; i < drop.urls.length; i++) {
          var u = String(drop.urls[i])
          if (u.indexOf("file://") !== 0) continue
          paths.push(decodeURIComponent(u.replace(/^file:\/\//, "")))
        }
        if (paths.length === 0) return
        root.addAttachments(paths)
        drop.accept()
      }
    }
    Rectangle {
      visible: fileDropArea.containsDrag && root.inThread
      anchors.fill: parent
      anchors.margins: Style.space(8)
      z: 450
      radius: Style.space(14)
      color: Qt.alpha(root.accent, 0.14)
      border.width: 2
      border.color: root.accent
      Text {
        anchors.centerIn: parent
        text: "Drop files to attach"
        textFormat: Text.PlainText
        color: root.foreground
        font.family: root.fontFamily
        font.pixelSize: root.fontTitle
        font.bold: true
      }
    }

  // ---------------------------------------------------- block confirm sheet
  Item {
    id: blockConfirmSheet
    objectName: "blipBlockConfirmSheet"
    anchors.fill: parent
    visible: root.blockConfirmTarget !== null
    z: 600
    Rectangle {
      anchors.fill: parent
      anchors.margins: -root.cardInset
      radius: root.cardRadius
      color: Qt.rgba(0, 0, 0, 0.5)
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.closeBlockConfirm() }
    }
    Rectangle {
      id: blockConfirmCard
      anchors.centerIn: parent
      width: Math.min(parent.width - Style.space(28), Style.space(332))
      height: blockConfirmCol.implicitHeight + Style.space(28)
      radius: Style.cornerRadius
      color: Commons.Color.background
      border.color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.22)
      border.width: 1
      focus: blockConfirmSheet.visible
      Keys.onEscapePressed: root.closeBlockConfirm()
      Keys.onReturnPressed: root.confirmBlock()
      Keys.onEnterPressed: root.confirmBlock()
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds }
      ColumnLayout {
        id: blockConfirmCol
        anchors.left: parent.left; anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        anchors.leftMargin: Style.space(16); anchors.rightMargin: Style.space(16)
        spacing: Style.space(10)
        Text {
          Layout.fillWidth: true
          text: {
            var t = root.blockConfirmTarget
            if (!t) return ""
            var label = String(t.name || t.handle || t.chat || "").replace(/\(filtered\)$/i, "")
            return "Block " + label + "?"
          }
          textFormat: Text.PlainText
          color: root.foreground
          font.family: root.fontFamily
          font.pixelSize: root.fontTitle
          font.weight: Font.DemiBold
          wrapMode: Text.Wrap
        }
        Text {
          Layout.fillWidth: true
          text: {
            var t = root.blockConfirmTarget
            if (!t) return ""
            var handle = String(t.handle || t.chat || "").replace(/\(filtered\)$/i, "")
            return "Hides this conversation in Blip and blocks " + handle + " in Apple Messages."
          }
          textFormat: Text.PlainText
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: root.fontBodySmall
          wrapMode: Text.Wrap
        }
        RowLayout {
          Layout.fillWidth: true
          Layout.topMargin: Style.space(4)
          spacing: Style.space(8)
          Item { Layout.fillWidth: true }
          Rectangle {
            objectName: "blipBlockCancelBtn"
            Layout.preferredWidth: cancelLabel.implicitWidth + Style.space(24)
            Layout.preferredHeight: Style.space(32)
            radius: Style.cornerRadius
            color: cancelHover.hovered ? Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12) : "transparent"
            border.width: 1
            border.color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.24)
            Text {
              id: cancelLabel
              anchors.centerIn: parent
              text: "Cancel"
              textFormat: Text.PlainText
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
            }
            HoverHandler { id: cancelHover; cursorShape: Qt.PointingHandCursor }
            TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.closeBlockConfirm() }
          }
          Rectangle {
            objectName: "blipBlockConfirmBtn"
            Layout.preferredWidth: confirmLabel.implicitWidth + Style.space(24)
            Layout.preferredHeight: Style.space(32)
            radius: Style.cornerRadius
            opacity: root.blocklistBusy ? 0.5 : 1
            color: confirmHover.hovered && !root.blocklistBusy ? Qt.lighter(root.urgent, 1.12) : root.urgent
            Text {
              id: confirmLabel
              anchors.centerIn: parent
              text: "Block"
              textFormat: Text.PlainText
              color: "#ffffff"
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
              font.weight: Font.DemiBold
            }
            HoverHandler { id: confirmHover; cursorShape: root.blocklistBusy ? Qt.ArrowCursor : Qt.PointingHandCursor }
            TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; enabled: !root.blocklistBusy; onTapped: root.confirmBlock() }
          }
        }
      }
    }
  }

  // ---------------------------------------------------- blocked list sheet
  Item {
    id: blockedDrawerSheet
    objectName: "blipBlockedDrawerSheet"
    anchors.fill: parent
    visible: root.blockedDrawerOpen
    z: 590
    Rectangle {
      anchors.fill: parent
      anchors.margins: -root.cardInset
      radius: root.cardRadius
      color: Qt.rgba(0, 0, 0, 0.5)
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.closeBlockedDrawer() }
    }
    Rectangle {
      id: blockedDrawerCard
      anchors.centerIn: parent
      width: Math.min(parent.width - Style.space(28), Style.space(340))
      height: Math.min(parent.height - Style.space(40), Style.space(340))
      radius: Style.cornerRadius
      color: Commons.Color.background
      border.color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.22)
      border.width: 1
      focus: blockedDrawerSheet.visible
      Keys.onEscapePressed: root.closeBlockedDrawer()
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds }
      ColumnLayout {
        anchors.fill: parent
        anchors.margins: Style.space(14)
        spacing: Style.space(8)
        RowLayout {
          Layout.fillWidth: true
          Text {
            Layout.fillWidth: true
            text: "Blocked in Blip (" + root.blockedList.length + ")"
            textFormat: Text.PlainText
            color: root.foreground
            font.family: root.fontFamily
            font.pixelSize: root.fontTitle
            font.weight: Font.DemiBold
          }
          Rectangle {
            Layout.preferredWidth: Style.space(26); Layout.preferredHeight: Style.space(26)
            radius: Style.cornerRadius
            color: closeBlockedHover.hovered ? Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.14) : "transparent"
            Text {
              anchors.centerIn: parent
              text: "✕"
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: root.fontBodySmall
            }
            HoverHandler { id: closeBlockedHover; cursorShape: Qt.PointingHandCursor }
            TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.closeBlockedDrawer() }
          }
        }
        ListView {
          Layout.fillWidth: true
          Layout.fillHeight: true
          clip: true
          spacing: Style.space(4)
          model: root.blockedList
          ScrollIndicator.vertical: ScrollIndicator {}
          delegate: Rectangle {
            required property string modelData
            width: ListView.view ? ListView.view.width : 0
            height: Style.space(34)
            radius: Style.cornerRadius
            color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.06)
            RowLayout {
              anchors.fill: parent
              anchors.leftMargin: Style.space(10); anchors.rightMargin: Style.space(8)
              spacing: Style.space(8)
              Text {
                Layout.fillWidth: true
                text: modelData
                textFormat: Text.PlainText
                color: root.foreground
                font.family: root.fontFamily
                font.pixelSize: root.fontBodySmall
                elide: Text.ElideRight
              }
              Rectangle {
                Layout.preferredWidth: unblockLbl.implicitWidth + Style.space(16)
                Layout.preferredHeight: Style.space(24)
                radius: Style.cornerRadius
                opacity: root.blocklistBusy ? 0.5 : 1
                color: unblockHover.hovered && !root.blocklistBusy ? Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.2) : "transparent"
                border.width: 1
                border.color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.2)
                Text {
                  id: unblockLbl
                  anchors.centerIn: parent
                  text: "Unblock"
                  textFormat: Text.PlainText
                  color: root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: root.fontCaption
                }
                HoverHandler { id: unblockHover; cursorShape: root.blocklistBusy ? Qt.ArrowCursor : Qt.PointingHandCursor }
                TapHandler {
                  gesturePolicy: TapHandler.ReleaseWithinBounds
                  enabled: !root.blocklistBusy
                  onTapped: if (root.hostWidget && typeof root.hostWidget.unblockConversation === "function") root.hostWidget.unblockConversation(modelData)
                }
              }
            }
          }
        }
        Text {
          Layout.fillWidth: true
          text: "Apple Blocked Contacts stay hidden automatically (manage in Messages Settings)."
          textFormat: Text.PlainText
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: root.fontCaption
          wrapMode: Text.Wrap
        }
      }
    }
  }

  // ---------------------------------------------------- share sheet
  // Right-click a link (bubble text or link card): open · copy · QR for a
  // phone · send to a device through LocalSend, which is Omarchy's own share
  // sheet (omarchy-menu-share). Esc or a click outside closes it. Buttons are
  // Rectangle+TapHandler like the thread rows — a MouseArea here would lose
  // its clicks to the panel's dismiss layer.
  Item {
    id: shareSheet
    anchors.fill: parent
    visible: root.shareUrl !== ""
    z: 500
    Rectangle {
      anchors.fill: parent
      anchors.margins: -root.cardInset
      radius: root.cardRadius
      color: Qt.rgba(0, 0, 0, 0.45)
      // ReleaseWithinBounds takes an exclusive grab on press: the tap ends
      // here instead of also reaching the row, bubble or link underneath.
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.closeShare() }
    }
    Rectangle {
      id: shareCard
      anchors.centerIn: parent
      width: Math.min(parent.width - Style.space(32), Style.space(360))
      height: Math.min(shareCol.implicitHeight + Style.space(28), Math.max(Style.space(180), parent.height - Style.space(20)))
      clip: true
      radius: Style.cornerRadius
      color: Commons.Color.background
      border.color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.18)
      border.width: 1
      TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds }   // clicks on the card stop here
      ColumnLayout {
        id: shareCol
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: Style.space(14)
        spacing: Style.space(8)
        RowLayout {
          Layout.fillWidth: true
          spacing: Style.space(10)
          Text {
            Layout.fillWidth: true
            text: "SHARE LINK" + (root.shareUrls.length > 1 ? "  ·  " + (root.shareIndex + 1) + " of " + root.shareUrls.length : "")
            textFormat: Text.PlainText
            color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.6)
            font.family: root.fontFamily; font.pixelSize: root.fontCaption; font.letterSpacing: 1
          }
          // ‹ › step through the message's links (the keyboard's ←/→)
          Repeater {
            model: root.shareUrls.length > 1 ? [-1, 1] : []
            delegate: Text {
              required property var modelData
              text: modelData < 0 ? "‹" : "›"
              textFormat: Text.PlainText
              color: root.foreground
              font.family: root.fontFamily; font.pixelSize: root.fontBody; font.bold: true
              HoverHandler { cursorShape: Qt.PointingHandCursor }
              TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: root.shareStep(modelData) }
            }
          }
        }
        Text {
          Layout.fillWidth: true
          text: root.linkHost(root.shareUrl)
          textFormat: Text.PlainText
          color: root.foreground
          font.family: root.fontFamily; font.pixelSize: root.fontBody; font.bold: true
          elide: Text.ElideRight
        }
        Text {
          Layout.fillWidth: true
          text: root.shareUrl
          textFormat: Text.PlainText
          color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.7)
          font.family: root.fontFamily; font.pixelSize: root.fontBodySmall
          elide: Text.ElideMiddle
          maximumLineCount: 1
        }
        // QR for a phone camera: white quiet zone so dark themes scan.
        Rectangle {
          Layout.alignment: Qt.AlignHCenter
          Layout.topMargin: Style.space(4)
          width: Math.max(Style.space(96), Math.min(Style.space(176), root.height - Style.space(250)))
          height: width
          radius: Style.cornerRadius
          color: "white"
          // shown while a code is being made too; hidden only when qrencode failed
          visible: root.shareQr !== "" || qrProc.running
          Image {
            anchors.fill: parent; anchors.margins: Style.space(8)
            source: root.shareQr
            fillMode: Image.PreserveAspectFit
            smooth: false
            sourceSize.width: 400; sourceSize.height: 400
          }
        }
        Repeater {
          model: [
            { label: "Open in browser", act: "open" },
            { label: "Copy link", act: "copy" },
            { label: "Send to a device  ·  LocalSend", act: "send" }
          ]
          delegate: Rectangle {
            required property var modelData
            required property int index
            Layout.fillWidth: true
            height: Style.space(40)
            radius: Style.cornerRadius
            color: shareHover.hovered || index === root.shareCursor
              ? Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.12)
              : Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.06)
            Text {
              anchors.centerIn: parent
              text: modelData.label
              textFormat: Text.PlainText
              color: root.foreground
              font.family: root.fontFamily; font.pixelSize: root.fontBodySmall
            }
            HoverHandler { id: shareHover; cursorShape: Qt.PointingHandCursor; onHoveredChanged: if (hovered) root.shareCursor = index }
            TapHandler {
              gesturePolicy: TapHandler.ReleaseWithinBounds
              onTapped: {
                if (modelData.act === "open") root.shareOpen()
                else if (modelData.act === "copy") root.shareCopy()
                else root.shareSend()
              }
            }
          }
        }
        Text {
          Layout.fillWidth: true
          horizontalAlignment: Text.AlignHCenter
          text: (root.shareUrls.length > 1 ? "← → link  ·  " : "") + "1–3 or ↑↓ Enter  ·  Esc closes"
          textFormat: Text.PlainText
          color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.45)
          font.family: root.fontFamily; font.pixelSize: root.fontCaption
        }
      }
    }
  }
}
