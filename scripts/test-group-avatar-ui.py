#!/usr/bin/env python3
"""A group without a photo is drawn as Messages draws it.

Up to seven people in circles of falling size, the one who wrote last the
largest; initials in white on Messages' own monogram colour, a person's shape
for somebody without a contact card, and their photo when there is one. What
runs here is the shipping GroupAvatar.qml with the module and icon it loads.
A photo is rounded by a shader, which the offscreen platform does not draw, so
of a photo only what it replaces is checked.

Requires Qt 6's qmltestrunner and the QtQuick, QtQuick.Effects and QtTest QML
modules. An optional argument runs the same checks on another GroupAvatar.qml.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

TEST = '''import QtQuick
import QtTest
Item {
  id: root
  width: 220; height: 220
  property var asked: []
  function people(n) {
    var out = []
    for (var i = 0; i < n; i++) out.push({handle: "person" + i + "@example.com", name: "Pat " + "ABCDEFGHIJKLMNOP"[i] + "x"})
    return out
  }
  Rectangle { anchors.fill: parent; color: "#101010" }
  GroupAvatar {
    id: avatar
    width: 200; height: 200
    onRequestAvatar: handle => root.asked.push(handle)
  }
  // one person's own avatar, at a pinned tile's size and at a row's
  Monogram { id: single; objectName: "single"; width: 88; height: 88; visible: false }
  TestCase {
    name: "BlipGroupAvatar"
    when: windowShown
    function circles() {
      var out = []
      for (var i = 0; i < avatar.children.length; i++)
        if (avatar.children[i].handle !== undefined) out.push(avatar.children[i])
      return out
    }
    function part(item, name) {
      for (var i = 0; i < item.children.length; i++) {
        if (item.children[i].objectName === name) return item.children[i]
        var inside = part(item.children[i], name)
        if (inside) return inside
      }
      return null
    }
    function init() {
      avatar.width = 200; avatar.height = 200
      avatar.avatarFiles = {}
      avatar.speakers = []
      avatar.participants = []
      root.asked = []
    }
    function test_people_and_places_data() {
      return [{tag: "two", n: 2, drawn: 2}, {tag: "four", n: 4, drawn: 4}, {tag: "five", n: 5, drawn: 5},
              {tag: "seven", n: 7, drawn: 7}, {tag: "sixteen", n: 16, drawn: 7}]
    }
    function test_people_and_places(data) {
      var last = "person" + (data.n - 1) + "@example.com"
      avatar.participants = root.people(data.n)
      avatar.speakers = [last]
      var c = circles()
      compare(c.length, data.drawn)
      compare(c[0].handle, last, "the last writer is first")
      for (var i = 1; i < c.length; i++) verify(c[i].width < c[0].width, "and the largest")
      verify(c[0].x + c[0].width / 2 < 100 && c[0].y + c[0].height / 2 < 100, "at the upper left")
      for (var j = 0; j < c.length; j++) verify(root.asked.indexOf(c[j].handle) >= 0, "every photo is asked for")
    }
    function test_initials_and_the_person_shape() {
      avatar.participants = [{handle: "a@example.com", name: "Pat Sample"}, {handle: "+15550100001", name: "+15550100001"}]
      var c = circles()
      verify(part(c[0], "monogramInitials").visible)
      compare(part(c[0], "monogramInitials").text, "PS")
      verify(!part(c[0], "monogramPerson").visible)
      verify(part(c[1], "monogramPerson").visible)
      verify(!part(c[1], "monogramInitials").visible)
      tryCompare(part(c[1], "monogramPerson"), "status", Image.Ready)
      waitForRendering(root, 200)
      var shot = grabImage(root)
      // the person's head is white, and the circle beside it is the monogram's colour, not the theme's
      var x = c[1].x + c[1].width / 2, y = c[1].y + c[1].height * .385
      verify(shot.red(x, y) > 240 && shot.green(x, y) > 240, "head at " + shot.pixel(x, y))
      var px = c[1].x + c[1].width * .14, py = c[1].y + c[1].height * .5
      verify(shot.blue(px, py) > shot.green(px, py) + 15, "monogram at " + shot.pixel(px, py))
    }
    function test_a_photo_replaces_the_letters_and_leaves_no_rim() {
      avatar.participants = root.people(2)
      avatar.avatarFiles = {"person0@example.com": Qt.resolvedUrl("photo.svg")}
      var c = circles()
      tryCompare(c[0], "hasPhoto", true)
      verify(!part(c[0], "monogramInitials").visible)
      verify(!part(c[0], "groupAvatarMonogram").visible)
      verify(part(c[1], "groupAvatarMonogram").visible)
    }
    function test_a_refresh_builds_nothing_again() {
      avatar.participants = root.people(5)
      var before = circles()
      avatar.participants = root.people(5)
      var after = circles()
      compare(after.length, 5)
      for (var i = 0; i < 5; i++) verify(before[i] === after[i], "circle " + i + " was kept")
      avatar.speakers = ["person3@example.com"]
      compare(circles()[0].handle, "person3@example.com")
      verify(circles()[0] === before[0], "a new writer moves people, not circles")
      avatar.participants = root.people(3)
      compare(circles().length, 3)
    }
    function test_one_person_is_drawn_the_same_way() {
      single.visible = true
      single.name = "Pat Middle Sample"
      compare(part(single, "monogramInitials").text, "PS")
      verify(part(single, "monogramInitials").visible)
      var large = part(single, "monogramInitials").font.pixelSize
      single.width = 40; single.height = 40
      verify(part(single, "monogramInitials").visible)
      verify(part(single, "monogramInitials").font.pixelSize < large / 2 + 1, "letters follow the circle")
      for (var i = 0; i < 4; i++) {
        single.name = ["+15550100001", "you@example.com", "", "12345"][i]
        verify(part(single, "monogramPerson").visible, single.name)
        verify(!part(single, "monogramInitials").visible, single.name)
      }
      single.visible = false
    }
    function test_letters_too_small_to_read_are_left_out() {
      avatar.participants = root.people(7)
      avatar.width = 40; avatar.height = 40
      var c = circles()
      verify(part(c[0], "monogramInitials").visible)
      verify(!part(c[6], "monogramInitials").visible)
    }
  }
}
'''


def main():
    repo = Path(__file__).resolve().parents[1]
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else repo / "GroupAvatar.qml"
    runner = os.environ.get("QMLTESTRUNNER") or shutil.which("qmltestrunner")
    if not runner:
        runner = next((str(path) for path in (
            Path("/usr/lib/qt6/bin/qmltestrunner"),
            Path("/usr/lib/qt6/libexec/qmltestrunner")) if path.is_file()), None)
    if not runner:
        sys.exit("Qt 6 qmltestrunner not found; set QMLTESTRUNNER to its path")
    with tempfile.TemporaryDirectory(prefix="blip-group-avatar-ui-") as directory:
        dest = Path(directory)
        shutil.copyfile(source, dest / "GroupAvatar.qml")
        for name in ("GroupAvatar.mjs", "Monogram.qml"):
            shutil.copyfile(source.parent / name, dest / name)
        (dest / "icons").mkdir()
        shutil.copyfile(source.parent / "icons/person.svg", dest / "icons/person.svg")
        (dest / "photo.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">'
                                        '<rect width="64" height="64" fill="#20ff20"/></svg>')
        (dest / "tst_group_avatar.qml").write_text(TEST)
        result = subprocess.run(
            [runner, "-input", directory, "-platform", "offscreen"],
            env={**os.environ, "QT_QPA_PLATFORM": "offscreen", "QT_QPA_PLATFORMTHEME": "generic"},
            check=False, timeout=120)
        return result.returncode


if __name__ == "__main__":
    sys.exit(main())
