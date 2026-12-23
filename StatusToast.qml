import QtQuick
import qs.Commons as Commons

// What just happened, in a few words, over the end of the conversation. It floats: as a line under
// the draft it pushed the draft and every message up when it came and down when it went.
// It fades with its words still in it. A problem stays until it is clicked away or something else
// happens; the view takes everything else away by itself.
Rectangle {
  id: toast
  required property var view
  property string message: ""
  property bool bad: false
  /** The middle of its lower edge, in the view. */
  property point spot
  signal dismissed()
  property string shown: ""
  property bool shownBad: false
  function take() { if (message !== "") { shown = message.charAt(0).toUpperCase() + message.slice(1); shownBad = bad } }
  onMessageChanged: take()
  onBadChanged: take()
  Component.onCompleted: take()

  objectName: "blipStatusToast"
  z: 1000
  opacity: message !== "" ? 1 : 0
  visible: opacity > 0
  Behavior on opacity { NumberAnimation { duration: 140 } }
  width: Math.min(room, Math.ceil(words.implicitWidth) + words.sides * 2)
  readonly property real room: view.toastRoom
  height: words.implicitHeight + Commons.Style.space(14)
  x: Math.round(spot.x - width / 2)
  y: Math.round(spot.y - height - Commons.Style.space(10))
  radius: Math.min(height / 2, Commons.Style.space(16))
  color: Qt.tint(Commons.Color.background, Qt.alpha(view.foreground, 0.12))
  border.width: 1
  border.color: shownBad ? view.urgent : Qt.alpha(view.foreground, 0.24)
  Accessible.role: Accessible.AlertMessage
  Accessible.name: shown
  Text {
    id: words
    readonly property real sides: Commons.Style.space(14)
    anchors.centerIn: parent
    width: toast.width - sides * 2
    text: toast.shown
    textFormat: Text.PlainText
    horizontalAlignment: Text.AlignHCenter
    wrapMode: Text.WordWrap
    color: toast.shownBad ? toast.view.urgent : toast.view.foreground
    font.family: toast.view.fontFamily
    font.pixelSize: toast.view.fontBodySmall
  }
  HoverHandler { cursorShape: Qt.PointingHandCursor }
  TapHandler { onTapped: toast.dismissed() }
}
