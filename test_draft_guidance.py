import unittest
from unittest.mock import patch

import draft_guidance as g
import draft_service as draft


class GuidanceReviewTest(unittest.TestCase):
    standard="https://wst.hainan.gov.cn/swjw/zdly/zdgkxm/202501/t20250107_3799165.html"
    table=("2024年食品安全企业标准备案信息表。下列登记仅涉及公开记录。\n"
           "349 | 海南椰国食品有限公司 | 椰浆\n395 | 椰树集团有限公司 | 椰子油及调味椰子油\n"
           "396 | 4600396S-2024 | 椰树集团有限公司 | 植物蛋白饮料 果肉椰汁\n"
           "458 | 椰树集团有限公司 | 椰子水饮料（植物饮料）\n"
           "459 | 青岭饮料有限公司 | 果肉椰汁\n")

    def registry_result(self,company,product,body=None):
        f=draft.public_input(dict(company=company,product=product,scenario="本批拟在海南生产后内销到宁波"))
        title="2024年海南食品安全企业标准备案信息表"
        index={"url":self.standard,"title":title,"content":"搜索页收录企业及产品"}
        def lookup(_key,q,n):
            return [] if company=="椰树集团" else [index]
        with patch.object(draft.research,"ask_json",return_value={}),patch.object(draft.research,"search",side_effect=lookup), \
             patch.object(draft.research,"fetch",side_effect=lambda k,u:(self.table if body is None else body) if u==self.standard else ""):
            return draft.draft("fixture",f)

    def test_follows_first_document_to_customs_record_for_discovered_company(self):
        company="青岭电子"; product="智能仪表"
        table_url="https://example.gov.cn/industry"; customs_url="https://example.gov.cn/customs"
        table={"url":table_url,"title":"制造企业产品目录","content":"| 青岭电子制造有限公司 | 智能仪表 |"}
        filing={"url":customs_url,"title":"加工增值备案企业名单","content":"青岭电子制造有限公司完成加工增值备案。"}
        docs={table_url:table["content"]+"\n产品目录说明。"*20,customs_url:filing["content"]+"\n名单相关说明。"*20}
        def search(key,term,count):
            if "青岭电子制造有限公司" in term and "享惠货物" in term:return [filing]
            return [table]
        with patch.object(draft.research,"ask_json",return_value={}),patch.object(draft.research,"search",side_effect=search), \
             patch.object(draft.research,"fetch",side_effect=lambda k,u:docs[u]) as fetched:
            r=draft.draft("fixture",draft.public_input({"company":company,"product":product}))
        self.assertEqual(r["trace"]["followup"]["newDocuments"],1)
        self.assertEqual(fetched.call_count,2)
        self.assertTrue(any("青岭电子制造有限公司" in q for q in r["trace"]["followup"]["queries"]))
        self.assertTrue(any("加工增值备案公示列名青岭电子制造有限公司" in f["headline"] for f in r["publicFindings"]))
        self.assertFalse(any(x.get("suggestedValue")=="yes" for x in r["assessments"] if x["path"]=="checks.filing"))

    def test_trade_destination_not_a_product_suffix(self):
        for verb in ("销往","卖到","销至","内销到"):
            q="我是椰树集团，进口椰子到海南加工成椰子汁"+verb+"宁波"
            f=draft.public_input({"scenario":q})
            subject=draft.retrieval_subject(f,{})
            self.assertEqual((subject["product"],subject["destination"]),("椰子汁","宁波"))
        f=draft.public_input({"company":"椰树集团","product":"椰子汁销往宁波","scenario":"进口椰子，海南加工后销往内地"})
        r=draft.draft("",f)
        self.assertEqual(r["subject"]["product"],"椰子汁销往宁波");self.assertEqual(r["subject"]["researchProduct"],"椰子汁")
        self.assertTrue(any("果肉椰汁" in a["headline"] for a in r["publicFindings"]))
        f=draft.public_input({"company":"第三方机械有限公司","product":"宁波型椰汁灌装设备","scenario":q})
        r=draft.draft("",f)
        self.assertEqual(r["subject"]["product"],"宁波型椰汁灌装设备"); self.assertFalse(r["publicFindings"])

    def test_known_record_reopened_and_explicitly_scoped(self):
        r=self.registry_result("椰树集团","椰子汁")
        self.assertEqual(r["mode"],"live");self.assertEqual(r["researchRevision"],"1.6.2")
        self.assertIn(self.standard,r["trace"]["coverage"]["product_record"]["reopened"])
        self.assertTrue(r["trace"]["coverage"]["filing"]["queries"])
        f=r["publicFindings"][0];self.assertIn("果肉椰汁",f["headline"]);self.assertIn("椰树集团有限公司",f["headline"])
        src=next(s for s in r["sources"] if s["id"] in f["sourceIds"]);self.assertIn(src["detail"],self.table)
        filing=next(s for s in r["assessments"] if s["path"]=="checks.filing")
        self.assertIn("食品企业标准备案",filing["guidance"]["headline"]);self.assertIn("本票海关备案另核",filing["guidance"]["headline"])
        self.assertIsNone(filing["guidance"]["scenarioValue"]);self.assertNotEqual(filing["suggestedValue"],"yes")

    def test_actual_neighbouring_enterprises_products_and_stale_record(self):
        for alias,product,success in [("海南椰国食品有限公司","椰浆",True),("海南椰国食品有限公司","果肉椰汁",False),
                                      ("海南椰国食品有限公司","椰子油",False),("青岭饮料","果肉椰汁",True),
                                      ("椰树集团有限公司","椰子汁包装机",False)]:
            result=self.registry_result(alias,product)
            with self.subTest(alias=alias,product=product):
                self.assertEqual(bool(result["publicFindings"]),success)
                if success:self.assertIn(alias,result["publicFindings"][0]["headline"])
        gone=self.registry_result("椰树集团","椰子汁",self.table.replace("396 | 4600396S-2024 | 椰树集团有限公司","396 | 4600396S-2024 | 别家食品有限公司"))
        self.assertFalse(gone["publicFindings"])
        offline=self.registry_result("椰树集团","椰子汁","")
        self.assertEqual(offline["publicFindings"][0]["freshness"],"archived")
        self.assertNotEqual(offline["mode"],"live")

    url="https://www.mofcom.gov.cn/example-policy"
    text="原产于甲国的进口叶轮于本票销售。"
    clause="自2026年3月1日起，对原产于甲国的进口叶轮征收反倾销税"
    period="实施期限自2026年3月1日起5年"
    def output(self,scenario,period=None,*,title="商务主管部门终裁公告",facts=None,other=(),day="2026-12-04"):
        f=draft.public_input({"product":"离心泵","scenario":scenario,"originFacts":facts or [],"businessDate":day})
        result=draft.base_draft(f,draft.retrieval_subject(f,{}))
        result["checkedAt"]=day+"T04:00:00+00:00"
        pg={"official":True,"topics":["remedy"],"url":self.url,"title":title,
            "body":"公告。"+self.clause+"。"+(self.period if period is None else period)+"。"}
        r=g.enrich(draft.draft_evidence.with_assessments(result,f),f,{},[pg,*other],None)
        return next(x for x in r["assessments"] if x["path"]=="measures.remedy")

    def test_bounded_match_and_evidence_remain_visible_against_self_report(self):
        row=self.output("进口甲国原产叶轮到海南加工成离心泵，本批明确不涉及反倾销措施。")
        self.assertTrue(row["scopeEvidence"]["scopeMatch"])
        self.assertEqual(row["scopeEvidence"]["effectiveTo"],"2031-02-28")
        self.assertEqual(len(row["scopeEvidence"]["sourceDigest"]),64)
        self.assertIn("冲突",row["guidance"]["headline"]);self.assertEqual(row["value"],"unknown")
        self.assertEqual(self.output("从甲国进口叶轮到海南加工成离心泵")["scopeEvidence"]["scopeMatch"],False)
        self.assertTrue(self.output("从甲国进口叶轮到海南加工成离心泵",facts=[{"goods":"叶轮","country":"甲国"}])["scopeEvidence"]["scopeMatch"])
        self.assertFalse(self.output("从甲国进口叶轮到海南加工成离心泵",facts=[{"goods":"蜡模","country":"甲国"}])["scopeEvidence"]["scopeMatch"])

    def test_preliminary_expired_changed_and_undated_not_positive(self):
        text="进口甲国原产叶轮到海南加工成离心泵"
        for period,title,day in [("", "正式公告","2026-12-04"),("有效期至2026年5月31日","正式公告","2026-12-04"),
                                 (self.period,"关于叶轮的初步裁定","2026-12-04"),(self.period,"正式公告","2031-03-01")]:
            with self.subTest(title=title,period=period):
                row=self.output(text,period,title=title,day=day);self.assertFalse(row.get("scopeEvidence",{}).get("scopeMatch"))
        after={"official":True,"topics":["remedy"],"url":self.url+"/2","title":"关于终止征收甲国叶轮反倾销税的公告",
               "body":"正式公告。经复审，决定终止征收原产于甲国的进口叶轮反倾销税。"}
        self.assertFalse(self.output(text,other=[after])["scopeEvidence"]["scopeMatch"])

    def test_origin_is_tied_to_goods_in_search_not_broadcast(self):
        f=draft.public_input({"scenario":"进口叶轮到海南加工成离心泵","originFacts":[{"goods":"叶轮","country":"甲国"}]})
        qs=[q for topic,q in draft.research_topics({},f,draft.retrieval_subject(f,{})) if topic=="remedy"]
        self.assertTrue(any("甲国 叶轮" in q for q in qs))
        self.assertFalse(any("甲国" in q and "离心泵" in q for q in qs))
        with self.assertRaises(ValueError):draft.public_input({"product":"椰汁","originFacts":[{"goods":"椰子","country":"启运港"}]})

    def test_directory_lookup_excludes_input_as_principal_project(self):
        f=draft.public_input({"product":"离心泵","scenario":"进口椰汁饮料到海南生产"})
        row=next(r for r in draft.draft("",f)["assessments"] if r["path"]=="checks.enterprise")
        self.assertNotIn("第47项",row["guidance"]["headline"])
        f=draft.public_input({"product":"椰子汁","scenario":"进口椰子到海南加工椰子汁"})
        r=draft.draft("",f)
        self.assertIn("第47项",r["assessments"][0]["guidance"]["headline"])
        self.assertTrue(all(x["guidance"]["question"] and x["guidance"]["consequence"] for x in r["assessments"]))
        self.assertTrue(any(c["goods"]=="椰子" and c["role"]=="import" for c in r["classificationCandidates"]))
        filing=next(x for x in r["assessments"] if x["path"]=="checks.filing")
        self.assertIsNone(filing["guidance"]["scenarioValue"])
        self.assertEqual(r["assessments"][3]["guidance"]["scenarioValue"],"bonded")
        f=draft.public_input({"product":"椰子汁","scenario":"我们是海南的外商独资企业，进口椰子到海南加工椰子汁"})
        row=draft.draft("",f)["assessments"][0]
        self.assertNotIn("47项",row["guidance"]["headline"])


    def test_exact_declared_quota_versus_model_options(self):
        from test_official_catalog import TestEditionIndex
        from policy_sync import QUOTA_HASH, QUOTA_SOURCE
        harness=TestEditionIndex();harness.setUp();self.addCleanup(harness.doCleanups)
        cases=[("糖果","我司进口17019910，在海南加工成糖果",True),
               ("糖果","我司进口白砂糖（HS 1701991000），在海南加工成糖果",True),
               ("糖果","我司进口砂糖，在海南加工成糖果",True),
               ("白砂糖（HS17019910）","我司进口椰子，在海南制造成品",True),
               ("冰糖","如果进口17019910，在海南试做糖果",False),
               ("糖果","进口1701991，在海南加工成糖果",False),
               ("糖果","境内采购砂糖到海南制成糖果",False)]
        for product,scenario,should_hit in cases:
            with self.subTest(product=product,scenario=scenario):
                f=draft.public_input(dict(product=product,scenario=scenario,businessDate="2026-12-04"))
                row=next(x for x in draft.draft("",f,harness.store.path)["assessments"] if x["path"]=="measures.quota")
                scope=row.get("scopeEvidence",{})
                self.assertEqual(bool(scope.get("scopeMatch")),should_hit)
                if should_hit:
                    self.assertEqual(scope["sourceDigest"],QUOTA_HASH)
                    self.assertEqual(scope["url"],QUOTA_SOURCE)
                    self.assertEqual(row["guidance"]["scenarioValue"],"applies")
        f=draft.public_input(dict(product="果汁",scenario="进口椰子加工果汁",businessDate="2026-12-04"))
        r=draft.base_draft(f,draft.retrieval_subject(f,{}))
        r["materials"].append({"name":"砂糖","kind":"","sourceIds":[]})
        result=g.enrich(draft.draft_evidence.with_assessments(r,f),f,{"goodsTerms":[{"goods":"椰子","code":"17019910","condition":"假设是糖"}]},[],harness.store.path)
        quota=next(x for x in result["assessments"] if x["path"]=="measures.quota")
        self.assertNotIn("scopeEvidence",quota)

    def test_project_describes_what_the_factory_makes(self):
        for product in ("饮料包装机械","饮料灌装线","饮料包装箱","食品包装袋"):
            f=draft.public_input(dict(product=product,scenario="进口钢材，在海南加工成"+product))
            r=draft.base_draft(f,draft.retrieval_subject(f,{}))
            report=g.enrich(draft.draft_evidence.with_assessments(r,f),f,{"industryTerms":["饮料","饮料生产","食品"]},[],None)
            self.assertNotIn("第47项",report["assessments"][0]["guidance"]["headline"])
