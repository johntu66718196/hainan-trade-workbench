import unittest
from unittest.mock import patch

import draft_service
from test_quality_tool import PRODUCER, SAMPLED, PRODUCT, SOURCE, example, selected


def draft(company=PRODUCER, product=PRODUCT, story="在海南加工后卖到内地", data=None):
    fields=draft_service.public_input(dict(company=company,product=product,scenario=story))
    with patch("draft_quality.lookup",return_value=data if data is not None else selected(example())) as lookup:
        result=draft_service.draft(None,fields)
    return result,lookup


class OrderQualityTest(unittest.TestCase):
    def test_labelled_producer_and_sampled_retailer_have_distinct_roles(self):
        from quality_registry import derive_record
        row = example("conforming")
        cells = list(row["cells"])
        cells[3] = PRODUCER+"(标签标注)"
        data = selected(derive_record(row["header"], cells, row["tableCaption"], SOURCE))
        result, _ = draft(data=data)
        fact = result["publicFindings"][0]
        self.assertEqual(fact["role"], "产品标签标注的生产企业")
        self.assertIn("产品标签标注的生产企业为"+PRODUCER, fact["scope"])
        self.assertIn("被检主体为"+SAMPLED, fact["scope"])
        other, _ = draft(company=SAMPLED, data=data)
        self.assertFalse(any(f["kind"].startswith("quality_") for f in other["publicFindings"]))

    def test_different_specifications_are_not_merged_or_ranked_by_worst_result(self):
        from quality_registry import derive_record
        def item(model, number, result):
            row=example(result);cells=list(row["cells"])
            cells[0],cells[4],cells[5]=str(number),model,"-/-"
            return derive_record(row["header"],cells,row["tableCaption"],row["source"])
        data=selected(item("170",5,"nonconforming"),item("150",30,"conforming"))
        for spec,story,want,avoid in [
            ("150","在海南加工后内销。","第 30 行","不合格"),
            ("","在海南加工后内销，规格170。","第 5 行","第 30 行"),
            ("","在海南加工后内销，规格150或170。","请确认本批规格","已填规格"),
            ("160","在海南加工后内销。","没有对应原表行","据此判断已合格"),
            ("","在海南加工后内销，上一票规格150。","请确认本批规格","已填规格"),
        ]:
            with self.subTest(spec=spec,story=story),patch("draft_quality.lookup",return_value=data):
                fields=draft_service.public_input(dict(company=PRODUCER,product=PRODUCT,spec=spec,scenario=story))
                r=draft_service.draft(None,fields)
                msg=r["evidenceStatus"]["qualityMessage"]
                self.assertIn(want,msg);self.assertNotIn(avoid,msg);self.assertNotIn("-/-",msg)
                self.assertIn("生产日期或批号未列明",msg)

    def test_named_factory_needs_exact_sample_and_an_explicit_production_role(self):
        factory,other="白沙邦溪鑫隆木材加工厂","屯昌南吕阳栋木材加工厂"
        goods="混凝土模板用胶合板"
        def sample(name,product):
            if name in (factory,other) and product==goods:
                return {"status":"matched","records":[{"producer":name,"product":product}]}
            return {"status":"no_exact_record","records":[]}
        cases=[
            ("我们是"+factory+"，在海南加工成"+goods+"，卖到广州。",goods,factory),
            ("我们是海南例证经销有限公司，只负责采购，委托"+other+"生产。",goods,other),
            ("我们是"+factory+"，只负责采购，委托"+other+"生产。",goods,other),
            ("我们是"+factory+"，只负责销售，工厂还没确定。",goods,""),
            ("我们在考虑"+factory+"或"+other+"代工，工厂尚未确定。",goods,""),
            ("我们是"+factory+"，没有委托"+other+"生产，还在寻找代工厂。",goods,""),
            ("我们是"+factory+"，拟在海南加工。","同名产品附件",""),
            ("我们是海南美畅科技有限公司陵水海韵广场分公司，计划生产移动电源。","移动电源","海南美畅科技有限公司陵水海韵广场分公司"),
        ]
        with patch("draft_quality.lookup",side_effect=sample):
            for story,product,expected in cases:
                with self.subTest(story=story,product=product):
                    fields=draft_service.public_input(dict(scenario=story,product=product))
                    self.assertEqual(draft_service.retrieval_subject(fields,{})["company"],expected)

    def test_source_roles_and_failed_item_on_normal_order_without_changing_customs_or_online_trace(self):
        out,lookup=draft()
        lookup.assert_called_once_with(PRODUCER,PRODUCT)
        f=out["publicFindings"][0]
        self.assertEqual(f["kind"],"quality_nonconforming")
        self.assertIn(PRODUCER,f["scope"]);self.assertIn("被检主体为"+SAMPLED,f["scope"])
        self.assertIn("示例尺寸偏差",f["headline"]);self.assertIn("历史样品",f["scope"])
        source=next(s for s in out["sources"] if s["id"] in f["sourceIds"])
        self.assertEqual(source["url"],SOURCE["url"])
        self.assertEqual((out["trace"]["bodiesRead"],out["trace"]["liveCitations"]),(0,0))
        missing,_=draft(data={"status":"no_exact_record"})
        self.assertEqual(out["assessments"],missing["assessments"])
        self.assertEqual(out["productionDecision"],missing["productionDecision"])

    def test_no_cross_entity_or_product_even_if_source_lookup_returns_foreign_row(self):
        for company,product,story in ((SAMPLED,PRODUCT,"在海南加工后销售"),(PRODUCER,PRODUCT+"附件","生产后销往内地"),
               ("","示例金属支架","我们是"+SAMPLED+"，只负责销售，代工厂还没确定。")):
            result,lookup=draft(company,product,story)
            self.assertFalse(any(f.get("kind","").startswith("quality_") for f in result["publicFindings"]))
        lookup.assert_not_called()

    def test_not_stated_and_replaced_evidence_never_upgrade_to_pass(self):
        out,_=draft(data=selected(example("not_stated")))
        self.assertIn("未列明",out["publicFindings"][0]["headline"])
        out,_=draft(data={"status":"review_original","records":[example("conforming")],"reviewSources":[{"source":SOURCE}]})
        kinds=[f["kind"] for f in out["publicFindings"] if f.get("kind","").startswith("quality_")]
        self.assertEqual(kinds,["quality_review"])


if __name__=="__main__":unittest.main()
