import QtQuick
import QtQuick.Effects
import "GroupAvatar.mjs" as AvatarModel

// A group without a photo of its own, drawn as Messages draws it: up to seven
// people in circles of falling size, the one who wrote last the largest.
// Custom group photos are rendered by the caller. This is the fallback only.
Item {
  id: root
  property var participants: []
  property var speakers: []
  property var avatarFiles: ({})
  property string fontFamily: "sans-serif"
  readonly property var members: AvatarModel.members(Array.from(participants), Array.from(speakers))
  signal requestAvatar(string handle)

  function settled() {
    for (var i = 0; i < circles.count; i++) {
      var c = circles.itemAt(i)
      if (!c || c.loading || avatarFiles[c.handle] === undefined) return false
    }
    return true
  }

  Repeater {
    id: circles
    // The COUNT, not the list: every refresh of the conversations makes a new
    // list, and a Repeater handed one builds every circle and photo again.
    model: root.members.length
    delegate: Item {
      id: circle
      required property int index
      readonly property var person: root.members[index] || null
      readonly property string handle: person ? person.handle : ""
      readonly property bool hasPhoto: photo.status === Image.Ready
      readonly property bool loading: photo.status === Image.Loading
      x: person ? person.x * root.width : 0
      y: person ? person.y * root.height : 0
      width: person ? person.size * root.width : 0
      height: width
      Component.onCompleted: root.requestAvatar(handle)
      onHandleChanged: root.requestAvatar(handle)
      Image {
        id: photo
        anchors.fill: parent
        visible: false
        source: root.avatarFiles[circle.handle] || ""
        asynchronous: true
        autoTransform: true
        fillMode: Image.PreserveAspectCrop
        sourceSize: Qt.size(128,128)
      }
      Item {
        id: mask
        anchors.fill: parent
        visible: false
        layer.enabled: true
        Rectangle { anchors.fill: parent; radius: width / 2 }
      }
      MultiEffect {
        anchors.fill: parent
        source: photo
        visible: circle.hasPhoto
        maskEnabled: true
        maskSource: mask
        // Half-covered edge pixels stay half there. Cut hard, a circle this small is a square.
        maskThresholdMin: 0.5
        maskSpreadAtMin: 1
      }
      // Not behind a photo: it would show as a rim around it.
      Monogram {
        objectName: "groupAvatarMonogram"
        anchors.fill: parent
        visible: !circle.hasPhoto
        initials: circle.person ? circle.person.initials : ""
        fontFamily: root.fontFamily
      }
    }
  }
}
