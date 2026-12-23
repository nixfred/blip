import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "EventLinks.mjs" as EventLinks

// An event out of a day or a time in a message. What the message says is filled in and every bit of it
// can be typed over; the desktop's own calendar then asks which calendar it goes in (calendar-event.ts).
QQC.Popup {
  id: card
  required property var view
  required property string script
  property string day: ""
  property string error: ""
  property var app: null            // the calendar's name, "" for none, null while that is not known
  readonly property bool twelve: /ap/i.test(Qt.locale().timeFormat(Locale.ShortFormat))
  readonly property string from: EventLinks.parseClock(startField.text)
  readonly property string until: EventLinks.parseClock(endField.text)
  readonly property bool wrongTime: (startField.text.trim() !== "" && from === "") || (endField.text.trim() !== "" && (until === "" || from === ""))
  readonly property var when: wrongTime ? null : EventLinks.whenFrom(day, from, until)
  signal added(var reply)

  function show(link, title, place) {
    var w = EventLinks.eventWhen(link)
    if (!w) return
    day = w.day
    titleField.text = title
    placeField.text = place
    startField.text = EventLinks.clockText(w.start, twelve)
    endField.text = EventLinks.clockText(w.start === "" ? "" : EventLinks.whenFrom(w.day, w.start, w.end).end, twelve)
    error = ""
    app = null
    who.running = true
    open()
    titleField.forceActiveFocus()
    titleField.select(titleField.length, 0)      // from the end back, so a long title shows its start
  }
  function submit() {
    if (add.running || !when || titleField.text.trim() === "") return
    error = ""
    add.said = ""
    add.stdinEnabled = true
    add.running = true
    add.write(JSON.stringify(Object.assign({ title: titleField.text.trim(), place: placeField.text.trim() }, when)))
    add.stdinEnabled = false
  }
  function answered(line) {
    var reply = null
    try { reply = JSON.parse(line) } catch (e) { reply = null }
    if (!reply || reply.ok !== true) { error = reply && reply.error ? String(reply.error) : "The event could not be made"; return }
    close()
    added(reply)
  }

  anchors.centerIn: parent
  width: Math.min((parent ? parent.width : 0) - Style.space(28), Style.space(332))
  padding: Style.space(16)
  modal: true
  dim: false      // the view's inboxScrim dims Blip; Qt's would dim the popout's window, the whole screen
  focus: true
  closePolicy: QQC.Popup.CloseOnEscape | QQC.Popup.CloseOnPressOutside
  onClosed: view.focusDefault()
  background: Rectangle {
    radius: Style.cornerRadius
    color: Commons.Color.background
    border.color: Qt.alpha(card.view.foreground, 0.22)
  }
  Process {
    id: who
    command: ["bun", card.script, "--app"]
    stdout: SplitParser { onRead: function(line) { try { card.app = String(JSON.parse(line).app || "") } catch (e) { card.app = "" } } }
  }
  Process {
    id: add
    property string said: ""
    command: ["bun", card.script]
    stdout: SplitParser { onRead: function(line) { add.said = line; card.answered(line) } }
    onRunningChanged: if (!running) Qt.callLater(function() { if (add.said === "" && !add.running && card.visible) card.answered("") })
  }
  component Field: TextField {
    Layout.fillWidth: true
    foreground: card.view.foreground
    accent: card.view.accent
    font.family: card.view.fontFamily
    font.pixelSize: card.view.fontBody
    onAccepted: card.submit()
  }
  component Small: Text {
    textFormat: Text.PlainText
    color: card.view.dim
    font.family: card.view.fontFamily
    font.pixelSize: card.view.fontBodySmall
  }
  component Step: Button {
    fontSize: card.view.fontBody
    foreground: card.view.foreground
    focusable: true
    activeFocusOnTab: true
  }
  contentItem: ColumnLayout {
    spacing: Style.space(10)
    Text {
      Layout.fillWidth: true
      text: "New event"
      textFormat: Text.PlainText
      color: card.view.foreground
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontTitle
      font.weight: Font.DemiBold
    }
    Field { id: titleField; objectName: "blipEventTitle"; maximumLength: 200; placeholderText: "Title"; Accessible.name: "Title" }
    Field { id: placeField; objectName: "blipEventPlace"; maximumLength: 300; placeholderText: "Location"; Accessible.name: "Location" }
    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(6)
      Step { objectName: "blipEventBefore"; text: "‹"; Accessible.name: "The day before"; onClicked: card.day = EventLinks.shiftDay(card.day, -1) }
      Text {
        objectName: "blipEventDay"
        Layout.fillWidth: true
        horizontalAlignment: Text.AlignHCenter
        text: card.day === "" ? "" : new Date(Number(card.day.slice(0, 4)), Number(card.day.slice(4, 6)) - 1, Number(card.day.slice(6))).toLocaleDateString(Qt.locale(), "ddd, MMM d, yyyy")
        textFormat: Text.PlainText
        color: card.view.foreground
        font.family: card.view.fontFamily
        font.pixelSize: card.view.fontBody
      }
      Step { objectName: "blipEventAfter"; text: "›"; Accessible.name: "The day after"; onClicked: card.day = EventLinks.shiftDay(card.day, 1) }
    }
    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(8)
      Field { id: startField; objectName: "blipEventStart"; Layout.preferredWidth: 1; maximumLength: 12; placeholderText: "All day"; Accessible.name: "Starts" }
      Small { text: "to" }
      Field { id: endField; objectName: "blipEventEnd"; Layout.preferredWidth: 1; maximumLength: 12; placeholderText: card.from === "" ? "" : "1 hour"; Accessible.name: "Ends" }
    }
    Small {
      objectName: "blipEventNote"
      Layout.fillWidth: true
      wrapMode: Text.Wrap
      color: card.error !== "" || card.wrongTime ? card.view.urgent : card.view.dim
      text: card.error !== "" ? card.error
        : card.wrongTime ? "A time looks like " + EventLinks.clockText("1730", card.twelve) + "."
        : card.app === null ? " "
        : card.app === "" ? "No calendar app is set up here, so the event is saved to Downloads as a file any calendar can import."
        : card.app + " opens next, to choose the calendar."
    }
    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(8)
      Item { Layout.fillWidth: true }
      Step { text: "Cancel"; fontSize: card.view.fontBodySmall; onClicked: card.close() }
      Button {
        objectName: "blipEventAdd"
        text: card.app === "" ? "Save event" : "Add to calendar"
        fontSize: card.view.fontBodySmall
        foreground: "#ffffff"
        background: card.view.accent
        focusable: true
        activeFocusOnTab: enabled
        enabled: !add.running && card.when !== null && titleField.text.trim() !== ""
        opacity: enabled ? 1 : 0.4
        onClicked: card.submit()
      }
    }
  }
}
