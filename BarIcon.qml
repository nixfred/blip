import QtQuick
import QtQuick.Effects
import qs.Commons

// An icon for the buttons at the top, put inside a PanelActionButton in place of its iconText. The
// font's own arrows and dots are hairlines beside the composer's + and smiley; these are drawn at
// that weight: 2 px strokes, in the theme's colour. `name` is the file, icons/bar-<name>.svg.
Item {
  id: icon
  property string name: ""
  property color color: "white"
  anchors.centerIn: parent
  // odd or even as the button is, or it sits half a pixel off the middle
  width: Style.space(16) + (parent ? Math.round(parent.width) - Style.space(16) & 1 : 0)
  height: width
  Image {
    id: drawing
    anchors.fill: parent
    source: icon.name === "" ? "" : Qt.resolvedUrl("icons/bar-" + icon.name + ".svg")
    sourceSize: Qt.size(icon.width * 2, icon.height * 2)
    visible: false
  }
  MultiEffect {
    anchors.fill: drawing
    source: drawing
    colorization: 1
    colorizationColor: icon.color
  }
}
