import json
import unittest
from unittest.mock import patch

import hainan_agent as agent
import harness_runtime as runtime


class ConsultActionsTest(unittest.TestCase):
    def test_business_step_uses_supplied_facts_and_never_the_model_legal_claim(self):
        plan = {"action":"public","topic":"交货地点","topics":[],"queries":[],"subjects":["光谱仪"],"direction":""}
        q = "光谱仪交货从舟山改到盐田，我能免税吗？"
        reply = {"answer":"不需要许可证，税率为0%。","cites":[],
                 "nextStep":{"kind":"delivery_change","first":"舟山","second":"盐田"}}
        with patch.object(agent.research,"collect_turn_evidence",return_value={"sources":[],"trace":{}}), patch.object(agent,"_model",return_value=reply):
            result = agent._consult("test",q,plan,{}, {})
        self.assertIn("舟山",result["answer"])
        self.assertIn("盐田",result["answer"])
        self.assertIn("运费",result["answer"])
        self.assertNotIn("0%",result["answer"])
        self.assertNotIn("不需要许可证",result["answer"])
        self.assertEqual(result["links"],[])

    def test_unseen_product_and_untrusted_slots(self):
        q = "换个话题，先不看之前的电机。转问海藻糖的出口。"
        step = {"kind":"topic_switch","first":"电机","second":"海藻糖"}
        self.assertIn("海藻糖",agent._practical_step(step,q))
        self.assertFalse(agent._practical_step({**step,"second":"糖粉"},q))
        self.assertFalse(agent._practical_step({**step,"second":"可以免税"},q+"可以免税吗？"))
        self.assertFalse(agent._practical_step(step,"关于电机与海藻糖"))

    def test_binding_sources_keep_the_evidence_path(self):
        row={"id":"E1","detail":"样品税率5%。","strength":"binding","title":"测试证据","subject":"样品","level":"测试"}
        plan={"action":"public","topic":"样品税率","subjects":["样品"],"topics":[],"queries":[],"direction":""}
        reply={"answer":"原文列出的税率为5%。","cites":["E1"],"nextStep":{"kind":"identify_specs","item":"样品","factor":"form"}}
        with patch.object(agent.research,"collect_turn_evidence",return_value={"sources":[row],"trace":{}}),patch.object(agent,"_model",return_value=reply):
            result=agent._consult("test","这个样品的税率是多少？",plan,{}, {})
        self.assertEqual(result["links"],[row])
        self.assertIn("5%",result["answer"])

    def test_format_retry_is_shared_across_stages_and_never_applies_to_provider_errors(self):
        message=runtime.ReplyFormatError("bad json")
        good={"guidance":"{}","usedTools":["x"],"runId":"test"}
        receipt={"mode":"tool-only"}
        with patch.object(runtime,"run_turn_agent",side_effect=[message,good,message]) as run:
            self.assertEqual(agent._model("test",{},"plan",receipt),{})
            with self.assertRaises(runtime.ReplyFormatError):
                agent._model("test",{},"answer",receipt)
            self.assertEqual(run.call_count,3)
            self.assertEqual(receipt["formatRetries"],1)
        with patch.object(runtime,"run_turn_agent",side_effect=runtime.HarnessUnavailable("busy",429)) as run:
            with self.assertRaises(runtime.HarnessUnavailable):
                agent._model("test",{},"plan",{})
            self.assertEqual(run.call_count,1)


class ModelFirstAnswersTest(unittest.TestCase):
    """小助手以大模型的回答为主体；只有回答里出现没有依据的税率、税号、许可或资格断言时，才退回核对提示。"""
    white={"sources":[],"trace":{"queries":[],"bodiesRead":0,"citations":0}}
    plan={"action":"public","topic":"椰壳炭加工活性炭","topics":[],"queries":[],"subjects":["椰壳炭"],"direction":"import"}

    def consult(self,reply,sources=None,question="进口椰壳炭到海南加工成活性炭，可以享受什么政策？"):
        evidence=self.white if sources is None else {"sources":sources,"trace":{}}
        with patch.object(agent.research,"collect_turn_evidence",return_value=evidence), patch.object(agent,"_model",return_value=reply):
            return agent._consult("test",question,self.plan,{}, {})

    def test_safe_explanation_is_kept_instead_of_a_stock_phrase(self):
        text=("可以重点看海南自由贸易港的加工增值政策：鼓励类企业在海南加工后，增值部分达到规定比例的货物进入内地，"
              "可以按规定申请免征进口关税。要先核实企业资质、实际工序和增值比例，再向海关确认。")
        result=self.consult({"answer":text,"cites":[],"nextStep":{"kind":"processing","item":"椰壳炭","first":"加工成活性炭"}})
        self.assertEqual(result["answer"],text)
        self.assertNotIn("进厂时的样子",result["answer"])
        self.assertEqual(result["source"],"一般说明 · 依据待核")
        self.assertEqual(result["links"],[])

    def test_unsourced_rates_licences_and_codes_still_fall_back(self):
        for text in ("税率为6%，无需许可。","这批货可以直接免税。","海关编码是 4402200000。","按第十一条办理。","这批活性炭进口要先办检疫许可，海关会核对加工记录。","你得查一下。"):
            with self.subTest(text=text):
                result=self.consult({"answer":text,"cites":[],"nextStep":{"kind":"processing","item":"椰壳炭","first":"加工成活性炭"}})
                self.assertNotEqual(result["answer"],text)

    def test_background_sources_keep_the_model_wording(self):
        row={"id":"E1","detail":"海南自贸港加工增值政策介绍。","strength":"context","title":"背景报道","subject":"加工增值","level":"新闻"}
        text="背景资料介绍了加工增值政策的大致思路：在海南加工、增值达到规定比例后再进入内地。具体是否适用，要按这批货的工序和比例核实。"
        result=self.consult({"answer":text,"cites":["E1"]},sources=[row])
        self.assertEqual(result["answer"],text)
        self.assertEqual(result["links"],[row])

    def test_related_questions_are_answered_together(self):
        self.assertEqual(agent._parts("现在增值率多少？够 30% 吗？"),["现在增值率多少？够 30% 吗？"])
        self.assertEqual(len(agent._parts("椰壳炭进口要什么单证？另外，活性炭内销要交什么税？")),2)

    notice={"id":"W1","url":"https://www.customs.gov.cn/customs/302249/notice158.html","title":"海关总署公告2025年第158号",
            "body":"海关总署公告2025年第158号\n为落实海南自由贸易港政策，现将有关事项公告如下：\n鼓励类产业企业生产的含进口料件、在海南加工增值达到30%（含）以上的货物，"
                   "从海南进入内地免征进口关税。\n特此公告。\n海关总署\n2025年6月1日"}

    def test_pages_the_model_read_online_become_the_links(self):
        text="在海南加工增值达到 30% 以上、再卖到内地的货物，可以免征进口关税。要先确认企业属于鼓励类产业。"
        result=self.consult({"answer":text,"cites":["W1"],"webPages":[self.notice]})
        self.assertEqual(result["answer"],text)
        self.assertEqual(result["links"][0]["url"],self.notice["url"])
        self.assertEqual(result["trace"]["webPages"],1)

    def test_a_rate_the_page_does_not_state_is_not_accepted(self):
        result=self.consult({"answer":"这类货物的进口关税税率为 6%，加工后再按规定核对。","cites":["W1"],"webPages":[self.notice]})
        self.assertNotIn("6%",result["answer"])

    def test_a_rate_listed_for_another_product_on_the_page_is_not_accepted(self):
        table={**self.notice,"body":self.notice["body"]+"\n附表：木炭 进口关税税率 5%\n椰壳炭 进口关税税率 8%"}
        wrong=self.consult({"answer":"椰壳炭的进口关税税率为 5%，加工后还要核对增值比例。","cites":["W1"],"webPages":[table]})
        self.assertNotIn("5%",wrong["answer"])
        right=self.consult({"answer":"椰壳炭的进口关税税率为 8%，加工后还要核对增值比例。","cites":["W1"],"webPages":[table]})
        self.assertIn("8%",right["answer"])

    def test_a_page_the_model_did_not_read_is_dropped_not_fatal(self):
        text="可以看海关总署的公告，按加工增值比例核对是否适用，再确认企业属于鼓励类产业。"
        result=self.consult({"answer":text,"cites":["W2"],"webPages":[self.notice]})
        self.assertEqual(result["answer"],text)
        self.assertEqual(result["links"],[])

    def test_source_ids_do_not_show_in_the_answer(self):
        text="香料类原辅料目前不在现行清单里（W1），以后按负面清单管理（W1、E2），要以正式公布为准。"
        result=self.consult({"answer":text,"cites":["W1"],"webPages":[self.notice]})
        self.assertEqual(result["answer"],"香料类原辅料目前不在现行清单里，以后按负面清单管理，要以正式公布为准。")

    def test_pages_written_into_the_answer_by_the_model_are_ignored(self):
        run={"guidance":json.dumps({"answer":"好","cites":[],"webPages":[self.notice]}),"runId":"r","usedTools":[],"model":"m","reasoningEffort":"max"}
        with patch.object(agent.harness_runtime,"run_turn_agent",return_value=run):
            self.assertEqual(agent._model("test",{},"answer",{"mode":"x"})["webPages"],[])

    def test_processing_rule_is_handed_to_the_model_as_citable_evidence(self):
        # 问加工增值免关税的条件：海关总署 158 号公告的要点总交给模型，模型可以引用它作答。
        seen={}
        def model(key,bound,operation,receipt):
            seen.update(bound)
            return {"answer":"按海关总署 158 号公告，鼓励类产业企业在海南加工、增值达到 30% 以上的货物进入内地免征进口关税；只换包装等微小加工不算。","cites":["P158"]}
        with patch.object(agent.research,"collect_turn_evidence",return_value=self.white), patch.object(agent,"_model",side_effect=model):
            result=agent._consult("test","海南加工增值免关税要满足哪些条件？",self.plan,{}, {})
        self.assertIn("P158",[row["id"] for row in seen["sources"]])
        self.assertIn("30%",[row for row in seen["sources"] if row["id"]=="P158"][0]["detail"])
        self.assertIn("30%",result["answer"])
        self.assertEqual(result["links"][0]["id"],"P158")
        self.assertEqual(result["source"],"已核对公开资料")
        # 与加工增值无关的问题不硬塞这条依据。
        seen.clear()
        with patch.object(agent.research,"collect_turn_evidence",return_value=self.white), patch.object(agent,"_model",side_effect=lambda *a:(seen.update(a[1]) or {"answer":"沉香出口先核对物种和目的地要求，再准备单证。","cites":[]})):
            agent._consult("test","海南出口沉香要准备哪些单证？",self.plan,{}, {})
        self.assertNotIn("P158",[row["id"] for row in seen["sources"]])

    def test_archive_excerpt_does_not_answer_policy_questions_when_a_model_is_available(self):
        # 线上开着法规原文库：有模型时不在 _consult 里再摘一句原文，答案来自模型，并附 158 号公告。
        model=lambda key,bound,op,receipt:{"answer":"鼓励类产业企业在海南加工、增值达到 30% 以上的货物进入内地免征进口关税。","cites":["P158"]}
        with patch.object(agent.policy_rag_assistant,"active",return_value=True),              patch.object(agent.policy_rag_assistant,"answer",side_effect=AssertionError("keyword excerpt")),              patch.object(agent.research,"collect_turn_evidence",return_value=self.white), patch.object(agent,"_model",side_effect=model):
            result=agent._consult("test","海南加工增值免关税要满足哪些条件？",self.plan,{}, {})
        self.assertIn("30%",result["answer"])
        # 没有模型时，仍用原文摘录。
        local={"action":"public","answer":"原文写的是：……","links":[],"evidenceMode":"local-extract"}
        with patch.object(agent.policy_rag_assistant,"active",return_value=True),              patch.object(agent.policy_rag_assistant,"answer",return_value=local):
            self.assertEqual(agent._consult("","海南加工增值免关税要满足哪些条件？",self.plan,{}, {})["evidenceMode"],"local-extract")

    def test_processing_rule_is_not_forced_onto_other_policies(self):
        for question in ("海南零关税商品清单里有哪些原料？","离岛免税购物每人额度多少？","这批货关税 30% 吗？"):
            self.assertIsNone(agent.PROCESSING_TOPIC.search(question),question)
        for question in ("加工增值率怎么算？","只换包装能享受加工增值免关税吗？","鼓励类企业加工后能免进口关税吗？"):
            self.assertIsNotNone(agent.PROCESSING_TOPIC.search(question),question)

    def test_model_return_to_the_order_is_not_overruled_by_wording(self):
        packet={"question":"那我这批呢？","topic":"沉香出口","scene":"journey","kind":"resolve"}
        back={"action":"order","subjects":[],"topic":"","queries":[],"topics":[],"direction":"","clarification":""}
        with patch.object(agent,"_model",return_value=back):
            self.assertEqual(agent._scope("test",packet,{})["action"],"order")
        stay={**back,"subjects":["沉香"]}
        with patch.object(agent,"_model",return_value=stay):
            self.assertEqual(agent._scope("test",{**packet,"question":"它的单证呢？"},{})["action"],"public")

