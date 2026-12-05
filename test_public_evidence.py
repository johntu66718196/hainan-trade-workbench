import unittest
from unittest.mock import patch

import research


class PublicEvidenceTests(unittest.TestCase):
    url = "https://www.customs.gov.cn/test/"

    def live(self, question, subjects, pages, *, direction="", topics=(), queries=(), scope_topic=""):
        hits = [{"url":url, "title":title, "content":"此处只是搜索摘要。"} for url, title, _ in pages]
        documents = {url:body for url, _, body in pages}
        with patch.object(research, "search", return_value=hits), \
             patch.object(research, "fetch", side_effect=lambda key,url:documents[url]), \
             patch.object(research, "ask_json", side_effect=AssertionError("evidence lookup called a model")):
            return research.collect_turn_evidence("test", question=question, subjects=subjects, queries=queries,
                                                  topics=topics, direction=direction, scope_topic=scope_topic, catalog={"sources":[]})

    def test_direction_product_original_text_and_deduplication(self):
        line = "本示例中办理沉香出口申报时，申请人应核对清单所列品名及实际货物。"
        other = "本示例中办理沉香进口申报时，申请人可按实际到货情况填写本栏。"
        equipment = "| 清洗 | 清洗机 | 2—5 | 10 | 13 | 1.22 |"
        pages = [(self.url+"title", "海南沉香出口指南", ("# 海南沉香出口申报\n"+equipment+"\n")*4),
                 (self.url+"import", "进口通知", other * 5),
                 (self.url+"export", "公开申报说明", line * 5),
                 (self.url+"export?utm_source=mobile#details", "重复说明", line * 5),
                 (self.url+"copy", "转载说明", line * 5)]
        result = self.live("海南出口沉香，从贸易到物流的全路径？", ["沉香"], pages, direction="export", topics=["物流"])
        self.assertEqual([(s["id"],s["url"],s["detail"]) for s in result["sources"]], [("E1",self.url+"export",line)])
        self.assertEqual(result["trace"]["citations"], 1)

    def test_comparison_requires_support_for_each_named_product(self):
        first = "本示例中蓝宝石的税号归类需要根据其具体状态阅读对应条目。"
        second = "本示例中人工关节的税号归类应核对成品结构和实际用途。"
        pages = [(self.url+"stone", "样本一", first * 5), (self.url+"medical", "样本二", second * 5)]
        result = self.live("比较蓝宝石与人工关节的商品归类", ["蓝宝石","人工关节"], pages)
        self.assertEqual([s["subject"] for s in result["sources"]], ["蓝宝石","人工关节"])
        result = self.live("比较蓝宝石与抗体制剂的商品归类", ["蓝宝石","抗体制剂"], pages)
        self.assertEqual([s["subject"] for s in result["sources"]], ["蓝宝石"])
        result = self.live("比较蓝宝石与人工关节的商品归类", ["蓝宝石","人工关节"],
                           [(self.url+"combined","分类说明",(first+second)*4)])
        self.assertEqual(len(result["sources"]), 1)
        self.assertIn(first, result["sources"][0]["detail"])
        self.assertIn(second, result["sources"][0]["detail"])

    def test_lack_of_evidence_and_generic_questions(self):
        example = "本示例中第五航权指满足特定条件的航空运输权利，适用时应核对相关协定。"
        pages = [(self.url+"air", "航空运输说明", example * 4)]
        result = self.live("第五航权是什么意思？", [], pages)
        self.assertEqual(result["sources"][0]["detail"], example)
        result = self.live("第五航权是什么意思？", ["第五航权"], pages, topics=["定义"])
        self.assertEqual(result["sources"][0]["detail"], example)
        result = self.live("天然乳胶的出口检疫流程？", ["天然乳胶"], pages, direction="export")
        self.assertEqual(result["sources"], [])

    def test_a_generic_facet_does_not_hide_a_missing_subject(self):
        wrong = "本示例里的阀体出口申报时，有关各方共同核对这批货的规格和数量。"
        result = self.live("明胶的出口申报流程？", [], [(self.url+"other","申报手册",wrong * 5)])
        self.assertEqual(result["sources"], [])

    def test_opposite_directions_for_two_goods_on_one_line(self):
        mixed = "进口咖啡生豆时可查本栏，出口印刷机的申报资料请参阅下一栏。"
        result = self.live("出口咖啡生豆怎么申报？", ["咖啡生豆"], [(self.url+"mixed","申报指南", mixed * 5)], direction="export")
        self.assertEqual(result["sources"], [])

    def test_mixed_direction_announcements_are_not_both_imposed_on_exports(self):
        mixed = "对进口和出口的其他要求请参阅各自条目，出口工业涂料为产地检验加口岸查验。"
        wrong = "请按照《进出口工业涂料检验说明》和《加强进口工业涂料检验的补充公告》准确、如实申报。"
        pages = [(self.url+"mixed","进出口说明",mixed * 4), (self.url+"wrong","进口公告",wrong * 4)]
        result = self.live("出口工业涂料怎么报关？", ["工业涂料"], pages, direction="export")
        self.assertEqual([s["detail"] for s in result["sources"]], ["出口工业涂料为产地检验加口岸查验。"])

    def test_legacy_lookup_does_not_attach_equipment_from_unrelated_official_tables(self):
        product = research.public_input({"product":"沉香","question":"沉香出口要走什么流程？"})
        row = "| 清洗 | 清洗机 | 2—5 | 10 | 13 | 1.22 |"
        plan = {"queries":["沉香出口"]}
        finding = {"findings":[{"source":1,"claim":"应当清洗","quote":row}]}
        hit = {"title":row, "url":self.url+"equipment"}
        with patch.object(research,"ask_json",side_effect=[plan,finding]), \
             patch.object(research,"search",return_value=[hit]),patch.object(research,"fetch",return_value=(row+"\n")*8):
            result = research.investigate("test",product,{"sources":[]})
        self.assertEqual(result["sources"], [])
        self.assertEqual(result["trace"]["citations"], 0)

    def test_no_link_from_search_snippets_unreadable_or_unofficial_pages(self):
        pages = [(self.url+"unavailable", "航空发动机出口流程", "404 Not Found " * 30),
                 ("https://example.com/notice", "出口流程", "航空发动机出口申报应核对本批申报资料。" * 8)]
        self.assertEqual(self.live("航空发动机出口怎么申报？", ["航空发动机"], pages, direction="export")["sources"], [])

    def test_retrieval_outage_is_distinct_from_a_successful_empty_search(self):
        args = {"question":"航空发动机出口怎么申报？", "subjects":["航空发动机"]}
        with patch.object(research,"search",side_effect=RuntimeError("network")), self.assertRaises(research.ResearchUnavailable):
            research.collect_turn_evidence("test", **args)
        with patch.object(research,"search",return_value=[]):
            result = research.collect_turn_evidence("test", **args)
        self.assertEqual(result["sources"], [])

    def test_draft_is_not_evidence_of_current_requirements(self):
        page = ("本示例中出口工业涂料应按本条核对包装，再提交指定资料办理申报。") * 5
        result = self.live("出口工业涂料如何申报？", ["工业涂料"], [(self.url+"draft","征求意见稿",page)])
        self.assertEqual(result["sources"], [])
        self.assertEqual(result["trace"]["bodiesRead"], 1)

    def test_offline_quotes_keep_review_status_and_separate_unread_sources(self):
        row = {"url":self.url+"safe", "title":"说明", "checkedAt":"2026-12-01", "digest":"a"*64,
               "level":"调查底稿", "detail":"本示例中咖啡生豆的检疫资料包含品名、批号及报检日期。"}
        catalog = {"sources":[row, {**row,"url":self.url+"stale","level":"原文已变化 · 待复核"},
                                   {**row,"url":self.url+"missing","digest":""}]}
        with patch.object(research, "search", side_effect=AssertionError("offline lookup called search")):
            result = research.collect_turn_evidence("", question="咖啡生豆的检疫资料有哪些？", subjects=["咖啡生豆"], catalog=catalog)
        self.assertEqual(len(result["sources"]), 1)
        self.assertEqual(result["sources"][0]["level"], "已收录的官方材料摘要 · 参考线索")
        self.assertEqual(result["sources"][0]["strength"], "context")
        self.assertEqual(result["trace"], {"queries":[], "bodiesRead":0, "citations":1})

    def test_primary_regulation_ranks_above_training_reports_and_reprinted_quotes(self):
        text = "第一条 本例适用于工业涂料的出口申报，经营者应核对本批产品名称和适用范围。"
        formal = "海关总署公告2099年第120号（用于试验的示例公告）"
        training = "市商务局组织开展培训，介绍了工业涂料出口申报和许可手续。"
        pages = [(self.url+"lecture", "进出口业务专题培训", (training+text)*3),
                 (self.url+"story", formal, (training+text)*3),
                 (self.url+"guide", "进出口业务介绍", text*5),
                 (self.url+"rule", formal, text*5)]
        result = self.live("工业涂料出口怎么申报？", ["工业涂料"], pages, direction="export")
        self.assertEqual((result["sources"][0]["url"],result["sources"][0]["strength"]), (self.url+"rule","binding"))
        for source in self.live("工业涂料出口怎么申报？", ["工业涂料"], pages[:-1], direction="export")["sources"]:
            self.assertEqual(source["strength"], "context")
            self.assertIn("参考线索",source["level"])

    def test_local_report_cannot_stand_in_for_another_provinces_procedure(self):
        text = "近日，当地组织开展了工业涂料出口申报培训，介绍相关机构分工和处置流程。" * 4
        pages = [("https://example.gd.gov.cn/report","某市出口业务培训",text)]
        for location in ("海南","江苏"):
            result = self.live(location+"出口工业涂料如何申报？", ["工业涂料"], pages, direction="export")
            self.assertEqual(result["sources"], [])
        local = self.live("广东出口工业涂料如何申报？", ["工业涂料"], pages, direction="export")
        self.assertEqual(local["sources"][0]["strength"], "context")

    def test_metadata_table_repeating_a_headline_is_not_a_body_citation(self):
        title = "本省工业涂料出口有了“全流程说明书”"
        body = (f"| **名称** | {title} |\n名称： | {title}\n" + "普通站点导航。" * 10) * 3
        result = self.live("出口工业涂料的全流程", ["工业涂料"], [(self.url+"metadata",title,body)], direction="export")
        self.assertEqual(result["sources"], [])

    def test_followup_inherits_region_but_an_explicit_change_wins(self):
        body = "本地手册介绍了工业涂料出口时涉及的随附单据和报关资料，可从窗口获取表格。" * 4
        hainan, guangdong = "https://example.hainan.gov.cn/report", "https://example.gd.gov.cn/report"
        pages = [(guangdong,"茂名办事手册",body), (hainan,"海南办事手册",body)]
        other_city = [("https://www.maoming.gov.cn/example","茂名市办事手册","本市企业可参考下列步骤。"+body)]
        scope = "海南出口工业涂料的单证准备"
        followup = self.live("那要准备哪些单证？", ["工业涂料"], pages+other_city, scope_topic=scope, queries=["工业涂料出口单证"])
        self.assertEqual([s["url"] for s in followup["sources"]], [hainan])
        self.assertIn("海南",followup["trace"]["queries"][0])
        changed = self.live("换成广东出口，单证怎么准备？", ["工业涂料"], pages, scope_topic=scope, queries=["海南工业涂料出口单证"])
        self.assertEqual([s["url"] for s in changed["sources"]], [guangdong])
        self.assertNotIn("海南",changed["trace"]["queries"][0])


if __name__ == "__main__":
    unittest.main()
