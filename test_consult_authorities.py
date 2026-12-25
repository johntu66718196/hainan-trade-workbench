"""No service calls. Exercise the actual source binding and post-answer guard."""
import unittest
from unittest.mock import patch
import hainan_agent as agent


class PublicSources(unittest.TestCase):
    def consult(self, question, answer, cites, processing=True, *, context=None, next_step=None, evidence=()):
        plan = {"action":"public", "topic":"海南企业咨询", "processingRule":processing,
                "subjects":[], "queries":[], "direction":"domestic","topics":[], **(context or {})}
        with patch.object(agent, "_model",return_value={"answer":answer,"cites":cites,"nextStep":next_step}) as model, \
             patch.object(agent.research, "collect_turn_evidence", return_value={"sources":evidence,"trace":{}}), \
             patch.object(agent.policy_rag_assistant, "active", return_value=False):
            reply = agent._consult("test",question,plan,{}, {})
        context = model.call_args.args[1]
        return {row["id"]:row["detail"] for row in context["sources"]}, reply

    def test_first_application_sources_even_if_planner_misses_the_filing(self):
        question = "海南零关税享惠主体认定和加工增值备案分别由谁受理?申请材料有什么不同?请列出政策依据。"
        answer = "零关税企业通过单一窗口申报，由省市场监管局审核。加工增值首次向海南省商务厅指定单位申请。"
        for processing in (False, True, None):
            docs, reply = self.consult(question, answer, ["P40","P158"], processing)
            self.assertEqual(answer,reply["answer"])
            self.assertIn("省市场监管局",docs["P40"])
            self.assertIn("营业执照副本电子件",docs["P40"])
            for part in ("第7条","海南省商务厅指定单位","市县初核","海口海关评估","向海关备案","直接上下游","第8条","第11条"):
                self.assertIn(part,docs["P158"])
            self.assertEqual(docs["P158"],agent.PROCESSING_RULE["detail"])
        docs, _ = self.consult("新加坡企业如何办当地进口许可？","应先核实当地办理部门。",[],False)
        self.assertNotIn("P158",docs)

    def test_first_application_conflict_and_limits(self):
        q = "海南零关税享惠主体认定和加工增值备案分别由谁受理?申请材料有什么不同?请列出政策依据。"
        bad = "①零关税享惠主体认定经单一窗口。②加工增值备案，报关总署2025年第158号要求备案，但公告未写受理部门及执照等材料清单。"
        for text in (bad,bad.replace("报关总署","海关总署")):
            _, result = self.consult(q,text,["P40","P158"])
            self.assertNotIn("未写受理部门",result["answer"])
            self.assertNotIn("报关总署",result["answer"])
            self.assertIn("海南省商务厅指定单位",result["answer"])
            self.assertIn("营业执照副本电子件",result["answer"])
            self.assertEqual({d["id"] for d in result["links"]},{"P40","P158"})
        good = "申请先交海南省商务厅指定单位。第七条未列出受理单位的具体名称和完整材料清单。"
        _, result = self.consult("加工增值首次申请向谁交材料？",good,["P158"])
        self.assertEqual(good,result["answer"])

    def test_dual(self):
        plain = "一线零关税享惠主体如何认定？和二线加工增值、备案有什么区别？"
        text = "应当区分名单认定和加工增值备案，审核从部门收到完整有效资料后起算。"
        refs = ["P40","P12","P158"]
        docs, reply = self.consult(plain,text,refs)
        self.assertEqual(reply["answer"],text)
        self.assertEqual([row["id"] for row in reply["links"]], refs)
        self.assertIn("补正资料后5个工作日",docs["P40"])
        self.assertIn("原则上5个工作日",docs["P40"])
        self.assertIn("第11条",docs["P158"])
        self.assertIn("直接上下游",docs["P158"])
        self.assertIn("保税进口",docs["P158"])
        self.assertIn("照章征收",docs["P12"])
        self.assertIn("所有适用加征关税均获排除",docs["P158"])
        self.assertIn("省商务厅会同",docs["P158"])
        self.assertTrue(all(len(t)<800 for t in docs.values()))

    def test_p40_review_and_rectification_are_separate_clocks(self):
        q = "零关税享惠主体认定，审核从哪天算？补正时限和补正后的审核期限呢？"
        start = "各部门收到完整有效资料后原则上5个工作日内审核。"
        fix = "申报主体3个工作日内补正。"
        review = "部门收到补正资料后5个工作日内给出意见。"
        def answer(text):
            _, result = self.consult(q,text,["P40"],False)
            self.assertEqual(result["links"],[agent.ENTITY_RULE])
            return result["answer"]
        for omitted in (start,fix,review):
            fragment = (start+fix+review).replace(omitted,"")
            actual = answer(fragment)
            self.assertIn(fragment,actual)
            self.assertIn(omitted,actual)
        for bad in ("首次提交即起算。","申报主体7个工作日内补正。","收到补正资料后10个工作日内给出意见。",
                    "部门收到完整有效资料后原则上5个自然日内审核。","补正应在5个工作日内完成。"):
            with self.subTest(bad=bad):
                actual = answer(bad)
                self.assertNotIn(bad,actual)
                for part in (start,fix,review):
                    self.assertIn(part,actual)
        for text in (start+fix+review, "并非首次提交即起算。"+start+fix+review,
                     "首次提交即起算吗？并非如此。"+start+fix+review,
                     "申报主体7个工作日内补正吗？不对。"+start+fix+review,
                     "“申报主体7个工作日内补正”的说法不正确。"+start+fix+review,
                     "部门收到完整、有效资料后原则上五个工作日内审核。申报主体三个工作日内补正，收到补正资料后五个工作日内作出意见。",
                     "每月前15日提交申请。"+start+"补正限3个工作日。"+review):
            self.assertEqual(answer(text),text)
        _, other = self.consult("享惠主体如何申请？","企业用单一窗口申报。",["P40"],False)
        self.assertEqual(other["answer"],"企业用单一窗口申报。")

    def test_no_tariff_leakage(self):
        for value in ("30%", "100%", "5%"):
            text = "加工增值达到30%之外，这批货实际进口关税税率为" + value + "，请准备报关。"
            _, reply = self.consult("一线零关税进口的主体及加工增值税率如何？",text,["P12","P158"])
            self.assertFalse(reply["links"])
            self.assertNotEqual(reply["answer"],text)

    def test_validity(self):
        prompt = "一线零关税和二线加工增值，具体何时施行？"
        good = "财关税〔2025〕12号自2025年12月18日起施行，具体核对业务日期。"
        _, reply = self.consult(prompt,good,["P12"])
        self.assertEqual(reply["answer"],good)
        _, bad = self.consult(prompt,good.replace("18日","19日"),["P12"])
        self.assertFalse(bad["links"])

    def test_cumulative_answer_order(self):
        question="上下游企业能否累计加工增值？需要哪些条件和依据？"
        original="岛内不同的备案企业满足其他条件时可以累计。加工增值达到30%（含）是条件之一。进入内地仅免进口关税，增值税、消费税照章征收；30%是加工增值门槛。"
        for text in (original,"30% 是加工增值率门槛。"+original, original.replace("30%是","30%指的是")):
            _, result=self.consult(question,text,["P158"])
            self.assertEqual(result["answer"],text)
            self.assertEqual([r["id"] for r in result["links"]],["P158"])
        for bad in ("进口税率为30%是加工增值门槛。","另有商品税率为30%。","30%是进口关税税率。","130%是加工增值门槛。","进口税率为，30%是加工增值门槛。"):
            _, result=self.consult(question,original+bad,["P158"])
            self.assertFalse(result["links"],bad)
            self.assertNotIn(bad,result["answer"])

    def test_other_topic(self):
        for q in ("一线员工的通勤费用谁承担？","出口泰国的优惠税率清单怎么查？"):
            docs, _ = self.consult(q,"需要核对交货和用工所在地的具体条件。",[],False)
            self.assertEqual(docs,{})

    def test_threshold_is_not_a_tax_rate(self):
        question = "加工增值率达到门槛能免哪些税？"
        for start in ("达到30%只是加工增值率的比例门槛。", "加工增值率≥30%。",
                      "在海南加工增值达到或超过 30.00％，", "加工增值率达到“30%”，",
                      "增值率＝60÷200×100%＝30%。恰好30%也达到门槛。",
                      "加工增值率达到30%并非必然享惠。即便满足30%和上述条件，"):
            text = start+"仍要复核备案与实际工序，仅免进口关税，增值税和消费税照章征收。"
            with self.subTest(start=start):
                _, reply = self.consult(question,text,["P158"])
                self.assertEqual(reply["answer"],text)
        for extra in ("税率达到30%。","增值税率≥30%。","预付款达到30%。","毛利率＝30%。",
                      "商品税率，达到30%。","合同预付款，达到30%。","毛利率，恰好30%达标。",
                      "增值率＝80÷200×100%＝30%。","增值率＝0÷0×100%＝30%。",
                      "进口税率为，30%只是加工增值比例门槛。","本批税率门槛为30%。"):
            text = "加工增值需达到30%，仍须核查其他条件。"+extra
            with self.subTest(extra=extra):
                _, reply = self.consult(question,text,["P158"])
                self.assertFalse(reply["links"])
                self.assertNotEqual(reply["answer"],text)

    def test_plain_explanation_keeps_length_limit(self):
        text = "加工增值政策涉及企业、料件及工序。" + "请核实。" * 108
        with self.assertRaises(agent.harness_runtime.HarnessUnavailable):
            self.consult("加工增值如何备案？",text,["P158"])

    def test_article_11_distinguishes_trading_measures_and_facts(self):
        q = "加工增值免关税，企业自述一项加征获排除，其他措施未知，能认定已经核验吗？"
        for wrong in ("只要有一项排除即可。其余适用的加征即使没有排除也不影响本批。",
                      "其他未知的措施视为不适用，可以按本批已排除加征处理。",
                      "企业勾选全部排除就代表海关已经确认，本批已完成核验。",
                      "所有加征关税都获排除后，不必再核对关税配额和贸易救济。",
                      "加征全部排除后，成品仍涉及贸易救济也不影响享惠。",
                      "进口料件涉及关税配额不影响加工增值免进口关税的适用。"):
            for cites in ([],["P158"]):
                with self.subTest(wrong=wrong,cites=cites):
                    _, result = self.consult(q,wrong,cites)
                    self.assertNotIn(wrong,result["answer"])
                    self.assertIn("加征",result["answer"])
                    self.assertIn("贸易救济",result["answer"])
                    self.assertIn("自述",result["answer"])
                    self.assertEqual([r["id"] for r in result["links"]],cites)
        for good in ("“只要有一项排除即可”的说法不正确。","不能认为只要有一项排除即可。",
                     "只要有一项未获排除，就不能排除加征限制。","企业勾选全部排除不代表海关已经确认。",
                     "所有适用加征已经排除也不能认定其他措施一并排除。"):
            text = good+"应逐项核对本批适用的加征措施和其他独立限制。"
            _, result = self.consult(q,text,["P158"])
            self.assertEqual(result["answer"],text)

    def test_article_11_only_step_vs_whole_process(self):
        q = "聚丙烯拉丝、编织、缝制后贴标，能否据此判断加工增值工序？"
        for wrong in ("只要含贴标就不行。无论还有多少生产工序都不能享受优惠。",
                      "仅贴标也能享惠，其他材料按常规准备即可。",
                      "只做了贴标这一道工序也可以享受加工增值优惠。",
                      "已知有贴标就能认定整批只有微小加工，不需要了解其他工序。",
                      "换包装、贴标和简单研磨凑够多项就属于实质加工。"):
            for cites in ([],["P158"]):
                with self.subTest(wrong=wrong,cites=cites):
                    _, result = self.consult(q,wrong,cites)
                    self.assertNotIn(wrong,result["answer"])
                    self.assertIn("贴标",result["answer"])
                    self.assertIn("工序",result["answer"])
                    self.assertNotIn("进口环节增值税",result["answer"])
                    self.assertEqual([r["id"] for r in result["links"]],cites)
        for good in ("“只要含贴标就不行”这一说法错误。","并非只要含贴标就不行。",
                     "只要含贴标就不行吗？不能这么说。","若仅经过贴标等微小处理，则不适用。",
                     "只知道有贴标时不能推定其余工序。","包含贴标并不意味着都是微小加工。"):
            text = good+"应核对完整工序、生产工单和加工记录。"
            _, result = self.consult(q,text,["P158"])
            self.assertEqual(result["answer"],text)

    def test_article_11_scope_and_direction_with_authority(self):
        steps = "拉丝编织后贴标，是否符合加工增值要求？"
        measures = "加工增值时，企业只自述部分加征关税获排除，其余未知，能够认定已核验吗？"
        for q,words,bad in (
            (steps,("仅经过","全部工序"),("含贴标就不能免税。","含贴标即属微小加工。","仅贴标可免关税。")),
            (measures,("所有适用","自述"),("部分排除视为全部排除。","仅一项获排除，已全部核验。","企业自述已排除，海关已核实。",
                                          "部分加征已获排除，可以视为全部已证实。","全部已核实。","海关已确认全部排除。"))):
            for text in bad:
                with self.subTest(text=text):
                    _, result = self.consult(q,text,["P158"])
                    self.assertNotIn(text,result["answer"])
                    self.assertEqual(result["links"],[agent.PROCESSING_RULE])
                    for word in words:
                        self.assertIn(word,result["answer"])
        for q,texts in (
            (steps,("含贴标就不能免税吗？不能这么说。","只有贴标就不能免税。","并非一有贴标就不能免税。",
                    "仅包含贴标就不能免税。","含贴标就不能免税吗？答案是否定的。",
                    "不能认为含贴标就不能免税。","工序不详，不能认定只有贴标。")),
            (measures,("部分排除视为全部排除吗？不对。","不能认为仅一项获排除就能视为全部已核验。",
                       "企业自核不等于海关已核实。","部分排除不等于全部排除。","未知部分仍须核对。",
                       "企业自述全部已核实，不能作为正式认定。","如果全部已核实，也要继续核对配额。",
                       "无法认定全部已核实。","没有依据证明海关已确认全部排除。",
                       "仅一项已获排除，不代表所有适用加征关税都获排除。",
                       "即使所有适用加征均已获排除，也不能推定贸易救济等其他措施不再适用。"))):
            for text in texts:
                with self.subTest(text=text):
                    _, result = self.consult(q,text,["P158"])
                    self.assertEqual(result["answer"],text)

    def test_other_policy_not_converted_to_article_11(self):
        answer = "原产地标签需结合收货国要求另行核对，不宜仅凭贴标判断。"
        docs, result = self.consult("出口吨袋贴标有什么要求？",answer,[],processing=False)
        self.assertEqual(docs,{})
        self.assertEqual(result["answer"],answer)
        text = "应按具体商品、原产地和进口时间核对本次加征措施的适用范围。"
        docs, result = self.consult("一线进口零关税，某商品加征是否适用？",text,["P12"],processing=False)
        self.assertNotIn("P158",docs)
        self.assertEqual(result["answer"],text)

    def test_processing_conflicts_even_with_a_citation(self):
        question = "海南加工增值免征什么税？上下游能否累计？"
        for claim in ("即可免所有税。","三税全免。","按全免报价，无需备案。","免征全部税费。",
                      "可免进口关税、进口环节增值税和消费税。","进口环节增值税不用交。",
                      "可以同时免征进口关税和消费税。","进口环节增值税一律免征。",
                      "仅换包装也符合加工增值政策。","企业不需要办理备案。",
                      "任意两家企业都能累计加工增值。","只要把两家的增值率直接相加即可。",
                      "只换包装即可适用该政策。","未备案也能享惠。","可不交增值税。",
                      "无需做企业备案。","进口环节增值税和消费税均免。","免征所有进口税。",
                      "不能保证利润，但进口环节增值税可以免征。","承诺免所有税，没有其他条件。"):
            for cites in (["P158"], []):
                text = "按海南加工增值政策进入内地，"+claim+"建议按上述结论核对报价。"
                with self.subTest(claim=claim,cites=cites):
                    _, reply = self.consult(question,text,cites)
                    self.assertNotEqual(reply["answer"],text)
                    self.assertNotIn(claim,reply["answer"])
                    if not cites:
                        self.assertFalse(reply["links"])

    def test_negations_and_separate_import_policy(self):
        question = "一线进口零关税和加工增值进入内地有什么不同？"
        for start in ("不能保证免税。", "不能据此认定已通过备案。", "并非必然享惠。",
                      "加工增值达标不等于自动免所有税。", "不免进口环节增值税和消费税。",
                      "你问“是否免所有税”？不能这样理解。", "‘三税全免’的说法不正确。",
                      "达到30%就免所有税吗？并非如此。", "不允许把两家的增值率直接相加。",
                      "不能说任意两家企业都能累计加工增值。", "并非企业无需备案。",
                      "“达到30%就免所有税”的说法不正确。","你问“达到30%是否免所有税”，答案是否定的。",
                      "加工增值不保证免税，达到30%只是条件之一。","加工增值达标不等于增值税、消费税也免征。",
                      "不能简单把两家企业的增值率直接相加。","符合条件时仅进口关税全免。",
                      "一线进口时，符合条件的享惠主体进口目录外货物可免进口关税、进口环节增值税和消费税。",
                      "一线进口符合条件时可免三税。", "岛内已缴国内环节增值税，不再补缴进口环节增值税。"):
            text = start+"二线进入内地符合加工增值条件时仅免进口关税，增值税和消费税照章征收。"
            with self.subTest(start=start):
                _, reply = self.consult(question,text,["P12","P158"])
                self.assertEqual(reply["answer"],text)
        wrong = "一线进口的优惠需核对适用条件。二线按加工增值政策进入内地也免三税。"
        _, reply = self.consult(question,wrong,["P12","P158"])
        self.assertNotEqual(reply["answer"],wrong)

    def test_planner_cannot_override_scope(self):
        question = "如果达到30%，就一定免所有税吗？进口环节增值税如何处理，还要核对什么条件？"
        wrong = "增值率只要达标就免所有税，包括进口环节增值税。"
        for processing in (False,None,True):
            _, reply = self.consult(question,wrong,[],processing)
            self.assertNotEqual(reply["answer"],wrong)
            self.assertFalse(reply["links"])
        _, reply = self.consult(question,wrong,["P158"])
        self.assertEqual(reply["links"],[agent.PROCESSING_RULE])
        self.assertIn("仅免征进口关税",reply["answer"])
        self.assertIn("消费税照章征收",reply["answer"])
        self.assertIn("备案",reply["answer"])

    def test_cumulative_continuation_with_only_context(self):
        prior = {"customerTopic":"岛内备案企业累计加工增值"}
        q = "聚丙烯制成吨袋，接下来要准备哪些资料？"
        step = {"kind":"processing","item":"聚丙烯","first":"制成吨袋"}
        weak = {"id":"E1","strength":"context","title":"背景","detail":"贸易资讯"}
        for refs in ([],["E1"]):
            _, reply = self.consult(q,"需要企业备案。",refs,context=prior,next_step=step,evidence=[weak])
            self.assertIn("直接上下游",reply["answer"])
            self.assertIn("保税进口",reply["answer"])
            self.assertFalse(reply["links"])
        _, reply = self.consult(q,"需要核实。",[],context=prior,evidence=[])
        self.assertIn("直接上下游",reply["answer"])
        self.assertNotIn("收货国",reply["answer"])

    def test_cumulative_conditions_keep_their_meaning(self):
        q = "聚丙烯到吨袋的案例要满足哪些条件、准备哪些材料？任意两家企业都能累计吗？"
        good = ("不能认为任意两家企业都能累计。先核对保税进口、上下游备案及各自实际工序。"
                "是否属于鼓励类项目、是否达到30%以及是否属于微小加工，仍需按实际项目和工艺核实；"
                "30%仅是加工增值门槛，不能据此判断具体税率或本单资格。")
        _, reply = self.consult(q,good,["P158"])
        self.assertEqual(reply["answer"],good)
        self.assertEqual(reply["links"],[agent.PROCESSING_RULE])
        for claim in ("应当认为任意两家企业都能累计。","符合加工增值门槛可以免所有税。"):
            _, reply = self.consult(q,good+claim,["P158"])
            self.assertNotIn(claim,reply["answer"])
        for item in ("商品税率是否达到30%以及是否加征。","订单毛利率是否达到30%以及是否备案。",
                     "进口税率为，30%仅是加工增值门槛。","是否备案、是否达到30%的进口税率，仍未核实。"):
            _, reply = self.consult(q,good+item,["P158"])
            self.assertFalse(reply["links"])
            self.assertNotIn(item,reply["answer"])

    def test_material_check_follows_the_policy_question(self):
        for prompt in ("上下游企业能否累计加工增值，需要哪些资料？","上下游加工增值备案需要哪些文件？",
                       "保税进口接续加工申请累计，需要哪些凭证？","聚丙烯制成吨袋，任意两家都能累计吗？"):
            answer = agent._missing_evidence({"topic":"累计加工增值","subjects":["吨袋"]},prompt)
            self.assertIn("保税进口",answer)
            self.assertIn("直接上下游",answer)
            self.assertIn("备案",answer)
            self.assertIn("原始",answer)
            self.assertNotRegex(answer,"收货国|检疫")
        for topic in ("出口单证","累计出口额"):
            answer = agent._missing_evidence({"topic":topic,"subjects":["吨袋"]},"吨袋出口准备哪些资料？")
            self.assertIn("收货国",answer)


if __name__=='__main__':
    unittest.main()
