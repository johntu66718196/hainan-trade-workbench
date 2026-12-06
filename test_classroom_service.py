import unittest
from unittest.mock import patch

import classroom_service as service


class GroundedClassroomTests(unittest.TestCase):
    def test_home_case_tutor_uses_same_published_case_as_the_quiz(self):
        for key, choice, detail in [("verified-c19","below","0.01 元"),("verified-c20","at","刚好达到"),
                                    ("verified-c18","more","145,890"),("verified-c09","less","17,039")]:
            with self.subTest(key=key),patch.object(service,"run_classroom",side_effect=self.tutor_reply) as tutor:
                reply=service.guide("test",{"lessonId":"hainan-value","variantId":key,"choiceId":choice,
                    "action":"explain","phase":"practice","question":"我选的这项该怎么判断？"})
                material=tutor.call_args.args[1]["material"]
                self.assertIn("首页虚构教学案例",material["scenario"])
                self.assertEqual(next(r for r in service.catalogue()[0]["hainan-value"]["practice"] if r["id"]==key)["correctOptionId"],choice)
                self.assertIn(detail,reply["guidance"])

    @staticmethod
    def tutor_reply(key, context):
        return {"guidance": next(iter(context["boundary"]["followups"])) if "boundary" in context else "先核对是否已含在成交价。",
                "runtimeVersion":"test", "usedTools":["read_lesson"], "runId":"test-receipt"}

    def ask(self, question, lesson="hs"):
        return service.guide("test", {"lessonId": lesson, "action":"hint", "question":question})

    def test_review_uses_current_exercise_option_before_generic_code_fallback(self):
        lessons, _ = service.catalogue()
        with patch.object(service, "run_classroom", return_value={
                "guidance": "只能核对十位编码", "runId": "stub", "runtimeVersion": "test",
                "usedTools": ["read_lesson"]}):
            for lesson in lessons.values():
                packet = {"lessonId": lesson["id"], "phase": "practice", "action": "hint",
                          "question": "我选的这项该怎么判断？"}
                self.assertIn("先在左边选", service.guide("test", packet)["guidance"])
                for index, option in enumerate(lesson["options"]):
                    with self.subTest(lesson=lesson["id"], option=option["id"]):
                        answer = service.guide("test", {**packet, "choiceId": option["id"]})["guidance"]
                        self.assertIn(f"选项 {chr(65 + index)}", answer)
                        self.assertIn(option["feedback"], answer)
                        self.assertIn("判断正确" if option["id"] == lesson["correctOptionId"] else "判断有误", answer)

    def test_rehearsal_snapshot_is_derived_from_the_public_lesson(self):
        packet={"lessonId":"hainan-value","action":"hint","phase":"explore","saleTenths":"771","question":"这时是多少？"}
        with patch.object(service, "run_classroom", side_effect=self.tutor_reply) as run:
            service.guide("test",packet)
            self.assertIn("28.5%",run.call_args.args[1]["material"]["animation"])
            service.guide("test",{**packet,"saleTenths":"780"})
            self.assertIn("已达到",run.call_args.args[1]["material"]["animation"])
            service.guide("test",{"lessonId":"valuation","action":"hint","phase":"explore","setting":"1"})
            self.assertIn("20.8 万",run.call_args.args[1]["material"]["animation"])
            for extra in ({"saleTenths":"810.9"},{"saleTenths":"774","setting":"987"},{"phase":"practice"},{"setting":{"order":"私有"}}):
                with self.assertRaises(ValueError):service.guide("test",{**packet,**extra})

    def test_country_scope_binds_source_and_never_copies_a_foreign_suffix(self):
        with patch.object(service, "run_classroom", side_effect=self.tutor_reply):
            jp=self.ask("德国的十位编码可以直接写进日本进口报关单吗？")
            self.assertIn("九位",jp["guidance"])
            self.assertIn("三位日本国内码",jp["guidance"])
            self.assertIn("customs.go.jp",jp["source"]["url"])
            other=self.ask("墨西哥给出的十位税号能否沿用到智利？")
            self.assertIn("没有核实",other["guidance"])
            self.assertNotIn("九位",other["guidance"])
            self.assertNotIn("十位",other["guidance"])
            self.assertIn("wcoomd.org",other["source"]["url"])

    def test_future_rates_and_amounts_in_a_classroom_example(self):
        with patch.object(service, "run_classroom", side_effect=self.tutor_reply) as run:
            future=self.ask("肯尼亚明年向瑞士出口研磨机，瑞士进口税率是多少？","duty")
            self.assertIn("指定日期的有效税率",future["guidance"])
            self.assertNotIn("本课没有核实你所问目的地的完整编码",future["guidance"])
            self.ask("题中计税价格不变，两种税率该选哪个？","duty")
            self.assertNotIn("boundary",run.call_args.args[1])
            self.assertIn("成交价",self.ask("如果包装单列，会影响估价吗？","valuation")["guidance"])

    def test_unsolicited_digits_and_rates_do_not_pass_off_as_lesson_evidence(self):
        def answer(text):
            return {"guidance":text,"runtimeVersion":"test","usedTools":["read_lesson"],"runId":"test-receipt"}
        for bad, lesson, term in [("荷兰要填后四位。","hs","后四位"),("编码为84131100。","hs","84131100"),
                                  ("本批税率为0%。","hainan-value","0%"),("实际税率是百分之八。","duty","百分之八")]:
            with self.subTest(bad=bad), patch.object(service,"run_classroom",return_value=answer(bad)):
                guidance=self.ask("应先看哪个信息？",lesson)["guidance"]
                self.assertNotIn(term,guidance)
        with patch.object(service,"run_classroom",return_value=answer("两地可以先核对同一版 HS 的前六位；货物是整机还是部件？")):
            self.assertIn("整机还是部件",self.ask("应先看哪个信息？")["guidance"])

    def test_worked_ratio_uses_this_exercise_and_keeps_its_policy_source(self):
        request = {"lessonId":"hainan-value","variantId":"value-p3","choiceId":"below",
                   "phase":"practice","action":"explain","question":"为什么差一百元就不够？"}
        for sentence in ("算出的加工增值率为 29.970%，还差 100 元。", "计算得到 29.9719%，未过线。"):
            result = {"guidance":sentence,"runtimeVersion":"test","usedTools":["read_lesson"],"runId":"mock"}
            with self.subTest(sentence=sentence), patch.object(service,"run_classroom",return_value=result):
                out = service.guide("test", request)
                self.assertIn("100 元", out["guidance"])
                self.assertEqual(out["source"]["url"], service.catalogue()[1]["cn-hainan"]["url"])
                self.assertNotIn("税号", out["guidance"])

    def test_calculated_feedback_for_all_published_competition_variants(self):
        receipt={"guidance":"混入一个错误金额 999 元并乱引条款", "runtimeVersion":"test",
                 "usedTools":["read_lesson"], "runId":"trace"}
        for variant, pick, percentage, gap in [("p1","above","40.45%","37,200 元"),
                ("p2","at","＝30%","刚好达到门槛"),("p3","at","29.97%","100 元"),("p4","below","23.15%","27,800 元")]:
            request={"lessonId":"hainan-value","variantId":"value-"+variant,"phase":"practice",
                     "choiceId":pick,"action":"explain","question":"你按题目里的数字讲一下，我为什么选对了？"}
            with self.subTest(variant=variant),patch.object(service,"run_classroom",return_value=receipt) as tutor:
                out=service.guide("test",request)
                text=out["guidance"]
                self.assertIn("worked",tutor.call_args.args[1])
                self.assertIn(percentage,text)
                self.assertIn(gap,text)
                self.assertIn("题应选" if variant=="p3" else "是对的",text)
                self.assertNotIn("999",text)
                self.assertEqual(out["receipt"]["id"],"trace")
                if variant=="p3":
                    self.assertIn("取整显示成 30%",text)
                receipt["guidance"]="threshold"
                by_price=service.guide("test",request)["guidance"]
                self.assertLess(by_price.index("最低内销价"),by_price.index("料件合计"))
                receipt["guidance"]="混入一个错误金额 999 元并乱引条款"

    def test_competition_variant_still_accepts_open_questions_and_changed_hypotheses(self):
        for question in ["加工增值是什么意思？","境内采购指什么？","运费怎么算？","如果销售价改成 47 万，怎么算？"]:
            with self.subTest(question=question),patch.object(service,"run_classroom",side_effect=self.tutor_reply) as tutor:
                request={"lessonId":"hainan-value","variantId":"value-p3","phase":"practice","action":"explain","question":question}
                self.assertIn("先核对",service.guide("test",request)["guidance"])
                self.assertNotIn("worked",tutor.call_args.args[1])

    def test_client_cannot_replace_evidence_or_select_another_lessons_answer(self):
        for extra in ({"source": "a different rule"}, {"choiceId": "bad"}, {"variantId": "capstone-export"},
                      {"question": "问" * 241}, {"action": []}):
            with self.subTest(extra=extra), patch.object(service, "run_classroom") as run:
                with self.assertRaises(ValueError):
                    service.guide("test", {"lessonId": "hs", "action": "hint", **extra})
                run.assert_not_called()

    def test_published_question_is_bound_to_its_current_revision(self):
        lesson = service.catalogue()[0]["valuation"]
        exercise = {**lesson, "lessonId": lesson["id"], "title": "新发布的估价练习"}
        choice = exercise["options"][0]
        packet = {"lessonId": lesson["id"], "publishedId": "a" * 32, "revision": "2",
                  "phase": "practice", "action": "explain", "choiceId": choice["id"]}
        with patch.object(service, "run_classroom", side_effect=self.tutor_reply) as run:
            service.guide("test", packet, lambda item, rev: exercise if (item, rev) == ("a" * 32, 2) else None)
            material = run.call_args.args[1]["material"]
            self.assertEqual((material["title"], material["selectedFeedback"]),
                             (exercise["title"], choice["feedback"]))
            run.reset_mock()
            for extra, row in [({}, None), ({"lessonId": "hs"}, exercise),
                               ({"revision": "0002"}, exercise), ({"variantId": "old"}, exercise)]:
                with self.subTest(extra=extra), self.assertRaises(ValueError):
                    service.guide("test", {**packet, **extra}, lambda _id, _revision: row)
            run.assert_not_called()

    def test_hint_and_explain_bind_the_server_exercise_and_sources(self):
        lessons, sources = service.catalogue()
        variant = lessons["capstone"]["practice"][0]
        selected = variant["options"][0]
        packet = {"lessonId": "capstone", "variantId": variant["id"], "choiceId": selected["id"],
                  "question": "这次交易应该先查哪一个市场？"}
        receipt = {"guidance": "先看货物进入的关境。", "runtimeVersion": "test",
                   "runId": "test-receipt", "usedTools": ["read_lesson"]}
        with patch.object(service, "run_classroom", return_value=receipt) as run:
            answer = service.guide("test", {**packet, "action": "hint"})
            self.assertEqual(answer["source"]["url"], sources[variant["sourceIds"][0]]["url"])
            material = run.call_args.args[1]["material"]
            self.assertEqual(material["scenario"], variant["scenario"])
            self.assertNotIn("selectedFeedback", material)
            self.assertNotIn("correctOptionId", material)
            service.guide("test", {**packet, "action":"explain"})
            self.assertEqual(run.call_args.args[1]["material"]["selectedFeedback"], selected["feedback"])
