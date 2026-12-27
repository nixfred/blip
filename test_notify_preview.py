#!/usr/bin/env python3
"""notify-preview.py: what it accepts, and one real round trip with a stand-in notification service on a bus of its own."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import unittest.mock

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("notify_preview", HERE / "notify-preview.py")
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)

SERVICE = r'''
import json, subprocess, sys
from gi.repository import Gio, GLib
XML = """<node><interface name="org.freedesktop.Notifications">
<method name="Notify"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/>
<arg type="s" direction="in"/><arg type="as" direction="in"/><arg type="a{sv}" direction="in"/><arg type="i" direction="in"/><arg type="u" direction="out"/></method>
<signal name="ActionInvoked"><arg type="u"/><arg type="s"/></signal><signal name="NotificationClosed"><arg type="u"/><arg type="u"/></signal>
</interface></node>"""
NAME, PATH = "org.freedesktop.Notifications", "/org/freedesktop/Notifications"
loop, seen = GLib.MainLoop(), {}
def called(bus, sender, path, interface, method, args, call):
    seen["args"] = args.unpack()
    call.return_value(GLib.Variant("(u)", (7,)))
    if sys.argv[2] == "click": bus.emit_signal(None, PATH, NAME, "ActionInvoked", GLib.Variant("(us)", (7, "default")))
    if sys.argv[2] != "ignore": bus.emit_signal(None, PATH, NAME, "NotificationClosed", GLib.Variant("(uu)", (7, 1)))
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
bus.register_object(PATH, Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0], called, None, None)
def named(*_):
    child = Gio.Subprocess.new(["/usr/bin/python3", "-I", sys.argv[1]], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE)
    def done(p, result):
        seen["out"], seen["code"] = p.communicate_utf8_finish(result)[1], p.get_exit_status(); loop.quit()
    child.communicate_utf8_async(sys.stdin.read(), None, done)
Gio.bus_own_name_on_connection(bus, NAME, Gio.BusNameOwnerFlags.NONE, named, None)
GLib.timeout_add_seconds(15, loop.quit)
loop.run(); print(json.dumps(seen))
'''


def desktop():
    return shutil.which("dbus-run-session") and subprocess.run(
        ["/usr/bin/python3", "-c", "from gi.repository import Gio"], capture_output=True).returncode == 0


class Request(unittest.TestCase):
    def test_what_is_refused(self):
        for raw in ("", "nope", "[]", "{}", '{"title":"A"}', '{"title":"","body":"b"}', '{"title":1,"body":2}'):
            self.assertIsNone(tool.request(raw), raw)

    def test_a_body_is_text_and_never_markup(self):
        self.assertEqual(tool.request(json.dumps({"title": "Ava", "body": "<b>hi</b> & <img src=x>"})),
                         ("Ava", "&lt;b&gt;hi&lt;/b&gt; &amp; &lt;img src=x&gt;", {"transient": True}))

    def test_controls_and_overrides_go_and_lines_and_emoji_stay(self):
        self.assertEqual(tool.request(json.dumps({"title": "A\nB\u202e", "body": "one\ntwo\x07 👩\u200d🚀"})), ("A B", "one\ntwo 👩\u200d🚀", {"transient": True}))

    def test_a_long_body_is_cut_and_a_picture_is_a_path(self):
        title, body, hints = tool.request(json.dumps({"title": "A", "body": "x" * 900, "picture": "https://example.com/a.png"}))
        self.assertEqual((len(body), body[-1], hints), (300, "…", {"transient": True}))

    def test_only_a_clear_keep_is_kept(self):
        way = '["qs","ipc"]'
        self.assertEqual(tool.request(json.dumps({"title": "A", "body": "b", "keep": True, "open": way}))[2], {"omarchy-exec-argv": way})
        for keep in (False, None, 1, "yes"):
            self.assertEqual(tool.request(json.dumps({"title": "A", "body": "b", "keep": keep, "open": way}))[2], {"transient": True})

    def test_one_that_stays_needs_a_way_back(self):
        way = '["qs","ipc"]'
        ask = lambda **more: tool.request(json.dumps({"title": "A", "body": "b", **more}))[2]
        self.assertEqual(ask(stay=True, open=way), {"transient": True, "omarchy-exec-argv": way, "omarchy-sticky": True})
        self.assertEqual(ask(stay=True, keep=True, open=way), {"omarchy-exec-argv": way, "omarchy-sticky": True})
        self.assertEqual(ask(stay=True, open=""), {"transient": True})


PNG = b"\x89PNG\r\n\x1a\n"


class Icon(unittest.TestCase):
    def setUp(self):
        box = tempfile.TemporaryDirectory()
        self.addCleanup(box.cleanup)
        self.box, was = Path(box.name), os.environ.get("XDG_DATA_HOME")
        self.addCleanup(lambda: os.environ.pop("XDG_DATA_HOME") if was is None else os.environ.update(XDG_DATA_HOME=was))
        os.environ["XDG_DATA_HOME"] = str(self.box / "data")
        self.icons = self.box / "data/icons/hicolor/192x192/apps"

    def picture(self, content):
        (self.box / "face.png").write_bytes(content)
        return str(self.box / "face.png")

    def test_a_new_avatar_is_a_new_name_and_the_same_one_is_not(self):
        first = tool.icon(self.picture(PNG + b"one"))
        self.assertRegex(first, r"^blip-[0-9a-f]{32}$")
        self.assertEqual(tool.icon(self.picture(PNG + b"one")), first)
        self.assertNotEqual(tool.icon(self.picture(PNG + b"two")), first)
        self.assertEqual((self.icons / f"{first}.png").read_bytes(), PNG + b"one")
        self.assertEqual((self.icons / f"{first}.png").stat().st_mode & 0o777, 0o600)
        self.assertEqual(len(list(self.icons.iterdir())), 2)

    def test_old_ones_go_and_nobody_elses(self):
        old = tool.icon(self.picture(PNG + b"old"))
        os.utime(self.icons / f"{old}.png", (1, 1))
        for name in ("blip-app.png", "other.png"):
            (self.icons / name).write_bytes(PNG)
            os.utime(self.icons / name, (1, 1))
        new = tool.icon(self.picture(PNG + b"new"))
        self.assertEqual({f.name for f in self.icons.iterdir()}, {f"{new}.png", "blip-app.png", "other.png"})

    def test_what_is_no_picture_is_the_plain_icon(self):
        for path in ("", str(self.box / "none.png"), str(self.box), self.picture(b"text"), self.picture(PNG + bytes(tool.MAX_PICTURE))):
            self.assertEqual(tool.icon(path), "mail-message-new")
        self.assertFalse(self.icons.exists())


@unittest.skipUnless(desktop(), "no private bus or PyGObject here")
class RoundTrip(unittest.TestCase):
    def ask(self, how, title="Trail Crew", picture="/tmp/face.png", **more):
        given = json.dumps({**more, "title": title, "body": "Ava Brooks: see you at noon", "picture": picture})
        done = subprocess.run(["dbus-run-session", "--", "/usr/bin/python3", "-c", SERVICE, str(HERE / "notify-preview.py"), how],
                              input=given, capture_output=True, text=True, timeout=30, env=os.environ)
        return json.loads(done.stdout)

    def test_a_click(self):
        seen = self.ask("click")
        app, replaces, icon, title, body, actions, hints, expire = seen["args"]
        self.assertEqual((title, body, actions), ("Trail Crew", "Ava Brooks: see you at noon", ["default", "Open"]))
        self.assertEqual(hints, {"transient": True, "image-path": "/tmp/face.png"})
        self.assertEqual((seen["out"], seen["code"]), ("default\n", 0))

    def test_a_kept_one_is_not_transient_and_knows_the_way_back(self):
        hints = self.ask("close", keep=True, open='["qs"]')["args"][6]
        self.assertEqual(hints, {"image-path": "/tmp/face.png", "omarchy-exec-argv": '["qs"]'})

    def test_one_that_stays_is_not_waited_for(self):
        # "ignore": the service never closes it, so only leaving at once ends this
        seen = self.ask("ignore", stay=True, open='["qs"]')
        self.assertEqual((seen["args"][5], seen["args"][6]["omarchy-sticky"], seen["out"], seen["code"]), ([], True, "", 0))

    def test_only_a_kept_one_leaves_its_avatar_as_an_icon(self):
        with tempfile.TemporaryDirectory() as box, unittest.mock.patch.dict(os.environ, XDG_DATA_HOME=box + "/data"):
            Path(box, "a.png").write_bytes(PNG + b"face")
            self.assertEqual(self.ask("close", picture=box + "/a.png")["args"][2], "mail-message-new")
            self.assertFalse(Path(box, "data").exists())
            name = self.ask("close", picture=box + "/a.png", keep=True)["args"][2]
            self.assertTrue(Path(box, "data/icons/hicolor/192x192/apps", name + ".png").is_file())

    def test_closed_by_itself(self):
        seen = self.ask("close")
        self.assertEqual((seen["out"], seen["code"]), ("", 0))

    def test_nothing_to_show_says_so(self):
        self.assertEqual(subprocess.run([sys.executable, str(HERE / "notify-preview.py")], input="{}", text=True).returncode, 3)

    def test_no_service_says_so(self):
        done = subprocess.run(["dbus-run-session", "--", "/usr/bin/python3", "-I", str(HERE / "notify-preview.py")],
                              input='{"title":"A","body":"b"}', text=True, capture_output=True, timeout=30)
        self.assertEqual(done.returncode, 3)


if __name__ == "__main__":
    unittest.main()
