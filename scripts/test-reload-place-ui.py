#!/usr/bin/env python3
"""A reload must leave the reader where they were, and so must a tapback given at the newest message.

The view's own functions, its content-height handler and the lines that install a new list, over rows
that are plain rectangles. Nothing reaches a bridge.
"""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]
source = (repo / 'BlipView.qml').read_text()

def block(marker, after=''):
    """`marker` and its braces, as they ship."""
    start = source.index(marker, source.index(after))
    depth = 0
    for end in range(source.index('{', start), len(source)):
        if source[end] == '{': depth += 1
        elif source[end] == '}':
            depth -= 1
            if depth == 0: return source[start:end + 1]
    raise ValueError(marker)

def between(first, last):
    start = source.index(first)
    return source[start:source.index(last, start)]

qml = '''import QtQuick
import QtTest
import "MessageActions.mjs" as MessageActions
Item {
  id: root
  width: 300; height: 400
  property bool inThread: true
  property bool surfaceOpen: true
  property bool loading: false
  property bool firstLoad: false
  property bool rendered: true
  property bool pinToBottom: false
  property bool pushPending: false
  property string seenTs: ""
  property string bubblesJson: ""
  property string pendingThreadChat: ""
  property var active: ({ chat: "c" })
  property real earlierAnchorH: -1
  property real earlierAnchorY: 0
  property var bubbles: []
  property int asked: 0
  QtObject { id: threadProc; property bool running: false }
  function requestThreadLoad(chat) { asked++ }
  function autoFetchImages() {}
  @FUNCTIONS@
  function install(list) {
    var j = JSON.stringify(list), seen = ""
    @INSTALL@
  }
  Flickable {
    id: flick
    anchors.fill: parent
    contentWidth: width
    contentHeight: content.implicitHeight
    interactive: false
    property bool stick: false
    @HEIGHT@
    Column {
      id: content
      width: parent.width
      Repeater {
        id: bubbleRepeater
        model: root.bubbles
        delegate: Rectangle {
          required property var modelData
          width: 300
          height: modelData.h + (modelData.pill ? 20 : 0)
        }
      }
    }
  }
  TestCase {
    name: "ReloadPlace"
    when: windowShown
    function rows(n) { var out = []; for (var i = 0; i < n; i++) out.push({ guid: "g" + i, h: 50 + i % 3 * 10 }); return out }
    function reacted(list, i) { return list.map(function(b, n) { return n === i ? Object.assign({}, b, { pill: true }) : b }) }
    function at(guid) { return Math.round(bubbleRepeater.itemAt(MessageActions.bubbleIndexByGuid(root.bubbles, guid)).y - flick.contentY) }
    function lowest() { return Math.max(0, flick.contentHeight - flick.height) }
    function init() {
      root.placeItem = null; root.pinToBottom = false; flick.stick = false
      root.bubbles = rows(30); wait(30); flick.contentY = 0
    }
    function give() { root.holdPlace(root.notePlace(root.bubbles) || root.topPlace()) }
    function test_a_tapback_at_the_newest_message_moves_nothing() {
      root.scrollConversation(99999); verify(flick.stick)
      var before = at("g25")
      give()
      root.pushReload()                       // the watcher's ping for the tapback's own row
      root.install(reacted(rows(30), 27)); wait(30)
      compare(at("g25"), before)
      root.install(reacted(reacted(rows(30), 27), 26)); wait(30)
      compare(at("g25"), before)              // and the next load
    }
    function test_a_message_that_arrives_is_still_followed() {
      root.scrollConversation(99999); give()
      root.install(reacted(rows(30), 27)); wait(30)
      root.pushReload(); root.install(reacted(rows(31), 27)); wait(30)
      compare(flick.contentY, lowest())
      compare(root.placeItem, null)
    }
    function test_scrolling_back_down_follows_again() {
      root.scrollConversation(99999); give()
      root.install(reacted(rows(30), 27)); wait(30)
      root.scrollConversation(99999)
      compare(flick.contentY, lowest())
      root.install(reacted(reacted(rows(30), 27), 28)); wait(30)
      compare(flick.contentY, lowest())
    }
    function test_a_tapback_taken_back_leaves_no_gap() {
      root.install(reacted(rows(30), 29)); wait(30)
      root.scrollConversation(99999); give()
      root.install(rows(30)); wait(30)
      verify(flick.contentY <= lowest())
    }
    function test_a_reader_in_the_history_stays_there() {
      root.scrollConversation(700); verify(!flick.stick); compare(flick.contentY, 700)
      var before = at("g15")
      root.install(reacted(rows(30), 3)); wait(30)            // above the view
      compare(at("g15"), before)
      root.install(rows(30).slice(4)); wait(30)               // the far end drops off
      compare(at("g15"), before)
    }
    function test_the_first_load_starts_at_the_newest() {
      root.firstLoad = true
      root.install(rows(40)); wait(30)
      compare(flick.contentY, lowest())
      compare(root.firstLoad, false)
    }
  }
}
'''
functions = '\n'.join([block('  function scrollConversation('), between('  property Item placeItem:', '  /** How large each picture'),
                       block('  function pushReload('), block('  function repeaterItems('), block('  function edgeVisible(')])
qml = qml.replace('@FUNCTIONS@', functions)
qml = qml.replace('@INSTALL@', between('            var place = root.notePlace(list)', '            // A dot means "looked at"'))
qml = qml.replace('@HEIGHT@', block('          onContentHeightChanged:', '          property bool stick: false'))
runner = os.environ.get('QMLTESTRUNNER') or shutil.which('qmltestrunner') or '/usr/lib/qt6/bin/qmltestrunner'
with tempfile.TemporaryDirectory(prefix='blip-reload-place-') as folder:
    for module in sorted(repo.glob('*.mjs')): shutil.copy2(module, Path(folder) / module.name)
    Path(folder, 'tst_reload_place.qml').write_text(qml)
    result = subprocess.run([runner, '-input', folder, '-platform', 'offscreen'], env={**os.environ, 'QT_QPA_PLATFORM': 'offscreen'})
    raise SystemExit(result.returncode)
