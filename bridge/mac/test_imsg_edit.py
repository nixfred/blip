#!/usr/bin/env python3
"""imsg-edit on imsg-unsend's synthetic chat.db. Messages is two functions the test hands in."""
from __future__ import annotations

import io
import plistlib
import unittest
from contextlib import redirect_stderr, redirect_stdout

import test_imsg_unsend as base

tool = base.load("imsg-edit")
# the exceptions must be the tool's own copy of imsg-react's
rx = tool.rx
Db, imsg, NOW = base.Db, base.imsg, base.NOW


class UI(base.UI):
    def messages_pid(self):
        return 42


def versions(n: int) -> bytes:
    return plistlib.dumps({"ec": {"0": [b""] * n}}, fmt=plistlib.FMT_BINARY)


class Decide(unittest.TestCase):
    def refused(self, db, guid, code):
        with self.assertRaises(rx.Stop) as caught:
            tool.prepare(db.con, imsg, guid, "new words", [], NOW)
        self.assertEqual(caught.exception.result["code"], code)
        self.assertNotIn("hello", caught.exception.why)

    def test_what_may_be_edited(self):
        db = Db(self)
        db.msg("YOUNG", age=899)
        db.msg("FOUR", text="four", age=20, message_summary_info=versions(5))
        db.msg("GROUP", chat=2)
        for guid in ("YOUNG", "FOUR", "GROUP"):
            self.assertEqual(tool.prepare(db.con, imsg, guid, "new words", [], NOW)["would"], "edit")
        self.assertEqual(tool.prepare(db.con, imsg, "YOUNG", "hello", [], NOW)["would"], "unchanged")

    def test_what_may_not(self):
        db = Db(self)
        db.msg("OLD", age=900)
        db.msg("FIVE", message_summary_info=versions(6))
        db.msg("THEIRS", me=0)
        db.msg("LINK", text="https://example.com")
        db.msg("GONE")
        db.withdraw("GONE")
        for guid, code in (("OLD", "too-old"), ("FIVE", "too-many"), ("THEIRS", "not-mine"),
                           ("LINK", "unsupported"), ("GONE", "unsent"), ("NONE", "no-such-message")):
            with self.subTest(guid):
                self.refused(db, guid, code)

    def test_the_words_arrive_whole_or_not_at_all(self):
        self.assertEqual(tool.read_text(io.BytesIO("a 👍\nb ".encode()), 9), "a 👍\nb")
        for raw, size in ((b"short", 6), (b"  ", 2), (b"\xff", 1), (b"a\x07", 2), (b"a" * 4001, 4001)):
            with self.assertRaises(rx.Stop):
                tool.read_text(io.BytesIO(raw), size)

    def test_the_words_are_never_printed(self):
        with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
            self.assertEqual(tool.main(["--guid", "has a space", "--text-stdin"]), rx.EX_USAGE)
        self.assertNotIn("space", out.getvalue() + err.getvalue())


class Act(unittest.TestCase):
    def go(self, db, wrote, opened=None, land=lambda: None, on=True):
        prepared = tool.prepare(db.con, imsg, "MINE", "new words", [], NOW)
        clock, ui, asked = {"t": 0.0}, UI(), []
        ui.on = on

        def write(request):
            asked.append(request)
            land()
            return wrote

        try:
            return tool.commit(db.con, imsg, prepared, ui, perform=lambda *a, **k: opened or {"ok": True}, write=write,
                               consent=lambda: "", sleep=lambda s: clock.__setitem__("t", clock["t"] + s),
                               monotonic=lambda: clock["t"]), asked
        except rx.Stop as stop:
            return stop.result["code"], asked
        finally:
            self.assertTrue(ui.restored)

    def edited(self, db, guid):
        return lambda: db.con.execute("UPDATE message SET date_edited = 5 WHERE guid = ?", (guid,))

    def test_the_row_edited_is_the_only_success(self):
        db = Db(self)
        db.msg("MINE")
        db.msg("OTHER", text="other", age=30)
        result, asked = self.go(db, {"ok": True}, land=self.edited(db, "MINE"))
        self.assertEqual(result["result"], "edited")
        self.assertEqual({k: asked[0][k] for k in ("pid", "old", "text")}, {"pid": 42, "old": "hello", "text": "new words"})

    def test_a_timeout_that_landed_is_a_success(self):
        db = Db(self)
        db.msg("MINE")
        self.assertEqual(self.go(db, {"ok": False, "error": "timeout"}, land=self.edited(db, "MINE"))[0]["result"], "edited")

    def test_everything_else_is_said_and_done_once(self):
        for wrote, land, code in (({"ok": True}, None, "no-row"), ({"ok": True}, "OTHER", "stray"),
                                  ({"ok": False, "error": "editor-elsewhere"}, None, "editor-elsewhere"),
                                  ({"ok": False, "error": "fill-failed"}, None, "fill-failed")):
            with self.subTest(code):
                db = Db(self)
                db.msg("MINE")
                db.msg("OTHER", text="other", age=30)
                result, asked = self.go(db, wrote, land=self.edited(db, land) if land else lambda: None)
                self.assertEqual((result, len(asked)), (code, 1))

    def test_not_offered_types_nothing(self):
        db = Db(self)
        db.msg("MINE")
        self.assertEqual(self.go(db, {"ok": True}, opened={"ok": False, "error": "not-offered"}), ("not-offered", []))

    def test_another_conversation_by_then_types_nothing(self):
        db = Db(self)
        db.msg("MINE")
        self.assertEqual(self.go(db, {"ok": True}, on=False), ("not-selected", []))


if __name__ == "__main__":
    unittest.main()
