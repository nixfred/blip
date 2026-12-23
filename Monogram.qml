import QtQuick
import "GroupAvatar.mjs" as AvatarModel

// Somebody without a photo, as Messages draws them: white initials on its own
// monogram colour, or a person's shape when there is no name to take them from.
// The colour is the same on every theme, as the bubbles' blue is.
Rectangle {
  id: root
  property string name: ""
  property string initials: AvatarModel.initials(name)
  property string fontFamily: "sans-serif"
  readonly property bool unnamed: initials === "#" || initials === ""
  radius: width / 2
  gradient: Gradient {
    GradientStop { position: 0; color: "#69667b" }
    GradientStop { position: 1; color: "#3f345b" }
  }
  Image {
    objectName: "monogramPerson"
    anchors.fill: parent
    visible: root.unnamed
    source: visible ? Qt.resolvedUrl("icons/person.svg") : ""
    sourceSize: Qt.size(192, 192)
    mipmap: true
  }
  Text {
    objectName: "monogramInitials"
    anchors.centerIn: parent
    // Under this the letters are a smudge; the circle alone says a person.
    visible: !root.unnamed && font.pixelSize >= 5
    text: root.initials
    textFormat: Text.PlainText
    color: "white"
    font.family: root.fontFamily
    font.pixelSize: Math.max(1, Math.round(root.width * .47))
    font.bold: true
  }
}
