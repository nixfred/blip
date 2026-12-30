import QtQuick
import QtQuick.Controls
import QtQuick.Effects
import QtQuick.Layouts
import Quickshell.Io
import qs.Ui as Ui
import "Inbox.mjs" as Inbox

// A read-only layer. Browsing a match leaves the live thread, its draft and
// its scroll position in place. All queries and results travel through pipes.
Popup {
  id: panel
  required property var view
  readonly property var host: view.hostWidget
  readonly property var saved: host && host.savedRows || []
  property string section: ""
  property string chat: ""
  property var results: []
  property var around: []
  property int selected: -1
  property int generation: 0
  property var queued: null
  property string status: ""
  // The answer came back with nothing in it: what the section is for, in the middle of its room.
  property bool nothing: false
  readonly property var emptyWords: ({
    "Saved": ["bookmark", "Nothing saved yet", "Right-click a message and choose Save message to keep it here."],
    "Reminders": ["reminder", "No reminders yet", "Right-click a message and choose Remind in 1 hour or Remind in 24 hours."],
    "Photos": ["photo", "No photos yet", "Photos and videos shared in this conversation show up here."],
    "Files": ["file", "No files yet", "Files shared in this conversation show up here."],
    "Links": ["link", "No links yet", "Links shared in this conversation show up here."],
    "Find": ["find", "No matches", "Try fewer words, or one of the filters above."]
  })[section] || ["find", "Nothing here yet", ""]
  // ---- a gallery section comes a page at a time (search.ts --page), the next one as the end comes near.
  /** Where the next page ends, 0 when there is none. */
  property double older: 0
  property bool loadingMore: false
  /** A page could not be had: only scrolling asks again. */
  property bool stalled: false
  /** The photos and videos of `results`, one by one: {att, hit}. The grid's model is their number alone,
   *  added to and never replaced, so what is on screen stays where it is. */
  property var shots: []
  readonly property bool grid: section === "Photos" && !context
  ListModel { id: cells }
  function clearResults() { results = []; shots = []; cells.clear(); older = 0; stalled = false }
  function takePage(list, next) {
    var have = {}, fresh = [], more = []
    results.forEach(function(hit) { have[hit.guid] = true })
    list.forEach(function(hit) { if (!hit.guid || !have[hit.guid]) fresh.push(hit) })
    if (section === "Photos")
      fresh.forEach(function(hit, i) { (hit.attachments || []).forEach(function(att) { more.push({ att: att, hit: results.length + i }) }) })
    var top = rows.contentY - rows.originY
    results = results.concat(fresh)
    if (section !== "Photos") { rows.forceLayout(); rows.contentY = rows.originY + top }
    shots = shots.concat(more)
    more.forEach(function() { cells.append({}) })
    older = next
    nothing = results.length === 0 && next === 0
    fill.restart()
  }
  function loadMore() {
    if (!gallery || context || !visible || loadingMore || stalled || older <= 0 || query.running || queued) return
    var list = grid ? photos : rows
    if (list.contentHeight - (list.contentY - list.originY) > list.height * 2.5) return
    loadingMore = true
    generation++
    queued = { section: section, chat: chat, until: older }
    pump()
  }
  // A page can hold little of what is asked for (a conversation of PDFs has no photos), so one can lead to the next.
  Timer { id: fill; interval: 60; onTriggered: { panel.loadMore(); panel.feed() } }
  /** Asks for the pictures on screen, a few at a time. What is only scrolled past is never asked for. */
  function feed() {
    if (!grid || !visible) return
    var across = Math.max(1, Math.floor(photos.width / photos.cellWidth))
    var from = Math.max(0, Math.floor((photos.contentY - photos.originY) / photos.cellHeight) * across)
    var to = Math.min(shots.length, from + (Math.ceil(photos.height / photos.cellHeight) + 1) * across)
    for (var i = from; i < to && view.fetchQueue.length < 4; i++) {
      var att = shots[i].att
      if (view.isVideoMime(att.mime)) view.enqueuePoster(att)
      else if (view.isImageMime(att.mime) && att.bytes > 0 && att.bytes <= view.autoFetchMaxSource) view.enqueueFetch(att, "", true)
    }
  }
  Connections { target: panel.view; ignoreUnknownSignals: true; function onFetchingIdChanged() { if (panel.grid && panel.visible) fill.restart() } }
  property double now: Date.now()
  readonly property bool health: section === "Mac connection"
  readonly property bool context: selected >= 0
  readonly property bool gallery: ["Photos", "Files", "Links"].indexOf(section) !== -1
  readonly property var current: context && results[selected] || null
  readonly property var mark: current ? saved.find(function(s) { return s.guid === current.guid }) : null
  readonly property var checks: health && host && host.syncSample ? Inbox.healthRows(
    view.version, host.bridgeHealth, host.online, host.healthy, host.watchAlive,
    host.syncSample, Inbox.readStatus(host.readSync, host.lastError), now, host.uncertainSends.length) : []
  width: Math.min(view.width, health ? 462 : 620)
  height: Math.min(view.height, health ? 430 : 660)
  x: Math.round((view.width - width) / 2)
  y: Math.round((view.height - height) / 2)
  parent: view
  modal: true
  // The dimming is the view's own (inboxScrim). Qt's fills the window the popup is in, and the
  // popout's window is the whole screen: every other window and the bar went dark with it.
  dim: false
  focus: true
  padding: 14
  closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
  background: Rectangle {
    radius: 16
    color: panel.palette.window
    border.color: Qt.alpha(view.foreground, 0.24)
  }
  Timer {
    interval: 1000; running: panel.visible; repeat: true
    onTriggered: panel.now = Date.now()
  }
  function reset() {
    generation++
    debounce.stop()
    queued = null
    status = ""
    nothing = false
    around = []
    selected = -1
    loadingMore = false
  }
  onClosed: { reset(); clearResults(); field.clear(); section = ""; chat = "" }
  Connections {
    target: panel.host
    ignoreUnknownSignals: true
    function onConversationBlocked(chat) { if (panel.visible && !panel.health) panel.close() }
  }
  function showSection(name, scope) {
    reset()
    section = name
    chat = scope || ""
    clearResults()
    if (section === "Photos") Qt.callLater(function() { if (panel.grid) photos.forceActiveFocus() })
    open()
    if (health) { now = Date.now(); host.checkBridge(); return }
    if (section === "Find") {
      field.clear()
      Qt.callLater(function() { field.forceActiveFocus() })
      return
    }
    refreshList()
  }
  onSavedChanged: if (visible && !context && (section === "Saved" || section === "Reminders")) refreshList()
  function refreshList() {
    if (gallery) { clearResults(); request({ section: section, chat: chat, until: 0 }); return }
    var q = Inbox.sectionQuery(section, field.text)
    if (!q) { reset(); results = []; return }
    request({query:q, chat:chat})
  }
  function showMatches(hits, index) {
    reset()
    section = "Matches"
    results = hits
    open()
    selectHit(index)
  }
  function selectHit(index) {
    if (index < 0 || index >= results.length) return
    selected = index
    around = []
    var hit = results[index]
    request({guid:hit.guid, chat:hit.chat})
  }
  function leaveMatch() {
    var index = selected
    reset()
    if (section === "Matches") close()
    else {
      if (section === "Saved" || section === "Reminders") refreshList()
      else if (section === "Photos") { fill.restart(); photos.forceActiveFocus() }
      else Qt.callLater(function() { rows.positionViewAtIndex(index, ListView.Contain) })
    }
  }
  function request(data) {
    generation++
    queued = data
    status = "Loading…"
    nothing = false
    pump()
  }
  function pump() {
    if (query.running || !queued) return
    var data = queued
    queued = null
    query.requestId = generation
    query.command = ["bun", view.searchScript, data.guid ? "--context" : data.section ? "--page" : "--stdin", "120"]
    query.stdinEnabled = true
    query.running = true
    query.write(JSON.stringify(data))
    query.stdinEnabled = false
  }
  Timer { id: debounce; interval: 280; onTriggered: panel.refreshList() }
  Process {
    id: query
    property int requestId: 0
    stdout: StdioCollector {
      onStreamFinished: {
        if (query.requestId !== panel.generation || !panel.visible) return
        panel.loadingMore = false
        panel.stalled = panel.gallery && !panel.context
        try {
          var reply = JSON.parse(text)
          if (!reply.ok) { panel.status = reply.online ? (reply.error === "Use YYYY-MM-DD for dates" ? reply.error : "Search unavailable. Check Mac connection in the ⋯ menu.") : "Mac offline"; return }
          var list = reply.results
          if (!panel.context && panel.gallery) { panel.status = ""; panel.stalled = false; panel.takePage(list, Number(reply.older) || 0); return }
          if (!panel.context) {
            panel.results = list
            panel.status = ""
            panel.nothing = list.length === 0
            rows.positionViewAtBeginning()
            return
          }
          var id = panel.current.guid
          var target = list.findIndex(function(item) { return item.guid === id })
          if (target < 0) { panel.status = "Message no longer available"; return }
          panel.around = list
          panel.status = ""
          Qt.callLater(function() {
            if (panel.current && panel.current.guid === id) {
              rows.forceLayout()
              rows.positionViewAtIndex(target, ListView.Center)
            }
          })
        } catch (e) { panel.status = "Could not load messages" }
      }
    }
    onRunningChanged: if (!running) Qt.callLater(function() {
      if (!query.running && query.requestId === panel.generation) {
        if (panel.status === "Loading…") panel.status = "Could not load messages"
        if (panel.loadingMore) panel.stalled = true
        panel.loadingMore = false
      }
      panel.pump()
    })
    onExited: function(code) {
      if (query.requestId === panel.generation && code !== 0) panel.status = "Could not start search"
      Qt.callLater(panel.pump)
    }
  }
  component LabelText: Text {
    textFormat: Text.PlainText
    elide: Text.ElideRight
    color: view.foreground
    font.family: view.fontFamily
    font.pixelSize: Math.max(13, view.fontBodySmall)
  }
  component Chip: Button {
    id: chip
    implicitWidth: Math.ceil(contentItem.implicitWidth) + 22
    implicitHeight: 32
    padding: 5
    opacity: enabled ? 1 : 0.45
    Keys.onReturnPressed: click()
    Keys.onEnterPressed: click()
    contentItem: LabelText {
      text: chip.text
      horizontalAlignment: Text.AlignHCenter
      verticalAlignment: Text.AlignVCenter
      color: chip.checked ? view.mineText : view.foreground
    }
    background: Rectangle {
      radius: 9
      color: chip.checked ? view.accent : Qt.alpha(view.foreground, chip.hovered ? 0.16 : 0.07)
      border.color: chip.activeFocus ? view.accent : "transparent"
    }
  }
  contentItem: ColumnLayout {
    spacing: 9
    RowLayout {
      Layout.fillWidth: true
      LabelText {
        Layout.fillWidth: true
        font.pixelSize: view.fontTitle
        font.bold: true
        text: panel.current ? (panel.current.name || "Message") : panel.section
      }
      Chip { text: panel.context ? "Back" : "Close"; onClicked: panel.context ? panel.leaveMatch() : panel.close() }
    }
    RowLayout {
      visible: panel.context
      Chip { text: "Previous"; enabled: Inbox.matches(panel.results, panel.selected, -1) >= 0
        onClicked: panel.selectHit(Inbox.matches(panel.results, panel.selected, -1)) }
      Chip { text: "Next"; enabled: Inbox.matches(panel.results, panel.selected, 1) >= 0
        onClicked: panel.selectHit(Inbox.matches(panel.results, panel.selected, 1)) }
      Item { Layout.fillWidth: true }
      Chip { text: panel.mark && panel.mark.starred ? "Unsave" : "Save"
        onClicked: panel.host.saveItem(panel.current.guid, "star") }
      Chip { text: panel.mark && panel.mark.due ? "Cancel" : "In 1 h"
        onClicked: panel.host.saveItem(panel.current.guid, panel.mark && panel.mark.due ? "clear" : "hour") }
    }
    RowLayout {
      visible: !panel.context && !panel.health
      Repeater {
        model: panel.gallery || panel.section === "Find" ? ["Find","Photos","Files","Links"] : ["Saved","Reminders"]
        Chip { required property string modelData; text: modelData; checked: panel.section === modelData
          onClicked: panel.showSection(modelData, panel.chat) }
      }
    }
    Ui.TextField {
      id: field
      foreground: view.foreground
      accent: view.accent
      font.family: view.fontFamily
      font.pixelSize: view.fontBody
      visible: !panel.context && panel.section === "Find"
      Layout.fillWidth: true
      placeholderText: "Search this conversation"
      onTextEdited: { panel.reset(); panel.results = []; debounce.restart() }
      onAccepted: { debounce.stop(); panel.refreshList() }
    }
    LabelText {
      visible: field.visible
      Layout.fillWidth: true
      color: view.dim
      text: "from:me   on:2026-01-31   has:photo"
    }
    LabelText {
      visible: !!(panel.host && panel.host.saveFailed) || panel.status !== ""
      text: panel.host && panel.host.saveFailed ? "Couldn't update saved messages" : panel.status
      Layout.fillWidth: true
    }
    ColumnLayout {
      visible: panel.health
      Layout.fillHeight: true
      spacing: 1
      Repeater {
        model: panel.checks
        RowLayout {
          required property var modelData
          required property int index
          Layout.fillWidth: true
          Layout.minimumHeight: Math.min(27, Math.max(17, (panel.availableHeight - 124) / 10))
          Layout.fillHeight: true
          LabelText { text: modelData[0]; color: view.dim; Layout.fillWidth: true }
          LabelText {
            text: modelData[1]
            // the accent is for what is pressed; a word that asks for something is in the warning colour
            color: (index === 0 && text !== "Online") || (index === 9 && panel.host && panel.host.bridgeHealth && panel.host.bridgeHealth.stale) ? view.urgent : view.foreground
            font.bold: true
            Layout.maximumWidth: panel.availableWidth * 0.62
          }
        }
      }
      Flow {
        Layout.fillWidth: true
        spacing: 5
        Chip { objectName: "blipUpdateMac"; text: "Update"; visible: !!(panel.host && panel.host.canUpdateMac); checked: true
          onClicked: { panel.host.updateMac(); panel.close() } }
        Chip { text: "Reconnect"; onClicked: panel.host.reconnectBridge() }
        Chip { text: panel.host && panel.host.checking ? "Checking…" : "Check"; enabled: !(panel.host && panel.host.checking)
          onClicked: panel.host.checkBridge() }
        Chip { text: view.copyFeedback ? (view.copyFeedback === "Copied to clipboard" ? "Copied" : "Copy failed") : "Copy report"
          onClicked: view.copyText(panel.checks.map(function(r) { return r.join("  ") }).join("\n")) }
      }
    }
    Item {
      objectName: "blipInboxEmpty"
      visible: panel.nothing && !panel.health && !panel.context
      Layout.fillWidth: true
      Layout.fillHeight: true
      ColumnLayout {
        anchors.centerIn: parent
        anchors.verticalCenterOffset: -Math.round(parent.height * 0.04)   // the eye's middle is a little higher
        width: Math.min(parent.width - 32, view.fontBody * 24)
        spacing: 6
        Rectangle {
          Layout.alignment: Qt.AlignHCenter
          Layout.bottomMargin: 12
          implicitWidth: Math.round(view.fontBody * 6)
          implicitHeight: implicitWidth
          radius: width / 2
          color: Qt.alpha(view.accent, 0.13)
          Image {
            id: emptyIcon
            anchors.centerIn: parent
            width: Math.round(parent.width * 0.44)
            height: width
            sourceSize: Qt.size(width * 2, height * 2)
            source: view.menuIcon(panel.emptyWords[0])
            visible: false
          }
          MultiEffect {
            anchors.fill: emptyIcon
            source: emptyIcon
            colorization: 1
            colorizationColor: view.accent
          }
        }
        LabelText {
          Layout.fillWidth: true
          horizontalAlignment: Text.AlignHCenter
          font.pixelSize: view.fontTitle
          font.bold: true
          text: panel.emptyWords[1]
        }
        LabelText {
          Layout.fillWidth: true
          horizontalAlignment: Text.AlignHCenter
          wrapMode: Text.Wrap
          lineHeight: 1.2
          color: view.dim
          text: panel.emptyWords[2]
        }
      }
    }
    GridView {
      id: photos
      objectName: "blipPhotoGrid"
      Layout.fillWidth: true
      Layout.fillHeight: true
      visible: panel.grid && !panel.nothing
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      readonly property int across: Math.max(2, Math.floor(width / (view.fontBody * 11)))
      cellWidth: Math.floor(width / across)
      cellHeight: cellWidth
      cacheBuffer: cellHeight
      model: cells
      ScrollBar.vertical: ScrollBar {}
      onContentYChanged: { panel.stalled = false; if (!fill.running) fill.start() }
      onHeightChanged: fill.restart()
      Keys.onReturnPressed: if (currentItem) currentItem.press()
      Keys.onEnterPressed: if (currentItem) currentItem.press()
      Keys.onSpacePressed: if (currentItem) currentItem.press()
      delegate: Item {
        id: cell
        required property int index
        readonly property var shot: panel.shots[index] || null
        readonly property var att: shot ? shot.att : ({})
        readonly property var hit: shot && panel.results[shot.hit] || ({})
        readonly property bool video: !view.isImageMime(att.mime)
        readonly property string picture: view.pictureOf(att)
        readonly property bool marked: photos.activeFocus && photos.currentIndex === index
        function press() { photos.currentIndex = index; view.openAttachment(att) }
        width: photos.cellWidth
        height: photos.cellHeight
        Rectangle {
          anchors.fill: parent
          anchors.margins: 2
          color: Qt.alpha(view.foreground, 0.06)
          clip: true
          Accessible.role: Accessible.Button
          Accessible.name: (cell.video ? "Video, " : "Photo, ") + caption.text
          Accessible.onPressAction: cell.press()
          Image {
            id: thumb
            anchors.fill: parent
            source: cell.picture
            sourceSize: Qt.size(Math.ceil(width * 2), Math.ceil(height * 2))
            fillMode: Image.PreserveAspectCrop
            autoTransform: true
            asynchronous: true
          }
          // Until there is a picture, or when there is none to be had, its name. A click still opens it.
          LabelText {
            anchors.fill: parent
            anchors.margins: 8
            visible: thumb.status !== Image.Ready
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            wrapMode: Text.WrapAnywhere
            maximumLineCount: 3
            color: view.dim
            text: cell.att.name || (cell.video ? "Video" : "Photo")
          }
          Rectangle {
            objectName: "blipPhotoPlay"
            visible: cell.video
            x: Math.round((parent.width - width) / 2)
            y: thumb.status === Image.Ready ? Math.round((parent.height - height) / 2) : 8   // over its name
            width: Math.round(cell.width * 0.26)
            height: width
            radius: width / 2
            color: Qt.alpha("#000000", 0.5)
            Canvas {
              anchors.fill: parent
              onPaint: {
                var c = getContext("2d")
                c.reset(); c.fillStyle = "#ffffff"
                c.moveTo(width * 0.39, height * 0.29); c.lineTo(width * 0.73, height / 2); c.lineTo(width * 0.39, height * 0.71); c.closePath(); c.fill()
              }
            }
          }
          MouseArea {
            id: cellArea
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: { photos.forceActiveFocus(); cell.press() }
          }
          // Whose it is and when. A click here shows the message it came with.
          Rectangle {
            objectName: "blipPhotoCaption"
            visible: cellArea.containsMouse || captionArea.containsMouse || cell.marked
            anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
            height: caption.implicitHeight + 10
            color: Qt.alpha("#000000", captionArea.containsMouse ? 0.82 : 0.62)
            LabelText {
              id: caption
              anchors.left: parent.left; anchors.right: parent.right
              anchors.margins: 7
              anchors.verticalCenter: parent.verticalCenter
              color: "#ffffff"
              font.underline: captionArea.containsMouse
              text: (cell.hit.from_me ? "You" : cell.hit.name || "") + " · " + Qt.formatDateTime(new Date(cell.hit.ts), "MMM d, yyyy")
            }
            MouseArea {
              id: captionArea
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: panel.selectHit(cell.shot.hit)
            }
          }
          Rectangle {
            visible: cell.marked
            anchors.fill: parent
            color: "transparent"
            border.color: view.accent
            border.width: 3
          }
        }
      }
    }
    ListView {
      id: rows
      Layout.fillWidth: true
      Layout.fillHeight: true
      visible: !panel.health && !panel.nothing && !panel.grid
      onContentYChanged: if (panel.gallery) { panel.stalled = false; if (!fill.running) fill.start() }
      clip: true
      spacing: 6
      model: panel.context ? panel.around : panel.grid ? [] : panel.results   // unseen rows fetch their pictures too
      ScrollBar.vertical: ScrollBar {}
      delegate: Rectangle {
        id: row
        required property var modelData
        required property int index
        readonly property bool target: panel.context && panel.current && modelData.guid === panel.current.guid
        readonly property var reminder: panel.saved.find(function(r) { return r.guid === row.modelData.guid })
        width: rows.width - 10
        height: details.implicitHeight + 18
        radius: 10
        color: target ? Qt.alpha(view.accent, 0.19) : Qt.alpha(view.foreground, hover.hovered ? 0.09 : 0.045)
        border.color: target ? view.accent : "transparent"
        HoverHandler { id: hover }
        TapHandler { enabled: !panel.context; onTapped: panel.selectHit(row.index) }
        ColumnLayout {
          id: details
          anchors.left: parent.left; anchors.right: parent.right
          anchors.top: parent.top; anchors.margins: 9
          spacing: 5
          LabelText {
            Layout.fillWidth: true
            color: row.target ? view.foreground : view.dim
            font.bold: true
            text: (row.modelData.from_me ? "You" : row.modelData.name || row.modelData.chat) +
              "   ·   " + Qt.formatDateTime(new Date(row.modelData.ts), "MMM d, yyyy  HH:mm")
          }
          LabelText {
            visible: !!row.reminder && row.reminder.due > 0
            Layout.fillWidth: true
            text: row.reminder && row.reminder.due ? "Reminder   " + Qt.formatDateTime(new Date(row.reminder.due), "MMM d, HH:mm") : ""
          }
          LabelText {
            visible: text !== ""
            Layout.fillWidth: true
            text: row.modelData.text || ""
            wrapMode: Text.Wrap
            maximumLineCount: panel.context ? 1000 : 3
          }
          Repeater {
            model: row.modelData.attachments || []
            RowLayout {
              id: attachment
              required property var modelData
              Layout.fillWidth: true
              readonly property bool image: view.isImageMime(modelData.mime)
              Image {
                visible: attachment.image
                Layout.preferredHeight: visible ? 86 : 0
                Layout.preferredWidth: visible ? 110 : 0
                source: visible ? view.attFiles[String(attachment.modelData.id)] || "" : ""
                sourceSize.width: 240
                fillMode: Image.PreserveAspectFit
                asynchronous: true
                HoverHandler { cursorShape: Qt.PointingHandCursor }
                TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: view.openAttachment(attachment.modelData) }
                Component.onCompleted: if (attachment.image && attachment.modelData.bytes > 0 &&
                    attachment.modelData.bytes <= view.autoFetchMaxSource) view.enqueueFetch(attachment.modelData, "", true)
              }
              LabelText { text: attachment.modelData.name || "Attachment"; Layout.fillWidth: true }
              Chip { text: "Open"; onClicked: view.openAttachment(attachment.modelData) }
            }
          }
          Repeater {
            model: row.modelData.links || view.allUrls(row.modelData.text || "")
            Chip { required property string modelData; text: view.linkHost(modelData)
              Layout.maximumWidth: rows.width - 48
              onClicked: view.openLink(modelData) }
          }
        }
      }
    }
  }
}
