import json
import unittest
from unittest.mock import MagicMock, patch
from uuid import uuid4

import evolution_service as service


class CatalogueReviewTests(unittest.TestCase):
    def setUp(self):
        self.src = {'id':'tariff','title':'年度税则','rows':206,'edition':'2026','digest':'a'*64,
                    'url':'https://gss.mof.gov.cn/file.pdf','status':'verified'}
        self.candidate = service._candidate(self.src, {'missing':17,'example':'01010000'})
        self.snap = {'candidates':[self.candidate], 'catalogFingerprint':'b'*64}
        self.run = {'guidance':json.dumps({'candidateId':self.candidate['id'],'actionId':'source-check'}),
                    'runId':str(uuid4()),'usedTools':[service.TOOL],'toolNames':[service.TOOL],
                    'runtimeVersion':service.harness_runtime.VERSION}

    def test_facts_and_published_edition_come_from_catalogue(self):
        with patch.object(service.harness_runtime, 'run_catalog_review', return_value=self.run) as run:
            review = service._assess('test', self.snap, 'tariff')
        self.assertIn('17',review['evidence'])
        self.assertEqual(review['digest'],self.src['digest'])
        self.assertEqual(review['edition'],'2026')
        self.assertFalse(review['stored'])
        self.assertEqual(review['receipt']['id'],self.run['runId'])
        self.assertEqual(review['nextStep'],self.candidate['actions'][0]['text'])
        self.assertNotIn('test',str(run.call_args.args[1]))

    def test_harness_output_must_be_an_admitted_action_and_executed_tool(self):
        for override in ({'guidance':'{"candidateId":"tariff-coverage","actionId":"publish-rate"}'},
                         {'guidance':'{"candidateId":"tariff-coverage","actionId":"source-check","tax":"0"}'},
                         {'runId':'missing'}, {'usedTools':[]}, {'runtimeVersion':'other'}):
            with self.subTest(override=override):
                with patch.object(service.harness_runtime,'run_catalog_review',return_value={**self.run,**override}):
                    with self.assertRaises(service.harness_runtime.HarnessUnavailable):
                        service._assess('test', self.snap, 'tariff')

    def test_no_source_or_no_valid_digest(self):
        self.assertIsNone(service._candidate({**self.src,'digest':'none'}, {}))
        with patch.object(service.harness_runtime,'run_catalog_review') as run:
            with self.assertRaises(ValueError):
                service._assess('test',self.snap,'licence-export')
            run.assert_not_called()

    def test_official_site_validation(self):
        for url in ('https://gss.mof.gov.cn.evil.example/x','https://visitor@gss.mof.gov.cn/x',
                    'http://gss.mof.gov.cn/','file:///private'):
            self.assertIsNone(service._official(url))
        self.assertEqual(service._official(self.src['url']),self.src['url'])

    def test_data_coverage_survives_failure(self):
        for state in ('changed','failed','pinned','snapshot'):
            candidate = service._candidate({**self.src,'status':state}, {'missing':17,'example':'01010000'})
            self.assertEqual(candidate['digest'],self.src['digest'])
            self.assertEqual(candidate['priority'],0)
            self.assertEqual(candidate['id'],'tariff-'+state)

    def test_preview_rejects_other_inputs_and_exposes_stale_result(self):
        with patch.object(service,'status') as read:
            for body in (None,[],{'sourceId':None},{'sourceId':'unknown'},{'sourceId':{}},{'entry':'custom'}):
                with self.assertRaises(ValueError):
                    service.preview('test',body)
            read.assert_not_called()
        with patch.object(service, 'status', side_effect=[self.snap,{**self.snap,'catalogFingerprint':'c'*64}]), \
                patch.object(service.harness_runtime, 'run_catalog_review',return_value=self.run), \
                patch.object(service.trade_store, 'database') as db:
            result = service.preview('test',{'sourceId':'tariff'})
            self.assertFalse(result['review']['current'])
            self.assertFalse(result['review']['stored'])
            db.assert_not_called()

    def test_cached_write_skips_model(self):
        db = MagicMock()
        cur = db.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
        cur.fetchone.side_effect = [{'acquired':True},{'name':service.TABLE}]
        with patch.object(service.trade_store,'database',db), patch.object(service,'_snapshot',return_value=self.snap), \
                patch.object(service,'_saved',return_value=[{'receipt':{'id':'previous'}}]), \
                patch.object(service,'_assess') as model:
            self.assertEqual(service.write_review('')['action'],'unchanged')
            db.assert_called_once_with('write')
            model.assert_not_called()
            self.assertFalse(any('INSERT' in str(call) for call in cur.execute.call_args_list))

    def test_never_store_failed_or_outdated_review(self):
        for failure in ('timeout','stale'):
            with self.subTest(failure=failure):
                db = MagicMock()
                cur = db.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
                cur.fetchone.side_effect = [{'acquired':True},{'name':service.TABLE}]
                snapshots = [self.snap,{**self.snap,'catalogFingerprint':'changed'}]
                with patch.object(service.trade_store,'database',db), patch.object(service,'_snapshot',side_effect=snapshots), \
                        patch.object(service,'_saved',return_value=[]), patch.object(service,'_assess') as model:
                    if failure == 'timeout':
                        model.side_effect = service.harness_runtime.HarnessUnavailable('timeout')
                    with self.assertRaises((ValueError,service.harness_runtime.HarnessUnavailable)):
                        service.write_review('test')
                    self.assertFalse(any('INSERT' in str(call) for call in cur.execute.call_args_list))


if __name__ == '__main__':
    unittest.main()
