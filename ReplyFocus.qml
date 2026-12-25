import QtQuick
import QtQuick.Effects

// A native reply, as Messages shows one: the conversation goes out of focus and the message being
// answered stays sharp where it is, with its whole thread brought together around it, however far apart
// the rows are. BlipView lays this over `flick`. It reads the rows and draws them again; none of them is changed or moved.
Item {
  id: reply
  property Flickable list
  property Repeater rows
  property var held: []         // the rows that stay sharp, by index (message-actions.ts: replyThread)
  property int target: -1       // the one being answered
  property real headRoom: 0     // what the header covers
  property real unit: 1
  property color surface: "black"
  property var travel: function(wheel) { return wheel.angleDelta.y }   // how far a wheel event moves a list
  signal cancelled()

  // The thread as one stack: `at` is each row's place in it, from the top. A row that repeats what it
  // answers leaves that out here (`focusTop`), because the message itself is right above.
  readonly property var stack: {
    var at = [], end = 0
    for (var i = 0; i < items.length; i++) {
      var row = items[i], before = items[i - 1]
      if (before) end += Math.max(0, Math.min(12 * unit, row.y - before.y - before.height))
      at.push(end)
      end += row.height - (row.focusTop || 0)
    }
    return { at: at, height: end }
  }
  property real moved: 0        // by the wheel, when the thread is taller than the view
  readonly property real highest: Math.min(lowest, height - 12 * unit - stack.height)
  readonly property real lowest: headRoom + 12 * unit
  readonly property bool tall: height - 12 * unit - stack.height < lowest
  // the message being answered stays put, as far as the rest of its thread leaves it room
  readonly property real natural: {
    var i = items.indexOf(answered)
    return i < 0 || !list ? lowest : answered.y + (answered.focusTop || 0) - list.contentY - stack.at[i]
  }
  readonly property real start: tall ? Math.max(highest, Math.min(lowest, natural + moved))
    : Math.max(lowest, Math.min(height - 12 * unit - stack.height, natural))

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
    onWheel: function(wheel) {
      if (reply.tall) reply.moved = Math.max(reply.highest, Math.min(reply.lowest, reply.start + reply.travel(wheel))) - reply.natural
      wheel.accepted = true
    }
    Accessible.role: Accessible.Button
    Accessible.name: "Cancel reply"
    Accessible.onPressAction: reply.cancelled()
  }
  Repeater {
    model: reply.items
    ShaderEffectSource {
      required property var modelData
      required property int index
      readonly property real cut: modelData ? modelData.focusTop || 0 : 0
      readonly property real over: cut > 0 ? 0 : edge
      readonly property real edge: 10 * reply.unit   // a tail and a tapback stand out of their row
      objectName: "blipReplySharp"
      sourceItem: modelData
      hideSource: true   // or its own colour glows out of the blur around it
      x: modelData ? modelData.x - edge : 0
      y: reply.start + (reply.stack.at[index] || 0) - over
      width: modelData ? modelData.width + 2 * edge : 0
      height: modelData ? modelData.height - cut + over + edge : 0
      sourceRect: Qt.rect(-edge, cut - over, width, height)
    }
  }
}
