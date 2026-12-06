import unittest

import official_catalog
import trade_store


class FoodNames(unittest.TestCase):
    def test_official_headings_are_selected_by_product_and_process(self):
        examples = {
            '牛肉干': {'02102000', '16025090'},
            '风干牛肉': {'02102000', '16025090'},
            '熟制牛肉干': {'02102000', '16025090'},
            '烘烤牛肉干': {'16025090'},
            '牛肉罐头': {'16025010'},
            '冷冻去骨牛肉': {'02023000'},
            '冷藏带骨牛肉': {'02012000'},
            '生牛肉': {'02011000','02012000','02013000','02021000','02022000','02023000'},
            '烘焙咖啡豆': {'09012100', '09012200'},
            '苹果干': {'08133000'},
            '葡萄干': {'08062000'},
            '宠物牛肉干': set(),
            '牛肉口味小吃': set(),
            '牛肉干烘烤机': set(),
        }
        groups = official_catalog.search_catalog(list(examples))['goods']
        for group in groups:
            with self.subTest(name=group['term']):
                rows=group['candidates']
                self.assertEqual({r['code'] for r in rows},examples[group['term']])
                for row in rows:
                    self.assertEqual(row['matchType'],'candidate')
                    self.assertTrue(row['matchBasis'])
                    self.assertTrue(row['url'].endswith('#page='+str(row['page'])))

    def test_public_store_matches_active_sources_and_keeps_direction(self):
        try:
            catalog=trade_store.search('')['catalog']
        except trade_store.CatalogUnavailable as err:
            self.skipTest(str(err))
        annual=next((s for s in catalog['sources'] if s['id']=='tariff'),{})
        if annual.get('digest') != official_catalog.index()['tariff']['sha256']:
            self.skipTest('当前数据库使用另一版税则')
        expected={('02102000',43),('16025090',214)}
        for direction in ('all','import','export'):
            with self.subTest(direction=direction):
                rows=trade_store.search('牛肉干',direction)['items']
                self.assertEqual({(r['code'],r['page']) for r in rows},expected)
                for row in rows:
                    self.assertEqual((row['matchType'],row['sourceId']),('candidate','tariff'))
                    self.assertEqual(row['sourceDigest'],annual['digest'])
                    looked_up=trade_store.find_ref(row['ref'],direction)
                    self.assertEqual(looked_up['detail'],row['detail'])
                    if direction=='export':
                        self.assertNotIn('最惠国',row['detail'])
                        self.assertNotIn('rateCheck',row)
        raw=trade_store.search('冻牛肉','export')['items']
        for row in raw:
            if row['sourceId']=='licence-export':
                self.assertIn(row['code'][:8],{'02021000','02022000','02023000'})
                self.assertIsNone(trade_store.find_ref(row['ref'],'import'))


if __name__=='__main__':
    unittest.main()
