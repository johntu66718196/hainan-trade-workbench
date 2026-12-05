import unittest

import draft_guidance as guidance
import draft_service as service


class PublicCompanyScopeTest(unittest.TestCase):
    firm = "海南南洲智造有限公司"
    peer = "海南东海电子有限公司"

    def assess(self, title, body, name=None, official=True):
        result = {"subject": {"company": name or self.firm}, "checkedAt": "2026-12-04",
                  "companyCandidates": [], "sources": []}
        page = {"official": official, "url": "https://example.gov.cn/record", "title": title, "body": body}
        return guidance.public_entity_records(result, [page]), result

    def test_admission_and_named_shipment_are_distinct(self):
        facts, result = self.assess("我省加工增值免关税业务落地", self.firm +
            "（以下简称南洲智造）生产负责人介绍了筹备过程。从去年6月开始，南洲智造就积极开展加工增值免关税政策试点申请工作，11月15日获准成为享惠主体后，开始生产。")
        self.assertEqual([f["kind"] for f in facts], ["past_admission"])
        self.assertIn("11月15日获准", result["sources"][0]["detail"])
        facts, result = self.assess("海南外贸简报", "加工增值内销免关税政策优化后，企业抢抓机遇。"+self.firm+
            "负责人接受采访。2025年12月18日，该公司一批加工增值转内销的控制柜从海口运往广州，累计减免税款1.2万元。")
        self.assertEqual(facts[0]["kind"], "past_shipment")
        self.assertIn(self.firm, result["sources"][0]["detail"])
        self.assertIn("本票",facts[0]["scope"])

    def test_peer_filing_future_and_group_cannot_substitute_for_evidence(self):
        for body in [self.firm+"指出，"+self.peer+"已完成首票加工增值内销免关税业务。",
                     self.firm+"拟办理首票加工增值内销免关税业务，预计可减免税款1万元。",
                     self.firm+"尚未获准成为加工增值免关税享惠主体。",
                     self.firm+"旗下子公司已完成首票加工增值内销免关税业务。"]:
            with self.subTest(body=body):
                facts,_ = self.assess("产业信息",body)
                self.assertFalse(any(f["kind"].startswith("past_") for f in facts))
        facts,_=self.assess("首单落地",self.peer+"已完成首票加工增值内销免关税业务。",name="未知工坊")
        self.assertEqual(facts,[])
        self.assertFalse(service.company_related(self.peer,"未知工坊","未知工坊参加论坛，"+self.peer+"代表也出席。"))

    def test_other_public_record_preserves_proposed_status(self):
        title="某市应急管理局关于"+self.firm+"安全生产标准化定级公示"
        facts,_=self.assess(title,title+"。经评审，拟确定为三级企业。")
        self.assertEqual(facts[0]["kind"],"other_record")
        self.assertNotIn("通过",facts[0]["headline"])
        self.assertIn("安全生产标准化",facts[0]["headline"])
        self.assertFalse(self.assess(title,title,official=False)[0])

    def test_manufacturing_after_import(self):
        fields=dict(company="",product="",spec="",destination="",scenario="进口散装粉料，在三亚制作压缩饼干后销往广州。")
        self.assertEqual(service.retrieval_subject(fields,{})["product"],"压缩饼干")
        fields["scenario"]="大家叫我们新海工坊，在海南用进口粉料制作压缩饼干，销往广州。"
        subject=service.retrieval_subject(fields,{})
        self.assertEqual((subject["company"],subject["product"]),("新海工坊","压缩饼干"))

    def test_product_development_is_attributed_by_documented_alias(self):
        result={"subject":{"company":self.firm,"product":"钛泵"},"sources":[],"companyCandidates":[],"checkedAt":"2026-12-05"}
        page={"official":True,"url":"https://example.gov.cn/factory","title":"制造业报道","body":self.firm+
              "（简称“智造”）坐落在园区。智造在生产旧产品的同时，研发了精密钛泵等新产品。"}
        findings=guidance.public_entity_records(result,[page])
        self.assertEqual([f["kind"] for f in findings],["product_activity"])
        for proposal in ["计划研发","规划研发","将研发"]:
            with self.subTest(proposal=proposal):
                self.assertEqual(guidance.public_entity_records(result,[dict(page,body=page["body"].replace("研发了",proposal))]),[])

    def test_exporter_accreditation_is_not_a_hainan_shipment(self):
        facts,_=self.assess("RCEP实践",self.firm+"被海口海关认定为RCEP项下经核准出口商。")
        self.assertEqual([f["kind"] for f in facts],["export_qualification"])
        self.assertIn("原产地声明",facts[0]["scope"])


class PublicNameLookupTest(unittest.TestCase):
    def test_distinct_companies_have_separate_source_links_and_no_guessed_hainan_entity(self):
        from unittest.mock import patch
        import research
        data={
            "https://www.example.gov.cn/register.pdf#8#99#8": ("晨星精工登记资料", "<table><tr><td>企业名称</td><td>统一社会信用代码</td></tr><tr><td>上海晨星精工有限公司</td><td>91310000630334363J</td></tr><tr><td>青海其他有限公司</td><td>91320505MA1NCA3A3X</td></tr></table>"),
            "https://company.cn/about": ("简介—浙江晨星精工有限公司", "浙江晨星精工有限公司坐落于浙江省温州市，主要生产金属切割设备。"),
        }
        hits=[{"url":u,"title":row[0],"content":"虚构海南企业已经备案"} for u,row in data.items()]
        with patch.object(research,"search",return_value=hits),patch.object(research,"fetch",side_effect=lambda k,u:data[u][1]),patch.object(research,"ask_json",side_effect=AssertionError("only look up the public name")):
            out=research.investigate("test",research.public_input({"subject":"company","company":"晨星精工","price":"私密价格"}),{"sources":[]})
        self.assertEqual(out["mode"],"live")
        self.assertEqual([c["name"] for c in out["candidates"]],["上海晨星精工有限公司","浙江晨星精工有限公司"])
        self.assertEqual(out["candidates"][0]["creditCode"],"91310000630334363J")
        self.assertEqual(out["candidates"][1]["region"],"浙江省温州市")
        self.assertNotIn("#",out["sources"][0]["url"])
        self.assertNotIn("虚构",out["answer"])
        self.assertTrue(all("私密" not in q for q in out["trace"]["queries"]))

    def test_alias_glossary_qualifies_listed_parent_and_not_research_subsidiaries(self):
        from company_profile import listed_names,documented_alias
        body="公司/本公司/松山医疗 | 指 | 海口松山生物医疗电子股份有限公司 |\n分子公司 | 指 | 陕西松山医疗研究所有限公司，系公司境内子公司"
        self.assertEqual(listed_names("松山医疗","报告",body),["海口松山生物医疗电子股份有限公司"])
        self.assertTrue(documented_alias("松山医疗","海口松山生物医疗电子股份有限公司",body))
        self.assertFalse(listed_names("松山医疗","推介名单","一家企业近日发布财报，附：浙江省温州市东瓯工业区（浙江松山医疗有限公司（内） |"))
        self.assertFalse(listed_names("松山医疗有限公司","同行公司介绍","陕西松山医疗有限公司是同行企业。"))

    def test_unread_indexes_and_provider_outage_are_not_negative_registry_searches(self):
        from unittest.mock import patch
        import research
        import company_profile as p
        with patch.object(research,"search",return_value=[{"title":"松山科技 官网","url":"https://sample.cn/profile","content":"松山科技有限公司"}]),patch.object(research,"fetch",return_value=""):
            out=p.lookup("test","松山科技")
            self.assertEqual(out["lookupStatus"],"incomplete");self.assertEqual(out["candidates"],[])
            self.assertEqual(out["sources"][0]["level"],"搜索线索")
        with patch.object(research,"search",side_effect=research.ResearchUnavailable("billing",402)):
            out=p.lookup("test","松山科技")
            self.assertIn("余额不足",out["answer"]);self.assertEqual(out["lookupStatus"],"unavailable")
        with self.assertRaises(ValueError):research.public_input({"subject":"company","company":"晨星合同金额100万"})


    def test_credit_code_requires_matching_company_and_column_and_check_digit(self):
        from company_profile import registered_code
        name="浙江晨星精工有限公司"
        self.assertEqual(registered_code("企业名称 | 科技型中小企业入库登记编号\n"+name+" | 2019330324A8004050",name),"")
        self.assertEqual(registered_code("企业名称 | 入库登记编号\n"+name+" | 91310000630334363J",name),"")
        self.assertEqual(registered_code("企业名称 | 统一社会信用代码\n"+name+" | 91310000630334363K",name),"")
        self.assertEqual(registered_code(name+"。同行企业上海样品有限公司。统一社会信用代码：91310000630334363J",name),"")
        self.assertEqual(registered_code(name+"在业\n主体信息\n统一社会信用码： | 91310000630334363J",name),"91310000630334363J")


    def test_registration_scope_before_technical_support_and_site_location(self):
        from company_profile import business_line
        subject="苏州星辰设备有限公司"
        page=subject+"在业\n住所：苏州市\n经营范围： | 一般项目：阀门和旋塞研发；仪器销售。\n苏州其他企业有限公司提供技术支持"
        self.assertIn("阀门和旋塞研发",business_line(page,subject,"企业登记",True))
        page=subject+"。上海另一家设备有限公司。经营范围：泵类产品生产。"
        self.assertEqual(business_line(page,subject,"名单",True),"")
        self.assertIn("园区大道",business_line(subject+"座落于永嘉县园区大道。",subject,subject,False))


    def test_unreadable_provider_response_does_not_drop_another_publisher(self):
        from unittest.mock import patch
        import research
        import company_profile as profile
        full="苏州星辰设备有限公司"
        rows=[{"title":full,"url":"https://example.gov.cn/broken"},{"title":full,"url":"https://example.cn/works"}]
        def provider(key,path,payload,timeout):
            if path.endswith("/search"):return {"results":rows}
            if payload["url"].endswith("/broken"):return ["临时错误页"]
            return {"content":full+"位于苏州市工业园区，主要生产压力测量设备。"}
        with patch.object(research,"post",side_effect=provider):
            out=profile.lookup("test","星辰设备")
        self.assertEqual(out["lookupStatus"],"matched")
        self.assertEqual(out["candidates"][0]["name"],full)
        self.assertEqual(out["trace"]["bodiesRead"],1)
