#!/usr/bin/env python3
"""`imsg groups` says who wrote in a group last, newest first.

Messages draws the last writer as the largest circle of a group's avatar. Only
writing counts: a tapback, a join or a rename, and the owner's own messages, do
not change who is largest.
"""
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
from types import SimpleNamespace

IMSG = Path(__file__).with_name("imsg")


def load_imsg():
    loader = SourceFileLoader("blip_imsg_speakers", str(IMSG))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    sys.modules[loader.name] = mod
    loader.exec_module(mod)
    return mod


class Speakers(unittest.TestCase):
    def setUp(self) -> None:
        self.mod = load_imsg()
        self.con = sqlite3.connect(":memory:")
        self.addCleanup(self.con.close)
        self.con.row_factory = sqlite3.Row
        self.con.executescript("""
            CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, guid TEXT, display_name TEXT, style INTEGER);
            CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
            CREATE TABLE message (ROWID INTEGER PRIMARY KEY, date INTEGER, handle_id INTEGER, is_from_me INTEGER,
                                  item_type INTEGER, associated_message_type INTEGER, group_title TEXT);
            CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER);
            CREATE INDEX cmj_date ON chat_message_join (chat_id, message_date, message_id);
            CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
            INSERT INTO chat VALUES (1, 'chat100', 'any;+;chat100', 'Test group', 43);
        """)
        for n in range(1, 11):
            self.con.execute("INSERT INTO handle VALUES (?, ?)", (n, f"person{n}@example.com"))
            self.con.execute("INSERT INTO chat_handle_join VALUES (1, ?)", (n,))
        self.date = 0

    def say(self, who: int, *, mine=0, item=0, assoc=0) -> None:
        self.date += 1
        row = self.con.execute("INSERT INTO message (date, handle_id, is_from_me, item_type, associated_message_type) "
                               "VALUES (?, ?, ?, ?, ?)", (self.date, who, mine, item, assoc)).lastrowid
        self.con.execute("INSERT INTO chat_message_join VALUES (1, ?, ?)", (row, self.date))

    def speakers(self) -> list:
        return [h[len("person"):-len("@example.com")] for h in self.mod.group_speakers(self.con, 1)]

    def test_newest_first_and_once_each(self) -> None:
        for who in (3, 1, 2, 1):
            self.say(who)
        self.assertEqual(self.speakers(), ["1", "2", "3"])

    def test_only_writing_counts(self) -> None:
        self.say(1)
        self.say(2)
        self.say(3, assoc=2001)  # a tapback
        self.say(4, item=1)      # a join
        self.say(5, mine=1)      # the owner's own
        self.assertEqual(self.speakers(), ["2", "1"])

    def test_no_more_people_than_an_avatar_shows(self) -> None:
        for who in range(1, 11):
            self.say(who)
        self.assertEqual(self.speakers(), ["10", "9", "8", "7", "6", "5", "4"])

    def test_a_quiet_group_and_a_strange_schema_say_nothing(self) -> None:
        self.assertEqual(self.speakers(), [])
        self.con.executescript("DROP TABLE chat_message_join; "
                               "CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);")
        self.assertEqual(self.speakers(), [])

    def test_the_walk_uses_the_date_index(self) -> None:
        seen = []
        self.con.set_trace_callback(seen.append)
        self.speakers()
        self.con.set_trace_callback(None)
        plan = " ".join(row["detail"] for row in self.con.execute("EXPLAIN QUERY PLAN " + seen[0]))
        self.assertIn("cmj_date", plan)
        self.assertNotIn("TEMP B-TREE", plan)

    def test_groups_reports_them_beside_the_members(self) -> None:
        for who in (2, 7):
            self.say(who)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.mod.cmd_groups(self.con, SimpleNamespace(n=10, json=True, no_names=True))
        (group,) = json.loads(out.getvalue())
        self.assertEqual(group["speakers"], ["person7@example.com", "person2@example.com"])
        self.assertEqual(len(group["participants"]), 10)


if __name__ == "__main__":
    unittest.main()
