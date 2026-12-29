import QtQuick
import QtQuick.Controls

// The keys, on one sheet: ? where a letter is not typed, Ctrl+/ anywhere, or the ⋯ menu.
// What a key does is decided elsewhere (handleTextKey for the list, historyKey for the messages, the
// menu's own letters): a key added there gets a line here. ui.test.ts holds the list's letters to it.
Popup {
  id: panel
  required property var view
  readonly property real unit: view.fontBody / 12       // the desktop's text size, as the type has it
  /** Each: a heading, and rows of [what it does, a key, another key that does the same, …]. */
  readonly property var sections: [
    { title: "Conversations", rows: [
      ["Move up or down", "↑ ↓", "k j"],
      ["Move across the pinned ones", "← →", "h l"],
      ["Open", "Enter", "Space"],
      ["Open one of the first nine", "1 – 9"],
      ["Open a pinned one", "Ctrl 1 – 9"],
      ["Search", "/"],
      ["New message", "n"],
      ["Mark as read or unread", "u"],
      ["Mark all read", "Shift U", "a"],
      ["Refresh", "r"],
      ["More", "m"]
    ].concat(view.splitView ? [] : [["Open the app window", "o"]]) },
    { title: "Writing", rows: [
      ["Send", "Enter"],
      ["New line", "Shift Enter"],
      ["Emoji by name", ":"],
      ["Search GIFs", "Ctrl G"],
      ["Paste text or a picture", "Ctrl V"],
      ["Find in this conversation", "Ctrl F"],
      ["Go to the messages", "PgUp", "↑ at the start"],
      ["Back to the conversations", "Esc"]
    ].concat(view.voiceOn ? [["Record a voice message, and stop", "Ctrl M"]] : []) },
    { title: "On a message", rows: [
      ["Move up or down", "↑ ↓", "k j"],
      ["A screen at a time", "PgUp PgDn"],
      ["React, and everything else", "r"],
      ["See who reacted", "w"],
      ["Open its link or picture", "Space", "o"],
      ["Add its day or time to a calendar", "e"],
      ["Track its package", "p"],
      ["Forward", "f"],
      ["Copy", "Ctrl C"],
      ["Quote and reply", "Ctrl Q"]
    ].concat(view.repliesOn ? [["Reply", "t"]] : [], view.deletesOn ? [["Delete", "d", "Del"]] : [], view.editsOn ? [["Edit your message", "Ctrl Shift E"]] : [], [
      ["Send as a text what hasn’t arrived", "Shift T"],
      ["Save", "Ctrl S"],
      ["Remind me in 1 hour, or 24", "Ctrl R", "Ctrl Shift R"],
      ["Back to writing", "Enter", "Esc"]
    ]) },
    { title: "In a message’s menu", rows: [
      ["React", "1 – 6"],
      ["Every emoji", "0"],
      ["See who reacted", "w"],
      ["Copy, quote, forward, save", "c q f s"],
      ["Remind, calendar, track", "r R e p"],
      ["Reply, edit, Undo Send, delete", "t E u d"],
      ["Send as Text Message", "T"],
      ["Open, copy or share its link", "o l L"],
      ["Open, copy or save its picture", "o c S"],
      ["One of several packages", "1 – 9"]
    ] },
    { title: "In a new event", rows: [
      ["Another day or time in the message", "Ctrl 1 – 9"],
      ["The same, outside a field", "1 – 9"],
      ["From the title to the days", "Shift Tab"],
      ["Pick along them", "← →"],
      ["Move along them, then pick", "Tab", "Space"],
      ["Pick and go to the title", "Enter"]
    ] },
    { title: "Anywhere", rows: [
      ["This list", "Ctrl /", "?"]
    ].concat(extra) }
  ]
  /** Rows another part of Blip adds under Anywhere. */
  property var extra: []

  function show() { flick.contentY = 0; open() }
  parent: view
  width: Math.min(view.width, 460 * unit)
  height: Math.min(view.height, implicitHeight)
  x: Math.round((view.width - width) / 2)
  y: Math.round((view.height - height) / 2)
  modal: true
  dim: false      // the view's inboxScrim dims Blip; Qt's would dim the popout's window, the whole screen
  focus: true
  padding: 0
  closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutside
  // back to the message it was asked from, or to wherever the keyboard lives
  onClosed: if (view.bubbleCursor >= 0) view.takeHistoryKeys(); else view.focusDefault()
  background: Rectangle {
    radius: 16
    color: panel.palette.window
    border.color: Qt.alpha(view.foreground, 0.24)
  }
  component Words: Text {
    textFormat: Text.PlainText
    color: panel.view.foreground
    font.family: panel.view.fontFamily
    font.pixelSize: panel.view.fontBodySmall
  }
  contentItem: Item {
    implicitHeight: title.height + list.implicitHeight + 32 * panel.unit
    focus: true
    Keys.onPressed: function(event) {
      var by = event.key === Qt.Key_Down || event.key === Qt.Key_J ? 40 * panel.unit
        : event.key === Qt.Key_Up || event.key === Qt.Key_K ? -40 * panel.unit
        : event.key === Qt.Key_PageDown || event.key === Qt.Key_Space ? flick.height * 0.9
        : event.key === Qt.Key_PageUp ? -flick.height * 0.9
        : event.key === Qt.Key_End ? flick.contentHeight : event.key === Qt.Key_Home ? -flick.contentHeight : 0
      if (by !== 0) flick.contentY = Math.max(0, Math.min(Math.max(0, flick.contentHeight - flick.height), flick.contentY + by))
      else if (event.text === "?" || event.key === Qt.Key_Return || event.key === Qt.Key_Enter) panel.close()
      else return
      event.accepted = true
    }
    Item {
      id: title
      width: parent.width
      height: 48 * panel.unit
      Words {
        anchors.left: parent.left
        anchors.leftMargin: 18 * panel.unit
        anchors.verticalCenter: parent.verticalCenter
        text: "Keyboard shortcuts"
        font.pixelSize: panel.view.fontTitle
        font.bold: true
      }
      Words {
        anchors.right: parent.right
        anchors.rightMargin: 18 * panel.unit
        anchors.verticalCenter: parent.verticalCenter
        text: "✕"
        font.pixelSize: panel.view.fontBody
        opacity: closeHover.hovered ? 1 : 0.6
        Accessible.role: Accessible.Button
        Accessible.name: "Close"
        Accessible.onPressAction: panel.close()
        HoverHandler { id: closeHover; margin: 10; cursorShape: Qt.PointingHandCursor }
        TapHandler { margin: 10; onTapped: panel.close() }
      }
    }
    Flickable {
      id: flick
      objectName: "blipShortcutList"
      anchors.top: title.bottom
      anchors.bottom: parent.bottom
      anchors.bottomMargin: 14 * panel.unit
      width: parent.width
      contentHeight: list.implicitHeight
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
      Column {
        id: list
        x: 18 * panel.unit
        width: flick.width - x * 2
        spacing: 16 * panel.unit
        Repeater {
          model: panel.sections
          Column {
            id: section
            required property var modelData
            width: list.width
            spacing: 1
            Words {
              text: section.modelData.title.toUpperCase()
              font.pixelSize: panel.view.fontCaption
              font.bold: true
              font.letterSpacing: 1.2
              color: panel.view.dim
              bottomPadding: 4 * panel.unit
            }
            Repeater {
              model: section.modelData.rows
              Item {
                id: row
                required property var modelData
                width: section.width
                height: 26 * panel.unit
                Words {
                  anchors.left: parent.left
                  anchors.right: keys.left
                  anchors.rightMargin: 10 * panel.unit
                  anchors.verticalCenter: parent.verticalCenter
                  text: row.modelData[0]
                  elide: Text.ElideRight
                }
                Row {
                  id: keys
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  spacing: 5 * panel.unit
                  Repeater {
                    model: row.modelData.slice(1)
                    Rectangle {
                      required property string modelData
                      width: Math.max(height, Math.ceil(cap.implicitWidth) + 12 * panel.unit)
                      height: 20 * panel.unit
                      radius: 5 * panel.unit
                      color: Qt.alpha(panel.view.foreground, 0.12)
                      Words { id: cap; anchors.centerIn: parent; text: parent.modelData }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
