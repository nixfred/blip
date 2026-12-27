#!/usr/bin/env python3
"""A message that has yet to arrive becomes a text: by Messages' own action, or its words are sent as one.

The Messages here is invented: a chat.db, and a press that does to the row what Messages did on macOS 27.3.
"""
from __future__ import annotations

import io
import sqlite3
import tempfile
import unittest
from contextlib import closing, contextmanager, redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import as_text
from link_send import tool_module

imsg, un, sender = tool_module("imsg"), tool_module("imsg-unsend"), tool_module("imsg-send")
PAT, GROUP = "+15550100001", "chat900001"
HOUR = 3600
SCHEMA = """
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, room_name TEXT, service_name TEXT, display_name TEXT,
        style INT DEFAULT 45, group_id TEXT);
    CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
    CREATE TABLE chat_handle_join (chat_id INT, handle_id INT);
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, attributedBody BLOB, date INT, date_read INT DEFAULT 0,
        date_delivered INT DEFAULT 0, date_edited INT DEFAULT 0, date_retracted INT DEFAULT 0, message_summary_info BLOB,
        is_from_me INT, is_sent INT DEFAULT 1, is_delivered INT DEFAULT 0, is_read INT DEFAULT 0, error INT DEFAULT 0,
        was_downgraded INT DEFAULT 0, service TEXT, handle_id INT DEFAULT 1, item_type INT DEFAULT 0, is_audio_message INT DEFAULT 0,
        associated_message_type INT DEFAULT 0, associated_message_guid TEXT, thread_originator_guid TEXT, thread_originator_part TEXT,
        expressive_send_style_id TEXT, balloon_bundle_id TEXT, payload_data BLOB, cache_has_attachments INT DEFAULT 0);
    CREATE TABLE chat_message_join (chat_id INT, message_id INT, message_date INT, PRIMARY KEY (chat_id, message_id));
    CREATE TABLE chat_recoverable_message_join (chat_id INT, message_id INT);
    CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, filename TEXT, transfer_name TEXT, mime_type TEXT);
    CREATE TABLE message_attachment_join (message_id INT, attachment_id INT);
"""


class Messages:
    """Messages on the Mac, its database, and the clock."""

    def __init__(self, folder: str):
        self.db, self.now = str(Path(folder) / "chat.db"), 1_800_000_000.0
        self.did, self.locked, self.consents, self.selects = [], None, "", True
        self.answer = {"ok": True}
        self.press = lambda guid: self.set(guid, service="SMS", was_downgraded=1, is_sent=1, date=self.at(0))
        with self.sql() as con:
            con.executescript(SCHEMA)
            con.execute("INSERT INTO chat (ROWID, chat_identifier) VALUES (1, ?)", (PAT,))
            con.execute("INSERT INTO chat (ROWID, chat_identifier, room_name, style) VALUES (2, ?, ?, 43)", (GROUP, GROUP))
            con.execute("INSERT INTO chat (ROWID, chat_identifier) VALUES (3, 'pat@example.com')")
            con.execute("INSERT INTO handle VALUES (1, ?)", (PAT,))

    @contextmanager
    def sql(self):
        with closing(sqlite3.connect(self.db)) as con, con:
            yield con

    def at(self, ago):
        return int((self.now - ago - un.rx.APPLE_EPOCH) * 1e9)

    def row(self, guid="LATE", ago=HOUR, chat=1, file="", **more):
        more = {"service": "iMessage", "is_from_me": 1, "text": "see you at 7", **more, "guid": guid, "date": self.at(ago)}
        with self.sql() as con:
            n = con.execute(f"INSERT INTO message ({', '.join(more)}) VALUES ({', '.join('?' * len(more))})", tuple(more.values())).lastrowid
            con.execute("INSERT INTO chat_message_join VALUES (?, ?, ?)", (chat, n, more["date"]))
            if file:
                con.execute("UPDATE message SET cache_has_attachments = 1 WHERE ROWID = ?", (n,))
                a = con.execute("INSERT INTO attachment (transfer_name, mime_type) VALUES (?, 'image/jpeg')", (file,)).lastrowid
                con.execute("INSERT INTO message_attachment_join VALUES (?, ?)", (n, a))
        return self

    def set(self, guid, **more):
        with self.sql() as con:
            con.execute(f"UPDATE message SET {', '.join(k + ' = ?' for k in more)} WHERE guid = ?", (*more.values(), guid))

    # ---- imsg-read's side of it
    @contextmanager
    def messages_ui_lock(self):
        if self.locked:
            raise self.locked
        yield
    def ensure_messages(self): return ""
    def accessibility(self): return ""
    def frontmost(self): return "Notes"
    def restore_front(self, front): self.did.append("back to " + front)
    def select_chat(self, chat): self.did.append("open " + chat); return ""
    def selection_ids(self, chat): return {chat}
    def selection_is(self, ids): return self.selects

    def perform(self, target, action, deadline=None):
        self.did.append(action)
        if self.answer.get("ok") or self.answer.get("error") in un.rx.MAYBE_PERFORMED:
            self.press(target["guids"][0])
        return self.answer

    def sleep(self, seconds): self.now += seconds
    def clock(self): return self.now

    def instead(self, guid="LATE", act=True):
        for cache in ("_COLS", "_CHAT_COLS", "_BASE_SELECT_CACHE"):
            setattr(imsg, cache, None)
        with patch.object(imsg, "DB_PATH", self.db):
            return as_text.instead(guid, act, imsg=imsg, un=un, ui=self, perform=self.perform, consent=lambda: self.consents,
                                   sleep=self.sleep, monotonic=self.clock)


class Case(unittest.TestCase):
    def mac(self) -> Messages:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        return Messages(folder.name)


class AsText(Case):
    def test_messages_makes_a_text_of_the_message_itself(self):
        for service, action in (("iMessage", "Send as Text Message"), ("RCS", "Send as SMS")):
            mac = self.mac().row("ONE", ago=9 * HOUR, service=service, is_delivered=1).row(service=service)
            self.assertEqual(mac.instead(), {"how": "sent", "why": ""})
            self.assertEqual(mac.did, ["open " + PAT, action, "back to Notes"])
            self.assertEqual(mac.instead(), {"how": "unchanged"})       # and once is once
            self.assertEqual(len(mac.did), 3)

    def test_a_picture_goes_too(self):
        mac = self.mac().row(file="IMG_1.jpg", text="\ufffc")
        self.assertEqual(mac.instead()["how"], "sent")

    def test_without_act_it_only_looks(self):
        mac = self.mac().row()
        self.assertEqual((mac.instead(act=False), mac.did), ({"how": "would"}, []))

    def test_a_message_that_is_not_waiting_is_left_alone(self):
        for name, more in (("arrived", {"is_delivered": 1}), ("arrived, by its time", {"date_delivered": 5}), ("read", {"date_read": 5}),
                           ("refused", {"error": 22}), ("not gone yet", {"is_sent": 0}), ("theirs", {"is_from_me": 0}),
                           ("a text", {"service": "SMS"}), ("to a group", {"chat": 2}), ("unsent", {"date_retracted": 5}),
                           ("a tapback", {"associated_message_type": 2001}), ("a sticker on one", {"associated_message_type": 1000})):
            with self.subTest(name):
                mac = self.mac().row(**more)
                self.assertEqual((mac.instead(), mac.did), ({"how": "unchanged"}, []))

    def test_only_a_number_gets_a_text(self):
        for mac, why in ((self.mac(), "not there any more"), (self.mac().row(chat=3), "only a message to a phone number")):
            said = mac.instead()
            self.assertEqual((said["how"], "words" in said, mac.did), ("no", False, []))
            self.assertIn(why, said["why"])

    def test_it_may_arrive_while_messages_opens_the_conversation(self):
        mac = self.mac().row()
        mac.select_chat = lambda chat: mac.set("LATE", is_delivered=1) or ""
        self.assertEqual(mac.instead()["how"], "unchanged")
        self.assertEqual(mac.did, ["back to Notes"])

    def test_when_nothing_can_be_pressed_the_words_are_handed_back(self):
        def locked(mac): mac.locked = OSError("the Mac's screen is locked")
        def busy(mac): mac.locked = TimeoutError("Messages is busy with another Blip action")
        def denied(mac): mac.consents = "Automation is not granted"
        def elsewhere(mac): mac.selects = False
        def older(mac): mac.answer = {"ok": False, "error": "not-offered", "offered": ["Copy"]}
        for how, why in ((locked, "locked"), (busy, "busy"), (denied, "not granted"), (elsewhere, "not on that conversation"),
                         (older, "does not offer 'Send as Text Message'")):
            with self.subTest(how.__name__):
                mac = self.mac().row(text="see you\nat 7 ")
                how(mac)
                said = mac.instead()
                self.assertIn(why, said.pop("why"))
                self.assertEqual(said, {"how": "no", "words": "see you\nat 7", "to": PAT, "was": "iMessage"})
                mac = self.mac().row(file="IMG_1.jpg", text="\ufffclook")     # half a message is no message
                how(mac)
                self.assertEqual(mac.instead()["words"], "")

    def test_it_may_arrive_while_messages_is_busy(self):
        mac = self.mac().row()
        @contextmanager
        def lock():
            mac.set("LATE", is_delivered=1)
            raise TimeoutError("Messages is busy with another Blip action")
            yield
        mac.messages_ui_lock = lock
        self.assertEqual(mac.instead(), {"how": "unchanged"})

    def test_a_press_that_chat_db_does_not_show_is_uncertain_and_never_repeated(self):
        for answer in ({"ok": True}, {"ok": False, "error": "timeout"}, {"ok": False, "error": "perform-failed"}):
            with self.subTest(answer):
                mac = self.mac().row()
                mac.answer, mac.press = answer, lambda guid: None
                self.assertEqual(mac.instead(), {"how": "uncertain", "why": ""})
                self.assertEqual(mac.did.count("Send as Text Message"), 1)
                mac = self.mac().row()
                mac.answer = answer                                        # chat.db is the referee
                self.assertEqual(mac.instead()["how"], "sent")

    def test_a_text_the_phone_does_not_take(self):
        mac = self.mac().row()
        mac.press = lambda guid: mac.set(guid, service="SMS", was_downgraded=1, is_sent=0, error=4)
        self.assertEqual(mac.instead(), {"how": "failed", "why": "Messages error 4"})


class Undelivered(Case):
    def waits(self, mac, guid="LATE"):
        return mac.instead(guid, act=False)["how"] == "would"

    def test_what_they_wrote_the_same_way_since_says_that_it_arrived(self):
        def after(**more): return self.waits(self.mac().row().row("AFTER", ago=60, is_from_me=0, **more))
        self.assertFalse(after())
        self.assertTrue(after(service="SMS"))
        self.assertTrue(after(chat=3))                       # their address may be on another device
        self.assertTrue(self.waits(self.mac().row("BEFORE", ago=2 * HOUR, is_from_me=0).row()))
        # a new Mac gets its history from iCloud in any order: the number of a row says nothing
        self.assertTrue(self.waits(self.mac().row().row("OLD", ago=9 * HOUR, is_from_me=0)))
        self.assertFalse(self.waits(self.mac().row("AFTER", ago=60, is_from_me=0).row()))
        with (mac := self.mac().row("AFTER", ago=60, is_from_me=0).row()).sql() as con:
            con.execute("ALTER TABLE chat_message_join DROP COLUMN message_date")       # a database without the column
        self.assertFalse(self.waits(mac))

    def test_a_phone_that_gives_no_receipts_for_rcs_says_nothing(self):
        def rcs(*before):
            mac = self.mac()
            for n, more in enumerate(before):
                mac.row(f"B{n}", ago=(9 - n) * HOUR, **{"service": "RCS", **more})
            return self.waits(mac.row(service="RCS"))
        got = {"is_delivered": 1}
        self.assertFalse(rcs())
        self.assertFalse(rcs({}, {}, {}))
        self.assertTrue(rcs(got))
        self.assertTrue(rcs(got, {}, {}, {}, {}))
        self.assertFalse(rcs(got, {}, {}, {}, {}, {}))       # not any more
        self.assertFalse(rcs({**got, "service": "iMessage"}, {**got, "is_from_me": 0}))
        self.assertFalse(self.waits(self.mac().row(service="RCS").row("AFTER", ago=60, service="RCS", is_delivered=1)))
        self.assertTrue(self.waits(self.mac().row(service="RCS").row("BEFORE", ago=9 * HOUR, service="RCS", is_delivered=1)))


class Send(Case):
    """`imsg-send --as-text`: what is said, and what else is sent."""

    def run_it(self, done, *flags, services=("iMessage", "SMS", "RCS"), way="SMS"):
        sent, out, err = [], io.StringIO(), io.StringIO()
        def script(source, _chat):
            sent.append(source)
            return 0, "", ""
        with patch.object(sender.sys, "argv", ["imsg-send", "--as-text", "GUID-1", *(flags or ("--yes",))]), \
             patch.object(as_text, "instead", lambda guid, act: (self.assertEqual((guid, act), ("GUID-1", not flags or "--yes" in flags)), done)[1]), \
             patch.object(sender, "messages_prompt_blocker", return_value=None), patch.object(sender, "send_script", script), \
             patch.object(sender, "list_services", lambda: [{"id": "id-" + s, "type": s} for s in services]), \
             patch.object(sender, "text_way", lambda handle: way), redirect_stdout(out), redirect_stderr(err):
            try:
                sender.main()
                code = 0
            except SystemExit as stop:
                code = stop.code or 0
        self.assertNotIn("see you", err.getvalue())
        return code, out.getvalue(), sent

    def test_what_messages_did_is_said_and_nothing_else_goes(self):
        for done, code, out in (
            ({"how": "sent", "why": ""}, 0, "sent.\n"),
            ({"how": "unchanged"}, 0, "unchanged: it has arrived, or is a text message already.\n"),
            ({"how": "uncertain", "why": ""}, "Text delivery unconfirmed. Check Messages before sending again.", ""),
            ({"how": "failed", "why": "Messages error 4"}, "send failed: text (Messages error 4)", ""),
            ({"how": "no", "why": "that message is not there any more"}, "error: that message is not there any more", ""),
            ({"how": "no", "why": "the screen is locked", "words": "", "to": PAT, "was": "iMessage"}, "error: the screen is locked", ""),
        ):
            self.assertEqual(self.run_it(done), (code, out, []))
        self.assertEqual(self.run_it({"how": "would"}, "--keep-dashes")[0::2], (0, []))

    def test_otherwise_the_words_go_once_as_a_text(self):
        for was, way, services, by in (("iMessage", "SMS", ("iMessage", "SMS", "RCS"), "SMS"), ("iMessage", "RCS", ("iMessage", "SMS", "RCS"), "RCS"),
                                       ("iMessage", "RCS", ("iMessage", "SMS"), "SMS"), ("RCS", "RCS", ("iMessage", "SMS", "RCS"), "SMS")):
            code, out, sent = self.run_it({"how": "no", "why": "locked", "words": "see you \u2014 at 7", "to": PAT, "was": was}, way=way, services=services)
            self.assertEqual((code, out, len(sent)), (0, "sent.\n", 1))
            for part in (f'"{PAT}"', f'service id "id-{by}"', '"see you \u2014 at 7"'):
                self.assertIn(part, sent[0])

    def test_a_mac_that_cannot_send_texts_says_what_to_do(self):
        for was in ("iMessage", "RCS"):
            code, out, sent = self.run_it({"how": "no", "why": "locked", "words": "see you", "to": PAT, "was": was}, services=("iMessage",))
            self.assertRegex(code, "^error: the Mac cannot send text messages. Turn on Text Message Forwarding")
            self.assertEqual((out, sent), ("", []))

    def test_it_takes_a_guid_and_no_other_way_to_send(self):
        for flags in (("--service", "SMS"), ("--text-stdin",), ("--file-stdin",), ("--link-card",), ("--to", PAT)):
            self.assertEqual(self.run_it({}, "--yes", *flags), (2, "", []))


if __name__ == "__main__":
    unittest.main()
