"""Isolated public turns. No DSH process, browser data, catalogue or network."""
import json
import unittest
from unittest.mock import patch

import hainan_agent as agent


class FollowupTest(unittest.TestCase):
    prior = "海南椰壳炭加工增值后卖到广州"
    changed = "那椰壳炭改在新加坡交货，要先核对什么？"
    export = {"action":"public", "topic":"海南椰壳炭出口新加坡", "subjects":["椰壳炭"],
              "direction":"export", "continuation":False, "processingRule":False}

    def simulate(self, question, plan, reply, *, sources=(), **context):
        packet = agent.turn_input({"kind":"resolve", "scene":"journey", "question":question,
                                   "topic":self.prior, **context})
        runs = [{"guidance":json.dumps(data), "runId":stage} for stage, data in (("plan",plan), ("answer",reply))]
        with patch.object(agent.harness_runtime, "dispatch_turn", return_value={"mode":"tool-only"}), \
             patch.object(agent.harness_runtime, "run_turn_agent", side_effect=runs) as model, \
             patch.object(agent.policy_rag_assistant, "active", return_value=False), \
             patch.object(agent.business_policy_tools, "consult", side_effect=AssertionError("unexpected catalogue")), \
             patch.object(agent.research, "collect_turn_evidence", return_value={"sources":sources, "trace":{}}) as collect:
            result = agent.turn("fixture", packet, lambda:{})
        self.assertEqual([call.args[2] for call in model.call_args_list], ["plan","answer"])
        request, evidence = (call.args[1] for call in model.call_args_list)
        self.assertEqual(request["question"], packet["question"])
        self.assertEqual(evidence["question"], packet["question"])
        return result, request, evidence, collect

    def test_same_good_new_destination_drops_old_topic_and_form_flow(self):
        reply = {"answer":"先请货代按新加坡交货重报运费和交期，再和买方确认交货条款。", "cites":[]}
        result, request, evidence, collect = self.simulate(
            self.changed, self.export, reply, orderProduct="椰壳炭", orderFlow="mainland")
        self.assertEqual(set(request), {"question","topic"})
        self.assertEqual(request["topic"], self.prior)
        self.assertEqual(collect.call_args.kwargs["scope_topic"], self.export["topic"])
        self.assertEqual(evidence["subject"], self.export["topic"])
        self.assertNotIn("knownSalesDestination", evidence)
        self.assertEqual(evidence["sources"], [])
        self.assertEqual(result["answer"], reply["answer"])
        self.assertEqual(result["topic"], self.export["topic"])

    def test_followup_threshold_reads_rule_before_answering(self):
        plan = {"action":"public", "topic":"椰壳炭享惠门槛", "subjects":["椰壳炭"],
                "direction":"domestic", "continuation":True, "processingRule":True}
        reply = {"answer":"在海南加工增值达到30%（含）以上，还需核对企业、工序等适用条件。", "cites":["P158"]}
        result, request, evidence, collect = self.simulate("那门槛是什么？", plan, reply, repair=True)
        self.assertTrue(request["repair"])
        self.assertIn(self.prior, collect.call_args.kwargs["scope_topic"])
        self.assertEqual([row["id"] for row in evidence["sources"]], ["P158"])
        self.assertIn("30%", evidence["sources"][0]["detail"])
        self.assertEqual(result["answer"], reply["answer"])
        self.assertEqual(result["links"], [agent.PROCESSING_RULE])
        self.assertEqual(result["trace"]["citations"], 1)

    def test_form_reference_does_not_override_a_correction_but_still_works_on_continuation(self):
        reply = {"answer":"先看交货条款中写明的实际收货地，再和货代核对运费与交期。", "cites":[]}
        order = {"orderProduct":"椰壳炭", "orderFlow":"mainland"}
        _, _, changed, _ = self.simulate("那本批椰壳炭改在新加坡交货，要先核对什么？", self.export, reply, **order)
        self.assertNotIn("knownSalesDestination", changed)
        continuing = {**self.export, "topic":self.prior, "direction":"domestic", "continuation":True}
        _, _, same, _ = self.simulate("那本批交货要先核对什么？", continuing, reply, **order)
        self.assertEqual(same["knownSalesDestination"], "卖到内地")

    def test_answer_cannot_supply_its_own_rule_after_correction(self):
        for refs in ([], ["P158"]):
            with self.subTest(cites=refs):
                reply = {"answer":"加工增值达到30%，进入新加坡可以直接免税。", "cites":refs}
                result, _, evidence, _ = self.simulate(self.changed, self.export, reply)
                self.assertEqual(evidence["sources"], [])
                self.assertNotIn("30%", result["answer"])
                self.assertNotIn("直接免税", result["answer"])
                self.assertEqual(result["links"], [])
                self.assertEqual(result["trace"]["citations"], 0)

    def test_rule_choice_can_use_context_without_a_keyword_in_question(self):
        plan = {"action":"public", "topic":"海南内销加工门槛", "subjects":["椰壳炭"],
                "direction":"domestic", "continuation":True, "processingRule":True}
        reply = {"answer":"在海南加工增值达到30%（含）以上，还需核对企业和工序。", "cites":["P158"]}
        result, _, evidence, _ = self.simulate("要做到多少才行？", plan, reply, topic="椰壳炭在海南加工后卖到广州，想了解减免条件")
        self.assertEqual([row["id"] for row in evidence["sources"]], ["P158"])
        self.assertEqual(result["answer"], reply["answer"])

    def test_explicit_no_rule_wins_even_when_the_question_names_the_old_policy(self):
        plan = {"action":"public", "topic":"椰壳炭销往广州的装箱明细", "subjects":["椰壳炭"],
                "direction":"domestic", "continuation":True, "processingRule":False}
        reply = {"answer":"把装箱明细和实际包装逐项核对，先看外箱标记、内装品名和件数。", "cites":[]}
        result, _, evidence, _ = self.simulate("那加工增值先放一放，装箱明细从哪里核对？", plan, reply)
        self.assertEqual(evidence["sources"], [])
        self.assertEqual(result["answer"], reply["answer"])

    def test_processing_threshold_does_not_establish_the_tariff_rate(self):
        plan = {"action":"public", "topic":"椰壳炭享惠门槛和关税", "subjects":["椰壳炭"],
                "direction":"domestic", "continuation":True, "processingRule":True}
        for answer in ("椰壳炭进口关税税率为30%。", "加工增值达到30%，进口关税税率为30%。"):
            with self.subTest(answer=answer):
                result, _, _, _ = self.simulate("那条件和实际关税呢？", plan, {"answer":answer, "cites":["P158"]})
                self.assertNotIn("税率为30%", result["answer"])
                self.assertEqual(result["links"], [])
        rate = {"id":"E1", "subject":"椰壳炭", "detail":"椰壳炭模拟进口关税税率为30%。", "strength":"binding"}
        reply = {"answer":"加工增值达到30%，另查到椰壳炭模拟进口关税税率为30%。", "cites":["P158","E1"]}
        result, _, _, _ = self.simulate("那条件和实际关税呢？", plan, reply, sources=[rate])
        self.assertEqual(result["answer"], reply["answer"])
        self.assertEqual(result["links"], [agent.PROCESSING_RULE, rate])

    def test_web_threshold_cannot_bring_another_goods_rate_into_evidence(self):
        page = {"id":"W1", "url":"https://www.customs.gov.cn/test", "title":"测试用公告",
                "body":"木炭税率5%，在海南加工增值达到30%以上的条件另行核对。"}
        answer = "加工增值达到30%，椰壳炭税率5%。"
        row = agent._web_sources([page], answer, ["椰壳炭"])["W1"]
        self.assertIn("加工增值达到30%", row["detail"])
        self.assertNotIn("5%", row["detail"])

    def test_new_route_cannot_reuse_retracted_destination_as_evidence(self):
        plan = {**self.export, "action":"compare", "topic":"海南椰壳炭直运与转运", "itinerary":{
            "origin":"海南", "destination":"广州", "stops":["新加坡"], "alternatives":["直运","经新加坡中转"]}}
        question = "那椰壳炭改从海南出发，终点还没定，直运和经新加坡中转怎么比？"
        result, _, evidence, _ = self.simulate(question, plan, {"answer":"先核对目的地。","cites":[]})
        self.assertEqual(evidence["itinerary"]["destination"], "")
        self.assertNotIn("广州", result["answer"])
        self.assertIn("新加坡", result["answer"])


if __name__ == "__main__":
    unittest.main()
