#!/usr/bin/env python3
"""A number that is not on iMessage gets the message as a text, once, and nobody else does.

AppleScript does not do this by itself: the iMessage dies with error 22 and the words never leave.
The Messages here is invented: a chat.db, and scripts that write rows into it the way Messages does,
the answer a moment after the row.
"""
from __future__ import annotations

import io
import os
import re
import sqlite3
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).parent
loader = SourceFileLoader("blip_imsg_send_refused", str(HERE / "imsg-send"))
spec = spec_from_loader(loader.name, loader)
assert spec is not None
mod = module_from_spec(spec)
loader.exec_module(mod)

PAT = "+15550100001"
SCHEMA = """
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, service_name TEXT);
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY, text TEXT, attributedBody BLOB, service TEXT, date INTEGER,
        is_from_me INTEGER, is_sent INTEGER DEFAULT 0, is_delivered INTEGER DEFAULT 0, error INTEGER DEFAULT 0,
        item_type INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, filename TEXT, transfer_name TEXT);
    CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
"""


class Messages:
    """Messages and its database. `answer` is what Apple says to an iMessage: an error, 0, or None for silence."""

    def __init__(self, folder: Path, answer: int | None = 0, services=("iMessage", "SMS", "RCS")):
        self.db, self.answer, self.services = str(folder / "chat.db"), answer, services
        self.now, self.sent, self.later, self.scripts = 1_800_000_000.0, [], [], 0
        self.writes_after = 0.0       # seconds until the message is in chat.db
        self.wrong_words = False      # the refused row is somebody else's message
        self.makes_a_text = None      # seconds after the refusal in which Messages sends it as a text itself
        self.text_fails = (0, "")     # what the script for the text says
        with sqlite3.connect(self.db) as con:
            con.executescript(SCHEMA)
            con.execute("INSERT INTO chat VALUES (1, ?, 'iMessage')", (PAT,))

    # the clock: waiting is what makes the answer come
    def time(self): return self.now
    def monotonic(self): return self.now
    def sleep(self, seconds):
        self.now += seconds
        for due in [d for d in self.later if d[0] <= self.now]:
            self.later.remove(due)
            due[1]()

    def row(self, service, mine=True, text="earlier", ago=86400 * 3, file="", chat=1, **more):
        with sqlite3.connect(self.db) as con:
            keys = {"text": text, "service": service, "is_from_me": int(mine), "date": int((self.now - ago - mod.APPLE_EPOCH) * 1e9), **more}
            n = con.execute(f"INSERT INTO message ({', '.join(keys)}) VALUES ({', '.join('?' * len(keys))})", tuple(keys.values())).lastrowid
            con.execute("INSERT INTO chat_message_join VALUES (?, ?)", (chat, n))
            if file:
                a = con.execute("INSERT INTO attachment (filename, transfer_name) VALUES (?, ?)", (file, os.path.basename(file))).lastrowid
                con.execute("INSERT INTO message_attachment_join VALUES (?, ?)", (n, a))
        return n

    def script(self, source, _chat=None):
        service = re.search(r'service id "id-(\w+)"', source).group(1)
        self.assertion = re.search(r'participant "([^"]*)"', source).group(1)
        file = re.search(r'send POSIX file "([^"]*)"', source)
        words = "" if file else re.search(r'send "([^"]*)"', source).group(1)
        self.sent.append((service, os.path.basename(file.group(1)) if file else words))
        if service != "iMessage" and self.text_fails[0]:
            return self.text_fails[0], "", self.text_fails[1]
        kept = ""
        if file:      # Messages keeps its own copy
            kept = str(Path(self.db).parent / f"kept-{len(self.sent)}" / os.path.basename(file.group(1)))
            os.makedirs(os.path.dirname(kept))
            Path(kept).write_bytes(Path(file.group(1)).read_bytes())
        def write():
            n = self.row(service, text="somebody else's" if self.wrong_words else words, ago=0, file=kept)
            answer = self.answer if service == "iMessage" else 0
            if answer is not None:
                self.later.append((self.now + 0.3, lambda: self.settle(n, answer)))
        if self.writes_after:
            self.later.append((self.now + self.writes_after, write))
        else:
            write()
        return 0, "", ""

    def settle(self, n, answer):
        with sqlite3.connect(self.db) as con:
            con.execute("UPDATE message SET is_sent = ?, error = ? WHERE ROWID = ?", (int(answer == 0), answer, n))
        if answer and self.makes_a_text is not None:
            def itself():
                with sqlite3.connect(self.db) as con:
                    con.execute("UPDATE message SET service = 'SMS', is_sent = 1, error = 0 WHERE ROWID = ?", (n,))
            self.later.append((self.now + self.makes_a_text, itself))


class TextWhenRefusedTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def send(self, mac: Messages, *flags, words=b"hello there", to=PAT):
        """(exit, stdout, stderr) of one `imsg-send --yes`, and what it handed to Messages in `mac.sent`."""
        out, err = io.StringIO(), io.StringIO()
        argv = ["imsg-send", "--to", to, "--yes", "--keep-dashes", *(flags or ("--text-stdin",))]
        with patch.object(mod.sys, "argv", argv), patch.object(mod.sys, "stdin", io.TextIOWrapper(io.BytesIO(words))), \
             patch.object(mod, "CHAT_DB", mac.db), patch.object(mod, "time", mac), \
             patch.object(mod, "messages_prompt_blocker", return_value=None), \
             patch.object(mod, "OUTBOX", str(self.folder / "outbox")), patch.object(mod, "SENT", str(self.folder / "sent")), \
             patch.object(mod, "list_services", lambda: [{"id": "id-" + s, "type": s} for s in mac.services]), \
             patch.object(mod, "send_script", mac.script), redirect_stdout(out), redirect_stderr(err):
            try:
                mod.main()
                code = 0
            except SystemExit as stop:
                code = stop.code
        self.assertNotIn(words.decode(), err.getvalue())
        return code, out.getvalue(), err.getvalue()

    def test_a_refused_message_goes_once_more_as_a_text(self):
        mac = Messages(self.folder, answer=22)
        code, out, err = self.send(mac)
        self.assertEqual((code, out), (0, "sent.\n"))
        self.assertEqual(mac.sent, [("iMessage", "hello there"), ("SMS", "hello there")])
        self.assertEqual(mac.assertion, PAT)
        self.assertIn("text message", err)
        self.assertNotIn(PAT, err)

    def test_messages_may_take_a_moment_to_write_it_down(self):
        mac = Messages(self.folder, answer=22)
        mac.writes_after = 2.0
        self.assertEqual(self.send(mac)[:2], (0, "sent.\n"))
        self.assertEqual([s for s, _ in mac.sent], ["iMessage", "SMS"])
        # "sent." is what makes Blip look for the text: by then it is there
        with sqlite3.connect(mac.db) as con:
            self.assertEqual(con.execute("SELECT service FROM message ORDER BY ROWID").fetchall(), [("iMessage",), ("SMS",)])

    def test_it_goes_the_way_texts_reach_them(self):
        for name, rows, way in (
            ("they wrote on RCS", [("iMessage", False, {}), ("RCS", False, {})], "RCS"),
            ("they wrote on SMS, long after our RCS", [("RCS", True, {}), ("SMS", False, {})], "SMS"),
            ("their last was an iMessage: our own last text", [("RCS", True, {}), ("iMessage", False, {})], "RCS"),
            ("...unless that one failed", [("RCS", True, {"error": 4}), ("iMessage", False, {})], "SMS"),
            ("never a text between us", [("iMessage", False, {})], "SMS"),
        ):
            with self.subTest(name), tempfile.TemporaryDirectory() as folder:
                mac = Messages(Path(folder), answer=22)
                for i, (service, mine, more) in enumerate(rows):
                    mac.row(service, mine, ago=86400 * (9 - i), **more)
                self.send(mac)
                self.assertEqual([s for s, _ in mac.sent], ["iMessage", way])

    def test_nothing_else_is_ever_sent_twice(self):
        for name, answer, more in (
            ("it arrived", 0, {}),
            ("no connection", 4, {}),
            ("another failure", 39, {}),
            ("no answer in time", None, {}),
            ("the refused message is another one", 22, {"wrong_words": True}),
            ("Messages makes a text of it itself", 22, {"makes_a_text": 0.5}),
        ):
            with self.subTest(name), tempfile.TemporaryDirectory() as folder:
                mac = Messages(Path(folder), answer=answer)
                mac.row("iMessage", text="hello there", error=22)     # the same words, refused last week
                for key, value in more.items():
                    setattr(mac, key, value)
                began = mac.now
                self.assertEqual(self.send(mac)[:2], (0, "sent.\n"))
                self.assertEqual(mac.sent, [("iMessage", "hello there")])
                self.assertLess(mac.now - began, 10)

    def test_a_service_that_was_asked_for_is_the_only_one(self):
        for service in ("iMessage", "SMS", "RCS"):
            with self.subTest(service), tempfile.TemporaryDirectory() as folder:
                mac = Messages(Path(folder), answer=22)
                began = mac.now
                self.send(mac, "--text-stdin", "--service", service)
                self.assertEqual((mac.sent, mac.now - began), ([(service, "hello there")], 0))

    def test_an_address_has_no_texts_to_fall_back_to(self):
        mac = Messages(self.folder, answer=22)
        began = mac.now
        self.assertEqual(self.send(mac, to="pat@example.com")[0], 0)
        self.assertEqual((mac.sent, mac.now - began), ([("iMessage", "hello there")], 0))

    def test_nobody_waits_when_an_imessage_just_got_through(self):
        def wait(*rows, ago=600):
            with tempfile.TemporaryDirectory() as folder:
                mac = Messages(Path(folder))
                for i, (service, mine, more) in enumerate(rows):
                    mac.row(service, mine, ago=ago + 60 * (len(rows) - i), **more)
                began = mac.now
                self.send(mac)
                self.assertEqual(len(mac.sent), 1)
                return mac.now - began
        self.assertEqual(wait(("iMessage", False, {})), 0)
        self.assertEqual(wait(("iMessage", True, {"is_sent": 1, "is_delivered": 1})), 0)
        self.assertGreater(wait(("iMessage", True, {"is_sent": 1})), 0)                    # nobody has it yet
        self.assertGreater(wait(("iMessage", False, {}), ("RCS", False, {})), 0)           # a new phone, perhaps
        self.assertGreater(wait(("iMessage", False, {}), ago=7200), 0)

    def test_a_mac_that_cannot_send_texts_says_what_to_do(self):
        mac = Messages(self.folder, answer=22, services=("iMessage",))
        code, out, _ = self.send(mac)
        self.assertEqual(out, "")
        self.assertRegex(code, r"^error: .*not on iMessage.*Text Message Forwarding")
        self.assertEqual(mac.sent, [("iMessage", "hello there")])

    def test_so_does_one_that_is_asked_for_a_text(self):
        for service, has, why in (("SMS", ("iMessage",), "error: the Mac cannot send text messages. Turn on Text Message Forwarding"),
                                  ("RCS", ("iMessage",), "error: the Mac cannot send text messages. Turn on Text Message Forwarding"),
                                  ("RCS", ("iMessage", "SMS"), "No Messages service of type 'RCS' found")):
            with self.subTest(service=service, has=has), tempfile.TemporaryDirectory() as folder:
                mac = Messages(Path(folder), services=has)
                code, out, _ = self.send(mac, "--text-stdin", "--service", service)
                self.assertTrue(str(code).startswith(why), code)
                self.assertEqual((out, mac.sent), ("", []))

    def test_rcs_that_this_mac_does_not_have_is_sms(self):
        mac = Messages(self.folder, answer=22, services=("iMessage", "SMS"))
        mac.row("RCS", False)
        self.send(mac)
        self.assertEqual([s for s, _ in mac.sent], ["iMessage", "SMS"])

    def test_a_text_that_messages_refuses_is_reported_and_not_tried_again(self):
        mac = Messages(self.folder, answer=22)
        mac.text_fails = (1, "execution error (-1728)")
        code, out, _ = self.send(mac)
        self.assertEqual((code, out), ("send failed: text (Messages error -1728)", ""))
        self.assertEqual(len(mac.sent), 2)

    def test_without_the_database_it_sends_as_before(self):
        mac = Messages(self.folder, answer=22)
        with patch.object(mod, "read_chat_db", side_effect=sqlite3.OperationalError("unable to open")):
            self.assertEqual(self.send(mac)[:2], (0, "sent.\n"))
        self.assertEqual(mac.sent, [("iMessage", "hello there")])

    def test_a_file_and_its_caption_go_the_same_way(self):
        flags = ("--file-stdin", "--name", "photo.jpg", "--file-bytes", "4", "--text-stdin-bytes", "7")
        for answer, sent in (
            (22, [("iMessage", "photo.jpg"), ("SMS", "photo.jpg"), ("SMS", "a photo")]),
            (0, [("iMessage", "photo.jpg"), ("iMessage", "a photo")]),
        ):
            with self.subTest(answer=answer), tempfile.TemporaryDirectory() as folder:
                mac = Messages(Path(folder), answer=answer)
                code, out, _ = self.send(mac, *flags, words=b"a photoJPEG")
                self.assertEqual((code, out), (0, "file: sent.\ntext: sent.\n"))
                self.assertEqual(mac.sent, sent)

    def test_a_refused_file_leaves_nothing_behind_when_there_are_no_texts(self):
        mac = Messages(self.folder, answer=22, services=("iMessage",))
        code, out, _ = self.send(mac, "--file-stdin", "--name", "photo.jpg", "--file-bytes", "4", words=b"JPEG")
        self.assertIn("not on iMessage", code)
        self.assertEqual((out, [p for p in (self.folder / "outbox").rglob("*") if p.is_file()]), ("", []))


if __name__ == "__main__":
    unittest.main()
