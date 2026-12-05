import json
import unittest
from unittest.mock import patch

import assistant_service as a
import harness_runtime
import research
import test_backend


class FieldAssistantTest(unittest.TestCase):
    def test_private_prices_and_public_names(self):
        for text in ["成本预计十万元","预算约8万","采购价两千元","海南运费改为18000",
                     "这批货两千五百块","这批货2500块","2500块钱","一共五十块","货值三万块","花了三百多块"]:
            with self.subTest(text=text),self.assertRaises(ValueError):
                a.context({"product":"椰子汁","question":text})
        # A unit named without an amount is public, in questions and in model answers.
        for text in ["金额单位为万元","千元以上的进口设备"]:
            with self.subTest(text=text):self.assertIsNone(a.PRIVATE.search(text))
        # "块" without an amount stays a public question.
        for text in ["我们一块核对海关规定","一块钢板应该怎么归类"]:
            with self.subTest(text=text):
                self.assertEqual(a.context({"product":"钢板","question":text})["question"],text)
        self.assertEqual(a.context({"product":"三元催化器","question":"应核对哪些工序？"})["product"],"三元催化器")

    def test_exemption_question_can_quote_threshold_or_fall_back_on_topic(self):
        text = "还要核对加工增值率是否达标，按规定加工增值率须达到30%。"
        self.assertEqual(a.clipped(text), text)
        self.assertEqual(a.clipped("本票进口关税率是30%"), "")
        self.assertEqual(a.clipped("加工增值率达到30%，本批税率为4%"), "")
        fields = a.context({"question": "只在海南组装阀门，就能免关税吗？", "field": "general"})
        reply = a.offline(fields)
        self.assertIn("组装", reply["answer"])
        self.assertIn("关税", reply["answer"])
        self.assertTrue(reply["sources"])

    def test_voyage_stage_limits_context_and_uses_public_company(self):
        captured=[]
        fields=a.context({"stage":"company","field":"company","spec":"企业全称：海南示例有限公司；进口料件：阀门",
                          "question":"能查这家企业吗？","context":{"known":["company"],"gaps":["checks.filing","unrecognized"]}})
        def investigate(key,subject,catalog):
            captured.append(subject)
            return {"sources":[],"trace":self.trace}
        def guide(key,prompt,context):
            captured.append(context)
            return {"answer":"先核对海南生产主体。"}
        with patch.object(research,"investigate",side_effect=investigate),patch.object(research,"ask_json",side_effect=guide):
            a.assist("test",fields,self.catalog)
        self.assertEqual(captured[0]["company"],"海南示例有限公司")
        self.assertEqual(captured[1]["currentStep"],a.STAGE_TOPICS["company"])
        self.assertEqual(captured[1]["context"]["gaps"],["checks.filing"])
        self.assertNotIn("stage",a.context({"stage":{"x":1}}))

    def test_model_respects_fixed_customer_price(self):
        self.assertEqual(a.clipped("可以上调客户报价以达到要求"),"")
        self.assertEqual(a.clipped("核对同规格料件的采购单价"),"核对同规格料件的采购单价")

    catalog={"sources":[]}
    fields={"product":"离心泵","spec":"机械密封","field":"materials.1.name","missing":["materials.1.origin"],
            "question":"产品名称：离心泵。规格：机械密封。进口：轴承。应核对哪些材料？"}
    trace={"queries":["泵 海关"],"bodiesRead":2,"citations":1}
    confirmed={"title":"已核验正文","url":"https://www.customs.gov.cn/notice","detail":"原文中的一段","level":"本次读取官方正文","checkedAt":"2026-12-04"}

    def test_public_fields_are_isolated_for_each_order(self):
        a1=a.context({**self.fields,"company":"某保密客户","materialCosts":[9000],"history":"订单甲保密底稿","missing":["secret.customer","sale"]})
        a2=a.context({"product":"齿轮箱","field":"customerName","private":"订单乙"})
        captures=[]
        def query(key,fields,catalog):
            captures.append(fields)
            return {"sources":[],"trace":self.trace}
        def model(key,instruction,ctx):
            captures.append(ctx)
            return {"answer":"核对工艺图与加工状态"}
        with patch.object(research,"investigate",side_effect=query),patch.object(research,"ask_json",side_effect=model):
            a.assist("key",a1,self.catalog);a.assist("key",a2,self.catalog)
        payload=json.dumps(captures,ensure_ascii=False)
        for token in ("某保密客户","9000","订单甲","订单乙","secret.customer","customerName","history","materialCosts"):self.assertNotIn(token,payload)
        self.assertNotIn("离心泵",json.dumps(captures[2:],ensure_ascii=False))
        self.assertEqual(a1["missing"],["sale"])
        for text in ("本单是8920元","合同编号 ABCD9920","联系15912345678"):
            with self.assertRaises(ValueError):a.context({"question":text})
        self.assertEqual(a.public_company(a.context({"question":"请核实海南公开样本有限公司的公开项目"})["question"]),"海南公开样本有限公司")
        for path,word in (("checks.salesFlow","内地"),("checks.importRegime","已完税"),("cumulative.materials.1.amount","上游原始采购单")):
            self.assertIn(word,a.offline(a.context({"field":path}))["answer"])

    def test_verified_sources_candidates_and_material_origin(self):
        bogus={"title":"模型自己加的引文","url":"https://unofficial.example/","detail":"无正文","level":"本次读取官方正文"}
        clue={**self.confirmed,"url":"https://www.gov.cn/test","level":"仅检索线索"}
        lookup={"sources":[self.confirmed,bogus,clue],"trace":self.trace}
        model={"answer":"先查泵体图纸","ideas":["先按装配图核实叶轮"],"sources":[bogus],
               "steps":["已通过备案","税率8%","核对装配图"],"candidates":[{"path":"spec","value":"机械密封","quote":"规格：机械密封"},{"path":"sale","value":"120","quote":"规格：机械密封"},{"path":"product","value":"阀门","quote":"产品名称：阀门"}],
               "materialIdeas":[{"name":"叶轮","kind":"import","quote":"未披露出处","reason":"对照水力部件明细"},
                                {"name":"轴承","kind":"import","quote":"进口：轴承。","reason":"对照装配图"},
                                {"name":"核对进口铜条","kind":""}]}
        with patch.object(research,"investigate",return_value=lookup),patch.object(research,"ask_json",return_value=model):
            result=a.assist("key",a.context(self.fields),self.catalog)
        self.assertEqual(result["mode"],"live")
        self.assertEqual([s["url"] for s in result["sources"] if s["level"].startswith("本次读取")],[self.confirmed["url"]])
        self.assertEqual(result["steps"],["核对装配图"])
        self.assertEqual([(x["name"],x["kind"]) for x in result["materialIdeas"]],[("叶轮",""),("轴承","import")])
        self.assertEqual([x["path"] for x in result["candidates"]],["spec"])

    def test_offline_field_help_and_upstream_failure(self):
        with patch.object(research,"ask_json",side_effect=AssertionError("should not go online")):
            result=a.assist("",a.context({"field":"materials.0.amount"}),self.catalog)
            self.assertEqual(result["mode"],"offline");self.assertFalse(result["trace"]["queries"]);self.assertIn("金额",result["steps"][0])
        with patch.object(research,"ask_json",side_effect=RuntimeError("secret provider response")):
            with self.assertRaisesRegex(research.ResearchUnavailable,"本地操作指引"):
                a.assist("key",a.context({"field":"quantity"}),self.catalog)

    def test_http_endpoint_uses_shared_budget_and_reports_outage(self):
        # Use the existing test HTTP harness without inheriting its release regression tests.
        harness=test_backend.WorkbenchBackendTest()
        harness.setUp()
        self.addCleanup(harness.doCleanups)
        svc,call=harness.http()
        for script in ("guide.js","guide-ui.js"):
            self.assertEqual(call(script)[0],200)
        dispatch=patch.object(harness_runtime,"dispatch_turn",side_effect=lambda *args:{"mode":"tool-only","modelCalls":0})
        dispatch.start()
        self.addCleanup(dispatch.stop)
        model={"guidance":json.dumps({"answer":"选取与本批对应的销售订单。","cites":[]}),"usedTools":["read_consult_evidence"],"runId":"test-run"}
        evidence={"sources":[],"trace":{"queries":[],"bodiesRead":0,"citations":0}}
        with patch.object(harness_runtime,"run_turn_agent",return_value=model),patch.object(research,"collect_turn_evidence",return_value=evidence):
            for i in range(6):
                status,_,raw=call("api/assist",{"field":"sale","question":"这项需要哪份资料？","privateOrder":"ignored"})
                self.assertEqual(status,200)
                result=json.loads(raw);self.assertEqual(result["guidanceMode"],"model");self.assertEqual(result["trace"]["bodiesRead"],0)
        status,_,raw=call("api/assist",{"question":"本单成本3000元"})
        self.assertEqual(status,400)
        with svc.store.db() as db:
            self.assertEqual(db.execute("SELECT n FROM quota WHERE k='model-task:day'").fetchone()[0],6)
        with patch.object(research,"collect_turn_evidence",return_value=evidence),patch.object(harness_runtime,"run_turn_agent",side_effect=harness_runtime.HarnessUnavailable("外部服务暂不可用",429)):
            status,_,raw=call("api/assist",{"field":"quantity"})
            self.assertEqual(status,503);self.assertEqual(json.loads(raw)["upstreamStatus"],429)
        svc.key=""
        status,_,raw=call("api/assist",{"field":"materials.0.origin"})
        self.assertEqual(status,200);self.assertEqual(json.loads(raw)["mode"],"offline")
        self.assertEqual(call("assistant_service.py")[0],404)

if __name__=="__main__":
    unittest.main()
