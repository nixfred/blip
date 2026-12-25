#!/usr/bin/env python3
"""imsg-delete on imsg-unsend's synthetic chat.db. Messages is two functions the test hands in."""
from __future__ import annotations

import unittest

import test_imsg_unsend as base

tool = base.load("imsg-delete")
# the exceptions must be the tool's own copy of imsg-react's
rx = tool.rx
Db, NOW = base.Db, base.NOW


class ImsgStub:
    message_text = staticmethod(lambda r: r["text"] or "")
    chat_cluster_ids = staticmethod(lambda con, chat: [chat])
    _edit_flags = staticmethod(base.imsg_mod._edit_flags)
    _unsent = staticmethod(base.imsg_mod._unsent)


imsg = ImsgStub()


class Decide(unittest.TestCase):
    def refused(self, db, guid, code, handles=()):
        with self.assertRaises(rx.Stop) as caught:
            tool.prepare(db.con, imsg, guid, list(handles))
        self.assertEqual(caught.exception.result["code"], code)
        self.assertNotIn("hello", caught.exception.why)

    def test_anybodys_message_in_any_conversation(self):
        db = Db(self)
        db.msg("OLD", age=900_000)
        db.msg("THEIRS", me=0, text="theirs")
        db.msg("GROUP", chat=2, text="group")
        for guid in ("OLD", "THEIRS", "GROUP"):
            self.assertEqual(tool.prepare(db.con, imsg, guid, [])["would"], "delete")

    def test_what_may_not(self):
        db = Db(self)
        db.msg("GONE")
        db.withdraw("GONE")
        self.refused(db, "GONE", "unsupported")
        self.refused(db, "NONE", "no-such-message")

    def test_two_that_look_alike_are_left_alone(self):
        db = Db(self)
        db.msg("ONE", age=100)
        db.msg("TWO", age=60)
        self.refused(db, "ONE", "ambiguous")
        self.refused(db, "TWO", "ambiguous")

    def test_with_yourself_the_echo_is_the_same_message(self):
        db = Db(self)
        db.msg("SELF", chat=3, age=30)
        db.msg("ECHO", chat=3, age=30, me=0)
        for guid in ("SELF", "ECHO"):
            said = tool.prepare(db.con, imsg, guid, ["+15550001111"])
            self.assertEqual(sorted(said["copies"]), ["ECHO", "SELF"])

    def test_two_links_to_one_site_are_two_messages(self):
        db, me = Db(self), ["+15550001111"]
        db.msg("ONE", chat=3, age=30, text="look https://example.com/one")
        db.msg("ECHO", chat=3, age=34, me=0, text="look https://example.com/one")
        db.msg("TWO", chat=3, age=29, text="and https://example.com/two")
        for guid in ("ONE", "ECHO"):
            said = tool.prepare(db.con, imsg, guid, me)
            self.assertEqual((said["copies"], said["target"]["link"]), (["ONE", "ECHO"], None))
        self.assertEqual(tool.prepare(db.con, imsg, "TWO", me)["copies"], ["TWO"])
        # an address alone may be drawn as a card, which names the site and not the page
        db.msg("BARE", chat=1, age=30, text="https://example.com/one")
        db.msg("BARE2", chat=1, age=29, text="https://example.com/two")
        self.refused(db, "BARE", "ambiguous")

    def test_the_same_words_elsewhere_are_no_matter(self):
        db = Db(self)
        db.msg("ONE", age=400)
        db.msg("LATER", age=100)              # five minutes on
        db.msg("THEIRS", age=400, me=0)       # the other side
        db.msg("OTHER", age=400, chat=2)      # another conversation
        self.assertEqual(tool.prepare(db.con, imsg, "ONE", [])["guid"], "ONE")


class Act(unittest.TestCase):
    def go(self, db, says=None, lands="press", takes="MINE", ui=None, press=None, handles=()):
        """`lands`: which step the row goes at; `says`: another answer to a mode."""
        prepared = tool.prepare(db.con, imsg, "MINE", list(handles))
        clock, asked = {"t": 0.0}, []
        ui = ui or base.UI()

        def ask(request):
            asked.append(request["mode"])
            if request["mode"] == lands or (lands == "press" and request["mode"] == "delete"):
                db.con.execute("DELETE FROM chat_message_join WHERE message_id = (SELECT ROWID FROM message WHERE guid = ?)",
                               (takes.pop(0) if isinstance(takes, list) else takes,))
            return (says or {}).get(request["mode"], {"ok": True})

        def perform(target, action, deadline=None):
            asked.append(action)
            return press or {"ok": True}
        try:
            return tool.commit(db.con, imsg, prepared, ui, perform=perform, ask=ask, consent=lambda: "",
                               sleep=lambda s: clock.__setitem__("t", clock["t"] + s), monotonic=lambda: clock["t"])["result"], asked
        except rx.Stop as stop:
            return stop.result["code"], asked
        finally:
            self.assertTrue(ui.restored)

    def db(self):
        db = Db(self)
        db.msg("MINE")
        db.msg("OTHER", text="other", age=30)
        return db

    def test_the_row_leaving_its_conversation_is_the_only_success(self):
        self.assertEqual(self.go(self.db()), ("deleted", ["look", "Delete…", "delete"]))
        self.assertEqual(self.go(self.db(), lands="never"), ("no-row", ["look", "Delete…", "delete", "notice"]))
        self.assertEqual(self.go(self.db(), takes="OTHER")[0], "stray")

    def test_the_first_time_messages_says_where_it_went_and_waits_for_ok(self):
        self.assertEqual(self.go(self.db(), lands="notice"), ("deleted", ["look", "Delete…", "delete", "notice"]))

    def test_with_yourself_every_copy_goes(self):
        def twice():
            db = Db(self)
            db.msg("MINE", chat=3)
            db.msg("ECHO", chat=3, me=0)
            return db
        self.assertEqual(self.go(twice(), takes=["MINE", "ECHO"], handles=["+15550001111"]),
                         ("deleted", ["look"] + ["Delete…", "delete"] * 2))
        self.assertEqual(self.go(twice(), takes=["MINE", "NONE"], handles=["+15550001111"])[0], "no-row")

    def test_a_question_already_open_presses_nothing(self):
        self.assertEqual(self.go(self.db(), says={"look": {"ok": False, "error": "sheet-open"}}), ("busy", ["look"]))

    def test_another_conversation_by_then_is_cancelled(self):
        ui = base.UI()
        ui.on = False
        self.assertEqual(self.go(self.db(), ui=ui, lands="never", says={"cancel": {"ok": False, "error": "cancelled"}}),
                         ("cancelled", ["look", "Delete…", "cancel"]))

    def test_not_offered_answers_nothing(self):
        self.assertEqual(self.go(self.db(), press={"ok": False, "error": "not-offered"}), ("not-offered", ["look", "Delete…"]))


if __name__ == "__main__":
    unittest.main()
