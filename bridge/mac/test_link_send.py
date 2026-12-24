#!/usr/bin/env python3
"""link_send.py with a stand-in Messages: what is pressed, what is not, and what the caller may do next."""
import contextlib
import os
import sqlite3
import sys
import tempfile
import types
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import link_send

LINK = "https://example.com/a"
TEXT = "look " + LINK
CHAT = "+15550100001"


def world(rows=(), said=None, chat=CHAT, **over):
    """Runs one send. `rows` land when Return is pressed; `said` replaces a step's answer."""
    said, steps = said or {}, []
    folder = tempfile.mkdtemp()
    db = os.path.join(folder, "chat.db")
    con = sqlite3.connect(db)
    con.executescript("""CREATE TABLE message (text, attributedBody, is_from_me, item_type, associated_message_type, is_sent, error);
        CREATE TABLE chat (chat_identifier); CREATE TABLE chat_message_join (chat_id, message_id);
        INSERT INTO chat VALUES ('+15550100001'), ('+15550100002');""")

    def add(text, mine=1, where=1, sent=1, error=0):
        cur = con.execute("INSERT INTO message VALUES (?, NULL, ?, 0, 0, ?, ?)", (text, mine, sent, error))
        con.execute("INSERT INTO chat_message_join VALUES (?, ?)", (where, cur.lastrowid))
        con.commit()
    add("look"), add(LINK)   # the same words, sent before

    @contextlib.contextmanager
    def lock():
        if over.get("locked"):
            raise OSError("locked")
        yield
    front = []
    looks = list(over.get("selected", [True]))
    read = types.SimpleNamespace(
        messages_ui_lock=lock, ensure_messages=lambda: "", accessibility=lambda: over.get("denied", ""),
        frontmost=lambda: "Notes", restore_front=front.append, select_chat=lambda c: over.get("unselected", ""),
        selection_ids=lambda c: {c.lower()}, selection_is=lambda ids: looks.pop(0), messages_pid=lambda: 7)

    def run(request):
        steps.append(request["step"])
        if request["step"] == "send" and "send" not in said:
            for r in rows:
                add(*r)
        answer = said.get(request["step"], {"fill": "ok", "send": "pressed", "clear": "ok"}[request["step"]])
        if isinstance(answer, Exception):
            raise answer
        return answer
    imsg = types.SimpleNamespace(message_text=lambda r: r["text"])
    held = []

    def pause(_seconds):
        world.pauses += 1
        held.append(bool(front))   # Messages was given back before this wait
        if world.pauses == over.get("gone_after"):
            con.execute("UPDATE message SET is_sent = 1")
            con.commit()
    world.pauses = 0
    how = link_send.send(chat, TEXT, read=read, imsg=imsg, run=run, pause=pause, db=db,
                         consent=lambda: over.get("consent", ""))
    world.held = held
    con.close()
    return how, steps, front


class LinkSend(unittest.TestCase):
    def test_words_and_link_as_messages_splits_them(self):
        self.assertEqual(world([("look",), (LINK,)]), ("sent", ["fill", "send"], ["Notes"]))

    def test_it_is_sent_when_the_link_has_left_too(self):
        late = [("look",), (LINK, 1, 1, 0)]
        self.assertEqual(world(late, gone_after=5)[0], "sent")
        self.assertEqual((world.pauses, world.held), (5, [True] * 5))
        self.assertEqual(world(late)[0], "sent")             # a card that takes for ever is still a sent message
        self.assertEqual(world.pauses, link_send.GONE_TRIES)
        world([("look",), (LINK, 1, 1, 0, 22)])
        self.assertEqual(world.pauses, 0)                     # it failed: nothing to wait for

    def test_one_row_is_the_message_too(self):
        self.assertEqual(world([(TEXT,)])[0], "sent")

    def test_only_its_own_rows_confirm_it(self):
        for rows in ([], [("look",)], [("look", 1, 2), (LINK, 1, 2)], [("look", 0), (LINK, 0)], [(LINK,), ("look",)]):
            self.assertEqual(world(rows)[0], "uncertain", rows)

    def test_nothing_is_typed_unless_the_conversation_is_open(self):
        for over in ({"locked": True}, {"consent": "not yet"}, {"denied": "no"}, {"unselected": "another one"}):
            self.assertEqual(world(**over)[:2], ("no", []), over)

    def test_a_field_that_will_not_do_is_left_alone(self):
        for why in ("no-field", "draft", "not-imessage", "refused"):
            self.assertEqual(world(said={"fill": why})[:2], ("no", ["fill"]), why)

    def test_what_was_typed_is_taken_back_before_another_way_is_tried(self):
        self.assertEqual(world(said={"fill": "changed"})[:2], ("no", ["fill", "clear"]))
        self.assertEqual(world(said={"fill": ""})[:2], ("no", ["fill", "clear"]))
        self.assertEqual(world(selected=[False])[:2], ("no", ["fill", "clear"]))
        self.assertEqual(world(selected=[None])[:2], ("no", ["fill", "clear"]))
        self.assertEqual(world(said={"send": "changed"})[:2], ("no", ["fill", "send", "clear"]))

    def test_after_return_it_never_says_no(self):
        self.assertEqual(world(said={"send": ""})[0], "uncertain")
        self.assertEqual(world(said={"send": RuntimeError("gone")})[0], "uncertain")
        self.assertEqual(world(said={"send": "stayed"})[:2], ("uncertain", ["fill", "send", "clear"]))

    def test_the_words_are_not_in_the_script(self):
        self.assertNotIn("argv", link_send.JXA)
        self.assertIn("readDataToEndOfFile", link_send.JXA)


if __name__ == "__main__":
    unittest.main()
