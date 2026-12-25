"""`imsg attachment --poster`: a video's first frame instead of the video.

Quick Look and sips are stand-ins on PATH: what is held is what is asked of them, what reaches stdout, and
that nothing is left in $TMPDIR whichever way it ends.
"""
from __future__ import annotations

import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

IMSG = Path(__file__).with_name("imsg")
QUICKLOOK = """#!/bin/sh
echo "$@" >> "$CALLS"
while [ $# -gt 1 ]; do [ "$1" = -o ] && out=$2; shift; done
[ -n "$NO_PICTURE" ] || printf png > "$out/$(basename "$1").png"
"""
SIPS = """#!/bin/sh
[ -n "$SIPS_FAILS" ] && exit 1
for last; do :; done
printf '\\377\\330\\377jpeg' > "$last"
"""


class VideoPoster(unittest.TestCase):
    def setUp(self) -> None:
        holder = tempfile.TemporaryDirectory(prefix="blip-poster-test-")
        self.addCleanup(holder.cleanup)
        self.home = Path(holder.name)
        store = self.home / "Library/Messages/Attachments/aa"
        store.mkdir(parents=True)
        (store / "clip.mov").write_bytes(b"the whole video")
        (store / "photo.jpg").write_bytes(b"a photo")
        db = self.home / "Library/Messages/chat.db"
        con = sqlite3.connect(db)
        con.executescript("""
            CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, item_type INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0);
            CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, filename TEXT, transfer_name TEXT, mime_type TEXT, uti TEXT, is_sticker INTEGER DEFAULT 0);
            CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
            CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER);
            CREATE TABLE chat_recoverable_message_join (chat_id INTEGER, message_id INTEGER);
            INSERT INTO message (ROWID, guid) VALUES (1, 'a');
            INSERT INTO message_attachment_join VALUES (1, 1), (1, 2);
        """)
        for rowid, name, mime in ((1, "clip.mov", "video/quicktime"), (2, "photo.jpg", "image/jpeg")):
            con.execute("INSERT INTO attachment (ROWID, filename, transfer_name, mime_type) VALUES (?, ?, ?, ?)",
                        (rowid, str(store / name), name, mime))
        con.commit()
        con.close()
        tools = self.home / "tools"
        tools.mkdir()
        for name, text in (("qlmanage", QUICKLOOK), ("sips", SIPS)):
            (tools / name).write_text(text)
            (tools / name).chmod(0o755)
        self.tmp = self.home / "tmp"
        self.tmp.mkdir()
        self.calls = self.home / "calls"
        self.env = {**os.environ, "HOME": str(self.home), "TMPDIR": str(self.tmp), "CALLS": str(self.calls),
                    "PATH": f"{tools}:{os.environ['PATH']}"}

    def run_imsg(self, *args, **env):
        return subprocess.run([sys.executable, str(IMSG), "attachment", *args], capture_output=True,
                              env={**self.env, **env}, timeout=30)

    def test_a_video_gives_its_first_frame(self) -> None:
        got = self.run_imsg("1", "--poster", "--max-dim", "800")
        self.assertEqual(got.returncode, 0, got.stderr)
        self.assertEqual(got.stdout, b"\xff\xd8\xffjpeg")
        self.assertIn("-t -s 800", self.calls.read_text())
        self.assertEqual(list(self.tmp.iterdir()), [])

    def test_without_the_flag_it_is_the_video(self) -> None:
        self.assertEqual(self.run_imsg("1").stdout, b"the whole video")

    def test_only_a_video_has_one(self) -> None:
        got = self.run_imsg("2", "--poster")
        self.assertNotEqual(got.returncode, 0)
        self.assertEqual(got.stdout, b"")

    def test_no_picture_is_an_error_and_leaves_nothing(self) -> None:
        for env in ({"NO_PICTURE": "1"}, {"SIPS_FAILS": "1"}):
            got = self.run_imsg("1", "--poster", **env)
            self.assertNotEqual(got.returncode, 0)
            self.assertEqual(got.stdout, b"")
            self.assertEqual(list(self.tmp.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
