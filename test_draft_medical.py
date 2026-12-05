import unittest
from unittest.mock import patch

import draft_medical
import draft_service
import research


FIRM='海南南湾示例医疗有限公司'
ITEM='示例脊柱矫形器'
SOURCE=dict(url='https://amr.hainan.gov.cn/himpa/xxgk/gsgg/ylqxgg/202611/t20261111_4000001.html',
            title='测试公告：批准注册产品',publishedAt='2026-11-11',checkedAt='2026-12-05T01:02:03+00:00',sha256='a'*64)
CERT='琼械注准20262190001'
EVENT=dict(company=FIRM, product=ITEM, certificate=CERT,event='registered',role='注册人',source=SOURCE,
           rowNumber=1,header=['注册人','产品名称','注册证编号'],cells=[FIRM,ITEM,CERT])


def payload(outcome='registration_published',items=None,**extra):
    return dict(status=outcome,records=[EVENT] if items is None else items,conflictingRecords=[],reviewSources=[],
                latestSyncStatus='ok',scope='本测试覆盖已收录最近月表及异动。')|extra


def fields(**changes):
    return draft_service.public_input(dict(company=FIRM,product=ITEM,scenario='在海南加工后卖往广州。')|changes)


class MedicalDraftTests(unittest.TestCase):
    def test_no_model_includes_source_pages_and_keeps_order_private(self):
        with patch('draft_medical.lookup',return_value=payload()) as get:
            result=draft_service.draft(None,fields())
        get.assert_called_once_with(FIRM,ITEM)
        f=result['publicFindings'][0]
        self.assertEqual((f['kind'],f['freshness'],f['recordNo']),('medical_registered','archived',CERT))
        s=next(s for s in result['sources'] if s['id']==f['sourceIds'][0])
        self.assertEqual((s['url'],s['checkedAt'],s['publishedAt']),(SOURCE['url'],SOURCE['checkedAt'],SOURCE['publishedAt']))
        self.assertIn('表中第 1 行',f['scope'])
        self.assertEqual(result['trace']['bodiesRead'],0)
        self.assertEqual(result['trace']['liveCitations'],0)
        self.assertEqual(result['evidenceStatus']['companyLiveItems'],0)
        self.assertIsNone(result['checkedAt'])
        self.assertEqual(result['mode'],'offline')
        self.assertIn('取证日期 2026-12-05',result['evidenceStatus']['companyMessage'])
        self.assertNotIn('目前有效',f['headline'])
        self.assertFalse(any(r['path']=='checks.filing' and r.get('suggestedValue')=='yes' for r in result['assessments']))

    def test_billing_failure_preserves_registration_and_explicit_research_boundary(self):
        with patch('draft_medical.lookup',return_value=payload()), patch('research.ask_json',
                side_effect=research.ResearchUnavailable('unavailable',402)):
            result=draft_service.draft('unused',fields())
        self.assertEqual(result['providerStatus'],'billing_unavailable')
        self.assertIn(CERT,result['evidenceStatus']['companyMessage'])
        self.assertIn('本次未能联网',result['evidenceStatus']['companyMessage'])
        self.assertNotIn('暂无可用于',result['evidenceStatus']['companyMessage'])
        self.assertEqual(result['evidenceStatus']['companyLiveItems'],0)

    def test_online_path_also_uses_read_only_archive_and_still_calls_research(self):
        with patch('draft_medical.lookup',return_value=payload()) as get, patch('research.ask_json',return_value={}), \
                patch('draft_service.get_pages',return_value=[]) as search, patch('draft_service.follow_public_leads'):
            result=draft_service.draft('unused',fields())
        get.assert_called_once_with(FIRM,ITEM)
        self.assertTrue(search.called)
        self.assertEqual(result['publicFindings'][0]['freshness'],'archived')
        self.assertEqual(result['trace']['liveCitations'],0)
        with patch('draft_medical.lookup',return_value=payload('no_exact_record',[])), patch('research.ask_json',return_value={}), \
                patch('draft_service.get_pages',return_value=[]) as search, patch('draft_service.follow_public_leads'):
            missing=draft_service.draft('unused',fields(product=ITEM+'配件'))
        self.assertTrue(search.called)
        self.assertFalse(any(r['kind'].startswith('medical_') for r in missing['publicFindings']))

    def test_cancellation_preserves_old_registration_and_never_reports_current_eligibility(self):
        withdraw={**EVENT,'event':'cancelled','role':'注销公告列名企业','source':dict(SOURCE,publishedAt='2026-11-25',
                  url=SOURCE['url'].replace('11_4000001','25_4000002')),'excerpt':'现注销'+FIRM+ITEM+CERT+'。'}
        del withdraw['cells'],withdraw['rowNumber']
        with patch('draft_medical.lookup',return_value=payload('cancellation_published',[EVENT,withdraw],latestSyncStatus='failed')):
            result=draft_service.draft(None,fields())
        fs=result['publicFindings']
        self.assertEqual([r['kind'] for r in fs[:2]],['medical_cancelled','medical_registered'])
        self.assertIn('最近一次更新未完成',fs[0]['scope'])
        self.assertIn('公布注销',result['evidenceStatus']['companyMessage'])
        self.assertNotIn('已获免税',result['evidenceStatus']['companyMessage'])

    def test_conflict_cites_originals_without_duplicating_other_companies_as_facts(self):
        other=dict(EVENT,company='海南另一个示例医疗有限公司',product='其他器械')
        review={'reason':'同证号的变更公告','certificates':[CERT],'source':dict(SOURCE,
                url=SOURCE['url'].replace('11_4000001','12_4000002'))}
        with patch('draft_medical.lookup',return_value=payload('review_original',conflictingRecords=[other],reviewSources=[review])):
            result=draft_service.draft(None,fields())
        fs=[f for f in result['publicFindings'] if f['kind'].startswith('medical_')]
        self.assertEqual(len(fs),2)
        self.assertTrue(all(f['kind']=='medical_review' and f['entity']==FIRM for f in fs))
        self.assertNotIn('公布注册',result['evidenceStatus']['companyMessage'])
        self.assertNotIn(other['company'],str(fs))

    def test_wrong_company_product_source_and_anonymous_customers(self):
        bad=[dict(EVENT,company=FIRM+'分公司'),dict(EVENT,product=ITEM+'（儿童型）'),
             dict(EVENT,source=dict(SOURCE,url='https://example.com/a')),dict(EVENT,source=dict(SOURCE,checkedAt=''))]
        with patch('draft_medical.lookup',return_value=payload(items=bad)):
            result=draft_service.draft(None,fields())
        self.assertFalse(any(f['kind'].startswith('medical_') for f in result['publicFindings']))
        with patch('draft_medical.lookup') as get:
            draft_service.draft(None,fields(company=''))
        get.assert_not_called()

    def test_company_and_product_extracted_from_the_business_sentence(self):
        with patch('draft_medical.lookup',return_value=payload()) as get:
            result=draft_service.draft(None,fields(company='',product='',scenario=
                '我是'+FIRM+'，计划进口支撑件，在海南加工成'+ITEM+'，销往广州。'))
        get.assert_called_once_with(FIRM,ITEM)
        self.assertEqual(result['publicFindings'][0]['kind'],'medical_registered')

    def test_history_remains_visible_and_receipt_stats_do_not_increase(self):
        result={'subject':{'company':FIRM,'product':ITEM},'sources':[{'id':'custom','title':'海关业务','url':'https://www.customs.gov.cn/'}],
                'publicFindings':[dict(kind='past_benefit',entity=FIRM,headline='企业此前有公开的海关享惠业务',sourceIds=['custom'])],
                'evidenceStatus':{'companyLiveItems':1},'trace':{'liveCitations':1}}
        with patch('draft_medical.lookup',return_value=payload()):
            draft_medical.attach(result,result['subject'])
        self.assertEqual([f['kind'] for f in result['publicFindings']],['medical_registered','past_benefit'])
        self.assertIn('海关享惠业务',result['evidenceStatus']['companyMessage'])
        self.assertEqual(result['evidenceStatus']['companyLiveItems'],1)
        self.assertEqual(result['trace']['liveCitations'],1)


if __name__=='__main__':
    unittest.main()
