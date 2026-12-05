import gzip
import json
import unittest
from unittest.mock import patch

import tariff_annotations as review
import trade_assistant


class MarkedColumnsTests(unittest.TestCase):
    def setUp(self):
        self.pack = review.load()
        self.row = {'ref':'a'*32,'sourceId':'tariff','edition':'2026','code':'84819010','title':'阀门用',
                    'sourceDigest':self.pack['annual']['digest'],'page':1188,'url':self.pack['annual']['url'],
                    'detail':review.MISSING+' 实际申报另核原产地、协定、暂定税率及加征等措施。'}

    def test_all_checked_pairs_and_pages_match_both_published_indices(self):
        with gzip.open(review.ROOT/'official_catalog_index.json.gz','rt',encoding='utf8') as f:
            idx = json.load(f)
        with gzip.open(review.ROOT/'trade_sources/tariff-rates-2026.json.gz','rt',encoding='utf8') as f:
            primitive = json.load(f)['rates']
        self.assertEqual(self.pack['annual']['digest'],idx['tariff']['sha256'])
        self.assertEqual(self.pack['provisional']['digest'],idx['provisional']['sha256'])
        self.assertEqual(set(self.pack['rows']),set(review.REVIEWED))
        for code,row in self.pack['rows'].items():
            with self.subTest(code=code):
                self.assertNotIn(code,primitive)
                self.assertEqual(row['annualPage'],idx['goods'][code][0])
                self.assertEqual(idx['provisionalRows'][code],[[row['entry'],row['provisionalPage'],False,
                                 row['name'],row['mfn'],row['temporary']]])
                self.assertRegex(row['general'],'^'+review.NUMBER+'$')

    def test_three_columns_and_both_source_links(self):
        self.assertEqual(review.enrich(self.row,self.pack['provisional']['digest'])['rateCheck'],{
            'mfn':'8','general':'30','temporary':'4','name':'阀门用零件','annualPage':1188,
            'provisionalPage':24,'annualUrl':self.pack['annual']['url']+'#page=1188',
            'provisionalUrl':self.pack['provisional']['url']+'#page=24',
            'symbolPage':self.pack['annual']['url']+'#page=7'})
        entry = review.enrich(self.row,self.pack['provisional']['digest'])
        with patch.object(trade_assistant,'run_trade_record',return_value={
                'guidance':'原产地是什么？','usedTools':['get_trade_record'],'runId':'test','runtimeVersion':'test'}):
            reply = trade_assistant.explain('test',entry)
        self.assertIn('最惠国税率 8%、普通税率 30%，另列进口暂定税率 4%',reply['guidance'])
        self.assertIn('适用哪种税率',reply['guidance'])

    def test_unmatched_edition_page_scope_or_digest_cannot_borrow_rates(self):
        for field,value in (('sourceDigest','0'*64),('sourceId','provisional'),('page',1189),('edition','2027'),
                            ('code','84811000'),('code','02071200'),('detail','另有附注')):
            row = {**self.row,field:value}
            self.assertIs(review.enrich(row,self.pack['provisional']['digest']),row)
        self.assertIs(review.enrich(self.row,'c'*64),self.row)
        self.assertIs(review.enrich(self.row,None),self.row)


if __name__ == '__main__':
    unittest.main()
