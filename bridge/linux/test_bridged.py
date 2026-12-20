#!/usr/bin/env python3
"""blip-bridged: socket trust, deadlines, and filter parity with the shim.

No network, no Mac. The ssh child is a stand-in with real pipes that the test
plays the Mac's side of (silent, half-open, or answering), the socket tests
use temporary directories, and the parity test runs the real shim against a
fake ssh that only records what it would have sent."""
from __future__ import annotations

import json
import os
import shlex
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path

HERE = Path(__file__).parent


def load():
    loader = SourceFileLoader("blip_bridged", str(HERE / "blip-bridged"))
    spec = spec_from_loader(loader.name, loader)
    assert spec is not None
    mod = module_from_spec(spec)
    sys.modules[loader.name] = mod
    loader.exec_module(mod)
    return mod


bridged = load()
UID = os.getuid()

# kill() gives a channel real seconds to close on its own before anything
# signals it. The fake peer agrees the instant it is asked, so the suite must
# not sit through the real graces.
bridged.CHANNEL_EOF_GRACE = 0.05
bridged.CHANNEL_TERM_GRACE = 0.05
bridged.CHANNEL_KILL_GRACE = 0.05


def conf(**overrides) -> dict:
    base = {"host": "you@your-mac", "key": "/nonexistent/blip_ed25519",
            "remote_bin": "$HOME/.blip/bin", "python": "python3",
            "hide_spam": "", "hide_unknown": ""}
    base.update(overrides)
    return base


# ------------------------------------------------------------ the fake Mac

class FakeProc:
    """The ssh child, minus ssh: two real pipes. `mode` is what the Mac does:
    "silent" reads stdin but never speaks, "stall" says ready and then nothing,
    "serve" answers every request line with a frame echoing the request,
    "wedged" ignores a closed stdin (the stalled channel kill() exists for —
    only signals reach it), "stubborn" ignores SIGTERM as well.

    A dead channel is `dead` with the reason in `status` and any signal it took
    in `signals`, and only then reaps. That is the whole point of these tests:
    a teardown that has to fall back to a signal is a channel whose connection
    is being dropped rather than closed."""

    def __init__(self, mode: str) -> None:
        self.mode = mode
        to_child_r, to_child_w = os.pipe()
        from_child_r, from_child_w = os.pipe()
        self.stdin = os.fdopen(to_child_w, "wb", buffering=0)
        self.stdout = os.fdopen(from_child_r, "rb", buffering=0)
        self._peer_in = os.fdopen(to_child_r, "rb", buffering=0)
        self._peer_out = os.fdopen(from_child_w, "wb", buffering=0)
        self.dead = threading.Event()
        self.signals: list[str] = []
        self.status = 0
        self.reaped = False
        self.requests: list[dict] = []
        if mode in ("stall", "serve", "wedged", "stubborn"):
            self._peer_out.write(b"ready\n")
        if mode == "serve":
            threading.Thread(target=self._serve, daemon=True).start()
        elif mode in ("stall", "silent"):
            threading.Thread(target=self._drain_stdin, daemon=True).start()

    def _drain_stdin(self) -> None:
        """A Mac-side `imsg serve` reads stdin until EOF and exits: closing
        stdin is a teardown the peer agrees to."""
        try:
            for _ in self._peer_in:
                pass
        except OSError:
            pass
        self._die(0)

    def _serve(self) -> None:
        try:
            for line in self._peer_in:
                req = json.loads(line)
                self.requests.append(req)
                body = json.dumps(req).encode()
                self._peer_out.write(json.dumps({"status": 0, "len": len(body)}).encode() + b"\n" + body)
        except (OSError, ValueError):
            pass
        self._die(0)

    def _die(self, status: int) -> None:
        self.status = status
        self._peer_in.close()
        self._peer_out.close()
        self.dead.set()

    def poll(self):
        return self.status if self.dead.is_set() else None

    def terminate(self) -> None:
        self.signals.append("terminate")
        if self.mode != "stubborn":
            self._die(-15)

    def kill(self) -> None:
        self.signals.append("kill")
        self._die(-9)

    def wait(self, timeout=None):
        if not self.dead.wait(5 if timeout is None else timeout):
            raise subprocess.TimeoutExpired("ssh", timeout)
        self.reaped = True
        return self.status


class Spawner:
    """popen= for Channel: hands out FakeProcs in the given modes, in order."""

    def __init__(self, *modes: str) -> None:
        self.modes = list(modes)
        self.procs: list[FakeProc] = []
        self.commands: list[list[str]] = []

    def __call__(self, cmd, **_kw):
        self.commands.append(cmd)
        proc = FakeProc(self.modes.pop(0) if self.modes else "serve")
        self.procs.append(proc)
        return proc


def payload(argv=("--json", "recent", "5")) -> bytes:
    return json.dumps({"argv": list(argv)}).encode() + b"\n"


# ------------------------------------------------------------ deadlines

class Deadlines(unittest.TestCase):
    def test_network_loss_sleep_then_wake_rechecks_without_replay(self):
        spawn = Spawner("stall", "silent", "serve")
        channel = bridged.Channel(popen=spawn, spawn_timeout=0.5)
        self.addCleanup(channel.kill)
        for request in (payload(), payload(("--json", "session"))):
            with self.assertRaises(bridged.ChannelTimeout):
                channel.request(request, conf(), time.monotonic() + 0.3)
            self.assertIsNone(channel.proc)
        health = ("--json", "session", "--health")
        answer = channel.request(payload(health), conf(), time.monotonic() + 5)
        self.assertEqual(json.loads(answer.split(b"\n", 1)[1])["argv"], list(health))
        self.assertTrue(all(p.reaped for p in spawn.procs[:2]))
        self.assertEqual(len(spawn.procs), 3)

    def test_a_silent_peer_at_spawn_is_torn_down_and_reaped(self):
        spawn = Spawner("silent")
        ch = bridged.Channel(popen=spawn, spawn_timeout=0.2)
        t0 = time.monotonic()
        with self.assertRaises(bridged.ChannelTimeout):
            ch.request(payload(), conf(), time.monotonic() + 5)
        self.assertLess(time.monotonic() - t0, 2)
        self.assertTrue(spawn.procs[0].dead.is_set())
        self.assertTrue(spawn.procs[0].reaped)
        self.assertIsNone(ch.proc)

    def test_a_peer_that_goes_quiet_mid_request_costs_one_deadline(self):
        # ready, then a half-open link: the reply never comes. Before, the
        # header read blocked forever and held the slot.
        spawn = Spawner("stall")
        ch = bridged.Channel(popen=spawn)
        t0 = time.monotonic()
        with self.assertRaises(bridged.ChannelTimeout):
            ch.request(payload(), conf(), time.monotonic() + 0.3)
        self.assertLess(time.monotonic() - t0, 2)
        self.assertTrue(spawn.procs[0].dead.is_set() and spawn.procs[0].reaped)
        self.assertIsNone(ch.proc)

    def test_the_next_request_reconnects(self):
        spawn = Spawner("stall", "serve")
        ch = bridged.Channel(popen=spawn)
        self.addCleanup(ch.kill)
        with self.assertRaises(bridged.ChannelTimeout):
            ch.request(payload(), conf(), time.monotonic() + 0.2)
        reply = ch.request(payload(), conf(), time.monotonic() + 5)
        head, body = reply.split(b"\n", 1)
        self.assertEqual(json.loads(head)["status"], 0)
        self.assertEqual(json.loads(body)["argv"], ["--json", "recent", "5"])
        self.assertEqual(len(spawn.procs), 2)
        self.assertTrue(spawn.procs[0].dead.is_set())
        self.assertFalse(spawn.procs[1].dead.is_set())
        # and the live channel is reused, not respawned
        ch.request(payload(), conf(), time.monotonic() + 5)
        self.assertEqual(len(spawn.procs), 2)

    def test_a_peer_that_hangs_up_is_an_error_not_a_hang(self):
        spawn = Spawner("stall")
        ch = bridged.Channel(popen=spawn)
        ch._spawn(conf(), time.monotonic() + 5)
        spawn.procs[0]._peer_out.close()
        with self.assertRaises(bridged.ChannelError):
            ch.request(payload(), conf(), time.monotonic() + 5)
        self.assertIsNone(ch.proc)

    def test_an_implausible_header_takes_the_channel_down(self):
        spawn = Spawner("stall")
        ch = bridged.Channel(popen=spawn)
        ch._spawn(conf(), time.monotonic() + 5)
        spawn.procs[0]._peer_out.write(b'{"status":0,"len":"lots"}\n')
        with self.assertRaises(bridged.ChannelError):
            ch.request(payload(), conf(), time.monotonic() + 5)
        self.assertTrue(spawn.procs[0].dead.is_set())

    def test_only_one_complete_reply_can_be_consumed_per_request(self):
        for meta, body in (
            ({"len": 0}, b""),
            ({"status": True, "len": 0}, b""),
            ({"status": -1, "len": 0}, b""),
            ({"status": 256, "len": 0}, b""),
            ({"status": 0, "len": False}, b""),
            ({"status": 0, "len": "2"}, b"[]"),
            ({"status": 0, "len": 2.5}, b"[]"),
            ({"status": 0, "len": 2}, b"[]extra"),
        ):
            with self.subTest(meta=meta):
                spawn = Spawner("stall")
                ch = bridged.Channel(popen=spawn)
                self.addCleanup(ch.kill)
                ch._spawn(conf(), time.monotonic() + 2)
                ch.buf.extend(json.dumps(meta).encode() + b"\n" + body)
                with self.assertRaises(bridged.ChannelError):
                    ch.request(payload(), conf(), time.monotonic() + 2)
                self.assertIsNone(ch.proc)
                self.assertEqual(ch.buf, b"")

    def test_header_limit_applies_when_newline_arrives_in_the_same_read(self):
        ch = bridged.Channel(popen=Spawner("stall"))
        ch.buf.extend(b"123456789\n")
        with self.assertRaises(bridged.ChannelError):
            ch._read_line(time.monotonic() + 2, limit=8)

    def test_an_edited_bridge_conf_respawns_the_channel(self):
        spawn = Spawner("serve", "serve")
        ch = bridged.Channel(popen=spawn)
        self.addCleanup(ch.kill)
        ch.request(payload(), conf(), time.monotonic() + 5)
        ch.request(payload(), conf(host="other@your-mac"), time.monotonic() + 5)
        self.assertEqual(len(spawn.procs), 2)
        self.assertTrue(spawn.procs[0].dead.is_set())
        self.assertIn("other@your-mac", spawn.commands[1])

    def test_the_serve_channel_carries_keepalives_and_a_connect_timeout(self):
        cmd = bridged.ssh_command(conf())
        self.assertIn("ServerAliveInterval=10", cmd)
        self.assertIn("ServerAliveCountMax=2", cmd)
        self.assertIn(f"ConnectTimeout={bridged.CONNECT_TIMEOUT}", cmd)
        self.assertEqual(cmd[-2:], ["you@your-mac",
                                    "PATH=/opt/homebrew/bin:/usr/local/bin:$PATH python3 $HOME/.blip/bin/imsg serve"])

    def test_the_dedicated_key_channel_refuses_agent_keys(self):
        # An agent-held key outranks -i, would get a shell instead of
        # blip-dispatch, and `imsg serve` would run unconfined.
        with tempfile.NamedTemporaryFile() as key:
            cmd = bridged.ssh_command(conf(key=key.name))
        self.assertIn("IdentityAgent=none", cmd)
        self.assertEqual(cmd[-1], "imsg serve")

    def test_a_channel_owns_its_connection_and_is_never_a_mux_client(self):
        # ControlMaster/ControlPersist makes ssh fork a mux master and
        # re-parent IT to init, so the pid we track is only a client: kill()
        # then leaves the master — and the `imsg serve` behind it, blocked on a
        # stdin the master still holds — alive on the Mac forever. ControlPath
        # has to be named ("none" is how ssh says no sharing): blip-setup puts
        # `ControlMaster auto` and a ControlPath in the Host block of
        # ~/.ssh/config, so leaving the option out means a mux, not no mux.
        for label, c in (("general key", conf()), ("dedicated key", conf(key=__file__))):
            with self.subTest(label):
                cmd = bridged.ssh_command(c)
                self.assertIn("ControlPath=none", cmd)
                self.assertIn("ControlMaster=no", cmd)
                self.assertFalse([a for a in cmd if a.startswith("ControlPersist")],
                                 f"{label}: a persisted master outlives every kill we make")
                self.assertFalse([a for a in cmd if a.startswith("ControlPath=") and a != "ControlPath=none"])


class Teardown(unittest.TestCase):
    """How a channel dies decides what is left on the Mac: close it and the
    remote process, its sshd-session and the connection all go. Signal it and
    the TCP session is dropped — which only works because a channel owns its
    connection rather than riding a mux (see the test above)."""

    def channel(self, mode: str) -> tuple:
        spawn = Spawner(mode)
        ch = bridged.Channel(popen=spawn)
        ch._spawn(conf(), time.monotonic() + 5)
        return ch, spawn.procs[0]

    def test_kill_closes_stdin_and_never_needs_a_signal(self):
        ch, proc = self.channel("serve")
        ch.kill()
        self.assertEqual(proc.signals, [])          # EOF was enough
        self.assertEqual((proc.status, proc.reaped), (0, True))

    def test_a_channel_that_ignores_eof_is_terminated(self):
        ch, proc = self.channel("wedged")
        ch.kill()
        self.assertEqual(proc.signals, ["terminate"])
        self.assertTrue(proc.reaped)

    def test_a_channel_that_ignores_SIGTERM_is_killed(self):
        ch, proc = self.channel("stubborn")
        ch.kill()
        self.assertEqual(proc.signals, ["terminate", "kill"])
        self.assertEqual((proc.status, proc.reaped), (-9, True))

    def test_killing_an_empty_channel_is_a_no_op(self):
        bridged.Channel(popen=Spawner("serve")).kill()


class FakeConn:
    """A connection the accept loop is deciding about. Nothing is read from it;
    what matters is whether the loop handed it over or closed it unheard."""

    def __init__(self, tag: int) -> None:
        self.tag = tag
        self.closed = False

    def close(self) -> None:
        self.closed = True


class FakeServer:
    """`script` is one entry per accept(): a FakeConn to hand out, or an
    exception to raise (socket.timeout is the lull an idle daemon sits in).
    Running out of script raises socket.timeout forever, which is what a quiet
    daemon sees — so a test that expects more accepts than it queued fails on
    its assertions instead of spinning."""

    def __init__(self, script=()) -> None:
        self.script = list(script)
        self.timeout = None

    def settimeout(self, seconds) -> None:
        self.timeout = seconds

    def accept(self):
        if self.script:
            step = self.script.pop(0)
            if isinstance(step, BaseException):
                raise step
            return (step, ("local", 0))
        raise socket.timeout()


class ItsOwnLifetime(unittest.TestCase):
    """A daemon that outlives the widget that started it keeps answering on the
    socket with stale code, and keeps Mac channels the next daemon cannot
    claim. A shell restart does not always signal us, so both the signals we
    do get and the parent we lost have to end us the same way."""

    def test_losing_our_parent_is_detected(self):
        self.assertFalse(bridged.parent_gone(4321, getppid=lambda: 4321))
        self.assertTrue(bridged.parent_gone(4321, getppid=lambda: 1))

    def test_a_busy_daemon_notices_a_gone_parent_on_the_very_next_request(self):
        # The check used to live on the accept timeout alone, so a daemon
        # orphaned while requests kept arriving lived until they paused — and
        # a shell reload can land between two requests. It keeps answering on
        # the socket the new widget's daemon is binding, which is the state
        # this whole guard exists to end.
        state = {"parent": 4321, "checks": 0}
        served = []

        def getppid() -> int:
            state["checks"] += 1
            return state["parent"]

        def on_client(conn) -> None:
            served.append(conn.tag)
            if len(served) == 2:
                state["parent"] = 1          # the reload lands mid-traffic

        conns = [FakeConn(i) for i in range(4)]
        srv = FakeServer(conns)
        self.assertEqual(
            bridged.accept_loop(srv, 4321, on_client, getppid=getppid), "parent")
        self.assertEqual(served, [0, 1])     # the third request is never served
        self.assertTrue(conns[2].closed)     # ...it is dropped, not answered
        self.assertFalse(conns[3].closed)    # never accepted at all
        self.assertEqual(state["checks"], 3)  # asked after every accept
        self.assertEqual(srv.timeout, 30.0)   # and the quiet path stays bounded

    def test_a_quiet_daemon_still_leaves_when_its_parent_goes(self):
        def never(conn):                     # nothing is queued to accept
            self.fail("a connection nobody offered")

        reason = bridged.accept_loop(FakeServer(), 4321, never,
                                     getppid=lambda: 1, idle_exit=999,
                                     timeout=0.05)
        self.assertEqual(reason, "parent")

    def test_a_quiet_daemon_with_a_living_owner_leaves_on_the_idle_timer(self):
        def never(conn):
            self.fail("a connection nobody offered")

        t = iter([0.0, 999.0])
        reason = bridged.accept_loop(FakeServer(), 4321, never,
                                     getppid=lambda: 4321, idle_exit=10.0,
                                     clock=lambda: next(t), timeout=0.05)
        self.assertEqual(reason, "idle")

    def test_traffic_keeps_flowing_and_the_idle_timer_resets(self):
        served = []
        t = iter([0.0, 0.1, 0.2, 999.0])
        reason = bridged.accept_loop(FakeServer([FakeConn(0), FakeConn(1),
                                                 socket.timeout()]),
                                     4321, lambda conn: served.append(conn.tag),
                                     getppid=lambda: 4321, idle_exit=10.0,
                                     clock=lambda: next(t), timeout=0.05)
        self.assertEqual(reason, "idle")
        self.assertEqual(served, [0, 1])     # lulls are measured from the last one

    def test_a_signal_unwinds_instead_of_stranding_channels(self):
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            with self.subTest(sig=sig):
                self.assertRaises(SystemExit, bridged._quit_on_signal, sig, None)

    def test_the_signals_are_actually_installed(self):
        wanted = {}
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            wanted[sig] = signal.getsignal(sig)
        bridged.install_exit_handlers()
        try:
            for sig, before in wanted.items():
                self.assertIsNot(signal.getsignal(sig), before)
        finally:
            for sig, handler in wanted.items():
                signal.signal(sig, handler)


class PoolLimits(unittest.TestCase):
    def pool(self, *modes, max_queued=0):
        spawn = Spawner(*modes)
        pool = bridged.Pool(size=2, max_queued=max_queued, channel=lambda: bridged.Channel(popen=spawn))
        self.addCleanup(pool.shutdown)
        return pool, spawn

    def stuck_pair(self, pool, hold: float):
        threads = [threading.Thread(target=bridged.answer,
                                    args=(b'{"argv":["--json","recent","5"]}', pool, lambda: conf(), hold))
                   for _ in range(2)]
        for t in threads:
            t.start()
        deadline = time.monotonic() + 2
        while pool.free and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertEqual(pool.free, [])
        return threads

    def test_two_stuck_requests_turn_the_third_away_at_once(self):
        pool, _ = self.pool("stall", "stall", "serve", "serve")
        threads = self.stuck_pair(pool, 0.5)
        t0 = time.monotonic()
        reply = bridged.answer(b'{"argv":["--json","recent","5"]}', pool, lambda: conf(), 5)
        self.assertLess(time.monotonic() - t0, 0.3)
        self.assertTrue(json.loads(reply.split(b"\n", 1)[0])["fallback"])
        for t in threads:
            t.join(3)
        # the stalls were killed and their slots came back
        self.assertEqual(len(pool.free), 2)
        reply = bridged.answer(b'{"argv":["--json","recent","5"]}', pool, lambda: conf(), 5)
        self.assertEqual(json.loads(reply.split(b"\n", 1)[0]), {"status": 0, "len": len(reply.split(b"\n", 1)[1])})

    def test_a_queued_client_waits_one_deadline_not_forever(self):
        pool, _ = self.pool("stall", "stall", max_queued=1)
        threads = self.stuck_pair(pool, 2)
        t0 = time.monotonic()
        reply = bridged.answer(b'{"argv":["--json","recent","5"]}', pool, lambda: conf(), 0.3)
        self.assertLess(time.monotonic() - t0, 1.5)
        self.assertTrue(json.loads(reply.split(b"\n", 1)[0])["fallback"])
        for t in threads:
            t.join(4)

    def test_a_fallback_frame_is_never_command_output(self):
        frame = bridged.fallback_frame("every channel is busy")
        head, body = frame.split(b"\n", 1)
        meta = json.loads(head)
        self.assertEqual(meta, {"fallback": True, "status": 75, "len": len(body)})


# ------------------------------------------------------------ filter parity

class FilterParity(unittest.TestCase):
    """The fast path must send imsg exactly the argv the shim sends."""

    VARIANTS = [
        "", "hide_spam=on\n", "hide_unknown=on\n", "hide_spam=on\nhide_unknown=on\n",
        "hide_spam = ON # x\n", "hide_spam='yes'\n", 'hide_unknown="1"\n', "hide_spam=true\n",
        "hide_spam=on\nhide_spam=off\n", "hide_spam=maybe\n", "# hide_spam=on\n", "hide_spam=\n",
    ]

    def shim_argv(self, tmp: str, conf_text: str, args: list[str]) -> list[str]:
        """What the real shim would run on the Mac, read back from a fake ssh."""
        shutil.copy(HERE / "blip-shim", os.path.join(tmp, "imsg"))
        os.chmod(os.path.join(tmp, "imsg"), 0o755)
        log = os.path.join(tmp, "ssh.log")
        with open(os.path.join(tmp, "ssh"), "w") as fh:
            fh.write(f'#!/bin/sh\nfor a in "$@"; do last="$a"; done\nprintf "%s" "$last" > "{log}"\n')
        os.chmod(os.path.join(tmp, "ssh"), 0o755)
        with open(os.path.join(tmp, "bridge.conf"), "w") as fh:
            fh.write(f"host=you@your-mac\nkey={tmp}/no-key\n{conf_text}")
        env = {"PATH": f"{tmp}:/usr/bin:/bin", "HOME": tmp,
               "BLIP_BRIDGE_CONF": os.path.join(tmp, "bridge.conf")}
        subprocess.run([os.path.join(tmp, "imsg"), *args], env=env, check=True)
        with open(log) as fh:
            words = shlex.split(fh.read())
        return words[words.index("$HOME/.blip/bin/imsg") + 1:]

    def test_each_bridge_conf_filters_the_fast_path_as_the_shim_does(self):
        args = ["--json", "chats", "300"]
        for text in self.VARIANTS:
            with self.subTest(conf=text), tempfile.TemporaryDirectory() as tmp:
                slow = self.shim_argv(tmp, text, args)
                env = {"HOME": tmp, "BLIP_BRIDGE_CONF": os.path.join(tmp, "bridge.conf")}
                req = bridged.build_request(json.dumps({"argv": args}).encode(), bridged.read_conf(env))
                self.assertEqual(json.loads(req)["argv"], slow)

    def test_a_filter_turned_on_reaches_the_next_request(self):
        # The shim reads bridge.conf on every call; so does the daemon.
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "bridge.conf")
            env = {"HOME": tmp, "BLIP_BRIDGE_CONF": path}
            with open(path, "w") as fh:
                fh.write("host=you@your-mac\n")
            spawn = Spawner("serve")
            pool = bridged.Pool(size=1, channel=lambda: bridged.Channel(popen=spawn))
            self.addCleanup(pool.shutdown)
            src = lambda: bridged.read_conf(env)
            bridged.answer(b'{"argv":["--json","chats","300"]}', pool, src)
            with open(path, "a") as fh:
                fh.write("hide_spam=on\nhide_unknown=on\n")
            bridged.answer(b'{"argv":["--json","chats","300"]}', pool, src)
            self.assertEqual([r["argv"] for r in spawn.procs[0].requests], [
                ["--json", "chats", "300"],
                ["--hide-spam", "--hide-unknown", "--json", "chats", "300"],
            ])

    def test_stdin_stays_out_of_argv(self):
        req = json.loads(bridged.build_request(
            b'{"argv":["--json","search","--stdin"],"stdin":"secret words"}', conf(hide_spam="on")))
        self.assertEqual(req["stdin"], "secret words")
        self.assertNotIn("secret words", " ".join(req["argv"]))

    def test_a_malformed_request_falls_back(self):
        for line in (b"not json", b'{"argv":"--json"}', b'{"argv":[1]}', b'{"argv":[],"stdin":3}', b"[]"):
            reply = bridged.answer(line, bridged.Pool(size=1), lambda: conf())
            self.assertTrue(json.loads(reply.split(b"\n", 1)[0])["fallback"], line)

    def test_the_mac_host_override_matches_the_shim(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = {"HOME": tmp, "BLIP_BRIDGE_CONF": os.path.join(tmp, "none"), "BLIP_MAC_HOST": "you@other-mac"}
            self.assertEqual(bridged.read_conf(env)["host"], "you@other-mac")


class ShimTransport(unittest.TestCase):
    """The shim multiplexes one-shot calls, where a warm round trip of ~47 ms
    is the whole point. It must NEVER multiplex the long-lived watcher: a mux
    is a process ssh forks and re-parents to init, so when the widget stops
    the watcher (liveness kill, sleep/wake, leader change, shell reload) the
    killed ssh client leaves the master holding that channel open — with the
    inherited stdin fd, so the remote `imsg watch`, which blocks by design, is
    immortal on the Mac. The widget restarts the watcher on every hiccup,
    which is how a gateway ran out of sshd process slots and started refusing
    ssh from every host."""

    def ssh_argv_logger(self, tmp: str) -> str:
        """The fake ssh used by ssh_args."""
        log = os.path.join(tmp, "ssh.log")
        with open(os.path.join(tmp, "ssh"), "w") as fh:
            fh.write(f'#!/bin/sh\nprintf "%s\\n" "$@" > "{log}"\n')
        os.chmod(os.path.join(tmp, "ssh"), 0o755)
        return log

    def ssh_args(self, args: list[str], dedicated_key: bool = True) -> list[str]:
        """The options the real shim would pass to ssh, read back from a fake
        ssh that only records them."""
        with tempfile.TemporaryDirectory() as tmp:
            shutil.copy(HERE / "blip-shim", os.path.join(tmp, "imsg"))
            os.chmod(os.path.join(tmp, "imsg"), 0o755)
            log = self.ssh_argv_logger(tmp)
            key = os.path.join(tmp, "blip_ed25519")
            if dedicated_key:
                with open(key, "w") as fh:
                    fh.write("not a real key\n")
            else:
                key = os.path.join(tmp, "no-key")     # blip-setup never enrolled it
            with open(os.path.join(tmp, "bridge.conf"), "w") as fh:
                fh.write(f"host=you@your-mac\nkey={key}\n")
            env = {"PATH": f"{tmp}:/usr/bin:/bin", "HOME": tmp,
                   "BLIP_BRIDGE_CONF": os.path.join(tmp, "bridge.conf")}
            subprocess.run([os.path.join(tmp, "imsg"), *args], env=env, check=True)
            with open(log) as fh:
                return [shlex.split(line)[0] for line in fh if line.strip()]

    def ssh_parent_comm(self, args: list[str]) -> str:
        """WHO runs ssh. A wrapper in between is the bug: whatever starts the
        shim stops the process it started, bash forwards nothing to its child,
        and an orphaned ssh goes on holding the Mac's session open."""
        with tempfile.TemporaryDirectory() as tmp:
            shutil.copy(HERE / "blip-shim", os.path.join(tmp, "imsg"))
            os.chmod(os.path.join(tmp, "imsg"), 0o755)
            log = os.path.join(tmp, "ssh.log")
            with open(os.path.join(tmp, "ssh"), "w") as fh:
                fh.write(f'#!/bin/sh\ncat /proc/$PPID/comm > "{log}" 2>/dev/null\n')
            os.chmod(os.path.join(tmp, "ssh"), 0o755)
            with open(os.path.join(tmp, "bridge.conf"), "w") as fh:
                fh.write(f"host=you@your-mac\nkey={tmp}/no-key\n")
            env = {"PATH": f"{tmp}:/usr/bin:/bin", "HOME": tmp,
                   "BLIP_BRIDGE_CONF": os.path.join(tmp, "bridge.conf")}
            subprocess.run([os.path.join(tmp, "imsg"), *args], env=env, check=True)
            with open(log) as fh:
                return fh.read().strip()

    def test_the_watcher_is_not_behind_a_wrapper(self):
        # exec, so the stop lands on ssh itself and the Mac's session goes.
        self.assertNotEqual(self.ssh_parent_comm(["watch"]), "bash")

    def test_a_one_shot_call_keeps_the_shim_to_translate_its_exit_code(self):
        self.assertEqual(self.ssh_parent_comm(["--json", "recent", "5"]), "bash")

    def test_a_one_shot_call_rides_the_warm_mux(self):
        args = self.ssh_args(["--json", "recent", "5"])
        self.assertIn("ControlMaster=auto", args)
        self.assertIn("ControlPersist=10m", args)

    def test_the_watcher_never_rides_a_mux(self):
        args = self.ssh_args(["watch"])
        self.assertIn("ControlMaster=no", args)
        self.assertIn("ControlPath=none", args)
        self.assertFalse([a for a in args if a.startswith("ControlPersist")])

    def test_the_watcher_drops_the_mux_on_the_general_key_path_too(self):
        # blip-setup writes `ControlMaster auto` + ControlPath into the Host
        # block of ~/.ssh/config, so "no mux" has to be said out loud there too.
        args = self.ssh_args(["watch"], dedicated_key=False)
        self.assertIn("ControlPath=none", args)
        self.assertNotIn("ControlMaster=auto", args)

    def test_a_query_that_happens_to_say_watch_still_multiplexes(self):
        # Only the subcommand decides: a search for the word "watch" is not a
        # watcher, and it would lose its warm connection for nothing.
        args = self.ssh_args(["--json", "search", "watch"])
        self.assertIn("ControlMaster=auto", args)

    def test_a_flag_before_the_watch_subcommand_still_drops_the_mux(self):
        args = self.ssh_args(["--json", "--rich", "watch"])
        self.assertIn("ControlPath=none", args)


# ------------------------------------------------------------ socket trust

class SocketTrust(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        os.chmod(self.tmp, 0o700)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def env(self, base=None):
        return {"XDG_RUNTIME_DIR": base or self.tmp}

    def test_a_private_runtime_dir_is_used_and_blip_is_made_0700(self):
        d = bridged.runtime_dir(self.env())
        self.assertEqual(d, os.path.join(self.tmp, "blip"))
        self.assertEqual(stat.S_IMODE(os.lstat(d).st_mode), 0o700)

    def test_a_shared_base_is_refused(self):
        os.chmod(self.tmp, 0o755)
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged.runtime_dir(self.env())

    def test_an_existing_open_blip_dir_is_refused_not_adopted(self):
        os.mkdir(os.path.join(self.tmp, "blip"))
        os.chmod(os.path.join(self.tmp, "blip"), 0o777)
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged.runtime_dir(self.env())

    def test_a_symlinked_blip_dir_is_refused(self):
        real = os.path.join(self.tmp, "elsewhere")
        os.mkdir(real, 0o700)
        os.symlink(real, os.path.join(self.tmp, "blip"))
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged.runtime_dir(self.env())

    def test_a_directory_owned_by_someone_else_is_refused(self):
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged.runtime_dir(self.env(), uid=UID + 1)

    def test_a_relative_runtime_dir_is_refused(self):
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged.runtime_dir({"XDG_RUNTIME_DIR": "relative/dir"})

    def test_the_tmp_fallback_refuses_a_precreated_directory(self):
        # /tmp/blip-<uid> is a name anyone can take first. makedirs(exist_ok)
        # used to adopt it; now its mode (and owner) decide.
        planted = os.path.join(self.tmp, f"blip-{UID}")
        os.mkdir(planted)
        os.chmod(planted, 0o777)
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged.runtime_dir({}, tmp_root=self.tmp)
        os.rmdir(planted)
        os.symlink(self.tmp, planted)
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged.runtime_dir({}, tmp_root=self.tmp)

    def test_the_tmp_fallback_creates_its_own_private_tree(self):
        d = bridged.runtime_dir({}, tmp_root=self.tmp)
        self.assertEqual(d, os.path.join(self.tmp, f"blip-{UID}", "blip"))
        for level in (os.path.dirname(d), d):
            self.assertEqual(stat.S_IMODE(os.lstat(level).st_mode), 0o700)

    def test_something_other_than_our_socket_is_never_claimed(self):
        path = os.path.join(bridged.runtime_dir(self.env()), "bridge.sock")
        with open(path, "w") as fh:
            fh.write("not a socket")
        with self.assertRaises(bridged.UntrustedRuntime):
            bridged._claim_socket(path, UID)
        self.assertTrue(os.path.exists(path))

    def test_a_stale_socket_is_replaced_and_a_live_one_is_left_alone(self):
        path = os.path.join(bridged.runtime_dir(self.env()), "bridge.sock")
        srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        old = os.umask(0o077)
        try:
            srv.bind(path)
        finally:
            os.umask(old)
        srv.listen(1)
        self.assertFalse(bridged._claim_socket(path, UID))     # live: we are the second copy
        srv.close()
        self.assertTrue(bridged._claim_socket(path, UID))      # stale: removed
        self.assertFalse(os.path.exists(path))

    def test_a_peer_with_another_uid_gets_nothing(self):
        a, b = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        b.sendall(b'{"argv":["--json","recent","5"]}\n')

        class NoPool:
            called = False

            def request(self, *_a):
                NoPool.called = True
                return b""
        bridged.serve_client(a, NoPool(), UID + 1)
        b.settimeout(1)
        try:
            said = b.recv(100)
        except ConnectionResetError:        # closed with our request unread
            said = b""
        self.assertEqual(said, b"")         # closed, nothing said
        self.assertFalse(NoPool.called)
        b.close()

    def test_a_peer_with_our_uid_is_answered(self):
        a, b = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        b.sendall(b'{"argv":["--json","recent","5"]}\n')
        spawn = Spawner("serve")
        pool = bridged.Pool(size=1, channel=lambda: bridged.Channel(popen=spawn))
        self.addCleanup(pool.shutdown)
        saved = bridged.read_conf
        bridged.read_conf = lambda env=None: conf()
        try:
            bridged.serve_client(a, pool, UID)
        finally:
            bridged.read_conf = saved
        b.settimeout(2)
        data = b""
        while True:
            chunk = b.recv(65536)
            if not chunk:
                break
            data += chunk
        b.close()
        self.assertEqual(json.loads(data.split(b"\n", 1)[0])["status"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
