import json
import threading
import unittest
from http.client import HTTPConnection
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from urllib.parse import quote

import policy_library_query as library
import server


class LibraryQueryTest(unittest.TestCase):
    def test_origins_keep_ledger_checks_separate_from_source_links(self):
        cur = MagicMock()
        cur.fetchone.return_value = (True,)
        cur.fetchall.return_value = [
            ("a", "https://www.gov.cn/a.pdf", "ledger_sha256"),
            ("b", "https://www.gov.cn/b", "pdf_source_link"),
        ]
        found = library.origins_for(cur, ["a", "b"])
        self.assertEqual(cur.execute.call_count, 2)
        self.assertEqual(found["a"][0]["label"], "与资料台账中的原件校验值一致")
        self.assertEqual(found["b"][0]["label"], "PDF 标注的官网来源页")
        self.assertFalse(found["a"][0]["onlineVerified"])
        cur.reset_mock()
        cur.fetchone.return_value = (False,)
        self.assertEqual(library.origins_for(cur, ["a"]), {})
        cur.execute.assert_called_once()

    def test_excerpt_locates_spaced_pdf_tax_code_without_dropping_leading_zero(self):
        body = "税则号列 " * 100 + "０１ ０１ ２１ ００ １０，纯种繁殖用马。"
        excerpt = library.excerpt(body, ["0101210010"])
        self.assertIn("０１ ０１ ２１ ００ １０", excerpt)
        self.assertIn("纯种繁殖用马", excerpt)
        self.assertLess(len(excerpt), 200)

    def setUp(self):
        self.http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.http.app = SimpleNamespace(local=True)
        thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def get(self, url, headers=None):
        client = HTTPConnection(*self.http.server_address, timeout=3)
        try:
            client.request("GET", url, headers=headers or {})
            response = client.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            client.close()

    def test_source_is_exact_pdf_bytes_and_digest_controls_path(self):
        digest = "d" * 64
        with patch.object(library, "read_pdf", return_value=("政策.pdf", b"%PDF-data")) as read:
            status, headers, body = self.get("/api/policies/library/" + digest + ".pdf")
            self.assertEqual((status, body), (200, b"%PDF-data"))
            self.assertEqual(headers["Content-Type"], "application/pdf")
            self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
            self.assertIn(quote("政策.pdf"), headers["Content-Disposition"])
            self.assertEqual(self.get("/api/policies/library/file-name.pdf")[0], 404)
            read.assert_called_once_with(digest)

    def test_local_search_is_read_only_and_forwarded_requests_are_hidden(self):
        result = {"ok": True, "items": [], "available": True}
        with patch.object(library, "search", return_value=result) as search:
            route = "/api/policies/library?q=" + quote("暂定税率")
            status, _, body = self.get(route)
            self.assertEqual((status, json.loads(body)), (200, result))
            self.assertEqual(self.get(route, {"X-Forwarded-For": "127.0.0.1"})[0], 404)
            self.assertEqual(self.get(route, {"Host":"public.example"})[0], 404)
            self.http.app.local = False
            self.assertEqual(self.get(route)[0], 404)
            search.assert_called_once_with("暂定税率", "", 0)

    def test_training_kind_is_unavailable(self):
        status, _, _ = self.get("/api/policies/library?kind=training")
        self.assertEqual(status, 400)

    def test_repeated_and_unknown_query_fields_do_not_fall_back_to_browsing(self):
        with patch.object(library, "search") as search:
            for params in ("q=a&q=b", "unknown=a", "offset=1.5", "offset=-1"):
                self.assertEqual(self.get("/api/policies/library?" + params)[0], 400)
            search.assert_not_called()
