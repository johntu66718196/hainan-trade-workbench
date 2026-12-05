import unittest
from unittest.mock import patch

import coach_service as coach


COST = dict(topic="cost", mode="teach", event="open", choice="none", outcome="loss", basis="example")


class EventTests(unittest.TestCase):
    def test_discussion_binds_the_question_to_the_exercise_without_order_data(self):
        packet = dict(practice="ingredient", phase="result", selection="retained", choice="none",
                      basis="example", previous="side", question="材料只用了一部分，怎样看领料单？")
        validated = coach.public_event(packet)
        result = {"guidance": "先核实本批实际领用的品种和数量。", "runId": "test"}
        with patch.object(coach, "run_classroom", return_value=result) as model:
            response = coach.guide("test", validated)
        context = model.call_args.args[1]
        self.assertEqual(context["material"]["previousSubject"], "境内配石")
        self.assertIn("镶在本批", context["material"]["selectedAnswer"])
        self.assertEqual(context["studentQuestion"], validated["question"])
        self.assertEqual(response["source"], coach.INGREDIENT_SOURCE)
        for changes in ({"orderId": "private"}, {"question": "这单客户名称叫什么"},
                        {"question": "采购金额为三万元"}, {"basis": "order"}, {"selection": "blocked"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                coach.public_event({**packet, **changes})

    def test_short_internal_choices_and_empty_feedback_never_reach_the_exercise(self):
        for text in ("甲", "乙。", "", "好的", "建议核实。"):
            with self.subTest(text=text), patch.object(coach, "run_coach", return_value={"guidance": text}):
                with self.assertRaises(coach.HarnessUnavailable):
                    coach.guide("test", COST)

    def test_public_schema_rejects_free_text_money_and_mismatched_cases(self):
        for changes in ({"amount": 18000}, {"topic": "合同正文"}, {"outcome": ["loss"]},
                        {"outcome": "blocked"}, {"choice": "cost"}, {"event": "answer"},
                        {"mode": "branch", "event": "answer", "choice": "both"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                coach.public_event({**COST, **changes})

    def test_local_numbers_and_private_context_are_unnecessary(self):
        for changes in ({}, {"event": "answer", "choice": "eligibility"},
                        {"topic": "process", "mode": "branch", "event": "change",
                         "outcome": "blocked", "basis": "order"}):
            body = {**COST, **changes}
            self.assertEqual(coach.public_event(body), body)

    def test_only_process_feedback_includes_the_customs_source(self):
        run = {'guidance': '核对本次更改。', 'other': 'private', 'runId': 'cce97285-6dd3-44ad-af97-dfe9e9ff7083',
               'runtimeVersion': '0.2.2-rc.5', 'usedTools': ['get_case_evidence']}
        with patch.object(coach, 'run_coach', return_value=run):
            money = coach.guide('test', COST)
            self.assertEqual(money['receipt']['tools'], run['usedTools'])
            self.assertNotIn('source', money)
            self.assertNotIn('other', money)
            law = coach.guide('test', {**COST, 'topic': 'process', 'outcome': 'blocked'})
            self.assertEqual(law['source'], coach.PROCESS_SOURCE)
            example = coach.guide('test', {**COST, 'topic': 'ingredient', 'outcome': 'retained'})
            self.assertEqual(example['source'], coach.INGREDIENT_SOURCE)

    def test_unavailable_model_does_not_get_a_success_badge(self):
        with patch.object(coach, 'run_coach', return_value={'guidance': '  '}):
            with self.assertRaises(coach.HarnessUnavailable):
                coach.guide('', COST)
