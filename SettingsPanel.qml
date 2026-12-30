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
  /** On in the file, and yet the desktop opens these links with something else, or nothing. */
  function unset(key) { return key === "sms_links" && !!host && (host.smsHandler === "other" || host.smsHandler === "none") && value(key) === "on" }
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
  function show() { go(0, false); if (host) { host.confError = ""; if (typeof host.checkSmsHandler === "function") host.checkSmsHandler() } open(); Qt.callLater(function() { closeButton.forceActiveFocus() }) }
  function step(item, forward) {
    var next = item.nextItemInFocusChain(forward)
    if (next) next.forceActiveFocus(forward ? Qt.TabFocusReason : Qt.BacktabFocusReason)
  }

  readonly property real unit: view.fontBody / 12       // the desktop's text size, as the type has it
  parent: view
  width: Math.min(view.width, 520 * unit)
  height: Math.min(view.height, 640 * unit)
  /** Too narrow for the answers of a choice side by side with its words: one button that opens them, as on a Mac. */
  readonly property bool folds: width < 440 * unit
  readonly property bool tight: width < 320 * unit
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
    readonly property alias pointed: pointer.hovered
    HoverHandler { id: pointer; cursorShape: Qt.PointingHandCursor }
    contentItem: Words {
      text: pill.text
      font.pixelSize: panel.view.fontBodySmall
      color: pill.on ? panel.view.mineText : panel.view.foreground
      horizontalAlignment: Text.AlignHCenter
      verticalAlignment: Text.AlignVCenter
      elide: Text.ElideRight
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
    /** It slides for the hand that turns it, and only then: a tab brought up shows how things are. */
    property bool turned: false
    onPressed: turned = true
    implicitWidth: 40 * panel.unit
    implicitHeight: 24 * panel.unit
    activeFocusOnTab: enabled
    focusPolicy: Qt.StrongFocus
    Keys.onReturnPressed: { turned = true; click() }
    Keys.onEnterPressed: { turned = true; click() }
    Accessible.role: Accessible.CheckBox
    Accessible.checked: checked
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    background: Rectangle {
      radius: height / 2
      color: sw.checked ? panel.view.accent : Qt.alpha(panel.view.foreground, 0.2)
      border.width: sw.visualFocus ? 2 : 0
      border.color: sw.checked ? panel.view.foreground : panel.view.accent
      Behavior on color { enabled: sw.turned; ColorAnimation { duration: 120 } }
      Rectangle {
        objectName: "blipSettingKnob"
        readonly property real gap: 2 * panel.unit
        width: parent.height - gap * 2; height: width; radius: width / 2
        y: gap
        x: sw.checked ? parent.width - width - gap : gap
        color: "#ffffff"
        Behavior on x { enabled: sw.turned; NumberAnimation { duration: 120; easing.type: Easing.OutCubic } }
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
  /** One answer of a choice. Pointed at, or reached by key, it says what it means before it is taken. */
  component Answer: Pill {
    id: answer
    required property var modelData
    required property var row
    signal lookedAt(string value, bool now)
    readonly property bool looked: visible && (pointed || visualFocus)
    text: modelData.label
    rest: "transparent"
    on: panel.value(row.key) === modelData.value
    enabled: panel.can(row.key, modelData.value)
    Accessible.name: row.label + ": " + text
    Accessible.description: modelData.hint || ""
    onLookedChanged: lookedAt(modelData.value, looked)
    onClicked: panel.put(row.key, modelData.value)
  }
  Component {
    id: choiceControl
    Item {
      id: choice
      required property var row
      // more than three are never side by side: they would leave their words no room
      readonly property bool folded: panel.folds || row.choices.length > 3
      property string looked: ""
      function look(value, now) { if (now) looked = value; else if (looked === value) looked = "" }
      objectName: "blipSetting-" + row.key
      width: choice.folded ? now.width : side.width
      height: choice.folded ? now.height : side.height
      // one control with the answer filled in, not buttons beside each other
      Rectangle { visible: side.visible; anchors.fill: side; radius: height / 2; color: Qt.alpha(panel.view.foreground, 0.1) }
      Row {
        id: side
        visible: !choice.folded
        padding: 2 * panel.unit
        Repeater {
          model: choice.row.choices
          Answer { row: choice.row; objectName: "blipSetting-" + row.key + "-" + modelData.value; onLookedAt: function(value, now) { choice.look(value, now) } }
        }
      }
      Pill {
        id: now
        readonly property real mark: 8 * panel.unit
        objectName: choice.objectName + "-now"
        visible: choice.folded
        text: { var v = panel.value(choice.row.key), c = choice.row.choices.filter(function(a) { return a.value === v })[0]; return c ? c.label : "Choose" }
        rightPadding: mark + 14 * panel.unit
        leftPadding: 11 * panel.unit
        // as wide as its longest answer, so the words beside it keep their lines and the answers open over the button alone
        width: { var w = 0; for (var i = 0; i < choices.count; i++) { var c = choices.itemAt(i); if (c) w = Math.max(w, c.implicitWidth - c.pad * 2) } return Math.min(w + leftPadding + rightPadding, list.width * 0.45) }
        Accessible.name: choice.row.label + ": " + text
        onClicked: answers.open()
        // two strokes, as the emoji category's box has
        Repeater {
          model: [45, -45]
          Rectangle {
            required property int modelData
            required property int index
            width: now.mark * 0.7; height: 1.5; radius: height / 2
            x: now.width - 10 * panel.unit - now.mark / 2 - width / 2 + (index === 0 ? -1 : 1) * width * 0.35
            y: now.height / 2 - height / 2
            rotation: modelData
            antialiasing: true
            color: Qt.alpha(panel.view.foreground, 0.7)
          }
        }
      }
      Popup {
        id: answers
        objectName: choice.objectName + "-answers"
        parent: now
        focus: true
        padding: 4 * panel.unit
        width: now.width
        closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
        // over the button, and inside the sheet. Its own height is not there yet the first time.
        onAboutToShow: {
          var at = now.mapToItem(panel.contentItem, 0, 0).y, edge = 4 * panel.unit, high = now.height * choices.count + padding * 2
          y = Math.max(edge - at, Math.min(panel.height - edge - at - high, (now.height - high) / 2))
        }
        onOpened: { var a = null; for (var i = 0; i < choices.count; i++) if (choices.itemAt(i).enabled && (!a || choices.itemAt(i).on)) a = choices.itemAt(i); if (a) a.forceActiveFocus(Qt.TabFocusReason) }
        onClosed: choice.looked = ""
        background: Rectangle { radius: 14 * panel.unit; color: panel.palette.window; border.color: Qt.alpha(panel.view.foreground, 0.24) }
        contentItem: Column {
          Keys.onPressed: function(event) {
            if (event.key !== Qt.Key_Up && event.key !== Qt.Key_Down) return
            var by = event.key === Qt.Key_Down ? 1 : -1, i = 0
            while (i < choices.count && !choices.itemAt(i).activeFocus) i++
            for (i += by; i >= 0 && i < choices.count; i += by) if (choices.itemAt(i).enabled) { choices.itemAt(i).forceActiveFocus(Qt.TabFocusReason); break }
            event.accepted = true
          }
          Repeater {
            id: choices
            model: choice.row.choices
            Answer {
              row: choice.row
              objectName: "blipSetting-" + row.key + "-" + modelData.value + "-folded"
              onLookedAt: function(value, now) { choice.look(value, now) }
              width: answers.availableWidth
              pad: 6 * panel.unit
              onClicked: answers.close()
            }
          }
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
      spacing: (panel.tight ? 3 : 6) * panel.unit
      Pill {
        visible: !number.plain
        text: panel.tight ? "↺" : "Reset"
        pad: (panel.tight ? 7 : 11) * panel.unit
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
        width: (panel.tight ? 44 : 54) * panel.unit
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
      width: Math.min((row.key === "country_code" ? 64 : 150) * panel.unit, list.width * 0.45)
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
            readonly property var answers: modelData.choices || []
            /** What the answer looked at means, else the one that is chosen. */
            readonly property bool unset: panel.unset(modelData.key)
            readonly property string hint: {
              if (unset) return panel.host.smsHandler === "other" ? "Another app opens these links on this computer now. “Set up” makes it Blip." : "On, but this computer does not open these links in Blip yet."
              var v = answers.length ? (control.made && control.made.looked) || panel.value(modelData.key) : "", c = answers.filter(function(a) { return a.value === v })[0]
              return (c && c.hint) || modelData.hint || ""
            }
            readonly property bool idle: modelData.needs !== undefined && panel.value(modelData.needs) !== "on"
            width: list.width
            height: Math.max(said.height, control.height) + 14 * panel.unit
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
              y: Math.round((entry.height - height) / 2)
              width: entry.width - entry.pad * 2 - (control.width === 0 ? 0 : control.width + entry.pad) - (entry.unset ? fix.width + 8 * panel.unit : 0)
              spacing: 1
              Words { visible: text !== ""; width: parent.width; text: entry.modelData.label; wrapMode: Text.Wrap }
              Item {
                // in the smallest popout a choice's words would be a page by themselves
                visible: entry.hint !== "" && !(entry.answers.length > 0 && panel.roomHigh < 200 * panel.unit)
                width: parent.width
                // room for the longest of them, so looking at another answer moves nothing
                height: { var h = means.implicitHeight; for (var i = 0; i < sizes.count; i++) { var t = sizes.itemAt(i); if (t) h = Math.max(h, t.implicitHeight) } return h }
                component Hint: Words { width: parent ? parent.width : 0; color: panel.view.dim; font.pixelSize: panel.view.fontBodySmall; wrapMode: Text.Wrap }
                Hint { id: means; objectName: "blipSettingHint-" + entry.modelData.key; text: entry.hint }
                Repeater { id: sizes; model: entry.answers; Hint { required property var modelData; opacity: 0; Accessible.ignored: true; text: modelData.hint || "" } }
              }
            }
            Pill {
              id: fix
              objectName: "blipSettingFix-" + entry.modelData.key
              visible: entry.unset
              text: "Set up"
              Accessible.name: entry.modelData.label + ": set up"
              x: control.x - width - 8 * panel.unit
              y: Math.round((entry.height - height) / 2)
              onClicked: { control.made.forceActiveFocus(Qt.MouseFocusReason); panel.host.setSetting(entry.modelData.key, "on") }      // on already: said again, it is set up again
            }
            Item {
              id: control
              enabled: !entry.idle
              x: entry.width - width - entry.pad
              y: Math.round((entry.height - height) / 2)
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
