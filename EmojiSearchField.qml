import QtQuick
import QtQuick.Controls

// The search field of both emoji pickers. Its height follows the font, as the category under it does.
TextField {
  id: field
  implicitHeight: Math.round(font.pixelSize * 2.6)
  leftPadding: Math.round(font.pixelSize * 1.1)
  rightPadding: leftPadding
  topPadding: 0
  bottomPadding: 0
  verticalAlignment: TextInput.AlignVCenter
  placeholderText: "Search or paste an emoji"
  color: palette.windowText
  placeholderTextColor: Qt.alpha(palette.windowText, 0.45)
  background: Rectangle {
    radius: height / 2
    color: Qt.alpha(field.palette.windowText, 0.06)
    border.width: 1
    border.color: field.activeFocus ? field.palette.highlight : Qt.alpha(field.palette.windowText, 0.12)
  }
  maximumLength: 160
  selectByMouse: true
  Accessible.name: "Search emoji"
}
