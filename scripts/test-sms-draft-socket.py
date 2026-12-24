#!/usr/bin/env python3
"""Isolated real Quickshell socket + URI launcher integration (requires Quickshell and Bun)."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

repo = Path(__file__).resolve().parents[1]
source = (repo / "BarWidget.qml").read_text()
start = source.index("  Loader {", source.index("property bool smsLinkBodies"))
socket = source[start:source.index("  readonly property string smsLinksOff", start)]
with tempfile.TemporaryDirectory(prefix="blip-sms-") as tmp:
    d = Path(tmp)
    run = d / "run"
    run.mkdir(mode=0o700)
    fake = d / "bin"
    fake.mkdir()
    home = d / "home"
    home.mkdir()
    shutil.copy2(repo / "SmsDraft.mjs", d)
    shutil.copy2(repo / "sms-draft-socket.ts", d)
    (d / "shell.qml").write_text('''import QtQuick
import Quickshell
import Quickshell.Io
import "SmsDraft.mjs" as SmsDraft
Scope {
 id: root
 property bool leader: true
 property bool smsLinks: true
 property bool smsLinkBodies: true
 readonly property string collectorPath: decodeURIComponent(Qt.resolvedUrl("collector.ts").toString().slice(7))
 property int calls: 0
 function openSmsDraft(draft) {
   if (draft.digits !== "15551234567" || draft.body !== "Hello ☀") return "kept"
   if (++calls !== 1) return "kept"
   console.log("SMS_DRAFT_SOCKET_PASS")
   return "shown"
 }
''' + socket + "\n}\n")
    # Never contact the real shell or send a notification. Only fictional inputs.
    for name in ("omarchy-shell", "qs", "notify-send"):
        f = fake / name
        f.write_text("#!/bin/sh\nexit 99\n")
        f.chmod(0o700)
    env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(home / ".config"),
               XDG_CACHE_HOME=str(home / ".cache"), XDG_DATA_HOME=str(home / ".local/share"),
               XDG_STATE_HOME=str(home / ".local/state"), XDG_RUNTIME_DIR=str(run),
               WAYLAND_DISPLAY="synthetic", QT_QPA_PLATFORM="offscreen", QT_QUICK_BACKEND="software")
    env.pop("HYPRLAND_INSTANCE_SIGNATURE", None)
    env["PATH"] = str(fake) + os.pathsep + env["PATH"]
    path = run / ("blip-sms-draft-" + hashlib.md5(b"synthetic").hexdigest()[:16] + ".sock")
    log = d / "log"
    with log.open("w+") as out:
        proc = subprocess.Popen(["quickshell", "-n", "-p", str(d)], env=env, stdout=out, stderr=out)
        try:
            for _ in range(60):
                if path.is_socket() or proc.poll() is not None:
                    break
                time.sleep(.05)
            assert path.is_socket(), log.read_text()
            command = ["bun", str(repo / "sms-link.ts"), "sms:+15551234567?&body=Hello%20%E2%98%80"]
            first = subprocess.run(command, env=env, capture_output=True, text=True, timeout=5)
            assert first.returncode == 0, (first.returncode, log.read_text())
            second = subprocess.run(command, env=env, capture_output=True, text=True, timeout=5)
            assert second.returncode == 77, (second.returncode, log.read_text())
            assert log.read_text().count("SMS_DRAFT_SOCKET_PASS") == 1
            print("SMS URI -> private Quickshell socket passed; second draft kept, no normal IPC.")
        finally:
            proc.terminate()
            proc.wait(timeout=5)
