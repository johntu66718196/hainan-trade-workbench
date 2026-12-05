"""Public-device history and permissions, including a disposable PostgreSQL integration."""
import copy
import hashlib
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

import medical_registry as registry
import medical_store as store
import trade_store
from test_rate_evidence import isolated_database


def sample_doc(number, revision='1'):
    return {'url':registry.INDEX+f'202610/t202610{number:02d}_{8100000+number}.html',
            'title':f'测试用公告{number}', 'publishedAt':f'2026-10-{number:02d}',
            'sha256':hashlib.sha256(f'{number}/{revision}'.encode()).hexdigest(),
            'checkedAt':'2026-12-05T00:00:00+00:00'}


def case(approval_day=1,company='海南试验夹具有限公司',product='试验用护具',cert='琼械注准20260000001',
         cancellation=None, revision='1'):
    src = sample_doc(approval_day,revision)
    event = {'event':'registered','company':company,'product':product,'certificate':cert,'role':'注册人',
             'source':src,'rowNumber':1,'header':['序号','注册人名称','产品名称','注册证编号'],
             'cells':['1',company,product,cert]}
    changes, events = [],[event]
    if cancellation:
        owner,goods,number,day = cancellation
        change_src = sample_doc(day)
        changes.append(change_src)
        events.append({'event':'cancelled','company':owner,'product':goods,'certificate':number,
                       'role':'注销公告列名企业','excerpt':f'现注销{owner}{goods}医疗器械注册证，注册证编号：{number}。',
                       'source':change_src})
    return {'scope':registry.COVERAGE,'index':{'url':registry.INDEX,'articleCount':5,'sha256':'a'*64},
            'latestApproval':src,'reviewedChanges':changes,'unreadChanges':[],'events':events,'review':[],
            'coverage':{'state':'partial','usable':True,'windowComplete':True,'pageLimit':1,'changeLimit':3,'failedDocuments':[]}}


def read_status():
    with trade_store.database() as conn, conn.cursor(cursor_factory=trade_store.RealDictCursor) as cur:
        return store.status(cur)


class DeviceStoreTest(unittest.TestCase):
    def test_reject_incomplete_unmatched_or_unknown_source(self):
        for path, value in [(('coverage','windowComplete'),False),(('events',0,'certificate'),'琼械注准20260000154'),
                            (('events',0,'source','url'),'https://example.org/f.pdf')]:
            data = copy.deepcopy(case())
            target = data
            for part in path[:-1]:
                target = target[part]
            target[path[-1]] = value
            with self.assertRaises(ValueError):
                store.validate(data)
        with patch.object(trade_store,'database',side_effect=AssertionError('partial identity touched database')):
            self.assertEqual(store.lookup('海南试验','试验用护具')['status'],'no_exact_record')

    def test_worker_runs_both_independent_sources(self):
        spec = importlib.util.spec_from_file_location('device_worker_test',Path(__file__).parent/'ops'/'review-catalog-evolution.py')
        worker=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(worker)
        result = {'ok':True,'sync':{'ok':True},'review':{'ok':True}}
        with patch.object(worker,'review_trade',return_value=(0,result)):
            code,combined = worker.sync_and_review(None, medical_sync=lambda:{'ok':False,'action':'failed'})
            self.assertEqual(code,1)
            self.assertTrue(combined['review']['ok'])
            self.assertFalse(combined['medicalRegistry']['ok'])
        code, combined = worker.sync_and_review(lambda **kw: (_ for _ in ()).throw(OSError()),
                                                medical_sync=lambda:{'ok':True,'action':'published'})
        self.assertFalse(combined['ok'])
        self.assertTrue(combined['medicalRegistry']['ok'])

    @unittest.skipUnless(os.getenv('HAINAN_MEDICAL_TEST_PG_BIN'),'provide binaries for the disposable PostgreSQL')
    def test_isolated_history(self):
        company,goods,cert='海南试验夹具有限公司','试验用护具','琼械注准20260000001'
        next_firm='海南独立示例有限公司'
        release=lambda data:store.run(lambda:copy.deepcopy(data))
        with isolated_database(Path(os.environ['HAINAN_MEDICAL_TEST_PG_BIN'])):
            self.assertEqual(read_status()['status'],'never')
            self.assertEqual(store.lookup(company,goods)['status'],'unavailable')
            data=case()
            first=release(data)
            self.assertTrue(first['ok'],first)
            data['latestApproval']['checkedAt']='2026-12-06T01:00:00+00:00'
            self.assertEqual(release(data)['action'],'unchanged')
            self.assertEqual(read_status()['batches'],1)
            self.assertEqual(store.lookup(company, goods)['status'],'registration_published')
            self.assertEqual(store.lookup(next_firm,goods)['status'],'no_exact_record')
            self.assertEqual(store.lookup(company,goods[:-1])['status'],'no_exact_record')
            with patch.object(registry,'collect',side_effect=AssertionError('lookup must be offline')):
                self.assertEqual(len(store.lookup(company,goods)['records']),1)
            with trade_store.database() as conn, conn.cursor() as cur:
                cur.execute("SELECT has_table_privilege(current_user,'public.trade_medical_state','UPDATE')")
                self.assertFalse(cur.fetchone()[0])
            bad=copy.deepcopy(data)
            bad['events'][0]['cells'][1]=next_firm
            self.assertFalse(release(bad)['ok'])
            filtered=store.lookup(company,goods)
            self.assertEqual((filtered['activeDigest'], filtered['latestSyncStatus']),(first['activeDigest'],'failed'))
            data=case(2, next_firm, '试验护架', '琼械注准20260000002', cancellation=(company,goods,cert,3))
            self.assertTrue(release(data)['ok'])
            self.assertEqual(store.lookup(company,goods)['status'],'cancellation_published')
            later=case(7,next_firm,'额外测试护架','琼械注准20260000004')
            self.assertTrue(release(later)['ok'])
            self.assertEqual(store.lookup(company,goods)['status'],'cancellation_published')
            state=read_status()
            self.assertEqual((state['batches'],state['historicalCancellations'],state['cancellationCount']),(3,1,0))
            self.assertIsNotNone(state['lastFailedAt'])
            self.assertEqual(state['sourceCount'],1)
            self.assertEqual(state['coverage']['state'],'partial')
            conflict=case(8,next_firm,'另项护具',cert)
            self.assertTrue(release(conflict)['ok'])
            self.assertEqual(store.lookup(company,goods)['status'],'review_original')
            revised=case(7,next_firm,'更正后型号','琼械注准20260000005', revision='2')
            self.assertTrue(release(revised)['ok'])
            self.assertEqual(store.lookup(next_firm,'额外测试护架')['status'],'review_original')
            # Simulate a parser failure after a healthy write; the failed attempt keeps prior sources.
            partial=case(10)
            partial['coverage'].update(windowComplete=False,failedDocuments=[{'reason':'月报原件读取失败'}])
            self.assertFalse(release(partial)['ok'])
            self.assertEqual(read_status()['batches'],5)
            self.assertEqual(read_status()['status'],'failed')
            amend=case(11,next_firm,'独立新测样','琼械注准20260000009')
            with patch.object(trade_store,'execute_values',side_effect=RuntimeError('injected failure')):
                self.assertFalse(release(amend)['ok'])
            self.assertEqual(read_status()['batches'],5)
            self.assertEqual(store.lookup(next_firm,'独立新测样')['status'],'no_exact_record')


if __name__=='__main__':
    unittest.main()
