import QtQuick
import QtQuick.Effects

// A native reply, as Messages shows one: the conversation goes out of focus, and the message being
// answered slides with its whole thread to the middle of what is left between the header and the draft,
// however far apart the rows are. Given up, they slide back. BlipView lays this over `flick`. It reads
// the rows and draws them again; none of them is changed, and the list under it does not scroll.
Item {
  id: reply
  property Flickable list
  property Repeater rows
  property var held: []         // the rows that stay sharp, by index (message-actions.ts: replyThread)
  property int target: -1       // the one being answered
  property real headRoom: 0     // what the header covers
  property real unit: 1
  property var travel: function(wheel) { return wheel.angleDelta.y }   // how far a wheel event moves a list
  property bool open: true      // false: slide back, and say `closed`
  property real bleed: 0        // how far the blur runs past the list, to the card's sides
  signal cancelled()
  signal closed()

  property real progress: 0
  Behavior on progress { NumberAnimation { duration: 240; easing.type: Easing.OutCubic } }
  onOpenChanged: { progress = open ? 1 : 0; Qt.callLater(find) }
  onProgressChanged: if (!open && progress === 0) closed()

  // The thread as one stack: `at` is each row's place in it, from the top. A row that repeats what it
  // answers leaves that out here (`focusTop`), because the message itself is right above, and
  // so is the room of "2 Replies" (`focusGap`).
  readonly property var stack: {
    var at = [], end = 0
    for (var i = 0; i < items.length; i++) {
      var row = items[i], before = items[i - 1]
      if (!row) { at.push(end); continue }
      if (before) end += Math.max(0, Math.min(12 * unit, row.y - before.y - before.height))
      at.push(end)
      end += row.height - (row.focusTop || 0) - (row.focusGap || 0)
    }
    return { at: at, height: end }
  }
  property real moved: 0        // by the wheel, when the thread is taller than the view
  readonly property real highest: height - 12 * unit - stack.height
  readonly property real lowest: headRoom + 12 * unit
  readonly property bool tall: highest < lowest
  // in the middle; of a thread taller than the view, the message being answered is
  readonly property real natural: {
    var i = tall && answered ? items.indexOf(answered) : -1
    return (headRoom + height - (i < 0 ? stack.height : 2 * stack.at[i] + answered.height)) / 2
  }
  readonly property real start: Math.max(Math.min(highest, lowest), Math.min(Math.max(highest, lowest), natural + (tall ? moved : 0)))

  property var items: []
  property Item answered: null
  function find() {
    if (!open) return   // it slides back with what it has
    items = held.map(function(i) { return rows.itemAt(i) }).filter(function(item) { return !!item })
    answered = target >= 0 ? rows.itemAt(target) : null
  }
  // after the Repeater has built its rows again, not while it does
  onHeldChanged: Qt.callLater(find)
  onTargetChanged: Qt.callLater(find)
  Component.onCompleted: { find(); progress = 1 }
  Connections {
    target: reply.rows
    function onItemAdded() { Qt.callLater(reply.find) }
    function onItemRemoved() { if (reply.open) Qt.callLater(reply.find); else reply.closed() }
  }
  // Its contents, not the Flickable itself: this item is a child of that one. They are not drawn
  // meanwhile, so the list needs no clip and the blur can run to the sides of the card.
  ShaderEffectSource {
    id: behind
    visible: false
    anchors.fill: blurred
    sourceItem: reply.list ? reply.list.contentItem : null
    hideSource: true
    sourceRect: Qt.rect(-reply.bleed, reply.list ? reply.list.contentY : 0, width, height)
  }
  MultiEffect {
    id: blurred
    anchors.fill: parent
    anchors.leftMargin: -reply.bleed; anchors.rightMargin: -reply.bleed
    source: behind
    autoPaddingEnabled: false
    blurEnabled: true
    blur: reply.progress; blurMax: 40 * reply.unit
    opacity: 1 - 0.6 * reply.progress
  }
  // Nothing under here is for using until the reply is sent or given up.
  MouseArea {
    anchors.fill: parent
    enabled: reply.open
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
  Item {
    anchors.fill: blurred
    clip: true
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
        x: modelData ? modelData.x - edge + reply.bleed : 0
        // from its own place in the list, or from just out of view
        readonly property real own: !modelData || !reply.list ? 0
          : Math.max(-modelData.height, Math.min(reply.height, modelData.y + cut - reply.list.contentY))
        y: own + (reply.start + (reply.stack.at[index] || 0) - own) * reply.progress - over
        width: modelData ? modelData.width + 2 * edge : 0
        height: modelData ? modelData.height - cut - (modelData.focusGap || 0) + over + edge : 0
        sourceRect: Qt.rect(-edge, cut - over, width, height)
      }
    }
  }
}
