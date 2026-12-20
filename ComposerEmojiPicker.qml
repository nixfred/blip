import QtQuick
import QtQuick.Controls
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
  property bool busy: false
  property string currentKind: ""
  signal emojiChosen(string emoji)
  /** The emoji used lately, in the order they lead the list (the view's
   *  `emojiFirst`). The `:name` matches arrive already ordered by them. */
  property var first: []
  function choose(kind) {
    if (!picker.busy && kind.indexOf("emoji:") === 0) picker.emojiChosen(kind.slice(6))
  }
  // ---- the composer's `:name` suggestions. The same popup and grid, but the
  // DRAFT keeps the keyboard: no search field or category, nothing in here
  // takes focus, and the first match is selected.
  property bool suggesting: false
  /** The matches for the name being typed: {emoji, name, kind, code}. */
  property var suggestions: []
  readonly property int columns: 7
  readonly property var suggested: suggesting && grid.currentIndex >= 0 && grid.currentIndex < grid.count
    ? grid.model[grid.currentIndex] : null
  /** An arrow key from the draft. Rows are `columns` wide; Down from the row
   *  above a short last row lands on the last match. */
  function moveSuggestion(key) {
    var n = grid.count
    if (!suggesting || n === 0) return
    var i = Math.max(0, grid.currentIndex)
    if (key === Qt.Key_Left) i = Math.max(0, i - 1)
    else if (key === Qt.Key_Right) i = Math.min(n - 1, i + 1)
    else if (key === Qt.Key_Up || key === Qt.Key_Down) {
      // the same step as the full grid's; nothing is above or below this list, so there the marker stays
      var step = EmojiPicker.stepGrid(i, key === Qt.Key_Down ? 1 : -1, n, columns)
      if (step >= 0) i = step
    }
    grid.currentIndex = i
    grid.positionViewAtIndex(i, GridView.Contain)
  }
  /** Esc on the suggestions: put them away and leave what was typed. */
  signal suggestionDismissed()
  // The draft forwards its keys here (Keys.forwardTo) while the matches show.
  // The arrows move the selection, Tab or Enter inserts it, Esc dismisses;
  // everything else, Shift+Enter's new line included, goes back to the draft.
  Keys.onPressed: function(event) {
    if (!picker.suggesting) return
    var plain = !(event.modifiers & (Qt.ShiftModifier | Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))
    var k = event.key
    if (k === Qt.Key_Escape) picker.suggestionDismissed()
    else if (!picker.suggested) return
    else if (plain && (k === Qt.Key_Tab || k === Qt.Key_Return || k === Qt.Key_Enter)) picker.choose(picker.suggested.kind)
    else if (plain && (k === Qt.Key_Left || k === Qt.Key_Right || k === Qt.Key_Up || k === Qt.Key_Down)) picker.moveSuggestion(k)
    else return
    event.accepted = true
  }
  contentItem: Column {
    id: column
    spacing: 8
    Column {
      width: parent.width
      visible: true
      height: visible ? implicitHeight : 0
      spacing: 8
      Row {
        objectName: "emojiSuggestionHeader"
        visible: picker.suggesting
        width: parent.width
        spacing: 8
        Text {
          objectName: "emojiSuggestionCode"
          width: parent.width - keys.width - parent.spacing
          text: picker.suggested ? ":" + picker.suggested.code + ":" : ""
          textFormat: Text.PlainText
          elide: Text.ElideRight
          color: picker.palette.windowText
          font: picker.font
          Accessible.name: picker.suggested ? picker.suggested.name : ""
        }
        Text {
          id: keys
          text: "Tab or Enter"
          textFormat: Text.PlainText
          color: Qt.alpha(picker.palette.windowText, 0.45)
          font: picker.font
          Accessible.ignored: true
        }
      }
      TextField {
        id: search
        objectName: "reactionEmojiSearch"
        visible: !picker.suggesting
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
        onAccepted: if (grid.count > 0) picker.choose(grid.model[0].kind)
        onTextChanged: grid.currentIndex = -1
      }
      ComboBox {
        id: categories
        visible: !picker.suggesting
        width: parent.width
        model: EmojiPicker.EMOJI_GROUPS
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
        // suggestions take only the rows they fill, up to the picker's five
        height: picker.suggesting
          ? Math.min(220, Math.max(1, Math.ceil(count / picker.columns)) * cellHeight)
          : Math.max(84, Math.min(220, picker.height > 0 ? picker.height - search.height - categories.height - 32 : 220))
        clip: true
        cellWidth: width / picker.columns
        cellHeight: 42
        model: picker.suggesting ? picker.suggestions
          : EmojiPicker.composerEmoji(search.text, categories.currentText || "All", picker.first)
        currentIndex: -1
        // every new set of matches starts on the closest one
        onModelChanged: if (picker.suggesting && count > 0) { currentIndex = 0; positionViewAtBeginning() }
        keyNavigationEnabled: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
        Keys.onReturnPressed: if (currentIndex >= 0) picker.choose(model[currentIndex].kind)
        Keys.onEnterPressed: if (currentIndex >= 0) picker.choose(model[currentIndex].kind)
        Keys.onEscapePressed: search.forceActiveFocus()
        // Left and Right are the view's own. Up and Down are EmojiPicker.stepGrid:
        // Up from the top row goes back to the search field, and Down over a short
        // last row lands on its last cell, where the view's own would stop.
        Keys.onUpPressed: {
          var up = EmojiPicker.stepGrid(currentIndex, -1, count, picker.columns)
          if (up === EmojiPicker.GRID_ABOVE) search.forceActiveFocus()
          else { currentIndex = up; positionViewAtIndex(up, GridView.Contain) }
        }
        Keys.onDownPressed: {
          var down = EmojiPicker.stepGrid(currentIndex, 1, count, picker.columns)
          if (down >= 0) { currentIndex = down; positionViewAtIndex(down, GridView.Contain) }
        }
        delegate: ToolButton {
          required property var modelData
          required property int index
          width: grid.cellWidth
          height: grid.cellHeight
          enabled: !picker.busy
          hoverEnabled: true
          // a click on a suggestion must leave the keyboard in the draft
          focusPolicy: picker.suggesting ? Qt.NoFocus : Qt.StrongFocus
          Accessible.name: modelData.name
          ToolTip.visible: hovered
          ToolTip.text: modelData.name
          background: Rectangle {
            radius: 8
            readonly property bool chosen: picker.suggesting && grid.currentIndex === parent.index
            color: parent.modelData.kind === picker.currentKind || chosen ? Qt.alpha(picker.palette.highlight, 0.3)
              : parent.hovered ? Qt.alpha(picker.palette.windowText, 0.10) : "transparent"
            border.width: chosen || (grid.activeFocus && grid.currentIndex === parent.index) ? 2 : 0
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

    }
  }
}
