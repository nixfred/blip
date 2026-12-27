import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

// A picture out of a conversation, over everything Blip's window covers: the whole screen for the
// popout, the app window for the window. Esc, Space, q or a click anywhere puts it away, as Quick
// Look on the Mac; Enter hands it to the desktop's own viewer.
// It is a Popup in Blip's window and not a window of its own, so the keyboard never leaves Blip and
// comes back to where it was.
Popup {
  id: look
  required property var view
  property string source: ""
  property string name: ""
  property bool animated: false
  readonly property Item picture: animated ? moving : still
  readonly property real dpr: Screen.devicePixelRatio || 1
  readonly property real roomW: Math.max(0, (parent ? parent.width : 0) - Style.space(48) - leftPadding - rightPadding)
  readonly property real roomH: Math.max(0, (parent ? parent.height : 0) - Style.space(48) - topPadding - bottomPadding
    - caption.implicitHeight - column.spacing)
  // Its own size, or as much of it as there is room for. Never enlarged.
  readonly property real pictureW: knownW > 0 && knownH > 0 ? knownW : picture.implicitWidth
  readonly property real pictureH: knownW > 0 && knownH > 0 ? knownH : picture.implicitHeight
  readonly property real shrink: pictureW > 0 && pictureH > 0 && roomW > 0 && roomH > 0
    ? Math.min(1, roomW * dpr / pictureW, roomH * dpr / pictureH) : 0
  readonly property real shownW: Math.round(pictureW * shrink / dpr)
  readonly property real shownH: Math.round(pictureH * shrink / dpr)
  // the picture's own size in pixels, when the fetch said (0 when it did not)
  property real knownW: 0
  property real knownH: 0

  function show(url, title, moves, w, h) {
    knownW = Number(w) || 0
    knownH = Number(h) || 0
    name = String(title || "")
    animated = moves === true
    source = String(url || "")
    open()
  }
  function openElsewhere() {
    var url = source
    close()
    if (url !== "") view.openInViewer(url)
  }
  /** What Qt cannot draw is still the desktop's viewer's to open. */
  function failed() { if (visible && source !== "") Qt.callLater(openElsewhere) }

  parent: Overlay.overlay || (view && view.Window.window ? view.Window.window.contentItem : view)
  popupType: Popup.Item
  z: 1000
  anchors.centerIn: parent
  modal: true
  dim: false       // Qt's dimming fills the window, and the popout's window is the whole screen
  focus: true
  padding: Style.space(10)
  closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
  onOpened: column.forceActiveFocus()
  onClosed: source = ""     // a large photo is not kept in memory
  background: Rectangle {
    radius: Style.space(12)
    color: Commons.Color.background
    border.color: Qt.alpha(look.view.foreground, 0.28)
  }
  contentItem: ColumnLayout {
    id: column
    objectName: "blipQuickLook"
    spacing: Style.space(8)
    focus: true
    Keys.onPressed: function(event) {
      if (event.key === Qt.Key_Space || event.key === Qt.Key_Q) look.close()
      else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) look.openElsewhere()
      else return
      event.accepted = true
    }
    Item {
      Layout.alignment: Qt.AlignHCenter
      Layout.preferredWidth: Math.max(look.shownW, Style.space(220))
      Layout.preferredHeight: look.shownH > 0 ? look.shownH : Style.space(140)
      Image {
        id: still
        visible: !look.animated
        anchors.centerIn: parent
        width: look.shownW
        height: look.shownH
        source: look.animated ? "" : look.source
        // No more pixels than the screen can show: a 48-megapixel photo is 190 MB drawn whole.
        // Only for a picture known to be larger, because Qt ENLARGES a smaller one to this size.
        sourceSize: look.knownW > 0 && look.knownH > 0 && look.shrink < 1 && look.shownW > 0 && look.shownH > 0
          ? Qt.size(Math.round(look.shownW * look.dpr), Math.round(look.shownH * look.dpr)) : undefined
        autoTransform: true
        asynchronous: true
        cache: false
        fillMode: Image.PreserveAspectFit
        onStatusChanged: if (status === Image.Error) look.failed()
      }
      AnimatedImage {
        id: moving
        visible: look.animated
        anchors.centerIn: parent
        width: look.shownW
        height: look.shownH
        source: look.animated ? look.source : ""
        autoTransform: true
        cache: false
        fillMode: Image.PreserveAspectFit
        onStatusChanged: if (status === AnimatedImage.Error) look.failed()
      }
      TapHandler { onTapped: look.close() }
    }
    RowLayout {
      id: caption
      Layout.fillWidth: true
      Layout.maximumWidth: Math.max(look.shownW, Style.space(220))
      spacing: Style.space(12)
      Text {
        Layout.fillWidth: true
        text: look.name
        textFormat: Text.PlainText
        elide: Text.ElideMiddle
        color: look.view.foreground
        font.family: look.view.fontFamily
        font.pixelSize: look.view.fontBodySmall
      }
      Rectangle {
        Layout.preferredWidth: viewerLabel.implicitWidth + Style.space(14)
        Layout.preferredHeight: viewerLabel.implicitHeight + Style.space(8)
        radius: Style.space(6)
        color: viewerHover.hovered ? Qt.alpha(look.view.accent, 0.16) : Qt.alpha(look.view.foreground, 0.08)
        Text {
          id: viewerLabel
          anchors.centerIn: parent
          text: "Open in viewer ↵"
          textFormat: Text.PlainText
          color: viewerHover.hovered ? look.view.accent : look.view.foreground
          font.family: look.view.fontFamily
          font.pixelSize: look.view.fontBodySmall
        }
        Accessible.role: Accessible.Button
        Accessible.name: "Open in viewer"
        Accessible.onPressAction: look.openElsewhere()
        HoverHandler { id: viewerHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: look.openElsewhere() }
      }
    }
  }
}
