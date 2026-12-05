import copy
import hashlib
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

import quality_store as store
import trade_store
from test_rate_evidence import isolated_database


COMPANY='海南示例纤维板制造有限公司'
DEALER='海南示例木料销售有限公司'
ITEM='混凝土模板用胶合板'


def fixture(day=1, revision='1', company=COMPANY, model='M-12', rows=1, result='conforming'):
    when=f'2026-11-{day:02d}'
    source=dict(url=store.INDEX+f'202611/t202611{day:02d}_{8100000+day}.html',title=f'试验抽查公告 {day}',
                publishedAt=when,checkedAt=when+'T12:00:00+08:00',sha256=hashlib.sha256(revision.encode()).hexdigest())
    header=['序号','产品名称(标称)','规格型号','被检主体','生产企业(标称)','生产日期/批号(标称)']
    table='监督抽查不合格产品名单' if result=='nonconforming' else '监督抽查所检项目符合标准要求的产品名单'
    records=[dict(producer=company,sampledEntity=DEALER,product=ITEM,model=model,batch='样品批-01',rowNumber=i+1,
                  tableCaption=table,header=list(header),cells=[str(i+1),ITEM,model,DEALER,company,'样品批-01'],
                  result=result,failedItems='',source=source) for i in range(rows)]
    return dict(scope=store.SCOPE,index=dict(url=store.INDEX,sha256='e'*64,checkedAt=source['checkedAt'],articleCount=5),
                coverage=dict(state='partial',windowComplete=True,usable=True,failedDocuments=[],unreadCount=4,sourceLimit=1),
                records=records,sources=[source],review=[])


def status():
    with trade_store.database() as db,db.cursor(cursor_factory=trade_store.RealDictCursor) as cur:
        return store.status(cur)


class QualityStoreTests(unittest.TestCase):
    @unittest.skipUnless(os.getenv('HAINAN_QUALITY_TEST_PG_BIN'),'provide local PostgreSQL binaries')
    def test_saved_label_note_reparse_has_no_fake_visit_or_new_samples(self):
        firm='金塑(海南)环保科技有限公司(海口生产)'
        printed=firm+'（ 标签标注 ）'
        packet=fixture(company=printed)
        current=store.validate(packet)
        legacy=copy.deepcopy(current)
        for row in next(iter(legacy.values()))['records'].values():
            row['producer']=printed
        expected=store.hash_value({url:store.version(d) for url,d in current.items()})
        with isolated_database(Path(os.environ['HAINAN_QUALITY_TEST_PG_BIN'])):
            self.assertEqual(store.reparse_saved()['action'],'no-active-version')
            with patch.object(store,'validate',return_value=legacy):
                previous=store.run(lambda:packet)['activeDigest']
            for name in (firm,printed,firm+'(标签标注)'):
                record=store.lookup(name,ITEM)['records'][0]
                self.assertEqual(record['producer'],firm)
                self.assertIn(printed,record['cells'])
            for wrong in (firm.replace('(海口生产)',''),DEALER):
                self.assertEqual(store.lookup(wrong,ITEM)['status'],'no_exact_record')
            bad=copy.deepcopy(packet)
            bad['coverage']['windowComplete']=False
            self.assertFalse(store.run(lambda:bad)['ok'])
            old=status()
            def visits():
                with trade_store.database() as db,db.cursor() as cur:
                    cur.execute('SELECT * FROM trade_quality_visit ORDER BY url')
                    return cur.fetchall()
            cursor=visits()
            with patch('quality_registry.collect',side_effect=AssertionError('unexpected fetch')):
                self.assertEqual(store.reparse_saved('wrong')['action'],'version-changed')
                with patch.object(trade_store,'execute_values',side_effect=RuntimeError('interrupted')):
                    with self.assertRaises(RuntimeError):store.reparse_saved(previous)
                self.assertEqual(status()['activeDigest'],previous)
                actual=store.reparse_saved(previous)
                self.assertEqual((actual['activeDigest'],actual['action'],actual['reparsedSources'],actual['netRows'],actual['checkedSources']),
                                 (expected,'reparsed',1,0,0))
                self.assertEqual(store.reparse_saved(expected)['action'],'unchanged')
            final=status()
            self.assertEqual(visits(),cursor)
            for k in ('status','lastAttempt','lastSuccessfulAt','lastFailedAt','lastFailure','coverage','recordCount','sourceCount'):
                self.assertEqual(final[k],old[k],k)
            self.assertEqual(final['batches'],2)
            self.assertEqual(final['recentChanges'][0]['sources'][0]['change'],'reparsed')
            self.assertEqual(store.lookup(firm,ITEM)['status'],'matched')

    def test_failure_output_contains_only_public_source_and_safe_reason(self):
        hidden='postgresql://catalog:should_never_be_shown@private-host/catalog'
        failed=[{'url':store.INDEX,'title':'产品质量抽查栏目','reason':hidden,'reasonCode':'http_503','attempts':3},
                {'url':fixture()['sources'][0]['url'],'title':hidden,'reason':'密码 '+hidden,'reasonCode':hidden},
                {'url':'https://not-an-official-host.test/article','title':hidden,'reasonCode':'timeout'}]
        err=store.public_failure({'coverage':{'failedDocuments':failed}},ValueError(hidden),None)
        self.assertEqual(len(err['failedDocuments']),2)
        self.assertEqual(err['failedDocuments'][0]['reasonCode'],'http_503')
        self.assertIn('HTTP 503',err['error'])
        self.assertNotIn('should_never_be_shown',str(err))
        self.assertNotIn('private-host',str(store.public_failure({},RuntimeError(hidden),None)))

    @unittest.skipUnless(os.getenv('HAINAN_QUALITY_TEST_PG_BIN'),'provide local PostgreSQL binaries')
    def test_failed_first_window_repeats_then_rotation_resumes_after_success(self):
        first,later=fixture(1),fixture(2)
        old=fixture(3)['sources'][0]['url']
        bad,unattempted=(fixture(i)['sources'][0] for i in (4,5))
        partial=copy.deepcopy(first)
        partial['coverage'].update(windowComplete=False,failedDocuments=[
            dict(url=bad['url'],title=bad['title'],reasonCode='timeout',attempts=2),
            dict(url=unattempted['url'],title=unattempted['title'],reasonCode='deadline',attempts=0)])
        with isolated_database(Path(os.environ['HAINAN_QUALITY_TEST_PG_BIN'])):
            with trade_store.database('write') as db,db.cursor() as cur:
                cur.execute(store.DDL.replace(',failure_details jsonb',''))
                cur.execute(store.VISITS)
                cur.execute("INSERT INTO trade_quality_visit(url,last_attempt) VALUES(%s,now()-interval '1 day')",(old,))
            self.assertIsNone(status()['lastFailure'])  # reader may precede writer migration
            with patch('quality_registry.collect',side_effect=[partial,first,partial,later]) as fetch:
                failed=store.run()
                self.assertFalse(failed['ok'])
                self.assertTrue(failed['initialWindow'])
                self.assertEqual(fetch.call_args.kwargs['checked_urls'],())
                cold=status()
                self.assertEqual((cold['activeDigest'],cold['batches'],cold['recordCount']),(None,0,0))
                self.assertEqual(cold['lastFailure']['failedDocuments'],failed['failedDocuments'])
                self.assertIn(bad['title'],cold['lastError'])
                good=store.run()
                self.assertTrue(good['ok'])
                self.assertEqual(fetch.call_args.kwargs['checked_urls'],())
                self.assertEqual(status()['status'],'ok')
                self.assertEqual(status()['lastFailure']['failedDocuments'][0]['attempts'],2)
                failed_again=store.run()
                self.assertFalse(failed_again['initialWindow'])
                self.assertEqual(fetch.call_args.kwargs['checked_urls'],(first['sources'][0]['url'],))
                self.assertEqual((status()['activeDigest'],status()['recordCount']),(good['activeDigest'],1))
                self.assertTrue(store.run()['ok'])
                checked=fetch.call_args.kwargs['checked_urls']
                self.assertIn(bad['url'],checked)
                self.assertNotIn(unattempted['url'],checked)
                self.assertNotIn(old,checked)
            final=status()
            self.assertEqual((final['sourceCount'],final['recordCount'],final['batches']),(2,2,2))
            self.assertIsNotNone(final['lastFailedAt'])
            self.assertIsNone(final['lastError'])

    def test_validate_source_location_and_idempotent_digest(self):
        initial=fixture(rows=2)
        old=next(iter(store.validate(initial).values()))
        newer=copy.deepcopy(initial)
        newer['sources'][0]['checkedAt']='2026-12-05T23:05:03+08:00'
        self.assertEqual(store.version(old),store.version(next(iter(store.validate(newer).values()))))
        for mutation in (lambda s:s['sources'][0].update(url='https://other.example.org/a'),
                         lambda s:s['records'][0].update(producer=DEALER),
                         lambda s:s['records'][0].update(product='另一种板'),
                         lambda s:s['records'].append(s['records'][0]),
                         lambda s:s['coverage'].update(windowComplete=False)):
            value=copy.deepcopy(initial)
            mutation(value)
            with self.assertRaises(ValueError):
                store.validate(value)

    def test_review_independent_aggregates_exit_code(self):
        path=Path(__file__).parent/'ops'/'review-catalog-evolution.py'
        spec=importlib.util.spec_from_file_location('quality_worker',path)
        module=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        common={'ok':True,'sync':{'action':'already-running'}}
        with patch.object(module,'review_trade',return_value=(0,common.copy())):
            code,data=module.sync_and_review(None,medical_sync=lambda:(_ for _ in ()).throw(ValueError()),
                                            quality_sync=lambda:{'ok':True,'action':'published'})
            self.assertEqual(code,1)
            self.assertTrue(data['qualityInspection']['ok'])
            self.assertFalse(data['medicalRegistry']['ok'])
        with patch.object(module,'review_trade',side_effect=RuntimeError('unavailable')):
            code,data=module.sync_and_review(None,medical_sync=lambda:{'ok':True},quality_sync=lambda:{'ok':True})
            self.assertEqual(code,1)
            self.assertTrue(data['qualityInspection']['ok'])
        with patch.object(module,'review_trade',return_value=(0,common.copy())):
            code,data=module.sync_and_review(None,quality_sync=lambda:(_ for _ in ()).throw(OSError()))
            self.assertEqual(code,1)
            self.assertEqual(data['qualityInspection']['action'],'failed')

    @unittest.skipUnless(os.getenv('HAINAN_QUALITY_TEST_PG_BIN'),'provide local PostgreSQL binaries')
    def test_old_markup_is_searchable_and_canonical_versions_converge(self):
        from quality_registry import producer_name
        firm='海南示例木业（海口）有限公司'
        raw=firm+'（标称）'
        base=fixture(company=raw)
        current=store.validate(base)
        old=copy.deepcopy(current)
        doc=next(iter(old.values()))
        for row in doc['records'].values():
            row['producer']=raw
        other=fixture(2,company='海南另一示例有限公司')
        canonical={**current,**store.validate(other)}
        expected=store.hash_value({url:store.version(d) for url,d in canonical.items()})
        with isolated_database(Path(os.environ['HAINAN_QUALITY_TEST_PG_BIN'])):
            with patch.object(store,'validate',return_value=old):
                self.assertTrue(store.run(lambda:base)['ok'])
            for spelling in (firm,raw,firm+'(标称生产企业)'):
                result=store.lookup(spelling,ITEM)
                self.assertEqual(result['status'],'matched')
                self.assertEqual(result['records'][0]['producer'],firm)
                self.assertIn(raw,result['records'][0]['cells'])
            for wrong in (DEALER,firm.replace('（海口）',''),firm+'(销售)'):
                self.assertEqual(store.lookup(wrong,ITEM)['status'],'no_exact_record')
            updated=store.run(lambda:other)
            self.assertEqual((updated['addedSources'],updated['reparsedSources'],updated['checkedSources'],updated['netRows']),(1,1,1,1))
            self.assertEqual(updated['activeDigest'],expected)
            self.assertEqual(store.lookup(firm,ITEM)['status'],'matched')
            self.assertEqual(store.run(lambda:other)['action'],'unchanged')
            with trade_store.database() as db,db.cursor() as cur:
                cur.execute("SELECT count(*) FROM public.trade_quality_document WHERE url=%s",(base['sources'][0]['url'],))
                self.assertEqual(cur.fetchone()[0],2)
        self.assertEqual(producer_name(firm),firm)

    @unittest.skipUnless(os.getenv('HAINAN_QUALITY_TEST_PG_BIN'),'provide local PostgreSQL binaries')
    def test_pg_permissions_history_and_atomic_selection(self):
        with isolated_database(Path(os.environ['HAINAN_QUALITY_TEST_PG_BIN'])):
            self.assertEqual(status()['batches'],0)
            self.assertEqual(store.lookup(COMPANY,ITEM)['status'],'unavailable')
            release=lambda value:store.run(lambda:copy.deepcopy(value))
            first=fixture(rows=2)
            self.assertTrue(release(first)['ok'])
            original=status()['activeDigest']
            self.assertEqual(release(first)['action'],'unchanged')
            self.assertEqual(store.lookup(COMPANY,ITEM)['status'],'matched')
            self.assertEqual(len(store.lookup(COMPANY,ITEM)['records']),2)
            for company,product in [(DEALER,ITEM),(COMPANY,ITEM+'配件'),(COMPANY[:-4],ITEM)]:
                self.assertEqual(store.lookup(company,product)['status'],'no_exact_record')
            self.assertEqual(status()['batches'],1)
            broken=fixture(rows=1,revision='changed')
            self.assertFalse(release(broken)['ok'])
            retained=store.lookup(COMPANY,ITEM)
            self.assertEqual((len(retained['records']),retained['latestSyncStatus'],retained['activeDigest']),(2,'failed',original))
            later=fixture(2,model='M-28',result='nonconforming')
            self.assertTrue(release(later)['ok'])
            self.assertEqual([event['result'] for event in store.lookup(COMPANY,ITEM)['records']],['nonconforming','conforming','conforming'])
            self.assertEqual((status()['sourceCount'],status()['recordCount'],status()['batches']),(2,3,2))
            delta=status()['recentChanges'][0]
            self.assertEqual((delta['comparedWithDigest'],delta['sourceCount'],delta['recordCount'],delta['netRows']),(original,2,3,1))
            self.assertEqual([(d['url'],d['change']) for d in delta['sources']],[(later['sources'][0]['url'],'added')])
            revision=fixture(1,revision='edited',rows=2,company='海南新名称板厂有限公司')
            self.assertTrue(release(revision)['ok'])
            reviewed=store.lookup(COMPANY,ITEM)
            self.assertEqual(reviewed['status'],'review_original')
            self.assertEqual(len(reviewed['records']),1)
            self.assertEqual(reviewed['reviewSources'][0]['source']['url'],first['sources'][0]['url'])
            self.assertTrue(release(first)['ok'])  # Same original reappeared: reuses immutable versions.
            self.assertEqual(status()['batches'],3)
            notice=fixture(3,rows=0)
            notice['review']=[dict(source=notice['sources'][0],reason='此公告更正上期抽查结果。',affectedUrls=[later['sources'][0]['url']],affectedTitles=[])]
            self.assertTrue(release(notice)['ok'])
            self.assertEqual(store.lookup(COMPANY,ITEM)['status'],'review_original')
            with trade_store.database() as db,db.cursor() as cur:
                for table in ['trade_quality_state','trade_quality_sample','trade_quality_document','trade_quality_branch','trade_quality_batch','trade_quality_visit']:
                    cur.execute("SELECT has_table_privilege(current_user,%s,'SELECT'),has_table_privilege(current_user,%s,'INSERT,UPDATE,DELETE')",(table,table))
                    self.assertEqual(cur.fetchone(),(True,False))
            stable=status()['activeDigest']
            with patch.object(trade_store,'execute_values',side_effect=RuntimeError('test')):
                self.assertFalse(release(fixture(4))['ok'])
            self.assertEqual(status()['activeDigest'],stable)
            failed=fixture(5)
            url=failed['sources'][0]['url']
            failed['sources']=[]
            failed['records']=[]
            failed['coverage'].update(windowComplete=False,failedDocuments=[{'url':url,'reason':'原件不可读'}])
            self.assertFalse(release(failed)['ok'])
            with trade_store.database() as db,db.cursor() as cur:
                cur.execute("SELECT last_confirmed FROM trade_quality_visit WHERE url=%s",(url,))
                self.assertEqual(cur.fetchone(),(None,))
            with patch('quality_registry.collect',return_value=fixture(6)) as next_collect:
                r=store.run()
            self.assertTrue(r['ok'])
            self.assertIn(url,next_collect.call_args.kwargs['checked_urls'])
            self.assertEqual((r['addedSources'],r['netRows']),(1,1))
            retry=release(fixture(6))
            self.assertEqual((retry['action'],retry['addedSources'],retry['netRows']),('unchanged',0,0))


if __name__=='__main__':
    unittest.main()
