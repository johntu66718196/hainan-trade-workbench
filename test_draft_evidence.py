import unittest

from draft_evidence import lookup


class SubjectEvidenceTests(unittest.TestCase):
    def test_food_and_industrial_aliases_find_their_own_public_records(self):
        for alias, product in (("椰树集团", "椰子汁"), ("春光食品", "椰子糖"), ("金盘科技", "干式变压器")):
            with self.subTest(alias=alias):
                matches = lookup(alias, product, "")
                self.assertEqual(len(matches), 2 if alias=="椰树集团" else 1)
                self.assertTrue(matches[0]["url"].startswith("https://"))
                self.assertEqual(matches[0]["scope"], "产品与主体线索")

    def test_price_and_regime_never_inferred_from_an_inspection(self):
        record = lookup("", "", "我是椰树集团的人，进口椰子到海南加工椰子汁")[0]
        self.assertEqual(record["name"], "椰树集团海南椰汁饮料有限公司")
        self.assertFalse({"sale", "rate", "registered", "amount", "receipt"} & record.keys())

    def test_similar_product_and_explicitly_different_entity_do_not_match(self):
        self.assertEqual(lookup("其他食品有限公司", "椰汁", "对比椰树集团"), [])
        self.assertEqual(lookup("椰树集团", "铝型材", ""), [])
        self.assertEqual(lookup("椰树集团", "椰子汁包装机", ""), [])
        self.assertEqual(lookup("", "椰汁", "不是椰树集团"), [])
        self.assertEqual(lookup("", "椰汁", "进口椰子到海南榨汁"), [])
