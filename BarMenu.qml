import QtQuick
import qs.Commons
import qs.Ui

// The bar icon's right-click menu. A file of its own, behind a Loader: PopupMenuRow came to Omarchy after
// Blip did, and a type that is missing must not take the widget off the bar.
PopupCard {
  id: menu
  property var host: null
  property var entries: []
  function show() {
    entries = host.barMenuEntries()
    open = true
  }
  padding: Style.spacing.sm
  contentWidth: fittedContentWidth(widest.width + Style.spacing.controlPaddingX * 3 + padding * 2)
  contentHeight: fittedContentHeight(rows.implicitHeight)
  Column {
    id: rows
    width: parent.width
    TextMetrics {
      id: widest
      font.family: Style.font.family
      font.pixelSize: Style.font.body
      text: menu.entries.reduce(function(most, e) { return e.text.length > most.length ? e.text : most }, "")
    }
    Repeater {
      model: menu.entries
      PopupMenuRow {
        required property var modelData
        text: modelData.text
        enabled: modelData.off !== true
        opacity: enabled ? 1 : 0.4
        onTriggered: { menu.open = false; menu.host.barMenuPick(modelData.pick) }
      }
    }
  }
}
