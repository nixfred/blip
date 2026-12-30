#!/usr/bin/env python3
"""chat.is_filtered: 0 inbox, 1 an unknown sender, 2 Spam.

--hide-spam / --hide-unknown keep those chats out of the query. With the flags
off, chats and messages say which list a conversation belongs in: any inbox row
wins, then any unknown row, and only a conversation whose every row is spam is
Spam. An unknown row is an inbox row unless Messages screens unknown senders.
"""
from __future__ import annotations

import sys
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from types import SimpleNamespace
import contextlib
import io
import json
import plistlib
import sqlite3
import tempfile
import time

IMSG = Path(__file__).with_name("imsg")


def load_imsg(screened=None):
    """`screened` stands in for Messages' own switch; None leaves the reading of it to the test."""
    loader = SourceFileLoader("blip_imsg_filtered", str(IMSG))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    sys.modules[loader.name] = mod
    loader.exec_module(mod)
    mod.MESSAGES_PREFS_PATH = "/nonexistent/com.apple.MobileSMS.plist"   # never this Mac's own
    if screened is not None:
        mod.screens_unknown = lambda: screened
    return mod


class Predicate(unittest.TestCase):
    def setUp(self) -> None:
        self.fn = load_imsg().filtered_chat_predicate

    def test_off_is_empty(self) -> None:
        self.assertEqual(self.fn(False, False, True), "")

    def test_no_column_is_empty_even_when_asked(self) -> None:
        self.assertEqual(self.fn(True, True, False), "")

    def test_spam_skips_2(self) -> None:
        sql = self.fn(True, False, True)
        self.assertIn("NOT IN (2)", sql)
        self.assertNotIn("1", sql)
        self.assertIn("c.ROWID IS NULL", sql)

    def test_unknown_skips_1(self) -> None:
        sql = self.fn(False, True, True)
        self.assertIn("NOT IN (1)", sql)
        self.assertNotIn("2", sql)

    def test_both_skip_1_and_2(self) -> None:
        sql = self.fn(True, True, True)
        self.assertIn("NOT IN (1, 2)", sql)


class ClauseGlue(unittest.TestCase):
    def setUp(self) -> None:
        self.mod = load_imsg()

    def test_no_flags_no_sql(self) -> None:
        args = SimpleNamespace(hide_spam=False, hide_unknown=False)
        self.mod._CHAT_COLS = {"guid"}  # schema without is_filtered
        self.assertEqual(self.mod.chat_filter_sql(None, args, already_where=False), "")

    def test_where_vs_and(self) -> None:
        args = SimpleNamespace(hide_spam=True, hide_unknown=False)
        self.mod._CHAT_COLS = {"is_filtered"}
        where = self.mod.chat_filter_sql(None, args, already_where=False)
        anda = self.mod.chat_filter_sql(None, args, already_where=True)
        self.assertTrue(where.startswith(" WHERE "))
        self.assertTrue(anda.startswith(" AND "))
        self.assertIn("NOT IN (2)", where)


class ReadStateSpam(unittest.TestCase):
    """read-state says which conversations Messages keeps under Spam: no link
    selects them, so Blip keeps their reads local instead of pushing forever."""

    def run_read_state(self, rows, chats, has_col=True):
        mod = load_imsg()
        con = sqlite3.connect(":memory:")
        cols = "chat_identifier TEXT, is_filtered INTEGER" if has_col else "chat_identifier TEXT"
        con.execute(f"CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, {cols})")
        for ident, filt in chats:
            if has_col:
                con.execute("INSERT INTO chat (chat_identifier, is_filtered) VALUES (?, ?)", (ident, filt))
            else:
                con.execute("INSERT INTO chat (chat_identifier) VALUES (?)", (ident,))
        mod._CHAT_COLS = None
        mod.chat_filter_predicate = lambda _con, _args: ""
        mod.read_state = lambda _con, _pred, include_deleted=False: [dict(r) for r in rows]
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            mod.cmd_read_state(con, SimpleNamespace(hide_spam=False, hide_unknown=False))
        return {r["chat"]: r for r in json.loads(out.getvalue())["chats"]}

    def row(self, chat, aliases=()):
        return {"chat": chat, "unread": 0, "oldest": None, "latest": None, "aliases": list(aliases)}

    def test_spam_rows_say_so_and_others_carry_no_key(self) -> None:
        got = self.run_read_state(
            [self.row("49895"), self.row("71998"), self.row("+15550100001", ["pat@example.com"])],
            [("49895", 2), ("71998", 1), ("+15550100001", 2), ("pat@example.com", 0)])
        self.assertIs(got["49895"]["spam"], True)
        self.assertNotIn("spam", got["71998"])            # Unknown Senders selects fine
        self.assertNotIn("spam", got["+15550100001"])     # its email row is not Spam

    def test_it_says_how_messages_own_switch_stands(self) -> None:
        for screened in (True, False):
            mod = load_imsg(screened)
            mod.chat_filter_predicate = lambda _con, _args: ""
            mod.read_state = lambda _con, _pred, include_deleted=False: []
            mod.spam_chat_ids = lambda _con: set()
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                mod.cmd_read_state(None, SimpleNamespace(hide_spam=False, hide_unknown=False))
            self.assertEqual(json.loads(out.getvalue()), {"version": 1, "chats": [], "screening": screened})

    def test_an_older_schema_marks_nothing(self) -> None:
        got = self.run_read_state([self.row("49895")], [("49895", None)], has_col=False)
        self.assertNotIn("spam", got["49895"])

    def test_multi_service_rows_for_same_handle_require_every_row_to_be_spam(self) -> None:
        got = self.run_read_state(
            [self.row("+15550100002"), self.row("Pat@example.com")],
            [
                ("+15550100002", 2),
                ("+15550100002", 0),
                ("pat@example.com", 2),
            ],
        )
        self.assertNotIn("spam", got["+15550100002"])
        self.assertIs(got["Pat@example.com"]["spam"], True)


class ConversationFolder(unittest.TestCase):
    def test_inbox_wins_and_spam_needs_every_row(self) -> None:
        conversation_folder = load_imsg().conversation_folder
        fold = lambda values: conversation_folder(values, True)
        self.assertIsNone(fold([]))
        self.assertIsNone(fold([None]))
        self.assertIsNone(fold([0]))
        self.assertIsNone(fold([0, 2]))
        self.assertIsNone(fold([2, None]))
        self.assertIsNone(fold(["nope"]))
        self.assertIsNone(fold([9]))
        self.assertEqual(fold([1]), 1)
        self.assertEqual(fold([2, 1]), 1)
        self.assertEqual(fold([1, 2, 2]), 1)
        self.assertEqual(fold([2]), 2)
        self.assertEqual(fold([2, 2]), 2)

    def test_an_unknown_row_is_an_inbox_row_while_messages_does_not_screen(self) -> None:
        conversation_folder = load_imsg().conversation_folder
        fold = lambda values: conversation_folder(values, False)
        self.assertIsNone(fold([1]))
        self.assertIsNone(fold([1, 2]))
        self.assertIsNone(fold([2, 1]))
        self.assertEqual(fold([2]), 2)
        self.assertEqual(fold([2, 2]), 2)


class Screening(unittest.TestCase):
    """Messages' own switch, "Screen unknown senders"."""

    def setUp(self) -> None:
        self.mod = load_imsg()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "com.apple.MobileSMS.plist"
        self.mod.MESSAGES_PREFS_PATH = str(self.path)

    def says(self, prefs) -> bool:
        fresh = self.path.with_suffix(".new")
        fresh.write_bytes(prefs if isinstance(prefs, bytes) else plistlib.dumps(prefs, fmt=plistlib.FMT_BINARY))
        fresh.replace(self.path)
        return self.mod.screens_unknown()

    def test_the_switch_is_read(self) -> None:
        self.assertIs(self.says({"FilterMessageRequests": True}), True)
        self.assertIs(self.says({"FilterMessageRequests": False}), False)

    def test_a_mac_nobody_changed_does_not_screen(self) -> None:
        self.assertIs(self.mod.screens_unknown(), False)                # no file at all
        self.assertIs(self.says({"EnableJunkFiltering": True, "IncomingMessageAlertSpamFiltration": True}), False)

    def test_the_older_name_counts_only_without_the_newer(self) -> None:
        self.assertIs(self.says({"IncomingMessageAlertFiltration": True}), True)
        self.assertIs(self.says({"IncomingMessageAlertFiltration": True, "FilterMessageRequests": False}), False)

    def test_what_cannot_be_read_hides_nobody(self) -> None:
        for prefs in (b"", b"not a plist", b"<plist><dict>", [], {"FilterMessageRequests": "yes"},
                      {"FilterMessageRequests": {"on": True}}):
            self.assertIs(self.says(prefs), False, prefs)

    def test_a_channel_that_stays_open_sees_the_switch_move(self) -> None:
        for on in (False, True, False):
            fresh = self.path.with_suffix(".new")                       # cfprefsd replaces the file whole
            fresh.write_bytes(plistlib.dumps({"FilterMessageRequests": on}))
            fresh.replace(self.path)
            self.assertIs(self.mod.screens_unknown(), on)
            self.assertIs(self.mod.screens_unknown(), on)               # and again from the cache


    def test_macos_is_asked_before_the_file_it_writes_later(self) -> None:
        live = {"on": True}
        self.mod._preferences = lambda: lambda: live["on"]
        self.assertIs(self.says({"FilterMessageRequests": False}), False)   # not this Mac's own file: never asked
        self.mod._OWN_MESSAGES_PREFS = self.mod.MESSAGES_PREFS_PATH
        self.assertIs(self.mod.screens_unknown(), True)
        live["on"] = False
        self.assertIs(self.says({"FilterMessageRequests": True}), False)
        live["on"] = None                                                   # it has no answer: the file
        self.assertIs(self.mod.screens_unknown(), True)
        self.mod._preferences = lambda: None
        self.assertIs(self.mod.screens_unknown(), True)


class UnknownForCodes(unittest.TestCase):
    """`recent --unknown-since`: what strangers just sent, for Blip to look for a security code in."""

    def ask(self, *flags, column=True):
        mod = load_imsg(False)
        mod.blocked_chat_predicate = lambda *_a, **_k: "c.chat_identifier <> '+15550100009'"
        mod.base_select = lambda _con: ("SELECT m.ROWID AS id FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID"
                                        " LEFT JOIN chat c ON c.ROWID = j.chat_id")
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.executescript("CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, style INTEGER"
                          + (", is_filtered INTEGER" if column else "") + ");"
                          "CREATE TABLE message (ROWID INTEGER PRIMARY KEY, date INTEGER, is_from_me INTEGER);"
                          "CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);")
        now = int((time.time() - mod.APPLE_EPOCH) * 1e9)
        for i, (chat, style, filtered, ago, mine) in enumerate([
                ("52013", 45, 1, 10, 0), ("+15550100001", 45, 0, 10, 0), ("+15550100002", 45, None, 10, 0), ("71998", 45, 2, 10, 0),
                ("chat900000000000000001", 43, 1, 10, 0), ("52013", 45, 1, 400, 0), ("52013", 45, 1, 10, 1), ("+15550100009", 45, 1, 10, 0)], 1):
            con.execute(f"INSERT INTO chat VALUES (?, ?, ?{', ?' if column else ''})", (i, chat, style) + ((filtered,) if column else ()))
            con.execute("INSERT INTO message VALUES (?, ?, ?)", (i, now - ago * 10**9, mine))
            con.execute("INSERT INTO chat_message_join VALUES (?, ?)", (i, i))
        got = []
        mod.render = lambda rows, *_a, **_k: got.extend(r[0] for r in rows)
        args = mod.build_parser().parse_args(["--hide-unknown", "--json", "recent", "40", *flags])
        mod.cmd_recent(con, args)
        return sorted(got)

    def test_only_what_a_stranger_just_sent_whatever_is_hidden(self) -> None:
        # not a contact, not spam, not a group, not older, not one's own, and not somebody blocked
        self.assertEqual(self.ask("--unknown-since", "300"), [1])

    def test_without_it_they_stay_hidden(self) -> None:
        self.assertEqual(self.ask(), [2, 4])

    def test_an_older_messages_has_nobody_to_look_at(self) -> None:
        self.assertEqual(self.ask("--unknown-since", "300", column=False), [])


class RenderFiltered(unittest.TestCase):
    def row(self, **over):
        base = {
            "ROWID": 1, "date": 0, "is_from_me": 0, "handle": "+15550100001",
            "chat_identifier": "+15550100001", "room_name": None, "service": "iMessage",
            "text": "hello", "is_read": 1, "date_edited": 0, "date_retracted": 0,
            "message_summary_info": None, "assoc_type": 0, "error": 0,
            "schedule_type": 0, "schedule_state": 0,
        }
        base.update(over)
        return base

    def rendered(self, screened=True, **over):
        mod = load_imsg(screened)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            mod.render([self.row(**over)], True, with_names=False)
        return json.loads(out.getvalue())[0]

    def test_only_unknown_and_spam_are_named(self) -> None:
        self.assertNotIn("filtered", self.rendered())
        self.assertNotIn("filtered", self.rendered(is_filtered=0))
        self.assertNotIn("filtered", self.rendered(is_filtered=None))
        self.assertNotIn("filtered", self.rendered(is_filtered="nope"))
        self.assertEqual(self.rendered(is_filtered=1)["filtered"], 1)
        self.assertEqual(self.rendered(is_filtered=2)["filtered"], 2)

    def test_an_unknown_sender_is_not_named_while_messages_does_not_screen(self) -> None:
        self.assertNotIn("filtered", self.rendered(screened=False, is_filtered=1))
        self.assertEqual(self.rendered(screened=False, is_filtered=2)["filtered"], 2)


class ChatsFolder(unittest.TestCase):
    """cmd_chats reports one folder for a cluster. Stubs keep the test off the
    pinning plist and the address book."""

    def run_chats(self, rows, *, column=True, screened=True):
        mod = load_imsg(screened)
        mod.pinned_chat_identifiers = lambda: []
        mod.dnd_list = lambda: set()
        mod.name_for = lambda _handle: None
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.row_factory = sqlite3.Row
        filtered = ", is_filtered INTEGER" if column else ""
        con.executescript(f"""
            CREATE TABLE chat (
              ROWID INTEGER PRIMARY KEY,
              chat_identifier TEXT,
              guid TEXT,
              display_name TEXT,
              room_name TEXT,
              style INTEGER,
              group_id TEXT,
              service_name TEXT
              {filtered}
            );
            CREATE TABLE message (
              ROWID INTEGER PRIMARY KEY,
              text TEXT,
              attributedBody BLOB,
              is_from_me INTEGER,
              handle_id INTEGER,
              balloon_bundle_id TEXT,
              payload_data BLOB,
              date INTEGER,
              item_type INTEGER,
              is_read INTEGER
            );
            CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
            CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
            CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
            CREATE TABLE chat_recoverable_message_join (message_id INTEGER);
            CREATE TABLE attachment (
              ROWID INTEGER PRIMARY KEY,
              mime_type TEXT,
              transfer_name TEXT,
              is_sticker INTEGER
            );
            CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
        """)
        for i, row in enumerate(rows, start=1):
            if column:
                con.execute(
                    "INSERT INTO chat (ROWID, chat_identifier, guid, display_name, room_name, style, group_id, service_name, is_filtered)"
                    " VALUES (?, ?, ?, '', '', ?, ?, 'iMessage', ?)",
                    (i, row["id"], "any;+;" + row["id"], row.get("style", 45), row.get("group"), row.get("filtered")),
                )
            else:
                con.execute(
                    "INSERT INTO chat (ROWID, chat_identifier, guid, display_name, room_name, style, group_id, service_name)"
                    " VALUES (?, ?, ?, '', '', ?, ?, 'iMessage')",
                    (i, row["id"], "any;+;" + row["id"], row.get("style", 45), row.get("group")),
                )
            con.execute(
                "INSERT INTO message (ROWID, text, is_from_me, date, item_type, is_read) VALUES (?, 'hi', 0, ?, 0, 1)",
                (i, row.get("date", 100)),
            )
            con.execute("INSERT INTO chat_message_join (chat_id, message_id) VALUES (?, ?)", (i, i))
        args = SimpleNamespace(n=50, json=True, no_names=True, hide_spam=False, hide_unknown=False, include_blocked=True)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            mod.cmd_chats(con, args)
        return {item["id"]: item for item in json.loads(out.getvalue())}

    def test_a_mixed_cluster_is_messages_and_spam_needs_every_row(self) -> None:
        got = self.run_chats([
            {"id": "+15550100001", "group": "G1", "filtered": 0, "date": 300},
            {"id": "pat@example.com", "group": "G1", "filtered": 2, "date": 100},
            {"id": "+15550100002", "group": "G2", "filtered": 2, "date": 300},
            {"id": "spam@example.com", "group": "G2", "filtered": 2, "date": 100},
            {"id": "+15550100003", "filtered": 1, "date": 200},
            {"id": "+15550100004", "filtered": 0, "date": 200},
        ])
        self.assertNotIn("filtered", got["+15550100001"])
        self.assertEqual(got["+15550100001"]["aliases"], ["pat@example.com"])
        self.assertNotIn("pat@example.com", got)
        self.assertEqual(got["+15550100002"]["filtered"], 2)
        self.assertEqual(got["+15550100002"]["aliases"], ["spam@example.com"])
        self.assertEqual(got["+15550100003"]["filtered"], 1)
        self.assertNotIn("filtered", got["+15550100004"])

    def test_without_screening_an_unknown_sender_is_in_messages(self) -> None:
        got = self.run_chats([
            {"id": "+15550100003", "filtered": 1, "date": 200},
            {"id": "+15550100002", "group": "G2", "filtered": 2, "date": 300},
            {"id": "pat@example.com", "group": "G2", "filtered": 1, "date": 100},
            {"id": "spam@example.com", "filtered": 2, "date": 100},
        ], screened=False)
        self.assertNotIn("filtered", got["+15550100003"])
        self.assertNotIn("filtered", got["+15550100002"])
        self.assertEqual(got["spam@example.com"]["filtered"], 2)

    def test_an_older_schema_omits_the_field(self) -> None:
        got = self.run_chats([{"id": "+15550100004", "date": 200}], column=False)
        self.assertNotIn("filtered", got["+15550100004"])


if __name__ == "__main__":
    unittest.main()
