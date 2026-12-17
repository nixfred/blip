import QtQuick
import QtQuick.Controls

// The draft's menu, in Blip's colours like the message and conversation menus.
// Right-click a misspelled word and it leads with what hunspell would write
// instead; a pick replaces the word. Under that, the rows any text field has.
// ComposerInput decides which word and fetches the suggestions before this
// opens (requestMenu), so the rows are all here from the first frame.
Menu {
  id: menu
  /** The ComposerInput this is about. */
  property var editor: null
  readonly property bool spelling: !!editor && editor.menuWord !== null
  readonly property var suggestions: spelling ? editor.menuSuggestions : []
  /** Paste goes the view's way (startPaste): a copied picture becomes a draft file. */
  signal pasteRequested()
  /** So does Copy (copyText, wl-copy on stdin): Qt's own clipboard does not
   *  reliably reach Wayland from a layer-shell popout. */
  signal copyRequested(string text)
  readonly property bool hasSelection: !!editor && editor.selectionStart < editor.selectionEnd
  function copySelection(cut) {
    if (!hasSelection) return
    // the field's own text, not selectedText: that one may spell a new line U+2029
    copyRequested(editor.text.slice(editor.selectionStart, editor.selectionEnd))
    if (cut && !editor.readOnly) editor.remove(editor.selectionStart, editor.selectionEnd)
  }
  // A MenuItem reads "&x" as a mnemonic; a suggestion is text ("AT&T").
  function label(i) { return i < suggestions.length ? String(suggestions[i]).replace(/&/g, "&&") : "" }
  function pick(i) { if (editor && i < suggestions.length) editor.replaceMenuWord(suggestions[i]) }
  width: Math.max(200, implicitWidth)
  padding: 6
  // Inside the host window, and bare Alt swallowed, for the reasons MessageMenu gives.
  popupType: Popup.Item
  // The rows for the word are set a moment before this opens, and a ListView lays
  // out once a frame: without this the menu takes its place at the height it had
  // LAST time, then grows by the new rows, off the bottom of the panel the draft
  // sits at the bottom of.
  onAboutToShow: if (menu.contentItem) menu.contentItem.forceLayout()
  /** How tall it will open with the rows it has now: what the view places it by. Added up
   *  from the rows, because the list cannot say while the menu is closed: it lays out only
   *  the rows in view and guesses at the rest. A row that comes and goes says so in `wanted`
   *  and takes its height from that, never from `visible`, which is false for every row of a
   *  closed menu whatever the row asked for. */
  function settledHeight() {
    var tall = menu.topPadding + menu.bottomPadding
    for (var i = 0; i < menu.count; i++) {
      var row = menu.itemAt(i)
      if (row && row.wanted !== false) tall += row.implicitHeight
    }
    return tall
  }
  onOpened: if (menu.contentItem && !menu.contentItem.activeFocus) menu.contentItem.forceActiveFocus()
  contentItem: ListView {
    implicitHeight: contentHeight
    model: menu.contentModel
    interactive: Window.window ? contentHeight + menu.topPadding + menu.bottomPadding > menu.height : false
    clip: true
    currentIndex: menu.currentIndex
    focus: true
    Keys.priority: Keys.BeforeItem
    Keys.onPressed: function(event) {
      if (event.key === Qt.Key_Alt || event.key === Qt.Key_AltGr) {
        event.accepted = true
        return
      }
    }
    ScrollIndicator.vertical: ScrollIndicator {}
  }
  background: Rectangle {
    color: menu.palette.window
    border.color: Qt.alpha(menu.palette.windowText, 0.25)
    radius: 7
  }

  MenuItem {
    objectName: "blipSuggestion0"
    text: menu.label(0)
    font.bold: true
    readonly property bool wanted: menu.suggestions.length > 0
    visible: wanted
    enabled: wanted
    height: wanted ? implicitHeight : 0
    onTriggered: menu.pick(0)
  }
  MenuItem {
    objectName: "blipSuggestion1"
    text: menu.label(1)
    font.bold: true
    readonly property bool wanted: menu.suggestions.length > 1
    visible: wanted
    enabled: wanted
    height: wanted ? implicitHeight : 0
    onTriggered: menu.pick(1)
  }
  MenuItem {
    objectName: "blipSuggestion2"
    text: menu.label(2)
    font.bold: true
    readonly property bool wanted: menu.suggestions.length > 2
    visible: wanted
    enabled: wanted
    height: wanted ? implicitHeight : 0
    onTriggered: menu.pick(2)
  }
  MenuItem {
    objectName: "blipSuggestion3"
    text: menu.label(3)
    font.bold: true
    readonly property bool wanted: menu.suggestions.length > 3
    visible: wanted
    enabled: wanted
    height: wanted ? implicitHeight : 0
    onTriggered: menu.pick(3)
  }
  MenuItem {
    objectName: "blipSuggestion4"
    text: menu.label(4)
    font.bold: true
    readonly property bool wanted: menu.suggestions.length > 4
    visible: wanted
    enabled: wanted
    height: wanted ? implicitHeight : 0
    onTriggered: menu.pick(4)
  }
  // A row that is shown but not offered is dimmed. The palette this menu is handed gives every row
  // the theme's text colour, the disabled ones too, so the style no longer greys them: Cut and Copy
  // with nothing selected looked as live as Paste. (A suggestion row is hidden when it is off.)
  MenuItem {
    objectName: "blipNoSuggestions"
    text: "No suggestions"
    readonly property bool wanted: menu.spelling && menu.suggestions.length === 0
    visible: wanted
    enabled: false
    opacity: enabled ? 1 : 0.4
    height: wanted ? implicitHeight : 0
  }
  MenuSeparator {
    readonly property bool wanted: menu.spelling
    visible: wanted
    height: wanted ? implicitHeight : 0
  }
  MenuItem {
    objectName: "blipCut"
    text: "Cut"
    enabled: menu.hasSelection && !menu.editor.readOnly
    opacity: enabled ? 1 : 0.4
    onTriggered: menu.copySelection(true)
  }
  MenuItem {
    objectName: "blipCopy"
    text: "Copy"
    enabled: menu.hasSelection
    opacity: enabled ? 1 : 0.4
    onTriggered: menu.copySelection(false)
  }
  MenuItem {
    objectName: "blipPaste"
    text: "Paste"
    enabled: !!menu.editor && !menu.editor.readOnly
    opacity: enabled ? 1 : 0.4
    onTriggered: menu.pasteRequested()
  }
  MenuSeparator {}
  MenuItem {
    objectName: "blipSelectAll"
    text: "Select All"
    enabled: !!menu.editor && menu.editor.length > 0
    opacity: enabled ? 1 : 0.4
    onTriggered: menu.editor.selectAll()
  }
}
