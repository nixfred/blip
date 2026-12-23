import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The name of a group, for everyone in it. Messages on the Mac does the renaming (rename-group.ts),
// which takes about ten seconds, so the card stays up until it has answered: a refusal is said here,
// beside what was typed. Closed meanwhile, the answer is a note in the view.
QQC.Popup {
  id: card
  required property var view
  property var host: view ? view.hostWidget : null
  property var group: null
  property string was: ""
  property string error: ""
  readonly property bool busy: host ? host.renameBusy === true : false

  function show(t) {
    if (!t) return
    group = t
    // A group nobody named is listed by its members: that is not a name to edit.
    was = t.named === true ? String(t.name || "") : ""
    field.text = was
    error = ""
    open()
    field.forceActiveFocus()
    field.selectAll()
  }
  function submit() {
    if (busy || !group || !host) return
    var name = field.text.trim()
    if (name === was) { close(); return }
    error = ""
    if (!host.renameGroup(String(group.chat), name)) error = "Another rename is still running"
  }

  anchors.centerIn: parent
  width: Math.min((parent ? parent.width : 0) - Style.space(28), Style.space(332))
  padding: Style.space(16)
  modal: true
  dim: false      // the view's inboxScrim dims Blip; Qt's would dim the popout's window, the whole screen
  focus: true
  closePolicy: QQC.Popup.CloseOnEscape | QQC.Popup.CloseOnPressOutside
  onClosed: view.focusDefault()
  background: Rectangle {
    radius: Style.cornerRadius
    color: Commons.Color.background
    border.color: Qt.alpha(card.view.foreground, 0.22)
  }
  Connections {
    target: card.host
    ignoreUnknownSignals: true
    function onGroupRenamed(chat, name, problem) {
      if (!card.group || String(card.group.chat) !== chat) return
      if (card.visible && problem !== "") { card.error = problem; field.forceActiveFocus() }
      else {
        if (problem !== "") card.view.note = "not renamed: " + problem
        card.close()
      }
    }
  }
  contentItem: ColumnLayout {
    spacing: Style.space(10)
    Text {
      Layout.fillWidth: true
      text: "Group name"
      textFormat: Text.PlainText
      color: card.view.foreground
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontTitle
      font.weight: Font.DemiBold
    }
    TextField {
      id: field
      objectName: "blipGroupName"
      Layout.fillWidth: true
      enabled: !card.busy
      maximumLength: 200
      placeholderText: "No name"
      foreground: card.view.foreground
      accent: card.view.accent
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontBody
      Accessible.name: "Group name"
      onAccepted: card.submit()
    }
    Text {
      Layout.fillWidth: true
      text: card.error !== "" ? card.error
        : card.busy ? "Renaming in Messages on the Mac…" : "Everyone in the group sees the new name."
      textFormat: Text.PlainText
      color: card.error !== "" ? card.view.urgent : card.view.dim
      font.family: card.view.fontFamily
      font.pixelSize: card.view.fontBodySmall
      wrapMode: Text.Wrap
    }
    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(8)
      Item { Layout.fillWidth: true }
      Button {
        text: card.busy ? "Close" : "Cancel"
        fontSize: card.view.fontBodySmall
        foreground: card.view.foreground
        focusable: true
        activeFocusOnTab: true
        onClicked: card.close()
      }
      Button {
        objectName: "blipRenameBtn"
        text: "Rename"
        fontSize: card.view.fontBodySmall
        foreground: "#ffffff"
        background: card.view.accent
        focusable: true
        activeFocusOnTab: enabled
        enabled: !card.busy && field.text.trim() !== card.was
        opacity: enabled ? 1 : 0.4
        onClicked: card.submit()
      }
    }
  }
}
