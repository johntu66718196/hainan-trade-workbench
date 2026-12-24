"""本机预览的内存 HTTP 测试，不监听端口、不启动业务服务、不写测试文件。"""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import io
from pathlib import Path
import socket
import stat
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("preview", Path(__file__).with_name("serve-trade-preview.py"))
preview = importlib.util.module_from_spec(spec)
with patch.object(socket.socket, "bind", side_effect=AssertionError("禁止监听")), \
        patch.dict(sys.modules, {"server": None}):
    spec.loader.exec_module(preview)


class MemorySocket:
    def __init__(self, data):
        self.request = io.BytesIO(data)
        self.response = bytearray()

    def settimeout(self, timeout):
        self.timeout = timeout

    def makefile(self, *args):
        return self.request

    def sendall(self, data):
        self.response.extend(data)


def request(target="/", method="GET", *, host="127.0.0.1:8875", extra=""):
    raw = f"{method} {target} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n"
    client = MemorySocket(raw.encode("latin1"))
    preview.Preview(client, ("127.0.0.1", 0), None)
    block, body = bytes(client.response).split(b"\r\n\r\n", 1)
    status, *headers = block.decode("ascii").split("\r\n")
    return int(status.split()[1]), dict(item.split(": ", 1) for item in headers), body


class RequestTests(unittest.TestCase):
    def setUp(self):
        self.files = {"server.py": b'STATIC={"index.html","app.js"}',
                      "index.html": "工作台".encode(), "app.js": b"// app", "new.js": b"// new"}
        self.enterContext(patch.object(socket.socket, "bind", side_effect=AssertionError("禁止监听")))
        self.snapshot = self.enterContext(patch.object(preview, "snapshot", side_effect=self.read))

    def read(self, path, *, head=False):
        self.assertEqual(path.parent, preview.ROOT)
        data = self.files.get(path.name)
        if data is None:
            raise FileNotFoundError("private-path")
        return len(data), b"" if head else data

    def test_loopback_only_and_no_alternate_bind(self):
        with patch.object(preview.ThreadingHTTPServer, "__init__", return_value=None) as init:
            preview.StaticPreview()
            init.assert_called_once_with(("127.0.0.1", 8875), preview.Preview)
            self.assertGreaterEqual(preview.StaticPreview.request_queue_size, 128)
            self.assertFalse(preview.StaticPreview.allow_reuse_address)
            with patch.object(sys, "argv", ["cli", "--port", "9999"]), patch.object(sys, "stdout", io.StringIO()):
                self.assertEqual(preview.main(), 2)
            self.assertEqual(init.call_count, 1)

    def test_index_query_and_head(self):
        for path in ("/", "/?order=test%2F01", "/index.html?v=1"):
            status, headers, body = request(path)
            self.assertEqual((status, body), (200, self.files["index.html"]))
            self.assertEqual(headers["Content-Length"], str(len(body)))
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(request(path, "HEAD"), (200, headers, b""))
        self.assertEqual(request("/app.js?v=1.18.38")[2], b"// app")

    def test_windows_mime_is_not_registry_dependent(self):
        expected = {"html": "text/html", "js": "application/javascript", "css": "text/css",
                    "json": "application/json", "svg": "image/svg+xml", "webp": "image/webp",
                    "jpg": "image/jpeg", "mp4": "video/mp4", "m4a": "audio/mp4", "mp3": "audio/mpeg"}
        for suffix, kind in expected.items():
            name = "asset." + suffix
            self.files["server.py"] = f"STATIC={{{name!r}}}".encode()
            self.files[name] = b"fixture"
            status, headers, body = request("/" + name)
            self.assertEqual((status, body), (200, b"fixture"))
            self.assertEqual(headers["Content-Type"].split(";")[0], kind)

    def test_reject_unlisted_business_and_irregular_targets(self):
        cases = ("/api/status", "/api/assistant/turn?kind=local", "/server.py", "/new.js", "/APP.js",
                 "/pages-mode.js", "/.env", "/.git/config", "/a/app.js", "/./app.js", "/../app.js",
                 "//app.js", "///index.html", "/app.js/", "/%61pp.js", "/%2e%2e%2fapp.js",
                 "/app.js%00", "/app.js:secret", "/app.js.", "/app.js#anchor", "/app.js\\..\\app.js",
                 "/C:/app.js", "http://127.0.0.1:8875/app.js", "app.js", "/app.js\t")
        for target in cases:
            with self.subTest(target=target):
                status, headers, body = request(target)
                self.assertIn(status, (400, 404))
                self.assertEqual((headers["Content-Length"], body), ("0", b""))
        self.assertTrue(all(call.args[0].name == "server.py" for call in self.snapshot.call_args_list))

    def test_reject_non_read_methods_hosts_bodies_and_upgrades(self):
        for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"):
            status, headers, body = request("/app.js", method)
            self.assertEqual((status, headers["Allow"], body), (405, "GET, HEAD", b""))
        for host in ("", "outside.invalid:8875", "127.0.0.1:8888"):
            self.assertEqual(request(host=host)[0], 400)
        for header in ("Host: 127.0.0.1:8875", "Content-Length: 2", "Transfer-Encoding: chunked",
                       "Upgrade: websocket", "Expect: 100-continue"):
            self.assertEqual(request(extra=header + "\r\n")[0], 400)
        self.snapshot.assert_not_called()

    def test_no_request_or_error_reflection(self):
        self.files["app.js"] = None
        with patch.object(sys, "stderr", io.StringIO()) as stderr:
            for target in ("/app.js?order=private-value", "/bad request?order=private-value"):
                status, headers, body = request(target)
                self.assertGreaterEqual(status, 400)
                self.assertNotIn("private", str(headers))
                self.assertEqual(body, b"")
            self.assertFalse(stderr.getvalue())

    def test_same_length_update_revokes_previous_name_and_never_runs_source(self):
        source = b'\xef\xbb\xbfraise AssertionError("never run")\nSTATIC={"app.js"}'
        self.files["server.py"] = source
        self.assertEqual(request("/app.js")[0], 200)
        self.files["server.py"] = source.replace(b"app.js", b"new.js")
        self.assertEqual(request("/app.js")[0], 404)
        self.assertEqual(request("/new.js")[2], b"// new")
        self.assertEqual(request("/")[0], 404)

    def test_missing_or_broken_source_fails_closed_then_recovers(self):
        original = self.files["server.py"]
        self.assertEqual(request()[0], 200)
        for source in (None, b"", b"\xff", b'STATIC={"index.html"', original + b"\nif",
                       b"STATIC=load()", b'STATIC=["index.html"]', b'STATIC={"index.html",42}',
                       original + b"\nSTATIC=set()", original + b"\nSTATIC.clear()",
                       original + b"\nSTATIC |= other", b'STATIC={"index.html", *extra}'):
            self.files["server.py"] = source
            self.assertEqual(request()[::2], (503, b""))
        self.files["server.py"] = original
        self.assertEqual(request()[0], 200)
        self.files["index.html"] = None
        self.assertEqual(request()[::2], (404, b""))

    def test_unsafe_static_entry_invalidates_the_set(self):
        for name in ("../app.js", "/app.js", "aux.js", "LPT1.css", ".hidden.js", "a..js",
                     "app.js:stream", "server.py", "deepseek_key.txt", "a\\b.js", "bad%2f.js"):
            self.files["server.py"] = f'STATIC={{"index.html",{name!r}}}'.encode()
            self.assertEqual(request()[::2], (503, b""))

    def test_reject_compile_errors_and_indirect_updates_without_running_source(self):
        base = b'STATIC={"index.html"}\n'
        for suffix in (b"return 1", b"def example(a,a): pass", b"alias=STATIC\nalias.clear()"):
            with self.subTest(suffix=suffix):
                self.files["server.py"] = base + suffix
                self.assertEqual(request()[::2], (503, b""))
        self.files["server.py"] = base + b"if 'index.html' in STATIC: raise AssertionError"
        self.assertEqual(request()[0], 200)

    def test_revocation_during_read_discards_the_old_response(self):
        entered, resume = threading.Event(), threading.Event()

        def during_read(path, **options):
            if path.name == "app.js":
                entered.set()
                self.assertTrue(resume.wait(5))
            return self.read(path, **options)

        self.snapshot.side_effect = during_read
        with ThreadPoolExecutor(max_workers=8) as pool:
            slow = pool.submit(request, "/app.js")
            try:
                self.assertTrue(entered.wait(5))
                self.files["server.py"] = b'STATIC={"new.js"}'
                results = list(pool.map(request, ["/new.js", "/app.js"] * 32))
                self.assertEqual([row[0] for row in results], [200, 404] * 32)
            finally:
                resume.set()
            self.assertEqual(slow.result()[::2], (503, b""))


def info(**fields):
    values = dict(st_mode=stat.S_IFREG, st_nlink=1, st_file_attributes=0, st_dev=1,
                  st_ino=2, st_size=4, st_mtime_ns=3, st_ctime_ns=4)
    return SimpleNamespace(**{**values, **fields})


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.path = preview.ROOT / "app.js"
        self.lstat = self.enterContext(patch.object(Path, "lstat", return_value=info()))
        self.resolve = self.enterContext(patch.object(Path, "resolve", return_value=self.path))
        self.fstat = self.enterContext(patch.object(preview.os, "fstat", return_value=info()))
        self.open = self.enterContext(patch("builtins.open"))
        self.stream = self.open.return_value.__enter__.return_value
        self.stream.read.return_value = b"test"

    def test_links_special_files_and_escape_never_opened(self):
        for item in (info(st_mode=stat.S_IFLNK), info(st_nlink=2), info(st_mode=stat.S_IFDIR),
                     info(st_mode=stat.S_IFIFO), info(st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)):
            self.lstat.return_value = item
            with self.assertRaises(OSError):
                preview.snapshot(self.path)
        self.lstat.return_value = info()
        outside = preview.ROOT.parent / "app.js"
        self.resolve.return_value = outside
        for path in (self.path, outside):
            with self.assertRaises(OSError):
                preview.snapshot(path)
        self.open.assert_not_called()

    def test_descriptor_replaced_before_read(self):
        self.fstat.return_value = info(st_ino=9)
        with self.assertRaises(OSError):
            preview.snapshot(self.path)
        self.stream.read.assert_not_called()

    def test_short_read_in_place_write_or_rename_rejected(self):
        self.stream.read.return_value = b"no"
        with self.assertRaises(OSError):
            preview.snapshot(self.path)
        self.stream.read.return_value = b"test"
        self.fstat.side_effect = [info(), info(st_mtime_ns=9)]
        with self.assertRaises(OSError):
            preview.snapshot(self.path)
        self.fstat.side_effect = None
        self.lstat.side_effect = [info(), info(st_ino=9)]
        with self.assertRaises(OSError):
            preview.snapshot(self.path)

    def test_head_checks_descriptor_but_never_reads_payload(self):
        self.assertEqual(preview.snapshot(self.path, head=True), (4, b""))
        self.open.assert_called_once_with(self.path, "rb", opener=preview.open_readonly)
        self.stream.read.assert_not_called()


class RepositoryTests(unittest.TestCase):
    def test_actual_source_and_metadata_without_reading_business_content(self):
        _, source = preview.snapshot(preview.ROOT / "server.py")
        names = preview.parse_static(source)
        self.assertIn("index.html", names)
        self.assertIn("app.js", names)
        with ThreadPoolExecutor(max_workers=16) as pool:
            results = pool.map(lambda name: preview.asset("/" + name, head=True), sorted(names))
            for name, (status, kind, size, body) in zip(sorted(names), results):
                self.assertEqual((status, body), (200, b""), name)
                self.assertTrue(kind and size > 0, name)


if __name__ == "__main__":
    unittest.main()
