"""Only the previous public question can accompany a repair. No live model or HTTP."""
import json
import unittest
from unittest.mock import patch

import hainan_agent as agent
import test_turn_followup


class RepairTurnTest(unittest.TestCase):
    original="海南椰壳炭加工后卖到广州，要先核对哪些交货资料？"
    correction="答非所问，我说的是在新加坡交货"

    def test_correction_is_current_question(self):
        fixture=test_turn_followup.FollowupTest()
        result,request,evidence,collect=fixture.simulate(
            self.correction,fixture.export,{"answer":"先请货代按新加坡重新核对交货资料。","cites":[]},
            repair=True,previousQuestion=self.original,orderProduct="隐去的表单品名",orderFlow="mainland")
        self.assertEqual(set(request),{"topic","question","repair","previousQuestion"})
        self.assertIn("广州",request["previousQuestion"])
        self.assertIn("新加坡",request["question"])
        self.assertTrue(request["repair"])
        self.assertIn("新加坡",result["topic"])
        for scope in (evidence,collect.call_args.kwargs):
            copy=json.dumps(scope,ensure_ascii=False)
            self.assertNotIn("广州",copy)
            self.assertNotIn("隐去的表单品名",copy)
            self.assertNotIn("previousQuestion",copy)

    def test_prior_context_only_on_repair_and_same_privacy_as_question(self):
        base={"scene":"journey","kind":"resolve","question":self.correction,"repair":True}
        for invalid in ("客户名称是某家工厂","货款36万元","这批数量为200件","40000","问"*301,"㍿"*80,["上个问题"],None):
            with self.subTest(invalid=invalid),self.assertRaises(ValueError):
                agent.turn_input({**base,"previousQuestion":invalid})
        for override in ({"repair":False},{"repair":"true"},{"kind":"local"},{"history":[]},{"orderId":"local-only"}):
            with self.subTest(override=override),self.assertRaises(ValueError):
                agent.turn_input({**base,"previousQuestion":self.original,**override})
        valid=agent.turn_input({**base,"previousQuestion":"问"*300})
        self.assertEqual(len(valid["previousQuestion"]),300)

    def test_no_topic_and_no_flow_leak(self):
        packet=agent.turn_input({"scene":"journey","kind":"resolve","question":"答非所问",
                                "orderProduct":"表单品名","orderFlow":"mainland",
                                "previousQuestion":self.original,"repair":True})
        with patch.object(agent,"_model",return_value={"action":"public","topic":"交货资料","continuation":True}) as model:
            agent._scope("mock",packet,{})
        request=model.call_args.args[1]
        self.assertEqual(request["question"],"答非所问")
        self.assertIn("广州",request["previousQuestion"])
        self.assertNotIn("orderFlow",request)
        self.assertNotIn("orderProduct",request)
