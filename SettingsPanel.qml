import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "Settings.mjs" as Settings

// Blip's settings: ~/.config/blip/bridge.conf, drawn. The host holds the file's text (BarWidget.confText,
// read again whenever the file changes) and writes one key at a time (settings-store.ts), so what is on
// show is what the file says, whoever wrote it. There is no Save, and nothing is kept here. One row is
// half in the file: unknown senders, whose other half is Messages' own switch (BarWidget.macScreening).
Popup {
  id: panel
  required property var view
  readonly property var host: view.hostWidget
  readonly property string conf: host ? String(host.confText || "") : ""
  // what was asked for and is on its way to the file
  readonly property var pending: host && host.confPending || ({})
  readonly property string error: host ? String(host.confError || "") : ""
  readonly property string screening: host ? String(host.screeningAsked || host.macScreening || "") : ""
  function value(key) {
    if (key === "unknown_senders") return Settings.unknownSenders(value("hide_unknown"), screening)
    return pending[key] !== undefined ? pending[key] : Settings.settingValue(conf, key)
  }
  /** With no word from the Mac, or older tools on it, there is no switch to turn. Letting them back in is a line of the file. */
  function can(key, value) { return key !== "unknown_senders" || value === "out" || screening !== "" || panel.value("hide_unknown") === "on" }
  function put(key, value) {
    if (key === "unknown_senders") {
      var ask = Settings.askUnknownSenders(value)
      if (!ask || !host) return false
      put("hide_unknown", ask.hide)
      if (ask.screening !== "") host.setMacScreening(ask.screening)
      return true
    }
    var v = Settings.acceptSetting(key, value)
    if (v === null || !host) return false
    if (v !== panel.value(key)) host.setSetting(key, v)
    return true
  }
  // ---- where we are. Nothing here scrolls: a tab's rows are dealt into pages of what fits (`pageOf`), and
  // on a sheet too narrow for the tabs one stepper walks every page of every tab.
  property int tab: 0
  property int page: 0
  property var pageOf: []
  readonly property int pages: pageOf.length ? pageOf[pageOf.length - 1] + 1 : 1
  readonly property real roomHigh: frame.height      // of the rows and the arrows under them
  onRoomHighChanged: deal()
  function deal() {
    var at = [], p = 0, used = 0, all = 0
    for (var n = 0; n < rows.count; n++) { if (!rows.itemAt(n)) return; all += rows.itemAt(n).height }
    // The arrows take room themselves, and only a tab that needs them gives it.
    var room = all <= roomHigh || tabs.narrow ? roomHigh : roomHigh - pager.takes
    for (var i = 0; i < rows.count; i++) {
      var entry = rows.itemAt(i)
      if (used > 0 && used + entry.height > room) { p++; used = 0 }
      entry.place = used
      used += entry.height
      at.push(p)
    }
    pageOf = at
    page = Math.min(page, pages - 1)
  }
  function go(to, last) { tab = to; page = 0; deal(); if (last) page = pages - 1 }
  function turn(by) {
    if (page + by >= 0 && page + by < pages) { page += by; return }
    go((tab + by + Settings.SECTIONS.length) % Settings.SECTIONS.length, by < 0)
  }
  function show() { go(0, false); if (host) host.confError = ""; open(); Qt.callLater(function() { closeButton.forceActiveFocus() }) }
  function step(item, forward) {
    var next = item.nextItemInFocusChain(forward)
    if (next) next.forceActiveFocus(forward ? Qt.TabFocusReason : Qt.BacktabFocusReason)
  }

  readonly property real unit: view.fontBody / 12       // the desktop's text size, as the type has it
  parent: view
  width: Math.min(view.width, 520 * unit)
  height: Math.min(view.height, 640 * unit)
  readonly property real edge: (height < 400 * unit ? 10 : 16) * unit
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
    property color rest: Qt.alpha(panel.view.foreground, 0.08)
    implicitHeight: 26 * panel.unit
    implicitWidth: Math.ceil(contentItem.implicitWidth) + pad * 2
    activeFocusOnTab: enabled
    focusPolicy: Qt.StrongFocus
    opacity: enabled ? 1 : 0.4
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
      color: pill.on ? panel.view.accent : pill.hovered ? Qt.alpha(panel.view.foreground, 0.18) : pill.rest
      border.width: pill.visualFocus ? 2 : 0
      border.color: pill.on ? panel.view.foreground : panel.view.accent
    }
  }
  /** A tab is words on a line, the one in front underlined: a filled pill is an answer, not a place. */
  component Tab: AbstractButton {
    id: tabButton
    property bool on: false
    implicitHeight: 30 * panel.unit
    implicitWidth: Math.ceil(boldest.implicitWidth)
    activeFocusOnTab: true
    focusPolicy: Qt.StrongFocus
    Keys.onReturnPressed: click()
    Keys.onEnterPressed: click()
    Accessible.role: Accessible.PageTab
    Accessible.name: text
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    Words { id: boldest; visible: false; text: tabButton.text; font.weight: Font.DemiBold }   // so nothing shifts when it is chosen
    contentItem: Words {
      text: tabButton.text
      font.weight: tabButton.on ? Font.DemiBold : Font.Normal
      color: tabButton.on || tabButton.hovered ? panel.view.foreground : panel.view.dim
      horizontalAlignment: Text.AlignHCenter
      verticalAlignment: Text.AlignVCenter
    }
    background: Rectangle {
      radius: 6 * panel.unit
      color: "transparent"
      border.width: tabButton.visualFocus ? 2 : 0
      border.color: panel.view.accent
      Rectangle {
        visible: tabButton.on
        anchors.bottom: parent.bottom
        width: parent.width; height: 2 * panel.unit; radius: height / 2
        color: panel.view.accent
      }
    }
  }
  component OnOff: AbstractButton {
    id: sw
    implicitWidth: 40 * panel.unit
    implicitHeight: 24 * panel.unit
    activeFocusOnTab: enabled
    focusPolicy: Qt.StrongFocus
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
    Grid {
      id: choice
      required property var row
      // side by side, or under each other where the answers are longer than the sheet is wide
      readonly property real room: list.width - 24 * panel.unit
      readonly property bool tall: { var w = padding * 2; for (var i = 0; i < answers.count; i++) { var a = answers.itemAt(i); w += a ? a.implicitWidth : 0 } return w > room }
      objectName: "blipSetting-" + row.key
      padding: 2 * panel.unit
      columns: tall ? 1 : row.choices.length
      // one control with the answer filled in, not buttons beside each other
      Rectangle { parent: choice.parent; z: -1; width: choice.width; height: choice.height; radius: choice.tall ? 15 * panel.unit : height / 2; color: Qt.alpha(panel.view.foreground, 0.1) }
      Repeater {
        id: answers
        model: choice.row.choices
        Pill {
          required property var modelData
          objectName: "blipSetting-" + choice.row.key + "-" + modelData.value
          text: modelData.label
          rest: "transparent"
          pad: (panel.width < 320 * panel.unit ? 6 : 11) * panel.unit   // three side by side in the smallest popout
          width: choice.tall ? choice.room - choice.padding * 2 : implicitWidth
          on: panel.value(choice.row.key) === modelData.value
          enabled: panel.can(choice.row.key, modelData.value)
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
      onActiveFocusChanged: if (!activeFocus) { commit(); if (refused) { refused = false; text = value } }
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
      if (event.key === Qt.Key_PageDown || event.key === Qt.Key_PageUp) {
        closeButton.forceActiveFocus(Qt.TabFocusReason)   // the row that has the keyboard is about to go
        panel.turn(event.key === Qt.Key_PageDown ? 1 : -1)
      }
      else if (event.key === Qt.Key_Up || event.key === Qt.Key_Down) {
        var item = panel.contentItem.Window.activeFocusItem
        if (item) panel.step(item, event.key === Qt.Key_Down)
      } else return
      event.accepted = true
    }
    RowLayout {
      Layout.fillWidth: true
      Layout.margins: panel.edge
      Layout.bottomMargin: 8 * panel.unit
      spacing: 8 * panel.unit
      Words { objectName: "blipSettingsTitle"; Layout.fillWidth: true; text: "Settings"; font.pixelSize: panel.view.fontTitle; font.bold: true; elide: Text.ElideRight }
      Pill {
        objectName: "blipSettingsFile"
        text: "Open file"
        onClicked: { panel.host.openSettingsFile(); panel.close() }
      }
      Pill {   // a mark, not a word: in a narrow popout the word cut the title off
        id: closeButton
        objectName: "blipSettingsClose"
        implicitWidth: implicitHeight
        Accessible.name: "Close"
        onClicked: panel.close()
        contentItem: Item {
          Repeater {
            model: [45, -45]
            Rectangle {
              required property int modelData
              anchors.centerIn: parent
              width: 13 * panel.unit; height: 2 * panel.unit; radius: height / 2
              rotation: modelData; antialiasing: true
              color: panel.view.foreground
            }
          }
        }
      }
    }
    Item {
      id: tabs
      readonly property bool narrow: tabRow.implicitWidth > width
      Layout.fillWidth: true
      Layout.leftMargin: panel.edge; Layout.rightMargin: panel.edge; Layout.bottomMargin: 8 * panel.unit
      implicitHeight: 30 * panel.unit
      Rectangle {
        visible: !tabs.narrow
        anchors.bottom: parent.bottom
        width: parent.width; height: 1
        color: Qt.alpha(panel.view.foreground, 0.12)
      }
      Row {
        id: tabRow
        visible: !tabs.narrow
        spacing: 16 * panel.unit
        Repeater {
          model: Settings.SECTIONS
          Tab {
            required property var modelData
            required property int index
            objectName: "blipSettingsTab-" + index
            text: modelData.title
            on: panel.tab === index
            onClicked: panel.go(index, false)
          }
        }
      }
      RowLayout {
        visible: tabs.narrow
        anchors.fill: parent
        Pill { objectName: "blipSettingsBack"; text: "‹"; Accessible.name: "Previous settings"; onClicked: panel.turn(-1) }
        Words {
          objectName: "blipSettingsWhere"
          Layout.fillWidth: true
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          text: Settings.SECTIONS[panel.tab].title + (panel.pages > 1 ? " " + (panel.page + 1) + "/" + panel.pages : "")
        }
        Pill { objectName: "blipSettingsOn"; text: "›"; Accessible.name: "More settings"; onClicked: panel.turn(1) }
      }
    }
    Words {
      objectName: "blipSettingsError"
      visible: panel.error !== ""
      Layout.fillWidth: true
      Layout.leftMargin: panel.edge; Layout.rightMargin: panel.edge; Layout.bottomMargin: 8 * panel.unit
      text: panel.error
      color: panel.view.urgent
      font.pixelSize: panel.view.fontBodySmall
      wrapMode: Text.Wrap
    }
    // Its height is the same with the arrows and without, or a tab is dealt by the room the last one left.
    Item {
      id: frame
      Layout.fillWidth: true
      Layout.fillHeight: true
      Layout.leftMargin: panel.edge; Layout.rightMargin: panel.edge
      Item {
        id: list
        objectName: "blipSettingsList"
        anchors { left: parent.left; right: parent.right; top: parent.top }
        height: parent.height - (pager.visible ? pager.takes : 0)
        clip: true
        Rectangle {
          width: parent.width
          height: { var h = 0; for (var i = 0; i < rows.count; i++) { var e = rows.itemAt(i); if (e && e.here) h = Math.max(h, e.place + e.height) } return h }
          radius: 12 * panel.unit
          color: Qt.alpha(panel.view.foreground, 0.05)
        }
        Repeater {
          id: rows
          // a tab's note is its last row, so it is dealt a place like the others
          model: { var s = Settings.SECTIONS[panel.tab]; return s.note ? s.rows.concat([{ kind: "note", label: "", hint: s.note }]) : s.rows }
          onItemAdded: Qt.callLater(panel.deal)
          Item {
            id: entry
            required property var modelData
            required property int index
            property real place: 0
            readonly property bool here: panel.pageOf[index] === panel.page
            readonly property real pad: 12 * panel.unit
            // side by side when both fit, else the control under its words: the popout goes down to 280
            readonly property bool stacked: modelData.wide === true || control.width + 130 * panel.unit > width - pad * 3
            readonly property bool idle: modelData.needs !== undefined && panel.value(modelData.needs) !== "on"
            width: list.width
            height: (stacked ? said.height + 6 * panel.unit + control.height : Math.max(said.height, control.height)) + 14 * panel.unit
            onHeightChanged: Qt.callLater(panel.deal)
            y: place
            // not `visible`: a hidden Column has no height, and the height is what deals the pages
            enabled: here
            opacity: !here ? 0 : idle ? 0.4 : 1
            Rectangle {
              visible: entry.place > 0
              x: entry.pad; width: parent.width - x; height: 1
              color: Qt.alpha(panel.view.foreground, 0.08)
            }
            Column {
              id: said
              x: entry.pad
              y: entry.stacked ? 7 * panel.unit : Math.round((entry.height - height) / 2)
              width: entry.width - entry.pad * 2 - (entry.stacked || control.width === 0 ? 0 : control.width + entry.pad)
              spacing: 1
              Words { visible: text !== ""; width: parent.width; text: entry.modelData.label; wrapMode: Text.Wrap }
              Words {
                // in the smallest popout the answers under each other are a page by themselves
                visible: text !== "" && !(entry.modelData.wide === true && panel.roomHigh < 200 * panel.unit)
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
              y: entry.stacked ? said.y + said.height + 6 * panel.unit : Math.round((entry.height - height) / 2)
              Component.onCompleted: {
                var kinds = { "switch": switchControl, "choice": choiceControl, "number": numberControl, "text": textControl, "mac": choiceControl }
                if (kinds[entry.modelData.kind]) made = kinds[entry.modelData.kind].createObject(control, { row: entry.modelData })
              }
              property Item made: null
              width: made ? made.width : 0
              height: made ? made.height : 0
            }
          }
        }
      }
      RowLayout {
        id: pager
        visible: !tabs.narrow && panel.pages > 1
        readonly property real takes: implicitHeight + 6 * panel.unit
        anchors { bottom: parent.bottom; horizontalCenter: parent.horizontalCenter }
        Pill { text: "‹"; Accessible.name: "Previous settings"; onClicked: panel.turn(-1) }
        Words { text: (panel.page + 1) + " of " + panel.pages }
        Pill { objectName: "blipSettingsNext"; text: "›"; Accessible.name: "More settings"; onClicked: panel.turn(1) }
      }
    }
    Words {
      visible: panel.height >= 400 * panel.unit
      Layout.fillWidth: true
      Layout.leftMargin: panel.edge; Layout.rightMargin: panel.edge; Layout.topMargin: 8 * panel.unit
      text: (Settings.SECTIONS[panel.tab].rows.some(function(r) { return r.kind === "mac" }) ? "Apart from Messages' own switch, these" : "These")
        + " are lines of ~/.config/blip/bridge.conf. The Mac's address, its key and automation are changed there."
      color: panel.view.dim
      font.pixelSize: panel.view.fontCaption
      wrapMode: Text.Wrap
    }
    Item { implicitHeight: panel.edge }
  }
}
