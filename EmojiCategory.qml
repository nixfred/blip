import QtQuick
import QtQuick.Controls

// The category of both emoji pickers. Every text in it is Blip's own plain Text: the style's rows read the
// "&" of "Food & Drink" as the mark of a shortcut key and drew an underlined space.
ComboBox {
  id: box
  /** The room from this box's top to the picker's bottom. The list opens over the box and stays in it. */
  property real room: 260
  readonly property int inset: Math.round(font.pixelSize * 1.1)
  readonly property int edge: 4
  readonly property int rowHeight: Math.max(1, Math.min(Math.round(font.pixelSize * 2.3), Math.floor((room - edge * 2) / Math.max(1, count))))
  implicitHeight: Math.round(font.pixelSize * 2.6)
  padding: 0
  Accessible.name: "Emoji category"
  background: Rectangle {
    radius: height / 2
    color: Qt.alpha(box.palette.windowText, box.hovered ? 0.10 : 0.06)
    border.width: 1
    border.color: box.activeFocus ? box.palette.highlight : Qt.alpha(box.palette.windowText, 0.12)
  }
  contentItem: Text {
    leftPadding: box.inset
    rightPadding: box.inset * 2
    text: box.displayText
    textFormat: Text.PlainText
    font: box.font
    color: box.palette.windowText
    elide: Text.ElideRight
    verticalAlignment: Text.AlignVCenter
  }
  indicator: Item {
    x: box.width - width - box.inset
    y: Math.round((box.height - height) / 2)
    width: Math.round(box.font.pixelSize * 0.75)
    height: Math.round(width * 0.6)
    // two strokes, as the icons of the top buttons are drawn
    Repeater {
      model: [45, -45]
      Rectangle {
        required property int modelData
        required property int index
        width: Math.round(parent.width * 0.72)
        height: 1.5
        radius: height / 2
        x: parent.width / 2 - width / 2 + (index === 0 ? -1 : 1) * width * 0.35
        y: parent.height / 2 - height / 2
        rotation: modelData
        antialiasing: true
        color: Qt.alpha(box.palette.windowText, 0.7)
      }
    }
  }
  delegate: ItemDelegate {
    id: row
    required property var modelData
    required property int index
    objectName: "emojiCategoryRow"
    width: ListView.view ? ListView.view.width : 0
    height: box.rowHeight
    padding: 0
    highlighted: box.highlightedIndex === index
    Accessible.name: String(modelData)
    contentItem: Text {
      leftPadding: box.inset - box.edge
      rightPadding: leftPadding
      text: String(row.modelData)
      textFormat: Text.PlainText
      font.family: box.font.family
      font.pixelSize: box.font.pixelSize
      font.bold: box.currentIndex === row.index
      color: row.highlighted ? "#ffffff" : box.palette.windowText
      elide: Text.ElideRight
      verticalAlignment: Text.AlignVCenter
    }
    background: Rectangle {
      radius: 8
      color: row.highlighted ? box.palette.highlight : "transparent"
    }
  }
  popup: Popup {
    objectName: "emojiCategoryList"
    y: 0
    width: box.width
    height: box.rowHeight * box.count + topPadding + bottomPadding
    padding: box.edge
    contentItem: ListView {
      clip: true
      model: box.popup.visible ? box.delegateModel : null
      currentIndex: box.highlightedIndex
      boundsBehavior: Flickable.StopAtBounds
    }
    background: Rectangle {
      radius: 12
      color: box.palette.window
      border.width: 1
      border.color: Qt.alpha(box.palette.windowText, 0.18)
    }
  }
}
