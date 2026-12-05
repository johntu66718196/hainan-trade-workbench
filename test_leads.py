import http.client
import json
import unittest
from pathlib import Path
from unittest.mock import patch

import lead_service as leads
import research
import test_backend

URL = "https://www.ccgp.gov.cn/cggg/dfgg/gkzb/202612/t20261205_10000001.htm"

# A made-up notice in the layout the official site uses. No real buyer or project.
PAGE = """<html><head><meta charset="utf-8"><title>示例</title><script>var hidden="预算金额：9 万元";</script></head><body>
<table><tr><td>采购项目名称</td></tr><tr><td>南湾市示例医院咖啡原材料采购项目</td></tr>
<tr><td>采购单位</td></tr><tr><td>南湾市示例医院</td></tr>
<tr><td>行政区域</td></tr><tr><td>浙江省</td></tr>
<tr><td>公告时间</td></tr><tr><td>2026年12月05日 17:42</td></tr>
<tr><td>预算金额</td></tr><tr><td>￥150.000000万元（人民币）</td></tr></table>
<p>项目概况 南湾市示例医院咖啡原材料采购项目招标项目的潜在投标人应在线获取招标文件，并于2026年12月28日 09:00（北京时间）前递交投标文件。</p>
<p>预算金额（元）：1500000</p><p>最高限价（元）：1500000</p>
<p>备注：不允许进口。</p><p>本项目（是）接受联合体投标。</p>
<p>非专门面向中小企业采购情况说明.pdf</p>
<p>项目联系人：某老师</p></body></html>""".encode()


class LeadTest(unittest.TestCase):
    def test_package_ceiling_uses_the_table_unit_and_keeps_its_own_supplier(self):
        book = {lead["id"]: lead for lead in leads.snapshot()["leads"]}
        hospital = book["bj-lxyy-20261203-04"]
        now = leads.datetime(2026, 12, 5, 12, tzinfo=leads.BEIJING)
        self.assertTrue(leads.open_priced_notice(hospital, now))
        for change in ({"yuan": 3900000}, {"yuan": 1050000}, {"column": "数量"}):
            wrong = {**hospital, "budget": {**hospital["budget"], **change}}
            self.assertFalse(leads.open_priced_notice(wrong, now))
        self.assertIn("口内扫描仪", hospital["supply"][0]["name"])
        self.assertIn("两台", hospital["routePreview"]["scope"])

    def test_late_document_registration_remains_visible_to_existing_bidders(self):
        with patch.object(leads, "datetime", wraps=leads.datetime) as clock:
            clock.now.return_value = leads.datetime(2026, 12, 5, 12, tzinfo=leads.BEIJING)
            rows = {row["id"]: row for row in leads.published_snapshot()["leads"]}
        self.assertEqual(rows["ccgp-27728687"]["advice"]["call"], "registered")
        self.assertNotEqual(rows["bj-lxyy-20261203-04"]["advice"]["call"], "registered")

    def test_feed_requires_open_procurement_and_disclosed_amount_matching_the_quote(self):
        now = leads.datetime(2026, 12, 5, 12, tzinfo=leads.BEIJING)
        book = leads.snapshot()
        by_id = {lead["id"]: lead for lead in book["leads"]}
        signed = by_id["sz-hw20326069"]
        self.assertTrue(leads.open_priced_notice(signed, now))
        self.assertFalse(leads.open_priced_notice(by_id["gx-xj202612020018"], now))
        edits = [
            {"budget": {"yuan": 9.7617, "quote": "采购控制价（万元）：9.7617"}},
            {"budget": {"yuan": 1000, "quote": "投标保证金：1000元"}},
            {"budget": {"yuan": 1000, "quote": "1000元"}},
            {"budget": {"yuan": 1000, "quote": ""}},
            {"budget": {"yuan": 0, "quote": "0元"}},
            {"budget": {"yuan": 50000, "quote": "预算金额：5万美元"}},
            {"status": "awarded"}, {"demo": True}, {"buyer": ""},
            {"deadline": {"at": "2026-12-05T12:00", "quote": "当日中午"}},
            {"url": URL.replace("/gkzb/", "/zbgg/")},
        ]
        for edit in edits:
            with self.subTest(edit=edit):
                self.assertFalse(leads.open_priced_notice({**signed, **edit}, now))
        self.assertIsNone(leads.extract("预算金额：5万美元")["budget"])

    def test_only_official_notice_pages_are_read(self):
        self.assertEqual(leads.notice_url(URL.replace("https:", "http:")), URL)
        for bad in ("https://www.ccgp.gov.cn.evil.example/cggg/dfgg/gkzb/202612/t20261205_10000001.htm",
                    "https://search.ccgp.gov.cn/bxsearch?kw=x", URL + "?next=http://127.0.0.1/", URL + "#x",
                    "https://user@www.ccgp.gov.cn/cggg/dfgg/gkzb/202612/t20261205_10000001.htm",
                    "file:///etc/passwd", "https://www.ccgp.gov.cn/cggg/../admin.htm", ""):
            with self.subTest(url=bad), self.assertRaises(ValueError):
                leads.notice_url(bad)

    def test_every_fact_carries_a_quote_from_the_page(self):
        lead = leads.read(URL, fetcher=lambda url: PAGE)
        self.assertEqual((lead["title"], lead["buyer"], lead["region"], lead["published"]),
                         ("南湾市示例医院咖啡原材料采购项目", "南湾市示例医院", "浙江省", "2026-12-05"))
        self.assertEqual(lead["budget"], {"yuan": 1500000, "quote": "预算金额（元）：1500000"})
        self.assertEqual(lead["deadline"]["at"], "2026-12-28T09:00")
        self.assertEqual({c["kind"]: c["label"] for c in lead["clauses"]}, {"import": "不允许进口", "consortium": "接受联合体"})
        text = leads.squash(leads.page_text(PAGE))
        for quote in [lead["budget"]["quote"], lead["deadline"]["quote"], *[c["quote"] for c in lead["clauses"]]]:
            self.assertIn(leads.squash(quote), text)
        self.assertEqual(len(lead["digest"]), 64)
        self.assertNotIn("某老师", json.dumps(lead, ensure_ascii=False))
        self.assertEqual(lead["product"], "咖啡")
        self.assertEqual(lead["scenario"], "进口咖啡生豆，在海南烘焙成咖啡熟豆，再卖到浙江")
        self.assertEqual(lead["advice"]["call"], "ask")

    def test_budget_units_deadline_shapes_and_clause_wording(self):
        for line, yuan in (("预算金额：320.000000 万元（人民币）", 3200000), ("预算金额：15,225,905.30元", 15225905.3),
                           ("预算金额（元）:1560000", 1560000), ("预算金额：200.000000万元（采购包1：128.000000万元）", 2000000)):
            with self.subTest(line=line):
                self.assertEqual(leads.extract("x\n" + line + "\n并于2026-12-17 09:00 前")["budget"]["yuan"], yuan)
        for line, at in (("并于 2026年12月16日 09时30分 （北京时间）前", "2026-12-16T09:30"),
                         ("提交投标文件截止时间：2026年12月29日 09点30分（北京时间）", "2026-12-29T09:30"),
                         ("并于2026-12-17 09:00 （北京时间）前", "2026-12-17T09:00")):
            with self.subTest(line=line):
                self.assertEqual(leads.extract("预算金额：1 万元\n" + line)["deadline"]["at"], at)
        def kinds(body):
            return {c["kind"]: c["label"] for c in leads.extract("预算金额：1 万元\n" + body)["clauses"]}
        self.assertEqual(kinds("本项目( 不接受 )联合体投标。"), {"consortium": "不接受联合体"})
        self.assertEqual(kinds("本采购包不接受联合体投标"), {"consortium": "不接受联合体"})
        self.assertEqual(kinds("本项目（是/否）接受联合体投标：否"), {"consortium": "不接受联合体"})
        self.assertEqual(kinds("本项目为专门面向中小企业采购，投标人应为中小微企业"), {"sme": "只面向中小企业"})
        self.assertEqual(kinds("本项目不属于专门面向中小企业采购的项目。"), {})
        self.assertEqual(kinds("大豆油\n（一级，非转基因）"), {"nongmo": "要求非转基因"})
        # Questions are read by their answer, and nothing is claimed without one.
        self.assertEqual(kinds("是否接受进口产品：否"), {"import": "不允许进口"})
        self.assertEqual(kinds("是否允许采购进口产品：是"), {"import": "允许进口"})
        self.assertEqual(kinds("是否接受进口产品"), {})
        self.assertEqual(kinds("本项目不得采购进口产品"), {"import": "不允许进口"})
        self.assertEqual(kinds("是否接受联合体投标：否"), {"consortium": "不接受联合体"})
        self.assertEqual(kinds("接受联合体投标的，联合体各方不得再单独参加本项目投标"), {})
        self.assertEqual(kinds("本项目是否专门面向中小企业：否"), {})
        self.assertEqual(kinds("本项目不是专门面向中小企业采购"), {})
        self.assertEqual(kinds("本项目是否专门面向中小企业：是"), {"sme": "只面向中小企业"})
        far = leads.extract("预算金额：1 万元" + chr(10) + "说明" * 150 + "本项目不允许进口产品参加投标")["clauses"][0]
        self.assertIn("不允许进口", far["quote"])
        self.assertLessEqual(len(far["quote"]), 120)
        # The bid deadline, not the last day to collect documents.
        two = "获取招标文件截止时间：2026年12月10日 17:00" + chr(10) + "提交投标文件截止时间：2026年12月29日 09点30分"
        self.assertEqual(leads.extract("预算金额：1 万元" + chr(10) + two)["deadline"]["at"], "2026-12-29T09:30")
        for line, yuan in (("预算金额：50万", 500000), ("预算金额（万元）：50", 500000)):
            self.assertEqual(leads.extract(line)["budget"]["yuan"], yuan, line)
        self.assertEqual(leads._route("咖啡机采购项目", "咖啡机三台", "浙江省"), ("", ""))
        self.assertEqual(leads._route("咖啡豆采购项目", "", "浙江省")[0], "咖啡")
        self.assertEqual(leads.advise([{"kind": "sme"}])["call"], "check")
        self.assertEqual(leads.advise([])["call"], "try")

    def test_odd_pages_do_not_break_the_reader(self):
        self.assertIsNone(leads.extract("预算金额：,"+chr(10)+"并于2026-12-17 09:00 前")["budget"])
        self.assertIsNone(leads.extract("预算金额：" + "9" * 400 + "元")["budget"])
        long = "某" * 300
        page = PAGE.decode().replace("浙江省", long + "市").replace("南湾市示例医院咖啡原材料采购项目", long + "咖啡").encode()
        lead = leads.read(URL, fetcher=lambda url: page)
        self.assertLessEqual(len(lead["title"]), 120)
        self.assertTrue(lead["scenario"].endswith("再卖到内地"))

    def test_a_trickling_page_is_given_up_on(self):
        class Slow:
            status, headers = 200, type("H", (), {"get_content_type": lambda self: "text/html"})()
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read1(self, n): return b"x"
        clock = iter(range(0, 10_000, 5))
        with patch.object(leads, "build_opener") as opener, patch.object(leads.time, "monotonic", lambda: next(clock)):
            opener.return_value.open.return_value = Slow()
            with self.assertRaises(TimeoutError):
                leads.fetch_notice(URL)

    def test_a_page_without_a_budget_is_not_a_lead(self):
        with self.assertRaisesRegex(ValueError, "预算"):
            leads.read(URL, fetcher=lambda url: "<p>中标结果公告</p>".encode())

    def test_goods_outside_the_calculator_are_not_called_ready(self):
        page = PAGE.decode().replace("咖啡原材料", "办公桌椅").replace("<p>备注：不允许进口。</p>", "").encode()
        lead = leads.read(URL, fetcher=lambda url: page)
        self.assertEqual((lead["scenario"], lead["advice"]["call"], lead["advice"]["label"]), ("", "none", "暂不能测算"))

    def test_reading_points_survive_only_when_quoted_from_the_page(self):
        text = leads.page_text(PAGE)
        points = [{"point": "公告禁止进口产品", "quote": "备注：不允许进口。"},
                  {"point": "模型自己加的要求", "quote": "须免费提供三台咖啡机"},
                  {"point": "没有摘录", "quote": ""}, "not a point"]
        self.assertEqual(leads.verified_points(points, text), [points[0]])
        self.assertEqual(leads.verified_points([{"point": "找谁问", "quote": "项目联系人：某老师"}], text), [])

    def test_model_reading_is_filtered_and_discovery_keeps_official_links(self):
        lead = leads.read(URL, fetcher=lambda url: PAGE)
        answer = {"points": [{"point": "接受联合体", "quote": "本项目（是）接受联合体投标。"},
                             {"point": "编造", "quote": "预算三千万元"}]}
        with patch.object(research, "ask_json", return_value=answer):
            self.assertEqual([p["point"] for p in leads.enrich("key", lead, leads.page_text(PAGE))["reading"]], ["接受联合体"])
        found = [{"url": URL.replace("https:", "http:")}, {"url": "https://example.com/t1.htm"}, {"url": URL}, {"title": "no url"}]
        with patch.object(research, "search", return_value=found):
            self.assertEqual(leads.discover("key", "咖啡"), [URL])

    def test_published_snapshot_is_checked_and_free_of_contacts(self):
        book = json.loads(Path(leads.SNAPSHOT).read_text("utf-8"))
        self.assertTrue(book["leads"])
        for lead in book["leads"]:
            with self.subTest(lead=lead["title"]):
                self.assertEqual(leads.notice_url(lead["url"]), lead["url"])
                self.assertTrue(lead["budget"]["quote"] and lead["deadline"]["quote"] and len(lead["digest"]) == 64)
                self.assertEqual(leads.BUDGET.search(lead["budget"]["quote"]) and leads.extract(
                    lead["budget"]["quote"] + "\n" + lead["deadline"]["quote"])["budget"]["yuan"], lead["budget"]["yuan"])
                for item in [*lead["clauses"], *lead.get("reading", [])]:
                    self.assertTrue(item["quote"].strip())
                self.assertNotRegex(json.dumps(lead, ensure_ascii=False), r"1[3-9]\d{9}|联系人|\d{3,4}-\d{7,8}")

    def test_http_serves_the_snapshot_and_reads_one_notice_locally(self):
        fixed_now = leads.datetime(2026, 12, 5, 12, tzinfo=leads.BEIJING)
        clock = self.enterContext(patch.object(leads, "datetime", wraps=leads.datetime))
        clock.now.return_value = fixed_now
        harness = test_backend.WorkbenchBackendTest()
        harness.setUp()
        self.addCleanup(harness.doCleanups)
        _, call = harness.http()
        status, _, raw = call("api/leads")
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(raw)["leads"])
        self.assertEqual(call("leads.js")[0], 200)
        self.assertEqual(call("api/leads/read?url=https://example.com/x.htm")[0], 400)
        leads.CACHE.clear()
        with patch.object(leads, "fetch_notice", return_value=PAGE) as fetch:
            for _ in range(2):
                status, _, raw = call("api/leads/read?url=" + URL)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(raw)["lead"]["budget"]["yuan"], 1500000)
            self.assertEqual(fetch.call_count, 1)
            leads.CACHE[URL] = (leads.CACHE[URL][0] - leads.KEEP - 1, leads.CACHE[URL][1])
            self.assertEqual(call("api/leads/read?url=" + URL)[0], 200)
            self.assertEqual(fetch.call_count, 2)
        other = "api/leads/read?url=" + URL.replace("10000001", "10000002")
        for failure in (OSError("down"), http.client.IncompleteRead(b"")):
            with patch.object(leads, "fetch_notice", side_effect=failure):
                self.assertEqual(call(other)[0], 502)
        # Another site's page cannot make this machine fetch on its behalf.
        self.assertEqual(call("api/leads/read?url=" + URL, headers={"Sec-Fetch-Site": "cross-site"})[0], 404)
        self.assertEqual(call("api/leads/read?url=" + URL, headers={"Sec-Fetch-Site": "same-origin"})[0], 200)
        # A second reader does not queue behind a slow one.
        with leads._gate, patch.object(leads, "WAIT", 0.05):
            self.assertEqual(call(other)[0], 503)


if __name__ == "__main__":
    unittest.main()
