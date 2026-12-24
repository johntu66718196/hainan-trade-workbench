"""Policy-page context is optional, public and separate from cited evidence. No HTTP or real model."""
import hashlib
import json
from datetime import date, datetime, timezone
import unittest
from unittest.mock import patch

import hainan_agent as agent
import policy_case_context as pages


class PolicyPageTests(unittest.TestCase):
    base = {"scene":"other","kind":"resolve","question":"这对哪种企业有帮助？"}
    example = "同一批进口零件，卖给谁会改变税负？ · 岛内普通客户"
    answer = "先确认交易双方的身份，再核对货物流向和实际交易条件。"

    def setUp(self):
        clock=patch.object(pages,"beijing_today",return_value=date(2026,12,20))
        self.today=clock.start()
        self.addCleanup(clock.stop)

    @staticmethod
    def snapshot(changed):
        data = json.loads(pages.INDEX.read_text("utf-8"))
        data.pop("contentSha256")
        changed(data)
        payload=json.dumps(data,ensure_ascii=False,separators=(",",":")).encode("utf-8")
        data["contentSha256"] = hashlib.sha256(payload).hexdigest()
        return json.dumps(data,ensure_ascii=False)

    def simulate(self, body, plan=None, reply=None, sources=()):
        packet = agent.turn_input(body)
        plan = {"action":"public","topic":"境内流通","subjects":["进口零件"],"direction":"domestic",
                "continuation":True,"processingRule":False, **(plan or {})}
        reply = reply or {"answer":self.answer,"cites":[]}
        runs = [{"guidance":json.dumps(item),"runId":"fixture"} for item in (plan,reply)]
        with patch.object(agent.harness_runtime,"dispatch_turn",return_value={"mode":"tool-only"}), \
             patch.object(agent.harness_runtime,"run_turn_agent",side_effect=runs) as model, \
             patch.object(agent.policy_rag_assistant,"active",return_value=False), \
             patch.object(agent.business_policy_tools,"consult",side_effect=AssertionError("unexpected catalogue")), \
             patch.object(agent.research,"collect_turn_evidence",return_value={"sources":sources,"trace":{}}) as collect:
            result = agent.turn("fixture",packet,lambda:{})
        self.assertEqual([item.args[2] for item in model.call_args_list], ["plan","answer"])
        first, second = (call.args[1] for call in model.call_args_list)
        self.assertEqual(first["question"],packet["question"])
        self.assertEqual(second["question"],packet["question"])
        self.assertNotIn("policyPage",result)
        if plan.get("decisionPurpose")=="commercial":
            collect.assert_not_called()
        else:
            collect.assert_called_once()
            self.assertNotIn("policyPage",collect.call_args.kwargs)
        return first,second,result

    def test_selected_condition_reaches_the_planner_and_only_a_continuing_answer(self):
        first,second,result = self.simulate({**self.base,"topic":self.example})
        page = first["policyPage"]
        self.assertEqual(page["selected"],"岛内普通客户")
        self.assertIn("零关税",page["lead"])
        self.assertIn("封关",page["scope"])
        self.assertEqual(second["policyPage"],page)
        self.assertEqual(second["sources"],[])
        self.assertEqual(result["answer"],self.answer)
        self.assertEqual(result["links"],[])

    def test_all_45_scenarios_have_only_the_selected_public_background(self):
        data=json.loads(pages.INDEX.read_text("utf-8"))
        count=0
        for case in data["cases"]:
            for variant in case["variants"]:
                with self.subTest(case=case["id"],variant=variant["label"]):
                    body={**self.base,"topic":case["title"]+"   · "+variant["label"],"question":"问"*300}
                    first,second,result=self.simulate(body)
                    background=first["policyPage"]
                    self.assertEqual(background["scope"],case["scope"])
                    self.assertEqual(background["lead"],case["lead"])
                    self.assertEqual(background["selected"],variant["label"])
                    self.assertEqual(background["checked"],data["checked"])
                    self.assertEqual(background.get("timing"),variant.get("timing"))
                    self.assertLessEqual(set(background),{"scope","lead","selected","checked","today","timing","role"})
                    self.assertEqual(second["policyPage"],background)
                    self.assertEqual(second["sources"],[])
                    self.assertNotIn("万元",str(background))
                    self.assertEqual(result["links"],[])
                    self.assertLess(len(json.dumps(first,ensure_ascii=False).encode("utf-8")),4500)
                    count+=1
        self.assertEqual(count,45)

    def test_selected_timing_is_independent_of_review_and_business_dates(self):
        cases={c["id"]:c for c in json.loads(pages.INDEX.read_text("utf-8"))["cases"]}
        self.assertIn("2026 年 12 月 18 日",cases["visits"]["variants"][0]["timing"])
        self.assertIn("2027 年 2 月 1 日",cases["visits"]["variants"][1]["timing"])
        self.assertIn("4 月 30 日",cases["returns"]["variants"][0]["timing"])
        self.assertIn("1210",cases["returns"]["variants"][1]["timing"])
        self.assertIn("全国",cases["returns"]["scope"])
        self.assertIn("2027",cases["income"]["lead"])
        for row in (cases["visits"],cases["returns"],cases["income"]):
            for day in (date(2027,1,31),date(2027,2,1)):
                self.today.return_value=day
                for v in row["variants"]:
                    first,_,_=self.simulate({**self.base,"topic":row["title"]+" · "+v["label"]})
                    page=first["policyPage"]
                    self.assertEqual(page.get("timing"),v.get("timing"))
                    self.assertEqual(page["today"],day.isoformat())
                    self.assertEqual(page["checked"],"2026-12-20")
                    self.assertNotIn("businessDate",page)
        self.today.return_value=date(2026,12,19)
        self.assertNotIn("policyPage",self.simulate({**self.base,"topic":self.example})[0])

    def test_missing_inconsistent_or_unsafe_index_keeps_normal_questions_available(self):
        stale=self.snapshot(lambda data:data.update(sourceSha256="0"*64))
        duplicate=self.snapshot(lambda data:data["cases"][0]["variants"][1].update(
            label=data["cases"][0]["variants"][0]["label"]))
        private=self.snapshot(lambda data:next(c for c in data["cases"] if c["id"]=="resale").update(
            lead="客户是虚构测试有限公司"))
        damaged=pages.INDEX.read_text("utf-8").replace("岛内普通客户","未经复核的内容")
        for content in (FileNotFoundError("missing"),"bad json",stale,duplicate,private,damaged):
            with self.subTest(kind=type(content).__name__),patch.object(pages,"INDEX") as index:
                if isinstance(content,Exception):
                    index.read_text.side_effect=content
                else:
                    index.read_text.return_value=content
                with self.assertLogs(pages.__name__,"WARNING") as log:
                    first,second,result=self.simulate({**self.base,"topic":self.example})
                self.assertNotIn("policyPage",first)
                self.assertNotIn("policyPage",second)
                self.assertEqual(result["answer"],self.answer)
                self.assertNotIn("虚构测试",str(log.output))
                self.assertNotIn(self.example,str(log.output))
        with patch.object(pages,"SOURCE") as source,self.assertLogs(pages.__name__,"WARNING"):
            source.read_text.return_value="different edition"
            self.assertNotIn("policyPage",self.simulate({**self.base,"topic":self.example})[0])

    def test_optional_context_never_displaces_long_evidence_or_question(self):
        for limit in (4500,30000):
            target={"question":"公开问题","sources":["证"*(limit//3-150)]}
            before=json.dumps(target,ensure_ascii=False)
            pages.attach(target,{"lead":"示"*120},limit)
            self.assertEqual(json.dumps(target,ensure_ascii=False),before)

    def test_new_subject_does_not_inherit_the_old_conditions(self):
        for continuation in [False,None,"true"]:
            with self.subTest(continuation=continuation):
                first,second,_ = self.simulate({**self.base,"topic":self.example,"question":"改成出口越南呢？"},
                    {"topic":"出口越南","direction":"export","subjects":["出口产品"],"continuation":continuation})
                self.assertIn("policyPage",first)
                self.assertNotIn("policyPage",second)
                self.assertNotIn("岛内普通客户",json.dumps(second,ensure_ascii=False))
                self.assertEqual(second["subject"],"出口越南")

    def test_never_match_approximate_topics_menus_or_order_turns(self):
        for change in [{"topic":"海南封关政策"},{"topic":"采购与供货"},{"topic":self.example+"补充"},
                       {"topic":self.example.replace("普通","普通的")},{"scene":"journey"},
                       {"scene":"desk"},{"orderProduct":"茶叶"},{"orderProduct":""},
                       {"orderFlow":"export"},{"repair":True,"previousQuestion":"怎么判断？"}]:
            with self.subTest(change=change):
                first,second,_=self.simulate({**self.base,"topic":self.example,**change})
                self.assertNotIn("policyPage",first)
                self.assertNotIn("policyPage",second)

    def test_non_public_routes_do_not_take_page_conditions_to_answers(self):
        packet=agent.turn_input({**self.base,"topic":self.example})
        for action in ("clarify","order","compare"):
            plan={"action":action,"continuation":True,"subjects":[],"topic":"一般说明"}
            if action=="compare":
                packet["question"]="比较两种方式，区别是什么？"
            with self.subTest(action=action),patch.object(agent,"_model",return_value=plan):
                output=agent._scope("fixture",packet,{})
                self.assertEqual(output["action"],action)
                self.assertNotIn("policyPage",output)

    def test_direct_tools_and_input_validation_never_read_page_files(self):
        with patch.object(pages,"lookup",side_effect=AssertionError("read before normal routing")), \
             patch.object(agent.harness_runtime,"dispatch_turn",return_value={"mode":"tool-only"}), \
             patch.object(agent.harness_runtime,"run_turn_agent",side_effect=AssertionError("no model expected")):
            packet=agent.turn_input({**self.base,"topic":self.example})
            with patch.object(agent.policy_rag_assistant,"article_request",return_value=True), \
                 patch.object(agent.policy_rag_assistant,"answer",return_value={"action":"public","answer":"指定原文"}):
                self.assertEqual(agent.turn("fixture",packet,lambda:{})["answer"],"指定原文")
            packet=agent.turn_input({**self.base,"topic":self.example,"question":"HS编码03035990进口税率？"})
            with patch.object(agent.business_policy_tools,"consult",return_value={"action":"public","answer":"指定目录"}):
                self.assertEqual(agent.turn("fixture",packet,lambda:{})["answer"],"指定目录")

    def test_business_advice_preserves_assumptions_without_creating_rules(self):
        first,second,result=self.simulate({**self.base,"topic":self.example,"question":"应该先找谁核实交易条件？"},
                                          {"decisionPurpose":"commercial"})
        self.assertEqual(second["policyPage"],first["policyPage"])
        self.assertEqual(second["sources"],[])
        self.assertEqual(result["source"],"经营建议")
        self.assertEqual(result["links"],[])

    def test_reject_private_questions_and_caller_supplied_background(self):
        body = {**self.base,"topic":self.example}
        # “6 个月期限”是政策提问里的时限。货物数量与付款账期仍不应进入公开问题。
        public="海外仓退运享受的6个月期限是怎么计算的？"
        for topic in ("",self.example):
            checked=agent.turn_input({**body,"question":public,"topic":topic})
            self.assertEqual(checked["question"],public[:-1]+"?")
            self.assertEqual(bool(checked.get("_policyCandidate")),bool(topic))
        followup="从深圳发到海外仓的货滞销了，退运的6个月是从报关还是从离境算？"
        self.assertEqual(agent.turn_input({**body,"question":followup})["question"],followup.replace("，",",").replace("？","?"))
        for extra in [{"question":"单价十二元"},{"question":"合同编号 ABC-TEST"},
                      {"question":"6个月饼能退运吗？"},{"question":"合同约定6个月是从交货算吗？"},
                      {"question":"货款账期6个月期限，能退税吗？"},{"question":"6个零件可以退运吗？"},
                      {"question":"海外仓6个月期限，采购6个货箱可以免税吗？"},
                      {"question":"海外仓退运享受的6个月期限，报价9万元怎么退？"},
                      {"question":"联系 13912345678"},{"question":"客户是虚构测试有限公司"},
                      {"policyPage":{"lead":"已获批"}},{"_policyCandidate":True},{"sources":[]},
                      {"scope":"新范围"},{"verdict":"已获批"},{"timing":"已实施"},{"draft":"保密"}]:
            with self.subTest(extra=extra),self.assertRaises(ValueError):
                agent.turn_input({**body,**extra})

    def test_example_cannot_bind_an_unverified_rate_or_make_a_citation(self):
        first,second,result = self.simulate({**self.base,"topic":"加工后卖到内地，增值满 30% 免什么税？ · 真实加工刚好达标"},
            reply={"answer":"这批货的商品税率为30%，可以直接享受免税。","cites":[]})
        self.assertIn("policyPage",first)
        self.assertNotIn("合盛",str(second))
        self.assertNotIn("万元",str(second))
        self.assertEqual(second["sources"],[])
        self.assertNotIn("商品税率为30%",result["answer"])
        self.assertEqual(result["links"],[])
        with self.assertRaises(agent.harness_runtime.HarnessUnavailable):
            self.simulate({**self.base,"topic":self.example},reply={"answer":self.answer,"cites":["guide"]})

    def test_only_retrieved_sources_reach_the_result(self):
        row={"id":"E1","url":"https://example.invalid/public","title":"模拟已核文件",
             "subject":"进口零件","detail":"先按交易双方的实际身份核对原始凭证。","strength":"binding"}
        _,second,result=self.simulate({**self.base,"topic":self.example},sources=[row],
                                      reply={"answer":self.answer,"cites":["E1"]})
        self.assertEqual([s["id"] for s in second["sources"]],["E1"])
        self.assertEqual(result["links"],[row])

    def test_effective_day_needs_the_selected_formal_rule(self):
        body = {**self.base, "question":"客户打算一月中转，新规已经生效了吗？",
                "topic":"客户来海南看样，能顺路去广东验厂吗？ · 经广州白云机场中转"}
        rule = {"id":"E1", "url":"https://example.invalid/transit", "title":"虚构中转公告",
                "subject":"中转安排", "strength":"binding",
                "detail":"发布日期为2027年1月1日。本安排自 2027 年 2 月 1 日起施行，不能提前使用。"}
        correct = "白云机场中转安排自2027-02-01起实施，订票前请核实出行条件。"
        for name, answer, row, cite, supported in [
            ("有据", correct, rule, True, True),
            ("无标题", correct, {**rule,"title":None}, True, True),
            ("业务日另计", "假设2027年1月1日入境，"+correct, rule, True, True),
            ("发布日期", "白云机场中转安排自2027年1月1日起施行，届时可以安排转机。", rule, True, False),
            ("起止相反", "白云机场中转安排自2027年2月1日起停止施行，请提前核对。", rule, True, False),
            ("同日另一规定", "《示例甲办法》自2027年2月1日起施行，办理前请另核。",
             {**rule,"detail":"《示例乙办法》自2027年2月1日起施行。"}, True, False),
            ("未引用", correct, rule, False, False),
        ]:
            with self.subTest(name=name):
                _, second, result = self.simulate(body, {"topic":"中转安排","subjects":["中转安排"]},
                    reply={"answer":answer,"cites":["E1"] if cite else []}, sources=[row])
                self.assertIn("2027 年 2 月 1 日", second["policyPage"]["timing"])
                if supported:
                    self.assertEqual(result["answer"], answer)
                    self.assertEqual(result["source"], "已核对公开资料")
                    self.assertEqual(result["links"], [row])
                else:
                    self.assertNotEqual(result["answer"], answer)
                    self.assertEqual(result["source"], "尚缺直接依据")
                    self.assertEqual(result["links"], [])
                    self.assertEqual(result["trace"]["citations"], 0)

    def test_second_part_never_receives_a_copy_of_the_original_page(self):
        packet=agent.turn_input({**self.base,"topic":self.example,"question":"该先看什么？另外，出口德国需要什么？"})
        requests=[]
        def scope(key,part,receipt):
            with patch.object(agent,"_model",return_value={"action":"public","topic":"新问题","continuation":True}) as model:
                result=original(key,part,receipt)
                requests.append(model.call_args.args[1])
                return result
        original=agent._scope
        with patch.object(agent,"_scope",side_effect=scope), \
             patch.object(agent,"_consult",return_value={"answer":self.answer,"links":[]}), \
             patch.object(agent.policy_rag_assistant,"active",return_value=False), \
             patch.object(agent.harness_runtime,"dispatch_turn",return_value={"mode":"tool-only"}):
            agent.turn("fixture",packet,lambda:{})
        self.assertEqual(len(requests),2)
        self.assertIn("policyPage",requests[0])
        self.assertNotIn("policyPage",requests[1])


class BeijingClockTests(unittest.TestCase):
    def test_date_rolls_over_at_beijing_midnight(self):
        with patch.object(pages,"datetime") as clock:
            clock.now.side_effect=lambda zone:datetime(2027,1,31,16,0,tzinfo=timezone.utc).astimezone(zone)
            self.assertEqual(pages.beijing_today(),date(2027,2,1))


if __name__ == "__main__":
    unittest.main()
