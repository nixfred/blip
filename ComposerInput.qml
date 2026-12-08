import QtQuick
import QtQuick.Controls
import Quickshell.Io
import "EmojiPicker.mjs" as EmojiPicker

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
  function refreshShortcode() {
    var found = readOnly || shortcodeQuiet ? null : EmojiPicker.shortcodeSuggest(text, cursorPosition)
    if (found && found.start === shortcodeDismissed) found = null
    else if (!found) shortcodeDismissed = -1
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
  onCursorPositionChanged: refreshShortcode()
  onReadOnlyChanged: refreshShortcode()
  onActiveFocusChanged: if (!activeFocus) { shortcodeQuiet = true; refreshShortcode() }
  onTextChanged: {
    // The closing colon of an exact `:name:` becomes the emoji. Only that
    // keystroke: the helper compares the text before and after, so a paste,
    // a restored draft and an undo keep their colons.
    var before = shortcodeBefore
    shortcodeBefore = text
    // One key adds or removes one character (two units for an emoji). A text
    // assigned whole is never a key, however close in length it is to the one
    // it replaces, and only an assignment leaves nothing to undo.
    shortcodeQuiet = !canUndo || Math.abs(text.length - before.length) > 2
    var edit = readOnly ? null : EmojiPicker.shortcodeCompletion(before, text, cursorPosition)
    if (edit) {
      // each of these re-enters this handler, which does the rest
      remove(edit.start, edit.end)
      insert(edit.start, edit.emoji)
      cursorPosition = edit.start + edit.emoji.length
      return
    }
    refreshShortcode()
    spellingRevision++
    misspelled = []
    debounce.restart()
    underlines.requestPaint()
  }
  onWidthChanged: underlines.requestPaint()
  onContentHeightChanged: underlines.requestPaint()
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
