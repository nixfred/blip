import QtQuick
import QtQuick.Layouts
import Quickshell.Io
import "AudioWaveform.mjs" as AudioWaveform

// The strip over the draft while a voice message is recorded (voice-record.ts has the microphone). What is
// kept becomes a file in the draft, so nothing is sent without Enter. Another conversation drops it.
Rectangle {
  id: root
  property string script: ""
  /** The conversation it is for; it changing drops the recording. */
  property string chat: ""
  property real unit: 1
  property color textColor: "white"
  property color dimColor: "gray"
  property string fontFamily: "sans-serif"
  property int fontSize: 12
  readonly property bool active: phase !== ""
  property string phase: ""          // "" | "on" | "saving"
  property int ms: 0
  property var levels: []
  property real loudest: 0
  // a muted microphone records just as happily
  readonly property bool silent: phase === "on" && ms >= 2000 && loudest < 0.12
  signal recorded(string path, string label)
  signal failed(string why)

  onChatChanged: cancel()

  function start() {
    if (active || proc.running || chat === "") return
    ms = 0; levels = []; loudest = 0
    phase = "on"
    proc.stdinEnabled = true
    proc.running = true
  }
  function finish() {
    if (phase !== "on") return
    phase = "saving"
    proc.write("stop\n")
  }
  function cancel() {
    if (!active) return
    phase = ""
    proc.write("cancel\n")
    proc.stdinEnabled = false
  }
  function heard(line) {
    var d = null
    try { d = JSON.parse(line) } catch (e) { return }
    if (!d || !active) return
    if (d.done !== true) {
      ms = Number(d.ms) || 0
      loudest = Math.max(loudest, Number(d.level) || 0)
      levels = levels.concat([Number(d.level) || 0]).slice(-120)
      return
    }
    phase = ""
    if (d.path) recorded(String(d.path), "Voice message · " + AudioWaveform.durationLabel(Number(d.ms) || 0))
    else if (d.error) failed(String(d.error))
  }

  Process {
    id: proc
    command: ["bun", root.script]
    stdout: SplitParser { onRead: function(line) { root.heard(line) } }
    // its last line can come after its end, and one that never started says nothing at all
    onRunningChanged: if (!running && root.active) lost.restart(); else lost.stop()
  }
  Timer { id: lost; interval: 1000; onTriggered: if (root.active) { root.phase = ""; root.failed("The recording stopped") } }

  visible: active
  implicitHeight: 36 * unit
  radius: 12 * unit
  color: Qt.alpha(textColor, 0.08)
  Accessible.role: Accessible.StatusBar
  Accessible.name: phase === "saving" ? "Saving the recording" : "Recording a voice message"
  RowLayout {
    anchors.fill: parent
    anchors.leftMargin: 12 * root.unit
    anchors.rightMargin: 6 * root.unit
    spacing: 8 * root.unit
    Rectangle {
      Layout.preferredWidth: 10 * root.unit
      Layout.preferredHeight: 10 * root.unit
      radius: width / 2
      color: "#ff453a"
      opacity: root.phase === "on" ? 1 : 0.4
    }
    Text {
      objectName: "voiceTime"
      text: root.phase === "saving" ? "Saving…" : AudioWaveform.durationLabel(root.ms)
      textFormat: Text.PlainText
      color: root.textColor
      font.family: root.fontFamily
      font.pixelSize: root.fontSize
    }
    Item {
      id: meter
      Layout.fillWidth: true
      Layout.preferredWidth: 0
      Layout.fillHeight: true
      clip: true
      readonly property int step: Math.max(2, Math.round(4 * root.unit))
      readonly property var shown: root.levels.slice(-Math.max(1, Math.floor(width / step)))
      Repeater {
        model: root.silent ? 0 : meter.shown.length
        Rectangle {
          required property int index
          x: index * meter.step
          width: Math.max(1, meter.step / 2)
          height: Math.max(2, (meter.shown[index] || 0) * meter.height * 0.7)
          y: (meter.height - height) / 2
          radius: width / 2
          color: root.textColor
        }
      }
      Text {
        objectName: "voiceSilent"
        visible: root.silent
        anchors.verticalCenter: parent.verticalCenter
        width: parent.width
        text: "No sound from the microphone"
        textFormat: Text.PlainText
        elide: Text.ElideRight
        color: root.dimColor
        font.family: root.fontFamily
        font.pixelSize: root.fontSize
      }
    }
    Repeater {
      model: [{ name: "Discard the recording", sign: "✕" }, { name: "Stop, and attach the recording", sign: "✓" }]
      Rectangle {
        id: sign
        required property int index
        required property var modelData
        objectName: index === 0 ? "voiceCancel" : "voiceStop"
        function press() { if (index === 0) root.cancel(); else root.finish() }
        Layout.preferredWidth: 24 * root.unit
        Layout.preferredHeight: 24 * root.unit
        radius: width / 2
        enabled: root.phase === "on"
        opacity: enabled ? 1 : 0.4
        color: signHover.hovered ? Qt.alpha(root.textColor, 0.14) : "transparent"
        Accessible.role: Accessible.Button
        Accessible.name: modelData.name
        Accessible.onPressAction: press()
        Text {
          anchors.centerIn: parent
          text: sign.modelData.sign
          textFormat: Text.PlainText
          color: root.textColor
          font.family: root.fontFamily
          font.pixelSize: root.fontSize
        }
        HoverHandler { id: signHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: sign.press() }
      }
    }
  }
}
