import QtQuick
import QtQuick.Controls
import "AudioWaveform.mjs" as AudioWaveform

// What lies over a video in a conversation: the play button Messages draws in its middle, and while it
// plays or is paused part-way, a line to move along it, the time left and the sound.
Item {
  id: controls
  objectName: "blipVideoControls"
  // fetched and begun: there is a player to talk to
  property bool started: false
  property bool playing: false
  property bool loading: false
  property bool muted: false
  property real positionMs: 0
  property real durationMs: 0
  property bool seekable: false
  property string fontFamily: "sans-serif"
  property int fontSize: 12
  property real unit: 1
  readonly property bool shown: !playing || over.hovered || line.pressed
  signal toggleRequested()
  signal seekRequested(real ms)
  signal muteRequested()

  HoverHandler { id: over; cursorShape: Qt.PointingHandCursor }

  Rectangle {
    objectName: "blipVideoPlay"
    anchors.centerIn: parent
    width: Math.min(Math.round(38 * controls.unit), controls.width * 0.6, controls.height * 0.6)
    height: width
    radius: width / 2
    color: "#b0d2d2d2"
    opacity: controls.shown ? 1 : 0
    visible: opacity > 0
    Behavior on opacity { NumberAnimation { duration: 120 } }
    Accessible.role: Accessible.Button
    Accessible.name: controls.loading ? "Loading video" : controls.playing ? "Pause video" : "Play video"
    Accessible.onPressAction: controls.toggleRequested()
    Canvas {
      id: triangle
      anchors.centerIn: parent
      width: parent.width * 0.44; height: width
      visible: !controls.playing && !controls.loading
      onWidthChanged: requestPaint()
      onPaint: {
        var c = getContext("2d")
        c.reset(); c.fillStyle = "#3a3a3c"
        c.beginPath(); c.moveTo(width * 0.18, height * 0.06); c.lineTo(width * 0.96, height / 2); c.lineTo(width * 0.18, height * 0.94)
        c.closePath(); c.fill()
      }
    }
    Row {
      anchors.centerIn: parent
      spacing: parent.width * 0.12
      visible: controls.playing && !controls.loading
      Repeater { model: 2; Rectangle { width: controls.unit * 4; height: controls.unit * 14; radius: 1; color: "#3a3a3c" } }
    }
    Canvas {
      anchors.centerIn: parent
      width: parent.width * 0.56; height: width
      visible: controls.loading
      onWidthChanged: requestPaint()
      onPaint: {
        var c = getContext("2d")
        c.reset(); c.strokeStyle = "#3a3a3c"; c.lineWidth = Math.max(2, width * 0.12); c.lineCap = "round"
        c.beginPath(); c.arc(width / 2, height / 2, width / 2 - c.lineWidth, 0, Math.PI * 1.5); c.stroke()
      }
      RotationAnimator on rotation { running: controls.loading; from: 0; to: 360; duration: 900; loops: Animation.Infinite }
    }
  }

  Rectangle {
    id: bar
    objectName: "blipVideoBar"
    readonly property bool wanted: controls.started && !controls.loading && controls.shown && controls.width >= 120 * controls.unit
    anchors { left: parent.left; right: parent.right; bottom: parent.bottom; margins: Math.round(8 * controls.unit) }
    height: Math.round(28 * controls.unit)
    radius: height / 2
    color: "#99000000"
    opacity: wanted ? 1 : 0
    visible: opacity > 0
    Behavior on opacity { NumberAnimation { duration: 120 } }
    // A press on the bar is not a press on the video. MouseAreas, here and on the sound: a TapHandler only
    // watches a press, so the bubble's own would have paused the video as well.
    MouseArea { anchors.fill: parent; acceptedButtons: Qt.LeftButton }
    Slider {
      id: line
      objectName: "blipVideoLine"
      anchors { left: parent.left; leftMargin: Math.round(12 * controls.unit); right: timeLeft.left; rightMargin: Math.round(8 * controls.unit); verticalCenter: parent.verticalCenter }
      height: parent.height
      padding: 0
      focusPolicy: Qt.NoFocus
      from: 0; to: Math.max(1, controls.durationMs)
      enabled: controls.seekable
      Accessible.name: "Video position"
      onMoved: controls.seekRequested(value)
      Binding on value { value: controls.positionMs; when: !line.pressed }
      background: Rectangle {
        anchors.verticalCenter: parent.verticalCenter
        width: line.width; height: Math.max(3, Math.round(3 * controls.unit)); radius: height / 2
        color: "#66ffffff"
        Rectangle { width: line.visualPosition * parent.width; height: parent.height; radius: height / 2; color: "white" }
      }
      handle: Rectangle {
        x: line.visualPosition * (line.width - width)
        anchors.verticalCenter: parent.verticalCenter
        width: Math.round(10 * controls.unit); height: width; radius: width / 2
        color: "white"
      }
    }
    Text {
      id: timeLeft
      anchors { right: sound.left; verticalCenter: parent.verticalCenter }
      text: AudioWaveform.durationLabel(Math.max(0, controls.durationMs - controls.positionMs))
      textFormat: Text.PlainText
      color: "white"
      font.family: controls.fontFamily
      font.pixelSize: controls.fontSize
    }
    Item {
      id: sound
      objectName: "blipVideoSound"
      anchors { right: parent.right; rightMargin: Math.round(4 * controls.unit); verticalCenter: parent.verticalCenter }
      width: parent.height; height: parent.height
      Accessible.role: Accessible.Button
      Accessible.name: controls.muted ? "Unmute video" : "Mute video"
      Accessible.onPressAction: controls.muteRequested()
      Canvas {
        id: speaker
        anchors.centerIn: parent
        width: Math.round(14 * controls.unit); height: width
        readonly property bool off: controls.muted
        onOffChanged: requestPaint()
        onPaint: {
          var c = getContext("2d"), u = width / 14
          c.reset(); c.fillStyle = "white"; c.strokeStyle = "white"; c.lineWidth = 1.5 * u; c.lineCap = "round"
          c.beginPath(); c.moveTo(1 * u, 5 * u); c.lineTo(3.5 * u, 5 * u); c.lineTo(7 * u, 2 * u); c.lineTo(7 * u, 12 * u)
          c.lineTo(3.5 * u, 9 * u); c.lineTo(1 * u, 9 * u); c.closePath(); c.fill()
          c.beginPath()
          if (off) { c.moveTo(9.5 * u, 5 * u); c.lineTo(13 * u, 9 * u); c.moveTo(13 * u, 5 * u); c.lineTo(9.5 * u, 9 * u) }
          else { c.arc(7 * u, 7 * u, 3 * u, -0.8, 0.8); c.moveTo(7 * u + 5.5 * u * Math.cos(0.8), 7 * u - 5.5 * u * Math.sin(0.8)); c.arc(7 * u, 7 * u, 5.5 * u, -0.8, 0.8) }
          c.stroke()
        }
      }
      MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: controls.muteRequested() }
    }
  }
}
