"""Synthetic public questions only. No DSH process, site, data service or browser."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import hainan_agent as agent


class SiteFeaturesTest(unittest.TestCase):
    question = "现在除了进口货物在海南加工再到内地以外，还有其他的功能么？"
    packet = {"scene":"journey", "kind":"resolve", "question":question}

    @classmethod
    def setUpClass(cls):
        rows = json.loads(Path(__file__).with_name("assistant-site-index.json").read_text("utf-8"))
        cls.features = {row["capability"]:row for row in rows if "capability" in row}

    def simulate(self, plan, **extra):
        packet = agent.turn_input({**self.packet, **extra})
        run = {"guidance":json.dumps(plan), "runId":"test", "usedTools":["resolve_tariff_subject"]}
        unexpected = AssertionError("unexpected lookup or second model call")
        with patch.object(agent.harness_runtime,"dispatch_turn",return_value={"mode":"tool-only","runId":"dispatch"}) as dispatch, \
             patch.object(agent.harness_runtime,"run_turn_agent",return_value=run) as model, \
             patch.object(agent.policy_rag_assistant,"active",return_value=True), \
             patch.object(agent.policy_rag_assistant,"answer",side_effect=unexpected), \
             patch.object(agent.business_policy_tools,"consult",side_effect=unexpected), \
             patch.object(agent.research,"collect_turn_evidence",side_effect=unexpected):
            result = agent.turn("fixture",packet,lambda: self.fail("unexpected policy catalog"))
        dispatch.assert_called_once_with("journey","resolve")
        self.assertEqual(model.call_count,1)
        self.assertEqual(model.call_args.args[2],"plan")
        projected = model.call_args.args[1]
        self.assertEqual(projected["question"],packet["question"])
        return result, projected

    def test_original_ordered_selection_and_read_only_response(self):
        self.assertEqual(set(self.features),{"sale","timing","funds","inquiry","purchase","exchange","balance","island"})
        for ids in [["sale","purchase"],["purchase","sale"]] + [[k] for k in self.features]:
            with self.subTest(ids=ids):
                reply,_ = self.simulate({"action":"site","features":ids})
                self.assertTrue(reply["ok"])
                self.assertEqual(reply["receipt"]["runId"],"dispatch")
                self.assertEqual(reply["action"],"public")
                self.assertEqual(reply["source"],"本站使用说明")
                self.assertEqual(reply["links"],[])
                self.assertEqual(reply["topic"],"本站使用说明 · " + "、".join(self.features[k]["title"] for k in ids))
                expected = ["{title}\n{tip}\n{path}".format(**self.features[k]) for k in ids]
                self.assertEqual(reply["answer"],"\n\n".join(expected))
                self.assertFalse(set(reply) & {"operation","choices","features","candidates","nextStep"})

    def test_repair_keeps_only_public_context_and_order_still_routes_locally(self):
        reply,context = self.simulate({"action":"site","features":["exchange"]},
            question="我问的是网站能否试算汇率变化",repair=True,previousQuestion=self.question,
            topic="本站使用说明",orderProduct="不应传出的商品",orderFlow="export")
        self.assertEqual(set(context),{"question","topic","previousQuestion","repair"})
        self.assertIn(self.features["exchange"]["title"],reply["answer"])
        self.assertNotIn("不应传出",str(reply))
        order,_ = self.simulate({"action":"order"},question="这单尾款到账前还差多少？")
        self.assertEqual(order["action"],"order")

    def test_site_question_then_order_do_not_mix(self):
        initial,_ = self.simulate({"action":"site","features":["funds"]}, question="网站能估垫资吗？")
        order,_ = self.simulate({"action":"order"},question="那本单要垫多少钱？",topic=initial["topic"])
        self.assertEqual(order["action"],"order")
        self.assertNotIn("answer",order)
        self.assertEqual(order["topic"],"")
        clarify,_ = self.simulate({"action":"clarify","clarification":"你想查看哪一步？"},
                                  question="这个呢？",topic=initial["topic"])
        self.assertEqual(clarify["action"],"clarify")
        self.assertNotEqual(clarify["source"],"本站使用说明")

    def test_client_cannot_supply_features_or_private_data(self):
        for extra in [{"features":["sale"]},{"siteFeatures":[]},{"capability":"purchase"},
                      {"action":"site"},{"question":"客户单价是 125 元，还能算毛利吗？"}]:
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                agent.turn_input({**self.packet,**extra})

    def test_recheck_model_result_and_reject_unverified_directory(self):
        good = {"action":"site","features":["sale"]}
        for change in [{"features":v} for v in ([],None,"sale",["sale","sale"],["missing"],[{}],
                                                ["sale","purchase","funds"])] + [
                {"links":[]},{"answer":"自行编写"},{"operation":"fill"},{"policyTools":["tariff_rate"]}]:
            with self.subTest(change=change), self.assertRaises(agent.harness_runtime.HarnessUnavailable):
                self.simulate({**good,**change})
        rows = list(self.features.values())
        for text in ("{","{}",json.dumps(rows[1:]),json.dumps([*rows,rows[0]]),
                     json.dumps([{**rows[0],"path":"外部入口"},*rows[1:]])):
            with patch.object(Path,"read_text",return_value=text), self.assertRaises(agent.harness_runtime.HarnessUnavailable):
                self.simulate(good)
        with patch.object(Path,"read_text",side_effect=FileNotFoundError), self.assertRaises(agent.harness_runtime.HarnessUnavailable):
            self.simulate(good)
