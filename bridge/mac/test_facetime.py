#!/usr/bin/env python3
"""imsg-facetime tests with synthetic Accessibility trees; never opens FaceTime."""
import contextlib
import io
import json
import os
import re
import tempfile
import unittest
from unittest import mock
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from unittest.mock import patch


def load(name):
    loader = SourceFileLoader(f"test_ft_{name.replace('-', '_')}", str(Path(__file__).with_name(name)))
    spec = spec_from_loader(loader.name, loader)
    module = module_from_spec(spec)
    loader.exec_module(module)
    return module


ft = load("imsg-facetime")
SAMPLE_URL = "https://facetime.apple.com/join#v=1&p=abc123_XYZ-456"


def node(role, ident=None, desc=None, value=None, actions=None, children=None):
    return {
        "AXRole": role,
        "AXIdentifier": ident,
        "AXDescription": desc,
        "AXValue": value,
        "_actions": list(actions or ["AXPress"]),
        "AXChildren": list(children or []),
    }


class FakeUI:
    SCREEN_LOCKED = "the Mac's screen is locked"

    def __init__(self, locked=False, access_err=""):
        self.locked = locked
        self.access_err = access_err
        self.restored = []

    def screen_locked(self):
        return self.locked

    def accessibility(self):
        return self.access_err

    def frontmost(self):
        return "Previous app"

    def restore_front(self, prev):
        self.restored.append(prev)


class FakeRX:
    def __init__(self, consent_err=""):
        self.consent_err = consent_err

    def system_events_consent(self):
        return self.consent_err


class FakeAX:
    def __init__(self, tree, on_press=None):
        self.tree = tree
        self.on_press = on_press
        self.pressed = []
        self.revealed = 0
        self.closed = False

    def windows(self):
        return self.tree

    def attr(self, el, name):
        return el.get(name) if isinstance(el, dict) else None

    def children(self, el):
        return el.get("AXChildren", []) if isinstance(el, dict) else []

    def actions(self, el):
        return list(el.get("_actions", [])) if isinstance(el, dict) else []

    def walk(self, root, limit=2500):
        q = [root]
        while q:
            el = q.pop(0)
            yield el
            q.extend(self.children(el))

    def find(self, predicate, limit=2500):
        for w in self.windows():
            for el in self.walk(w, limit):
                if predicate(el):
                    return el
        return None

    def find_all(self, predicate, limit=2500):
        hits = []
        for w in self.windows():
            for el in self.walk(w, limit):
                if predicate(el):
                    hits.append(el)
        return hits

    def press(self, el, action="AXPress"):
        self.pressed.append((el.get("AXIdentifier") or el.get("AXDescription"), action))
        if self.on_press:
            return self.on_press(el, action, self)
        return True

    def reveal_controls(self):
        self.revealed += 1

    def close(self):
        self.closed = True


class UrlAndRequestTests(unittest.TestCase):
    def test_validates_official_facetime_join_urls_only(self):
        self.assertTrue(ft.is_facetime_url(SAMPLE_URL))
        for bad in (
            "",
            None,
            "http://facetime.apple.com/join#v=1&p=abc",
            "https://facetime.apple.com/join",
            "https://facetime.apple.com/join#",
            "https://example.com/join#v=1",
            "https://facetime.apple.com/join#v=1&p=a;id",
            "https://facetime.apple.com/join#v=1\n",
            "https://facetime.apple.com/join#" + "x" * 500,
        ):
            self.assertFalse(ft.is_facetime_url(bad), bad)

    def test_read_host_request_bounds_and_validates(self):
        req = ft.read_host_request(io.StringIO(json.dumps({"url": SAMPLE_URL, "approveLimit": 2, "approveSeconds": 45}) + "\n"))
        self.assertEqual(req, {"url": SAMPLE_URL, "approveLimit": 2, "approveSeconds": 45.0})
        for raw in (
            "",
            "not json\n",
            json.dumps({"url": "https://example.com"}) + "\n",
            json.dumps({"url": SAMPLE_URL, "approveLimit": 99}) + "\n",
            json.dumps({"url": SAMPLE_URL, "approveLimit": True}) + "\n",
            json.dumps({"url": SAMPLE_URL, "approveSeconds": -1}) + "\n",
            "x" * 5000,
        ):
            with self.assertRaises(ft.Stop) as err:
                ft.read_host_request(io.StringIO(raw))
            self.assertEqual(err.exception.exit_code, ft.EX_USAGE)


class CreateLinkTests(unittest.TestCase):
    def test_create_link_drives_native_ax_and_restores_clipboard_and_focus(self):
        clip = [b"user original clipboard"]
        win = node("AXWindow", children=[node("AXButton", "NewFaceTimeCall", "New Call")])
        dismissed = []

        def on_press(el, action, ax):
            ident = el.get("AXIdentifier")
            desc = el.get("AXDescription")
            if ident == "NewFaceTimeCall":
                win["AXChildren"].append(node("AXButton", "CreateLinkButton", "Create Link"))
            elif ident == "CreateLinkButton":
                win["AXChildren"].append(
                    node("AXPopover", "ShareSheet.Popover", children=[
                        node("AXButton", None, "Copy Link"),
                    ])
                )
            elif desc == "Copy Link":
                clip[0] = SAMPLE_URL.encode("utf-8")
            return True

        fake_ax = FakeAX([win], on_press=on_press)
        ui = FakeUI()
        res = ft.create_link(
            ui, FakeRX(),
            ax_factory=lambda pid: fake_ax,
            pause=lambda _: None,
            read_clip=lambda: clip[0],
            write_clip=lambda b: clip.__setitem__(0, b),
            ensure_app=lambda: 1234,
            dismiss=lambda: dismissed.append(True),
        )
        self.assertTrue(res["ok"])
        self.assertEqual(res["url"], SAMPLE_URL)
        self.assertEqual(clip[0], b"user original clipboard")
        self.assertEqual(ui.restored, ["Previous app"])
        self.assertTrue(fake_ax.closed)
        self.assertEqual(dismissed, [True])
        self.assertEqual(fake_ax.pressed, [
            ("NewFaceTimeCall", "AXPress"),
            ("CreateLinkButton", "AXPress"),
            ("Copy Link", "AXPress"),
        ])

    def test_create_link_restores_clipboard_even_when_copy_yields_garbage(self):
        clip = [b"keep me"]
        win = node("AXWindow", children=[
            node("AXButton", "CreateLinkButton", "Create Link"),
            node("AXPopover", "ShareSheet.Popover", children=[node("AXButton", None, "Copy Link")]),
        ])
        fake_ax = FakeAX([win], on_press=lambda el, a, ax: (clip.__setitem__(0, b"not a link"), True)[1] if el.get("AXDescription") == "Copy Link" else True)
        ui = FakeUI()
        with patch.object(ft, "CREATE_TIMEOUT", 0.05):
            with self.assertRaises(ft.Stop) as err:
                ft.create_link(
                    ui, FakeRX(),
                    ax_factory=lambda pid: fake_ax,
                    pause=lambda _: None,
                    read_clip=lambda: clip[0],
                    write_clip=lambda b: clip.__setitem__(0, b),
                    ensure_app=lambda: 1234,
                    dismiss=lambda: None,
                )
        self.assertEqual(err.exception.result["code"], "no-link")
        self.assertEqual(clip[0], b"keep me")
        self.assertEqual(ui.restored, ["Previous app"])

    def test_preflight_blocks_locked_screen_or_missing_consent(self):
        with self.assertRaises(ft.Stop) as err:
            ft.create_link(FakeUI(locked=True), FakeRX())
        self.assertEqual(err.exception.exit_code, ft.EX_UNAVAILABLE)
        with self.assertRaises(ft.Stop) as err:
            ft.create_link(FakeUI(), FakeRX(consent_err="not granted"))
        self.assertEqual(err.exception.exit_code, ft.EX_NOPERM)


class HostLinkTests(unittest.TestCase):
    def test_host_mutes_joins_dismisses_ok_approves_once_and_leaves_cleanly(self):
        cam = node("AXCheckBox", "toggleVideoButton", "Camera", value="1")
        mic = node("AXCheckBox", "toggleMicMenuButton", "Microphone", value="1")
        join = node("AXButton", "joinButton", "Join")
        win = node("AXWindow", children=[cam, mic, join])
        opened, events, quits = [], [], []
        polls = iter(["", "", "", "leave"])

        def on_press(el, action, ax):
            ident = el.get("AXIdentifier")
            desc = el.get("AXDescription") or ""
            if ident == "toggleVideoButton":
                el["AXValue"] = "0"
            elif ident == "toggleMicMenuButton":
                el["AXValue"] = "0"
            elif ident == "joinButton":
                win["AXChildren"] = [
                    node("AXButton", "action-button--999", "OK"),
                    node("AXButton", "leaveButton", "End"),
                    node("AXButton", None, "1 Person Waiting"),
                ]
            elif ident == "action-button--999":
                win["AXChildren"] = [c for c in win["AXChildren"] if c.get("AXIdentifier") != "action-button--999"]
            elif "waiting" in desc.lower():
                win["AXChildren"].append(
                    node("AXStaticText", None, "Maybe: Guest, wants to join",
                         actions=["AXPress", "Name:Accept Join Request\nTarget:0x0\nSelector:(null)"])
                )
            elif "Accept Join Request" in action:
                win["AXChildren"] = [c for c in win["AXChildren"] if "wants to join" not in str(c.get("AXDescription") or "")]
            return True

        fake_ax = FakeAX([win], on_press=on_press)
        ui = FakeUI()
        pids = iter([None, 5555, 5555, 5555, 5555, 5555, 5555, 5555, 5555])

        res = ft.host_link(
            {"url": SAMPLE_URL, "approveLimit": 1, "approveSeconds": 30.0},
            ui, FakeRX(),
            emit_event=events.append,
            ax_factory=lambda pid: fake_ax,
            pause=lambda _: None,
            open_url=lambda u: (opened.append(u), 0)[1],
            get_pid=lambda: next(pids, 5555),
            activate=lambda: None,
            quit_app=lambda: quits.append(True),
            poll_stdin=lambda _s, _t: next(polls, "eof"),
        )
        self.assertEqual(opened, [SAMPLE_URL])
        self.assertEqual(cam["AXValue"], "0")
        self.assertEqual(mic["AXValue"], "0")
        self.assertEqual(res["event"], "left")
        self.assertEqual(res["approved"], 1)
        self.assertEqual([e["event"] for e in events], ["joined", "approved"])
        self.assertIn(("leaveButton", "AXPress"), fake_ax.pressed)
        self.assertEqual(quits, [True])  # FaceTime was not running before -> quit on leave
        self.assertTrue(fake_ax.closed)
        self.assertIn("Previous app", ui.restored)


class LockAndCLITests(unittest.TestCase):
    def test_private_lock_refuses_symlinks(self):
        with tempfile.TemporaryDirectory() as folder, \
                patch.object(ft.os.path, "expanduser", return_value=folder):
            with ft.facetime_ui_lock():
                self.assertEqual(os.stat(Path(folder) / "facetime-ui.lock").st_mode & 0o777, 0o600)
            (Path(folder) / "facetime-ui.lock").unlink()
            (Path(folder) / "facetime-ui.lock").symlink_to(Path(folder) / "other")
            with self.assertRaises(OSError):
                with ft.facetime_ui_lock():
                    self.fail("symlink lock accepted")

    def test_cli_dry_runs_and_usage(self):
        with patch.object(ft, "log_outcome"):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(ft.main(["create"]), 0)
            self.assertEqual(json.loads(out.getvalue())["result"], "dry-run")

            out2 = io.StringIO()
            with patch.object(ft.sys, "stdin", io.StringIO(json.dumps({"url": SAMPLE_URL}) + "\n")), \
                    contextlib.redirect_stdout(out2):
                self.assertEqual(ft.main(["host", "--url-stdin"]), 0)
            self.assertEqual(json.loads(out2.getvalue())["result"], "dry-run")

            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(ft.main([]), ft.EX_USAGE)

    def test_every_sibling_symbol_imsg_facetime_uses_exists(self):
        src = Path(__file__).with_name("imsg-facetime").read_text()
        imsg_read = load("imsg-read")
        imsg_react = load("imsg-react")
        for attr in ("screen_locked", "SCREEN_LOCKED", "accessibility", "frontmost", "restore_front"):
            self.assertTrue(hasattr(imsg_read, attr), f"imsg-read missing {attr}")
        self.assertTrue(hasattr(imsg_react, "system_events_consent"))
        self.assertIn('sibling("imsg-read")', src)
        self.assertIn('sibling("imsg-react")', src)

    def test_create_link_waits_for_new_url_when_clipboard_already_has_stale_link(self):
        stale = "https://facetime.apple.com/join#v=1&p=stale&k=1111"
        fresh = "https://facetime.apple.com/join#v=1&p=fresh&k=2222"
        clips = iter([stale.encode(), stale.encode(), fresh.encode()])
        restored = []
        ax = FakeAX([node("AXWindow", children=[
            node("AXButton", ident="CreateLinkButton"),
            node("AXPopover", ident="ShareSheet.Popover", children=[
                node("AXButton", desc="Copy Link"),
            ]),
        ])])
        res = ft.create_link(
            FakeUI(), FakeRX(),
            ax_factory=lambda _pid: ax,
            pause=lambda _s: None,
            read_clip=lambda: next(clips),
            write_clip=lambda b: restored.append(b),
            ensure_app=lambda: 123,
            dismiss=lambda: None,
        )
        self.assertEqual(res["url"], fresh)
        self.assertEqual(restored, [stale.encode()])

    def test_unbuffered_line_reader_handles_burst_without_losing_second_line(self):
        r_fd, w_fd = os.pipe()
        try:
            payload = (json.dumps({"url": SAMPLE_URL}) + "\n" + json.dumps({"cmd": "leave"}) + "\n").encode()
            os.write(w_fd, payload)
            reader = ft._UnbufferedLineReader(r_fd)
            req = ft.read_host_request(reader)
            self.assertEqual(req["url"], SAMPLE_URL)
            self.assertEqual(ft._stdin_command(reader, 0.05), "leave")
        finally:
            os.close(r_fd)
            os.close(w_fd)


class EscapeKey(unittest.TestCase):
    def test_escape_goes_to_the_app_itself(self):
        ui = mock.Mock(ESCAPE=53)
        with mock.patch.object(ft, "sibling", return_value=ui), mock.patch.object(ft, "facetime_pid", return_value=42):
            ft.dismiss_facetime_sheets()
        ui.press_key.assert_called_once_with(42, 53, 2)

if __name__ == "__main__":
    unittest.main()
