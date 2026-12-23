import QtQuick
import QtQuick.Effects
import qs.Commons
import "AvatarSize.mjs" as AvatarSize

// An avatar: a photo, a group's people, or a monogram. The one place it is drawn and the one place
// its size is, for a pinned tile, a row and a message's sender, in the popout and in the window.
// What the caller puts inside (the unread dot, the moon) lies over it.
Rectangle {
  id: avatar
  property var thread: null
  property bool group: false
  property string use: "row"             // "pin", "row" or "sender"
  property int pinCap: AvatarSize.DEFAULT_AVATAR_SIZE  // custom user size (`avatar_size=32..88`, default 56)
  property real room: Infinity          // what a pinned tile has for it: a pin grows with the list, up to its size
  property var avatarFiles: ({})
  property color foreground: "white"
  property string fontFamily: "sans-serif"
  signal requestAvatar(string handle)
  signal photoFailed(string handle)

  // User-resizable avatar sizes (`avatar-size.ts` / `AvatarSize.mjs`, default pin 56, range 32..88).
  readonly property var sizes: AvatarSize.avatarSizes(pinCap)
  readonly property real size: Math.max(0, Math.floor(Math.min(Style.space(sizes[use] || 36), room)))
  // A group binds to ITS OWN chat id (its Messages group photo); a DM to the person. Binding a group
  // to `handle` showed whoever spoke last, their contact photo one minute and initials the next.
  readonly property string avatarHandle: !thread ? "" : group ? String(thread.chat) : String(thread.handle || thread.chat || "")

  /** Whether everything it shows is there: each photo asked for has been answered, and has loaded. */
  function settled() {
    return avatarFiles[avatarHandle] !== undefined && photo.status !== Image.Loading
      && (!people.active || people.item !== null && people.item.settled())
  }

  implicitWidth: size
  implicitHeight: size   // never width: a layout, where most of these are, would override it
  radius: width / 2
  // Behind a group's people it is only a hint, as in Messages: they carry the avatar.
  color: Qt.rgba(foreground.r, foreground.g, foreground.b, people.active ? 0.07 : photo.status === Image.Ready ? 0.18 : 0)
  Component.onCompleted: requestAvatar(avatarHandle)
  onAvatarHandleChanged: requestAvatar(avatarHandle)

  Image {
    id: photo
    anchors.fill: parent
    visible: false
    source: avatar.avatarFiles[avatar.avatarHandle] || ""
    asynchronous: true
    fillMode: Image.PreserveAspectCrop
    autoTransform: true
    sourceSize.width: avatar.use === "pin" ? 192 : 96
    sourceSize.height: avatar.use === "pin" ? 192 : 96
    // a stale or corrupt cache file: initials, and no retry this session
    onStatusChanged: if (status === Image.Error && avatar.avatarHandle !== "") avatar.photoFailed(avatar.avatarHandle)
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
    visible: photo.status === Image.Ready
    maskEnabled: true
    maskSource: mask
    maskThresholdMin: 0.5   // a smooth edge, as in GroupAvatar
    maskSpreadAtMin: 1
  }
  Loader {
    id: people
    anchors.fill: parent
    active: photo.status !== Image.Ready && avatar.group && ((avatar.thread || {}).participants || []).length > 0
    sourceComponent: GroupAvatar {
      participants: (avatar.thread || {}).participants || []
      speakers: (avatar.thread || {}).speakers || []
      avatarFiles: avatar.avatarFiles
      fontFamily: avatar.fontFamily
      onRequestAvatar: handle => avatar.requestAvatar(handle)
    }
  }
  Monogram {
    anchors.fill: parent
    visible: photo.status !== Image.Ready && !people.active
    name: String((avatar.thread || {}).name || "")
    fontFamily: avatar.fontFamily
  }
}
