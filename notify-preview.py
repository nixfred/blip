#!/usr/bin/python3 -I
"""One desktop notification that carries message text (`notify_preview=on` or `keep`).

notify-send takes its text as arguments, which any local program can read, so this takes JSON on stdin and calls the
notification service itself. `transient` asks the service not to keep it: Omarchy then writes it to no file. With
`keep` it is left out, and `open` is what a click on the kept notification runs. Waits
until the notification closes and prints `default` when it was clicked, as `notify-send --wait` does.
Exit 3: nothing was shown, and the caller sends its fixed label. Errors never quote the input.
"""
import json
import signal
import sys

MAX_INPUT = 16384
MAX_BODY = 300


def clean(value, limit, lines=False):
    """Plain text: no control characters, and no direction overrides that could reorder the card."""
    text = value if isinstance(value, str) else ""
    text = "".join(c if c.isprintable() or (lines and c == "\n") or c == "\u200d" else " " if c.isspace() else "" for c in text).strip()
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


def escape(text):
    """A body is markup to the service."""
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def request(raw):
    """stdin → (title, body, hints), or None."""
    try:
        given = json.loads(raw)
    except ValueError:
        return None
    if len(raw) > MAX_INPUT or not isinstance(given, dict):
        return None
    title, body = clean(given.get("title"), 120), clean(given.get("body"), MAX_BODY, lines=True)
    picture = given.get("picture")
    if not title or not body:
        return None
    hints = {} if given.get("keep") is True else {"transient": True}
    if isinstance(picture, str) and picture.startswith("/"):
        hints["image-path"] = picture
    if given.get("keep") is True and isinstance(given.get("open"), str) and given["open"].startswith("["):
        hints["omarchy-exec-argv"] = given["open"]
    return title, escape(body), hints


def main():
    asked = request(sys.stdin.buffer.read(MAX_INPUT + 1).decode("utf-8", "replace"))
    if asked is None:
        return 3
    try:
        from gi.repository import Gio, GLib
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    except Exception:
        return 3
    title, body, wanted = asked
    loop, shown = GLib.MainLoop(), {"id": None, "clicked": False}
    name = "org.freedesktop.Notifications"
    path = "/org/freedesktop/Notifications"

    def heard(_bus, _sender, _path, _interface, signal_name, parameters):
        if shown["id"] is None or parameters.unpack()[0] != shown["id"]:
            return
        if signal_name == "ActionInvoked":
            shown["clicked"] = shown["clicked"] or parameters.unpack()[1] == "default"
            if shown["clicked"]:
                loop.quit()
        elif signal_name == "NotificationClosed":
            loop.quit()

    # Signals are delivered by the loop, so none is lost between the answer and `shown`.
    bus.signal_subscribe(name, name, None, path, None, Gio.DBusSignalFlags.NONE, heard)
    hints = {key: GLib.Variant("b" if value is True else "s", value) for key, value in wanted.items()}
    try:
        answer = bus.call_sync(name, path, name, "Notify",
                               GLib.Variant("(susssasa{sv}i)", ("Blip", 0, "mail-message-new", title, body,
                                                                ["default", "Open"], hints, 8000)),
                               GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 5000, None)
    except GLib.Error as error:
        # No answer in time may still be a notification on screen: a second one would repeat it.
        return 0 if error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.TIMED_OUT) else 3
    shown["id"] = answer.unpack()[0]
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, loop.quit)
    loop.run()
    if shown["clicked"]:
        print("default", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
