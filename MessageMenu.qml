import "TapbackActions.mjs" as TapbackActions
import QtQuick
import QtQuick.Controls

// One menu for text bubbles, link previews and attachments. Actions stay in
// BlipView, using the same clipboard, browser, share-sheet and fetch paths as
// before. An attachment (picture or file chip) gets Open / Copy image / Save…
// in place of the text rows; which rows show comes from
// MessageActions.attachmentActions. With
// tapbacks=on, classic tapbacks and the expandable emoji picker lead it:
// 1–6 pick a classic and 0 opens the picker, or Left/Right and Enter/Space choose from the strip;
// Down goes on to the row of emoji used lately, and from there to the rows below.
Menu {
  id: menu
  implicitWidth: 314
  padding: 6
  // Render inside the host window (no xdg_popup seat grab) and swallow bare
  // Alt presses before QQuickMenu::keyPressEvent closes the menu. With
  // altwin:swap_alt_win, the Copilot screenshot chord (ALT+SHIFT+F23) delivers
  // Alt before F23, which otherwise slammed the right-click menu shut before
  // omasnap could capture it.
  popupType: Popup.Item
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
      // (a held Up stops at the top, it does not go round)
      if (event.key === Qt.Key_Up && !event.isAutoRepeat && menu.upToLast()) event.accepted = true
      else if (menu.chooseLetter(event)) event.accepted = true
    }
    ScrollIndicator.vertical: ScrollIndicator {}
  }
  background: Rectangle {
    color: menu.palette.window
    border.color: Qt.alpha(menu.palette.windowText, 0.25)
    radius: 14
  }
  /** Up with nothing above is the last row: the reminders are a long way down from the tapbacks. */
  function upToLast() {
    function row(i) { var it = menu.itemAt(i); return !!it && it.visible && it.enabled && it.text !== undefined }
    if (menu.currentIndex > 0 && menu.tapbacksShown) return false
    for (var i = 0; i < menu.currentIndex; i++) if (row(i)) return false
    for (var last = menu.count - 1; last > menu.currentIndex; last--) if (row(last)) { menu.currentIndex = last; return true }
    return false
  }
  property string linkUrl: ""
  /** A street address: the only `geo:` links a bubble holds are the ones address-links.ts makes. */
  readonly property bool mapLink: /^geo:/i.test(menu.linkUrl)
  readonly property bool eventLink: /^blip-event:/.test(menu.linkUrl)
  /** A parcel's number: only track-links.ts makes these. */
  readonly property bool trackLink: /^blip-track:/.test(menu.linkUrl)
  /** The right-clicked attachment's rows ({open, copy, save, saveLabel}); null = none. */
  property var attachmentRows: null
  readonly property bool attachmentShown: !!menu.attachmentRows && menu.attachmentRows.open === true
  readonly property bool textRowsShown: menu.linkUrl === "" && !menu.attachmentShown
  property bool canReply: false
  property bool canQuote: false
  property bool canCopy: false
  /** Undo Send: own plain text, inside two minutes, and unsend=on. Hidden on
   *  link and attachment menus (textRowsShown). */
  property bool canUnsend: false
  /** The message names a day or a time. */
  property bool canAddEvent: false
  /** How many parcel numbers the message holds. */
  property int parcels: 0
  /** Edit: the same messages, for fifteen minutes, and edit=on. */
  property bool canEdit: false
  property bool canSaveMessage: false
  property bool messageSaved: false
  property bool reminderSet: false
  signal saveMessage(string action)
  signal replyRequested()
  signal quoteRequested()
  signal copyRequested()
  property bool canForward: false
  signal forwardRequested()
  signal eventRequested()
  signal trackRequested()
  signal unsendRequested()
  /** "Send as Text Message", on a message that has yet to arrive. */
  property string asText: ""
  signal textRequested()
  signal editRequested()
  /** Delete: one message from the reader's own devices, and delete=on. */
  property bool canDelete: false
  signal deleteRequested()
  signal openRequested(string url)
  signal copyLinkRequested(string url)
  signal shareRequested(string url)
  signal openAttachmentRequested()
  signal copyImageRequested()
  signal saveAttachmentRequested()
  // Tapbacks: shown only for a bubble imsg-react acts on; the one you have is
  // highlighted, and choosing it again takes it back.
  property bool tapbacksShown: false
  property string myTapback: ""
  /** Opened from the keyboard (Ctrl+E): each tapback shows its number key. */
  property bool keyHints: false
  /** The emoji used lately: a row of them under the six classics, and they
   *  lead the grid behind the strip's last button. */
  property var reactionFirst: []
  signal tapbackRequested(string kind)
  /** Somebody reacted: whose tapback is whose. Also with tapbacks=off, which is about giving them. */
  property bool canSeeWho: false
  signal whoRequested()
  // a click and a key go the same way
  function pickTapback(kind) {
    menu.tapbackRequested(kind)
    menu.close()
  }
  // The row has the keys when the menu opens, whether by click or Ctrl+E, and
  // is the menu's first item: Down leaves it, Up from "Quote in draft" comes
  // back. Menu gives focus only to a MenuItem it moves to, so the row takes it.
  onOpened: {
    tapbackStrip.reset(menu.keyHints)
    if (menu.tapbacksShown) {
      menu.currentIndex = 0
      tapbackStrip.forceActiveFocus()
    } else if (menu.contentItem) {
      menu.contentItem.forceActiveFocus()
    }
  }
  // A row and the letter that chooses it, drawn at its right end. Case matters: R is Shift+R.
  // With a message selected and no menu, the same letters work with Ctrl (BlipView's historyKey).
  component MessageRow: MenuItem {
    id: messageRow
    property string letter: ""
    Text {
      objectName: "letter"
      anchors.right: parent.right
      anchors.rightMargin: 12
      anchors.verticalCenter: parent.verticalCenter
      text: messageRow.letter
      textFormat: Text.PlainText
      font: messageRow.font
      color: messageRow.highlighted ? menu.palette.highlightedText : menu.palette.windowText
      opacity: messageRow.highlighted ? 0.85 : 0.5
      Accessible.ignored: true
    }
  }
  /** A letter, with or without Ctrl: the row on show that carries it. Not a held key: the r that
   *  opened this menu must not go on to set a reminder. Nor one typed over the open catalogue. */
  function chooseLetter(event) {
    if (event.isAutoRepeat || event.modifiers & (Qt.AltModifier | Qt.MetaModifier)) return false
    if (event.key < Qt.Key_A || event.key > Qt.Key_Z) return false
    if (tapbackStrip.visible && tapbackStrip.expanded && menu.currentIndex <= 0) return false
    var letter = String.fromCharCode(event.key)
    if (!(event.modifiers & Qt.ShiftModifier)) letter = letter.toLowerCase()
    for (var i = 0; i < menu.count; i++) {
      var it = menu.itemAt(i)
      if (!it || it.letter !== letter || !it.visible || !it.enabled) continue
      it.triggered()
      menu.close()
      return true
    }
    return false
  }
  onCurrentIndexChanged: if (menu.currentIndex === 0 && menu.tapbacksShown) tapbackStrip.forceActiveFocus()

  ReactionPicker {
    id: tapbackStrip
    visible: menu.tapbacksShown
    focus: menu.tapbacksShown
    activeFocusOnTab: menu.tapbacksShown
    width: menu.availableWidth
    height: visible ? implicitHeight + 4 : 0
    font: menu.font
    palette: menu.palette
    currentKind: menu.myTapback
    keyHints: menu.keyHints
    first: menu.reactionFirst
    onChosen: function(kind) { menu.pickTapback(kind) }
  }
  MenuSeparator {
    visible: menu.tapbacksShown
    height: visible ? implicitHeight : 0
  }

  MessageRow {
    text: "See who reacted"
    letter: "w"
    visible: menu.canSeeWho
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.whoRequested()
  }
  MessageRow {
    text: "Open"
    letter: "o"
    visible: menu.attachmentShown
    enabled: visible
    height: visible ? implicitHeight : 0
    onTriggered: menu.openAttachmentRequested()
  }
  MessageRow {
    text: "Copy image"
    letter: menu.canCopy ? "C" : "c"
    visible: menu.attachmentShown && menu.attachmentRows.copy === true
    enabled: visible
    height: visible ? implicitHeight : 0
    onTriggered: menu.copyImageRequested()
  }
  MessageRow {
    text: menu.attachmentShown ? String(menu.attachmentRows.saveLabel || "Save…") : "Save…"
    letter: "S"
    visible: menu.attachmentShown && menu.attachmentRows.save === true
    enabled: visible
    height: visible ? implicitHeight : 0
    onTriggered: menu.saveAttachmentRequested()
  }
  MessageRow {
    text: menu.asText.replace("Text Message", "text message")      // Messages' own capitals stay on the line under a bubble
    letter: "T"
    visible: menu.asText !== ""
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.textRequested()
  }
  MessageRow {
    text: "Reply"
    letter: "t"
    visible: menu.canReply
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.replyRequested()
  }
  // (a row shown but not offered is dimmed, icon and all: the palette's text colour is the disabled rows' too)
  MessageRow {
    text: "Quote in draft"
    letter: "q"
    visible: menu.textRowsShown || menu.canQuote
    height: visible ? implicitHeight : 0
    enabled: visible && menu.canQuote
    opacity: enabled ? 1 : 0.4
    onTriggered: menu.quoteRequested()
  }
  MessageRow {
    text: "Copy message"
    letter: "c"
    visible: menu.textRowsShown || menu.canCopy
    height: visible ? implicitHeight : 0
    enabled: visible && menu.canCopy
    opacity: enabled ? 1 : 0.4
    onTriggered: menu.copyRequested()
  }
  MessageRow {
    text: "Forward…"
    letter: "f"
    visible: menu.canForward
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.forwardRequested()
  }
  MessageRow {
    text: "Edit"
    letter: "E"
    visible: menu.canEdit && menu.textRowsShown
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.editRequested()
  }
  MessageRow {
    text: "Add to calendar…"
    letter: "e"
    visible: menu.canAddEvent && (menu.linkUrl === "" || menu.keyHints)
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.eventRequested()
  }
  MessageRow {
    text: menu.parcels > 1 ? "Track a package…" : "Track package"
    letter: "p"
    visible: menu.parcels > 0 && (menu.linkUrl === "" || menu.keyHints)
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.trackRequested()
  }
  MessageRow {
    text: "Undo send"
    letter: "u"
    visible: menu.canUnsend && menu.textRowsShown
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.unsendRequested()
  }
  MessageRow {
    letter: menu.eventLink ? "e" : menu.trackLink ? "p" : "o"
    text: menu.eventLink ? "Add to calendar…" : menu.trackLink ? "Track package" : menu.mapLink ? "Open in Maps" : "Open in browser"
    visible: menu.linkUrl !== ""
    enabled: visible
    height: visible ? implicitHeight : 0
    onTriggered: menu.openRequested(menu.linkUrl)
  }
  MessageRow {
    letter: "l"
    text: menu.mapLink ? "Copy address" : menu.trackLink ? "Copy tracking number" : "Copy link"
    visible: menu.linkUrl !== "" && !menu.eventLink
    enabled: visible
    height: visible ? implicitHeight : 0
    onTriggered: menu.copyLinkRequested(menu.linkUrl)
  }
  MessageRow {
    text: "Share link…"
    letter: "L"
    // the share sheet is for a page: a QR code and LocalSend take an http(s) link
    visible: menu.linkUrl !== "" && !menu.mapLink && !menu.eventLink && !menu.trackLink
    enabled: visible
    height: visible ? implicitHeight : 0
    onTriggered: menu.shareRequested(menu.linkUrl)
  }
  MessageRow {
    text: menu.messageSaved ? "Unsave message" : "Save message"
    letter: "s"
    visible: menu.canSaveMessage
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.saveMessage("star")
  }
  MessageRow {
    text: menu.reminderSet ? "Cancel reminder" : "Remind in 1 hour"
    letter: "r"
    visible: menu.canSaveMessage
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.saveMessage(menu.reminderSet ? "clear" : "hour")
  }
  MessageRow {
    text: "Remind in 24 hours"
    letter: "R"
    visible: menu.canSaveMessage && !menu.reminderSet
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.saveMessage("day")
  }
  MessageRow {
    text: "Delete…"
    letter: "d"
    visible: menu.canDelete
    height: visible ? implicitHeight : 0
    enabled: visible
    onTriggered: menu.deleteRequested()
  }
}
