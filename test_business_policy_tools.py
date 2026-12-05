import unittest
from unittest.mock import patch
import business_policy_tools as business


def row(source, label, *, code="03035990", edition="2026", url="https://gss.mof.gov.cn/catalog.pdf"):
    return {"ref": "1" * 32, "sourceId": source, "code": code, "edition": edition,
            "title": label, "url": url, "page": 3, "detail": "表中限定说明", "freshness": "存档待核"}


def dispatch(command, packet, name, limit):
    return {"runId": "r", "callId": "c", "usedTools": [name], "modelCalls": 0,
            "answer": packet["records"][0]["title"] if packet["records"] else packet["monitor"]["detail"],
            "cites": [0] if packet["records"] else []}


class BusinessTools(unittest.TestCase):
    def test_model_can_select_a_tool_using_a_new_product(self):
        plan = {"action": "public", "policyTools": ["tariff_rate"], "subjects": ["精炼铜板"]}
        with patch.object(business.trade_store, "search", return_value={"items": [row("tariff","精炼铜板")]} ) as db, \
             patch.object(business.harness_runtime, "native_tool", side_effect=dispatch):
            receipt = {}
            answer = business.consult("精炼铜板这票按哪一档？", receipt, plan=plan)
        db.assert_called_once_with("精炼铜板", "all")
        self.assertEqual(answer["trace"]["tools"], ["lookup_tariff_rate"])
        self.assertEqual(receipt["businessTools"][0]["usedTools"], ["lookup_tariff_rate"])
        self.assertTrue(answer["links"][0]["url"].endswith("#page=3"))

    def test_ex_does_not_reuse_wrong_edition_direction_or_unofficial_source(self):
        annual = row("provisional", "商品限定")
        other = row("provisional", "民间推测", url="https://example.org/x")
        with patch.object(business.trade_store, "search", return_value={"items": [annual, other]}), \
             patch.object(business.harness_runtime, "native_tool", side_effect=dispatch):
            self.assertIsNone(business.consult("0303599010在2025年进口的暂定税率？", {}))
            self.assertIsNone(business.consult("0303599010出口暂定税率？", {}))
            ans = business.consult("0303599010进口的EX范围？", {})
        self.assertEqual(ans["trace"]["tools"], ["check_provisional_scope"])
        self.assertEqual([r["title"] for r in ans["links"]], ["商品限定 · 第 3 页"])

    def test_specific_trade_measures_and_comparisons_keep_the_full_evidence_path(self):
        with patch.object(business.trade_store, "search", side_effect=AssertionError("unrelated annual table")):
            self.assertIsNone(business.consult("0303599010从加拿大进口的反倾销税率", {}))
            self.assertIsNone(business.consult("比较0303599010和0506909021的税率", {}))
            self.assertIsNone(business.consult("0303599010的濒危物种进口许可证怎么办？", {}))
            self.assertIsNone(business.consult("0303599010是否禁止进口？", {}))

    def test_import_and_export_licences_are_separate(self):
        records = [row("licence-import", "进口目录项"), row("licence-export", "出口目录项")]
        with patch.object(business.trade_store, "search", return_value={"items": records}), \
             patch.object(business.harness_runtime, "native_tool", side_effect=dispatch):
            self.assertIsNone(business.consult("0303599010需要许可证吗？", {}))
            self.assertIn("出口目录项", business.consult("0303599010出口要查许可证吗？", {})["answer"])
            self.assertIn("进口目录项", business.consult("0303599010进口要查许可证吗？", {})["answer"])

    def test_foreign_investment_and_generic_research_do_not_qualify_a_factory(self):
        entries = [row("foreign", "电动阀制造"), row("industry", "电动阀检测服务"), row("industry", "电动阀制造")]
        with patch.object(business.trade_store, "search", return_value={"items": entries}), \
             patch.object(business.harness_runtime, "native_tool", side_effect=dispatch):
            ans = business.consult("我们在海南生产电动阀属于鼓励类吗？", {})
        self.assertEqual(ans["answer"], "电动阀制造")

    def test_monitor_uses_existing_checks_and_preserves_absence_of_evidence(self):
        monitor = {"monitor": {"ruleEvidence": {"status": "unverified", "detail": "官方公告待复核"}}}
        with patch.object(business.trade_store, "search", side_effect=AssertionError("unnecessary")), \
             patch.object(business.harness_runtime, "native_tool", side_effect=dispatch):
            ans = business.consult("最近政策有变化吗？", {}, catalog_provider=lambda: monitor)
            self.assertEqual(ans["answer"], "官方公告待复核")
            self.assertEqual(business.consult("海南最近有没有新的关税政策公告？", {}, catalog_provider=lambda: monitor)["answer"], ans["answer"])
            self.assertEqual(ans["links"], [])
            self.assertIsNone(business.consult("某大学的招生政策有何变化？", {}, catalog_provider=lambda: monitor))

    def test_unrelated_or_ungrounded_planner_terms_do_not_route(self):
        plan = {"action": "public", "policyTools": ["industry_screen", "bogus"], "subjects": ["巧克力"]}
        with patch.object(business.trade_store, "search", side_effect=AssertionError("wrong subject")):
            self.assertIsNone(business.consult("光学玻璃厂属于哪一类？", {}, topic="巧克力", plan=plan))
            self.assertIsNone(business.consult("这两条运输路线有多远？", {}))

    def test_generic_goods_cannot_establish_product_identity(self):
        with patch.object(business.trade_store, "search", side_effect=AssertionError("generic name")):
            for term in ("样品","这个样品","进口设备","这批原厂配件","制成品","零件","物料","该型号"):
                with self.subTest(term=term):
                    plan = {"action":"public", "policyTools":["tariff_rate"], "subjects":[term]}
                    self.assertIsNone(business.consult(term+"的税率是多少？",{},plan=plan))
        self.assertEqual(business._subject_terms("这个电动阀样品的税率是多少？","",{"subjects":["电动阀样品"]}), ["电动阀样品"])
