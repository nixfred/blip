import QtQuick
import QtQuick.Effects

// A native reply, as Messages shows one: the conversation goes out of focus and the message being
// answered stays sharp where it is, with what was already said in its thread. BlipView lays this over
// `flick`. It reads the rows and draws them again; none of them is changed or moved.
Item {
  id: reply
  property Flickable list
  property Repeater rows
  property var held: []         // the rows that stay sharp, by index (message-actions.ts: replyThread)
  property int target: -1       // the one being answered
  property real headRoom: 0     // what the header covers
  property real unit: 1
  property color surface: "black"
  signal cancelled()

  property var items: []
  property Item answered: null
  function find() {
    items = held.map(function(i) { return rows.itemAt(i) }).filter(function(item) { return !!item })
    answered = target >= 0 ? rows.itemAt(target) : null
    keep()
  }
  /** The message being answered stays in view: a draft that grows and a message that lands both scroll. */
  function keep() {
    if (!answered || !list) return
    var room = 12 * unit
    var highest = answered.y - headRoom - room
    var lowest = answered.y + answered.height + room - list.height
    var y = Math.min(highest, Math.max(lowest, list.contentY))
    y = Math.max(0, Math.min(Math.max(0, list.contentHeight - list.height), y))
    if (Math.abs(y - list.contentY) > 0.5) list.contentY = y
  }
  // after the Repeater has built its rows again, not while it does
  onHeldChanged: Qt.callLater(find)
  onTargetChanged: Qt.callLater(find)
  Component.onCompleted: find()
  Connections {
    target: reply.rows
    function onItemAdded() { Qt.callLater(reply.find) }
    function onItemRemoved() { Qt.callLater(reply.find) }
  }
  Connections {
    target: reply.list
    function onContentYChanged() { Qt.callLater(reply.keep) }
    function onHeightChanged() { Qt.callLater(reply.keep) }
    function onContentHeightChanged() { Qt.callLater(reply.keep) }
  }

  NumberAnimation on opacity { from: 0; to: 1; duration: 140; easing.type: Easing.OutCubic }

  Rectangle { anchors.fill: parent; color: reply.surface }
  ShaderEffectSource {
    id: behind
    visible: false
    anchors.fill: parent
    // its contents, not the Flickable itself: this item is a child of that one
    sourceItem: reply.list ? reply.list.contentItem : null
    sourceRect: Qt.rect(0, reply.list ? reply.list.contentY : 0, reply.width, reply.height)
  }
  MultiEffect {
    anchors.fill: parent
    source: behind
    autoPaddingEnabled: false
    blurEnabled: true
    blur: 1; blurMax: 40 * reply.unit
    opacity: 0.4
  }
  // Nothing under here is for using until the reply is sent or given up.
  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    acceptedButtons: Qt.AllButtons
    onClicked: reply.cancelled()
    onWheel: function(wheel) { wheel.accepted = true }
    Accessible.role: Accessible.Button
    Accessible.name: "Cancel reply"
    Accessible.onPressAction: reply.cancelled()
  }
  Repeater {
    model: reply.items
    ShaderEffectSource {
      required property var modelData
      readonly property real edge: 10 * reply.unit   // a tail and a tapback stand out of their row
      objectName: "blipReplySharp"
      sourceItem: modelData
      hideSource: true   // or its own colour glows out of the blur around it
      x: modelData ? modelData.x - edge : 0
      y: modelData && reply.list ? modelData.y - reply.list.contentY - edge : 0
      width: modelData ? modelData.width + 2 * edge : 0
      height: modelData ? modelData.height + 2 * edge : 0
      sourceRect: Qt.rect(-edge, -edge, width, height)
    }
  }
}
