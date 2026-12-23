#!/usr/bin/env python3
"""link-card's transport: the address on stdin only, refusals before anything runs, and only its own four fields out."""
import importlib.machinery
import importlib.util
import io
import json
import pathlib
import socket
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
loader = importlib.machinery.SourceFileLoader("link_card", str(HERE / "link-card"))
module = importlib.util.module_from_spec(importlib.util.spec_from_loader("link_card", loader))
loader.exec_module(module)
URL = "https://x.com/avabrooks/status/2134000000000000001"


WEB = {"x.com": ["104.244.42.1"], "a.example": ["93.184.216.34"], "b.example": ["2606:2800:220:1::1", "93.184.216.35"]}


def web(hosts=WEB, pages=None):
    """Names, and what each address answers: a status, and where it sends on to."""
    asked = []
    def look(host, *a, **k):
        if host not in hosts: raise socket.gaierror(8, "no such host")
        return [(0, 0, 0, "", (ip, 0)) for ip in hosts[host]]
    def hop(url, address, timeout):
        asked.append((url, address))
        return (pages or {}).get(url, (200, ""))
    return asked, mock.patch.object(module.socket, "getaddrinfo", look), mock.patch.object(module, "hop", hop)


def ask(raw, reply=None, code=0, error=None, hosts=WEB, pages=None):
    runs = []
    _, look, hop = web(hosts, pages)
    def run(args, **kw):
        runs.append((args, kw["input"]))
        if error: raise error
        return subprocess.CompletedProcess(args, code, stdout=reply)
    out = io.StringIO()
    with mock.patch.object(module.subprocess, "run", run), redirect_stdout(out), look, hop, \
            mock.patch.object(sys, "stdin", mock.Mock(buffer=io.BytesIO(raw))):
        status = module.main()
    return status, json.loads(out.getvalue()), runs


class LinkCard(unittest.TestCase):
    def test_the_address_is_on_stdin_and_never_an_argument(self):
        status, card, runs = ask(URL.encode(), json.dumps({"ok": True, "url": URL, "title": "T", "summary": None, "extra": "x"}).encode())
        self.assertEqual((status, card), (0, {"ok": True, "title": "T", "summary": "", "image": "", "icon": ""}))
        self.assertEqual(runs[0][1], URL.encode())
        self.assertNotIn(URL, " ".join(runs[0][0]))

    def test_anything_but_a_web_address_runs_nothing(self):
        for bad in (b"", b"file:///etc/passwd", b"https://a@b.example/", b"https://a.example/ b", b"\xff", b"https://a.example/" + b"x" * 2048,
                    b"javascript:1", b"https://a.example\nhttps://b.example"):
            status, card, runs = ask(bad)
            self.assertEqual((status, card["ok"], runs), (64, False, []), bad)

    def test_no_card_is_a_plain_refusal(self):
        for kw in ({"reply": b"junk"}, {"reply": b'{"ok": false}'}, {"reply": b"[]"}, {"reply": b"{}", "code": 1},
                   {"error": subprocess.TimeoutExpired("osascript", 1)}, {"error": FileNotFoundError()}):
            self.assertEqual(ask(URL.encode(), **kw)[:2], (1, {"ok": False, "error": "no card"}))

    def test_a_host_that_is_not_public_runs_nothing(self):
        for bad in ("127.0.0.1", "127.1", "2130706433", "0x7f.1", "[::1]", "[::ffff:10.0.0.1]", "[fd7a:115c:a1e0::1]", "[fe80::1]", "[64:ff9b::a00:1]",
                    "[2002:7f00:1::]", "10.0.0.5", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.100.100.100", "0.0.0.0", "224.0.0.1",
                    "localhost", "printer", "nas.local", "nas.local.", "box.tail1234.ts.net", "BOX.TS.NET", "db.internal", "router.lan",
                    "a.example:8080", "a.example:22"):
            # (the system resolver reads the odd spellings of an address as inet_aton does)
            hosts = dict(WEB, **{h: [ip] for h, ip in {"127.1": "127.0.0.1", "0x7f.1": "127.0.0.1"}.items()})
            for ip in ("127.0.0.1", "10.0.0.5", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.100.100.100", "0.0.0.0", "224.0.0.1"): hosts[ip] = [ip]
            status, card, runs = ask(("http://%s/" % bad).encode(), b'{"ok": true, "url": "https://a.example/"}', hosts=hosts)
            self.assertEqual((status != 0, card["ok"], runs), (True, False, []), bad)

    def test_a_name_with_any_private_answer_is_not_asked(self):
        for ips in (["10.0.0.1"], ["93.184.216.34", "10.0.0.1"], ["93.184.216.34", "fd00::1"], ["100.64.0.1"], []):
            asked, look, hop = web({"a.example": ips})
            with look, hop: self.assertEqual(module.settle("https://a.example/"), "")
            self.assertEqual(asked, [], ips)

    def test_every_redirect_is_held_to_the_same_rule(self):
        start = "https://a.example/s"
        for to in ("http://127.0.0.1/", "http://192.168.1.1/admin", "http://nas.local/", "http://box.ts.net/", "http://a.example:8080/", "file:///etc/passwd",
                   "//169.254.169.254/latest", "http://gone.example/"):
            hosts = dict(WEB, **{ip: [ip] for ip in ("127.0.0.1", "192.168.1.1", "169.254.169.254")})
            status, card, runs = ask(start.encode(), b'{"ok": true, "url": "https://a.example/"}', hosts=hosts, pages={start: (302, to)})
            self.assertEqual((status, runs), (1, []), to)

    def test_public_redirects_are_followed_and_the_last_one_is_asked_for(self):
        pages = {"http://a.example/s": (301, "https://a.example/t"), "https://a.example/t": (302, "https://b.example/page#part"),
                 "https://b.example/page": (200, "")}
        _, card, runs = ask(b"http://a.example/s", b'{"ok": true, "url": "https://b.example/page", "title": "T"}', pages=pages)
        self.assertEqual((card["title"], runs[0][1]), ("T", b"https://b.example/page"))
        asked, look, hop = web(pages=pages)
        with look, hop: module.settle("http://a.example/s")
        self.assertEqual(asked[-1], ("https://b.example/page", "93.184.216.35"))   # the address that was checked

    def test_a_page_that_refuses_the_check_is_not_given_to_the_framework(self):
        for status in (403, 404, 429, 500, 503, 302, 304):   # (302 without saying where)
            _, card, runs = ask(b"https://a.example/", b'{"ok": true, "url": "https://a.example/", "title": "T"}', pages={"https://a.example/": (status, "")})
            self.assertEqual((card["ok"], runs), (False, []), status)

    def test_a_card_that_says_nothing_is_none(self):
        self.assertEqual(ask(URL.encode(), json.dumps({"ok": True, "url": URL, "title": "", "image": "AAAA"}).encode())[0], 1)

    def test_a_ring_of_redirects_ends(self):
        asked, look, hop = web(pages={"https://a.example/": (302, "https://a.example/")})
        with look, hop: self.assertEqual(module.settle("https://a.example/"), "")
        self.assertEqual(len(asked), module.HOPS + 1)

    def test_a_page_that_went_somewhere_private_by_itself_gives_no_card(self):
        for at in ("http://nas.local/", "http://10.0.0.1/", "", None):
            hosts = dict(WEB, **{"10.0.0.1": ["10.0.0.1"]})
            status, card, _ = ask(URL.encode(), json.dumps({"ok": True, "url": at, "title": "secret"}).encode(), hosts=hosts)
            self.assertEqual((status, card), (1, {"ok": False, "error": "no card"}), at)

    def test_one_hop_goes_to_the_checked_address_and_reads_no_page(self):
        import http.server, threading
        seen = []
        class Page(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append((self.path, self.headers["Host"]))
                self.send_response(302); self.send_header("Location", "/next"); self.end_headers()
            def log_message(self, *a): pass
        server = http.server.HTTPServer(("127.0.0.1", 0), Page)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        real = socket.create_connection
        to = []
        def connect(where, timeout): to.append(where); return real(server.server_address, timeout)
        try:
            with mock.patch.object(module.socket, "create_connection", connect):
                self.assertEqual(module.hop("http://a.example/p?q=1", "93.184.216.34", 5), (302, "/next"))
        finally: server.shutdown(); server.server_close()
        self.assertEqual((seen, to), ([("/p?q=1", "a.example")], [("93.184.216.34", 80)]))


if __name__ == "__main__":
    unittest.main()
