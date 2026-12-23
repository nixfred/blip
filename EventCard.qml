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
  property var choices: []          // every event link of the message, and the one shown
  property int choice: 0
  property string error: ""
  property bool looksUp: false      // place_search=on: the location is looked up as it is typed
  property var places: []           // what that found, shown under the field while it has the keyboard
  property int pick: -1             // the one the arrows are on
  property var app: null            // the calendar's name, "" for none, null while that is not known
  readonly property bool twelve: /ap/i.test(Qt.locale().timeFormat(Locale.ShortFormat))
  readonly property string from: EventLinks.parseClock(startField.text)
  readonly property string until: EventLinks.parseClock(endField.text)
  readonly property bool wrongTime: (startField.text.trim() !== "" && from === "") || (endField.text.trim() !== "" && (until === "" || from === ""))
  readonly property var when: wrongTime ? null : EventLinks.whenFrom(day, from, until)
  signal added(var reply)

  function show(link, title, place, links) {
    if (!EventLinks.isEventLink(link)) return
    choices = links && links.indexOf(link) >= 0 ? links.slice(0, Math.max(9, links.indexOf(link) + 1)) : [link]
    take(choices.indexOf(link))
    titleField.text = title
    placeField.text = place
    error = ""
    app = null
    looksUp = false
    dropPlaces()
    who.running = true
    open()
    titleField.forceActiveFocus()
    titleField.select(titleField.length, 0)      // from the end back, so a long title shows its start
  }
  /** Another of the message's days or times: only when it is changes, not what was typed. */
  function take(n) {
    var w = EventLinks.eventWhen(choices[n])
    if (!w) return
    choice = n
    day = w.day
    startField.text = EventLinks.clockText(w.start, twelve)
    endField.text = EventLinks.clockText(w.start === "" ? "" : EventLinks.whenFrom(w.day, w.start, w.end).end, twelve)
  }
  /** A key that picks one puts the keyboard on it too; the arrows go on from there. */
  function takeAndFocus(n) {
    if (choices.length < 2 || n < 0 || n >= choices.length) return
    take(n)
    chips.itemAt(n).forceActiveFocus(Qt.TabFocusReason)
  }
  // Tab only moves along them. Were it to pick, going past them to the title would change the day.
  function chipKey(event, n) {
    if (event.key === Qt.Key_Left || event.key === Qt.Key_Up) takeAndFocus(n - 1)
    else if (event.key === Qt.Key_Right || event.key === Qt.Key_Down) takeAndFocus(n + 1)
    else if (event.key === Qt.Key_Space) take(n)
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) { if (!event.isAutoRepeat) { take(n); titleField.forceActiveFocus(Qt.TabFocusReason) } }
    else return
    event.accepted = true
  }
  function dayText(d, pattern) {
    return d === "" ? "" : new Date(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6))).toLocaleDateString(Qt.locale(), pattern)
  }
  function choiceText(link) {
    var w = EventLinks.eventWhen(link)
    return w ? dayText(w.day, "ddd, MMM d") + (w.start === "" ? "" : ", " + EventLinks.clockText(w.start, twelve)) : ""
  }
  function dropPlaces() { pause.stop(); places = []; pick = -1 }
  function typedPlace() {
    dropPlaces()
    if (looksUp && placeField.text.trim().length >= 3) pause.restart()
  }
  // One at a time, and an answer to words that have changed since is not shown: the pause asks again.
  function lookUp() {
    if (look.running) { pause.restart(); return }
    look.asked = placeField.text
    look.stdinEnabled = true
    look.running = true
    look.write(look.asked)
    look.stdinEnabled = false
  }
  function found(line) {
    var reply = null
    try { reply = JSON.parse(line) } catch (e) { reply = null }
    if (!visible || !placeField.activeFocus || look.asked !== placeField.text || !reply || !Array.isArray(reply.places)) return
    places = reply.places
    pick = -1
  }
  function choose(n) {
    if (!places[n]) return
    placeField.text = String(places[n].value)
    placeField.cursorPosition = 0
    dropPlaces()
    placeField.forceActiveFocus()
  }
  function placeKey(event) {
    if (places.length === 0) return
    if (event.key === Qt.Key_Down) pick = Math.min(pick + 1, places.length - 1)
    else if (event.key === Qt.Key_Up) pick = Math.max(pick - 1, -1)
    else if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && pick >= 0) choose(pick)
    else if (event.key === Qt.Key_Escape) dropPlaces()
    else return
    event.accepted = true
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
  // (Esc takes the list of places away first)
  closePolicy: places.length > 0 ? QQC.Popup.CloseOnPressOutside : QQC.Popup.CloseOnEscape | QQC.Popup.CloseOnPressOutside
  onClosed: { dropPlaces(); view.leaveCard() }
  background: Rectangle {
    radius: Style.cornerRadius
    color: Commons.Color.background
    border.color: Qt.alpha(card.view.foreground, 0.22)
  }
  Process {
    id: who
    command: ["bun", card.script, "--app"]
    stdout: SplitParser { onRead: function(line) { 
      try { var reply = JSON.parse(line); card.app = String(reply.app || ""); card.looksUp = reply.places === true } catch (e) { card.app = "" }
    } }
  }
  Timer { id: pause; interval: 450; onTriggered: card.lookUp() }
  Process {
    id: look
    property string asked: ""
    command: ["bun", card.script.replace(/calendar-event\.ts$/, "place-search.ts")]
    stdout: SplitParser { onRead: function(line) { card.found(line) } }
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
    // reached by key, what is there is selected, so typing replaces it
    onActiveFocusChanged: if (activeFocus && (focusReason === Qt.TabFocusReason || focusReason === Qt.BacktabFocusReason)) select(length, 0)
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
    // 1 to 9, with Ctrl in a field, where a bare digit is text
    Keys.onPressed: function(event) {
      var n = event.key - Qt.Key_1, typing = titleField.activeFocus || placeField.activeFocus || startField.activeFocus || endField.activeFocus
      if (n < 0 || n > 8 || n >= card.choices.length || event.modifiers & (Qt.AltModifier | Qt.MetaModifier)) return
      if (typing && !(event.modifiers & Qt.ControlModifier)) return
      card.takeAndFocus(n)
      event.accepted = true
    }
    Text {
      Layout.fillWidth: true
      text: "New event"
      textFormat: Text.PlainText
      color: card.view.foreground
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontTitle
      font.weight: Font.DemiBold
    }
    // The message names more than one: each is here, with the number that picks it.
    Flow {
      objectName: "blipEventChoices"
      Layout.fillWidth: true
      visible: card.choices.length > 1
      spacing: Style.space(6)
      Repeater {
        id: chips
        model: card.choices
        Rectangle {
          id: chip
          required property string modelData
          required property int index
          readonly property bool chosen: index === card.choice
          objectName: "blipEventChoice" + index
          width: label.width + Style.space(18)
          height: label.height + Style.space(8)
          radius: height / 2
          color: chosen ? card.view.accent : Qt.alpha(card.view.foreground, over.hovered ? 0.16 : 0.08)
          activeFocusOnTab: true
          border.width: activeFocus ? 2 : 0
          border.color: card.view.foreground
          Keys.onPressed: function(event) { card.chipKey(event, chip.index) }
          Accessible.role: Accessible.RadioButton
          Accessible.focusable: true
          Accessible.name: card.choiceText(modelData)
          Accessible.checked: chosen
          Row {
            id: label
            anchors.centerIn: parent
            spacing: Style.space(5)
            Small { visible: chip.index < 9; opacity: 0.7; color: chip.chosen ? "#ffffff" : card.view.foreground; text: String(chip.index + 1) }
            Small { color: chip.chosen ? "#ffffff" : card.view.foreground; text: card.choiceText(chip.modelData) }
          }
          HoverHandler { id: over; cursorShape: Qt.PointingHandCursor }
          TapHandler { onTapped: card.take(chip.index) }
        }
      }
    }
    Field { id: titleField; objectName: "blipEventTitle"; maximumLength: 200; placeholderText: "Title"; Accessible.name: "Title"
      // back to the one that is picked, not the last of them
      Keys.onBacktabPressed: function(event) { if (card.choices.length > 1) card.takeAndFocus(card.choice); else event.accepted = false }
    }
    Field {
      id: placeField
      objectName: "blipEventPlace"
      z: 1        // its list lies over what is under it
      maximumLength: 300
      placeholderText: "Location"
      Accessible.name: "Location"
      onTextEdited: card.typedPlace()
      onActiveFocusChanged: if (!activeFocus) card.dropPlaces()
      Keys.onPressed: function(event) { card.placeKey(event) }
      Rectangle {
        objectName: "blipEventPlaces"
        visible: card.places.length > 0
        y: parent.height + Style.space(4)
        width: parent.width
        height: list.height + Style.space(8)
        radius: Style.cornerRadius
        color: Commons.Color.background
        border.color: Qt.alpha(card.view.foreground, 0.3)
        // a press here is the list's, not a loss of the field's keyboard
        MouseArea { anchors.fill: parent; hoverEnabled: true; onWheel: function(wheel) { wheel.accepted = true } }
        Column {
          id: list
          x: Style.space(4); y: Style.space(4)
          width: parent.width - Style.space(8)
          Repeater {
            model: card.places
            Rectangle {
              id: row
              required property var modelData
              required property int index
              objectName: "blipEventPlace" + index
              width: list.width
              height: words.height + Style.space(8)
              radius: Math.max(0, Style.cornerRadius - Style.space(2))
              color: card.pick === index ? Qt.alpha(card.view.accent, 0.35) : "transparent"
              Accessible.role: Accessible.ListItem
              Accessible.name: String(modelData.value)
              Column {
                id: words
                x: Style.space(6); y: Style.space(4)
                width: parent.width - Style.space(12)
                Small { width: parent.width; elide: Text.ElideRight; color: card.view.foreground; text: String(row.modelData.name) }
                Small { width: parent.width; elide: Text.ElideRight; visible: text !== ""; font.pixelSize: card.view.fontCaption; text: String(row.modelData.detail) }
              }
              MouseArea {
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onPositionChanged: card.pick = row.index
                onClicked: card.choose(row.index)
              }
            }
          }
          Small { width: parent.width - Style.space(6); horizontalAlignment: Text.AlignRight; font.pixelSize: card.view.fontCaption; text: "© OpenStreetMap" }
        }
      }
    }
    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(6)
      Step { objectName: "blipEventBefore"; text: "‹"; Accessible.name: "The day before"; onClicked: card.day = EventLinks.shiftDay(card.day, -1) }
      Text {
        objectName: "blipEventDay"
        Layout.fillWidth: true
        horizontalAlignment: Text.AlignHCenter
        text: card.dayText(card.day, "ddd, MMM d, yyyy")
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
