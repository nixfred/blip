import QtQuick
import QtQuick.Controls
import Quickshell.Io
import "EmojiPicker.mjs" as EmojiPicker
import "EmojiText.mjs" as EmojiText

TextArea {
  id: input
  objectName: "blipMessageInput"
  Accessible.role: Accessible.EditableText
  Accessible.name: "Message"
  Accessible.description: "Message draft. Enter sends; Shift+Enter inserts a new line."
  Accessible.editable: !readOnly
  Accessible.multiLine: true
  textFormat: TextEdit.PlainText
  selectByMouse: true
  property color spellingColor: "#e06c75"
  property var misspelled: []
  property int spellingRevision: 0
  property int checkedRevision: -1
  readonly property string spellingHelper: decodeURIComponent(Qt.resolvedUrl("spellcheck.ts").toString().replace(/^file:\/\//, ""))
  // Compare rendered lines so soft wraps behave like explicit newlines.
  function moveAtBoundary(key, modifiers) {
    if (modifiers !== Qt.NoModifier) return false
    if (key !== Qt.Key_Up && key !== Qt.Key_Down) return false
    var target = key === Qt.Key_Up ? 0 : text.length
    if (Math.abs(cursorRectangle.y - positionToRectangle(target).y) >= 1) return false
    cursorPosition = target
    return true
  }
  function checkSpelling() {
    if (checker.running || text.length > 8192 || text.length === 0 || readOnly) return
    checkedRevision = spellingRevision
    checker.command = ["bun", spellingHelper]
    checker.stdinEnabled = true
    checker.running = true
    checker.write(text)
    checker.stdinEnabled = false
  }
  // ---- the draft's own menu. Qt 6.9 gave every TextArea one (Cut, Copy, Paste) in the
  // style's colours, white on every theme. The view shows Blip's in its place
  // (ComposerMenu.qml), and on a misspelled word that menu leads with what hunspell
  // would write instead. This says which word and asks for the suggestions; the
  // view owns the menu, as it owns the other two.
  /** The misspelled word the menu is about, {start, end, word}; null when it is about none. */
  property var menuWord: null
  /** What hunspell would write for it, best first. Empty when it has nothing. */
  property var menuSuggestions: []
  /** Show the menu at x, clear of the stretch from top to bottom: the line that was clicked,
   *  so the word the menu is about stays in view, or the pointer itself beside the text
   *  (top equals bottom). menuWord and menuSuggestions are set. */
  signal menuRequested(real x, real top, real bottom)
  property rect menuAt: Qt.rect(0, 0, 0, 0)
  /** Suggestions were asked for and the menu waits for them (at most menuWait). */
  property bool menuPending: false
  function misspelledAt(pos) {
    for (var i = 0; i < misspelled.length; i++) {
      var r = misspelled[i]
      if (pos >= r.start && pos <= r.end) return {start: r.start, end: r.end, word: text.slice(r.start, r.end)}
    }
    return null
  }
  /** A right-click at (x, y), or the Menu key at the caret. The click gives the draft
   *  the keyboard and moves the caret as a left click would, unless it lands in the
   *  selection, which Cut and Copy are then about. On a misspelled word it selects the
   *  word and the menu waits for the suggestions, so its rows are all there when it
   *  opens and nothing in it moves. */
  function requestMenu(x, y) {
    forceActiveFocus()
    var pos = positionAt(x, y)
    // positionAt answers for empty space too (the nearest place a caret can be):
    // only a click ON the text is about the word there
    var at = positionToRectangle(pos)
    var onText = y >= at.y - 1 && y <= at.y + at.height + 1 && Math.abs(x - at.x) <= font.pixelSize
    var word = onText && !readOnly ? misspelledAt(pos) : null
    var selected = selectionStart < selectionEnd && pos >= selectionStart && pos <= selectionEnd
    if (word && selected && (selectionStart !== word.start || selectionEnd !== word.end)) word = null
    else if (word) select(word.start, word.end)
    else if (!selected) cursorPosition = pos
    menuAt = onText ? Qt.rect(x, at.y, 0, at.height) : Qt.rect(x, y, 0, 0)
    menuSuggestions = []
    // one helper at a time: a second click while it runs gets the menu without the word
    if (word && suggester.running) word = null
    menuWord = word
    if (!word) { menuPending = false; menuWait.stop(); menuRequested(menuAt.x, menuAt.y, menuAt.y + menuAt.height); return }
    menuPending = true
    menuWait.restart()
    suggester.asked = word.word
    suggester.command = ["bun", spellingHelper, "--suggest"]
    suggester.stdinEnabled = true
    suggester.running = true
    suggester.write(word.word)
    suggester.stdinEnabled = false
  }
  /** The helper's answer for `word`: a JSON list. Anything else is no suggestions. */
  function suggested(word, output) {
    if (!menuPending || !menuWord || menuWord.word !== word) return
    var list = []
    try {
      var parsed = JSON.parse(output)
      if (Array.isArray(parsed)) list = parsed.filter(function(s) {
        return typeof s === "string" && s.length > 0 && s.length <= 64
      }).slice(0, 5)
    } catch (e) { }
    menuSuggestions = list
    showMenu()
  }
  function showMenu() {
    if (!menuPending) return
    menuPending = false
    menuWait.stop()
    menuRequested(menuAt.x, menuAt.y, menuAt.y + menuAt.height)
  }
  /** Put `replacement` where the menu's word is. False when the draft has changed under it. */
  function replaceMenuWord(replacement) {
    var w = menuWord
    if (!w || readOnly || !replacement || text.slice(w.start, w.end) !== w.word) return false
    remove(w.start, w.end)
    insert(w.start, replacement)
    cursorPosition = w.start + replacement.length
    return true
  }
  // ---- `:name:` emoji, as Slack types them. emoji-shortcodes.ts decides what
  // is a name and what it matches; this only applies the answer to the draft.
  /** {start, end, query, choices} while a `:name` with matches ends at the
   *  caret, else null. The view shows `choices` in the emoji popup. */
  property var shortcode: null
  /** Esc on the suggestions: the name starting here is left alone until the
   *  caret leaves it or it stops matching. */
  property int shortcodeDismissed: -1
  property string shortcodeBefore: ""
  /** Text that arrived whole (a restored draft, a paste, a quoted reply) is
   *  not a name being typed, and neither is a draft the keyboard has just
   *  come back to: nothing is offered until a key is typed. Opening a
   *  conversation whose draft ends in `:smi` must not put a list under Enter. */
  property bool shortcodeQuiet: true
  /** The emoji used lately, in the order they lead the matches. */
  property var emojiFirst: []
  /** The closing colon of a `:name:` just became this emoji. */
  signal emojiTyped(string emoji)
  /** `asked`: the key just typed asks for the whole list (colonAsksForEmoji).
   *  A colon with nothing after it offers it only then, or while the list is
   *  already up: the caret merely passing one, or `:)` deleted back to its
   *  colon, opens nothing. That rule comes after the Esc one, so it cannot
   *  forget an Esc. (The caret moves before `text` does, so the call from
   *  onCursorPositionChanged sees the text as it was and never asks.) */
  function refreshShortcode(asked) {
    var found = readOnly || shortcodeQuiet ? null : EmojiPicker.shortcodeSuggest(text, cursorPosition, emojiFirst)
    if (found && found.start === shortcodeDismissed) found = null
    else if (!found) shortcodeDismissed = -1
    if (found && found.query === "" && asked !== true && shortcode === null) found = null
    var was = shortcode
    // a caret blink or a reflow must not rebuild the popup's grid
    if (found && was && found.start === was.start && found.end === was.end && found.query === was.query) return
    if (found || was) shortcode = found
  }
  /** Replace the `:name` at the caret with `emoji`. False when there is none. */
  function applyShortcode(emoji) {
    if (!shortcode || readOnly || !emoji) return false
    var start = shortcode.start
    var end = shortcode.end
    remove(start, end)
    insert(start, emoji)
    cursorPosition = start + emoji.length
    return true
  }
  function dismissShortcode() {
    if (!shortcode) return
    shortcodeDismissed = shortcode.start
    shortcode = null
  }
  // ---- emoji at their own size. Qt has no size per glyph, and in an editable
  // field a size is a format put on a stretch of the document: emoji-text.ts
  // says which stretches after each edit (sizeEdits, with what was measured of
  // Qt and why each rule is there); this applies them and keeps them out of
  // the way of undo. Off until the view gives an emoji size.
  /** Pixels for an emoji in the draft; no larger than the words turns it off. */
  property int emojiPixelSize: 0
  // cursorSelection is Qt 6.7; before it there is nothing to set a size with
  readonly property bool sizesEmoji: emojiPixelSize > font.pixelSize && !!input.cursorSelection
  /** The draft's own font at the emoji size (see syncEmojiFont). */
  property font emojiFont
  /** The text the sizes were last worked out for. */
  property string sizedText: ""
  /** Something in this field has been emoji-sized. It never goes back to
   *  false: the caret carries a size even into a draft that replaces this one. */
  property bool emojiSized: false
  /** Where typing on needs no size set (sizeEdits' `settled`). */
  property int sizeSettled: -1
  /** The selection as it stood BEFORE the edit now arriving. */
  property int editStart: 0
  property int editEnd: 0
  /** Selections being made to set sizes: not the reader's, nothing may follow them. */
  property bool sizing: false
  /** Undo or redo is walking the history: no new edit may be made under it. */
  property bool replaying: false
  /** The font changed while there was a history, so older steps in it hold
   *  sizes in the old font. After undo or redo every character is set again. */
  property bool restyled: false
  // The caret moves BEFORE textChanged says the text did, so the selection
  // seen then is already the one after the edit. The document itself is
  // current, though: while it still equals the text last sized, this is a
  // caret move, and that is the selection the next edit starts from.
  function noteSelection() {
    if (!sizesEmoji || sizing || replaying) return
    if (length !== sizedText.length || getText(0, length) !== sizedText) return
    editStart = selectionStart
    editEnd = selectionEnd
  }
  function applySizes(edits) {
    if (edits.big.length + edits.plain.length === 0) return
    var from = selectionStart
    var to = selectionEnd
    var caret = cursorPosition
    sizing = true
    var r
    for (r = 0; r < edits.plain.length; r += 2) {
      select(edits.plain[r], edits.plain[r + 1])
      cursorSelection.font = font
    }
    for (r = 0; r < edits.big.length; r += 2) {
      select(edits.big[r], edits.big[r + 1])
      cursorSelection.font = emojiFont
    }
    if (from === to) select(caret, caret)
    else if (caret === from) select(to, from)
    else select(from, to)
    if (edits.big.length > 0) emojiSized = true
    sizing = false
  }
  function sizeEmoji() {
    if (!sizesEmoji || sizing || replaying) return
    var now = text
    // Only an assignment to `text` leaves nothing to undo. What is set for it
    // here is not recorded either, so a restored draft has no history at all.
    if (!canUndo) restyled = false
    var edits = EmojiText.sizeEdits(sizedText, now, emojiSized, !canUndo, editStart, editEnd, cursorPosition, sizeSettled)
    sizedText = now
    sizeSettled = edits.settled
    applySizes(edits)
    noteSelection()
  }
  // A size carries the whole font, so both are the draft's own font: one as it
  // is, one at the emoji size. When either changes, every character is set again.
  function syncEmojiFont() {
    emojiFont = font
    emojiFont.pixelSize = Math.max(1, emojiPixelSize)
    if (!sizesEmoji || sizing || replaying) return
    sizedText = text
    noteSelection()
    sizeSettled = -1
    applySizes(EmojiText.sizeAll(sizedText, emojiSized))
    if (canUndo) restyled = true
  }
  onFontChanged: syncEmojiFont()
  onEmojiPixelSizeChanged: syncEmojiFont()
  Component.onCompleted: {
    syncEmojiFont()
    // Qt's own menu (6.9 on) would open over Blip's. The style only makes it
    // when it is first asked for, and until then there is nothing to take away
    // (setting null over null does nothing, and the menu is made afterwards all
    // the same): so ask, then take it away. Before 6.9 there is no ContextMenu.
    var own = input.ContextMenu
    if (own && own.menu) own.menu = null
  }
  // Each size set is a step in Qt's history that changes no text, so a bare
  // undo() would spend Ctrl+Z on shrinking an emoji. These walk until the TEXT
  // changes and take the sizes along: an undone edit loses the sizes set after
  // it, a redone one gets them back. Nothing is ever set while walking, because
  // any new step would drop everything there is to redo.
  function undoTyping() {
    var before = text
    var from = selectionStart
    var to = selectionEnd
    var caret = cursorPosition
    var steps = 0
    replaying = true
    while (canUndo && text === before) { undo(); steps++ }
    if (text === before) {
      // only sizes were left (a restored draft): they stay
      for (; steps > 0; steps--) redo()
      if (from === to) select(caret, caret)
      else if (caret === from) select(to, from)
      else select(from, to)
    }
    replaying = false
    replayed()
  }
  function redoTyping() {
    var before = text
    replaying = true
    while (canRedo && text === before) redo()
    var caret = cursorPosition
    // the sizes of the text that came back are the steps after it; the first
    // step that changes the text again is the next edit, and is put back
    while (canRedo) {
      var here = text
      redo()
      if (text !== here) { undo(); break }
    }
    if (cursorPosition !== caret || selectionStart !== selectionEnd) select(caret, caret)
    replaying = false
    replayed()
  }
  function replayed() {
    sizedText = text
    sizeSettled = -1
    // (this costs what was left to redo, once, after a change of font mid-draft)
    if (restyled) applySizes(EmojiText.sizeAll(sizedText, emojiSized))
    noteSelection()
  }
  Keys.onMenuPressed: function(event) {
    var caret = cursorRectangle
    requestMenu(caret.x, caret.y + caret.height / 2)
    event.accepted = true
  }
  Keys.onPressed: function(event) {
    if (!sizesEmoji || readOnly) return
    if (event.matches(StandardKey.Undo)) { if (canUndo) undoTyping() }
    else if (event.matches(StandardKey.Redo)) { if (canRedo) redoTyping() }
    else return
    event.accepted = true
  }
  onSelectionStartChanged: noteSelection()
  onSelectionEndChanged: noteSelection()
  onCursorPositionChanged: {
    if (sizing) return
    noteSelection()
    refreshShortcode()
  }
  onReadOnlyChanged: refreshShortcode()
  onActiveFocusChanged: if (!activeFocus) { shortcodeQuiet = true; refreshShortcode() }
  onTextChanged: {
    // Qt says the text changed when only a size did: setting one, or undoing that.
    if (sizing || text === shortcodeBefore) return
    // The closing colon of an exact `:name:` becomes the emoji. Only that
    // keystroke: the helper compares the text before and after, so a paste,
    // a restored draft and an undo keep their colons.
    var before = shortcodeBefore
    shortcodeBefore = text
    // One key adds or removes one character (two units for an emoji). A text
    // assigned whole is never a key, however close in length it is to the one
    // it replaces, and only an assignment leaves nothing to undo.
    shortcodeQuiet = !canUndo || Math.abs(text.length - before.length) > 2
    // (not while undo or redo walks the history: that only puts text back)
    var edit = readOnly || replaying ? null : EmojiPicker.shortcodeCompletion(before, text, cursorPosition)
    if (edit) {
      // each of these re-enters this handler, which does the rest
      remove(edit.start, edit.end)
      insert(edit.start, edit.emoji)
      cursorPosition = edit.start + edit.emoji.length
      emojiTyped(edit.emoji)
      return
    }
    sizeEmoji()
    refreshShortcode(EmojiPicker.colonAsksForEmoji(before, text, cursorPosition))
    spellingRevision++
    misspelled = []
    debounce.restart()
    underlines.requestPaint()
  }
  onWidthChanged: underlines.requestPaint()
  onContentHeightChanged: underlines.requestPaint()
  TapHandler {
    acceptedButtons: Qt.RightButton
    onTapped: function(eventPoint) { input.requestMenu(eventPoint.position.x, eventPoint.position.y) }
  }
  // a helper that never answers (no bun, no hunspell) must not cost the menu
  Timer {
    id: menuWait
    interval: 400
    // without an answer the menu is not about a word: "No suggestions" would be a guess
    onTriggered: { input.menuWord = null; input.showMenu() }
  }
  Timer { id: debounce; interval: 350; onTriggered: input.checkSpelling() }
  Process {
    id: checker
    stdout: StdioCollector {
      onStreamFinished: {
        if (input.checkedRevision !== input.spellingRevision || text.length > 16384) return
        try {
          var ranges = JSON.parse(text)
          if (!Array.isArray(ranges) || ranges.length > 256) return
          input.misspelled = ranges.filter(function(r) {
            return Number.isInteger(r.start) && Number.isInteger(r.end)
              && r.start >= 0 && r.end > r.start && r.end <= input.text.length && r.end-r.start <= 48
          })
          underlines.requestPaint()
        } catch (e) { }
      }
    }
    onExited: if (input.checkedRevision !== input.spellingRevision) debounce.restart()
  }
  Process {
    id: suggester
    property string asked: ""
    stdout: StdioCollector {
      onStreamFinished: input.suggested(suggester.asked, text)
    }
  }
  Canvas {
    id: underlines
    anchors.fill: parent
    Accessible.ignored: true
    onPaint: {
      var ctx = getContext("2d")
      ctx.reset()
      ctx.strokeStyle = input.spellingColor
      ctx.lineWidth = 1
      for (var i = 0; i < input.misspelled.length; i++) {
        var range = input.misspelled[i]
        for (var p = range.start; p < range.end; p++) {
          var a = input.positionToRectangle(p)
          var b = input.positionToRectangle(p+1)
          var right = Math.abs(a.y-b.y) < 1 ? b.x : a.x + input.font.pixelSize * 0.5
          ctx.beginPath()
          for (var x = a.x; x < right; x += 2) {
            var y = a.y + a.height - 1 + (Math.floor(x/2)%2)
            if (x === a.x) ctx.moveTo(x,y); else ctx.lineTo(x,y)
          }
          ctx.stroke()
        }
      }
    }
  }
}
