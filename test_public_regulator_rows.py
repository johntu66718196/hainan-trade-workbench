import unittest
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import company_evidence
import draft_guidance as guide
import draft_service as service
from draft_service import readable_body


class RegulatorRowsTests(unittest.TestCase):
    maker='海南青湾制造有限公司'
    peer='海南青湾贸易有限公司'
    product='一次性使用硅胶连接管'
    number='琼械注准20252140021'

    def collect(self,title,body,product=None,spec=''):
        result={'subject':{'company':self.maker,'product':product or self.product,'spec':spec},
                'companyCandidates':[],'sources':[],'checkedAt':'2026-12-05'}
        page={'official':True,'url':'https://fixture.gov.cn/list','title':title,'body':readable_body(body)}
        facts=guide.public_entity_records(result,[page])+guide.public_product_records(result,[page])
        return facts,result

    def test_medical_device_has_product_and_role_on_same_physical_row(self):
        title='批准注册境内第二类医疗器械产品公告'
        head=['序号','产品名称','注册人名称','受托生产企业','注册证编号']
        lines=[head,['1','一次性使用乳胶连接管',self.maker,self.peer,'琼械注准20252140020'],
                    ['2',self.product,self.peer,self.maker,self.number]]
        flat='\n\n'.join(head+['---|---|---|---|---']+sum(lines[1:],[]))
        html='<table>'+''.join('<tr>'+''.join('<td><p>'+v+'</p></td>' for v in row)+'</tr>' for row in lines)+'</table>'
        markdown='\n'.join('| '+' | '.join(row)+' |' for row in lines)
        for body in (html,flat,markdown):
            with self.subTest(body=body[:8]):
                facts,r=self.collect(title,body)
                self.assertEqual(len(facts),1)
                f=facts[0];self.assertEqual((f['kind'],f['role'],f['product'],f['recordNo']),
                    ('product_registration','受托生产企业',self.product,self.number))
                self.assertNotIn('为'+self.product+'的注册人',f['headline'])
                self.assertIn(self.number,r['sources'][0]['detail'])
                self.assertNotIn('琼械注准20252140020',r['sources'][0]['detail'])
        for body in [flat.replace(self.maker,self.peer),flat.replace(self.product,self.product+'套装'),
                     flat.replace(self.number,'等待发证')]:
            self.assertEqual(self.collect(title,body)[0],[])
        self.assertEqual(self.collect('拟批准注册医疗器械公示',flat)[0],[])

    def test_inspection_uses_column_roles_and_precise_model(self):
        header='| 序号 | 产品名称 (标称) | 规格型号 | 被检主体 | 生产企业(标称) |'
        body=header+'\n| 1 | 低压开关设备 | W-SY | '+self.maker+' | '+self.peer+' |\n| 2 | 低压开关设备 | SY | '+self.peer+' | '+self.maker+' |'
        facts,_=self.collect('生产领域产品质量监督抽查结果',body,'低压开关设备','型号 SY')
        self.assertEqual((facts[0]['role'],facts[0]['model']),('标称生产企业','SY'))
        facts,_=self.collect('生产领域产品质量监督抽查结果',body,'低压开关设备','型号 W-SY')
        self.assertEqual((facts[0]['role'],facts[0]['model']),('被检主体','W-SY'))
        facts,_=self.collect('生产领域产品质量监督抽查结果',body,'低压开关设备','型号 SYS2')
        self.assertIn('未证实本票所述型号 SYS2',facts[0]['scope'])
        self.assertEqual(self.collect('生产领域产品质量监督抽查结果',body,'低压开关')[0],[])

    def test_actual_cumulative_history_has_original_product_and_no_batch_assertion(self):
        phrase='是加工增值内销免关税政策获批试点企业，今年完成“试点”转“备案”，其主要产品一次性使用乳胶连接管主要原料来自境外，运用政策累计减免关税超30万元。'
        facts,r=self.collect('产业采访',self.maker+phrase)
        self.assertEqual([f['kind'] for f in facts],['past_benefit','past_admission'])
        self.assertEqual(facts[0]['product'],'一次性使用乳胶连接管')
        self.assertIn('累计',facts[0]['scope'])
        self.assertIn('本票',facts[0]['scope'])
        for paragraph in [self.maker+'引述'+self.peer+phrase,self.maker+'旗下子公司'+phrase,self.maker+'北京分公司'+phrase,
                          self.peer+'、'+self.maker+'等两家企业'+phrase,
                          self.maker+'预计'+phrase,self.maker+'介绍加工增值内销免关税政策，园区累计减免关税50万元。']:
            self.assertFalse(any(f['kind']=='past_benefit' for f in self.collect('新闻稿',paragraph)[0]))

    def test_ambiguous_lists_and_filing_negation_cannot_supply_order_evidence(self):
        page=dict(official=True,topics=['filing'],url='https://fixture.gov.cn/record',title='加工增值内销免关税备案企业名单')
        for description in ('拟申报加工增值免关税备案','申请加工增值备案，尚未获备案',
                            '未获备案，暂无法办理加工增值免税','的供应商完成加工增值备案'):
            self.assertIsNone(guide.filing_record([{**page,'body':self.maker+description+'。'}],[self.maker]))
        self.assertIsNotNone(guide.filing_record([{**page,'body':self.maker+'完成加工增值备案。'}],[self.maker]))
        for phrase in ('未完成加工增值备案','尚未通过加工增值备案','已完成加工增值备案辅导培训',
                       '完成加工增值备案申请材料的编制','仅完成加工增值备案预审'):
            self.assertIsNone(guide.filing_record([{**page,'title':'加工增值备案情况通报','body':self.maker+phrase}],[self.maker]))

    def test_requested_model_reopens_bounded_source_and_retains_other_model(self):
        subject=dict(company=self.maker,product='电气测量柜',spec='型号为 XY-2')
        url='https://example.gov.cn/current'
        def page(model):
            body='|序号|产品名称|规格型号|生产企业|\n|1|电气测量柜|'+model+'|'+self.maker+'|'
            return dict(official=True,title='产品质量监督抽查公告',url=url+'-'+model,
                        body=body,topics=['product_record'],transport='provider-fetch')
        match,other=page('XY-2'),page('W-XY-2')
        def result():
            return dict(subject=subject,sources=[],companyCandidates=[],materials=[],trace={'queries':[],'coverage':{}},checkedAt='2026-12-05')
        with tempfile.TemporaryDirectory() as folder:
            db=Path(folder)/'history.sqlite'
            sample=result()
            company_evidence.record_and_read(db,sample,(),())
            def put(i,name,product,model,superseded=0,expires='2099-01-01',transport='provider-fetch'):
                quote='\n'.join([product,model,name])
                with closing(sqlite3.connect(db)) as con, con:
                    con.execute('INSERT INTO company_public_facts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                        (str(i),name,company_evidence.normalized(name),product,'entity_product',match['url'],match['title'],
                         quote,'scope','source','2026-01-01',expires,superseded,transport))
            for i,(name,prd,model,state,expires,transport) in enumerate([
                    (self.peer,'电气测量柜','XY-2',0,'2099-01-01','provider-fetch'),
                    (self.maker,'电气测量柜套装','XY-2',0,'2099-01-01','provider-fetch'),
                    (self.maker,'电气测量柜','W-XY-2',0,'2099-01-01','provider-fetch'),
                    (self.maker,'电气测量柜','XY-2',1,'2099-01-01','provider-fetch'),
                    (self.maker,'电气测量柜','XY-2',0,'2020-01-01','provider-fetch'),
                    (self.maker,'电气测量柜','XY-2',0,'2099-01-01','search-index')]):
                put(i,name,prd,model,state,expires,transport)
            self.assertIsNone(company_evidence.model_source(db,self.maker,'电气测量柜','XY-2'))
            put(10,self.maker,'电气测量柜','XY-2')
            for original,can_reopen,search_count in [([other],True,0),([other],False,1),([match,other],False,0)]:
                work=result();docs=original[:];reads=original[:];queries=[]
                def get(key,terms,subject,leads,new_pages,coverage,known_sources=(),already_read=None):
                    if known_sources:
                        self.assertEqual(known_sources[0]['url'],match['url'])
                        if can_reopen:new_pages.append(match);return [match]
                    for topic,q in terms:
                        if topic=='product_record':
                            queries.append(q)
                            self.assertIn('"XY-2"',q);self.assertIn('"电气测量柜"',q);self.assertIn(self.maker,q)
                            new_pages.append(match);return [match]
                    return []
                with patch.object(service,'get_pages',side_effect=get):
                    service.follow_public_leads('key',work,docs,reads,[],db)
                self.assertEqual(len(queries),search_count)
                self.assertTrue(work['trace']['followup']['productRecordLocated'])
                facts=guide.public_entity_records(work,docs)
                self.assertEqual([(f['model'],f['modelMatch']) for f in facts],[('XY-2',True),('W-XY-2',False)])
                self.assertIn('本票',facts[0]['scope'])

    def test_city_processing_requires_clear_sales_direction(self):
        for text,dest,expected in [
                ('在海口加工成开关柜，卖到佛山','佛山','mainland'),
                ('在海南省文昌市组装开关柜，卖到广州','广州','mainland'),
                ('在海口加工成开关柜，不卖到广州','广州','unknown'),
                ('在海口加工成开关柜，卖到广州，部分卖到香港','香港','unknown'),
                ('在海口加工成开关柜，卖到广州或三亚','广州','unknown'),
                ('在海口加工成开关柜，卖到三亚','三亚','island'),
                ('海口客户在外省加工成开关柜，卖到佛山','佛山','unknown')]:
            with self.subTest(text=text):
                self.assertEqual(service.trade_intent({'scenario':text,'spec':''},{'destination':dest,'product':'开关柜'})['flow'],expected)


if __name__=='__main__':
    unittest.main()
