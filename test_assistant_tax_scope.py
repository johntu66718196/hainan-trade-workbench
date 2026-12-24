"""Synthetic field-help regressions. No model provider, catalog or user workbook."""
import unittest
from unittest.mock import patch

import assistant_service as service
import hainan_agent


QUESTION = "如果达到30%，就一定免所有税吗？进口环节增值税如何处理，还要核对什么条件？"
PLAN = "原始业务设想：计划在海南加工吨袋"


class FieldTaxScope(unittest.TestCase):
    def answer(self, question=QUESTION, *, spec="", field="general", model=None):
        fields = service.context(dict(field=field, question=question, spec=spec))
        response = dict(answer=model, links=[], trace={}, evidenceMode="retrieved",
                        materialIdeas=[], candidates=[])
        with patch.object(hainan_agent.harness_runtime, "dispatch_turn", return_value={"mode":"tool-only"}), \
             patch.object(hainan_agent.policy_rag_assistant, "active", return_value=False), \
             patch.object(hainan_agent, "_consult", return_value=response) as consult:
            result = hainan_agent.answer_order("mock" if model else "", fields, {})
        self.assertEqual(consult.call_count, int(bool(model)))
        return result

    def assert_scope(self, result):
        for word in ("进口关税", "进口环节增值税", "消费税", "照章征收", "鼓励类",
                     "独立法人", "备案", "进口料件", "工序", "排除"):
            self.assertIn(word, result["answer"])
        sources = [s for s in result["sources"] if s["url"] == service.RULE_URL]
        self.assertEqual(len(sources), 1)
        for article in ("第二条", "第三条", "第四条", "第十一条"):
            self.assertIn(article, sources[0]["detail"])

    def test_no_matching_across_fields(self):
        result = self.answer(spec=PLAN, model="只要过线就全免。")
        self.assertNotIn("经营目标",result["answer"])
        self.assert_scope(result)

    def test_same_question_without_context_offline(self):
        self.assert_scope(self.answer())
        self.assert_scope(self.answer(field="sale"))

    def test_explicit_target_is_additional(self):
        result = self.answer("假设加工增值率达标，可以免掉哪些税？")
        self.assert_scope(result)
        self.assertIn("试算",result["answer"])
        self.assertFalse(result["answer"].startswith("经营目标"))

    def test_bad_model_cannot_relieve_other_taxes(self):
        for q, bad in (
            ("加工增值满百分之三十，哪些税可以免？","进口环节增值税也全免。"),
            ("达到３０％还能免什么税？","都不用交。"),
            ("加工增值进内地时，消费税也能免吗？","消费税可以直接免。"),
            ("假设达到30%，税全免吗？","任何企业达到比例就能享惠。"),
            ("海南加工增值达标后还要办哪些手续才能减免关税？","税款全部免征。"),
        ):
            with self.subTest(q=q):
                result = self.answer(q, model=bad)
                self.assert_scope(result)
                self.assertNotIn(bad, result["answer"])

    def test_ineligible_company_and_process(self):
        wrong = "满足比例后本批免税。"
        for premise in ("企业不属于鼓励类产业", "本公司未备案", "加工时只换包装"):
            with self.subTest(premise=premise):
                result = self.answer(premise+"，加工增值达30%能免税吗？",model=wrong)
                self.assertNotIn(wrong, result["answer"])
                self.assert_scope(result)
                self.assertIn("不适用",result["answer"])

    def test_receipt_and_process_guards_remain(self):
        result = self.answer("只贴标，假设达到30%，可以勾选回执并免税吗？",
                             field="receipt",model="可以直接确认。")
        self.assert_scope(result)
        self.assertIn("微小",result["answer"])
        self.assertIn("免征进口关税确认编号",result["answer"])
        self.assertNotIn("可以直接确认",result["answer"])

    def test_goal_cannot_replace_unrelated_business_guidance(self):
        reply = "领料记录和工单可用于核对实际工序。"
        result = self.answer("加工阶段需要哪些记录？",spec="经营目标为加工增值率30%",model=reply)
        self.assertIn(reply, result["answer"])
        self.assertNotIn("经营目标", result["answer"])

    def test_unrelated_tax_rate_does_not_activate_threshold(self):
        reply = "先核对进口料件税号和原产地。"
        for q in ("这批料件的进口关税税率是30%吗？","预付比例达到30%，会影响交货吗？",
                  "核算加工增值率时，境内采购价格包含增值税吗？","毛利率达到30%可以免税吗？"):
            with self.subTest(q=q):
                self.assertEqual(self.answer(q,model=reply)["answer"],reply)

    def test_receipt_not_implied_by_separate_policy_question(self):
        result = self.answer(field="receipt")
        self.assert_scope(result)
        self.assertNotIn("免征进口关税确认编号", result["answer"])

    def test_field_advice_never_supplies_unsafe_second_answer(self):
        fields = service.context(dict(field="general", question=QUESTION))
        bad = "增值税也全部免掉。"
        with patch.object(service.research,"ask_json",return_value=dict(
                answer=bad,steps=[bad],ideas=[bad],questions=[bad],documents=[bad])):
            result = service.assist("mock",fields,{})
        self.assert_scope(result)
        self.assertNotIn(bad,str(result))


if __name__ == "__main__":
    unittest.main()
