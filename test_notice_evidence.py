"""Offline article checks and isolated PostgreSQL behavior tests (no public rows changed)."""
import os
from pathlib import Path
import unittest
from urllib.request import Request

import notice_evidence as notices
from test_rate_evidence import isolated_database


TITLE = '关于部分商品进出口政策的测试公告'
URL = 'https://gss.mof.gov.cn/gzdt/zhengcefabu/202611/t20261109_4004260.htm'
TEXT = '根据本公告的规定，有关单位应当按所列商品和适用范围核对实际进出口业务。'


def html(*paragraphs, title=TITLE, published='2026-11-09 10:00:00', footer='导航栏'):
    body = ''.join('<p>' + p + '</p>' for p in paragraphs)
    return f'''<html><head><meta name="SiteName" content="中华人民共和国财政部">
        <meta name="ArticleTitle" content="{title}"><meta name="PubDate" content="{published}">
        </head><body><h2 class="title_con">{title}</h2><div class="my_doccontent">
        <div class="TRS_Editor"><div class="TRS_Editor"><style>导航日期</style>
        <script>任意引用文号</script>{body}</div></div></div>
        <p>{footer}</p></body></html>'''.encode()


class ArticleTests(unittest.TestCase):
    def test_content_date_and_identity(self):
        rows = ['税委会公告2026年第6号', TEXT, '自2026年11月10日13时01分起，按本公告执行。']
        first = notices.parse_article(html(*rows), TITLE)
        self.assertEqual(first['publishedOn'], '2026-11-09')
        self.assertEqual(first['effectiveOn'], '2026-11-10')
        self.assertEqual(first['effectiveQuote'], '自2026年11月10日13时01分起')
        self.assertEqual(first['documentNo'],rows[0])
        self.assertEqual(first['body'], '\n'.join(rows))
        self.assertEqual(first['excerpt'], TEXT)
        self.assertEqual(first['versionId'], notices.parse_article(html(*rows,footer='新页脚'),TITLE)['versionId'])
        self.assertNotEqual(first['bodySha256'],notices.parse_article(html(*rows,'新增实际原文'),TITLE)['bodySha256'])
        self.assertNotEqual(first['versionId'],notices.parse_article(html(*rows,published='2026-11-10'),TITLE)['versionId'])

    def test_dates_and_numbers_do_not_come_from_citations(self):
        variants = (
            [TEXT+' 参见税委会公告2025年第6号。','原公告自2025年1月1日起实施。'],
            [TEXT,'自2026年11月10日起实施。','自2026年12月1日起实施。'],
            [TEXT,'本公告自公布之日起执行。'],
        )
        for paragraphs in variants:
            with self.subTest(paragraphs=paragraphs):
                item = notices.parse_article(html(*paragraphs),TITLE)
                self.assertIsNone(item['effectiveOn'])
                self.assertIsNone(item['documentNo'])
        item = notices.parse_article(html(TEXT,'本通知有效期为2026年5月1日至2028年4月30日。'),TITLE)
        self.assertEqual(item['effectiveOn'],'2026-05-01')
        self.assertIn('2028年4月30日',item['effectiveQuote'])
        item = notices.parse_article(html(TEXT,'自 2026 年 12 月 1 日起，按本公告执行。'),TITLE)
        self.assertEqual(item['effectiveOn'],'2026-12-01')
        self.assertIn(item['effectiveQuote'],item['body'])

    def test_bad_responses_never_publish(self):
        valid = html(TEXT,TEXT)
        for broken in (valid[:-7], valid.replace(b'</html>',b'\0</html>'),
                       valid.replace(b'<head>', b'<head><![undefined[x]]>'),
                       html('内容很短'), html(TEXT,TEXT,published='2026-02-30'),
                       valid.replace('中华人民共和国财政部'.encode(), b'foreign'),
                       valid.replace(b'class="my_doccontent"',b'class="nav"'),
                       html(TEXT,TEXT,title='另一个公告')):
            with self.subTest(length=len(broken)):
                with self.assertRaises(ValueError):
                    notices.parse_article(broken,TITLE)

    def test_only_indexed_official_article_path_is_allowed(self):
        self.assertEqual(notices.article_url(URL),URL)
        for invalid in (URL.replace('https:','http:'), URL.replace('gss.','www.'),
                        URL+'/next',URL+'?copy=1',URL+'#tab',URL.replace('.cn/', '.cn:443/'),
                        URL.replace('/gzdt/', '/other/')):
            with self.subTest(url=invalid), self.assertRaises(ValueError):
                notices.article_url(invalid)
        for target in ('https://example.com/archive', URL.replace('4004260','4004261')):
            with self.subTest(target=target), self.assertRaises(ValueError):
                notices._Redirect().redirect_request(Request(URL),None,302,'',{},target)


class StoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        binaries=os.getenv('HAINAN_NOTICE_TEST_PG_BIN') or os.getenv('HAINAN_QUALITY_TEST_PG_BIN')
        if not binaries:
            raise unittest.SkipTest('设置临时 PostgreSQL 的工具目录，禁止在正式数据库执行正文插件测试。')
        cls.enterClassContext(isolated_database(Path(binaries)))

    def test_concurrent_worker_backs_off_before_fetch(self):
        import trade_store
        try:
            with trade_store.database('write') as db, db.cursor() as cur:
                cur.execute('SELECT pg_try_advisory_lock(%s)',(notices.WRITER_LOCK,))
                if not cur.fetchone()[0]:
                    self.skipTest('已有正文取证任务运行')
                result = notices.run(1,fetcher=lambda url: self.fail('并发工作进程重复抓取'))
                self.assertEqual((result['action'],result['attempted']),('busy',0))
        except trade_store.CatalogUnavailable as exc:
            self.skipTest(str(exc))

    def test_versions_backfill_fairness_and_binding(self):
        import trade_store
        try:
            with trade_store.database('write') as db, db.cursor() as cur:
                self.check_store(cur)
        except trade_store.CatalogUnavailable as exc:
            self.skipTest(str(exc))

    def check_store(self,cur):
        cur.execute('CREATE TEMP TABLE trade_source (key text PRIMARY KEY,active_digest text,pinned boolean)')
        cur.execute('CREATE TEMP TABLE trade_item (ref text PRIMARY KEY,source text,digest text,url text,title text)')
        schema = notices.DDL.split('GRANT SELECT')[0].replace('CREATE TABLE IF NOT EXISTS','CREATE TEMP TABLE')
        cur.execute(schema)
        cur.execute('INSERT INTO trade_source VALUES (%s,%s,false)',(notices.SOURCE,'first'))
        for ref in ('1','2','3'):
            cur.execute('INSERT INTO trade_item VALUES (%s,%s,%s,%s,%s)',
                        (ref,notices.SOURCE,'first',URL.replace('4004260','400426'+ref),TITLE))
        self.assertEqual(notices.status(cur)['indexOnly'],3)
        jobs = notices._queue(cur,2)
        self.assertEqual(len(jobs),2)
        job, failed = jobs
        item = dict(sourceId=notices.SOURCE, sourceDigest=job['digest'], ref=job['ref'],url=job['url'])
        v1 = notices.parse_article(html(TEXT,TEXT),TITLE)
        v2 = notices.parse_article(html(TEXT,TEXT,'这是一处已修订的公告正文。'),TITLE)
        self.assertIsNone(notices.for_item(cur,item))
        self.assertEqual(notices._record(cur,job,v1), ('verified',True))
        self.assertEqual(notices._record(cur,failed,None,'来源超时'), ('failed',False))
        first_failure = notices.for_item(cur,dict(item,ref=failed['ref'],url=failed['url']))
        self.assertEqual((first_failure['title'],first_failure['status'],first_failure['lastError']),
                         (TITLE,'failed','来源超时'))
        for key in ('excerpt','versionId','publishedOn','bodySha256','fetchedAt'):
            self.assertIsNone(first_failure[key])
        self.assertEqual([r['ref'] for r in notices.status(cur)['recent']], [job['ref']])
        self.assertEqual(notices._record(cur,job,v1), ('verified',False))
        cur.execute('SELECT count(*) FROM trade_notice_text_change')
        self.assertEqual(cur.fetchone()[0],1)
        rest = notices._queue(cur,2)
        self.assertEqual(len(rest),1)
        self.assertNotIn(rest[0]['ref'],[j['ref'] for j in jobs])
        self.assertEqual(notices._record(cur,job,v2), ('verified',True))
        self.assertEqual(notices._record(cur,job,v1), ('verified',False))
        cur.execute('SELECT version_id FROM trade_notice_text_change ORDER BY id')
        self.assertEqual([r[0] for r in cur.fetchall()], [v1['versionId'],v2['versionId'],v1['versionId']])
        self.assertEqual(notices._record(cur,job,None,'标题已改变'), ('failed',False))
        saved = notices.for_item(cur,item)
        self.assertEqual((saved['bodySha256'],saved['status'],saved['lastError']), (v1['bodySha256'],'failed','标题已改变'))
        self.assertEqual(saved['revisionCount'],2)
        self.assertNotIn('body',saved)
        summary = notices.status(cur)
        self.assertEqual([summary[key] for key in ('total','withBody','indexOnly','neverAttempted','failed','versions')],
                         [3,1,2,1,2,2])
        for wrong in ({'sourceDigest':'other'},{'sourceId':'tariff'},{'url':URL}):
            self.assertIsNone(notices.for_item(cur,{**item,**wrong}))
        cur.execute("UPDATE trade_notice_text_read SET last_attempt=now()-interval '8 days' WHERE ref=%s",(failed['ref'],))
        self.assertEqual([x['ref'] for x in notices._queue(cur,4)],[rest[0]['ref'],failed['ref']])
        cur.execute("UPDATE trade_source SET active_digest='second'")
        cur.execute("INSERT INTO trade_item VALUES ('next',%s,'second',%s,%s)",(notices.SOURCE,job['url'],TITLE))
        self.assertIsNone(notices.for_item(cur,item))
        self.assertEqual(notices._record(cur,job,v1),('skipped',False))
        new_job = notices._queue(cur,1)[0]
        self.assertEqual(notices._record(cur,new_job,v1),('verified',False))
        new_item = dict(item,ref='next',sourceDigest='second')
        self.assertEqual(set(notices.for_items(cur,[new_item,item])),{'next'})
        cur.execute('UPDATE trade_source SET pinned=true')
        self.assertEqual(notices._record(cur,new_job,v2),('skipped',False))
        self.assertEqual(notices._queue(cur,1),[])


if __name__ == '__main__':
    unittest.main()
