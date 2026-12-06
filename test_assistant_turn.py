import json
import unittest
from unittest.mock import patch
from uuid import uuid4

import hainan_agent as agent
import harness_runtime as runtime
import test_backend


def native(scene, kind):
    run = str(uuid4())
    return {"runId":run, "callId":run, "mode":"tool-only", "modelCalls":0, "usedTools":["route_tariff_turn"]}


class AssistantTurnTest(unittest.TestCase):
    def test_organization_options_are_clickable_and_keep_the_subject(self):
        for name in ("海南航空","厦门航空","宁波港"):
            with self.subTest(name=name), patch.object(runtime,"dispatch_turn",side_effect=native):
                out=agent.turn(None,agent.turn_input({"kind":"resolve","scene":"desk","question":name}),lambda:{})
                self.assertEqual(out["action"],"clarify")
                self.assertEqual(len(out["choices"]),3)
                self.assertTrue(all(name in choice and choice.endswith("？") for choice in out["choices"]))
        self.assertIsNone(agent._organization_choices("厦门航空进口机上用品要申报什么？"))

    def test_separate_questions_keep_separate_results_and_one_receipt(self):
        q="蓝宝石出口怎么核对单证？另外，在海南采购金托怎么记成本？"
        def scope(key,packet,receipt):
            return {"action":"public","topic":"蓝宝石" if "蓝宝石" in packet["question"] else "金托"}
        def consult(key,question,plan,catalog,receipt):
            if "金托" in question:raise runtime.HarnessUnavailable("recover")
            return {"answer":"先确认买家收货地。","source":"核对资料","links":[],"trace":{}}
        with patch.object(runtime,"dispatch_turn",side_effect=native) as dispatch,patch.object(agent,"_scope",side_effect=scope),patch.object(agent,"_consult",side_effect=consult):
            out=agent.turn("key",agent.turn_input({"kind":"resolve","scene":"desk","question":q}),lambda:{})
        self.assertEqual(dispatch.call_count,1)
        self.assertIn("确认买家收货地",out["answer"])
        self.assertIn("金托",out["answer"])
        self.assertIn("单独重试",out["answer"])
        self.assertEqual([q.rstrip("？?") for q in out["choices"]],["在海南采购金托怎么记成本"])
        self.assertEqual(len(agent._parts("若把蓝宝石运到海南，报关单怎么填？")),1)
    def test_private_actions_cannot_send_the_question_to_either_runtime(self):
        for kind in ("scene","local","owner"):
            for key in ("question","topic","orderProduct","amount","role"):
                with self.subTest(kind=kind,key=key), self.assertRaises(ValueError):
                    agent.turn_input({"kind":kind,"scene":"desk",key:"不能发出的字段"})
            with patch.object(runtime,"dispatch_turn",side_effect=native), patch.object(runtime,"run_turn_agent",side_effect=AssertionError()):
                self.assertEqual(agent.turn(None,agent.turn_input({"kind":kind,"scene":"desk"}),None)["action"], kind)

        for key in ("question","topic","orderProduct"):
            for text in ("本批采购价 42 万元","联系 bob@example.com","联系电话 13912345678","这批是 180 件","预算两万元",
                         "订单编号 CN12345","我准备采购300个","4500.50","这批货两千五百块","这批货2500块",
                         "可问 +86 139 0000 0000","联系 0898-12345678"):
                with self.subTest(key=key,text=text), self.assertRaises(ValueError):
                    agent.turn_input({"scene":"journey","kind":"resolve","question":"帮我看看",key:text})
        self.assertEqual(agent.turn_input({"kind":"resolve","scene":"desk","question":"我还有一个问题，什么是金托？"})["kind"],"resolve")

    def test_contact_methods_keep_actual_references_private(self):
        public = ("打给买方的第一通电话该问什么？","询价单中的联系方式用来确认什么？",
                  "邮件里的手机号和邮箱都要必填吗？","供应商留电话和邮箱是为了确认什么？","订单号和发票编号分别有什么作用？")
        for question in public:
            with self.subTest(question=question):
                self.assertEqual(agent.turn_input({"kind":"resolve","scene":"desk","question":question})["question"],question.replace("？","?"))
        private = ("联系人是陈女士，先问什么？","联系吴先生前该问什么？","联系人的微信号为 sample_wechat","联系电话是 0898-12345678",
                   "电话幺三八零零零零零零零零", "订单编号为 PO-A77","订单号：海采甲乙",
                   "买方是海口样本制造有限公司","报价两千元，询价单如何核实？")
        for question in private:
            with self.subTest(question=question), self.assertRaises(ValueError):
                agent.turn_input({"kind":"resolve","scene":"desk","question":question})

    def test_new_subject_previous_topic_and_comparison_only_retrieve_planned_subjects(self):
        scenarios = [
            ("海南出口沉香从贸易到物流的全路径流程","",["沉香"],"public","海南沉香出口"),
            ("那需要哪些单证？","海南沉香出口",["沉香"],"public","海南沉香出口"),
            ("不同地区的机床和蓝宝石分别怎么查？","海南沉香出口",["机床","蓝宝石"],"compare","机床与蓝宝石"),
        ]
        row = {"id":"E1","url":"https://www.customs.gov.cn/direct","title":"相关原文","detail":"资料中提到出口业务。",
               "level":"本次读取官方正文","subject":"当前公开商品"}
        other = dict(row,id="E2",url="https://www.customs.gov.cn/other", title="未引用的候选原文")
        for question, topic, subjects, action, new_topic in scenarios:
            def model(key, payload, stage):
                self.assertEqual(key,"key")
                if stage == "plan":
                    if topic:
                        self.assertNotIn("orderProduct",payload)
                        self.assertNotIn("活性炭",json.dumps(payload,ensure_ascii=False))
                    else:
                        self.assertEqual(payload["orderProduct"],"活性炭")
                    self.assertEqual(payload["topic"],topic)
                    data = {"action":action,"subjects":subjects,"topic":new_topic,"topics":[],"queries":[],"direction":"export"}
                else:
                    self.assertNotIn("活性炭",json.dumps(payload,ensure_ascii=False))
                    self.assertEqual(payload["subjects"],subjects)
                    data = {"answer":"先按实际出口目的地核对资料。","cites":["E1","E1"]}
                return {"guidance":json.dumps(data), "runId":str(uuid4()), "usedTools":[stage]}
            evidence = {"sources":[dict(row,subject=subjects[0]),other],"trace":{"queries":[],"bodiesRead":2,"citations":2}}
            with self.subTest(question=question), patch.object(runtime,"dispatch_turn",side_effect=native), patch.object(runtime,"run_turn_agent",side_effect=model), patch.object(agent.research,"collect_turn_evidence",return_value=evidence) as collect:
                packet = agent.turn_input({"kind":"resolve","scene":"journey","question":question,"orderProduct":"活性炭","topic":topic})
                result = agent.turn("key", packet, lambda:{})
                self.assertEqual(result["action"],action)
                self.assertEqual(result["topic"],new_topic)
                self.assertEqual(collect.call_args.kwargs["subjects"],subjects)
                self.assertEqual([s["title"] for s in result["links"]],["相关原文"])
                self.assertEqual(result["receipt"]["mode"],"agent-loop")
                self.assertEqual(result["trace"]["citations"],1)

    def test_explicit_code_goes_to_its_official_tool_before_a_model_call(self):
        from test_business_policy_tools import row, dispatch
        packet = agent.turn_input({"kind":"resolve","scene":"lookup","question":"0303599010进口的EX范围？"})
        with patch.object(runtime,"dispatch_turn",side_effect=native), \
             patch.object(agent.business_policy_tools.trade_store,"search",return_value={"items":[row("provisional","列明范围")]}), \
             patch.object(runtime,"native_tool",side_effect=dispatch), \
             patch.object(agent,"_scope",side_effect=AssertionError("no model needed")):
            result = agent.turn(None,packet,lambda:{})
        self.assertEqual(result["evidenceMode"],"business-tools")
        self.assertEqual(result["receipt"]["businessTools"][0]["usedTools"],["check_provisional_scope"])
        self.assertTrue(result["links"][0]["url"].endswith("#page=3"))

    def test_exact_ex_miss_reads_published_attachment_with_an_online_key(self):
        from test_business_policy_tools import row
        packet = agent.turn_input({"kind":"resolve","scene":"lookup","topic":"上一篇商品", "question":"0506909021的EX范围？"})
        answer = {"action":"public","topic":"编号0506909021","answer":"仅出口暂税","links":[]}
        with patch.object(runtime,"dispatch_turn",side_effect=native), \
             patch.object(agent.business_policy_tools.trade_store,"search",return_value={"items":[row("tariff","目录中只有年税则")]}), \
             patch.object(agent.policy_rag_assistant,"active",return_value=True), \
             patch.object(agent.policy_rag_assistant,"answer",return_value=answer) as lookup, \
             patch.object(agent,"_scope",side_effect=AssertionError("archive must be queried first")):
            result = agent.turn("key",packet,lambda:{})
        self.assertEqual(result["answer"],"仅出口暂税")
        self.assertEqual(lookup.call_args.args[:2],("key",packet["question"]))

    def test_general_policy_question_goes_to_the_model_not_a_keyword_excerpt(self):
        # 关键词摘一句原文会答非所问（问加工增值条件，摘到专用车车型范围）。有模型时交给 DSH 作答。
        packet = agent.turn_input({"kind":"resolve","scene":"journey","question":"海南加工增值免关税要满足哪些条件？"})
        plan = {"action":"public","topic":"加工增值免关税条件","subjects":[],"topics":[],"queries":[],"direction":"import"}
        consult = {"answer":"须由鼓励类产业企业在海南加工，增值达到 30%。","links":[],"source":"已核对公开资料"}
        with patch.object(runtime,"dispatch_turn",side_effect=native),              patch.object(agent.policy_rag_assistant,"active",return_value=True),              patch.object(agent.policy_rag_assistant,"answer",side_effect=AssertionError("keyword excerpt must not answer first")),              patch.object(agent,"_scope",return_value=plan) as scope,              patch.object(agent,"_consult",return_value=consult):
            result = agent.turn("key",packet,lambda:{})
        self.assertEqual(scope.call_count,1)
        self.assertIn("30%",result["answer"])

    def test_policy_excerpt_remains_the_fallback_without_a_model(self):
        packet = agent.turn_input({"kind":"resolve","scene":"journey","question":"海南加工增值免关税要满足哪些条件？"})
        local = {"action":"public","topic":"归档法规","answer":"原文写的是：……","links":[],"evidenceMode":"local-extract"}
        # 没有模型凭据（额度用完时服务器也这样调用）：仍用本地法规原文。
        with patch.object(runtime,"dispatch_turn",side_effect=native),              patch.object(agent.policy_rag_assistant,"active",return_value=True),              patch.object(agent.policy_rag_assistant,"answer",return_value=local),              patch.object(agent,"_scope",side_effect=AssertionError("no model without a key")):
            self.assertEqual(agent.turn("",packet,lambda:{})["evidenceMode"],"local-extract")
        # 有凭据但这次模型没接通：退回本地法规原文，不让小助手空着。
        with patch.object(runtime,"dispatch_turn",side_effect=native),              patch.object(agent.policy_rag_assistant,"active",return_value=True),              patch.object(agent.policy_rag_assistant,"answer",return_value=local),              patch.object(agent,"_scope",side_effect=runtime.HarnessUnavailable("busy")):
            self.assertEqual(agent.turn("key",packet,lambda:{})["evidenceMode"],"local-extract")
        # 额度用完也退回原文；不是政策问题、又摘不到原文时照原样报错。
        with patch.object(runtime,"dispatch_turn",side_effect=native),              patch.object(agent.policy_rag_assistant,"active",return_value=True),              patch.object(agent.policy_rag_assistant,"answer",return_value=local),              patch.object(agent,"_scope",side_effect=agent.QuotaReached()):
            self.assertEqual(agent.turn("key",packet,lambda:{})["evidenceMode"],"local-extract")
        other = agent.turn_input({"kind":"resolve","scene":"journey","question":"先联系哪个买家比较好？"})
        with patch.object(runtime,"dispatch_turn",side_effect=native),              patch.object(agent.policy_rag_assistant,"active",return_value=True),              patch.object(agent.policy_rag_assistant,"answer",side_effect=AssertionError("not a policy question")),              patch.object(agent,"_scope",side_effect=runtime.HarnessUnavailable("busy")):
            with self.assertRaises(runtime.HarnessUnavailable):
                agent.turn("key",other,lambda:{})

    def test_mixed_calculation_and_form_edit_stay_out_of_catalogue_shortcut(self):
        packet = agent.turn_input({"kind":"resolve","scene":"journey","question":"0303599010的税率填入后，帮我算一算能省多少？"})
        with patch.object(runtime,"dispatch_turn",side_effect=native), \
             patch.object(agent.policy_rag_assistant,"active",return_value=True), \
             patch.object(agent.policy_rag_assistant,"answer",side_effect=AssertionError("form question")), \
             patch.object(agent.business_policy_tools,"consult",side_effect=AssertionError("partial catalogue answer")), \
             patch.object(agent,"_scope",return_value={"action":"order","topic":""}):
            self.assertEqual(agent.turn("test",packet,lambda:{})["action"],"order")

    def test_planned_directory_operation_survives_scope_validation(self):
        from test_business_policy_tools import row, dispatch
        packet=agent.turn_input({"kind":"resolve","scene":"lookup","question":"精炼铜板按哪一档？"})
        plan={"action":"public","topic":"精炼铜板","subjects":["精炼铜板"],"policyTools":["tariff_rate","bogus"],"direction":"import"}
        with patch.object(runtime,"dispatch_turn",side_effect=native), patch.object(agent,"_model",return_value=plan) as model, \
             patch.object(agent.policy_rag_assistant,"active",return_value=False), \
             patch.object(agent.business_policy_tools.trade_store,"search",return_value={"items":[row("tariff","精炼铜板")]}), \
             patch.object(runtime,"native_tool",side_effect=dispatch):
            result=agent.turn("key",packet,lambda:{})
        self.assertEqual(model.call_count,1)
        self.assertEqual(result["trace"]["tools"],["lookup_tariff_rate"])

    def test_cites_public_page_only_when_supplied_by_worker(self):
        row = agent.policy_rag_assistant.source({"digest":"a"*64,"title":"加工规定","article":"第十一条","page":6,"pageEnd":6,
                                             "detail":"仅更换包装属于微小加工。","kind":"document"},1)
        row["id"]="P1"
        plan={"action":"public","topic":"更换包装","direction":"","subjects":[],"topics":[],"queries":[]}
        evidence={"sources":[],"trace":{}}
        guidance={"answer":"仅更换包装属于微小加工，具体情况要结合实际工序来核对。","cites":["P1","P6"],"publicPassages":[dict(row,id="P6")]}
        for worker_rows in ([row],[]):
            receipt={"mode":"tool-only"}
            run={"guidance":json.dumps(guidance),"publicPassages":worker_rows,"siteToolsUsed":["mcp__hainan__search"]}
            with self.subTest(actual=len(worker_rows)),patch.object(runtime,"run_turn_agent",return_value=run), \
                 patch.object(agent.research,"collect_turn_evidence",return_value=evidence),patch.object(agent.policy_rag_assistant,"active",return_value=False):
                result=agent._consult("test","仅更换包装是否属于微小加工？",plan,{},receipt)
            self.assertEqual([r["id"] for r in result["links"]],[r["id"] for r in worker_rows])
            self.assertEqual(receipt["agentRuns"][0]["siteToolsUsed"],["mcp__hainan__search"])
            if worker_rows:
                self.assertEqual(receipt["agentRuns"][0]["publicPassages"][0]["page"],6)

    def test_commercial_choice_keeps_criteria_and_first_buyer_question(self):
        packet=agent.turn_input({"kind":"resolve","scene":"desk","question":"园艺棚和标本库都可能要温湿度记录仪，先联系哪边买家？"})
        plan={"action":"compare","topic":"客户优先级","subjects":["园艺棚","标本库"],"decisionPurpose":"commercial"}
        answer="先看有没有明确需求，再看能否交付。园艺棚先问探头耐湿要求，标本库先问记录能否导出。先问买方：这次试点谁验收、何时验收？"
        with patch.object(runtime,"dispatch_turn",side_effect=native), \
             patch.object(agent,"_model",side_effect=[plan,{"answer":answer,"cites":[]}]) as model, \
             patch.object(agent.research,"collect_turn_evidence",side_effect=AssertionError("irrelevant legal documents")):
            result=agent.turn("key",packet,lambda:{})
        self.assertEqual(model.call_count,2)
        self.assertEqual(result["answer"],answer)
        self.assertEqual(result["source"],"经营建议")
        self.assertEqual(result["links"],[])

    def test_commercial_label_cannot_replace_legal_or_market_evidence(self):
        plan={"action":"compare","topic":"仪器","subjects":["记录仪","传感器"],"decisionPurpose":"commercial","topics":[],"queries":[],"direction":"import"}
        white={"sources":[],"trace":{}}
        for question in ("记录仪和传感器的税率哪个低？","哪种需要进口许可证？","哪种在本年度的实际中标率更高？"):
            with self.subTest(question=question),patch.object(agent.research,"collect_turn_evidence",return_value=white) as collect, \
                 patch.object(agent,"_model",return_value={"answer":"两种进口税率都是5%。","cites":[]}):
                result=agent._consult("key",question,plan,{}, {})
            collect.assert_called_once()
            self.assertNotEqual(result.get("evidenceMode"),"commercial-guidance")
            self.assertNotIn("5%",result["answer"])

    def test_commercial_recommendation_drops_unsourced_rule_and_success_promise(self):
        advice="先问它能否给一份明确的验收规格。该零件不需要进口许可。这个项目的中标率为90%。对方有完整规格再安排试样。"
        self.assertEqual(agent._business_advice(advice)["answer"],"先问它能否给一份明确的验收规格。对方有完整规格再安排试样。")

    def test_order_return_or_clarification_does_not_search_the_wrong_product(self):
        for action in ("order","clarify"):
            with self.subTest(action=action), patch.object(runtime,"dispatch_turn",side_effect=native), patch.object(agent,"_scope",return_value={"action":action,"topic":"另一个话题","clarification":"问这批货还是刚才的出口计划？"}):
                out = agent.turn("key",agent.turn_input({"kind":"resolve","scene":"tariff","question":"再说说这里？"}),None)
                self.assertEqual(out["action"],action)
                self.assertEqual(out["links"],[])
                if action=="order":
                    self.assertEqual(out["topic"],"")

    def test_no_evidence_cannot_certify_and_invalid_id_cannot_be_shown(self):
        plan = {"subjects":["某商品"],"topics":[],"queries":[],"direction":"","topic":"某商品"}
        white = {"sources":[],"trace":{"queries":[],"bodiesRead":0,"citations":0}}
        with patch.object(agent.research,"collect_turn_evidence",return_value=white), patch.object(agent,"_model",return_value={"answer":"税率为5%","cites":[]}):
            result = agent._consult("key","要交什么税？",plan,{}, {})
            self.assertNotIn("5%",result["answer"])
            self.assertEqual(result["source"],"尚缺直接依据")
        with patch.object(agent.research,"collect_turn_evidence",return_value=white), patch.object(agent,"_model",return_value={"answer":"见相关资料。","cites":["E7"]}), self.assertRaises(runtime.HarnessUnavailable):
            agent._consult("key","要交什么税？",plan,{}, {})

    def test_uncovered_goods_cannot_inherit_a_countrys_rule_or_commodity_code(self):
        plan={"action":"compare","subjects":["养殖珍珠","生咖啡豆"],"topics":["单证"],"queries":[],
              "direction":"export","topic":"养殖珍珠和生咖啡豆出口新加坡"}
        example={"id":"E1","url":"https://www.gov.cn/article","detail":"原文节选：生咖啡豆申报。","subject":"生咖啡豆",
                 "title":"官方材料","level":"本次读取官方正文"}
        for rows in ([],[example]):
            evidence={"sources":rows,"trace":{"queries":[],"bodiesRead":len(rows),"citations":len(rows)}}
            bad={"answer":"进口珍珠通常不查验，按品目7101申报。","cites":[r["id"] for r in rows]}
            with self.subTest(rows=len(rows)), patch.object(agent.research,"collect_turn_evidence",return_value=evidence), patch.object(agent,"_model",return_value=bad):
                result=agent._consult("key","要分别怎么报关？",plan,{}, {})
                self.assertNotIn("7101",result["answer"])
                self.assertNotIn("通常不查验",result["answer"])
                for name in plan["subjects"]:
                    self.assertIn(name,result["answer"])
                self.assertEqual(result["links"],rows)

    def test_numerical_claim_must_match_the_whole_rate_or_identified_code(self):
        plan={"action":"public","subjects":["样品"],"topics":[],"queries":[],"direction":"","topic":"样品归类"}
        row={"id":"E1","subject":"样品","title":"样品资料","detail":"税率13.0 %；品目8536。20241231发布。","level":"本次读取官方正文","strength":"binding"}
        evidence={"sources":[row],"trace":{"queries":[],"bodiesRead":1,"citations":1}}
        for answer, supported in (("税率为3%。",False),("税率为13%。",True),("按品目2024。",False),("属于HS8536。",True)):
            with self.subTest(answer=answer),patch.object(agent.research,"collect_turn_evidence",return_value=evidence),patch.object(agent,"_model",return_value={"answer":answer,"cites":["E1"]}):
                result = agent._consult("key","该如何归类？",plan,{}, {})
                self.assertEqual(bool(result["links"]),supported)
                self.assertEqual(result["answer"] == answer,supported)

    def test_active_dialogue_omits_order_until_comparison_is_requested(self):
        current={"kind":"resolve","scene":"journey","orderProduct":"活性炭滤芯","topic":"海南出口沉香贸易和物流流程"}
        wrong={"action":"compare","subjects":["沉香","活性炭滤芯"],"queries":["活性炭滤芯 出口"],"topics":["单证"],
               "topic":"沉香与活性炭滤芯出口单证对比","direction":"export"}
        for question in ("那要准备哪些单证？","港口通关在哪里办？"):
            with self.subTest(question=question),patch.object(agent,"_model",return_value=wrong) as generate:
                result=agent._scope("key",{**current,"question":question},{})
                self.assertEqual(set(generate.call_args.args[1]),{"question","topic"})
                self.assertEqual(result["action"],"public")
                self.assertNotIn("活性炭",json.dumps(result,ensure_ascii=False))
                self.assertIn("海南",result["evidenceTopic"])
        with patch.object(agent,"_model",return_value=wrong) as generate:
            result=agent._scope("key",{**current,"question":"跟原来那批货比呢？"},{})
            self.assertNotIn("orderProduct",generate.call_args_list[0].args[1])
            self.assertEqual(generate.call_args_list[1].args[1]["orderProduct"],"活性炭滤芯")
            self.assertEqual(result["action"],"compare")

    def test_training_story_cannot_establish_permit_or_shipment_status(self):
        plan={"action":"public","subjects":["沉香"],"queries":[],"direction":"export","topics":[],"topic":"海南沉香出口"}
        row={"id":"E1","title":"土沉香出口专题培训举办","level":"官方报道", "strength":"context","subject":"沉香",
             "detail":"培训介绍了野生动植物进出口证书申请常见问题和土沉香出口行政审批。"}
        with patch.object(agent.research,"collect_turn_evidence",return_value={"sources":[row],"trace":{}}),patch.object(agent,"_model",return_value={"answer":"这批沉香出口要办进出口证书。","cites":["E1"]}):
            result=agent._consult("key","沉香出口怎么走？",plan,{},{})
            self.assertNotIn("出口要办进出口证书",result["answer"])
            self.assertIn("物种",result["answer"])
            self.assertEqual(result["links"],[row])
            self.assertIn("背景资料",result["source"])

    def test_location_context_and_route_comparison_keep_known_facts(self):
        question="假如这批沉香改为经新加坡转口，与直接从海南出口怎么比？"
        basic={"kind":"resolve","scene":"journey","orderProduct":"活性炭滤芯","topic":"海南沉香出口","question":question}
        for destination in ("","加拿大"):
            q=question if not destination else question+" 最终收货地是加拿大。"
            raw={"action":"compare","topic":"海南沉香直运和转口比较","subjects":["沉香"],"queries":[],"topics":["单证"],
                 "direction":"export","continuation":True,"itinerary":{"origin":"海南","stops":["新加坡"],"destination":destination,
                 "alternatives":["经新加坡转口","直接从海南出口"]}}
            with patch.object(agent,"_model",return_value=raw):
                plan=agent._scope("key",{**basic,"question":q},{})
            with patch.object(agent.research,"collect_turn_evidence",return_value={"sources":[],"trace":{}}) as collect,patch.object(agent,"_model",return_value={"answer":"想比较哪两种商品？","cites":[]}):
                result=agent._consult("key",q,plan,{}, {})
                self.assertIn("海南", collect.call_args.kwargs["scope_topic"])
                self.assertIn("新加坡",result["answer"])
                self.assertIn("换船",result["answer"])
                self.assertNotIn("哪两种",result["answer"])
                self.assertEqual("最终收货国家或地区是哪里" in result["answer"], not destination)
                if destination:
                    self.assertIn(destination,result["answer"])
        question="那要准备哪些单证？"
        state={"action":"public","topic":"沉香单证","subjects":["沉香"],"queries":[],"topics":[],"direction":"export","continuation":True}
        with patch.object(agent,"_model",return_value=state):
            plan=agent._scope("key",{**basic,"question":question},{})
        with patch.object(agent.research,"collect_turn_evidence",return_value={"sources":[],"trace":{}}) as collect,patch.object(agent,"_model",return_value={"answer":"你得查一下。","cites":[]}):
            result=agent._consult("key",question,plan,{}, {})
            self.assertIn("海南",collect.call_args.kwargs["scope_topic"])
            self.assertIn("装箱明细",result["answer"])

    def test_endpoint_failure_is_visible_and_native_route_has_no_write_access(self):
        harness=test_backend.WorkbenchBackendTest()
        harness.setUp()
        self.addCleanup(harness.doCleanups)
        svc, call=harness.http()
        with patch.object(runtime,"dispatch_turn",side_effect=native):
            status, _, raw=call("api/assistant/turn", {"scene":"desk","kind":"owner"})
            self.assertEqual(status,200)
            self.assertEqual(json.loads(raw)["action"],"owner")
            self.assertNotIn("Set-Cookie",str(raw))
            self.assertIn(call("api/owner/publish",{"id":"draft"})[0],(401,403))
        with patch.object(runtime,"dispatch_turn",side_effect=runtime.HarnessUnavailable("failed")):
            status, _, raw=call("api/assistant/turn",{"scene":"desk","kind":"local"})
            self.assertEqual(status,503)
            self.assertFalse(json.loads(raw)["ok"])
            self.assertNotIn("receipt",json.loads(raw))
        with patch.object(svc.store,"admit",return_value=False):
            self.assertEqual(call("api/assistant/turn",{"scene":"desk","kind":"resolve","question":"出口怎么核对？"})[0],429)


if __name__=="__main__":
    unittest.main()
