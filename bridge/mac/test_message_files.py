#!/usr/bin/env python3
"""A message's files are listed as Messages shows them, one entry for each. Synthetic rows only."""
import os
import sqlite3
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path


def load_imsg():
    loader = SourceFileLoader("blip_message_files_test", str(Path(__file__).with_name("imsg")))
    module = module_from_spec(spec_from_loader(loader.name, loader))
    loader.exec_module(module)
    return module


imsg = load_imsg()


def body(*guids, text="", places=None):
    """A typedstream body as far as it is read: its text, with a place for each file, and their guids."""
    said = ("\ufffc" * (len(guids) if places is None else places) + text).encode()
    return b"NSString\x01\x94\x84\x01+" + bytes([len(said)]) + said + b"\x00".join(g.encode() for g in guids)


class MessageFiles(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name
        self.con = sqlite3.connect(":memory:")
        self.addCleanup(self.con.close)
        self.con.row_factory = sqlite3.Row
        self.con.executescript("""
            CREATE TABLE message (
              ROWID INTEGER PRIMARY KEY, guid TEXT, date INTEGER DEFAULT 800000000000000000, is_from_me INTEGER DEFAULT 0,
              handle_id INTEGER DEFAULT 1, text TEXT, attributedBody BLOB, item_type INTEGER DEFAULT 0,
              associated_message_type INTEGER DEFAULT 0, associated_message_guid TEXT, date_read INTEGER DEFAULT 0,
              balloon_bundle_id TEXT, payload_data BLOB, thread_originator_guid TEXT, thread_originator_part TEXT,
              expressive_send_style_id TEXT, is_audio_message INTEGER DEFAULT 0);
            CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
            CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, guid TEXT, filename TEXT, transfer_name TEXT,
              mime_type TEXT, uti TEXT, total_bytes INTEGER DEFAULT 1);
            CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
            CREATE TABLE chat_recoverable_message_join (message_id INTEGER);
        """)

    def message(self, guid, blob=None, files=(), **cols):
        """`files`: (guid, name, whether the Mac still has it)."""
        row = {"guid": guid, "attributedBody": blob, **cols}
        mid = self.con.execute(f"INSERT INTO message ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})",
                               tuple(row.values())).lastrowid
        for name_of, name, there in files:
            path = os.path.join(self.folder, name_of)
            if there:
                Path(path).write_bytes(b"x")
            aid = self.con.execute("INSERT INTO attachment (guid, filename, transfer_name, mime_type) VALUES (?, ?, ?, 'image/jpeg')",
                                   (name_of, path, name)).lastrowid
            self.con.execute("INSERT INTO message_attachment_join VALUES (?, ?)", (mid, aid))
        return mid

    def enrich(self, mid):
        rows = list(self.con.execute(f"""SELECT m.*, associated_message_type AS assoc_type, associated_message_guid AS assoc_guid,
            thread_originator_guid AS orig_guid, thread_originator_part AS orig_part, expressive_send_style_id AS style_id
            FROM {imsg.MESSAGE_SRC} m WHERE ROWID = ?""", (mid,)))
        return imsg.enrich(self.con, rows, False)[1][mid]

    def shown(self, blob, *files):
        """The guids of the files a conversation lists for such a message."""
        self.con.executescript("DELETE FROM message; DELETE FROM attachment; DELETE FROM message_attachment_join")
        for left in Path(self.folder).iterdir():
            left.unlink()
        mid = self.message("M", blob, files)
        ids = [f["id"] for f in self.enrich(mid).get("attachments", [])]
        return [self.con.execute("SELECT guid FROM attachment WHERE ROWID = ?", (i,)).fetchone()[0] for i in ids]

    # one photo, two rows: the message's own is `own`, the other is named nowhere
    def test_a_photo_with_a_second_row_is_listed_once(self):
        for own, other, want in ((True, True, "own"), (True, False, "own"), (False, False, "own"), (False, True, "other")):
            for first in (0, 1):
                with self.subTest(own=own, other=other, first=first):
                    rows = [("own", "IMG_1.jpeg", own), ("other", "IMG_1.HEIC", other)]
                    self.assertEqual(self.shown(body("own"), *(rows if first == 0 else rows[::-1])), [want])

    def test_a_sent_file_kept_in_two_formats_is_one_file(self):
        self.assertEqual(self.shown(body("own"), ("own", "clip.MOV", True), ("other", "converted.mp4", True)), ["own"])

    def test_several_photos_each_find_their_own_second_row(self):
        rows = [("a", "1.png", False), ("b", "2.png", True), ("c", "3.png", False),
                ("a2", "1.heic", True), ("b2", "2.heic", True), ("c2", "3.HEIC", False)]
        self.assertEqual(self.shown(body("a", "b", "c"), *rows), ["a2", "b", "c"])

    def test_files_of_one_name_are_not_taken_for_each_other(self):
        rows = [("a", "Ann.vcf", True), ("b", "Ann.vcf", False), ("c", "Ann.vcf", True)]
        self.assertEqual(self.shown(body("a", "b", "c"), *rows), ["a", "b", "c"])
        rows += [("x", "Ann.vcf", False), ("y", "Ann.vcf", True)]
        self.assertEqual(self.shown(body("a", "b", "c"), *rows), ["a", "y", "c"])

    def test_a_row_that_belongs_to_nothing_is_left_out_unless_the_body_has_a_place_for_it(self):
        rows = [("a", "1.jpg", True), ("b", "2.jpg", True), ("x", "other.jpg", True)]
        self.assertEqual(self.shown(body("a", "b"), *rows), ["a", "b"])
        self.assertEqual(self.shown(body("a", "b", places=3), *rows), ["a", "b", "x"])

    def test_a_body_that_names_none_of_the_rows_still_lists_the_file_once(self):
        self.assertEqual(self.shown(body("gone"), ("x", "IMG_1.jpeg", False), ("y", "IMG_1.jpeg", True)), ["y"])
        self.assertEqual(self.shown(body("gone"), ("x", "IMG_1.jpeg", False)), ["x"])
        self.assertEqual(self.shown(body("card"), ("x", "1.heic", True), ("y", "2.heic", False)), ["x", "y"])

    def test_without_a_body_every_row_is_listed(self):
        self.assertEqual(self.shown(None, ("x", "IMG_1.jpeg", False), ("y", "IMG_1.jpeg", True)), ["x", "y"])

    def test_a_reply_quotes_the_photo_that_is_listed(self):
        self.message("P", body("own"), [("own", "IMG_1.jpeg", False), ("other", "IMG_1.HEIC", True)])
        reply = self.message("R", thread_originator_guid="P", thread_originator_part="0:0:1")
        self.assertEqual(self.enrich(reply)["reply_to"]["attachment"]["name"], "IMG_1.HEIC")
        self.assertEqual(set(self.enrich(reply)["reply_to"]), {"text", "from_me", "guid", "attachment"})


if __name__ == "__main__":
    unittest.main()
