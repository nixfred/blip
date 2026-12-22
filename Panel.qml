import "AddressLinks.mjs" as AddressLinks
import "PanelSize.mjs" as PanelSize
import QtQuick
import QtQuick.Shapes
import QtQuick.Controls
import QtQuick.Layouts
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Blip panel — threads, then an iMessage-style conversation with a compose box.
//
//   list         → every thread, newest first, unread marked
//   conversation → bubbles: mine blue on the right, theirs grey on the left,
//                  grouped by sender with one timestamp per run, day dividers,
//                  compose box pinned at the bottom. Esc goes back.
//
// Reads its thread list from the host widget so there is exactly one poller.
// Bubble decoration (grouping, day labels, times) is computed in thread.ts,
// where it is unit-tested; this file only renders.
Panel {
  id: root
  moduleName: "nixfred.blip"
  manageIpc: false

  property var anchorItem: null
  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root

  property real preferredWidth: 0
  property real preferredHeight: 0
  property bool resized: false
  readonly property string sizeHelper: decodeURIComponent(Qt.resolvedUrl("panel-size-store.ts").toString().replace(/^file:\/\//, ""))
  Process {
    command: ["bun", root.sizeHelper]
    running: true
    stdout: StdioCollector {
      onStreamFinished: {
        if (root.resized || text.length > 256) return
        try {
          var size = PanelSize.parseSize(JSON.parse(text))
          if (size) { root.preferredWidth = size.width; root.preferredHeight = size.height }
        } catch (e) { }
      }
    }
  }
  Process { id: saveSize }
  Timer {
    id: saveDebounce
    interval: 250
    onTriggered: {
      if (saveSize.running) { restart(); return }
      saveSize.command = ["bun", root.sizeHelper, String(Math.round(root.preferredWidth)), String(Math.round(root.preferredHeight))]
      saveSize.running = true
    }
  }

  // ---- proxies: BarWidget and the IPC hooks talk to the panel, the view does the work
  readonly property bool inThread: view.inThread
  readonly property var active: view.active
  readonly property bool loading: view.loading
  readonly property bool rendered: view.rendered && !view.historyOpen
  readonly property string seenTs: view.seenTs
  readonly property string activeLastTs: view.activeLastTs

  // Hidden on a conversation (the hotkey again, a click outside, another
  // panel), the panel comes back on it. Left at the list, it opens on the
  // list, the cursor on the newest received message's conversation.
  // The popout hangs under the bar icon it is anchored to, and Omarchy's panel reads where that icon
  // is only when it is given an anchor or when something between the bar and the icon changes shape
  // (its TransformWatcher: a place read through mapToItem is not a binding). Dragging the icon to
  // another place on the bar is neither (Jon, 2026-12-16: dragged into the bar's centre, "why does it
  // still pop up in the right area?"). The bar keeps the widget through a drag and sets it down in
  // room the drag had already opened, so nothing changes shape after the move, and the panel keeps
  // the place it read last, part-way through the drag: not the old one and not the new one, until
  // the shell restarts. Omarchy's own popouts do the same. Naming the anchor again is what makes the
  // panel read it again, so every open starts from where the icon is now. Not while the panel's
  // window is mapped (open, or fading out): it takes its screen from its anchor.
  function seatAnchor() {
    var seat = root.anchorItem
    if (!seat) return
    root.anchorItem = null
    root.anchorItem = seat
  }
  function open(preparedSmsDraft) {
    if (!panel.visible) root.seatAnchor()
    // The accepted SMS draft already selected its thread; do not reset or
    // resume another conversation. All opens still share one show path.
    if (preparedSmsDraft === true) {
      if (!opened && hostWidget) hostWidget.refresh(true, false)
    } else if (view.resumable) view.resume()
    else { view.resetToList(); view.land() }
    controller.show()
  }
  function close() { controller.hide() }
  function toggle() { opened ? close() : open() }

  // The map an address opened is a window of its own, in the centre of the display, and the popout
  // stays open beside it (Jon, 2026-12-16: "leave blip open and just have a real floating window").
  // A popout is a layer over the whole screen: it has the keyboard, and a click anywhere outside its
  // card closes it, so left as it is the map could be seen and not used. While `mapAside`, the panel
  // is Omarchy's `yielding`: it stays on show, only its card takes clicks, and the keyboard and
  // every other click go to the windows, the map first (BarWidget gives it the keyboard when it
  // opens). It ends three ways. The map closes, and the popout is as it was. The popout closes, and
  // the map is a window like any other. Or the reader clicks the card: that click brings the
  // keyboard back, and from then on the popout is its usual self, the map still open under it. The
  // keyboard moves on a click and never on the pointer passing over: a message half typed must not
  // land in whatever window the pointer came to rest on. On an Omarchy whose panel cannot step aside
  // the popout closes instead, so the map can be used at once.
  property bool mapAside: false
  readonly property string mapAddress: hostWidget ? String(hostWidget.mapAddress || "") : ""
  function canStepAside() { return typeof panel.yielding === "boolean" }
  function mapShown() {
    if (!opened || mapAddress === "") { mapAside = false; return }
    if (canStepAside()) mapAside = true
    else close()
  }
  onMapAddressChanged: mapShown()
  onOpenedChanged: if (!opened) mapAside = false
  onMapAsideChanged: if (canStepAside()) panel.yielding = mapAside
  function switchPanel(direction) {
    if (bar && typeof bar.switchPanelFrom === "function")
      return bar.switchPanelFrom(barIdentity, direction)
    return false
  }
  function openThread(t) { view.openThread(t) }
  function openSmsDraft(thread, body) {
    if (!view.openSmsDraft(thread, body)) return false
    root.open(true)
    Qt.callLater(view.focusDefault)
    return true
  }
  function markAllRead() { view.markAllRead() }
  function pushReload() { view.pushReload() }
  function cityStatus() { return view.cityStatus() }
  // A closed popout still remembers its last thread; never let IPC send into it blind.
  function composeAndSend(text) { if (!opened) return "panel closed — open the conversation first"; return view.composeAndSend(text) }
  function bubbleModel() { return view.bubbleModel() }
  function showSettings() { if (!opened) open(); view.showSettings() }
  function searchFor(query) { if (!opened) open(); return view.searchFor(query) }
  function newChatFor(query) { if (!opened) open(); return view.newChatFor(query) }
  function shareLink(url) { if (!opened) open(); return view.shareLink(url) }

  // ------------------------------------------------------------ panel
  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    focusTarget: view.inThread ? view.composeEditor : view.navigationKeys
    readonly property real sizeUnit: Style.space(100) / 100
    readonly property var fittedSize: PanelSize.fitSize(
      root.preferredWidth || Style.space(352),
      root.preferredHeight || panel.fittedContentHeight(
        view.contactsOpen || view.inThread ? Style.space(640) : Math.max(view.contentHeightHint,
          (view.newMode || view.searching) ? Style.space(280) : 0), Style.space(640)),
      panel.screenW, panel.screenH, panel.availableCardWidth, panel.availableCardHeight, panel.sizeUnit)
    contentWidth: fittedSize.width
    contentHeight: fittedSize.height


    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      // PanelKeyCatcher runs BEFORE any focused descendant (Keys.BeforeItem).
      // Without this it swallows every letter typed into the compose box.
      // Any focused editor — the compose box or a bubble being selected —
      // must receive its own keys (Ctrl+C, arrows, Esc), and so must the
      // modal share sheet when opened from the conversation list.
      blocked: view.editorActive || view.shareUrl !== ""
      onCloseRequested: if (!view.unwind()) root.close()
      // (through Blip's own buttons and search field first)
      onTabRequested: function(direction) { view.tabTo(direction) }
      // (the catcher sends one or the other: dx for Left, Right, h and l)
      onMoveRequested: function(dx, dy) { view.leaveButton(); view.moveCursor(dy, dx) }
      onActivateRequested: if (!view.pressFocused()) view.activateCursor()
      onReturnRequested:   if (!view.pressFocused()) view.activateCursor()
      onTextKey: function(text, modifiers) { view.handleTextKey(text, modifiers) }

      BlipView {
        id: view
        anchors.fill: parent
        hostWidget: root.hostWidget
        surfaceOpen: root.opened
        // Where the card is, for the map to open clear of. Only where the popout stays on show for
        // the map: one that closes for it is in nobody's way, and the map is centred.
        mapAvoid: root.opened && root.canStepAside()
          ? AddressLinks.mapAvoidLine(panel.screen ? panel.screen.name : "", panel.cardTarget) : ""
        foreground: root.bar ? root.bar.foreground : Commons.Color.foreground
        urgent: root.bar ? root.bar.urgent : Commons.Color.urgent
        themeFont: root.bar ? root.bar.fontFamily : Style.font.family
        cardInset: panel.padding
        cardRadius: Style.cornerRadius
        onNavigationFocusRequested: view.navigationKeys.forceActiveFocus()
        // (with no other panel on the bar, Tab comes round to the list)
        onTabbedOut: function(direction) { if (!root.switchPanel(direction)) view.navigationKeys.forceActiveFocus() }
      }
    }
    // Stepped aside for the map, the card still takes clicks, and the first one brings the keyboard
    // back. The press is not kept: it goes on to what was pressed.
    MouseArea {
      id: mapAsideCatch
      anchors.fill: parent
      anchors.margins: -panel.padding
      z: 200
      visible: root.mapAside
      acceptedButtons: Qt.AllButtons
      onPressed: function(mouse) { root.mapAside = false; mouse.accepted = false }
    }
    MouseArea {
      id: resizeGrip
      objectName: "blipResizeGrip"
      // On the corner that moves. Omarchy holds a card to the display's edge on the side its icon is
      // on, and to the bar; a grip on a held corner cannot follow the pointer. Kept through a drag.
      readonly property string heldX: PanelSize.heldEnd(panel.barPos === "left" ? "start" : panel.barPos === "right" ? "end" : "",
        panel.sectionAlign, panel.cardOrigin.x, panel.contentWidth, panel.screenW, panel.margin)
      readonly property string heldY: PanelSize.heldEnd(panel.barPos === "top" ? "start" : panel.barPos === "bottom" ? "end" : "",
        panel.sectionAlign, panel.cardOrigin.y, panel.contentHeight, panel.screenH, panel.margin)
      property string dragX: ""
      property string dragY: ""
      function settle() { if (!pressed) { dragX = heldX; dragY = heldY } }
      onHeldXChanged: settle()
      onHeldYChanged: settle()
      onPressedChanged: settle()
      Component.onCompleted: settle()
      readonly property bool onLeft: dragX === "end"
      readonly property bool onTop: dragY === "end"
      // The parent is inset by popup padding; extend into that padding so
      // the grip sits against the card's inner border, not the content edge.
      x: onLeft ? -panel.padding : parent.width + panel.padding - width
      y: onTop ? -panel.padding : parent.height + panel.padding - height
      width: Style.space(20); height: Style.space(20)
      Accessible.name: "Resize Blip"
      z: 100
      cursorShape: onLeft === onTop ? Qt.SizeFDiagCursor : Qt.SizeBDiagCursor
      preventStealing: true
      property point startPoint
      property real startWidth
      property real startHeight
      onPressed: function(mouse) {
        startPoint = mapToItem(null, mouse.x, mouse.y)
        startWidth = panel.contentWidth
        startHeight = panel.contentHeight
      }
      onPositionChanged: function(mouse) {
        if (!pressed) return
        var point = mapToItem(null, mouse.x, mouse.y)
        var size = PanelSize.fitSize(startWidth + (point.x-startPoint.x)*PanelSize.growth(dragX),
          startHeight + (point.y-startPoint.y)*PanelSize.growth(dragY), panel.screenW, panel.screenH,
          panel.availableCardWidth, panel.availableCardHeight, panel.sizeUnit)
        root.resized = true
        root.preferredWidth = size.width
        root.preferredHeight = size.height
      }
      onReleased: if (root.resized) saveDebounce.restart()
      onCanceled: if (root.resized) saveDebounce.restart()
      // Three lines across the corner, each from one side of it to the other: 45 degrees, one step
      // apart and centred on its diagonal. Drawn for the bottom right, turned for the others.
      Shape {
        id: gripLines
        readonly property real step: Style.space(4)
        readonly property real far: width - Style.space(4)
        anchors.fill: parent
        preferredRendererType: Shape.CurveRenderer
        // seldom wanted, and all there is to say that a shell's window can be resized: there, but faint
        opacity: resizeGrip.containsMouse || resizeGrip.pressed ? 0.8 : 0.15
        Behavior on opacity { NumberAnimation { duration: 120 } }
        transform: Scale {
          origin.x: resizeGrip.width / 2
          origin.y: resizeGrip.height / 2
          xScale: resizeGrip.onLeft ? -1 : 1
          yScale: resizeGrip.onTop ? -1 : 1
        }
        ShapePath {
          strokeColor: view.foreground
          strokeWidth: gripLines.step * 0.375
          fillColor: "transparent"
          capStyle: ShapePath.RoundCap
          PathMove { x: gripLines.far; y: gripLines.far - 1 * gripLines.step }
          PathLine { x: gripLines.far - 1 * gripLines.step; y: gripLines.far }
          PathMove { x: gripLines.far; y: gripLines.far - 2 * gripLines.step }
          PathLine { x: gripLines.far - 2 * gripLines.step; y: gripLines.far }
          PathMove { x: gripLines.far; y: gripLines.far - 3 * gripLines.step }
          PathLine { x: gripLines.far - 3 * gripLines.step; y: gripLines.far }
        }
      }
      hoverEnabled: true
    }

  }
}
