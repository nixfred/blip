import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Asked before a message is deleted, as Messages asks. Messages on the Mac does the deleting
// (imsg-delete), from every device the reader has; nobody else's copy is touched.
QQC.Popup {
  id: card
  required property var view
  property string guid: ""
  property string words: ""
  property bool fromKeys: false     // the keyboard was on the messages, and goes back there
  signal confirmed(string guid)

  function show(b, keys) {
    fromKeys = keys === true
    guid = String(b.guid || "")
    words = view.quotedLine(b)
    open()
    deleteButton.forceActiveFocus()
  }
  function submit() {
    if (guid === "") return
    var which = guid
    guid = ""
    close()
    confirmed(which)
  }

  anchors.centerIn: parent
  width: Math.min((parent ? parent.width : 0) - Style.space(28), Style.space(332))
  padding: Style.space(16)
  modal: true
  dim: false      // the view's inboxScrim dims Blip; Qt's would dim the popout's window, the whole screen
  focus: true
  closePolicy: QQC.Popup.CloseOnEscape | QQC.Popup.CloseOnPressOutside
  onClosed: if (fromKeys) view.keysToMessages(); else view.focusDefault()
  background: Rectangle {
    radius: Style.cornerRadius
    color: Commons.Color.background
    border.color: Qt.alpha(card.view.foreground, 0.22)
  }
  contentItem: ColumnLayout {
    spacing: Style.space(10)
    Text {
      Layout.fillWidth: true
      text: "Delete from all your devices?"
      textFormat: Text.PlainText
      color: card.view.foreground
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontTitle
      font.weight: Font.DemiBold
      wrapMode: Text.Wrap
    }
    Text {
      objectName: "blipDeleteWords"
      Layout.fillWidth: true
      visible: text !== ""
      text: card.words
      textFormat: Text.PlainText
      color: card.view.foreground
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontBody
      wrapMode: Text.Wrap
      elide: Text.ElideRight
      maximumLineCount: 2
    }
    Text {
      Layout.fillWidth: true
      text: "Others keep their copy. Messages on the Mac has it under Recently Deleted for up to 30 days."
      textFormat: Text.PlainText
      color: card.view.dim
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontBodySmall
      wrapMode: Text.Wrap
    }
    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(8)
      Item { Layout.fillWidth: true }
      Button {
        text: "Cancel"
        fontSize: card.view.fontBodySmall
        foreground: card.view.foreground
        focusable: true
        activeFocusOnTab: true
        onClicked: card.close()
      }
      Button {
        id: deleteButton
        objectName: "blipDeleteBtn"
        text: "Delete"
        fontSize: card.view.fontBodySmall
        foreground: "#ffffff"
        background: card.view.urgent
        focusable: true
        activeFocusOnTab: true
        Keys.onReturnPressed: event => { if (!event.isAutoRepeat) card.submit() }
        Keys.onEnterPressed: event => { if (!event.isAutoRepeat) card.submit() }
        onClicked: card.submit()
      }
    }
  }
}
