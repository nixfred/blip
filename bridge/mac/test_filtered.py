#!/usr/bin/env python3
"""chat.is_filtered: 0 inbox, 1 unknown senders, 2 Spam.

The iPhone badge ignores 1 and 2. Blip counted them until --hide-spam /
--hide-unknown. The predicate is the whole feature; the queries AND it in.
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
import sqlite3

IMSG = Path(__file__).with_name("imsg")


def load_imsg():
    loader = SourceFileLoader("blip_imsg_filtered", str(IMSG))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    sys.modules[loader.name] = mod
    loader.exec_module(mod)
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


if __name__ == "__main__":
    unittest.main()
