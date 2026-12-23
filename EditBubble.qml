import QtQuick

// A message being edited, where it stands: its bubble is the field, as in Messages. ✕ or Esc gives
// the edit up, ✓ or Enter saves it. The words are the view's to keep (`changed`), because a reload
// builds every bubble again, this one included, and it then starts from those.
Rectangle {
  id: edit
  property string words: ""       // what it starts with; the caret goes to `caret`, or to the end
  property int caret: -1
  property bool takeKeys: true
  property bool busy: false       // on its way to the Mac: shown, and not to be changed
  property bool ready: input.text.trim() !== ""
  property color foreground: "white"
  property color accent: "#0a84ff"
  property string fontFamily: ""
  property int fontSize: 12
  property real unit: 1
  readonly property alias field: input
  signal changed(string text, int caret)
  signal keysChanged(bool has)
  signal saveRequested(string text)
  signal cancelRequested()
  onBusyChanged: if (!busy && takeKeys) input.forceActiveFocus()
  function save() { if (!busy && ready) saveRequested(input.text.trim()) }

  implicitHeight: Math.ceil(input.contentHeight) + 14 * unit
  radius: 16 * unit
  color: "transparent"
  border.width: 1
  border.color: Qt.rgba(foreground.r, foreground.g, foreground.b, 0.35)

  component RoundKey: Rectangle {
    id: key
    property string glyph: ""
    property string label: ""
    property color ink: "white"
    signal clicked()
    width: 22 * edit.unit; height: width; radius: width / 2
    opacity: enabled ? 1 : 0.4
    Accessible.role: Accessible.Button
    Accessible.name: label
    Accessible.onPressAction: key.clicked()
    Text {
      anchors.centerIn: parent
      text: key.glyph; textFormat: Text.PlainText
      color: key.ink; font.pixelSize: edit.fontSize; font.bold: true
    }
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: key.clicked() }
  }

  RoundKey {
    objectName: "editCancel"
    anchors { right: parent.left; rightMargin: 8 * edit.unit; bottom: parent.bottom; bottomMargin: 4 * edit.unit }
    glyph: "✕"; label: "Cancel edit"; ink: edit.foreground
    color: Qt.rgba(edit.foreground.r, edit.foreground.g, edit.foreground.b, 0.18)
    enabled: !edit.busy
    onClicked: edit.cancelRequested()
  }
  RoundKey {
    id: tick
    objectName: "editSave"
    anchors { right: parent.right; rightMargin: 5 * edit.unit; bottom: parent.bottom; bottomMargin: 4 * edit.unit }
    glyph: "✓"; label: "Save edit"; color: edit.accent
    enabled: edit.ready && !edit.busy
    onClicked: edit.save()
  }
  TextEdit {
    id: input
    x: 11 * edit.unit; y: 7 * edit.unit
    width: Math.max(1, tick.x - x - 6 * edit.unit)
    textFormat: TextEdit.PlainText
    wrapMode: TextEdit.Wrap
    readOnly: edit.busy
    opacity: edit.busy ? 0.6 : 1
    selectByMouse: true
    color: edit.foreground
    selectionColor: edit.accent
    selectedTextColor: "#ffffff"
    font.family: edit.fontFamily
    font.pixelSize: edit.fontSize
    Accessible.role: Accessible.EditableText
    Accessible.name: "Edit message"
    Accessible.multiLine: true
    property bool started: false
    Component.onCompleted: {
      text = edit.words
      cursorPosition = edit.caret < 0 ? length : Math.min(edit.caret, length)
      started = true
      if (edit.takeKeys && !edit.busy) forceActiveFocus()
    }
    onTextChanged: if (started) edit.changed(text, cursorPosition)
    onCursorPositionChanged: if (started) edit.changed(text, cursorPosition)
    onActiveFocusChanged: edit.keysChanged(activeFocus)
    Keys.onEscapePressed: edit.cancelRequested()
    Keys.onPressed: function(e) {
      if (e.key !== Qt.Key_Return && e.key !== Qt.Key_Enter) return
      if (e.modifiers & Qt.ShiftModifier) return     // a new line, as in the draft
      e.accepted = true
      if (!e.isAutoRepeat) edit.save()
    }
  }
}
