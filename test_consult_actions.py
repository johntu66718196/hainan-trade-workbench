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
