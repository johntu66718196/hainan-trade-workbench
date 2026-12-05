"""Historical sampling identity and outcome regressions, including same-page tables."""
import hashlib
import io
from collections import Counter
from email.message import Message
from html import escape
from http.client import IncompleteRead
from urllib.error import HTTPError
from unittest import TestCase
from unittest.mock import patch

import quality_registry as q


DOC=q.INDEX+'202612/t20261201_9000001.html'
SECOND=q.INDEX+'202612/t20261202_9000002.html'
C='海南南岸测试制品有限公司'
DEALER='海南测试零售有限公司'
P='示例窗框'
TITLE='2026年海南省生产领域测试制品质量监督抽查结果'
PASS=TITLE.removesuffix('结果')+'所检项目符合相关标准的产品'
FAIL=TITLE.removesuffix('结果')+'不合格产品'
HEAD=['序号','产品名称 (标称)','规格型号','生产日期 / 批号(标称)','被检主体','生产企业（标称）']
ROW=['1',P,'X-100','2026.05.10',DEALER,C]


def table(header,rows):
    return '<table><thead><tr>'+''.join('<th>'+escape(s)+'</th>' for s in header)+'</tr></thead><tbody>'+''.join(
        '<tr>'+''.join('<td><p>'+escape(s)+'</p></td>' for s in row)+'</tr>' for row in rows)+'</tbody></table>'


def doc(body,title=TITLE):
    return ('<html><h2>'+title+'</h2><span class="e1">来源：</span><span class="e1">发布日期：2026-12-01 10:03</span>'
            '<div class="TRS_UEDITOR"><div>'+body+'</div></div></html>').encode()


def article(body,title=TITLE):
    return q.parse_article(doc(body,title),DOC,checked_at='2026-12-05T00:00:00+00:00')


class QualityRegistryTests(TestCase):
    def test_retries_two_transient_reads_then_activates_only_complete_source(self):
        calls=Counter()
        index=f'<html><a title="{TITLE}" href="{DOC}">公告</a></html>'.encode()
        full=doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]))
        def intermittent(url):
            calls[url]+=1
            if url==q.INDEX:return index
            if calls[url]==1:raise TimeoutError('sensitive connection details')
            if calls[url]==2:raise IncompleteRead(full[:30])
            return full
        with patch.object(q,'HISTORIC',{}),patch.object(q.time,'sleep') as sleep:
            result=q.collect(intermittent)
        self.assertTrue(result['coverage']['windowComplete'])
        self.assertEqual((calls[q.INDEX],calls[DOC],sleep.call_count),(1,3,2))
        self.assertEqual(result['records'][0]['source']['sha256'],hashlib.sha256(full).hexdigest())

    def test_unfinished_html_and_wrong_content_length_never_supply_a_valid_row(self):
        full=doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]))
        index=f'<html><a title="{TITLE}" href="{DOC}">公告</a></html>'.encode()
        def incomplete(url):
            return index if url==q.INDEX else full.removesuffix(b'</html>')
        with patch.object(q,'HISTORIC',{}),patch.object(q.time,'sleep'):
            result=q.collect(incomplete)
        fail=result['coverage']['failedDocuments'][0]
        self.assertEqual((fail['url'],fail['title'],fail['attempts'],fail['reasonCode']),
                         (DOC,TITLE,3,'incomplete_html'))
        self.assertFalse(result['records'])
        self.assertFalse(result['coverage']['windowComplete'])
        class Response(io.BytesIO):
            status=200
            headers=Message()
            headers['Content-Length']=str(len(full)+11)
            headers['Content-Type']='text/html; charset=utf-8'
            def geturl(self):return DOC
        with patch.object(q,'build_opener') as opener:
            opener.return_value.open.return_value=Response(full)
            with self.assertRaises(q.SourceFailure) as err:q.fetch(DOC)
        self.assertEqual(err.exception.code,'incomplete_html')

    def test_schema_title_and_http_policy_fail_without_transport_retries(self):
        def forbidden(url):
            raise HTTPError(url,403,'private status',Message(),None)
        def throttled(url):
            headers=Message();headers['Retry-After']='600'
            raise HTTPError(url,429,'private status',headers,None)
        raw=doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]))
        index=f'<a title="{TITLE}" href="{DOC}">公告</a>'.encode()
        for code,get in [('http_403',forbidden),('http_429',throttled),
                         ('title_mismatch',lambda _:raw.replace(TITLE.encode(),b'Unexpected title',1)),
                         ('layout_changed',lambda _:raw.replace(b'TRS_UEDITOR',b'changedformat'))]:
            calls=[]
            def read(url):
                calls.append(url);return index if url==q.INDEX else get(url)
            with self.subTest(code=code),patch.object(q,'HISTORIC',{}),patch.object(q.time,'sleep') as sleep:
                result=q.collect(read)
                self.assertEqual(calls,[q.INDEX,DOC])
                fail=result['coverage']['failedDocuments'][0]
                self.assertEqual((fail['reasonCode'],fail['attempts']),(code,1))
                self.assertNotIn('private',str(fail))
                self.assertFalse(result['records'])
                sleep.assert_not_called()

    def test_whole_window_cutoff_limits_each_request_and_marks_unvisited_urls(self):
        raw=doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]))
        index=f'<a title="{TITLE}" href="{DOC}">公告</a>'.encode()
        now=[0.0];requests=[]
        def read(url,timeout):
            requests.append((url,timeout))
            if url==q.INDEX:
                now[0]+=5
                return index
            now[0]+=timeout
            return raw
        with patch.object(q,'HISTORIC',{SECOND:TITLE}),patch.object(q,'WINDOW_TIMEOUT',7),\
             patch.object(q.time,'monotonic',lambda:now[0]),patch.object(q,'fetch',read):
            result=q.collect()
        self.assertEqual(requests,[(q.INDEX,7),(SECOND,2)])
        self.assertEqual([(d['url'],d['reasonCode'],d['attempts']) for d in result['coverage']['failedDocuments']],
                         [(SECOND,'deadline',1),(DOC,'deadline',0)])
        self.assertFalse(result['coverage']['windowComplete'])

    def test_distinct_file_limit_includes_index_even_with_multiple_corrections(self):
        urls=[q.INDEX+f'202612/t20261201_{9010000+i}.html' for i in range(10)]
        articles={u:(TITLE if i<5 else ('关于'+TITLE+f'的第{i}号更正')) for i,u in enumerate(urls)}
        index=''.join(f'<a title="{t}" href="{u}">公告</a>' for u,t in articles.items()).encode()
        calls=[]
        def get(url):
            calls.append(url)
            return index if url==q.INDEX else doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]),articles.get(url,TITLE))
        with patch.object(q,'HISTORIC',{urls[1]:TITLE,urls[2]:TITLE}):
            result=q.collect(get)
        self.assertTrue(result['coverage']['windowComplete'])
        self.assertEqual(len(set(calls)),q.SOURCE_LIMIT)
        self.assertIn(urls[5],calls)

    def test_preserves_named_roles_versions_and_original_cell_position(self):
        raw=doc(f'<p>{PASS}</p>'+table(HEAD,[ROW]))
        a=q.parse_article(raw,DOC)
        self.assertEqual(a['source']['sha256'],hashlib.sha256(raw).hexdigest())
        self.assertEqual(a['source']['publishedAt'],'2026-12-01')
        r=a['records'][0]
        self.assertEqual((r['producer'],r['sampledEntity'],r['result'],r['model']),
                         (C,DEALER,'conforming','X-100'))
        self.assertEqual((r['rowNumber'],r['tableIndex'],r['tableCaption'],r['cells'],r['header']),
                         (1,1,PASS,ROW,HEAD))
        self.assertEqual(q.derive_record(r['header'],r['cells'],r['tableCaption'],r['source']),
                         {k:v for k,v in r.items() if k!='tableIndex'})
        self.assertEqual(q.match(a,C,P)['status'],'matched')
        for n,g in [(DEALER,P),(C[:-4],P),(C,P[:-1]),('',P)]:
            self.assertEqual(q.match(a,n,g)['status'],'no_exact_record')

    def test_failing_table_does_not_poison_conforming_table_or_cross_rows(self):
        body='<p>'+FAIL+'</p>'+table(HEAD+['不合格项目'],[ROW+['长度']])
        other=['1','另一个产品','X-200','另一批次',C,DEALER]
        a=article(body+'<p>'+PASS+'</p>'+table(HEAD,[other]))
        self.assertEqual([(r['result'],r['rowNumber'],r['tableIndex']) for r in a['records']],
                         [('nonconforming',1,1),('conforming',1,2)])
        self.assertEqual(q.match(a,C,other[1])['status'],'no_exact_record')
        self.assertEqual(a['records'][0]['failedItems'],'长度')

    def test_labeled_company_cell_from_electric_bicycle_table(self):
        original='广西贵港欧派电动车有限公司(标称)'
        h=[*HEAD,'不合格项目']
        r=['1','电动自行车','TDT334Z','/','海口秀英富辉电动自行车行',original,'反射器、照明和鸣号装置']
        result=article('<p>'+FAIL+'</p>'+table(h,[r]))
        f=result['records'][0]
        self.assertEqual(f['producer'],'广西贵港欧派电动车有限公司')
        self.assertEqual(f['cells'][5],original)
        self.assertEqual(q.match(result,f['producer'],'电动自行车')['status'],'matched')
        self.assertEqual(q.match(result,f['sampledEntity'],'电动自行车')['status'],'no_exact_record')
        legacy={**result,'records':[{**f,'producer':original}]}
        self.assertEqual(q.match(legacy,f['producer'],'电动自行车')['status'],'matched')
        for name in ('中电医疗科技（海南）有限公司','测试厂(普通合伙)','甲厂(原厂)','测试厂（标称）分公司'):
            self.assertEqual(q.producer_name(name),name)
            self.assertEqual(q.producer_name(name+'（ 标称生产企业 ）'),name)

    def test_label_attribution_on_paper_cup_and_garbage_bag_in_plastics_notice(self):
        # Published 2026-03-26, t20260326_4049814, tables 1 and 2, both row 1.
        hdr=['序号','产品名称(标称)','商标(标称)','规格型号','生产日期/批号(标称)','被检主体','生产企业(标称)']
        bag=['1','全生物降解垃圾袋','/','(800×1000×0.03)mm 50个/扎','2025.5.9',
             '海南优品汇贸易有限公司','海南盛阳新材料有限公司(标签标注)','尺寸偏差(厚度及偏差)']
        cup=['1','7安士降解纸杯','/','210mL 30只/包','2024.12.8','海南骏德环保科技有限公司',
             '东莞市捷卫康纸塑制品有限公司(标签标注)']
        data=article('<p>'+FAIL+'</p>'+table(hdr+['不合格项目'],[bag])+
                     '<p>'+PASS+'</p>'+table(hdr,[cup]))
        for cells,outcome in ((bag,'nonconforming'),(cup,'conforming')):
            company=cells[6].removesuffix('(标签标注)')
            hit=q.match(data,company,cells[1])['records']
            self.assertEqual(len(hit),1)
            self.assertEqual((hit[0]['producer'],hit[0]['sampledEntity'],hit[0]['cells'],hit[0]['result']),
                             (company,cells[5],cells,outcome))
            self.assertEqual(q.match(data,cells[5],cells[1])['status'],'no_exact_record')
        self.assertEqual(q.producer_name('金塑(海南)环保科技有限公司(海口生产)(标签标注)'),
                         '金塑(海南)环保科技有限公司(海口生产)')
        for core in ('ＡＢＣ科技（海南）有限公司','某企业（普通合伙）','某厂（产地不详）'):
            self.assertEqual(q.producer_name(core+' （ 标签标注 ） '),core)
        legacy={'records':[{**data['records'][0],'producer':'ＡＢＣ科技（海南）有限公司（标签标注）'}]}
        self.assertEqual(q.match(legacy,'abc科技(海南)有限公司',bag[1])['status'],'matched')
        self.assertEqual(q.match(legacy,'abc科技有限公司',bag[1])['status'],'no_exact_record')

    def test_aggregate_pass_negative_statistics_and_uninspected_are_not_a_row_pass(self):
        for caption in ['', '有1批不合格产品，后续待整改。','抽查工作总体完成','未检项目名单']:
            a=article('<p>'+caption+'</p>'+table(HEAD,[ROW]))
            self.assertEqual(a['records'][0]['result'],'not_stated',caption)
        for caption,col,val in [(PASS,'未检项目','尺寸差'),(PASS,'检验结论','未检'),
                                (PASS,'不合格项目','尺寸差'),(FAIL,'检验结论','合格')]:
            r=article('<p>'+caption+'</p>'+table(HEAD+[col],[ROW+[val]]))['records'][0]
            self.assertEqual(r['result'],'not_stated')

    def test_table_ending_resets_caption_and_same_row_verdict_is_constrained(self):
        a=article('<p>'+PASS+'</p>'+table(HEAD,[ROW])+table(HEAD+[ '检验结论'],[ROW+['待核']]))
        self.assertEqual(a['records'][1]['result'],'not_stated')
        a=article(table(HEAD+['检验结果'],[ROW+['不合格']]))
        self.assertEqual(a['records'][0]['result'],'nonconforming')

    def test_not_examined_or_no_verdict_cannot_inherit_positive_caption(self):
        for term in ('未作检验','未经检验','未进行检验','未作判定','未予判定','未判定','未检'):
            a=article('<p>'+term+'；'+PASS+'</p>'+table(HEAD,[ROW]))
            self.assertEqual(a['records'][0]['result'],'not_stated',term)

    def test_non_producer_table_and_uncertain_rows_are_never_guessed(self):
        for h,rs in [(HEAD[:-1],[ROW[:-1]]),(HEAD,[ROW[:-1]]),(HEAD+[HEAD[-1]],[ROW+[DEALER]]),
                     (HEAD,[ROW,ROW]),(HEAD,[[*ROW[:-1],'/']])]:
            a=article('<p>'+PASS+'</p>'+table(h,rs))
            self.assertFalse(a['records']);self.assertTrue(a['review'])
        malformed=table(HEAD,[ROW]).replace('<td>','<td rowspan="2">',1)
        self.assertFalse(article('<p>'+PASS+'</p>'+malformed)['records'])

    def test_corrections_and_withdrawals_keep_historical_verdict_under_review(self):
        original=article('<p>'+PASS+'</p>'+table(HEAD,[ROW]))
        revised_title='关于2026年海南省生产领域测试制品质量监督抽查结果内容更正的公告'
        revised=q.parse_article(doc('<p>《'+TITLE+'》的两项结果更正。</p><a href="t20261201_9000001.html">原公告</a>'+
                                 '<p>'+PASS+'</p>'+table(HEAD,[ROW]),revised_title),SECOND)
        self.assertFalse(revised['records'])
        self.assertEqual(revised['review'][0]['affectedUrls'],[DOC])
        self.assertEqual(q.match({'records':original['records'],'review':revised['review']},C,P)['status'],'review_original')
        withdrawn=article('<p>本公告现予撤回。</p>'+table(HEAD,[ROW]))
        self.assertFalse(withdrawn['records'])
        self.assertEqual(q.match({'records':original['records'],'review':withdrawn['review']},C,P)['status'],'review_original')
        independent=article('<p>本公告修订《另一类商品抽查结果》。</p>','关于另一类商品抽查结果的更正')
        independent['review'][0]['source']={**independent['source'],'url':SECOND}
        self.assertEqual(q.match({'records':original['records'],'review':independent['review']},C,P)['status'],'matched')

    def test_rejects_other_domains_missing_metadata_and_plan_announcements(self):
        raw=doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]))
        for u,b in [('https://example.invalid/zjfwcs/zlcc/202612/t20261201_9000001.html',raw),
                    (DOC,raw.replace(b'TRS_UEDITOR',b'OTHER')), (DOC,raw.replace(b'2026-12-01',b'2026-31-44')),
                    (DOC,raw[:-20])]:
            with self.assertRaises(ValueError):q.parse_article(b,u)
        self.assertFalse(article(table(HEAD,[ROW]),'监督抽查实施细则')['records'])

    def test_bounded_discovery_and_failed_fetch_or_schema_are_observable(self):
        archived=q.INDEX+'202501/t20250111_8000001.html'
        listing=('<a title="'+TITLE+'" href="'+DOC+'">今天</a>'
                 '<a title="抽查政策和细则" href="'+SECOND+'">细则</a>').encode()
        full=doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]))
        called=[]
        def good(u):
            called.append(u);return listing if u==q.INDEX else full
        with patch.object(q,'HISTORIC',{archived:TITLE}):
            data=q.collect(good)
            self.assertTrue(data['coverage']['windowComplete']);self.assertEqual(len(called),3)
            self.assertEqual(data['coverage']['unreadCount'],1)
            def incomplete(u):
                return doc('<p>无可对应行</p>') if u==archived else good(u)
            fail=q.collect(incomplete)
            self.assertFalse(fail['coverage']['windowComplete'])
            self.assertEqual(fail['coverage']['failedDocuments'][0]['url'],archived)
            self.assertFalse(q.collect(lambda u:b'')['coverage']['usable'])

    def test_same_index_rotates_unseen_then_oldest_without_touching_receipt_semantics(self):
        urls=[q.INDEX+f'202612/t20261201_{i+9120000}.html' for i in range(4)]
        titles={u:TITLE.replace('测试制品','测试商品'+str(i)) for i,u in enumerate(urls)}
        listing=''.join(f'<a title="{t}" href="{u}">公告</a>' for u,t in titles.items()).encode()
        def get(u):
            if u==q.INDEX:return listing
            if u==urls[1]:return doc(table(HEAD[:-1],[ROW[:-1]]),titles[u])
            return doc('<p>'+PASS+'</p>'+table(HEAD,[ROW]),titles[u])
        with patch.object(q,'HISTORIC',{}):
            first=q.collect(get)
            second=q.collect(get,checked_urls=[r['url'] for r in first['sources']])
            self.assertEqual(first['coverage']['rotation']['selected'],[urls[1]])
            self.assertEqual(second['coverage']['rotation']['selected'],[urls[2]])
            self.assertFalse([r for r in first['records'] if r['source']['url']==urls[1]])
            self.assertTrue(first['review'])
            self.assertEqual(second['coverage']['rotation']['remainingUnattempted'],1)
            replay=q.collect(get,checked_urls=[urls[2],urls[1],urls[0],urls[3]])
            self.assertEqual(replay['coverage']['rotation']['selected'],[urls[2]])
            self.assertFalse(replay['coverage']['rotation']['previouslyUnattempted'])


if __name__=='__main__':
    import unittest
    unittest.main()
