#!/usr/bin/env python3
"""Regression: a Send Later message is written to chat.db the moment it is
scheduled, dated at the FUTURE send time (schedule_type 2, schedule_state 2 while
waiting, 3 once sent; macOS 27, 2026-09-16). Unflagged it showed as already sent,
became its conversation's newest message, and would have set a read mark a day
ahead, hiding every reply until then."""
from __future__ import annotations

import contextlib
import io
import json
import sqlite3
import sys
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path

IMSG = Path(__file__).with_name("imsg")


def load_imsg():
    loader = SourceFileLoader("blip_imsg_sched", str(IMSG))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    sys.modules[loader.name] = mod
    loader.exec_module(mod)
    return mod


class Scheduled(unittest.TestCase):
    def setUp(self) -> None:
        self.imsg = load_imsg()

    def test_only_a_waiting_send_later_is_pending(self) -> None:
        pending = self.imsg._is_pending_schedule
        self.assertTrue(pending(2, 2))
        self.assertFalse(pending(2, 3))      # already sent
        self.assertFalse(pending(0, 0))      # an ordinary message

    def test_sql_predicate_follows_the_schema(self) -> None:
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.row_factory = sqlite3.Row
        self.imsg._COLS = None
        con.execute("CREATE TABLE message (ROWID INTEGER PRIMARY KEY, date INTEGER)")
        self.assertEqual(self.imsg.pending_schedule_sql(con), "(0 = 1)")
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.row_factory = sqlite3.Row
        self.imsg._COLS = None
        con.execute("CREATE TABLE message (ROWID INTEGER PRIMARY KEY, schedule_type INTEGER, schedule_state INTEGER)")
        con.execute("INSERT INTO message VALUES (1, 2, 2), (2, 2, 3), (3, 0, 0)")
        sql = self.imsg.pending_schedule_sql(con)
        rows = [r[0] for r in con.execute(f"SELECT ROWID FROM message m WHERE {sql}")]
        self.assertEqual(rows, [1])

    def test_our_message_that_apple_has_not_answered_is_sending(self) -> None:
        """Written down is not sent: `is_sent` comes a moment later, or an error does."""
        def flags(columns="is_sent, error, schedule_type, schedule_state", room=None, **row):
            con = sqlite3.connect(":memory:")
            self.addCleanup(con.close)
            con.row_factory = sqlite3.Row
            con.executescript(f"""
                CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid, date INTEGER, is_from_me, handle_id, text, attributedBody, service,
                  date_read, is_delivered, is_read, associated_message_type, associated_message_guid, thread_originator_guid,
                  thread_originator_part, expressive_send_style_id, is_audio_message, balloon_bundle_id, payload_data, item_type
                  {"".join(", " + c for c in dict.fromkeys(["error", *columns.split(", ")]))});
                CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id);
                CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier, room_name);
                CREATE TABLE chat_message_join (chat_id, message_id);
                INSERT INTO chat VALUES (1, '+15550100001', NULL);
                INSERT INTO chat_message_join VALUES (1, 1);
            """)
            row = {"guid": "M-1", "date": 800_000_000 * 10**9, "text": "on my way", "service": "iMessage", "is_from_me": 1, **row}
            con.execute("UPDATE chat SET room_name = ?", (room,))
            con.execute(f"INSERT INTO message ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})", tuple(row.values()))
            for cache in ("_COLS", "_CHAT_COLS", "_BASE_SELECT_CACHE"):
                setattr(self.imsg, cache, None)
            self.imsg.MESSAGE_SRC = "message"
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.imsg.render(con.execute(self.imsg.base_select(con)).fetchall(), True, with_names=False, con=con)
            shown = json.loads(out.getvalue())[0]
            return [f for f in ("sending", "scheduled", "undelivered", "as_text", "delivered") if f in shown]

        self.assertEqual(flags(is_sent=0, error=0), ["sending"])
        self.assertEqual(flags(is_sent=1, error=0, is_delivered=1), [])
        self.assertEqual(flags(is_sent=0, error=22), [])                       # refused
        self.assertEqual(flags(is_sent=0, error=0, is_from_me=0), [])          # theirs
        self.assertEqual(flags(is_sent=0, error=0, schedule_type=2, schedule_state=2), ["scheduled"])
        self.assertEqual(flags("error", error=0, is_delivered=1), [])          # a database without the column

        # gone, and their phone does not have it yet (`undelivered`, in test_as_text.py)
        self.assertEqual(flags(is_sent=1, error=0), ["undelivered"])
        self.assertEqual(flags(is_sent=1, error=0, schedule_type=2, schedule_state=2), ["scheduled"])
        self.assertEqual(flags(room="chat900001", is_sent=1, error=0), [])     # a group never says

        # Messages made a text of it, and then the message it was arrived after all
        text = {"columns": "is_sent, error, was_downgraded, date_delivered", "service": "SMS", "error": 0, "was_downgraded": 1}
        self.assertEqual(flags(**text, is_sent=1), ["as_text"])
        self.assertEqual(flags(**text, is_sent=0), ["sending", "as_text"])
        self.assertEqual(flags(**text, is_sent=1, date_delivered=5), ["as_text", "delivered"])
        self.assertEqual(flags(**text, is_sent=1, is_from_me=0), [])


if __name__ == "__main__":
    unittest.main()
