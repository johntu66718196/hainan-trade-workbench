"""Offline policy checks. No business data, HTTP, or default PDF installation required."""
from __future__ import annotations

from contextlib import ExitStack
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import gzip
from hashlib import sha256
import json
import os
from pathlib import Path
import ssl
import sys
import threading
import unittest
from unittest.mock import Mock, patch

import policy_match_notices as notices
import policy_match_sync as sync

NOW = datetime(2026,12,25,5,30,tzinfo=timezone.utc)
RUN = sync.HERE.parent/"industry-proof"/datetime.now().strftime("sync-tests-%Y%m%d-%H%M%S%f")


class PolicyFeed(unittest.TestCase):
    def setUp(self):
        self.folder = RUN/self._testMethodName
        self.folder.mkdir(parents=True,exist_ok=False)
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.network = stack.enter_context(patch.object(sync.http.client,"HTTPSConnection",
                                            side_effect=AssertionError("no live requests")))
        self.addCleanup(self.network.assert_not_called)
        stack.enter_context(patch.object(sync._LOG,"warning"))
        base,specs,rules,companies,index = deepcopy(sync._bundle())
        self.docs = {}
        for key,(title,url,_,notice) in specs.items():
            self.docs[url] = ("fixture "+key).encode()
            specs[key] = title,url,sha256(self.docs[url]).hexdigest(),notice
        for rule in rules:
            target = next((s[1] for s in specs.values() if s[3]==rule["id"]),"")
            html = f'<body>{rule["marker"]}<a href="{target}">文件</a></body>'
            self.docs[rule["url"]] = html.encode()
            rule["sha256"] = sha256(html.encode()).hexdigest()
        self.specs,self.rules,self.companies,self.index = specs,rules,companies,index
        stack.enter_context(patch.object(sync,"_bundle",return_value=(base,specs,rules,companies,index)))
        self.company = stack.enter_context(patch.object(notices,"refresh",side_effect=self.company_result))
        self.parser = stack.enter_context(patch.object(sync,"_parse_attachment",
                                          side_effect=AssertionError("unexpected parse")))

    @staticmethod
    def company_result(old,fetch,checked):
        return old,[],[dict(title="测试名录",url=sync.NOTICE_LIST,status="verified",checkedAt=checked)]

    def refresh(self, **kwargs):
        kwargs.setdefault("fetch",self.docs.__getitem__)
        kwargs.setdefault("now",NOW)
        return sync.refresh(self.folder,**kwargs)

    def status(self,feed,url):
        return next(item["status"] for item in feed["sources"] if item["url"]==url)

    def test_cold_start_and_restart(self):
        self.assertEqual(sync.read(self.folder),sync._empty())
        self.assertEqual(sync.next_delay(self.folder,NOW),0)
        self.assertFalse((self.folder/"policy-match").exists())
        initial = self.refresh()
        self.assertEqual(initial,sync.read(self.folder))
        self.assertFalse(initial["updates"])
        self.assertEqual({i["status"] for i in initial["sources"]},{"verified"})
        self.assertEqual(sync.next_delay(self.folder,NOW+timedelta(hours=6)),64800)
        self.assertEqual(sync.next_delay(self.folder,NOW+timedelta(days=1)),0)
        self.assertEqual(sync.next_delay(self.folder,NOW-timedelta(hours=1)),0)
        self.parser.assert_not_called()

    def test_background_uses_snapshot_not_network_after_restart(self):
        self.refresh(now=datetime.now(timezone.utc))
        stop = Mock()
        stop.is_set.return_value = False
        stop.wait.return_value = True
        with patch.object(sync,"refresh") as refresh:
            task = sync.start(self.folder,stop)
            task.join(3)
            self.assertFalse(task.is_alive())
            refresh.assert_not_called()
            self.assertTrue(86000 < stop.wait.call_args[0][0] <= sync.DAY)

    def test_refresh_then_failed_update_keeps_last_verified_rows(self):
        url = self.specs["projects"][1]
        known = self.docs[url]
        previous = deepcopy(self.index["projects"])
        previous[0][2] += "合成修订"
        self.docs[url] = b"revised"
        self.parser.side_effect = [previous,ValueError("unknown layout"),previous[:-1]]
        revised = self.refresh()
        self.assertEqual(self.status(revised,url),"updated")
        self.assertEqual(revised["updates"]["projects"],previous)
        self.assertEqual(self.status(self.refresh(),url),"verified")
        self.assertEqual(self.parser.call_count,1)
        self.docs[url] = b"unknown"
        for _ in range(2):
            rejected = self.refresh()
            self.assertEqual(self.status(rejected,url),"review")
            self.assertEqual(rejected["updates"],revised["updates"])
        failure = self.refresh(fetch=Mock(side_effect=TimeoutError))
        self.assertEqual(self.status(failure,url),"error")
        self.assertEqual(failure["updates"],revised["updates"])
        self.assertIn(url,[s["url"] for s in failure["news"]])
        self.docs[url] = known
        restored = self.refresh()
        self.assertFalse(restored["updates"])
        self.assertFalse(restored["news"])

    def test_article_and_attachment_are_separate(self):
        rule = next(r for r in self.rules if r["id"]=="national")
        url = self.specs["industry"][1]
        self.docs[rule["url"]] += b"<footer>new navigation</footer>"
        changed = self.refresh()
        self.assertEqual(self.status(changed,rule["url"]),"review")
        self.assertEqual(self.status(changed,url),"verified")
        self.assertEqual([r["url"] for r in changed["news"]],[rule["url"]])
        self.docs[url] = b"new unknown attachment"
        rejected = self.refresh()
        self.assertEqual(self.status(rejected,url),"review")
        self.assertFalse(rejected["updates"])
        self.parser.assert_not_called()

    def test_marker_in_script_or_wrong_attachment_does_not_validate_page(self):
        rule = deepcopy(self.rules[0])
        target = self.specs["industry"][1]
        for html in (f'<script>{rule["marker"]}</script><a href="{target}">附件</a>',
                     f'<body>{rule["marker"]}<a href="/other">附件</a></body>'):
            raw = html.encode()
            rule["sha256"] = sha256(raw).hexdigest()
            self.assertFalse(sync._article(raw,rule,target))

    def test_stop_during_download_publishes_no_partial_snapshot(self):
        old = self.refresh()
        stop = threading.Event()
        def fetch(url):
            stop.set()
            return self.docs[url]
        with self.assertRaises(sync._Stopped):
            self.refresh(fetch=fetch,stop=stop,now=NOW+timedelta(days=1))
        self.assertEqual(sync.read(self.folder),old)

    def test_corrupt_snapshot_uses_replica_then_cold_start(self):
        original = self.refresh()
        state = self.folder/"policy-match"
        current = state/"current.json"
        raw = json.loads(current.read_bytes())
        raw["data"]["feed"]["checkedAt"] = "2026-11-11T11:11:11+00:00"
        current.write_text(json.dumps(raw),encoding="utf-8")
        self.assertEqual(sync.read(self.folder),original)
        (state/"last-good.json").write_bytes(b"{")
        self.assertEqual(sync.read(self.folder),sync._empty())
        self.assertEqual(sync.next_delay(self.folder,NOW),0)
        self.assertEqual(self.refresh(),original)

    def test_default_private_state_and_other_site_directories(self):
        app = self.folder/"site"
        app.mkdir()
        with patch.object(sync,"HERE",app):
            for root in (app,app/"assets",app/".data"/"nested"):
                self.folder = root
                with self.assertRaises(ValueError):
                    self.refresh()
                self.assertEqual(sync.read(root),sync._empty())
            self.folder = app/".data"
            fresh = self.refresh()
            self.assertEqual(sync.read(self.folder),fresh)
            self.assertTrue((self.folder/"policy-match/current.json").is_file())

    def test_redirected_state_directories_and_file_are_refused(self):
        self.refresh()
        original = Path.is_symlink
        root = self.folder
        state = root/"policy-match"
        for target in (root,state,state/"current.json"):
            with patch.object(Path,"is_symlink",lambda p:p==target or original(p)):
                with self.assertRaises(ValueError):
                    self.refresh()
                if target!=state/"current.json":
                    self.assertEqual(sync.read(root),sync._empty())

    def test_companies_preserve_history_and_reject_unexpected_fields(self):
        def add(old,fetch,checked):
            extra = deepcopy(old["filing"][0])
            extra.update(sourceUrl=sync.NOTICE_LIST+"fixture.pdf",sha256="5"*64,
                         records=[{"company":"虚构演示企业","page":2}])
            old["filing"].append(extra)
            return self.company_result(old,fetch,checked)
        self.company.side_effect = add
        initial = self.refresh()["updates"]["companies"]
        self.assertEqual(len(initial["filing"]),len(self.companies["filing"])+1)
        self.assertEqual(initial["supplier"],self.companies["supplier"])
        def remove_history(old,fetch,checked):
            old["filing"] = old["filing"][1:]
            return self.company_result(old,fetch,checked)
        def more_fields(old,fetch,checked):
            old["filing"][0]["records"][0]["extra"] = "fixture"
            return self.company_result(old,fetch,checked)
        for malformed in (remove_history,more_fields,TimeoutError):
            self.company.side_effect = malformed
            current = self.refresh()
            self.assertEqual(current["updates"]["companies"],initial)
            self.assertEqual(self.status(current,sync.NOTICE_LIST),"error")

    def test_production_python_path_is_lazy(self):
        with patch.dict(os.environ,{"LOCALAPPDATA":""}), patch.object(sys,"path",list(sys.path)), \
                patch.object(Path,"is_dir",return_value=True):
            sync._parser_path()
            sync._parser_path()
            path = str(Path("/opt/hainan-trade/trade-libs"))
            self.assertEqual(sys.path[0],path)
            self.assertEqual(sys.path.count(path),1)


class PolicyTransport(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.connect = stack.enter_context(patch.object(sync.http.client,"HTTPSConnection"))
        self.sleep = stack.enter_context(patch.object(sync.time,"sleep"))

    @staticmethod
    def connection(status=200,body=b"document",**headers):
        conn = Mock()
        response = conn.getresponse.return_value
        response.status = status
        response.getheader.side_effect = headers.get
        response.read1.side_effect = [body,b""]
        return conn

    def test_one_transient_retry_and_gzip(self):
        for failure in (FileNotFoundError(),TimeoutError(),ConnectionResetError(),
                        sync.http.client.IncompleteRead(b"partial"),self.connection(503)):
            with self.subTest(exception=type(failure).__name__):
                self.sleep.reset_mock()
                self.connect.reset_mock()
                good = self.connection(body=gzip.compress(b"decoded"))
                self.connect.side_effect = [failure,good]
                self.assertEqual(sync._download(sync.NOTICE_LIST),b"decoded")
                self.sleep.assert_called_once_with(sync.RETRY_GAP)
                self.assertEqual(self.connect.call_count,2)
                args = good.request.call_args
                self.assertEqual(args[0],("GET","/dofcom/0400/"))
                self.assertEqual(set(args[1]["headers"]),{"User-Agent","Accept-Encoding"})
                good.close.assert_called_once()

    def test_retry_is_bounded_and_cancellable(self):
        self.connect.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            sync._download(sync.NOTICE_LIST)
        self.assertEqual(self.connect.call_count,2)
        self.connect.reset_mock()
        self.sleep.reset_mock()
        stop = Mock()
        stop.is_set.return_value = False
        stop.wait.return_value = True
        with self.assertRaises(sync._Stopped):
            sync._download(sync.NOTICE_LIST,stop)
        stop.wait.assert_called_once_with(sync.RETRY_GAP)
        self.assertEqual(self.connect.call_count,1)
        self.sleep.assert_not_called()

    def test_retry_shares_deadline(self):
        self.connect.side_effect = TimeoutError()
        with patch.object(sync.time,"monotonic",side_effect=[0,1,sync.MAX_REQUEST-.1]):
            with self.assertRaises(TimeoutError):
                sync._download(sync.NOTICE_LIST)
        self.assertEqual(self.connect.call_count,1)
        self.sleep.assert_not_called()

    def test_no_retry_bad_format_limit_redirect_or_permanent_error(self):
        with patch.object(sync,"MAX_BYTES",80):
            cases = [self.connection(404),self.connection(302,Location="https://www.ndrc.gov.cn/"),
                     self.connection(body=b"x"*81),self.connection(body=gzip.compress(b"x"*81)),
                     self.connection(**{"Content-Length":"81"}),self.connection(**{"Content-Length":"3"}),
                     self.connection(**{"Content-Encoding":"gzip"}),self.connection(body=b"\x1f\x8b"),
                     PermissionError(),ssl.SSLCertVerificationError()]
            for case in cases:
                self.connect.reset_mock()
                self.connect.side_effect = [case]
                with self.assertRaises((OSError,ValueError)):
                    sync._download(sync.NOTICE_LIST)
                self.assertEqual(self.connect.call_count,1)
        self.sleep.assert_not_called()

    def test_rejects_unlisted_origins_before_dial(self):
        for url in ("http://dofcom.hainan.gov.cn/", "https://dofcom.hainan.gov.cn.example/",
                    "https://dofcom.hainan.gov.cn:8843/", "https://example@dofcom.hainan.gov.cn/",
                    "https://dofcom.hainan.gov.cn/#fragment"):
            with self.assertRaises(ValueError):
                sync._download(url)
        self.connect.assert_not_called()


if __name__=="__main__":
    unittest.main()
