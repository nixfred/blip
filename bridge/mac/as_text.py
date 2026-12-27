"""Make a text of a message that has yet to arrive, the way Messages itself does it.

Messages has an action for it on the bubble: "Send as Text Message", or "Send as SMS" on an RCS message. It stays one
message, on every device, and its pictures go with it. AppleScript can only send the words a second time, which is what
`imsg-send --as-text` does when nothing could be pressed here: the screen is locked, or this macOS has no such action.

chat.db is the referee: the message's own row becomes a text, dated now. A press it does not show is not repeated.
"""
import re
import time
from contextlib import closing

from link_send import tool_module

ACTIONS = {"iMessage": "Send as Text Message", "RCS": "Send as SMS"}
NUMBER = re.compile(r"\+?[0-9]{3,15}")
TURN_SECONDS = 15.0     # for Messages to make a text of it (measured: 1 s after the press)
TAKE_SECONDS = 15.0     # and for the iPhone to take that (1.5 s)


def row_of(con, imsg, guid):
    return con.execute(imsg.base_select(con) + " WHERE m.guid = ?", (guid,)).fetchone()


def instead(guid, act=True, imsg=None, un=None, ui=None, perform=None, consent=None,
            sleep=time.sleep, monotonic=time.monotonic):
    """What became of the message, in `how`: "sent"; "unchanged", when it has arrived or is a text already; "failed",
    when the text was refused (`why`); "uncertain", when it was pressed and chat.db does not show it; or "no": nothing
    was pressed, for the reason in `why`. Then `words` can go to the number in `to` another way, unless there are
    files, and `was` says how the message went. Without `act` it is "would" at best."""
    imsg = imsg or tool_module("imsg")
    with closing(imsg.open_db()) as con:
        row = row_of(con, imsg, guid)
        if row is None:
            return {"how": "no", "why": "that message is not there any more"}
        waiting = lambda: imsg.undelivered(con, row_of(con, imsg, guid))
        if not waiting():
            return {"how": "unchanged"}
        if not NUMBER.fullmatch(row["chat_identifier"] or ""):
            return {"how": "no", "why": "only a message to a phone number can go as a text message"}
        if not act:
            return {"how": "would"}
        un = un or tool_module("imsg-unsend")     # which finds a bubble and makes sure of its conversation
        try:
            how, why = press(con, imsg, row, waiting, un, ui or tool_module("imsg-read"), perform or un.rx.perform,
                             consent or un.rx.system_events_consent, sleep, monotonic)
        except un.Stop as stop:
            how, why = "no", stop.why
        except OSError as error:                  # a locked screen, or Messages busy with another Blip action (TimeoutError)
            how, why = "no", str(error)
        if how != "no":
            return {"how": how, "why": why}
        if not waiting():
            return {"how": "unchanged"}
        files = con.execute("SELECT 1 FROM message_attachment_join WHERE message_id = ?", (row["ROWID"],)).fetchone()
        whole = un.rx._is_url_balloon(row) or not (files or row["balloon_bundle_id"])
        return {"how": how, "why": why, "words": imsg.message_text(row).strip() if whole else "",
                "to": row["chat_identifier"], "was": row["service"]}


def press(con, imsg, row, waiting, un, ui, perform, consent, sleep, monotonic):
    """The one press, with the conversation on screen, and what chat.db says of it."""
    rx, guid = un.rx, row["guid"]

    def until(done, seconds):
        end = monotonic() + seconds
        while not done(row_of(con, imsg, guid)):
            if monotonic() >= end:
                return False
            sleep(0.25)
        return True

    with ui.messages_ui_lock():
        target = rx.resolve(con, imsg, guid, [])
        why = consent() or ui.ensure_messages() or ui.accessibility()
        if why:
            return "no", why
        front = ui.frontmost()
        try:
            why = ui.select_chat(target["chat"])
            if why:
                return "no", why
            un.still_selected(ui, target)
            if not waiting():                     # it arrived while Messages was opening the conversation
                return "unchanged", ""
            action = ACTIONS[row["service"]]
            said = perform(target, action, deadline=monotonic() + rx.RUN_LIMIT)
            if not said.get("ok") and said.get("error") not in rx.MAYBE_PERFORMED:
                return "no", rx.failure(said, action).why
            if not until(lambda r: r is None or r["service"] != row["service"], TURN_SECONDS):
                return "uncertain", ""
            until(lambda r: r is None or r["is_sent"] or r["error"], TAKE_SECONDS)
            now = row_of(con, imsg, guid)
            refused = now is not None and now["error"] and not now["is_sent"]
            return ("failed", f"Messages error {now['error']}") if refused else ("sent", "")
        finally:
            ui.restore_front(front)
