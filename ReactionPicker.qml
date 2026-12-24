import QtQuick
import QtQuick.Controls
import QtQuick.Effects
import "TapbackActions.mjs" as TapbackActions
import "EmojiPicker.mjs" as EmojiPicker

// Reusable picker: reactions emit a kind, composer insertion emits the glyph.
// Search/category/identity policy lives in tapback-actions.ts. GridView only
// instantiates visible cells, even with the complete Unicode catalogue open.
Control {
  id: picker
  objectName: "blipReactionPicker"
  implicitWidth: 302
  implicitHeight: column.implicitHeight
  padding: 0
  property bool expanded: false
  property bool showClassics: true
  property bool busy: false
  property string currentKind: ""
  property bool keyHints: false
  property int cursor: -1
  /** The emoji used lately, in the order they lead the grid (the view's
   *  `emojiFirst`: what was picked, typed by name or sent as a tapback). Under
   *  the classic strip its six are left out: they are right above, and the
   *  same glyph picked from the grid is a different reaction (a custom emoji). */
  property var first: []
  readonly property var lead: !Array.isArray(first) ? [] : !showClassics ? first
    : first.filter(function(e) { return TapbackActions.tapbackKind(e) === "" })
  /** One row of them sits under the classics, a click away as in Messages. */
  readonly property var quick: showClassics ? lead.slice(0, 7) : []
  /** How many cells of that row the arrows can reach: none while the grid is
   *  open over it. `cursor` runs on into them after the strip's seven. */
  readonly property int quickShown: expanded ? 0 : quick.length
  onQuickShownChanged: cursor = TapbackActions.clampTapbackCursor(cursor, quickShown)
  signal chosen(string kind)
  signal emojiChosen(string emoji)
  function choose(kind) {
    if (picker.busy) return
    var emoji = TapbackActions.reactionEmoji(kind)
    if (!emoji) return
    picker.chosen(kind)
    picker.emojiChosen(emoji)
  }
  /** The smiley at the end: a click, Enter on it, or 0. */
  function toggleCatalogue() {
    expanded = !expanded
    if (expanded) search.forceActiveFocus()
  }
  function reset(keyboard) {
    expanded = !showClassics
    search.text = ""
    categories.currentIndex = 0
    cursor = TapbackActions.initialTapbackCursor(currentKind, keyboard, quick.map(function(e) { return TapbackActions.emojiKind(e) }))
  }
  Keys.onPressed: function(event) {
    if (search.activeFocus || grid.activeFocus || categories.activeFocus) return
    if (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
    if (event.key === Qt.Key_Left || event.key === Qt.Key_Right) {
      cursor = TapbackActions.moveTapbackCursorRows(cursor, event.key === Qt.Key_Right ? 1 : -1, quickShown)
      event.accepted = true
      return
    }
    // Down from the strip is the row of emoji used lately, and Up comes back.
    // Past either row the key is not taken, so it is the menu's: its own rows
    // are next. The row was there to click and could not be reached by key.
    // With the grid open the next thing down is its search field, and Up from
    // there comes back here: the way in is also the way out.
    if (event.key === Qt.Key_Down && expanded) {
      search.forceActiveFocus()
      event.accepted = true
      return
    }
    if (event.key === Qt.Key_Down || event.key === Qt.Key_Up) {
      var next = TapbackActions.stepTapbackRow(cursor, event.key === Qt.Key_Down ? 1 : -1, quickShown)
      if (next === null) return
      cursor = next
      event.accepted = true
      return
    }
    var marked = cursor >= 0 && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space)
    if (showClassics && (event.text === "0" || marked && cursor === TapbackActions.TAPBACK_STRIP - 1)) {
      if (!busy) toggleCatalogue()
      event.accepted = true
      return
    }
    var kind = !marked ? TapbackActions.tapbackForKey(event.text)
      : cursor >= TapbackActions.TAPBACK_STRIP ? TapbackActions.emojiKind(quick[cursor - TapbackActions.TAPBACK_STRIP] || "")
      : TapbackActions.TAPBACKS[cursor].kind
    if (kind) { event.accepted = true; choose(kind) }
  }
  contentItem: Column {
    id: column
    spacing: 8
    Row {
      visible: picker.showClassics
      width: parent.width
      height: visible ? 40 : 0
      spacing: 2
      Repeater {
        model: 7
        delegate: ToolButton {
          id: classic
          required property int index
          readonly property bool more: index === 6
          readonly property var entry: more ? null : TapbackActions.TAPBACKS[index]
          readonly property bool selected: !more && picker.currentKind === entry.kind
          width: (column.width - 12) / 7
          height: 40
          enabled: !picker.busy
          hoverEnabled: true
          Accessible.name: more ? "More emoji" : (selected ? "Remove " : "React with ") + entry.kind
          ToolTip.visible: hovered
          ToolTip.text: Accessible.name
          background: Rectangle {
            radius: 8   // one marker for both rows
            color: classic.selected ? Qt.alpha(picker.palette.highlight, 0.3)
              : classic.hovered && !classic.more ? Qt.alpha(picker.palette.windowText, 0.10) : "transparent"
            border.width: picker.activeFocus && picker.cursor === classic.index ? 2 : 0
            border.color: picker.palette.highlight
          }
          contentItem: Text {
            text: classic.more ? "" : classic.entry.emoji
            textFormat: Text.PlainText
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            font.pixelSize: 25
            color: picker.palette.windowText
            opacity: picker.busy ? 0.4 : 1
          }
          // Every other emoji, as Messages draws it: the composer's own plain smiley, in one colour,
          // so it reads as the way to more of them and not as one of them.
          Loader {
            objectName: "reactionMore"
            active: classic.more
            anchors.centerIn: parent
            width: 22
            height: 22
            opacity: picker.busy ? 0.4 : classic.hovered || picker.expanded ? 1 : 0.8
            sourceComponent: Item {
              Image {
                id: smiley
                anchors.fill: parent
                source: Qt.resolvedUrl("icons/smiley.svg")
                sourceSize: Qt.size(88, 88)
                mipmap: true
                visible: false
              }
              MultiEffect {
                anchors.fill: smiley
                source: smiley
                colorization: 1
                colorizationColor: picker.palette.windowText
              }
            }
          }
          Text {
            visible: picker.keyHints
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.rightMargin: 3
            anchors.bottomMargin: 2
            text: classic.more ? "0" : String(classic.index + 1)
            textFormat: Text.PlainText
            font.pixelSize: 9
            color: picker.palette.windowText
          }
          onClicked: {
            if (more) picker.toggleCatalogue()
            else picker.choose(entry.kind)
          }
        }
      }
    }
    // The emoji used lately: the first row of what the grid leads with, there
    // without opening it. Away once the grid is open, which starts with them.
    Row {
      objectName: "reactionRecentRow"
      visible: picker.quick.length > 0 && !picker.expanded
      width: parent.width
      height: visible ? 40 : 0
      spacing: 2
      Repeater {
        model: picker.quick
        delegate: ToolButton {
          id: recent
          required property string modelData
          required property int index
          readonly property string kind: TapbackActions.emojiKind(modelData)
          readonly property bool selected: kind !== "" && picker.currentKind === kind
          objectName: "reactionRecent"
          width: (column.width - 12) / 7
          height: 40
          enabled: !picker.busy
          hoverEnabled: true
          ToolTip.visible: hovered && !picker.busy
          ToolTip.text: (selected ? "Remove " : "React with ") + modelData
          Accessible.name: (selected ? "Remove " : "React with ") + modelData
          background: Rectangle {
            radius: 8
            color: recent.selected ? Qt.alpha(picker.palette.highlight, 0.3)
              : recent.hovered ? Qt.alpha(picker.palette.windowText, 0.10) : "transparent"
            border.width: picker.activeFocus && picker.cursor === TapbackActions.TAPBACK_STRIP + recent.index ? 2 : 0
            border.color: picker.palette.highlight
          }
          contentItem: Text {
            text: recent.modelData
            textFormat: Text.PlainText
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            font.pixelSize: 22
            color: picker.palette.windowText
            opacity: picker.busy ? 0.4 : 1
          }
          onClicked: picker.choose(kind)
        }
      }
    }
    Column {
      width: parent.width
      visible: picker.expanded
      height: visible ? implicitHeight : 0
      spacing: 8
      TextField {
        id: search
        objectName: "reactionEmojiSearch"
        width: parent.width
        placeholderText: "Search or paste an emoji"
        font: picker.font
        palette: picker.palette
        color: picker.palette.windowText
        placeholderTextColor: Qt.alpha(picker.palette.windowText, 0.45)
        background: Rectangle {
          radius: 8
          color: Qt.alpha(picker.palette.windowText, 0.06)
          border.width: 1
          border.color: search.activeFocus ? picker.palette.highlight : Qt.alpha(picker.palette.windowText, 0.12)
        }
        maximumLength: 160
        selectByMouse: true
        Accessible.name: "Search emoji"
        Keys.onDownPressed: if (grid.count > 0) { grid.currentIndex = 0; grid.forceActiveFocus() }
        // back up to the strip, onto the button that opened this
        Keys.onUpPressed: function(event) {
          if (!picker.showClassics) { event.accepted = false; return }
          picker.cursor = TapbackActions.TAPBACK_STRIP - 1
          picker.forceActiveFocus()
        }
        onAccepted: if (grid.count > 0) picker.choose(grid.model[0].kind)
        onTextChanged: grid.currentIndex = -1
      }
      ComboBox {
        id: categories
        width: parent.width
        model: TapbackActions.EMOJI_GROUPS
        font: picker.font
        palette.buttonText: picker.palette.windowText
        palette.button: picker.palette.window
        palette.text: picker.palette.windowText
        palette.base: picker.palette.window
        palette.window: picker.palette.window
        palette.highlight: picker.palette.highlight
        background: Rectangle {
          radius: 8
          color: Qt.alpha(picker.palette.windowText, 0.06)
          border.color: Qt.alpha(picker.palette.windowText, 0.12)
        }
        Accessible.name: "Emoji category"
      }
      GridView {
        id: grid
        objectName: "reactionEmojiGrid"
        width: parent.width
        height: 220
        clip: true
        // whole pixels: a seventh of 302 comes out a hair too wide, and six fitted where the keys count seven
        cellWidth: Math.floor(width / 7)
        cellHeight: 42
        model: picker.expanded ? EmojiPicker.composerEmoji(search.text, categories.currentText || "All", picker.lead) : []
        currentIndex: -1
        keyNavigationEnabled: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
        Keys.onReturnPressed: if (currentIndex >= 0) picker.choose(model[currentIndex].kind)
        Keys.onEnterPressed: if (currentIndex >= 0) picker.choose(model[currentIndex].kind)
        Keys.onEscapePressed: search.forceActiveFocus()
        // Left and Right are the view's own. Up and Down are EmojiPicker.stepGrid,
        // because the view's own stop where a way on exists: Up from the top row
        // (the search field is there) and Down over a short last row.
        Keys.onUpPressed: {
          var up = EmojiPicker.stepGrid(currentIndex, -1, count, 7)
          if (up === EmojiPicker.GRID_ABOVE) search.forceActiveFocus()
          else { currentIndex = up; positionViewAtIndex(up, GridView.Contain) }
        }
        Keys.onDownPressed: function(event) {
          var down = EmojiPicker.stepGrid(currentIndex, 1, count, 7)
          // below the last row the key is not the grid's: in the menu its own rows are next
          if (down === EmojiPicker.GRID_BELOW) { event.accepted = false; return }
          currentIndex = down
          positionViewAtIndex(down, GridView.Contain)
        }
        delegate: ToolButton {
          required property var modelData
          required property int index
          width: grid.cellWidth
          height: grid.cellHeight
          enabled: !picker.busy
          hoverEnabled: true
          Accessible.name: modelData.name
          ToolTip.visible: hovered
          ToolTip.text: modelData.name
          background: Rectangle {
            radius: 8
            color: parent.modelData.kind === picker.currentKind ? Qt.alpha(picker.palette.highlight, 0.3)
              : parent.hovered ? Qt.alpha(picker.palette.windowText, 0.10) : "transparent"
            border.width: grid.activeFocus && grid.currentIndex === parent.index ? 2 : 0
            border.color: picker.palette.highlight
          }
          contentItem: Text {
            text: parent.modelData.emoji
            textFormat: Text.PlainText
            font.pixelSize: 25
            color: picker.palette.windowText
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
          }
          onClicked: picker.choose(modelData.kind)
        }
        Text {
          anchors.centerIn: parent
          visible: grid.count === 0
          text: "No matching emoji"
          textFormat: Text.PlainText
          color: picker.palette.windowText
          font: picker.font
        }
      }
      Text {
        visible: picker.showClassics
        width: parent.width
        text: "Custom reactions depend on the Mac’s available emoji."
        textFormat: Text.PlainText
        wrapMode: Text.WordWrap
        color: Qt.alpha(picker.palette.windowText, 0.65)
        font.pixelSize: Math.max(10, picker.font.pixelSize - 2)
      }
    }
  }
}
