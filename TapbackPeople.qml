import QtQuick
import QtQuick.Controls
import "TapbackActions.mjs" as TapbackActions

// Whose tapback is whose: a photo, a name and the emoji for each one on a message's pill, in the pill's
// own order. Rest the pointer on the pill and it is there until the pointer leaves; a click, w on the
// selected message or the message's menu keeps it up until Esc, a press elsewhere, or the same again.
// It never takes the keyboard: the draft, the list or the selected message has it as before.
Popup {
  id: card
  required property var view
  required property Flickable list      // the conversation: the card goes with its pill, and away with it
  property real unit: 1
  property Item pill: null
  property string guid: ""              // its message: a reload builds every row again, the pill with it
  property bool held: false
  property var people: []

  readonly property real gap: 6 * unit
  readonly property real rowHeight: Math.ceil(Math.max(view.fontEmoji * 1.3, 28 * unit) + 6 * unit)
  readonly property real most: Math.max(rowHeight, Math.min(view.height * 0.6, 12 * rowHeight) - 2 * padding)
  readonly property real widest: {
    var w = 0
    for (var i = 0; i < rows.count; i++) w = Math.max(w, rows.itemAt(i) ? rows.itemAt(i).wanted : 0)
    return Math.ceil(w)
  }

  /** The pointer came to a pill, or left it. Qt may tell of the pill it came to before the one it left. */
  property Item under: null             // the pill the pointer is on
  function rest(p) {
    under = p
    if (held || visible && pill === p) return
    resting.pill = p
    resting.restart()
  }
  function leave(p) {
    if (under === p) under = null
    if (resting.pill === p) resting.stop()
    if (visible && !held) leaving.restart()
  }
  /** A press on a pill keeps its card up, and a second one puts it away. That second press is outside the
   *  card, so by the time it gets here the card has just closed itself. */
  function press(p) {
    var again = justClosed !== "" && justClosed === p.guid
    justClosed = ""
    resting.stop()
    leaving.stop()
    if (!again) show(p, true)
  }
  function show(p, keep) {
    if (!p || !p.visible || p.tapbacks.length === 0) return
    resting.stop()
    leaving.stop()
    settling.stop()
    pill = p
    guid = p.guid
    people = view.tapbackPeople(p.tapbacks)
    held = keep
    open()
    follow()
  }
  function follow() {
    if (!visible || settling.running) return
    if (!pill) pill = view.pillOf(guid)
    if (!pill || !pill.visible) { close(); return }
    var middle = pill.mapToItem(list, 0, pill.height / 2).y
    if (middle < 0 || middle > list.height) { close(); return }   // (a pill beside the floating header is in plain view)
    var at = pill.mapToItem(parent, 0, 0)
    var to = TapbackActions.besidePill({ x: at.x, y: at.y, width: pill.width, height: pill.height },
      { width: width, height: height }, { width: parent.width, height: parent.height }, gap)
    x = to.x
    y = to.y
  }

  property string justClosed: ""
  readonly property var shown: pill ? pill.tapbacks : null
  // one was given or taken back while this is up
  onShownChanged: if (visible && shown) { if (shown.length > 0) people = view.tapbackPeople(shown); else close() }
  onWidthChanged: follow()
  onHeightChanged: follow()
  onAboutToHide: if (held) { justClosed = guid; Qt.callLater(function() { card.justClosed = "" }) }
  onClosed: { leaving.stop(); settling.stop(); held = false; pill = null; guid = "" }

  Timer { id: resting; property Item pill: null; interval: 250; onTriggered: if (card.view.surfaceOpen) card.show(pill, false) }
  // long enough to cross from the pill to the card, whose list may need scrolling
  Timer { id: leaving; interval: 180; onTriggered: if (!over.hovered && !resting.running && (card.under === null || card.under !== card.pill)) card.close() }
  // New rows have no place until they have been laid out. The card stays where it is for that moment.
  Timer { id: settling; interval: 60; onTriggered: card.follow() }
  Connections {
    target: card.view
    function onBubblesChanged() { if (card.visible) settling.restart() }
    function onWidthChanged() { Qt.callLater(card.follow) }
    function onHeightChanged() { Qt.callLater(card.follow) }
  }
  Connections {
    target: card.list
    function onContentYChanged() { card.follow() }
    function onContentHeightChanged() { Qt.callLater(card.follow) }
  }

  objectName: "blipTapbackPeople"
  popupType: Popup.Item
  focus: false
  modal: false
  closePolicy: held ? Popup.CloseOnPressOutside : Popup.NoAutoClose
  padding: 8 * unit
  width: Math.min(view.width - 2 * gap, widest + 2 * padding)
  height: Math.min(people.length * rowHeight, most) + 2 * padding
  background: Rectangle {
    color: card.palette.window
    border.color: Qt.alpha(card.view.foreground, 0.25)
    radius: 14
    HoverHandler { id: over; onHoveredChanged: if (!hovered) card.leave(card.pill) }
  }
  contentItem: Flickable {
    contentHeight: card.people.length * card.rowHeight
    clip: contentHeight > height
    interactive: contentHeight > height
    boundsBehavior: Flickable.StopAtBounds
    ScrollIndicator.vertical: ScrollIndicator {}
    // The card has no keyboard to hear Esc with, and the draft's own Esc leaves the conversation.
    Shortcut { sequence: "Escape"; enabled: card.visible && card.held; onActivated: card.close() }
    Repeater {
      id: rows
      // the COUNT, not the list: a poll makes a new list, and would load every photo again
      model: card.people.length
      delegate: Item {
        id: row
        required property int index
        readonly property var person: card.people[index] || ({ emoji: "", name: "", handle: "", mine: false })
        readonly property real wanted: face.width + name.implicitWidth + emoji.implicitWidth + 26 * card.unit
        objectName: "blipTapbackPerson"
        y: index * card.rowHeight
        width: card.availableWidth
        height: card.rowHeight
        Accessible.role: Accessible.ListItem
        Accessible.name: TapbackActions.tapbackSentence([person])
        ThreadAvatar {
          id: face
          x: 2 * card.unit
          anchors.verticalCenter: parent.verticalCenter
          use: "sender"
          pinCap: card.view.avatarSize
          // you have no conversation to take a photo from: a person's shape, as for a bare number
          thread: ({ handle: row.person.handle, name: row.person.mine ? "" : row.person.name })
          avatarFiles: card.view.avatarFiles
          foreground: card.view.foreground
          fontFamily: card.view.fontFamily
          onRequestAvatar: handle => card.view.requestAvatar(handle)
          onPhotoFailed: handle => card.view.setAvatar(handle, "")
        }
        Text {
          id: name
          objectName: "blipTapbackName"
          anchors.left: face.right
          anchors.leftMargin: 8 * card.unit
          anchors.right: emoji.left
          anchors.rightMargin: 14 * card.unit
          anchors.verticalCenter: parent.verticalCenter
          text: row.person.name
          textFormat: Text.PlainText
          elide: Text.ElideRight
          color: card.view.foreground
          font.family: card.view.fontFamily
          font.pixelSize: card.view.fontBody
        }
        Text {
          id: emoji
          anchors.right: parent.right
          anchors.rightMargin: 2 * card.unit
          anchors.verticalCenter: parent.verticalCenter
          text: row.person.emoji
          textFormat: Text.PlainText
          font.pixelSize: card.view.fontEmoji
        }
      }
    }
  }
}
