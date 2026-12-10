#!/usr/bin/env python3
"""Apple Blocked Contacts (com.apple.cmfsyncagent.plist) + chat.is_blackholed.

Conversations with blocked 1:1 senders stay in chat.db; Blip hides them by
default across chats, recent, read-state, search, and thread unless
--include-blocked / IMSG_INCLUDE_BLOCKED=1 is set. Group chats (style=43) are
not hidden by an individual block.
"""
from __future__ import annotations

import io
import json
import os
import plistlib
import sqlite3
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from types import SimpleNamespace

IMSG = Path(__file__).with_name("imsg")


def load_imsg():
    sys.path.insert(0, str(IMSG.parent))
    loader = SourceFileLoader("blip_imsg_blocked", str(IMSG))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    sys.modules[loader.name] = mod
    loader.exec_module(mod)
    return mod


def make_cmf_plist(phones: list[str] = (), emails: list[str] = ()) -> dict:
    items = []
    for p in phones:
        items.append({
            "__kCMFItemTypeKey": 0,
            "__kCMFItemVersionKey": 1,
            "__kCMFItemPhoneNumberCountryCodeKey": "us",
            "__kCMFItemPhoneNumberUnformattedKey": p,
        })
    for e in emails:
        items.append({
            "__kCMFItemTypeKey": 1,
            "__kCMFItemVersionKey": 1,
            "__kCMFItemEmailUnformattedKey": e,
        })
    return {
        "__kCMFBlockListStoreTopLevelKey": {
            "__kCMFBlockListStoreVersionKey": 1,
            "__kCMFBlockListStoreTypeKey": "__kCMFBlockListStoreTypeValue",
            "__kCMFBlockListStoreRevisionKey": 1,
            "__kCMFBlockListStoreArrayKey": items,
        }
    }


def make_db() -> sqlite3.Connection:
    con = sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    con.executescript("""
        CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
        CREATE TABLE chat (
            ROWID INTEGER PRIMARY KEY,
            guid TEXT,
            style INTEGER,
            chat_identifier TEXT,
            service_name TEXT,
            display_name TEXT,
            room_name TEXT,
            group_id TEXT,
            original_group_id TEXT,
            properties BLOB,
            is_filtered INTEGER DEFAULT 0,
            is_blackholed INTEGER DEFAULT 0
        );
        CREATE TABLE message (
            ROWID INTEGER PRIMARY KEY,
            guid TEXT,
            text TEXT,
            attributedBody BLOB,
            handle_id INTEGER,
            date INTEGER,
            date_read INTEGER DEFAULT 0,
            date_delivered INTEGER DEFAULT 0,
            is_delivered INTEGER DEFAULT 0,
            is_sent INTEGER DEFAULT 0,
            cache_has_attachments INTEGER DEFAULT 0,
            is_audio_message INTEGER DEFAULT 0,
            is_from_me INTEGER DEFAULT 0,
            is_read INTEGER DEFAULT 0,
            item_type INTEGER DEFAULT 0,
            service TEXT DEFAULT 'iMessage',
            error INTEGER DEFAULT 0,
            associated_message_type INTEGER DEFAULT 0,
            associated_message_guid TEXT,
            reply_to_guid TEXT,
            schedule_type INTEGER DEFAULT 0,
            schedule_state INTEGER DEFAULT 0,
            balloon_bundle_id TEXT,
            payload_data BLOB,
            expressive_send_style_id TEXT,
            date_edited INTEGER DEFAULT 0,
            date_retracted INTEGER DEFAULT 0,
            message_summary_info BLOB,
            thread_originator_guid TEXT,
            thread_originator_part TEXT
        );
        CREATE TABLE chat_message_join (
            chat_id INTEGER,
            message_id INTEGER,
            message_date INTEGER
        );
        CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
        CREATE TABLE chat_recoverable_message_join (chat_id INTEGER, message_id INTEGER);
        CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, transfer_name TEXT, mime_type TEXT, uti TEXT, is_sticker INTEGER DEFAULT 0, total_bytes INTEGER DEFAULT 0);
        CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
    """)
    # 1: clean DM (+15551112222)
    # 2: blocked phone DM (5551234567 — matches +15551234567 in CMF)
    # 3: blocked filtered DM (+15551234567(filtered))
    # 4 & 5: merged DM cluster (phone +15559990000 + email alias@example.com sharing group_id 'g-dm')
    # 6: blackholed DM (+15553334444, is_blackholed=1)
    # 7: group chat (style=43, contains blocked participant, must stay visible!)
    # 8: blocked email DM (Spam@Example.com)
    handles = [
        (1, "+15551112222", "iMessage"),
        (2, "5551234567", "SMS"),
        (3, "+15551234567", "SMS"),
        (4, "+15559990000", "iMessage"),
        (5, "alias@example.com", "iMessage"),
        (6, "+15553334444", "SMS"),
        (7, "Spam@Example.com", "iMessage"),
    ]
    con.executemany("INSERT INTO handle VALUES (?, ?, ?)", handles)
    chats = [
        (1, "iMessage;-;+15551112222", 45, "+15551112222", "iMessage", "", "", "dm-1", None, None, 0, 0),
        (2, "SMS;-;5551234567", 45, "5551234567", "SMS", "", "", "dm-2", None, None, 0, 0),
        (3, "SMS;-;+15551234567(filtered)", 45, "+15551234567(filtered)", "SMS", "", "", "dm-3", None, None, 1, 0),
        (4, "iMessage;-;+15559990000", 45, "+15559990000", "iMessage", "", "", "g-dm", None, None, 0, 0),
        (5, "iMessage;-;alias@example.com", 45, "alias@example.com", "iMessage", "", "", "g-dm", None, None, 0, 0),
        (6, "SMS;-;+15553334444", 45, "+15553334444", "SMS", "", "", "dm-6", None, None, 0, 1),
        (7, "iMessage;+;chat1001", 43, "chat1001", "iMessage", "Squad", "chat1001", "g-squad", None, None, 0, 0),
        (8, "iMessage;-;Spam@Example.com", 45, "Spam@Example.com", "iMessage", "", "", "dm-8", None, None, 0, 0),
    ]
    con.executemany("INSERT INTO chat VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", chats)
    con.executemany("INSERT INTO chat_handle_join VALUES (?, ?)", [(7, 1), (7, 3)])
    base_d = 750_000_000_000_000_000
    msgs = [
        (1, "m1", "needle clean", 1, base_d + 1, 1),
        (2, "m2", "needle blocked10", 2, base_d + 2, 2),
        (3, "m3", "needle blockedfilt", 3, base_d + 3, 3),
        (4, "m4", "needle cluster_phone", 4, base_d + 4, 4),
        (5, "m5", "needle cluster_email", 5, base_d + 5, 5),
        (6, "m6", "needle blackholed", 6, base_d + 6, 6),
        (7, "m7", "needle group", 3, base_d + 7, 7),
        (8, "m8", "needle blocked_email", 7, base_d + 8, 8),
    ]
    for mid, guid, text, hid, d, cid in msgs:
        con.execute(
            "INSERT INTO message (ROWID, guid, text, handle_id, date, is_from_me, is_read, item_type) "
            "VALUES (?, ?, ?, ?, ?, 0, 0, 0)",
            (mid, guid, text, hid, d),
        )
        con.execute("INSERT INTO chat_message_join VALUES (?, ?, ?)", (cid, mid, d))
    return con


class NormalizeAndParse(unittest.TestCase):
    def setUp(self) -> None:
        self.mod = load_imsg()

    def test_normalize_block_id(self) -> None:
        n = self.mod.normalize_block_id
        self.assertEqual(n("+15551234567"), "+15551234567")
        self.assertEqual(n("5551234567"), "+15551234567")
        self.assertEqual(n("1 (555) 123-4567"), "+15551234567")
        self.assertEqual(n("+15551234567(filtered)"), "+15551234567")
        self.assertEqual(n("Spam@Example.COM "), "spam@example.com")
        self.assertEqual(n("22000"), "22000")
        self.assertEqual(n("+44 20 7946 0958"), "+442079460958")
        self.assertEqual(n(""), "")

    def test_blocked_ids_parser(self) -> None:
        ids = self.mod.blocked_ids(make_cmf_plist(["+15551234567", "22000"], ["Spam@Example.com"]))
        self.assertEqual(ids, {"+15551234567", "22000", "spam@example.com"})
        self.assertEqual(self.mod.blocked_ids({}), set())
        self.assertIsNone(self.mod.blocked_ids("not-a-dict"))
        self.assertIsNone(self.mod.blocked_ids({"__kCMFBlockListStoreTopLevelKey": "bad"}))
        self.assertIsNone(self.mod.blocked_ids({"__kCMFBlockListStoreTopLevelKey": {"__kCMFBlockListStoreArrayKey": "bad"}}))


class BlockedQueries(unittest.TestCase):
    def setUp(self) -> None:
        self.mod = load_imsg()
        self.mod._CHAT_COLS = None
        self.mod._BASE_SELECT_CACHE = None
        self.mod._CMF_BLOCK_CACHE.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.plist_path = Path(self.tmp.name) / "com.apple.cmfsyncagent.plist"
        with open(self.plist_path, "wb") as fh:
            plistlib.dump(make_cmf_plist(
                phones=["+15551234567", "+15559990000"],
                emails=["spam@example.com"],
            ), fh)
        self.orig_paths = self.mod.CMF_BLOCKLIST_PATHS
        self.mod.CMF_BLOCKLIST_PATHS = (str(self.plist_path),)
        self.con = make_db()

    def tearDown(self) -> None:
        self.mod.CMF_BLOCKLIST_PATHS = self.orig_paths
        self.mod._CMF_BLOCK_CACHE.clear()
        self.con.close()
        self.tmp.cleanup()

    def _run_json(self, fn, **kwargs):
        args = SimpleNamespace(
            json=True, chrono=False, no_names=True, rich=False,
            hide_spam=False, hide_unknown=False, include_blocked=False,
            n=50, chat="", handle="", query="needle", stdin=False,
        )
        for k, v in kwargs.items():
            setattr(args, k, v)
        buf = io.StringIO()
        with redirect_stdout(buf):
            fn(self.con, args)
        return json.loads(buf.getvalue())

    def test_recent_hides_blocked_and_blackholed_keeps_clean_and_group(self) -> None:
        rows = self._run_json(self.mod.cmd_recent)
        chats = {r["chat"] for r in rows}
        self.assertEqual(chats, {"+15551112222", "chat1001"})

    def test_chats_hides_blocked_and_blackholed_keeps_clean_and_group(self) -> None:
        rows = self._run_json(self.mod.cmd_chats)
        ids = {r["id"] for r in rows}
        self.assertEqual(ids, {"+15551112222", "chat1001"})

    def test_read_state_hides_blocked_and_blackholed(self) -> None:
        out = self._run_json(self.mod.cmd_read_state)
        rows = out["chats"] if isinstance(out, dict) else out
        ids = {r["chat"] for r in rows}
        self.assertEqual(ids, {"+15551112222", "chat1001"})

    def test_search_hides_blocked_and_blackholed(self) -> None:
        rows = self._run_json(self.mod.cmd_search, query="needle")
        chats = {r["chat"] for r in rows}
        self.assertEqual(chats, {"+15551112222", "chat1001"})

    def test_thread_hides_blocked_alias_cluster(self) -> None:
        # alias@example.com is in the same DM cluster as blocked +15559990000
        rows = self._run_json(self.mod.cmd_thread, chat="alias@example.com")
        self.assertEqual(rows, [])
        # Group stays readable even when a participant is blocked
        g_rows = self._run_json(self.mod.cmd_thread, chat="chat1001")
        self.assertEqual(len(g_rows), 1)

    def test_include_blocked_restores_all(self) -> None:
        rows = self._run_json(self.mod.cmd_recent, include_blocked=True)
        chats = {r["chat"] for r in rows}
        self.assertIn("5551234567", chats)
        self.assertIn("+15553334444", chats)
        self.assertIn("alias@example.com", chats)
        self.assertIn("Spam@Example.com", chats)

    def test_stat_cache_picks_up_new_block(self) -> None:
        self.assertEqual({r["chat"] for r in self._run_json(self.mod.cmd_recent)}, {"+15551112222", "chat1001"})
        # Update plist on disk to also block +15551112222 while unblocking spam@example.com
        with open(self.plist_path, "wb") as fh:
            plistlib.dump(make_cmf_plist(phones=["+15551234567", "+15559990000", "+15551112222"]), fh)
        os.utime(self.plist_path, (os.stat(self.plist_path).st_atime + 2, os.stat(self.plist_path).st_mtime + 2))
        self.assertEqual({r["chat"] for r in self._run_json(self.mod.cmd_recent)}, {"chat1001", "Spam@Example.com"})


def load_imsg_read():
    sys.path.insert(0, str(IMSG.parent))
    loader = SourceFileLoader("blip_imsg_read_blocked", str(IMSG.with_name("imsg-read")))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    sys.modules[loader.name] = mod
    loader.exec_module(mod)
    return mod


class ImsgReadBlockAction(unittest.TestCase):
    def setUp(self) -> None:
        self.read = load_imsg_read()

    def test_refuses_group_id(self) -> None:
        from unittest.mock import patch
        buf = io.StringIO()
        with patch.object(self.read, "select_chat") as sel, \
             patch("sys.stderr", buf):
            with self.assertRaises(SystemExit) as cm:
                self.read.block_action("chat123456")
        self.assertEqual(cm.exception.code, 64)
        self.assertIn("group", buf.getvalue())
        sel.assert_not_called()

    def test_idempotent_when_already_blocked(self) -> None:
        from unittest.mock import patch
        out = io.StringIO()
        with patch.object(self.read, "chat_blocked", return_value=True), \
             patch.object(self.read, "select_chat") as sel, \
             redirect_stdout(out):
            self.read.block_action("+15551234567")
        self.assertEqual(out.getvalue().strip(), "blocked")
        sel.assert_not_called()

    def test_fails_closed_when_cmf_unreadable(self) -> None:
        from unittest.mock import patch
        err = io.StringIO()
        with patch.object(self.read, "chat_blocked", return_value=None), \
             patch.object(self.read, "select_chat") as sel, \
             patch("sys.stderr", err):
            with self.assertRaises(SystemExit) as cm:
                self.read.block_action("+15551234567")
        self.assertEqual(cm.exception.code, 75)
        self.assertIn("cannot be read", err.getvalue())
        sel.assert_not_called()

    def test_clicks_block_confirms_sheet_verifies_and_restores_focus(self) -> None:
        from unittest.mock import patch
        out = io.StringIO()
        states = iter([False, False, True])
        with patch.object(self.read, "chat_blocked", side_effect=lambda _h: next(states)), \
             patch.object(self.read, "frontmost", return_value="Terminal"), \
             patch.object(self.read, "select_chat", return_value="") as sel, \
             patch.object(self.read, "click", return_value=(True, "")) as clk, \
             patch.object(self.read, "confirm_block_sheet", return_value=(True, "")) as conf, \
             patch.object(self.read, "restore_front") as restore, \
             patch.object(self.read.time, "sleep"), \
             redirect_stdout(out):
            self.read.block_action("+15551234567")
        self.assertEqual(out.getvalue().strip(), "blocked")
        sel.assert_called_once_with("+15551234567")
        clk.assert_called_once_with("Block Person…")
        conf.assert_called_once()
        restore.assert_called_once_with("Terminal")

    def test_cmf_block_list_now_parses_defaults_export(self) -> None:
        from subprocess import CompletedProcess
        from unittest.mock import patch
        blob = plistlib.dumps(make_cmf_plist(phones=["5551234567"], emails=["Spam@Example.com"]))
        with patch.object(self.read.subprocess, "run", return_value=CompletedProcess([], 0, stdout=blob)):
            got = self.read.cmf_block_list_now(self.read.imsg_module())
        self.assertEqual(got, {"+15551234567", "spam@example.com"})

    def test_confirm_block_sheet_requires_pressed(self) -> None:
        from subprocess import CompletedProcess
        from unittest.mock import patch
        with patch.object(self.read, "messages_pid", return_value=1234), \
             patch.object(self.read.subprocess, "run", return_value=CompletedProcess([], 0, stdout=b"pressed\n")):
            ok, err = self.read.confirm_block_sheet(tries=1, pause=0)
        self.assertTrue(ok)
        self.assertEqual(err, "")

    def test_international_10_digit_e164_not_rewritten_to_us(self) -> None:
        # Norway/Denmark/Singapore 10-digit E.164 (+47...) must keep its country code
        imsg = self.read.imsg_module()
        self.assertEqual(imsg.normalize_block_id("+4712345678"), "+4712345678")
        self.assertEqual(imsg.normalize_block_id("5551234567"), "+15551234567")

    def test_empty_ordered_pins_never_falls_through_to_flatten(self) -> None:
        from unittest.mock import patch
        imsg = self.read.imsg_module()
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "pins.plist"
            # Empty pD.pP with leftover pZ alias: unpinning the last pin must return []
            p.write_bytes(plistlib.dumps({"pD": {"pP": [], "pZ": {"old": {"o": "ghost"}}}}))
            with patch.object(imsg, "PINNING_PLIST_PATHS", [str(p)]):
                self.assertEqual(imsg._pinned_chat_identifiers_uncached(), [])
            with patch.object(self.read, "imsg_module", return_value=imsg), \
                 patch.object(imsg, "PINNING_PLIST_PATHS", [str(p)]):
                self.assertEqual(self.read.pin_list(), [])


if __name__ == "__main__":
    unittest.main()
