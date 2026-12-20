#!/usr/bin/env python3
"""Read-push acknowledgement tests; no Messages, AppleScript or real database."""
import contextlib
import importlib.machinery
import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch

loader = importlib.machinery.SourceFileLoader(
    "imsg_read_verification", str(Path(__file__).with_name("imsg-read")))
spec = importlib.util.spec_from_loader(loader.name, loader)
read = importlib.util.module_from_spec(spec)
loader.exec_module(read)


class ReadVerificationTests(unittest.TestCase):
    def report(self, before, after, clicked=True):
        out, err = io.StringIO(), io.StringIO()
        code = 0
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                read.report(before, after, clicked, "Mark All as Read")
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue(), err.getvalue()

    def test_partial_progress_is_not_acknowledged(self):
        code, out, err = self.report(3, 1)
        self.assertEqual(code, 75)
        self.assertEqual(out, "")
        self.assertIn("1 still unread", err)

    def test_unavailable_verification_is_not_acknowledged(self):
        for before, after in ((3, None), (None, None), (None, 1)):
            with self.subTest(before=before, after=after):
                code, out, err = self.report(before, after)
                self.assertEqual(code, 75)
                self.assertEqual(out, "")
                self.assertTrue(err)

    def test_zero_after_click_is_acknowledged(self):
        for before in (3, None):
            with self.subTest(before=before):
                code, out, err = self.report(before, 0)
                self.assertEqual(code, 0)
                self.assertTrue(out)
                self.assertEqual(err, "")

    def test_absent_menu_is_success_only_if_database_confirms_read(self):
        self.assertEqual(self.report(1, 0, clicked=False)[0], 0)
        self.assertEqual(self.report(1, 1, clicked=False)[0], 75)

    def test_initial_zero_does_not_mask_a_later_unread(self):
        self.assertEqual(self.report(0, 1)[0], 75)
        self.assertEqual(self.report(0, 0)[0], 0)

    def test_settle_waits_through_partial_progress(self):
        with patch.object(read, "unread_on_mac", side_effect=[2, 1, 0]) as count, \
                patch.object(read.time, "sleep"):
            self.assertEqual(read.settle(3), 0)
        self.assertEqual(count.call_count, 3)

    def test_settle_allows_transient_database_failures(self):
        with patch.object(read, "unread_on_mac", side_effect=[None, 0]), \
                patch.object(read.time, "sleep"):
            self.assertEqual(read.settle(None), 0)

    def test_settle_is_bounded_and_scoped_to_the_requested_chat(self):
        with patch.object(read, "unread_on_mac", return_value=1) as count, \
                patch.object(read.time, "sleep"):
            self.assertEqual(read.settle(3, "+15551234567", tries=4), 1)
        self.assertEqual(count.call_count, 4)
        count.assert_called_with("+15551234567")

    def test_cli_mark_all_waits_for_complete_verification(self):
        out = io.StringIO()
        with patch.object(read.sys, "argv", ["imsg-read", "--all"]), \
                patch.object(read, "ensure_messages", return_value=""), \
                patch.object(read, "accessibility", return_value=""), \
                patch.object(read, "unread_on_mac", side_effect=[3, 2, 0]) as count, \
                patch.object(read, "click", return_value=(True, "")) as click, \
                patch.object(read.time, "sleep"), \
                contextlib.redirect_stdout(out):
            read.main()
        click.assert_called_once_with("Mark All as Read")
        self.assertEqual(count.call_count, 3)
        self.assertIn("0 unread", out.getvalue())


class MinimizedWindow(unittest.TestCase):
    """#164: a minimized (or missing) Messages window keeps Mark All as Read disabled
    however long Messages is active, so every push exited 75. Synthetic: nothing opens."""

    def mark_all(self, state, clicks=((False, ""), (True, "")), unminimize_ok=True):
        order, osa_scripts = [], []

        def osa(script):
            osa_scripts.append(script)
            if script == read.WINDOW_STATE:
                return 0, state
            order.append("restore-window" if script == read.UNMINIMIZE else
                         "reopen" if script == read.REOPEN else
                         "reminimize" if script == read.REMINIMIZE else "osa")
            return (0 if unminimize_ok or script not in (read.UNMINIMIZE, read.REOPEN) else 1), ""

        def click(name):
            order.append("click")
            return clicks[min(order.count("click") - 1, len(clicks) - 1)]

        out, err = io.StringIO(), io.StringIO()
        code = 0
        with patch.object(read.sys, "argv", ["imsg-read", "--all"]), \
                patch.object(read, "ensure_messages", return_value=""), \
                patch.object(read, "accessibility", return_value=""), \
                patch.object(read, "unread_on_mac", side_effect=[1, 0, 0]), \
                patch.object(read, "click", side_effect=click), \
                patch.object(read, "osa", side_effect=osa), \
                patch.object(read, "frontmost", return_value="Previous app"), \
                patch.object(read, "wake_messages", side_effect=lambda: order.append("wake") or "Previous app"), \
                patch.object(read, "restore_front", side_effect=lambda prev: order.append("front:" + prev)), \
                patch.object(read.time, "sleep"), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                read.main()
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue(), err.getvalue(), order

    def test_a_minimized_window_is_restored_before_the_wake_and_minimized_again_after(self):
        code, out, _, order = self.mark_all("minimized")
        self.assertEqual(order, ["click", "restore-window", "wake", "click", "front:Previous app", "reminimize"])
        self.assertIn("0 unread", out)

    def test_a_visible_window_is_left_alone(self):
        code, out, _, order = self.mark_all("visible")
        self.assertEqual(order, ["click", "wake", "click", "front:Previous app"])

    def test_no_window_asks_messages_to_reopen_and_leaves_what_it_opened(self):
        code, out, _, order = self.mark_all("no-window")
        self.assertEqual(order, ["click", "reopen", "wake", "click", "front:Previous app"])
        self.assertNotIn("reminimize", order)

    def test_an_unreadable_window_state_changes_nothing(self):
        _, _, _, order = self.mark_all("")
        self.assertEqual(order, ["click", "wake", "click", "front:Previous app"])

    def test_an_answer_that_is_not_a_known_state_changes_nothing(self):
        # A System Events error text, a localized word, or a failed lookup must never
        # be taken for a state: only the three exact answers count, and only on exit 0.
        for code, out in ((0, "mimimized"), (0, "Minimized"), (0, "error: -1728"), (1, "minimized"), (1, "no-window")):
            with self.subTest(code=code, out=out), patch.object(read, "osa", return_value=(code, out)):
                self.assertEqual(read.window_state(), "")
        for state in ("visible", "minimized", "no-window"):
            with self.subTest(state=state), patch.object(read, "osa", return_value=(0, state)):
                self.assertEqual(read.window_state(), state)

    def test_a_restore_that_fails_is_not_undone(self):
        _, _, _, order = self.mark_all("minimized", unminimize_ok=False)
        self.assertEqual(order, ["click", "restore-window", "wake", "click", "front:Previous app"])

    def test_the_window_goes_back_even_when_the_click_fails(self):
        code, _, err, order = self.mark_all("minimized", clicks=((False, ""), (False, "boom")))
        self.assertEqual(code, 1)
        self.assertIn("boom", err)
        self.assertEqual(order[-2:], ["front:Previous app", "reminimize"])

    def test_the_window_goes_back_even_when_the_click_raises(self):
        order = []

        def click(name):
            order.append("click")
            if order.count("click") == 2:
                raise TimeoutError("osascript timed out")
            return False, ""

        def osa(script):
            if script == read.WINDOW_STATE:
                return 0, "minimized"
            order.append("reminimize" if script == read.REMINIMIZE else "restore-window")
            return 0, ""
        with patch.object(read.sys, "argv", ["imsg-read", "--all"]), \
                patch.object(read, "ensure_messages", return_value=""), \
                patch.object(read, "accessibility", return_value=""), \
                patch.object(read, "unread_on_mac", return_value=1), \
                patch.object(read, "click", side_effect=click), \
                patch.object(read, "osa", side_effect=osa), \
                patch.object(read, "wake_messages", return_value="Previous app"), \
                patch.object(read, "restore_front"), \
                patch.object(read.time, "sleep"), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(TimeoutError):
                read.main()
        self.assertEqual(order[-1], "reminimize")

    def test_a_menu_that_already_validates_never_looks_at_the_window(self):
        code, out, _, order = self.mark_all("minimized", clicks=((True, ""),))
        self.assertEqual(order, ["click"])

    def test_status_names_the_window_as_the_reason(self):
        for state, words in (("minimized", "window is minimized"), ("no-window", "no window open"),
                             ("visible", "active app")):
            with self.subTest(state=state):
                out = io.StringIO()

                def osa(script):
                    return (0, state) if script == read.WINDOW_STATE else (0, "false")
                with patch.object(read.sys, "argv", ["imsg-read", "--status"]), \
                        patch.object(read, "ensure_messages", return_value=""), \
                        patch.object(read, "accessibility", return_value=""), \
                        patch.object(read, "unread_on_mac", return_value=2), \
                        patch.object(read, "osa", side_effect=osa), \
                        contextlib.redirect_stdout(out):
                    with self.assertRaises(SystemExit) as ctx:
                        read.main()
                self.assertEqual(ctx.exception.code, 0)
                self.assertIn("ready but dormant", out.getvalue())
                self.assertIn(words, out.getvalue())


ENABLED = "enabled of menu item"
LISTING = "name of every menu item"
CONVERSATION_MENU = "Mark as Unread, Pin, missing value, Delete Conversation\u2026"


class MarkAllAbsent(unittest.TestCase):
    """macOS 14.8.9 has no Conversation > Mark All as Read. That is neither a disabled
    menu (75, wake and retry) nor an Accessibility failure (77/1): it is unsupported (76),
    reported without waking Messages, touching a window or opening a conversation."""

    def mark_all(self, lookup, listing=(0, CONVERSATION_MENU), unread=(3, 3)):
        scripts = []

        def osa(script):
            scripts.append(script)
            return listing if LISTING in script else lookup

        out, err, code = io.StringIO(), io.StringIO(), 0
        seen = {name: patch.object(read, name, return_value=ret) for name, ret in (
            ("wake_messages", "Previous app"), ("select_chat", ""), ("click_selected", (True, "")),
            ("bring_window_back", ""), ("frontmost", "Previous app"))}
        mocks = {name: p.start() for name, p in seen.items()}
        try:
            with patch.object(read.sys, "argv", ["imsg-read", "--all"]), \
                    patch.object(read, "ensure_messages", return_value=""), \
                    patch.object(read, "accessibility", return_value=""), \
                    patch.object(read, "unread_on_mac", side_effect=list(unread)), \
                    patch.object(read, "osa", side_effect=osa), \
                    patch.object(read, "restore_front"), \
                    patch.object(read.time, "sleep"), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try:
                    read.main()
                except SystemExit as exc:
                    code = exc.code
        finally:
            for p in seen.values():
                p.stop()
        return code, out.getvalue(), err.getvalue(), scripts, mocks

    def test_an_absent_item_is_unsupported_and_touches_nothing(self):
        code, out, err, scripts, mocks = self.mark_all((1, "execution error: Can't get menu item (-1728)"))
        self.assertEqual(code, read.EXIT_UNSUPPORTED)
        self.assertEqual(read.EXIT_UNSUPPORTED, 76)
        self.assertIn("unsupported", err)
        self.assertIn("nothing was clicked or selected", err)
        for name, mock in mocks.items():
            mock.assert_not_called()        # no wake, no selection, no window, no fallback
        # two System Events reads, no menu click and no second try
        self.assertEqual(len(scripts), 2)
        self.assertFalse(any("click menu item" in s for s in scripts))
        self.assertLess(len(err), 240)      # the collector keeps the last 240 characters

    def test_a_disabled_item_still_wakes_once_and_is_a_retry_not_unsupported(self):
        code, _, err, scripts, mocks = self.mark_all((0, "false"))
        self.assertEqual(code, 75)
        self.assertNotIn("unsupported", err)
        self.assertEqual(mocks["wake_messages"].call_count, 1)
        mocks["select_chat"].assert_not_called()
        self.assertFalse(any(LISTING in s for s in scripts))   # present: never asked what is missing

    def test_a_lone_1728_is_not_proof_when_the_menu_cannot_be_listed(self):
        for listing in ((1, "execution error (-1728)"), (0, ""), (0, "Pin"), (0, "missing value, missing value")):
            with self.subTest(listing=listing):
                code, _, err, _, mocks = self.mark_all((1, "Can't get menu item (-1728)"), listing=listing)
                self.assertEqual(code, 75)
                self.assertNotIn("unsupported", err)
                self.assertEqual(mocks["wake_messages"].call_count, 1)

    def test_a_menu_that_lists_the_item_is_not_unsupported(self):
        code, _, err, _, _ = self.mark_all((1, "(-1728)"), listing=(0, "Mark All as Read, Pin"))
        self.assertEqual(code, 75)
        self.assertNotIn("unsupported", err)

    def test_an_accessibility_failure_is_not_unsupported(self):
        code, _, err, scripts, mocks = self.mark_all((1, "osascript is not allowed assistive access (-25211)"))
        self.assertEqual(code, 1)
        self.assertIn("assistive", err)
        self.assertNotIn("unsupported", err)
        self.assertFalse(any(LISTING in s for s in scripts))
        mocks["wake_messages"].assert_not_called()

    def test_nothing_unread_never_looks_at_the_menu(self):
        code, out, _, scripts, _ = self.mark_all((1, "(-1728)"), unread=(0,))
        self.assertEqual(code, 0)
        self.assertIn("nothing unread", out)
        self.assertEqual(scripts, [])

    def test_status_says_unsupported_not_dormant(self):
        out = io.StringIO()
        osa = lambda s: (0, CONVERSATION_MENU) if LISTING in s else (1, "Can't get menu item (-1728)")
        with patch.object(read.sys, "argv", ["imsg-read", "--status"]), \
                patch.object(read, "ensure_messages", return_value=""), \
                patch.object(read, "accessibility", return_value=""), \
                patch.object(read, "unread_on_mac", return_value=2), \
                patch.object(read, "osa", side_effect=osa), \
                contextlib.redirect_stdout(out):
            with self.assertRaises(SystemExit) as ctx:
                read.main()
        self.assertEqual(ctx.exception.code, 0)
        self.assertIn("unsupported", out.getvalue())
        self.assertNotIn("dormant", out.getvalue())


class MarkAllReadDelaysAndArrivals(unittest.TestCase):
    """Verification when chat.db lags the click, when mail arrives meanwhile, and when two
    desktops push the same read. The Mac's own count is the only referee."""

    def run_all(self, counts, click=(True, "")):
        out, err, code = io.StringIO(), io.StringIO(), 0
        with patch.object(read.sys, "argv", ["imsg-read", "--all"]), \
                patch.object(read, "ensure_messages", return_value=""), \
                patch.object(read, "accessibility", return_value=""), \
                patch.object(read, "unread_on_mac", side_effect=list(counts)), \
                patch.object(read, "click", return_value=click) as clicked, \
                patch.object(read.time, "sleep"), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                read.main()
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue(), err.getvalue(), clicked

    def test_a_database_that_lags_the_click_is_75_then_the_retry_finds_nothing_to_do(self):
        # settle() polls 8 times: a write that lands later than that is NOT success...
        code, out, err, clicked = self.run_all([4] + [4] * 8)
        self.assertEqual(code, 75)
        self.assertIn("4 still unread", err)
        self.assertEqual(out, "")
        # ...and the retry (the collector keeps the intent) finds it written: no second click.
        code, out, _, clicked = self.run_all([0])
        self.assertEqual(code, 0)
        self.assertIn("nothing unread", out)
        clicked.assert_not_called()

    def test_a_database_that_catches_up_inside_the_wait_is_success(self):
        code, out, _, _ = self.run_all([4, 4, 4, 4, 4, 4, 0])
        self.assertEqual(code, 0)
        self.assertIn("marked (0 unread)", out)

    def test_mail_arriving_during_the_wait_is_never_called_read(self):
        code, out, err, _ = self.run_all([3, 3, 1, 1, 1, 1, 1, 1, 1])
        self.assertEqual(code, 75)
        self.assertIn("1 still unread", err)
        self.assertEqual(out, "")

    def test_two_desktops_pushing_the_same_read_converge(self):
        code, out, _, first = self.run_all([2, 0])               # desktop A marks both
        self.assertEqual((code, first.call_count), (0, 1))
        self.assertIn("marked (0 unread)", out)
        code, out, _, second = self.run_all([0])                 # desktop B finds the Mac already read
        self.assertEqual(code, 0)
        self.assertIn("nothing unread", out)
        second.assert_not_called()



if __name__ == "__main__":
    unittest.main()
