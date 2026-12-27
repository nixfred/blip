#!/usr/bin/env python3
"""imsg-download on a synthetic chat.db, with files on a real disk. Messages is an object the test hands in."""
from __future__ import annotations

import ctypes
import io
import json
import sqlite3
import tempfile
import unittest
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

import test_imsg_unsend as base

tool = base.load("imsg-download")
rx = tool.rx

SCHEMA = """
CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT);
CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, date INT, item_type INT DEFAULT 0, associated_message_type INT DEFAULT 0,
                      attributedBody BLOB);
CREATE TABLE chat_message_join (chat_id INT, message_id INT, message_date INT);
CREATE TABLE chat_recoverable_message_join (chat_id INT, message_id INT);
CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, guid TEXT, filename TEXT, transfer_name TEXT, mime_type TEXT, uti TEXT,
                         transfer_state INT, total_bytes INT, is_sticker INT DEFAULT 0);
CREATE TABLE message_attachment_join (message_id INT, attachment_id INT);
INSERT INTO chat VALUES (1, '+15550100001'), (2, 'chat900000000000000001');
"""
MB = 1024 * 1024


class Imsg:
    ATTACH_MAX_BYTES = 100 * MB
    attachment_mime_sql = staticmethod(lambda con: "a.mime_type")
    sticker_flag_sql = staticmethod(lambda con: "a.is_sticker")
    _in_message_store = staticmethod(lambda path: True)


class Db:
    def __init__(self, case, where=":memory:"):
        folder = tempfile.TemporaryDirectory()
        case.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.con = sqlite3.connect(where, isolation_level=None)
        case.addCleanup(self.con.close)
        self.con.row_factory = sqlite3.Row
        self.con.executescript(SCHEMA)

    def msg(self, row, age=60, chat=1, **more):
        """GUID-<row> at that many seconds ago."""
        cols = {"ROWID": row, "guid": f"GUID-{row}", "date": base.apple(age), **more}
        self.con.execute(f"INSERT INTO message ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", tuple(cols.values()))
        self.con.execute("INSERT INTO chat_message_join VALUES (?, ?, ?)", (chat, row, cols["date"]))

    def file(self, row, msg, name, mime="image/heic", part=0, state=0, size=2 * MB, sticker=0, deleted=False):
        """In state 5 it is on the disk, or was before macOS `deleted` it."""
        self.con.execute("INSERT INTO attachment VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)",
                         (row, f"at_{part}_GUID-{msg}", str(self.folder / f"{row}"), name, mime, state, size, sticker))
        self.con.execute("INSERT INTO message_attachment_join VALUES (?, ?)", (msg, row))
        if state == 5 and not deleted:
            (self.folder / f"{row}").write_bytes(b"x")

    def loads(self, row, state=1):
        self.con.execute("UPDATE attachment SET transfer_state = ? WHERE ROWID = ?", (state, row))
        if state == 5:
            (self.folder / f"{row}").write_bytes(b"x")

    def want(self, row):
        return tool.prepare(self.con, Imsg, row)


class UI:
    IN_SPAM, NOT_SELECTED = "in Spam", "another conversation is selected"

    def __init__(self, selected=(True,), spam=False):
        self.answers, self.spam = list(selected), spam

    def selection_ids(self, chat):
        return {chat.lower()}

    def in_spam(self, ids):
        return self.spam

    def selection_is(self, ids):
        return self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]


class App:
    """Messages on screen: `shows` are the labels of its buttons, the one nearest the middle first, there once
    the message was opened `lands` times. `loops`: how many links it takes to end the loop it is in.
    `window` counts down the looks a picture's own window stays for."""
    running = trusted = True

    def __init__(self, shows=(), lands=1, loops=0, press=lambda label: None):
        self.shows, self.lands, self.loops, self.on_press = list(shows), lands, loops, press
        self.opened, self.pressed, self.tidied, self.window, self.closed_at = [], [], 0, 0, []
        self.used = False

    def in_use(self):
        return self.used

    def open(self, where):
        self.opened.append(where)

    def looping(self):
        return len(self.opened) <= self.loops

    def look(self, want):
        if self.loops and self.looping():
            return None
        shown = self.shows if len(self.opened) >= self.lands else []
        return [(whose, label) for label in shown for whose in [tool.stands_for(label, want)] if whose]

    def press(self, label):
        self.pressed.append(label)
        if "Includes" in label:
            self.window = 5
        self.on_press(label)

    def close_pictures(self):
        self.window -= self.window > 0
        self.closed_at.append(len(self.opened))
        return self.window > 0

    def tidy(self):
        self.tidied += 1


def shown(name="IMG_1.HEIC", at=60, kind="Image attached", detail="Image · 2.1 MB", who="Pat Doe"):
    """A placeholder's label, as macOS 27.3 writes it: the time has a narrow space in it."""
    clock = tool.rx.dt.datetime.fromtimestamp(base.NOW - at).strftime("%I:%M %p").lstrip("0").replace(" ", "\u202f")
    return ", ".join(x for x in (who, kind, name, detail, clock) if x)


class Decide(unittest.TestCase):
    def refused(self, db, row, code):
        with self.assertRaises(rx.Stop) as caught:
            db.want(row)
        self.assertEqual((caught.exception.result["code"], caught.exception.exit_code), (code, rx.EX_UNSUPPORTED))
        self.assertNotIn("IMG", caught.exception.why)

    def test_a_missing_photo_and_the_other_missing_photos_of_its_message(self):
        db = Db(self)
        db.msg(1)
        db.file(10, 1, "IMG_1.HEIC")
        db.file(11, 1, "IMG_2.HEIC", part=3)
        db.file(12, 1, "IMG_3.HEIC", part=1, state=5)          # there
        db.file(13, 1, "IMG_4.HEIC", part=2, state=1)          # on its way
        db.file(14, 1, "IMG_5.HEIC", part=4, size=40 * MB)     # Blip asks before it fetches one this large
        db.file(15, 1, "notes.pdf", mime="application/pdf", part=5)
        got = db.want(11)
        self.assertEqual((got["would"], got["link"], got["siblings"]), ("download", "p:3/GUID-1", ["IMG_1.HEIC"]))
        self.assertEqual(db.want(10)["link"], "GUID-1")
        self.assertEqual(db.want(12), {"id": 12, "would": "unchanged"})

    def test_what_messages_would_not_show_or_blip_not_fetch(self):
        db = Db(self)
        db.msg(1)
        db.file(10, 1, "IMG_1.HEIC", sticker=1)
        db.file(11, 1, "A.pluginPayloadAttachment")
        db.file(12, 1, "IMG_1.MOV", mime="video/quicktime", size=101 * MB)
        db.msg(2)
        db.file(20, 2, "IMG_2.HEIC")
        db.con.execute("INSERT INTO chat_recoverable_message_join VALUES (1, 2)")
        for row in (10, 11, 20, 99):
            self.refused(db, row, "no-such-file")
        self.refused(db, 12, "too-large")

    def test_a_picture_macos_deleted_again_is_missing_whatever_chat_db_says(self):
        db = Db(self)
        db.msg(1)
        db.file(10, 1, "IMG_1.HEIC", state=5, deleted=True)
        self.assertEqual(db.want(10)["would"], "download")

    def test_the_second_row_of_an_rcs_picture_is_not_in_the_message(self):
        db = Db(self)
        db.msg(1, attributedBody=b"\x04\x0bstreamtyped at_0_GUID-1 \x86")
        db.file(10, 1, "image0.jpg", mime="image/jpeg")
        db.file(11, 1, "image0.jpg", mime="image/jpeg", part=1)
        self.assertEqual(db.want(10)["would"], "download")
        self.refused(db, 11, "no-such-file")
        db.con.execute("UPDATE message SET attributedBody = NULL")       # it cannot be told
        self.assertEqual(db.want(11)["would"], "download")

    def test_a_file_without_a_part_in_its_guid_opens_its_message(self):
        db = Db(self)
        db.msg(1)
        db.file(10, 1, "IMG_1.HEIC")
        db.con.execute("UPDATE attachment SET guid = '0F0F0F0F-0000-4000-8000-000000000000'")
        self.assertEqual(db.want(10)["link"], "GUID-1")

    def test_non_bubble_rows_and_escaping_paths_are_refused(self):
        db = Db(self)
        db.msg(1, item_type=1)
        db.file(10, 1, "IMG_1.HEIC")
        db.msg(2, associated_message_type=2000)
        db.file(20, 2, "IMG_2.HEIC")
        for row in (10, 20):
            self.refused(db, row, "no-such-file")

        db.msg(3)
        db.file(30, 3, "IMG_3.HEIC", state=5)
        outside = type("StrictImsg", (Imsg,), {"_in_message_store": staticmethod(lambda p: False)})
        with self.assertRaises(rx.Stop) as caught:
            tool.prepare(db.con, outside, 30)
        self.assertEqual((caught.exception.result["code"], caught.exception.exit_code), ("no-such-file", rx.EX_UNSUPPORTED))
        # NULL filename (never downloaded from iCloud) is allowed
        db.con.execute("UPDATE attachment SET filename = NULL, transfer_state = 0 WHERE ROWID = 30")
        self.assertEqual(tool.prepare(db.con, outside, 30)["would"], "download")


class Labels(unittest.TestCase):
    def setUp(self):
        self.db = Db(self)
        self.db.msg(1)

    def whose(self, label, name="IMG_1.HEIC", mime="image/heic"):
        self.db.con.execute("DELETE FROM attachment")
        self.db.file(10, 1, name, mime=mime)
        self.db.file(11, 1, "IMG_2.HEIC", part=1)
        return tool.stands_for(label, self.db.want(10))

    def test_the_file_its_neighbour_and_neither(self):
        self.assertEqual(self.whose(shown()), "wanted")
        self.assertEqual(self.whose(shown("IMG_2.HEIC")), "sibling")
        self.assertEqual(self.whose(shown("IMG_3.HEIC")), "")
        self.assertEqual(self.whose(shown("IMG_1.HEIC.zip")), "")
        self.assertEqual(self.whose(shown(at=60 + 180)), "")                     # another minute
        self.assertEqual(self.whose("Pat Doe, Image attached, IMG_1.HEIC"), "")   # no time at all

    def test_every_kind(self):
        pdf = shown("Terms, final.pdf", kind="", detail="PDF Document · 27 KB")
        self.assertEqual(self.whose(pdf, "Terms, final.pdf", "application/pdf"), "wanted")
        self.assertEqual(self.whose(shown("IMG_1.MOV", kind="Video attached", detail="Video · 21 MB"), "IMG_1.MOV", "video/quicktime"), "wanted")
        self.assertEqual(self.whose(shown("Audio Message.caf", kind="Audio attached", detail="Audio Recording · 30 KB"),
                                    "Audio Message.caf", "audio/x-caf"), "wanted")

    def test_a_picture_or_a_video_without_a_name_could_be_ours(self):
        for kind in ("Includes picture", "Image attached"):
            self.assertEqual(self.whose(shown("", detail="", kind=kind)), "unnamed")
            self.assertEqual(self.whose(shown("", detail="", kind=kind), "IMG_1.MOV", "video/quicktime"), "")
        self.assertEqual(self.whose(shown("", detail="", kind="Includes video"), "IMG_1.MOV", "video/quicktime"), "unnamed")
        self.assertEqual(self.whose(shown("", detail="Pat Doe reacted with \U0001f44c", kind="Includes picture")), "unnamed")
        self.assertEqual(self.whose(shown("", detail="", kind="Includes picture", at=60 + 180)), "")

    def test_a_recording_or_a_document_needs_its_name(self):
        for kind in ("Includes picture", "Audio attached", "Audio message"):       # pressing another one could play it
            self.assertEqual(self.whose(shown("", detail="", kind=kind), "Audio Message.caf", "audio/x-caf"), "")
            self.assertEqual(self.whose(shown("", detail="", kind=kind), "Terms.pdf", "application/pdf"), "")

    def test_the_marks_and_spaces_macos_puts_in_a_name(self):
        name = "Screenshot 2026-01-02 at 3.04.05\u202fPM.png"
        self.assertEqual(self.whose(shown(name.replace("\u202f", " ")), name, "image/png"), "wanted")
        self.assertEqual(self.whose(shown("cafe\u0301.jpg"), "\u200ecaf\u00e9.jpg", "image/jpeg"), "wanted")

    def test_a_24_hour_clock(self):
        want = {"hhmm": "14:08", "name": "IMG_1.HEIC", "siblings": [], "kind": "Image"}
        for clock, whose in (("14:08", "wanted"), ("2:08 PM", "wanted"), ("2:08 AM", ""), ("2:08", "")):
            self.assertEqual(tool.stands_for(f"Pat Doe, Image attached, IMG_1.HEIC, Image · 2.1 MB, {clock}", want), whose)
        want["hhmm"] = "00:08"
        self.assertEqual(tool.stands_for("Pat Doe, Image attached, IMG_1.HEIC, Image · 2.1 MB, 12:08 AM", want), "wanted")

    def test_empty_or_invisible_name_does_not_match_blank_commas(self):
        want = {"hhmm": "14:08", "name": "", "siblings": [""], "kind": "Application"}
        self.assertEqual(tool.stands_for("Pat Doe, , , 2:08 PM", want), "")


class Look(unittest.TestCase):
    """What is read of the window: a tree of dicts in place of Accessibility's."""

    def setUp(self):
        class Tree:
            def __init__(self, app):
                self.app, self.pressed = app, []

            def children(self, el):
                return el.get("kids", [])

            def attr(self, el, name):
                return el.get({"AXIdentifier": "id", "AXRole": "role", "AXDescription": "label", "AXSubrole": "sub",
                               "AXWindows": "kids", "AXCloseButton": "close", "AXFrontmost": "front"}[name])

            def frame(self, el):
                return el.get("frame")

            def press(self, el):
                self.pressed.append(el)
        self.app = tool.Messages.__new__(tool.Messages)
        self.tree = lambda *windows: setattr(self.app, "ax", Tree({"kids": list(windows)}))
        self.db = Db(self)
        self.db.msg(1)
        self.db.file(10, 1, "IMG_1.HEIC")

    @staticmethod
    def button(top, label, **more):
        return {"role": "AXButton", "label": label, "frame": (300, top, 200, 100), **more}

    def test_buttons_of_the_conversation_the_nearest_to_the_middle_first(self):
        drawn = shown("", detail="", kind="Includes picture")
        self.tree({"sub": "Quick Look", "frame": (0, 0, 10, 10)}, {"sub": "AXStandardWindow", "frame": (0, 0, 1000, 800), "kids": [
            {"id": "ConversationList", "kids": [self.button(350, shown())]},
            {"role": "AXGroup", "label": shown(), "frame": (0, 350, 200, 100), "kids": [
                self.button(0, drawn), self.button(400, drawn), self.button(200, drawn), self.button(650, shown()),
                self.button(350, shown("IMG_7.HEIC"))]}]})
        got = [(whose, button["frame"][1]) for whose, button in self.app.look(self.db.want(10))]
        self.assertEqual(got, [("unnamed", 400), ("unnamed", 200), ("wanted", 650), ("unnamed", 0)])

    def test_a_window_that_takes_too_long_is_given_up(self):
        self.tree({"sub": "AXStandardWindow", "frame": (0, 0, 1000, 800), "kids": [self.button(400, shown())]})
        frame = self.app.ax.frame

        def late(el):
            self.assertLess(self.app.ax.deadline - tool.time.monotonic(), tool.LOOK_S + 0.01)
            raise TimeoutError
        self.app.ax.frame = late
        self.assertIsNone(self.app.look(self.db.want(10)))
        self.assertEqual(self.app.ax.deadline, float("inf"))
        self.app.ax.frame = frame
        self.assertEqual(len(self.app.look(self.db.want(10))), 1)

    def test_in_use_is_messages_in_front_and_the_mac_touched_lately(self):
        for running, front, idle, used in ((True, True, 5, True), (True, True, 90, False), (True, False, 5, False),
                                           (True, None, 5, False), (False, True, 5, False)):
            self.tree()
            self.app.running, self.app.ax.app["front"] = running, front
            self.app.ax.C = ctypes
            self.app.ax.ax = mock.Mock(CGEventSourceSecondsSinceLastEventType=mock.Mock(return_value=idle))
            self.assertEqual(self.app.in_use(), used, (running, front, idle))

    def test_the_loop_is_three_late_answers_in_a_row(self):
        self.tree({"sub": "AXStandardWindow"})
        for took, loop in (([0.3, 0.3, 0.3], True), ([0.3, 0.01], False), ([0.01], False), ([0.3, 0.3, 0.05], False)):
            clock = [at for n, late in enumerate(took) for at in (n, n + late)]
            with mock.patch.object(tool.time, "monotonic", side_effect=clock):
                self.assertEqual(self.app.looping(), loop, took)

    def test_a_pictures_own_window_is_closed_and_no_other(self):
        self.tree({"sub": "AXStandardWindow", "close": "main"}, {"sub": "Quick Look", "close": "picture"}, {"sub": "Quick Look"})
        self.assertTrue(self.app.close_pictures())
        self.assertEqual(self.app.ax.pressed, ["picture"])
        self.tree({"sub": "AXStandardWindow", "close": "main"})
        self.assertFalse(self.app.close_pictures())
        self.assertEqual(self.app.ax.pressed, [])

    def test_look_stays_in_scene_window_and_handles_missing_ax(self):
        self.tree(
            {"sub": "Quick Look", "frame": (0, 0, 400, 400), "kids": [self.button(200, shown())]},
            {"sub": "AXStandardWindow", "id": "SignIn", "frame": (0, 0, 500, 500), "kids": [self.button(250, shown())]},
            {"sub": "AXStandardWindow", "id": "SceneWindow", "frame": (0, 0, 1000, 800), "kids": [self.button(420, shown())]},
        )
        got = [(whose, button["frame"][1]) for whose, button in self.app.look(self.db.want(10))]
        self.assertEqual(got, [("wanted", 420)])
        self.tree({"sub": "Quick Look", "frame": (0, 0, 400, 400), "kids": [self.button(200, shown())]})
        self.assertEqual(self.app.look(self.db.want(10)), [])
        self.app.ax, self.app.running, self.app.put_away = None, True, []
        self.assertEqual((self.app.windows(), self.app.looping(), self.app.in_use(), self.app.close_pictures()), ([], False, False, False))
        self.app.tidy()


class Visit(unittest.TestCase):
    def setUp(self):
        self.db = Db(self)
        self.db.msg(1, age=600)
        self.db.file(10, 1, "IMG_1.HEIC")
        self.db.file(11, 1, "IMG_2.HEIC", part=1)
        self.db.msg(2, age=30)
        self.at, self.t = {}, 0.0

    def sleep(self, seconds):
        self.t += seconds
        for when in [w for w in self.at if w <= self.t]:
            self.at.pop(when)()

    def go(self, app, ui=None, row=10):
        want = self.db.want(row)
        try:
            tool.visit(self.db.con, want, app, ui or UI(), sleep=self.sleep, monotonic=lambda: self.t)
            return "begun"
        except rx.Stop as stop:
            return stop.result["code"]

    def photos(self, **more):
        return App([shown(at=600), shown("IMG_2.HEIC", at=600), shown("IMG_9.HEIC", at=600)], **more)

    def test_pressed_once_and_back_to_the_newest_message(self):
        app = self.photos(press=lambda label: self.at.update({self.t + 0.4: lambda: self.db.loads(10)}))
        self.assertEqual(self.go(app), "begun")
        self.assertEqual(app.pressed, [shown(at=600), shown("IMG_2.HEIC", at=600)])    # and not IMG_9
        self.assertEqual((app.opened, app.tidied), (["GUID-1", "GUID-2"], 1))
        self.assertLess(self.t, 1)

    def test_a_link_that_did_not_scroll_is_opened_again(self):
        app = self.photos(lands=2, press=lambda label: self.db.loads(10))
        self.assertEqual(self.go(app), "begun")
        self.assertEqual(app.opened, ["GUID-1", "GUID-1", "GUID-2"])

    def test_messages_in_its_loop_gets_another_link_at_once(self):
        app = self.photos(loops=2, press=lambda label: self.db.loads(10))
        self.assertEqual(self.go(app), "begun")
        self.assertEqual(app.opened, ["GUID-1", "GUID-1", "GUID-1", "GUID-2"])
        self.assertLess(self.t, tool.REOPEN_S)
        app = self.photos(loops=10 ** 6)
        self.db.loads(10, 0)
        self.assertEqual((self.go(app), app.opened[-1], app.tidied), ("not-shown", "GUID-2", 1))

    def test_nothing_is_pressed_in_another_conversation(self):
        app = self.photos()
        self.assertEqual(self.go(app, UI([False])), "not-shown")
        self.assertEqual((app.pressed, app.opened[-1], app.tidied), ([], "GUID-2", 1))
        app = self.photos()
        self.assertEqual(self.go(app, UI([None])), "not-shown")     # and not when it cannot be told
        self.assertEqual(app.pressed, [])
        app = self.photos(press=lambda label: self.db.loads(10))
        self.assertEqual(self.go(app, UI([False, False, True])), "begun")

    def test_its_neighbours_alone_are_not_pressed(self):
        app = App([shown("IMG_2.HEIC", at=600)])
        self.assertEqual((self.go(app), app.pressed), ("not-shown", []))

    def drawn(self, *more, **press):
        return App([shown("", at=600, detail="", kind="Includes picture", who=who) for who in ("A", "B", "C", "D", "E", *more)], **press)

    def test_a_drawn_picture_the_nearest_to_the_middle_and_its_window_closed(self):
        app = self.drawn(press=lambda label: self.at.update({self.t + 0.3: lambda: self.db.loads(10)}))
        self.assertEqual(self.go(app), "begun")
        self.assertEqual([label[0] for label in app.pressed], ["A"])
        self.assertEqual((app.window, app.opened, app.closed_at[-1]), (0, ["GUID-1", "GUID-2"], 1))     # before the way back
        self.assertTrue(tool.WINDOW_S <= self.t < 1)

    def test_when_chat_db_says_it_was_another_picture_the_next_one_is_tried(self):
        app = self.drawn(press=lambda label: self.db.loads(10 if label[0] == "C" else 11))
        self.assertEqual(self.go(app), "begun")
        self.assertEqual([label[0] for label in app.pressed], ["A", "B", "C"])
        app = self.drawn()
        self.db.loads(10, 0)
        self.assertEqual((self.go(app), len(app.pressed), app.window), ("not-taken", tool.TRIES, 0))

    def test_the_messages_other_photos_are_pressed_once(self):
        app = self.drawn(press=lambda label: self.db.loads(10 if label[0] == "B" else 11))
        app.shows.append(shown("IMG_2.HEIC", at=600))
        self.assertEqual(self.go(app), "begun")
        self.assertEqual([label[:7] for label in app.pressed], ["A, Incl", "Pat Doe", "B, Incl"])

    def test_a_window_that_does_not_close_ends_the_visit_all_the_same(self):
        app = self.drawn(press=lambda label: (self.db.loads(10), setattr(app, "window", 10 ** 6)))
        self.assertEqual((self.go(app), app.opened, app.tidied), ("begun", ["GUID-1", "GUID-2"], 1))
        self.assertLess(self.t, tool.TAKEN_S + 0.2)

    def test_the_one_with_the_name_goes_before_what_is_nearer(self):
        app = self.drawn(press=lambda label: self.db.loads(10))
        app.shows.append(shown(at=600))
        self.assertEqual((self.go(app), app.pressed), ("begun", [shown(at=600)]))
        self.assertEqual(app.closed_at, [])                  # which opens no window

    def test_two_files_with_one_name(self):
        self.db.con.execute("UPDATE attachment SET transfer_name = 'image0.jpg'")
        one, other = shown("image0.jpg", at=600, who="A"), shown("image0.jpg", at=600, who="B")
        app = App([one, other], press=lambda label: self.db.loads(10 if label == other else 11))
        self.assertEqual((self.go(app), app.pressed), ("begun", [one, other]))

    def test_a_press_that_starts_nothing_is_not_repeated(self):
        app = self.photos()
        self.assertEqual((self.go(app), len(app.pressed)), ("not-taken", 2))
        self.assertLess(self.t, tool.TAKEN_S + 1)

    def test_a_conversation_in_spam_is_not_opened(self):
        app = self.photos()
        self.assertEqual((self.go(app, UI(spam=True)), app.opened, app.tidied), ("spam", [], 0))

    def test_somebody_at_the_mac_is_left_alone(self):
        app = self.photos()
        app.used = True
        self.assertEqual((self.go(app), app.opened, app.tidied), ("in-use", [], 0))
        # User focuses Messages after link opens, before pressing
        app2 = self.photos(lands=1)
        orig_look = app2.look

        def arrive(want):
            app2.used = True
            return orig_look(want)
        app2.look = arrive
        self.assertEqual((self.go(app2), app2.pressed), ("in-use", []))

    def test_messages_that_has_to_start_gets_longer(self):
        app = self.photos(lands=99)
        app.running = False
        self.go(app)
        self.assertGreater(self.t, tool.START_S - 1)

    def test_the_newest_message_of_every_row_of_the_conversation(self):
        self.db.con.execute("INSERT INTO chat VALUES (3, 'pat@example.com')")
        self.db.msg(3, age=10, chat=3)
        self.db.file(30, 3, "IMG_7.HEIC", part=0, state=5)
        self.db.file(31, 3, "IMG_8.HEIC", part=4, state=5)
        self.db.msg(4, age=5, chat=3, associated_message_type=2000)       # a tapback is not a place
        self.db.msg(5, age=1, chat=2)
        self.assertEqual(tool.newest(self.db.con, {"+15550100001", "pat@example.com"}), "p:4/GUID-3")
        self.assertEqual(tool.newest(self.db.con, {"nobody"}), "")


class Wait(unittest.TestCase):
    def go(self, steps, size=2 * MB):
        """`steps`: at which second the file is in which state."""
        db, clock = Db(self), {"t": 0.0}
        db.msg(1)
        db.file(10, 1, "IMG_1.HEIC", size=size)
        want = db.want(10)
        db.loads(10)

        def sleep(seconds):
            clock["t"] += seconds
            for when in [w for w in steps if w <= clock["t"]]:
                db.loads(10, steps.pop(when))
        try:
            tool.wait_for(db.con, want, sleep=sleep, monotonic=lambda: clock["t"])
            return "there", round(clock["t"])
        except rx.Stop as stop:
            return stop.result["code"], round(clock["t"])

    def test_there_when_chat_db_and_the_disk_say_so(self):
        self.assertEqual(self.go({3: 5}), ("there", 3))

    def test_icloud_did_not_have_it(self):
        self.assertEqual(self.go({3: 6}), ("refused", 3))
        self.assertEqual(self.go({4: 0}), ("refused", 4))

    def test_a_large_file_gets_longer(self):
        self.assertEqual(self.go({}), ("slow", 22))
        self.assertEqual(self.go({50: 5}, size=50 * MB), ("there", 50))


class Command(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = str(Path(folder.name) / "chat.db")
        self.db = Db(self, path)
        self.db.msg(1)
        self.db.file(10, 1, "IMG_1.HEIC")
        self.imsg = type("I", (Imsg,), {"DB_PATH": path})
        self.app, self.locked, self.held = App([shown()], press=lambda label: self.db.loads(10, 5)), None, []

        @contextmanager
        def lock():
            if self.locked:
                raise self.locked
            self.held.append(True)
            yield
            self.held.append(False)
        self.ui = UI()
        self.ui.messages_ui_lock = lock
        self.log = mock.patch.object(tool.un, "LOG", str(Path(folder.name) / "download.log"))
        self.log.start()
        self.addCleanup(self.log.stop)

    def run_tool(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(tool.rx, "sibling", lambda name: self.imsg if name == "imsg" else self.ui), \
                mock.patch.object(tool, "Messages", lambda: self.app), redirect_stdout(out), redirect_stderr(err):
            code = tool.main(list(argv))
        return code, json.loads(out.getvalue()) if out.getvalue() else None, err.getvalue()

    def test_a_dry_run_opens_nothing(self):
        self.assertEqual(self.run_tool("--id", "10"), (0, {"ok": True, "result": "dry-run", "would": "download"}, ""))
        self.assertEqual((self.app.opened, self.held), ([], []))

    def test_downloaded_and_the_second_time_it_is_there(self):
        code, said, err = self.run_tool("--id", "10", "--yes")
        self.assertEqual((code, said["result"], err, self.held), (0, "downloaded", "", [True, False]))
        self.assertEqual(self.run_tool("--id", "10", "--yes")[1]["result"], "unchanged")
        self.assertEqual(self.held, [True, False])
        self.assertNotIn("IMG", Path(tool.un.LOG).read_text())

    def test_messages_is_not_left_in_its_loop(self):
        def press(label):
            self.db.loads(10, 5)
            self.app.loops = 3
        self.app.on_press = press
        calm = tool.calm
        with mock.patch.object(tool, "calm", lambda *args: calm(*args, sleep=lambda seconds: None)):
            self.assertEqual(self.run_tool("--id", "10", "--yes")[1]["result"], "downloaded")
        self.assertEqual((self.app.opened, self.held), (["GUID-1"] * 4, [True, False] * 4))     # the visit's, and three

    def test_the_file_is_there_even_when_the_loop_cannot_be_ended(self):
        def press(label):
            self.db.loads(10, 5)
            self.app.loops = 3
            self.locked = TimeoutError("Messages is busy with another Blip action")
        self.app.on_press = press
        self.assertEqual(self.run_tool("--id", "10", "--yes")[:2][0], 0)

    def test_a_loop_that_is_somebody_elses_is_left_alone(self):
        self.app.used, self.app.loops = True, 3
        self.assertEqual(self.run_tool("--id", "10", "--yes")[::2], (rx.EX_TEMPFAIL, "imsg-download: somebody is using Messages on the Mac\n"))
        self.assertEqual(self.app.opened, [])

    def test_one_already_on_its_way_is_only_waited_for(self):
        self.db.loads(10)
        wait = tool.wait_for
        with mock.patch.object(tool, "wait_for", lambda con, want: wait(con, want, sleep=lambda s: self.db.loads(10, 5))):
            self.assertEqual(self.run_tool("--id", "10", "--yes")[1]["result"], "downloaded")
        self.assertEqual((self.held, self.app.opened), ([], []))

    def test_what_stands_in_the_way_is_said(self):
        self.app.trusted = False
        code, said, err = self.run_tool("--id", "10", "--yes")
        self.assertEqual((code, said["code"], self.app.opened), (rx.EX_NOPERM, "accessibility", []))
        self.assertTrue(err.startswith("imsg-download: Accessibility is not granted"))
        self.locked = OSError("the Mac's screen is locked")
        self.assertEqual(self.run_tool("--id", "10", "--yes")[::2], (rx.EX_UNAVAILABLE, "imsg-download: the Mac's screen is locked\n"))
        self.locked = TimeoutError("Messages is busy with another Blip action")
        self.assertEqual(self.run_tool("--id", "10", "--yes")[0], rx.EX_TEMPFAIL)

    def test_an_id_is_digits(self):
        for bad in ("1 OR 1", "GUID-1", "", "1" * 19):
            self.assertEqual(self.run_tool("--id", bad)[0], rx.EX_USAGE)
        self.assertEqual(self.run_tool()[0], rx.EX_USAGE)


if __name__ == "__main__":
    unittest.main()
