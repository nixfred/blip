#!/usr/bin/env python3
"""imsg-typing unit tests on synthetic log lines, AX trees, and chat lists (no macOS needed)."""
from __future__ import annotations

import json
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path

HERE = Path(__file__).parent


def load(name: str):
    loader = SourceFileLoader("test_typing_" + name.replace("-", "_"), str(HERE / name))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    loader.exec_module(mod)
    return mod


tool = load("imsg-typing")


class LogClassification(unittest.TestCase):
    def test_classifies_real_macos_27_typing_log_events(self):
        start_lines = [
            json.dumps({"eventMessage": "   isTypingIndicator: YES"}),
            json.dumps({"eventMessage": "Chat item update only adds typing indicator, do not resort conversation list."}),
            json.dumps({"eventMessage": "-[IMGroupTypingTrackingController _addTyper:messageTime:] handle to add: <private>"}),
            json.dumps({"eventMessage": "Preparing for group typing avatar animation for incoming cell: <private>"}),
        ]
        stop_lines = [
            json.dumps({"eventMessage": "   isTypingIndicator: NO"}),
            json.dumps({"eventMessage": "Chat item update only removes typing indicator, do not resort conversation list."}),
            json.dumps({"eventMessage": "-[IMGroupTypingTrackingController _removeTyper:] handle to remove: <private>"}),
        ]
        ignore_lines = [
            "",
            "Filtering the log data using ...",
            "{not json",
            json.dumps({"eventMessage": "Removing scheduled typing timeout for matchingTimer.handle (null), handle: <private>"}),
            json.dumps({"eventMessage": "Message <private> is a typing message, not storing <private>"}),
            json.dumps({"eventMessage": "We received a call to remove a handle from typingHandles, but the there was no matching handle"}),
        ]
        for line in start_lines:
            self.assertEqual(tool.parse_log_event(line), "start", line)
        for line in stop_lines:
            self.assertEqual(tool.parse_log_event(line), "stop", line)
        for line in ignore_lines:
            self.assertIsNone(tool.parse_log_event(line), line)


class NormalizationAndLabels(unittest.TestCase):
    def test_strips_status_badges_and_clock_ticks_from_baseline(self):
        a = tool.normalize_desc_for_diff("Alex Rivera, See you at 5, 8:05 AM")
        b = tool.normalize_desc_for_diff("Unread, Alex Rivera, See you at 5, 8:06 AM")
        c = tool.normalize_desc_for_diff("Alex Rivera, See you at 5, Now")
        d = tool.normalize_desc_for_diff("Alex Rivera, See you at 5, 2m")
        self.assertEqual(a, ("alex rivera", "see you at 5"))
        self.assertEqual(a, b)
        self.assertEqual(a, c)
        self.assertEqual(a, d)

    def test_explicit_typing_label_ignores_contact_name_and_normal_messages(self):
        self.assertFalse(tool.has_explicit_typing_label({"desc": "Typing, Pinned"}))
        self.assertFalse(tool.has_explicit_typing_label({"desc": "Alex, I was typing a reply, 8:05 AM"}))
        self.assertTrue(tool.has_explicit_typing_label({"desc": "Alex, Typing…, 8:05 AM"}))
        self.assertTrue(tool.has_explicit_typing_label({"desc": "Alex, Typing…, Pinned"}))
        self.assertTrue(tool.has_explicit_typing_label({"desc": "Family Group, Sam is typing, 8:05 AM"}))
        self.assertTrue(tool.has_explicit_typing_label({"desc": "Family Group, Sam and Jo are typing, Pinned"}))
        self.assertTrue(tool.has_explicit_typing_label({
            "desc": "Alex, Pinned",
            "children": [{"id": "CKPinnedConversationTypingBubble", "desc": ""}],
        }))

    def test_transcript_typing_bubble_never_matches_real_message_rows(self):
        real_msg = [{"id": "", "desc": "Message, Typing…, 8:05 AM", "children": []}]
        self.assertFalse(tool.detect_transcript_typing(real_msg))
        typing_by_id = [
            {"id": "", "desc": "Message, Hey, 8:04 AM", "children": []},
            {"id": "CKTranscriptTypingIndicatorCell", "desc": "", "children": []},
        ]
        self.assertTrue(tool.detect_transcript_typing(typing_by_id))
        typing_by_desc = [
            {"id": "", "desc": "Message, Hey, 8:04 AM", "children": []},
            {"id": "", "desc": "Alex is typing", "children": []},
        ]
        self.assertTrue(tool.detect_transcript_typing(typing_by_desc))


class RowMapping(unittest.TestCase):
    def test_maps_pinned_and_unpinned_rows_by_position_and_name_fallback(self):
        pinned = [
            {"id": "+15551110001", "name": "Alice Smith", "pin_name": "", "aliases": ["+15551110001"]},
            {"id": "chat999", "name": "Weekend Crew", "pin_name": "Weekend Crew", "aliases": ["chat999"]},
        ]
        unpinned = [
            {"id": "+15552220001", "name": "Bob Jones", "pin_name": "", "aliases": ["+15552220001"]},
            {"id": "+15552220002", "name": "Cara Lee", "pin_name": "", "aliases": ["+15552220002"]},
            {"id": "+15552220003", "name": "Dan Park", "pin_name": "", "aliases": ["+15552220003"]},
        ]
        rows = [
            {"desc": "Alice Smith, Pinned"},
            {"desc": "Weekend Crew, Unread, Pinned"},
            {"desc": "Bob Jones, Hey there, 8:01 AM"},
            {"desc": "Cara Lee, Sounds good, 7:55 AM"},
        ]
        self.assertEqual(
            tool.map_rows_to_chats(rows, pinned, unpinned),
            ["+15551110001", "chat999", "+15552220001", "+15552220002"],
        )

        # Scrolled sidebar (Bob scrolled off top): name fallback resolves Cara and Dan cleanly
        scrolled_rows = [
            {"desc": "Alice Smith, Pinned"},
            {"desc": "Weekend Crew, Pinned"},
            {"desc": "Cara Lee, Sounds good, 7:55 AM"},
            {"desc": "Dan Park, On my way, 7:40 AM"},
        ]
        self.assertEqual(
            tool.map_rows_to_chats(scrolled_rows, pinned, unpinned),
            ["+15551110001", "chat999", "+15552220002", "+15552220003"],
        )


class TrackerStateMachine(unittest.TestCase):
    def setUp(self):
        self.mapped = ["+15551110001", "+15552220001"]
        self.db_dates = {"+15551110001": 1000, "+15552220001": 2000}
        self.idle_rows = [
            {"desc": "Alice, Pinned", "selected": False, "child_count": 0, "children": []},
            {"desc": "Bob, See you soon, 8:00 AM", "selected": True, "child_count": 0, "children": []},
        ]

    def test_detects_explicit_typing_label_and_clears_on_stop(self):
        tr = tool.TypingTracker(ttl_s=60.0)
        tr.set_baseline(self.idle_rows, self.mapped, self.db_dates)

        typing_rows = [
            {"desc": "Alice, Typing…, Pinned", "selected": False, "child_count": 0, "children": []},
            {"desc": "Bob, See you soon, 8:01 AM", "selected": True, "child_count": 0, "children": []},
        ]
        active, tags = tr.evaluate("start", typing_rows, self.mapped, [], self.db_dates, 100.0)
        self.assertEqual(active, ["+15551110001"])
        self.assertIn("match:ax-label", tags)

        # Clears when stop event arrives and AX returns to idle
        active2, tags2 = tr.evaluate("stop", self.idle_rows, self.mapped, [], self.db_dates, 105.0)
        self.assertEqual(active2, [])
        self.assertIn("cleared", tags2)

    def test_detects_language_agnostic_sidebar_diff_when_db_unchanged(self):
        tr = tool.TypingTracker(ttl_s=60.0)
        tr.set_baseline(self.idle_rows, self.mapped, self.db_dates)

        # Preview cleared/replaced by visual typing layer while chat.db did NOT advance
        mutated_rows = [
            {"desc": "Alice, Pinned", "selected": False, "child_count": 0, "children": []},
            {"desc": "Bob, 8:01 AM", "selected": True, "child_count": 0, "children": []},
        ]
        active, tags = tr.evaluate("start", mutated_rows, self.mapped, [], self.db_dates, 100.0)
        self.assertEqual(active, ["+15552220001"])
        self.assertIn("match:ax-diff", tags)

        # Real message lands in chat.db -> typing clears immediately
        newer_db = {"+15551110001": 1000, "+15552220001": 2005}
        sent_rows = [
            {"desc": "Alice, Pinned", "selected": False, "child_count": 0, "children": []},
            {"desc": "Bob, Just arrived!, 8:01 AM", "selected": True, "child_count": 0, "children": []},
        ]
        active2, tags2 = tr.evaluate("poll", sent_rows, self.mapped, [], newer_db, 103.0)
        self.assertEqual(active2, [])
        self.assertIn("msg-landed", tags2)

    def test_clock_tick_never_triggers_false_diff(self):
        tr = tool.TypingTracker(ttl_s=60.0)
        tr.set_baseline(self.idle_rows, self.mapped, self.db_dates)

        ticked_rows = [
            {"desc": "Alice, Pinned", "selected": False, "child_count": 0, "children": []},
            {"desc": "Bob, See you soon, 8:01 AM", "selected": True, "child_count": 0, "children": []},
        ]
        active, tags = tr.evaluate("start", ticked_rows, self.mapped, [], self.db_dates, 100.0)
        self.assertEqual(active, [])
        self.assertIn("no-match", tags)

    def test_detects_transcript_typing_cell_for_selected_chat_and_enforces_ttl(self):
        tr = tool.TypingTracker(ttl_s=60.0)
        tr.set_baseline(self.idle_rows, self.mapped, self.db_dates)

        transcript = [{"id": "CKTranscriptTypingIndicatorCell", "desc": "", "children": []}]
        active, tags = tr.evaluate("start", self.idle_rows, self.mapped, transcript, self.db_dates, 100.0)
        self.assertEqual(active, ["+15552220001"])
        self.assertIn("match:ax-transcript", tags)

        # Past TTL with no typing cell -> expires cleanly
        active2, tags2 = tr.evaluate("poll", self.idle_rows, self.mapped, [], self.db_dates, 161.0)
        self.assertEqual(active2, [])
        self.assertIn("ttl-expire", tags2)

    def test_baseline_message_literally_saying_typing_does_not_false_positive(self):
        tr = tool.TypingTracker(ttl_s=60.0)
        rows = [
            {"desc": "Alice, Typing…, 8:00 AM", "selected": False, "child_count": 0, "children": []},
            {"desc": "Bob, Hi, 8:00 AM", "selected": False, "child_count": 0, "children": []},
        ]
        tr.set_baseline(rows, self.mapped, self.db_dates)
        active, _ = tr.evaluate("start", rows, self.mapped, [], self.db_dates, 100.0)
        self.assertEqual(active, [])


class SiblingContract(unittest.TestCase):
    def test_uses_real_sibling_symbols(self):
        src = Path(__file__).with_name("imsg-typing").read_text()
        imsg = load("imsg")
        imsg_read = load("imsg-read")
        for attr in ("DB_PATH", "MESSAGE_SRC", "open_db", "pending_schedule_sql",
                     "pinned_chat_identifiers", "expand_pins_via_lookup",
                     "_group_cluster_map", "_cluster_pin_candidates", "pin_order_for",
                     "name_for"):
            self.assertTrue(hasattr(imsg, attr), f"imsg missing {attr}")
            self.assertIn(attr, src)
        self.assertNotIn("sqlite3.connect(", src)
        self.assertIn("os.getppid() == 1", src)
        self.assertTrue(hasattr(imsg_read, "screen_locked"))
        self.assertIn("screen_locked", src)

    def test_short_name_does_not_false_match_status_badges(self):
        al = {"id": "+15551230001", "name": "Al Smith"}
        ed = {"id": "+15551230002", "name": "Ed Jones"}
        # "Hide Alerts" contains "al" and "Pinned" contains "ed"; neither is the name segment
        self.assertFalse(tool._row_matches_chat("Hide Alerts, Pinned, Bob, 2:15 PM", al))
        self.assertFalse(tool._row_matches_chat("Pinned, Bob, 2:15 PM", ed))
        self.assertTrue(tool._row_matches_chat("Hide Alerts, Al Smith, 2:15 PM", al))
        self.assertTrue(tool._row_matches_chat("Pinned, Ed, 2:15 PM", ed))


if __name__ == "__main__":
    unittest.main()
