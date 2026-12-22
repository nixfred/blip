import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "Settings.mjs" as Settings

// Blip's settings: ~/.config/blip/bridge.conf, drawn. The host holds the file's text (BarWidget.confText,
// read again whenever the file changes) and writes one key at a time (settings-store.ts), so what is on
// show is what the file says, whoever wrote it. There is no Save, and nothing is kept here.
Popup {
  id: panel
  required property var view
  readonly property var host: view.hostWidget
  readonly property string conf: host ? String(host.confText || "") : ""
  // what was asked for and is on its way to the file
  readonly property var pending: host && host.confPending || ({})
  readonly property string error: host ? String(host.confError || "") : ""
  function value(key) { return pending[key] !== undefined ? pending[key] : Settings.settingValue(conf, key) }
  function put(key, value) {
    var v = Settings.acceptSetting(key, value)
    if (v === null || !host) return false
    if (v !== panel.value(key)) host.setSetting(key, v)
    return true
  }
  function show() { flick.contentY = 0; if (host) host.confError = ""; open(); Qt.callLater(function() { closeButton.forceActiveFocus() }) }
  /** What the keyboard is on is kept in sight. */
  function reveal(item) {
    var y = item.mapToItem(flick.contentItem, 0, 0).y, room = 12 * unit
    if (y - room < flick.contentY) flick.contentY = Math.max(0, y - room)
    else if (y + item.height + room > flick.contentY + flick.height)
      flick.contentY = Math.min(Math.max(0, flick.contentHeight - flick.height), y + item.height + room - flick.height)
  }
  function step(item, forward) {
    var next = item.nextItemInFocusChain(forward)
    if (next) next.forceActiveFocus(forward ? Qt.TabFocusReason : Qt.BacktabFocusReason)
  }

  readonly property real unit: view.fontBody / 12       // the desktop's text size, as the type has it
  parent: view
  width: Math.min(view.width, 520 * unit)
  height: Math.min(view.height, 700 * unit)
  x: Math.round((view.width - width) / 2)
  y: Math.round((view.height - height) / 2)
  modal: true
  dim: false      // the view's inboxScrim dims Blip; Qt's would dim the popout's window, the whole screen
  focus: true
  padding: 0
  closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
  onClosed: view.focusDefault()
  background: Rectangle {
    radius: 16
    color: panel.palette.window
    border.color: Qt.alpha(view.foreground, 0.24)
  }

  component Words: Text {
    textFormat: Text.PlainText
    color: panel.view.foreground
    font.family: panel.view.fontFamily
    font.pixelSize: panel.view.fontBody
  }
  /** A small round-ended button: Close, a choice, a step. */
  component Pill: AbstractButton {
    id: pill
    property bool on: false
    property real pad: 11 * panel.unit
    implicitHeight: 26 * panel.unit
    implicitWidth: Math.ceil(contentItem.implicitWidth) + pad * 2
    activeFocusOnTab: enabled
    focusPolicy: Qt.StrongFocus
    opacity: enabled ? 1 : 0.4
    onActiveFocusChanged: if (activeFocus && focusReason !== Qt.MouseFocusReason) panel.reveal(pill)
    Keys.onReturnPressed: click()
    Keys.onEnterPressed: click()
    Accessible.name: text
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    contentItem: Words {
      text: pill.text
      font.pixelSize: panel.view.fontBodySmall
      color: pill.on ? panel.view.mineText : panel.view.foreground
      horizontalAlignment: Text.AlignHCenter
      verticalAlignment: Text.AlignVCenter
    }
    background: Rectangle {
      radius: height / 2
      color: pill.on ? panel.view.accent : Qt.alpha(panel.view.foreground, pill.hovered ? 0.18 : 0.08)
      border.width: pill.visualFocus ? 2 : 0
      border.color: pill.on ? panel.view.foreground : panel.view.accent
    }
  }
  component OnOff: AbstractButton {
    id: sw
    implicitWidth: 40 * panel.unit
    implicitHeight: 24 * panel.unit
    activeFocusOnTab: enabled
    focusPolicy: Qt.StrongFocus
    onActiveFocusChanged: if (activeFocus && focusReason !== Qt.MouseFocusReason) panel.reveal(sw)
    Keys.onReturnPressed: click()
    Keys.onEnterPressed: click()
    Accessible.role: Accessible.CheckBox
    Accessible.checked: checked
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    background: Rectangle {
      radius: height / 2
      color: sw.checked ? panel.view.accent : Qt.alpha(panel.view.foreground, 0.2)
      border.width: sw.visualFocus ? 2 : 0
      border.color: sw.checked ? panel.view.foreground : panel.view.accent
      Behavior on color { ColorAnimation { duration: 120 } }
      Rectangle {
        readonly property real gap: 2 * panel.unit
        width: parent.height - gap * 2; height: width; radius: width / 2
        y: gap
        x: sw.checked ? parent.width - width - gap : gap
        color: "#ffffff"
        Behavior on x { NumberAnimation { duration: 120; easing.type: Easing.OutCubic } }
      }
    }
  }

  // ---- one row, by kind
  Component {
    id: switchControl
    OnOff {
      required property var row
      objectName: "blipSetting-" + row.key
      checked: panel.value(row.key) === "on"
      Accessible.name: row.label
      onClicked: panel.put(row.key, checked ? "off" : "on")
    }
  }
  Component {
    id: choiceControl
    Row {
      id: choice
      required property var row
      objectName: "blipSetting-" + row.key
      spacing: 4 * panel.unit
      Repeater {
        model: choice.row.choices
        Pill {
          required property var modelData
          objectName: "blipSetting-" + choice.row.key + "-" + modelData.value
          text: modelData.label
          on: panel.value(choice.row.key) === modelData.value
          Accessible.name: choice.row.label + ": " + text
          onClicked: panel.put(choice.row.key, modelData.value)
        }
      }
    }
  }
  Component {
    id: numberControl
    Row {
      id: number
      required property var row
      readonly property string value: panel.value(row.key)
      readonly property bool plain: value === row.fallback
      objectName: "blipSetting-" + row.key
      spacing: 6 * panel.unit
      Pill {
        visible: !number.plain
        text: "Reset"
        Accessible.name: number.row.label + ": reset"
        onClicked: { more.forceActiveFocus(Qt.MouseFocusReason); panel.put(number.row.key, number.row.fallback) }
      }
      Pill {
        objectName: number.objectName + "-less"
        text: "−"
        pad: 9 * panel.unit
        enabled: Settings.nextStop(number.row.key, number.value, -1) !== number.value
        Accessible.name: number.row.label + ": less"
        onClicked: panel.put(number.row.key, Settings.nextStop(number.row.key, number.value, -1))
      }
      Words {
        width: 54 * panel.unit
        height: parent.height
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        text: number.plain && number.row.none ? number.row.none : number.value + (number.row.key === "ui_font_size" ? "" : "×")
      }
      Pill {
        id: more
        objectName: number.objectName + "-more"
        text: "+"
        pad: 9 * panel.unit
        enabled: Settings.nextStop(number.row.key, number.value, 1) !== number.value
        Accessible.name: number.row.label + ": more"
        onClicked: panel.put(number.row.key, Settings.nextStop(number.row.key, number.value, 1))
      }
    }
  }
  Component {
    id: textControl
    TextField {
      id: words
      required property var row
      readonly property string value: panel.value(row.key)
      property bool refused: false
      objectName: "blipSetting-" + row.key
      width: (row.key === "country_code" ? 64 : 150) * panel.unit
      height: 28 * panel.unit
      padding: 0; leftPadding: 10 * panel.unit; rightPadding: leftPadding
      text: value
      maximumLength: 120
      verticalAlignment: TextInput.AlignVCenter
      color: panel.view.foreground
      selectionColor: panel.view.accent
      font.family: panel.view.fontFamily
      font.pixelSize: panel.view.fontBodySmall
      Accessible.name: row.label
      // the file changed under it: say so, unless somebody is typing here
      onValueChanged: if (!activeFocus) text = value
      onTextEdited: refused = false
      onAccepted: commit()
      onActiveFocusChanged: { if (activeFocus) panel.reveal(words); else { commit(); if (refused) { refused = false; text = value } } }
      function commit() { refused = !panel.put(row.key, text); if (!refused) text = Settings.acceptSetting(row.key, text) }
      background: Rectangle {
        radius: height / 2
        color: Qt.alpha(panel.view.foreground, 0.08)
        border.width: words.activeFocus || words.refused ? 2 : 1
        border.color: words.refused ? panel.view.urgent : words.activeFocus ? panel.view.accent : Qt.alpha(panel.view.foreground, 0.15)
      }
    }
  }

  contentItem: ColumnLayout {
    spacing: 0
    // Up and Down go from one control to the next, as Tab does; a text field keeps its own keys.
    Keys.onPressed: function(event) {
      if (event.key !== Qt.Key_Up && event.key !== Qt.Key_Down) return
      var item = panel.contentItem.Window.activeFocusItem
      if (item) panel.step(item, event.key === Qt.Key_Down)
      event.accepted = true
    }
    RowLayout {
      Layout.fillWidth: true
      Layout.margins: 16 * panel.unit
      Layout.bottomMargin: 10 * panel.unit
      spacing: 8 * panel.unit
      Words { Layout.fillWidth: true; text: "Settings"; font.pixelSize: panel.view.fontTitle; font.bold: true }
      Pill {
        objectName: "blipSettingsFile"
        text: "Open file"
        onClicked: { panel.host.openSettingsFile(); panel.close() }
      }
      Pill { id: closeButton; objectName: "blipSettingsClose"; text: "Close"; onClicked: panel.close() }
    }
    Words {
      objectName: "blipSettingsError"
      visible: panel.error !== ""
      Layout.fillWidth: true
      Layout.leftMargin: 16 * panel.unit; Layout.rightMargin: 16 * panel.unit; Layout.bottomMargin: 8 * panel.unit
      text: panel.error
      color: panel.view.urgent
      font.pixelSize: panel.view.fontBodySmall
      wrapMode: Text.Wrap
    }
    Flickable {
      id: flick
      objectName: "blipSettingsList"
      Layout.fillWidth: true
      Layout.fillHeight: true
      contentWidth: width
      contentHeight: sections.implicitHeight + 16 * panel.unit
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      ScrollBar.vertical: ScrollBar { policy: flick.contentHeight > flick.height ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }
      ColumnLayout {
        id: sections
        x: 16 * panel.unit
        width: flick.width - x * 2
        spacing: 6 * panel.unit
        Repeater {
          model: Settings.SECTIONS
          ColumnLayout {
            id: section
            required property var modelData
            required property int index
            Layout.fillWidth: true
            Layout.topMargin: index > 0 ? 12 * panel.unit : 0
            spacing: 6 * panel.unit
            Words { text: section.modelData.title; color: panel.view.dim; font.pixelSize: panel.view.fontBodySmall; font.bold: true; leftPadding: 4 * panel.unit }
            Rectangle {
              Layout.fillWidth: true
              implicitHeight: rows.implicitHeight
              radius: 12 * panel.unit
              color: Qt.alpha(panel.view.foreground, 0.05)
              Column {
                id: rows
                width: parent.width
                Repeater {
                  model: section.modelData.rows
                  Item {
                    id: entry
                    required property var modelData
                    required property int index
                    readonly property real pad: 12 * panel.unit
                    // side by side when both fit, else the control under its words: the popout goes down to 280
                    readonly property bool stacked: control.width + 130 * panel.unit > width - pad * 3
                    readonly property bool idle: modelData.needs !== undefined && panel.value(modelData.needs) !== "on"
                    width: rows.width
                    height: (stacked ? said.height + 8 * panel.unit + control.height : Math.max(said.height, control.height)) + 18 * panel.unit
                    opacity: idle ? 0.4 : 1
                    Rectangle {
                      visible: entry.index > 0
                      x: entry.pad; width: parent.width - x; height: 1
                      color: Qt.alpha(panel.view.foreground, 0.08)
                    }
                    Column {
                      id: said
                      x: entry.pad
                      y: entry.stacked ? 9 * panel.unit : Math.round((entry.height - height) / 2)
                      width: entry.width - entry.pad * 2 - (entry.stacked ? 0 : control.width + entry.pad)
                      spacing: 1
                      Words { width: parent.width; text: entry.modelData.label; wrapMode: Text.Wrap }
                      Words {
                        visible: text !== ""
                        width: parent.width
                        text: entry.modelData.hint || ""
                        color: panel.view.dim
                        font.pixelSize: panel.view.fontBodySmall
                        wrapMode: Text.Wrap
                      }
                    }
                    Item {
                      id: control
                      enabled: !entry.idle
                      x: entry.stacked ? entry.pad : entry.width - width - entry.pad
                      y: entry.stacked ? said.y + said.height + 8 * panel.unit : Math.round((entry.height - height) / 2)
                      Component.onCompleted: {
                        var kinds = { "switch": switchControl, "choice": choiceControl, "number": numberControl, "text": textControl }
                        made = kinds[entry.modelData.kind].createObject(control, { row: entry.modelData })
                      }
                      property Item made: null
                      width: made ? made.width : 0
                      height: made ? made.height : 0
                    }
                  }
                }
              }
            }
            Words {
              visible: text !== ""
              Layout.fillWidth: true
              Layout.leftMargin: 4 * panel.unit
              text: section.modelData.note || ""
              color: panel.view.dim
              font.pixelSize: panel.view.fontCaption
              wrapMode: Text.Wrap
            }
          }
        }
        Words {
          Layout.fillWidth: true
          Layout.topMargin: 12 * panel.unit
          text: "These are the lines of ~/.config/blip/bridge.conf. The Mac's address and key are changed there."
          color: panel.view.dim
          font.pixelSize: panel.view.fontCaption
          wrapMode: Text.Wrap
        }
      }
    }
  }
}
