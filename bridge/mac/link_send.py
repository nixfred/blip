"""Send a message with a link through Messages' own composer, so the link gets its card.

AppleScript sends a link as bare text: the row has no card data, and the other person is
shown "Tap to Load Preview" (macOS 27.3). Typed in the composer, the same message is split
by Messages itself into the words and the link, and the link carries its title and icon.

`send` answers "sent", "uncertain" (Return was pressed, chat.db does not say so) or "no".
Only "no" lets the caller send another way: nothing has left the field by then, and the
field is empty again. The text travels on stdin and is in no log.
"""
import importlib.machinery
import importlib.util
import json
import os
import re
import sqlite3
import subprocess
import time

CHAT_DB = os.path.expanduser("~/Library/Messages/chat.db")
CONFIRM_TRIES = 48
GONE_TRIES = 60
PARTS = 8

# Setting the field's value is not pasting: the clipboard would carry the words to other
# machines. Return goes to Messages' own process, never to whatever is in front.
JXA = r"""
ObjC.import("Foundation");
ObjC.import("CoreGraphics");
const se = Application("System Events");
const proc = se.processes.byName("Messages");
function safe(f, d) { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } }
function attr(el, name) { return safe(() => el.attributes.byName(name).value(), null); }
// The draft of the one conversation window, with nothing in front of it.
function field() {
  if (safe(() => proc.windows.length, 0) !== 1 || safe(() => proc.windows[0].sheets.length, 1) !== 0) return null;
  if (safe(() => proc.frontmost(), false) !== true) return null;
  const el = safe(() => proc.attributes.byName("AXFocusedUIElement").value(), null);
  return el && attr(el, "AXIdentifier") === "messageBodyField" ? el : null;
}
function value(el) { return String(safe(() => el.value(), "") || ""); }
function press(pid, code, flags) {
  for (const down of [true, false]) {
    const key = $.CGEventCreateKeyboardEvent(null, code, down);
    $.CGEventSetFlags(key, flags || 0);   // or it can carry a Command held elsewhere
    $.CGEventPostToPid(pid, key);
    delay(0.03);
  }
}
function main(q) {
  let el = null;
  for (let n = 0; n < 8 && !(el = field()); n++) delay(0.25);
  if (!el) return "no-field";
  if (q.step === "fill") {
    if (value(el) !== "") return "draft";
    // It names the service: anything else goes out as a text message, which has no card.
    if (attr(el, "AXPlaceholderValue") !== "iMessage") return "not-imessage";
    try { el.value = q.text; } catch (e) { return "refused"; }
    delay(q.wait);
    return value(field()) === q.text ? "ok" : "changed";
  }
  if (q.step === "clear") {
    if (value(el) === q.text) { el.value = ""; delay(0.2); }
    return value(el) === "" ? "ok" : "left";
  }
  if (value(el) !== q.text) return "changed";
  press(q.pid, 36);
  for (let n = 0; n < 12; n++) { delay(0.25); if (value(field()) !== q.text) return "pressed"; }
  return "stayed";
}
const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
main(JSON.parse(String(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding)))));
"""


def tool_module(name):
    loader = importlib.machinery.SourceFileLoader("blip_" + name.replace("-", "_"), os.path.join(os.path.dirname(os.path.abspath(__file__)), name))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    loader.exec_module(module)
    return module


def jxa(request):
    """The script's one word, or "" when it did not finish."""
    try:
        r = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", JXA],
                           input=json.dumps(request).encode(), capture_output=True, timeout=40)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return r.stdout.decode("utf-8", "replace").strip() if r.returncode == 0 else ""


def bare(text):
    return re.sub(r"\s+", "", text or "")


def landed(con, imsg, ids, baseline, text):
    """Whether rows of yours since `baseline` are this message, one or the parts Messages made of
    it: "" (no), "here", or "gone" once every one of them has left, or has failed."""
    marks = ",".join("?" * len(ids))
    rows = con.execute(
        f"""SELECT DISTINCT m.ROWID, m.text, m.attributedBody, m.is_sent, m.error FROM message m
              JOIN chat_message_join j ON j.message_id = m.ROWID JOIN chat c ON c.ROWID = j.chat_id
             WHERE m.ROWID > ? AND m.is_from_me = 1 AND m.item_type = 0 AND m.associated_message_type = 0
               AND lower(c.chat_identifier) IN ({marks}) ORDER BY m.ROWID""", (baseline, *sorted(ids))).fetchall()
    said, want = [bare(imsg.message_text(r)) for r in rows], bare(text)
    for i in range(len(said)):
        for n in range(1, PARTS + 1):
            if "".join(said[i:i + n]) == want:
                return "gone" if all(r["is_sent"] or r["error"] for r in rows[i:i + n]) else "here"
    return ""


def wait_until_gone(db, imsg, ids, baseline, text, pause):
    """The link leaves only when its card is made, seconds after the words, and until then its row
    has a time from before theirs. Saying "sent" now would show the two the wrong way round."""
    try:
        con = sqlite3.connect("file:" + db + "?mode=ro", uri=True, timeout=5)
        con.row_factory = sqlite3.Row
        try:
            for _ in range(GONE_TRIES):
                if landed(con, imsg, ids, baseline, text) == "gone":
                    return
                pause(0.25)
        finally:
            con.close()
    except sqlite3.Error:
        pass   # it is in chat.db: sent, whatever this could not read


def send(chat, text, read=None, imsg=None, run=jxa, pause=time.sleep, db=None, consent=None):
    """`chat` is a chat identifier: a handle, or a group's own id."""
    imsg = imsg or tool_module("imsg")
    db = db or CHAT_DB
    how, ids, baseline = type_and_send(chat, text, read or tool_module("imsg-read"), imsg, run, pause, db, consent=consent)
    if how == "sent":   # Messages is free again: this only looks
        wait_until_gone(db, imsg, ids, baseline, text, pause)
    return how


def type_and_send(chat, text, read, imsg, run, pause, db, consent=None):
    ids, baseline = set(), 0
    try:
        lock = read.messages_ui_lock()
        lock.__enter__()
    except (OSError, TimeoutError):   # a locked screen, or another Blip action
        return "no", ids, baseline
    pressed = False
    try:
        # Check System Events Automation consent before ensure_messages(), which already calls
        # System Events and would otherwise trigger an unattended TCC dialog (finding #36).
        check = consent if consent is not None else getattr(read, "system_events_consent", None)
        if check is None:
            check = tool_module("imsg-react").system_events_consent
        if check() or read.ensure_messages() or read.accessibility():
            return "no", ids, baseline
        previous = read.frontmost()
        con = None
        try:
            if read.select_chat(chat):
                return "no", ids, baseline
            ids = read.selection_ids(chat)
            con = sqlite3.connect("file:" + db + "?mode=ro", uri=True, timeout=5)
            con.row_factory = sqlite3.Row
            baseline = con.execute("SELECT COALESCE(MAX(ROWID), 0) FROM message").fetchone()[0]
            pid = read.messages_pid()
            if not pid:
                return "no", ids, baseline
            filled = run({"step": "fill", "text": text, "wait": 0.8})
            if filled in ("no-field", "draft", "not-imessage", "refused"):
                return "no", ids, baseline
            if filled != "ok" or read.selection_is(ids) is not True:
                run({"step": "clear", "text": text})
                return "no", ids, baseline
            pressed = True
            said = run({"step": "send", "text": text, "pid": pid})
            if said in ("no-field", "changed"):   # it looked, and pressed nothing
                pressed = False
                run({"step": "clear", "text": text})
                return "no", ids, baseline
            for _ in range(CONFIRM_TRIES):
                if landed(con, imsg, ids, baseline, text):
                    return "sent", ids, baseline
                pause(0.25)
            if said == "stayed":
                run({"step": "clear", "text": text})   # or the next one finds a draft
            return "uncertain", ids, baseline
        finally:
            if con is not None:
                con.close()
            read.restore_front(previous)
    except Exception:
        return ("uncertain" if pressed else "no"), ids, baseline
    finally:
        lock.__exit__(None, None, None)
