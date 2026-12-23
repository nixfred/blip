import "TrackLinks.mjs" as TrackLinks
import QtQuick
import QtQuick.Controls

// The packages of a message that names more than one: a digit, the arrows and Enter, or a click.
Menu {
  id: menu
  property var parcels: []          // their `blip-track:` links
  signal chosen(string link)
  implicitWidth: 260
  padding: 6
  popupType: Popup.Item             // inside the host's window, as the message's menu is
  background: Rectangle {
    color: menu.palette.window
    border.color: Qt.alpha(menu.palette.windowText, 0.25)
    radius: 14
  }
  function choose(n) {
    if (n < 0 || n >= parcels.length) return
    var link = parcels[n]
    close()
    chosen(link)
  }
  onOpened: currentIndex = 0
  Instantiator {
    model: menu.parcels.length
    delegate: MenuItem {
      id: row
      required property int index
      text: TrackLinks.trackLabel(menu.parcels[index])
      onTriggered: menu.choose(index)
      contentItem: Text {
        text: row.text; textFormat: Text.PlainText; font: menu.font
        color: row.highlighted ? menu.palette.highlightedText : menu.palette.windowText
        verticalAlignment: Text.AlignVCenter
        Text {
          visible: row.index < 9
          anchors.right: parent.right; anchors.rightMargin: 6; anchors.verticalCenter: parent.verticalCenter
          text: String(row.index + 1); textFormat: Text.PlainText; font: menu.font; color: parent.color; opacity: row.highlighted ? 0.85 : 0.5
          Accessible.ignored: true
        }
      }
      Shortcut { sequence: String(row.index + 1); enabled: menu.visible && row.index < 9; onActivated: menu.choose(row.index) }
    }
    onObjectAdded: function(index, object) { menu.insertItem(index, object) }
    onObjectRemoved: function(index, object) { menu.removeItem(object) }
  }
}
