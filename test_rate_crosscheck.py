"""Structural negatives always run. Full official originals can be supplied for acceptance."""
import json
import gzip
import os
from pathlib import Path
from types import SimpleNamespace
import unittest

import rate_crosscheck as rates
import tariff_annotations


class FakePage:
    def __init__(self,number,words,edges=()):
        self.number=number
        self.words=words
        self.edges=edges
        self.rect=SimpleNamespace(height=842)
    def get_text(self,mode):return self.words
    def get_drawings(self):
        return [{'rect':SimpleNamespace(y0=v,width=510,height=0.7)} for v in self.edges]


def word(x,y,text,width=16):
    return (x,y,x+width,y+8,text)


class RateCrosscheckTests(unittest.TestCase):
    code='12345678'
    def test_digest_change_does_not_activate_even_empty_input(self):
        with self.assertRaisesRegex(ValueError,'摘要'):
            rates.calculate(b'partial original',b'other attachment',{})

    def test_annual_ex_between_pages_and_adjacent_values(self):
        headers=[word(65,70,'税则号列',32),word(223,70,'最惠国税率(%)',49),word(510,70,'普通税率(%)',49)]
        main=[word(62,100,'1234.5678'),word(236,100,'9∆6'),word(525,100,'40')]
        anchor=FakePage(0,headers+main)
        next_page=FakePage(1,headers+[word(62,95,'ex12345678'),word(521,95,'25'),
                                      word(62,115,'1234.5679'),word(236,115,'20∆10')])
        rows,ex=rates._annual_rows([anchor,next_page],{self.code:1})
        self.assertEqual(ex,{self.code})
        row=rows[self.code][0]
        good={'entry':7,'name':'合成样品','mfn':'9','temporary':'6','provisionalPage':2}
        self.assertIsNone(rates._as_verified(self.code,1,[row],[good],ex))
        self.assertEqual(rates._as_verified(self.code,1,[row],[good],set())['general'],'40')
        continuation=FakePage(1,headers+[word(103,90,'规格说明续行'),word(62,115,'1234.5679')])
        groups,_=rates._annual_rows([anchor,continuation],{self.code:1})
        self.assertTrue(groups[self.code][0].spans_pages)
        self.assertIsNone(rates._as_verified(self.code,1,groups[self.code],[good],set()))

    def test_scope_and_footnotes_cannot_be_promoted_into_numerical_rates(self):
        good={'entry':7,'name':'合成样品','mfn':'9','temporary':'6','provisionalPage':2}
        row=rates.AnnualRow(1,101,self.code,[('9△6',101)],[('40',101)])
        check=lambda r,extra:rates._as_verified(self.code,1,[r],extra,set())
        self.assertEqual(check(row,[good])['temporary'],'6')
        self.assertIsNone(check(row,[good,good]))
        self.assertIsNone(check(row,[{}]))
        self.assertIsNone(check(row,[dict(good,temporary='8')]))
        for bad,gen,y in [('9△①','40',101),('9△6','①',101),('9△6','40',110),('9元/kg','40',101)]:
            self.assertIsNone(check(rates.AnnualRow(1,101,self.code,[(bad,y)],[(gen,101)]),[good]))
        self.assertIsNone(check(rates.AnnualRow(1,101,self.code,[('9△6',101),('3',112)],[('40',101)]),[good]))
        self.assertIsNone(rates._as_verified(self.code,2,[row],[good],set()))

    def test_provisional_printed_cells_ex_scope_and_empty_adjacent_row(self):
        headers=[word(x,50,label,w) for x,label,w in [(45,'序号',25),(83,'EX[注2]',27),(123,'税则号列',49),
            (280,'商品名称[注3]',65),(440,'最惠国税率',55),(506,'暂定税率',46)]]
        row=[word(50,90,'7'),word(127,90,self.code,42),word(182,90,'合成样品',35),word(465,90,'9'),word(523,90,'6')]
        adjacent=[word(50,110,'8'),word(90,110,'ex'),word(127,110,'12345679',42),word(182,110,'另一商品',35),
                  word(465,110,'9'),word(523,110,'0')]
        def collect(words):return rates._provisional_rows([FakePage(1,headers+words,[80,106,130])])
        original=collect(row+adjacent)
        self.assertEqual(original[self.code][0],dict(entry=7,name='合成样品',mfn='9',temporary='6',provisionalPage=2))
        self.assertEqual(original['12345679'],[{}])
        self.assertEqual(collect([v for v in row if v[4]!='6']+adjacent)[self.code],[{}])
        self.assertEqual(collect(row+[word(522,98,'5')])[self.code],[{}])
        self.assertEqual(collect(row+[word(182,98,'仅适用特定用途',55)])[self.code],[{}])
        self.assertEqual(collect(row+[word(93,95,'ex')])[self.code],[{}])

    def test_full_official_edition(self):
        site=Path(__file__).resolve().parent
        archive=site.parent/'软件版本归档'
        annual=Path(os.environ.get('HAINAN_AUDIT_ANNUAL_PDF',archive/'V1.15-预研'/'2026年中华人民共和国进出口税则.pdf'))
        interim=Path(os.environ.get('HAINAN_AUDIT_PROVISIONAL_PDF',archive/'V1.6.2-验收'/'官方原件'/'2026年进口商品暂定税率表.pdf'))
        if not annual.is_file() or not interim.is_file():self.skipTest('可通过 HAINAN_AUDIT_*_PDF 提供两份完整官方 PDF')
        with gzip.open(site/'official_catalog_index.json.gz','rt',encoding='utf-8') as f:index=json.load(f)
        candidates={k:index['goods'][k][0] for k in index['provisionalRows']}
        result=rates.calculate(annual.read_bytes(),interim.read_bytes(),candidates)
        self.assertEqual(len(result),589)  # immutable 2026 fixture, not a threshold in the production code
        for k,record in tariff_annotations.load()['rows'].items():self.assertEqual(result[k],record)
        for k in ('48101900','84484990','97012900','49119990','49070090','40011000','19011010','03035990'):
            self.assertNotIn(k,result)
        for code,record in result.items():
            entry,pp,scoped,name,mfn,temp,=index['provisionalRows'][code][0]
            self.assertEqual(len(index['provisionalRows'][code]),1);self.assertFalse(scoped)
            self.assertEqual((record['entry'],record['provisionalPage'],record['name'],record['mfn'],record['temporary']),
                             (entry,pp,name,mfn,temp))
        for code,checked in {'04041000':('6','2','30',98,1,18),
                             '84136021':('10','6','40',1045,22,725),
                             '96190020':('4','2','80',1483,28,932)}.items():
            self.assertEqual(tuple(result[code][k] for k in ('mfn','temporary','general','annualPage','provisionalPage','entry')),checked)


if __name__=='__main__':unittest.main()

