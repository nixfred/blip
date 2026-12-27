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
    "Reminders": ["reminder", "No reminders yet", "Right-click a message and choose Remind me to bring it back in 1 or 24 hours."],
    "Photos": ["photo", "No photos yet", "Photos shared in this conversation show up here."],
    "Files": ["file", "No files yet", "Files shared in this conversation show up here."],
    "Links": ["link", "No links yet", "Links shared in this conversation show up here."],
    "Find": ["find", "No matches", "Try fewer words, or one of the filters above."]
  })[section] || ["find", "Nothing here yet", ""]
  property double now: Date.now()
  readonly property bool health: section === "Bridge health"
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
  }
  onClosed: { reset(); results = []; field.clear(); section = ""; chat = "" }
  Connections {
    target: panel.host
    ignoreUnknownSignals: true
    function onConversationBlocked(chat) { if (panel.visible && !panel.health) panel.close() }
  }
  function showSection(name, scope) {
    reset()
    section = name
    chat = scope || ""
    results = []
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
    query.command = ["bun", view.searchScript, data.guid ? "--context" : "--stdin", "120"]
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
        try {
          var reply = JSON.parse(text)
          if (!reply.ok) { panel.status = reply.online ? (reply.error === "Use YYYY-MM-DD for dates" ? reply.error : "Search unavailable. Check Bridge health.") : "Mac offline"; return }
          var list = reply.results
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
      if (!query.running && query.requestId === panel.generation && panel.status === "Loading…")
        panel.status = "Could not load messages"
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
    ListView {
      id: rows
      Layout.fillWidth: true
      Layout.fillHeight: true
      visible: !panel.health && !panel.nothing
      clip: true
      spacing: 6
      model: panel.context ? panel.around : panel.results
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
