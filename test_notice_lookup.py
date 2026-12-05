"""Keep public-notice evidence bound to the returned catalogue entry."""
from contextlib import ExitStack
import unittest
from unittest.mock import patch

import evolution_service
import trade_store


def catalogue_row(source, ref):
    return dict(key=source, ref=ref, title='公告或税号', code='', detail='目录项',
                label='目录', digest='a'*64, edition='2026', state='snapshot',
                last_ok=None, pinned=False, page=None, url='https://gss.mof.gov.cn/a.html')


class NoticeLookupTests(unittest.TestCase):
    def setUp(self):
        self.patches=ExitStack()
        self.addCleanup(self.patches.close)
        self.db = self.patches.enter_context(patch.object(trade_store,'database'))
        self.cur = self.db.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
        self.patches.enter_context(patch.object(trade_store,'catalog_meta',return_value={}))
        self.batch = self.patches.enter_context(patch.object(trade_store.notice_evidence,'for_items'))
        self.single = self.patches.enter_context(patch.object(trade_store.notice_evidence,'for_item'))

    def test_normalizes_user_input_and_official_title_for_fullwidth_punctuation(self):
        self.cur.fetchall.return_value=[]
        for term in ('刚果（布）','刚果(布)'):
            trade_store.search(term)
            sql,params=self.cur.execute.call_args.args
            self.assertEqual(params['q'],'刚果(布)')
            self.assertIn('normalize(i.title,NFKC)',sql)
            self.assertIn('normalize(i.detail,NFKC)',sql)

    def test_mixed_search_batches_only_matching_finance_announcements(self):
        rows = [catalogue_row('licence-notices','1'*32),catalogue_row('tariff','2'*32),
                catalogue_row('tariff-notices','3'*32),catalogue_row('tariff-notices','4'*32)]
        self.cur.fetchall.return_value=rows
        sample={'ref':'3'*32,'status':'verified'}
        self.batch.return_value={'3'*32:sample}
        items=trade_store.search('关税')['items']
        self.batch.assert_called_once()
        self.assertEqual([it['ref'] for it in self.batch.call_args.args[1]],['3'*32,'4'*32])
        self.assertEqual([it.get('noticeEvidence') for it in items],[None,None,sample,None])
        self.single.assert_not_called()

    def test_no_lookup_for_empty_search_or_product(self):
        self.assertEqual(trade_store.search('')['items'],[])
        self.cur.fetchall.return_value=[catalogue_row('tariff','a'*32)]
        self.assertNotIn('noticeEvidence',trade_store.search('8481')['items'][0])
        self.batch.assert_not_called()

    def test_lookup_by_ref_only_the_active_selected_notice(self):
        self.cur.fetchone.return_value=catalogue_row('tariff-notices','a'*32)
        self.single.return_value=None
        self.assertNotIn('noticeEvidence',trade_store.find_ref('a'*32))
        self.single.return_value={'ref':'a'*32,'status':'failed'}
        self.assertEqual(trade_store.find_ref('a'*32)['noticeEvidence']['status'],'failed')
        self.cur.fetchone.return_value=catalogue_row('licence-notices','b'*32)
        self.assertNotIn('noticeEvidence',trade_store.find_ref('b'*32))
        self.cur.fetchone.return_value=None
        self.assertIsNone(trade_store.find_ref('c'*32))
        self.assertEqual(self.single.call_count,2)

    def test_candidate_tracks_real_coverage_without_timestamp_churn(self):
        coverage=self.patches.enter_context(patch.object(evolution_service.notice_evidence,'status'))
        digest='a'*64
        source={'id':'tariff-notices','rows':2,'edition':'2026','digest':digest,'status':'verified','title':'关税公告'}
        trade_store.catalog_meta.return_value={'sources':[source],'checkedAt':None}
        self.cur.fetchone.return_value={'missing':0,'limited':0,'example':None}
        self.patches.enter_context(patch.object(evolution_service,'_saved',return_value=[]))
        def status(known, time):
            self.cur.fetchall.side_effect=[[dict(key=source['id'],pinned=False,url='https://gss.mof.gov.cn/',
                                                 status='verified',observed=digest)],[]]
            coverage.return_value=dict(total=2,withBody=known,indexOnly=2-known,versions=known,lastAttempt=time)
            return evolution_service.status()
        first=status(1,'2026-12-01')
        second=status(1,'2026-12-02')
        extra=status(2,'2026-12-03')
        self.assertEqual(first['catalogFingerprint'],second['catalogFingerprint'])
        self.assertNotEqual(first['catalogFingerprint'],extra['catalogFingerprint'])
        self.assertEqual(extra['noticeEvidence']['withBody'],2)
        self.assertIn('已取得正文 1 条，仍有 1 条只有索引',first['candidates'][0]['evidence'])
        self.assertEqual(coverage.call_count,3)


if __name__=='__main__':
    unittest.main()
