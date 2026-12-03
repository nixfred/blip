#!/usr/bin/env python3
"""Messages AppleEvents share one Automation budget.

An unanswered prompt is recorded as a denial after about two minutes, so a
shorter kill turns the Allow click into a failed send and a traceback.
"""
from __future__ import annotations

import subprocess
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).parent
loader = SourceFileLoader("blip_imsg_send", str(HERE / "imsg-send"))
spec = spec_from_loader(loader.name, loader)
assert spec is not None
mod = module_from_spec(spec)
loader.exec_module(mod)

SENTENCE = (
    "Messages did not answer. On the Mac, allow Automation for the process "
    "that runs Blip, then send again."
)


class OsascriptBudgetTests(unittest.TestCase):
    def test_service_list_waits_and_parses(self):
        seen = {}

        def run(args, **kwargs):
            seen["timeout"] = kwargs.get("timeout")
            return subprocess.CompletedProcess(args, 0, stdout="iMessage|iMessage\n", stderr="")

        with patch.object(mod.subprocess, "run", run):
            services = mod.list_services()
        self.assertGreaterEqual(seen["timeout"], 150)
        self.assertEqual(services, [{"id": "iMessage", "type": "iMessage"}])

    def test_service_list_timeout_is_one_sentence(self):
        def run(args, **kwargs):
            raise subprocess.TimeoutExpired(args, kwargs.get("timeout") or 0)

        with patch.object(mod.subprocess, "run", run):
            with self.assertRaises(SystemExit) as raised:
                mod.list_services()
        self.assertEqual(raised.exception.code, SENTENCE)

    def test_send_script_uses_the_same_budget(self):
        def run(args, **kwargs):
            self.assertGreaterEqual(kwargs.get("timeout") or 0, 150)
            self.assertEqual(args, ["osascript", "-"])
            self.assertEqual(kwargs.get("input"), 'return "ok"')
            raise subprocess.TimeoutExpired(args, kwargs.get("timeout") or 0)

        with patch.object(mod.subprocess, "run", run):
            with self.assertRaises(SystemExit) as raised:
                mod.run_applescript('return "ok"')
        self.assertEqual(raised.exception.code, SENTENCE)


class PromptDeadlockAndTimeoutTests(unittest.TestCase):
    PROMPT_EN = (
        "“Other.app” wants access to control “Messages.app”. "
        "Allowing control will provide access to documents and data in "
        "“Messages.app”, and to perform actions within that app."
    )
    TIMEOUT_ERR = (
        "59:213: execution error: Messages got an error: "
        "AppleEvent timed out. (-1712)"
    )

    def test_parse_messages_prompt_matches_english_and_localized(self):
        self.assertEqual(mod.parse_messages_prompt([self.PROMPT_EN]), "Other.app")
        self.assertEqual(
            mod.parse_messages_prompt(['"Helper.app" wants access to control "Messages".']),
            "Helper.app",
        )
        self.assertEqual(
            mod.parse_messages_prompt(['„Helper.app“ möchte auf „Messages.app“ zugreifen.']),
            "Helper.app",
        )
        self.assertEqual(
            mod.parse_messages_prompt(['« Helper.app » souhaite contrôler « Messages.app ».']),
            "Helper.app",
        )
        self.assertEqual(
            mod.parse_messages_prompt(["Disk Not Ejected Properly", self.PROMPT_EN]),
            "Other.app",
        )

    def test_parse_messages_prompt_sanitizes_requester_name(self):
        dirty = '“Bad\n\u202eApp   "Name"” wants access to control “Messages.app”.'
        self.assertEqual(mod.parse_messages_prompt([dirty]), "Bad App 'Name'")
        huge = f'“{"A" * 100}” wants access to control “Messages.app”.'
        self.assertEqual(len(mod.parse_messages_prompt([huge]) or ""), 80)

    def test_parse_messages_prompt_ignores_unrelated_dialogs(self):
        for texts in (
            [],
            ["Disk Not Ejected Properly"],
            ["“Other.app” wants access to control “Finder.app”."],
            ["“Messages.app” wants access to control “Contacts.app”."],
            ["“Other.app” wants access to your Contacts."],
        ):
            self.assertIsNone(mod.parse_messages_prompt(texts))

    def test_is_appleevent_timeout_matches_exact_code_only(self):
        self.assertTrue(mod.is_appleevent_timeout(self.TIMEOUT_ERR))
        self.assertTrue(mod.is_appleevent_timeout("error -1712"))
        for other in ("", "-1728", "-17120", "1712", "code -17121", "-10810"):
            self.assertFalse(mod.is_appleevent_timeout(other))

    def test_explain_appleevent_timeout_distinguishes_prompt_states(self):
        named = mod.explain_appleevent_timeout(
            pids_fn=lambda: [42], texts_fn=lambda pids: [self.PROMPT_EN]
        )
        self.assertIn('"Other.app"', named)
        self.assertIn("Answer it on the Mac", named)
        self.assertLess(len(named), 240)

        # UserNotificationCenter is open, but AX is unavailable / unreadable.
        unnamed = mod.explain_appleevent_timeout(
            pids_fn=lambda: [42], texts_fn=lambda pids: []
        )
        self.assertIn("permission prompt is open", unnamed)
        self.assertNotIn("-1712", unnamed)

        # No UserNotificationCenter process at all.
        plain = mod.explain_appleevent_timeout(
            pids_fn=lambda: [], texts_fn=lambda pids: self.fail("should not read AX without pid")
        )
        self.assertIn("timed out", plain)
        self.assertIn("Check Messages on the Mac", plain)

    def test_list_services_turns_1712_into_plain_diagnosis(self):
        def run(args, **kwargs):
            return subprocess.CompletedProcess(args, 1, stdout="", stderr=self.TIMEOUT_ERR)

        with patch.object(mod.subprocess, "run", run), \
             patch.object(mod, "_unc_pids", lambda: [42]), \
             patch.object(mod, "_read_ax_static_texts", lambda pids: [self.PROMPT_EN]):
            with self.assertRaises(SystemExit) as raised:
                mod.list_services()
        self.assertIn('"Other.app"', str(raised.exception.code))
        self.assertNotIn("59:213", str(raised.exception.code))

    def test_main_fails_fast_when_messages_prompt_is_open(self):
        def fail_osascript(*args, **kwargs):
            self.fail("osascript must not run when a Messages prompt is already open")

        for argv in (
            ["imsg-send", "--list-services"],
            ["imsg-send", "--to", "+15551234567", "--yes", "hello"],
            ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--yes", "hello"],
        ):
            with patch.object(mod.sys, "argv", argv), \
                 patch.object(mod, "messages_prompt_blocker", lambda: "Other.app"), \
                 patch.object(mod, "run_osascript", fail_osascript):
                with self.assertRaises(SystemExit) as raised:
                    mod.main()
            self.assertIn('"Other.app"', str(raised.exception.code))

    def test_main_does_not_block_offline_modes(self):
        with patch.object(mod.sys, "argv", ["imsg-send", "--list-self"]), \
             patch.object(mod, "messages_prompt_blocker", lambda: self.fail("must not check")), \
             patch.object(mod, "detect_self_handles", lambda: ["+15551234567"]):
            mod.main()

        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "hello"]), \
             patch.object(mod, "messages_prompt_blocker", lambda: self.fail("dry-run chat-id never calls Messages")):
            mod.main()

    def test_main_text_send_1712_exits_with_diagnosis(self):
        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--yes", "hello"]), \
             patch.object(mod, "messages_prompt_blocker", lambda: None), \
             patch.object(mod, "send_script", lambda s, g: (1, "", self.TIMEOUT_ERR)), \
             patch.object(mod, "explain_appleevent_timeout", lambda: "Messages timed out on the Mac."):
            with self.assertRaises(SystemExit) as raised:
                mod.main()
        self.assertEqual(raised.exception.code, "Messages timed out on the Mac.")

    def test_main_file_send_1712_skips_caption_and_unstages(self):
        unstaged = []
        send_calls = []

        def fake_send(script, guid):
            send_calls.append(script)
            return 1, "", self.TIMEOUT_ERR

        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--file-stdin", "--yes", "caption"]), \
             patch.object(mod, "messages_prompt_blocker", lambda: None), \
             patch.object(mod, "stage_stdin_file", lambda name, expected: "/tmp/fake/photo.jpg"), \
             patch.object(mod, "unstage", lambda p: unstaged.append(p)), \
             patch.object(mod, "_max_attachment_rowid", lambda: 0), \
             patch.object(mod, "send_script", fake_send), \
             patch.object(mod, "explain_appleevent_timeout", lambda: "Messages timed out on the Mac."):
            with self.assertRaises(SystemExit) as raised:
                mod.main()
        self.assertEqual(raised.exception.code, "Messages timed out on the Mac.")
        self.assertEqual(unstaged, ["/tmp/fake/photo.jpg"])
        self.assertEqual(len(send_calls), 1)

    def test_main_caption_1712_after_file_sent_keeps_per_part_status(self):
        calls = []

        def fake_send(script, guid):
            calls.append(script)
            return (0, "", "") if len(calls) == 1 else (1, "", self.TIMEOUT_ERR)

        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--file-stdin", "--yes", "caption"]), \
             patch.object(mod, "messages_prompt_blocker", lambda: None), \
             patch.object(mod, "stage_stdin_file", lambda name, expected: "/tmp/fake/photo.jpg"), \
             patch.object(mod, "keep_sent", lambda p: None), \
             patch.object(mod, "_max_attachment_rowid", lambda: 0), \
             patch.object(mod, "wait_for_copy", lambda *a, **kw: (True, 0)), \
             patch.object(mod, "send_script", fake_send), \
             patch.object(mod, "explain_appleevent_timeout", lambda: "Messages timed out on the Mac."):
            with self.assertRaises(SystemExit) as raised:
                mod.main()
        self.assertEqual(raised.exception.code, "send failed: text (Messages timed out on the Mac.)")
        self.assertEqual(len(calls), 2)


if __name__ == "__main__":
    unittest.main()
