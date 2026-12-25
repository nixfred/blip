#!/usr/bin/env python3
"""imsg-unsend on a synthetic chat.db. Messages is a function the test hands in."""
from __future__ import annotations

import io
import plistlib
import sqlite3
import unittest
from contextlib import redirect_stderr, redirect_stdout
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path

HERE = Path(__file__).parent


def load(name: str):
    loader = SourceFileLoader("unsend_" + name.replace("-", "_"), str(HERE / name))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    loader.exec_module(mod)
    return mod


tool = load("imsg-unsend")
imsg_mod = load("imsg")
rx = tool.rx

SCHEMA = """
CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, style INT, group_id TEXT);
CREATE TABLE message (
  ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, attributedBody BLOB, is_from_me INT, date INT,
  item_type INT DEFAULT 0, associated_message_type INT DEFAULT 0, balloon_bundle_id TEXT,
  payload_data BLOB, cache_has_attachments INT DEFAULT 0,
  date_edited INT DEFAULT 0, date_retracted INT DEFAULT 0, message_summary_info BLOB);
CREATE TABLE chat_message_join (chat_id INT, message_id INT);
CREATE TABLE chat_recoverable_message_join (chat_id INT, message_id INT);
"""
NOW = 1_700_000_000.0
NS = 10**9


def apple(age_s: float) -> int:
    return int((NOW - age_s - rx.APPLE_EPOCH) * NS)


UNSENT = plistlib.dumps({"rp": [0]}, fmt=plistlib.FMT_BINARY)


class Db:
    def __init__(self, case: unittest.TestCase):
        self.con = sqlite3.connect(":memory:")
        case.addCleanup(self.con.close)
        self.con.row_factory = sqlite3.Row
        self.con.executescript(SCHEMA)
        self.con.execute("INSERT INTO chat VALUES (1, '+15551234567', 45, NULL)")
        self.con.execute("INSERT INTO chat VALUES (2, 'any;+;chat111', 43, 'gid')")
        self.con.execute("INSERT INTO chat VALUES (3, '+15550001111', 45, NULL)")
        self.n = 0

    def msg(self, guid, text="hello", me=1, age=10, chat=1, **extra):
        self.n += 1
        cols = {"ROWID": self.n, "guid": guid, "text": text, "is_from_me": me, "date": apple(age), **extra}
        self.con.execute(
            f"INSERT INTO message ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", tuple(cols.values()))
        self.con.execute("INSERT INTO chat_message_join VALUES (?, ?)", (chat, self.n))
        return guid

    def withdraw(self, guid):
        self.con.execute("UPDATE message SET date_edited = ?, message_summary_info = ? WHERE guid = ?",
                         (apple(1), UNSENT, guid))


imsg = type("I", (), {
    "message_text": staticmethod(lambda r: r["text"] or ""),
    "chat_cluster_ids": staticmethod(lambda con, chat: [chat]),
    "_edit_flags": staticmethod(imsg_mod._edit_flags),
    "_unsent": staticmethod(imsg_mod._unsent),
})()


class UI:
    def __init__(self, fail=""):
        self.fail = fail
        self.restored = False
        self.selected = None
        self.on = True

    def selection_ids(self, chat):
        return [chat]

    def selection_is(self, ids):
        return self.on and ids == [self.selected]

    def ensure_messages(self):
        return self.fail

    def accessibility(self):
        return ""

    def select_chat(self, chat):
        self.selected = chat
        return ""

    def frontmost(self):
        return "Terminal"

    def restore_front(self, prev):
        self.restored = prev == "Terminal"


class Decide(unittest.TestCase):
    def refused(self, db, guid, code, handles=()):
        with self.assertRaises(rx.Stop) as caught:
            tool.prepare(db.con, imsg, guid, list(handles), NOW)
        self.assertEqual(caught.exception.result["code"], code)
        self.assertNotIn("hello", caught.exception.why)

    def test_a_young_message_of_yours_is_eligible(self):
        db = Db(self)
        db.msg("MINE")
        got = tool.prepare(db.con, imsg, "MINE", [], NOW)
        self.assertEqual(got["would"], "unsend")
        self.assertEqual(got["sent_guid"], "MINE")
        self.assertGreater(got["remaining"], 0)

    def test_the_window_is_closed_at_two_minutes(self):
        db = Db(self)
        db.msg("OLD", age=tool.WINDOW_S)
        db.msg("OLDER", age=tool.WINDOW_S + 30)
        self.refused(db, "OLD", "too-old")
        self.refused(db, "OLDER", "too-old")

    def test_one_second_inside_the_window_is_still_eligible(self):
        db = Db(self)
        db.msg("YOUNG", age=tool.WINDOW_S - 1)
        self.assertEqual(tool.prepare(db.con, imsg, "YOUNG", [], NOW)["would"], "unsend")

    def test_someone_elses_message_is_refused(self):
        db = Db(self)
        db.msg("THEIRS", me=0)
        self.refused(db, "THEIRS", "not-mine")

    def test_an_unsent_row_is_left_alone(self):
        db = Db(self)
        db.msg("GONE")
        db.withdraw("GONE")
        got = tool.prepare(db.con, imsg, "GONE", [], NOW)
        self.assertEqual(got["would"], "unchanged")
        self.assertNotIn("target", got)

    def test_a_group_is_as_good_as_a_direct_message(self):
        db = Db(self)
        db.msg("GROUP", chat=2)
        self.assertEqual(tool.prepare(db.con, imsg, "GROUP", [], NOW)["would"], "unsend")

    def test_a_link_is_refused(self):
        db = Db(self)
        db.msg("LINK", text="see https://example.com")
        self.refused(db, "LINK", "unsupported")

    def test_a_missing_guid_is_refused(self):
        self.refused(Db(self), "NOPE", "no-such-message")

    def test_a_bad_guid_never_opens_the_database(self):
        with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()):
            code = tool.main(["--guid", "has a space"])
        self.assertEqual(code, rx.EX_USAGE)
        self.assertNotIn("hello", out.getvalue())


class Act(unittest.TestCase):
    def run_unsend(self, db, guid, press, handles=(), on=True):
        prepared = tool.prepare(db.con, imsg, guid, list(handles), NOW)
        ui = UI()
        ui.on = on
        calls = []

        def perform(target, action, deadline=None):
            calls.append((action, target["text"], target["from_me"], deadline))
            press(db, target)
            return {"ok": True}

        clock = {"t": 0.0}

        def monotonic():
            return clock["t"]

        def sleep(seconds):
            clock["t"] += seconds

        result = tool.commit(db.con, imsg, prepared, ui, perform=perform, consent=lambda: "",
                             sleep=sleep, monotonic=monotonic)
        return result, calls, ui

    def test_a_confirmed_row_is_the_only_success(self):
        db = Db(self)
        db.msg("MINE", text="hello")

        def press(db, target):
            db.withdraw("MINE")

        result, calls, ui = self.run_unsend(db, "MINE", press)
        self.assertEqual(result["result"], "unsent")
        self.assertEqual(calls[0][0], tool.ACTION)
        self.assertTrue(ui.restored)
        self.assertEqual(ui.selected, "+15551234567")

    def test_another_conversation_by_then_presses_nothing(self):
        db = Db(self)
        db.msg("GROUP", chat=2)
        with self.assertRaises(rx.Stop) as caught:
            self.run_unsend(db, "GROUP", lambda db, target: self.fail("pressed"), on=False)
        self.assertEqual(caught.exception.result["code"], "not-selected")

    def test_a_press_that_chat_db_does_not_record_fails_and_is_not_retried(self):
        db = Db(self)
        db.msg("MINE")
        with self.assertRaises(rx.Stop) as caught:
            self.run_unsend(db, "MINE", lambda db, target: None)
        self.assertEqual(caught.exception.result["code"], "no-row")
        self.assertEqual(caught.exception.exit_code, rx.EX_TEMPFAIL)

    def test_a_press_on_a_different_message_is_named_and_not_taken_back(self):
        db = Db(self)
        db.msg("MINE", age=20)
        db.msg("OTHER", text="other", age=30)

        def press(db, target):
            db.withdraw("OTHER")

        with self.assertRaises(rx.Stop) as caught:
            self.run_unsend(db, "MINE", press)
        self.assertEqual(caught.exception.result["code"], "stray")

    def test_an_action_messages_does_not_offer_presses_nothing(self):
        db = Db(self)
        db.msg("MINE")
        prepared = tool.prepare(db.con, imsg, "MINE", [], NOW)
        ui = UI()

        def perform(target, action, deadline=None):
            return {"ok": False, "error": "not-offered", "offered": ["Reply…"]}

        with self.assertRaises(rx.Stop) as caught:
            tool.commit(db.con, imsg, prepared, ui, perform=perform, consent=lambda: "",
                        sleep=lambda s: None, monotonic=lambda: 0.0)
        self.assertEqual(caught.exception.result["code"], "not-offered")
        self.assertTrue(ui.restored)
        self.assertIsNone(db.con.execute("SELECT message_summary_info FROM message WHERE guid = 'MINE'").fetchone()[0])

    def test_no_consent_means_messages_is_not_touched(self):
        db = Db(self)
        db.msg("MINE")
        prepared = tool.prepare(db.con, imsg, "MINE", [], NOW)
        ui = UI()
        called = []
        with self.assertRaises(rx.Stop) as caught:
            tool.commit(db.con, imsg, prepared, ui, perform=lambda *a, **k: called.append(1),
                        consent=lambda: "not granted", sleep=lambda s: None, monotonic=lambda: 0.0)
        self.assertEqual(caught.exception.result["code"], "consent")
        self.assertEqual(called, [])
        self.assertFalse(ui.restored)

    def test_the_self_thread_confirms_the_sent_copy_and_leaves_the_echo(self):
        db = Db(self)
        db.msg("SENT", text="hello", me=1, age=10, chat=3)
        db.msg("ECHO", text="hello", me=0, age=10, chat=3)

        def press(db, target):
            self.assertTrue(target["from_me"])
            db.withdraw("SENT")

        result, calls, ui = self.run_unsend(db, "ECHO", press, handles=["+15550001111"])
        self.assertEqual(result["result"], "unsent")
        echo = db.con.execute("SELECT text, message_summary_info FROM message WHERE guid = 'ECHO'").fetchone()
        self.assertEqual(echo["text"], "hello")
        self.assertIsNone(echo["message_summary_info"])

    def test_an_already_withdrawn_message_is_not_pressed(self):
        db = Db(self)
        db.msg("GONE")
        db.withdraw("GONE")
        prepared = tool.prepare(db.con, imsg, "GONE", [], NOW)
        called = []
        result = tool.commit(db.con, imsg, prepared, UI(), perform=lambda *a, **k: called.append(1),
                             consent=lambda: "", sleep=lambda s: None, monotonic=lambda: 0.0)
        self.assertEqual(result["result"], "unchanged")
        self.assertEqual(called, [])


if __name__ == "__main__":
    unittest.main()
