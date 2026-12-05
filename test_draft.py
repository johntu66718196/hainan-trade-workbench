import json
from pathlib import Path
import re
import unittest
from unittest.mock import patch
import draft_service as draft
import research
import test_backend


class DraftServiceTest(unittest.TestCase):
    def test_explicit_product_and_unspecified_output(self):
        for story,expected in (
            ("进口光源模组，在海南加工成商用舞台灯，然后卖到苏州。","商用舞台灯"),
            ("在海南加工成工业 LED 舞台灯再卖到苏州","工业 LED 舞台灯"),
            ("在海南装配成无菌包装机，卖到深圳","无菌包装机"),
            ("进口咖啡生豆，烘焙后研磨成咖啡粉并灌装，再内销。","咖啡粉"),
            ("进口铜材，成品是保温杯。","保温杯"),
            ("进口光源模组到海南，成品还没确定",""),
            ("在海南加工金属毛坯，成品还没确定",""),
            ("想了解在海南加工成本和运费",""),
            ("进口光源模组，暂未确定要加工成什么产品",""),
            ("考虑加工成钢梁或钢板",""),
            ("不打算加工成商用舞台灯，只了解政策",""),
        ):
            with self.subTest(story=story):
                fields=draft.public_input({"scenario":story})
                self.assertEqual(draft.retrieval_subject(fields,{"product":"光源模组"})["product"],expected)
        fields=draft.public_input({"scenario":"进口玻璃，加工成镜片，然后卖到苏州","product":"覆膜镜片"})
        self.assertEqual(draft.retrieval_subject(fields,{})["product"],"覆膜镜片")
        fields=draft.public_input({"scenario":"考虑加工成钢梁或钢板"})
        self.assertEqual(draft.retrieval_subject(fields,{"product":"钢梁"})["product"],"")

    def test_island_scope_respects_sale_date(self):
        for value, state in [("", "undated"), ("2026-11-31", "undated"), ("2026-11-01", "prior"), ("2026-11-02", "inForce"), ("2026-12-04", "inForce")]:
            with self.subTest(value=value):
                scope = draft.island_policy(value)
                self.assertEqual(scope["state"], state)
                self.assertEqual(scope["effectiveDate"], "2026-11-02")
                self.assertIn("岛内销售", scope["detail"])
                self.assertIn("hainan.gov.cn", scope["url"])

    def test_named_output_followed_by_a_second_operation(self):
        from draft_service import retrieval_subject
        for text,name in (("进口阀门零件，组装成阀门并试压，再卖到内地。","阀门"),
                          ("进口椰子，加工成椰子汁并灌装，再卖到内地。","椰子汁")):
            with self.subTest(text=text):
                fields=dict(company="", product="", spec="", destination="", scenario=text)
                self.assertEqual(retrieval_subject(fields,{})["product"],name)

    def test_steel_project_without_prices_and_further_process_information(self):
        scenario="我们是河北一家钢结构厂，从海外进口钢材，考虑在海南加工成钢结构，再卖到内地，能免多少关税？"
        fields=draft.public_input({"scenario":scenario,"businessDate":"2026-12-04"})
        result=draft.draft("",fields)
        report=result["productionDecision"]
        self.assertEqual((result["tradeIntent"]["currentLocation"],result["tradeIntent"]["flow"]),("河北","mainland"))
        self.assertEqual(report["finishedGoods"]["code"],"7308")
        self.assertEqual([h["code"] for h in report["inputHeadings"]],["7208","7216"])
        self.assertIn({"name":"钢板","origin":"industry-example"},report["materials"])
        self.assertIn({"name":"钢材","origin":"user"},report["materials"])
        self.assertEqual(report["processSignal"],"unspecified")
        self.assertTrue(report["industryExample"]["url"].startswith("https://public.zhengzhou.gov.cn/"))
        self.assertNotIn("94062000",[c["code"] for c in result["classificationCandidates"]])
        self.assertTrue(all(x is None for x in result["scenarioFields"].values()))
        self.assertEqual(draft.draft("",dict(fields,businessDate="2027-01-01"))["productionDecision"]["inputHeadings"],[])
        spec="进口钢板，在海南下料、钻孔并组焊成钢梁"
        updated=draft.draft("",dict(fields,spec=spec))
        report=updated["productionDecision"]
        self.assertEqual(updated["tradeIntent"]["basis"],"planned")
        self.assertEqual((report["processSignal"],report["processQuote"]),("described","下料、钻孔并组焊成钢梁"))
        self.assertIn({"name":"钢板","origin":"user"},report["materials"])
        self.assertEqual([r["name"] for r in updated["materials"] if r.get("provenance")=="user"],["钢板"])
        distinct=draft.described_materials(dict(fields,spec="另外进口钢板"),"钢结构")
        self.assertEqual(set(r["name"] for r in distinct),{"钢材","钢板"})
        self.assertEqual([h["code"] for h in report["inputHeadings"]],["7208"])
        for material in ["不锈钢板","冷轧钢板","铝合金型材"]:
            self.assertEqual(draft.draft("",dict(fields,spec="进口"+material))["productionDecision"]["inputHeadings"],[])
        for unrelated in ["没有在海南钻孔","如果在海南钻孔呢？","此前在河北焊接"]:
            self.assertEqual(draft.draft("",dict(fields,spec=unrelated))["productionDecision"]["processSignal"],"unspecified")

    def test_other_products_and_exclusive_operations(self):
        scenario="我们在河北做钢结构，将进口成品钢梁运到海南，仅换包装和贴标签，再销往内地，能不能免关税？"
        result=draft.draft("",draft.public_input({"scenario":scenario}))
        self.assertEqual((result["subject"]["product"],result["tradeIntent"]["flow"]),("钢梁","mainland"))
        self.assertEqual(result["productionDecision"]["processSignal"],"minor-only")
        self.assertEqual(next(a["suggestedValue"] for a in result["assessments"] if a["path"]=="checks.process"),"no")
        for wording in ["在海南不只是简单切割，还要焊接","在海南只做简单切割，还要焊接","如果只做简单切割呢？","别的企业只做简单切割","在上海只做简单切割，然后在海南焊接"]:
            self.assertFalse(draft.draft_evidence.minor_only_claim(wording),wording)
        self.assertTrue(draft.draft_evidence.minor_only_claim("在海南仅做简单切割和简单研磨。"))
        coffee="我们从国外进口咖啡生豆，在海南烘焙、研磨后加工成咖啡粉，销售到内地，能否免关税？"
        fields=draft.public_input({"scenario":coffee})
        result=draft.draft("",fields)
        report=result["productionDecision"]
        self.assertEqual((report["product"],result["tradeIntent"]["flow"],report["processSignal"]),("咖啡粉","mainland","described"))
        self.assertIn("烘焙、研磨",report["processQuote"])
        self.assertFalse(report["industryExample"])
        queries=draft.research_topics({},fields,result["subject"])
        self.assertTrue(any(topic=="process" and "咖啡粉" in query for topic,query in queries))
        self.assertTrue(any(topic=="classification" and "咖啡生豆" in query for topic,query in queries))

    def test_conditional_factory_same_sale_and_ambiguous_import(self):
        scenario="我是一家浙江温州做阀门的公司，经常要进口欧美的零件，组装阀门以后再内销，假如我去海南建厂，能享受关税减免么？能减免多少？"
        fields=draft.public_input({"scenario":scenario})
        result=draft.draft("",fields)
        nominal=draft.retrieval_subject(fields,{"company":"浙江温州做阀门的公司","destination":"温州"})
        self.assertEqual(result["subject"],nominal)
        self.assertEqual((nominal["product"],nominal["company"],nominal["destination"]),("阀门","",""))
        intent=result["tradeIntent"]
        self.assertEqual((intent["flow"],intent["basis"],intent["currentLocation"],intent["processQuote"]),("mainland","planned","浙江温州","组装阀门"))
        self.assertEqual(result["flows"][0]["value"],"mainland")
        self.assertEqual(result["flows"][0]["origin"],"inference")
        self.assertFalse(any(r["meaning"]=="origin" for r in result["originEvidence"]))
        self.assertEqual(result["materials"][0]["name"],"欧美的零件")
        codes=result["classificationCandidates"]
        dedicated=next(c for c in codes if c["code"]=="84819010")
        self.assertEqual((dedicated["role"],dedicated["goods"]),("import","欧美的零件"))
        self.assertIn("专用零件",dedicated["hypothesis"])
        self.assertTrue(dedicated["sourceIds"])
        self.assertFalse(any(c["role"]=="product" and c["code"]=="84819010" for c in codes))
        self.assertFalse(any(c["role"]=="import" and c["code"]=="84818040" for c in codes))
        self.assertIsNone(next(a for a in result["assessments"] if a["path"]=="checks.process")["suggestedValue"])
        draft.merge_model(result,{"flows":[{"name":"从海南直接出口"}],"processes":[{"name":"密封面抛光"}]},[])
        self.assertEqual(result["flows"][0]["value"],"mainland")
        self.assertEqual([step["name"] for step in result["processes"]],["组装阀门"])
        self.assertIn("密封面抛光",[step["name"] for step in result["processAlternatives"]])

    def test_factory_scenarios_respect_declines_transit_and_export(self):
        cases=[
            ("我们目前在青岛组装洗衣机以后再内销，打算去海南建厂。","洗衣机","mainland","planned"),
            ("我们组装水泵后内销，但不去海南建厂。","水泵","unknown","unclear"),
            ("假如我在海南设厂，组装水泵以后不内销，只出口。","水泵","export","planned"),
            ("在海南不加工只转运，然后销往内地。","","transit","stated"),
            ("我们考虑去海南建厂，再把水泵销往德国。","","export","planned"),
            ("在海南生产阀门，卖到北京。","阀门","mainland","stated"),
            ("组装阀门后内销，计划去海南建厂，海南产品只出口。","阀门","export","planned"),
            ("考虑去海南建厂，组装水泵后一半内销，一半出口。","","unknown","planned"),
        ]
        for s,product,direction,basis in cases:
            with self.subTest(scenario=s):
                fields=draft.public_input({"scenario":s});subject=draft.retrieval_subject(fields,{})
                intent=draft.trade_intent(fields,subject)
                self.assertEqual((intent["flow"],intent["basis"]),(direction,basis))
                if product:self.assertEqual(subject["product"],product)

    def test_sale_destination_matches_named_place_only_when_settled(self):
        def flow(place):
            fields=draft.public_input({"scenario":"在海南生产阀门，卖到"+place+"。"})
            return draft.trade_intent(fields,draft.retrieval_subject(fields,{}))["flow"]
        for city in ("长沙","青岛","济南","西安","郑州","沈阳","大连","昆明","南宁","合肥","南昌","贵阳","太原","哈尔滨","长春","石家庄","福州","中国内地"):
            with self.subTest(place=city):self.assertEqual(flow(city),"mainland")
        self.assertEqual(flow("广州和深圳"),"mainland")
        # A second destination, an unknown one or an open decision leaves the route to the person.
        for place in ("广州、三亚","广州和香港","广州还不确定","北京、迪拜","上海/新加坡","深圳以外","长沙还没确定","上海待定"):
            with self.subTest(place=place):self.assertEqual(flow(place),"unknown")

    def test_mainland_place_list_matches_the_browser(self):
        script=(Path(draft.__file__).with_name("voyage-insight.js")).read_text(encoding="utf-8")
        browser=re.search(r"const mainlandPlaces='([^']+)'",script)[1].split("|")
        self.assertEqual(sorted(set(browser)),sorted(set(draft.MAINLAND_PLACES.split("|"))))

    def test_generic_imports_do_not_receive_random_or_shared_parts_codes(self):
        for items in ["进口美国的零件，进口德国的零件","进口执行机构，进口密封圈","进口零件"]:
            fields=draft.public_input({"product":"阀门","scenario":items+"，组装阀门后内销，打算去海南建厂。"})
            r=draft.draft("",fields)
            matches=[c for c in r["classificationCandidates"] if c["code"]=="84819010"]
            if items=="进口零件":self.assertEqual([c["goods"] for c in matches],["零件"])
            else:self.assertEqual(matches,[])
            self.assertFalse(any(c["code"]=="61179000" for c in r["classificationCandidates"]))

    def test_identify_output_from_process_and_delivery(self):
        cases = [
            ("我们是温州阀门厂，计划进口阀门零件，在海南组装并试压之后销往内地。", "阀门", "内地"),
            ("进口通用零件，在海南组装并试压之后销往内地。", "", "内地"),
            ("参照正大兴隆咖啡公开案例，目前在海南烘焙哥伦比亚咖啡生豆，拼配成熟豆销往北京，希望比较这批货申请享惠前后的成本。", "熟豆", "北京"),
            ("进口无纺布，在海南加工布料，再裁切成过滤片发往武汉。", "过滤片", "武汉"),
            ("核算烘焙成本，再将货物运往北京。", "", "北京"),
            ("只想知道在海南加工成本和运费，暂未确定产品。", "", ""),
            ("进口咖啡生豆到海南，交付地点是海口。", "", ""),
        ]
        for scenario, product, destination in cases:
            with self.subTest(scenario=scenario):
                subject = draft.retrieval_subject(draft.public_input({"scenario": scenario}), {})
                self.assertEqual((subject["product"], subject["destination"]), (product, destination))

    def test_one_sentence_without_network_keeps_user_evidence(self):
        fields=draft.public_input({"scenario":"我是椰树集团的人，进口椰子到海南加工椰子汁，再内销到内地"})
        result=draft.draft("",fields)
        self.assertEqual(result["mode"],"offline")
        self.assertEqual(result["subject"],{"company":"椰树集团","product":"椰子汁","spec":"","destination":"内地"})
        self.assertEqual(draft.retrieval_subject(fields,{"company":"我是椰树集团","product":"椰子","destination":"海南"}),result["subject"])
        self.assertEqual((result["materials"][0]["name"],result["materials"][0]["kind"],result["materials"][0]["quote"]),("椰子","import","进口椰子"))
        self.assertEqual(result["flows"][0]["name"],"海南 → 内地")
        self.assertTrue(any("椰汁饮料" in row["name"] and row["sourceIds"] for row in result["companyCandidates"]))
        self.assertFalse(result["trace"]["queries"]);self.assertTrue(all(x is None for x in result["scenarioFields"].values()))

    def test_public_actual_company_and_inferred_materials_are_distinct(self):
        company="青岭样本泵业股份有限公司";product="海水循环泵";quote=company+"的海水循环泵生产项目获批。"
        alias="青岭样本";fields=draft.public_input({"company":alias,"product":product,"scenario":"进口不锈钢到海南加工海水循环泵，再内销到内地","sale":"PRIVATE","bom":"PRIVATE"})
        webpage={"url":"https://www.hainan.gov.cn/fixture","title":"产业项目公示","content":quote*8}
        false_url={"url":"https://www.some-financial-news.com/entry","title":"公司介绍","content":quote*6}
        sibling="青岭样本包装有限公司";sibling_quote=sibling+"负责纸箱印刷。"
        webpage["content"]+=sibling_quote*5
        generated={"companyCandidates":[{"name":company,"page":1,"quote":quote},{"name":sibling,"page":1,"quote":sibling_quote},{"name":"不存在的样本有限公司","page":1,"quote":"伪造"}],
                   "materials":[{"name":"叶轮","reason":"对照水力部件领料单","quote":"并不存在的引用","page":1,"kind":"import"}],
                   "processes":[{"name":"机械加工","reason":"对照车间流转卡","page":1,"quote":"网页没有这句"}],
                   "conditions":[{"name":"税率8%"}],"questions":["过流部件是否自行加工？"]}
        with patch.object(research,"ask_json",side_effect=[{"legalSearch":company},generated]) as model,patch.object(research,"search",return_value=[webpage,false_url]),patch.object(research,"fetch",return_value=webpage["content"]):
            out=draft.draft("test",fields)
        self.assertEqual(out["mode"],"live")
        self.assertEqual([r["name"] for r in out["companyCandidates"]],[company])
        self.assertEqual([(r["name"],r["kind"]) for r in out["materials"]],[("不锈钢","import"),("叶轮","")])
        self.assertFalse(out["materials"][1]["sourceIds"]);self.assertFalse(out["processes"][0]["sourceIds"])
        self.assertTrue(all(src["url"]==webpage["url"] for src in out["sources"] if src["id"].startswith("W")))
        sent=json.dumps([arg.args[2] for arg in model.call_args_list],ensure_ascii=False)
        self.assertNotIn("PRIVATE",sent);self.assertNotIn("税率8%",str(out))

    def test_enterprise_website_requires_ownership_and_distinct_label(self):
        subject={"company":"青岭泵业","product":"泵","spec":"","destination":""}
        text=("青岭泵业股份有限公司的泵组系列，详情参见产品规格页。"*6)+" 版权所有 青岭泵业股份有限公司"
        hits=[{"url":"https://qingling-fixture.com/products","title":"产品","content":text},
              {"url":"https://other-site.com/report","title":"资讯","content":text.split(" 版权所有")[0]},
              {"url":"http://127.0.0.1:8000/x","title":"非公网页","content":text}]
        with patch.object(research,"search",return_value=hits),patch.object(research,"fetch",side_effect=lambda k,u:next(x["content"] for x in hits if x["url"]==u)):
            pages=draft.get_pages("test",["泵"],subject)
        self.assertEqual(len(pages),1)
        result=draft.base_draft({"scenario":""},subject)
        sid=draft.cite(result,pages[0],"青岭泵业股份有限公司")
        self.assertEqual(result["sources"][0]["id"],sid);self.assertIn("企业网站自述",result["sources"][0]["level"])
        self.assertFalse(draft.exact_quote(pages[0],"伪造政府结论"))

    def test_search_index_never_becomes_current_source_or_renews_evidence(self):
        fields=draft.public_input({"company":"青岭泵业","product":"离心泵"})
        indexed="青岭泵业有限公司披露，离心泵生产项目拟建，未开工。"
        hit={"url":"https://www.hainan.gov.cn/old-index","title":"产业项目","content":indexed*12}
        updated="本期公开信息包括园区供水工程建设安排及具体工作要求。"*12
        with patch.object(research,"search",return_value=[hit]),patch.object(research,"fetch",return_value=updated) as get:
            pages=draft.get_pages("fixture",["项目"],draft.retrieval_subject(fields,{}))
        get.assert_called_once_with("fixture",hit["url"])
        self.assertEqual(len(pages),1);self.assertEqual(pages[0]["transport"],"provider-fetch")
        self.assertFalse(draft.exact_quote(pages[0],indexed))
        with patch.object(research,"search",return_value=[hit]),patch.object(research,"fetch",return_value=""),patch.object(research,"ask_json",return_value={}):
            result=draft.draft("fixture",fields)
            self.assertFalse(result["companyCandidates"]);self.assertEqual(result["trace"]["bodiesRead"],0)
            self.assertEqual(result["trace"]["searchLeads"][0]["transport"],"search-index")
            inquiry=research.investigate("fixture",{"subject":"company","company":"青岭泵业有限公司","question":"项目情况"},{"sources":[]})
            self.assertEqual(inquiry["trace"]["citations"],0);self.assertEqual(inquiry["sources"][0]["transport"],"search-index")

    def test_only_batch_processes_and_at_most_three_new_material_groups(self):
        fields=draft.public_input({"product":"阀体","scenario":"进口铸钢到海南加工阀体"})
        result=draft.base_draft(fields,draft.retrieval_subject(fields,{}))
        response={"processes":[{"name":name} for name in ("生产线技术改造与设备引进","工艺研发","品牌营销","车削","热处理")],
                  "materials":[{"name":"铸钢（铸坯/棒坯）","baseMaterial":"铸钢"},{"name":"轴套或衬套"},
                               {"name":"O形圈/密封垫"},{"name":"紧固件"},{"name":"涂料"}]}
        draft.merge_model(result,response,[])
        self.assertEqual([r["name"] for r in result["processes"]],["车削","热处理"])
        self.assertEqual([r["name"] for r in result["materials"]],["铸钢","轴套或衬套","O形圈/密封垫","紧固件"])
        self.assertEqual(result["materials"][0]["kind"],"import")
        self.assertEqual(result["materials"][0]["formOptions"],["铸钢（铸坯/棒坯）"])
        for item in result["materials"][1:3]:
            self.assertEqual(item["selection"],"review");self.assertIn("不能据此",item["reason"])

    def test_no_source_or_provider_error_preserves_editable_result(self):
        docs=draft.public_input({"product":"海水离心泵","company":"无此记录样本有限公司","destination":"内地","ignore":"private"})
        with patch.object(research,"ask_json",side_effect=[{},{"materials":[{"name":"泵轴","reason":"核对装配领料"}]}]),patch.object(research,"search",return_value=[]):
            out=draft.draft("test",docs)
        self.assertEqual(out["mode"],"partial");self.assertFalse(out["companyCandidates"]);self.assertEqual(out["materials"][0]["name"],"泵轴")
        with patch.object(research,"ask_json",side_effect=research.ResearchUnavailable("暂不可用")):
            fallback=draft.draft("test",docs)
        self.assertEqual(fallback["mode"],"offline");self.assertTrue(fallback["questions"]);self.assertEqual(fallback["subject"]["product"],"海水离心泵")
        for body in ({},{"scenario":"合同号：AB135555"},{"scenario":"本单采购价是8400元"},{"company":{}},{"product":"x"*110}):
            with self.assertRaises(ValueError):draft.public_input(body)

    def test_http_anonymous_draft_and_upstream_failure(self):
        harness=test_backend.WorkbenchBackendTest();harness.setUp();self.addCleanup(harness.doCleanups)
        svc,call=harness.http()
        with patch.object(svc.store,"admit",side_effect=AssertionError("no trial quota")),patch.object(research,"ask_json",side_effect=research.ResearchUnavailable("provider failure")):
            for i in range(5):
                code,_,raw=call("api/draft",{"product":"阀门"})
                self.assertEqual(code,200);self.assertEqual(json.loads(raw)["mode"],"offline")
        self.assertEqual(call("api/draft",{"scenario":"合同号：ABC12345"})[0],400)
        self.assertEqual(call("draft_service.py")[0],404)
        self.assertEqual(call("api/draft",{"product":"阀门"},{"Origin":"https://example.org"})[0],403)

    def test_unusable_story_cannot_start_research_or_policy_review(self):
        harness=test_backend.WorkbenchBackendTest();harness.setUp();self.addCleanup(harness.doCleanups)
        _,call=harness.http()
        cases=("11231","１２３４５","。。。","asdfghjkl","aaaaaaaa","哈哈哈哈","测试测试",
               "今天海南天气怎么样","怎么做红烧肉","想进口什么","进口12345",
               "我想进口……在海南……再卖到……","进口货物，加工后卖到内地","进口asdfghjkl",
               "在海南进口天气预报","DN50","HS 84819010","我想进口税号84819010",
               "帮我进口一些货物，我想销售到内地","帮我查进口关税政策","我想知道要交多少进口税",
               "没想好要在海南做什么","从德国进口，在海南加工，最后销往广东",
               "我要买机票去海南看海","我是学生，想在海南做作业","")
        with patch.object(draft,"draft",side_effect=AssertionError("Invalid input triggered research")) as start:
            for path in ("api/draft","api/policies/production-decision"):
                for story in cases:
                    with self.subTest(path=path,story=story):
                        status,_,body=call(path,{"scenario":story,"destination":"中国内地"})
                        self.assertEqual(status,400)
                        self.assertIn("货",json.loads(body)["error"])
        start.assert_not_called()

    def test_public_research_keeps_named_entities_and_genuine_business_descriptions(self):
        for payload in ({"product":"泵"},{"company":"3M"},{"product":"PEEK"},
                        {"spec":"进口料件：钛坯"},{"scenario":"进口钒，在海南加工后销往广东"},
                        {"scenario":"We import Ti billets for machining in Hainan."},
                        {"scenario":"进口316L阀体，在海南组装成球阀销往内地"},
                        {"scenario":"转运仓储，不加工，发往东南亚"}):
            with self.subTest(payload=payload):
                parsed=draft.public_input(payload)
                for key,value in payload.items():self.assertEqual(parsed[key],value)
        # A legacy draft may have a stale opening line and a subsequently supplied product.
        self.assertEqual(draft.public_input({"scenario":"11231","product":"电动泵"})["scenario"],"")


if __name__=="__main__":unittest.main()
