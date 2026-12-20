#!/usr/bin/env python3
"""Messages AppleEvents share one Automation budget.

An unanswered prompt is recorded as a denial after about two minutes, so a
shorter kill turns the Allow click into a failed send and a traceback.
"""
from __future__ import annotations

import argparse
import io
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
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


class SendBoundaryTests(unittest.TestCase):
    def test_action_commands_require_the_entire_consent_flag(self):
        # Stop at the parser even on a regression. No database, GUI or action.
        parse = argparse.ArgumentParser.parse_args
        def parse_only(parser, argv):
            parse(parser, argv)
            raise AssertionError("accepted abbreviated consent")

        for name, args in (
            ("imsg-reply", ["--guid", "FIXTURE", "--text-stdin"]),
            ("imsg-unsend", ["--guid", "FIXTURE"]),
            ("imsg-react", ["--guid", "FIXTURE", "like"]),
            ("imsg-facetime", ["create"]),
            ("imsg-facetime", ["host", "--url-stdin"]),
        ):
            with self.subTest(name=name, args=args):
                command = SourceFileLoader("consent_" + name.replace("-", "_"), str(HERE / name))
                module = module_from_spec(spec_from_loader(command.name, command))
                command.exec_module(module)
                with patch.object(argparse.ArgumentParser, "parse_args", parse_only), redirect_stderr(io.StringIO()):
                    self.assertEqual(module.main(args + ["--y"]), 64)

    def test_sender_refuses_ambiguous_arguments_without_echoing_or_sending(self):
        for flags in (
            ["--text-stdin", "--y"],
            ["--text-stdin", "--yes", "--to", "+15551234567"],
            ["--text-stdin", "--yes", "--chat-id", "any;+;chat456"],
            ["--yes", "unexpected-positional"],
        ):
            with self.subTest(flags=flags), patch.object(mod.sys, "argv", [
                    "imsg-send", "--chat-id", "any;+;chat123", *flags]), \
                 patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(b"synthetic"))), \
                 patch.object(mod, "messages_prompt_blocker", return_value=None), \
                 patch.object(mod, "send_script", return_value=(0, "", "")) as send, \
                 redirect_stderr(io.StringIO()) as err, redirect_stdout(io.StringIO()):
                with self.assertRaises(SystemExit) as raised:
                    mod.main()
                self.assertEqual(raised.exception.code, 2)
                self.assertNotIn("unexpected-positional", err.getvalue())
                send.assert_not_called()

    def test_an_incomplete_or_overlong_text_stream_is_never_sent(self):
        for raw in (b"part", b"extra bytes"):
            with self.subTest(length=len(raw)), patch.object(mod.sys, "argv", [
                    "imsg-send", "--chat-id", "any;+;chat123", "--yes", "--text-stdin", "--text-stdin-bytes", "5"]), \
                 patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(raw))), \
                 patch.object(mod, "messages_prompt_blocker", return_value=None), \
                 patch.object(mod, "send_script", return_value=(0, "", "")) as send:
                with self.assertRaisesRegex(SystemExit, "length"):
                    mod.main()
                send.assert_not_called()

    def test_applescript_output_cannot_repeat_text_on_the_bridge(self):
        for rc in (0, 1, -9):
            stream = io.TextIOWrapper(io.BytesIO(b"private fixture"))
            self.addCleanup(stream.close)
            with self.subTest(rc=rc), patch.object(mod.sys, "argv", [
                    "imsg-send", "--chat-id", "any;+;chat123", "--yes", "--text-stdin"]), \
                 patch.object(mod.sys, "stdin", stream), \
                 patch.object(mod, "messages_prompt_blocker", return_value=None), \
                 patch.object(mod, "send_script", return_value=(rc, "private fixture", "private fixture (-1728)")), \
                 redirect_stderr(io.StringIO()) as err, redirect_stdout(io.StringIO()) as out:
                if rc:
                    with self.assertRaises(SystemExit) as raised:
                        mod.main()
                    self.assertNotIn("private fixture", str(raised.exception.code))
                    self.assertIn("-1728" if rc > 0 else "unconfirmed", str(raised.exception.code))
                else:
                    mod.main()
                    self.assertEqual(out.getvalue(), "sent.\n")
                self.assertNotIn("private fixture", err.getvalue())


class DatabaseLifetimeTests(unittest.TestCase):
    def test_each_chat_probe_closes_its_database_on_success_and_schema_errors(self):
        for probe in (
            lambda: mod.has_existing_chat("+15551234567", "iMessage"),
            lambda: mod._chat_group_id("iMessage;+;chat123"),
            mod._max_attachment_rowid,
        ):
            for with_schema in (False, True):
                with self.subTest(probe=probe, with_schema=with_schema):
                    con = sqlite3.connect(":memory:")
                    self.addCleanup(con.close)
                    if with_schema:
                        con.executescript("""
                            CREATE TABLE chat (chat_identifier, service_name, guid, group_id);
                            CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY);
                        """)
                    with patch.object(mod, "CHAT_DB", __file__), patch.object(mod.sqlite3, "connect", return_value=con):
                        probe()
                    with self.assertRaises(sqlite3.ProgrammingError):
                        con.execute("SELECT 1")


class FileReceiptTests(unittest.TestCase):
    def test_baseline_failure_is_distinct_from_an_empty_ledger(self):
        with patch.object(mod.sqlite3, "connect", side_effect=sqlite3.OperationalError("unavailable")):
            self.assertIsNone(mod._max_attachment_rowid())

    def test_only_a_matching_new_outgoing_attachment_is_acknowledged(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            staged = root / "outbox" / "one" / "photo.jpg"
            other = root / "outbox" / "two" / "photo.jpg"
            copied = root / "store" / "photo.jpg"
            for path in (staged, other, copied):
                path.parent.mkdir(parents=True)
                path.touch()
            database = root / "fixture.db"
            con = sqlite3.connect(database)
            self.addCleanup(con.close)
            con.executescript("""
                CREATE TABLE chat (chat_identifier);
                CREATE TABLE message (is_from_me, error);
                CREATE TABLE attachment (filename, transfer_name);
                CREATE TABLE message_attachment_join (message_id, attachment_id);
                CREATE TABLE chat_message_join (message_id, chat_id);
                INSERT INTO chat VALUES ('chat123');
                INSERT INTO message VALUES (1, 0);
                INSERT INTO message_attachment_join VALUES (1, 1);
                INSERT INTO chat_message_join VALUES (1, 1);
                INSERT INTO attachment VALUES (NULL, 'photo.jpg');
            """)
            def check(path, *, error=0, baseline=0, chat="chat123", mine=1):
                con.execute("UPDATE attachment SET filename=?", (str(path) if path else None,))
                con.execute("UPDATE message SET error=?, is_from_me=?", (error, mine))
                con.commit()
                with patch.object(mod, "CHAT_DB", str(database)), patch.object(mod, "OUTBOX", str(root / "outbox")), \
                     patch("time.monotonic", side_effect=[0, 0, 2]), patch("time.sleep"):
                    return mod.wait_for_copy(str(staged), baseline, timeout=0.01, chat_ident=chat)

            self.assertEqual(check(None), (False, None))
            self.assertEqual(check(copied, baseline=1), (False, None))
            self.assertEqual(check(copied, chat="chat456"), (False, None))
            self.assertEqual(check(copied, mine=0), (False, None))
            self.assertEqual(check(other), (False, None))
            self.assertEqual(check(other, error=25), (False, None))
            self.assertEqual(check(staged, error=25), (False, 25))
            self.assertEqual(check(staged), (False, 0))
            self.assertEqual(check(copied), (True, 0))

    def test_overlapping_same_name_send_does_not_blind_first_send(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            staged1 = root / "outbox" / "one" / "photo.jpg"
            staged2 = root / "outbox" / "two" / "photo.jpg"
            copied1 = root / "store" / "one" / "photo.jpg"
            copied2 = root / "store" / "two" / "photo.jpg"
            for path in (staged1, staged2, copied1, copied2):
                path.parent.mkdir(parents=True)
                path.touch()
            database = root / "fixture.db"
            con = sqlite3.connect(database)
            self.addCleanup(con.close)
            con.executescript("""
                CREATE TABLE chat (chat_identifier);
                CREATE TABLE message (is_from_me, error);
                CREATE TABLE attachment (filename, transfer_name);
                CREATE TABLE message_attachment_join (message_id, attachment_id);
                CREATE TABLE chat_message_join (message_id, chat_id);
                INSERT INTO chat VALUES ('chat123');
                INSERT INTO message VALUES (1, 0);
                INSERT INTO message VALUES (1, 0);
                INSERT INTO attachment VALUES (NULL, 'photo.jpg');
                INSERT INTO attachment VALUES (NULL, 'photo.jpg');
                INSERT INTO message_attachment_join VALUES (1, 1);
                INSERT INTO message_attachment_join VALUES (2, 2);
                INSERT INTO chat_message_join VALUES (1, 1);
                INSERT INTO chat_message_join VALUES (2, 1);
            """)

            def check(path1, err1, path2, err2):
                con.execute("UPDATE attachment SET filename=? WHERE ROWID=1", (str(path1),))
                con.execute("UPDATE message SET error=? WHERE ROWID=1", (err1,))
                con.execute("UPDATE attachment SET filename=? WHERE ROWID=2", (str(path2),))
                con.execute("UPDATE message SET error=? WHERE ROWID=2", (err2,))
                con.commit()
                with patch.object(mod, "CHAT_DB", str(database)), patch.object(mod, "OUTBOX", str(root / "outbox")), \
                     patch("time.monotonic", side_effect=[0, 0, 2]), patch("time.sleep"):
                    return mod.wait_for_copy(str(staged1), 0, timeout=0.01, chat_ident="chat123")

            # Send #2 at ROWID 2 in another outbox dir must not hide Send #1 at ROWID 1.
            self.assertEqual(check(staged1, 0, staged2, 0), (False, 0))
            self.assertEqual(check(staged1, 25, staged2, 0), (False, 25))
            self.assertEqual(check(copied1, 0, staged2, 25), (True, 0))
            # If Send #2 already copied while Send #1's exact row is still staged, prefer Send #1's exact row.
            self.assertEqual(check(staged1, 0, copied2, 0), (False, 0))
            self.assertEqual(check(staged1, 25, copied2, 0), (False, 25))

    def test_missing_receipt_keeps_the_stage_without_sending_the_caption(self):
        for baseline in (None, 0):
            argv = ["imsg-send", "--chat-id", "any;+;chat123", "--file-stdin",
                    "--text-stdin-bytes", "7", "--yes"]
            stream = io.TextIOWrapper(io.BytesIO(b"caption"))
            self.addCleanup(stream.close)
            with self.subTest(baseline=baseline), patch.object(mod.sys, "argv", argv), \
                 patch.object(mod.sys, "stdin", stream), patch.object(mod, "messages_prompt_blocker", return_value=None), \
                 patch.object(mod, "stage_stdin_file", return_value="fixture.jpg"), \
                 patch.object(mod, "unstage") as cleanup, patch.object(mod, "keep_sent") as keep, \
                 patch.object(mod, "_max_attachment_rowid", return_value=baseline), \
                 patch.object(mod, "wait_for_copy", return_value=(False, None)), \
                 patch.object(mod, "send_script", return_value=(0, "", "")) as send, \
                 redirect_stdout(io.StringIO()) as out:
                with self.assertRaisesRegex(SystemExit, "not sent" if baseline is None else "unconfirmed"):
                    mod.main()
                self.assertEqual(out.getvalue(), "")
                self.assertEqual(send.call_count, 0 if baseline is None else 1)
                if baseline is not None:
                    cleanup.assert_not_called()
                keep.assert_not_called()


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
        self.assertIn("timed out", named)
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
            ["imsg-send", "--to", "+15551234567", "--yes", "--text-stdin"],
            ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--yes", "--text-stdin"],
        ):
            with patch.object(mod.sys, "argv", argv), \
                 patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(b"hello"))), \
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

        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--text-stdin"]), \
             patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(b"hello"))), redirect_stdout(io.StringIO()) as out, \
             patch.object(mod, "messages_prompt_blocker", lambda: self.fail("dry-run chat-id never calls Messages")):
            mod.main()
        self.assertNotIn("hello", out.getvalue())
        self.assertIn("5 characters", out.getvalue())

    def test_main_text_send_1712_exits_with_diagnosis(self):
        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--yes", "--text-stdin", "--text-stdin-bytes", "5"]), \
             patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(b"hello"))), \
             patch.object(mod, "messages_prompt_blocker", lambda: None), \
             patch.object(mod, "send_script", lambda s, g: (1, "", self.TIMEOUT_ERR)), \
             patch.object(mod, "explain_appleevent_timeout", lambda: "Messages timed out on the Mac."):
            with self.assertRaises(SystemExit) as raised:
                mod.main()
        self.assertEqual(raised.exception.code, "Messages timed out on the Mac.")

    def test_main_file_send_1712_skips_caption_and_keeps_possible_upload(self):
        unstaged = []
        send_calls = []

        def fake_send(script, guid):
            send_calls.append(script)
            return 1, "", self.TIMEOUT_ERR

        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--file-stdin", "--yes", "--text-stdin-bytes", "7"]), \
             patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(b"caption"))), \
             patch.object(mod, "messages_prompt_blocker", lambda: None), \
             patch.object(mod, "stage_stdin_file", lambda name, expected: "/tmp/fake/photo.jpg"), \
             patch.object(mod, "unstage", lambda p: unstaged.append(p)), \
             patch.object(mod, "_max_attachment_rowid", lambda: 0), \
             patch.object(mod, "send_script", fake_send), \
             patch.object(mod, "explain_appleevent_timeout", lambda: "Messages timed out on the Mac."):
            with self.assertRaises(SystemExit) as raised:
                mod.main()
        self.assertEqual(raised.exception.code, "Messages timed out on the Mac.")
        self.assertEqual(unstaged, [])
        self.assertEqual(len(send_calls), 1)

    def test_main_caption_1712_after_file_sent_keeps_per_part_status(self):
        calls = []

        def fake_send(script, guid):
            calls.append(script)
            return (0, "", "") if len(calls) == 1 else (1, "", self.TIMEOUT_ERR)

        with patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat111111111111111111", "--file-stdin", "--yes", "--text-stdin-bytes", "7"]), \
             patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(b"caption"))), \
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

    def test_failed_attachment_never_sends_a_caption_by_itself(self):
        for script_code, db_error in [(1, 0), (0, 22)]:
            stream = io.TextIOWrapper(io.BytesIO(b"caption"))
            self.addCleanup(stream.close)
            argv = ["imsg-send", "--chat-id", "any;+;chat123", "--file-stdin",
                    "--text-stdin-bytes", "7", "--yes"]
            with self.subTest(script_code=script_code, db_error=db_error), \
                 patch.object(mod.sys, "argv", argv), patch.object(mod.sys, "stdin", stream), \
                 patch.object(mod, "messages_prompt_blocker", return_value=None), \
                 patch.object(mod, "stage_stdin_file", return_value="fixture.jpg"), \
                 patch.object(mod, "unstage"), patch.object(mod, "_max_attachment_rowid", return_value=0), \
                 patch.object(mod, "wait_for_copy", return_value=(False, db_error)), \
                 patch.object(mod, "send_script", return_value=(script_code, "", "refused")) as send:
                with self.assertRaisesRegex(SystemExit, "send failed: file"):
                    mod.main()
                self.assertEqual(send.call_count, 1)

    def test_oversized_or_corrupt_stdin_cannot_send_a_truncated_prefix(self):
        for payload in (b"sample" + b" " * (mod.MAX_LEN * 4) + b"tail", b"sample\xff", b"sample\x00tail"):
            stream = io.TextIOWrapper(io.BytesIO(payload))
            self.addCleanup(stream.close)
            with self.subTest(size=len(payload)), \
                 patch.object(mod.sys, "argv", ["imsg-send", "--chat-id", "any;+;chat123", "--text-stdin", "--yes"]), \
                 patch.object(mod.sys, "stdin", stream), patch.object(mod, "messages_prompt_blocker", return_value=None), \
                 patch.object(mod, "send_script", return_value=(0, "", "")) as send:
                with self.assertRaisesRegex(SystemExit, "error:"):
                    mod.main()
                send.assert_not_called()


if __name__ == "__main__":
    unittest.main()
