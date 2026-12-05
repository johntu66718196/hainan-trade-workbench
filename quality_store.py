"""Version official Hainan sample-inspection rows without storing customer orders."""
import hashlib
import json
import re
import unicodedata
from datetime import date, datetime

import trade_store


SOURCE = 'hainan-product-quality'
INDEX = 'https://amr.hainan.gov.cn/zjfwcs/zlcc/'
ARTICLE = re.compile(re.escape(INDEX) + r'\d{6}/t\d{8}_\d+\.html')
SCOPE = '仅覆盖已收录的海南省市场监督管理局产品质量监督抽查公告。记录对应原表所列生产者、产品及抽查样品。'
LOCK = 81640517
PRODUCER_NOTE = r'[[:space:]]*[(][[:space:]]*(标称(生产企业)?|标签标注)[[:space:]]*[)][[:space:]]*$'
DDL = """
CREATE TABLE IF NOT EXISTS public.trade_quality_document(
    url text NOT NULL, revision text NOT NULL, source jsonb NOT NULL, review jsonb NOT NULL,
    inserted_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(url,revision));
CREATE TABLE IF NOT EXISTS public.trade_quality_sample(
    url text NOT NULL, revision text NOT NULL, locator text NOT NULL,
    producer text NOT NULL, product text NOT NULL, evidence jsonb NOT NULL,
    PRIMARY KEY(url,revision,locator), FOREIGN KEY(url,revision) REFERENCES public.trade_quality_document(url,revision));
CREATE INDEX IF NOT EXISTS trade_quality_named_sample ON public.trade_quality_sample(producer,product,url,revision);
CREATE TABLE IF NOT EXISTS public.trade_quality_batch(
    digest text PRIMARY KEY, inserted_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE IF NOT EXISTS public.trade_quality_branch(
    digest text NOT NULL REFERENCES public.trade_quality_batch(digest), url text NOT NULL, revision text NOT NULL,
    PRIMARY KEY(digest,url), FOREIGN KEY(url,revision) REFERENCES public.trade_quality_document(url,revision));
CREATE TABLE IF NOT EXISTS public.trade_quality_state(
    singleton bool PRIMARY KEY CHECK(singleton), active text REFERENCES public.trade_quality_batch(digest),
    status text NOT NULL DEFAULT 'never', last_attempt timestamptz, last_success timestamptz,
    last_failure timestamptz,error text, coverage jsonb,failure_details jsonb);
INSERT INTO public.trade_quality_state(singleton) VALUES(true) ON CONFLICT DO NOTHING;
GRANT SELECT ON public.trade_quality_document,public.trade_quality_sample,public.trade_quality_batch,
    public.trade_quality_branch,public.trade_quality_state TO catalog_read;
"""
VISITS = """
CREATE TABLE IF NOT EXISTS public.trade_quality_visit(
    url text PRIMARY KEY,last_attempt timestamptz NOT NULL,last_confirmed timestamptz);
INSERT INTO public.trade_quality_visit(url,last_attempt,last_confirmed)
    SELECT url,max((source->>'checkedAt')::timestamptz),max((source->>'checkedAt')::timestamptz)
    FROM public.trade_quality_document GROUP BY url ON CONFLICT DO NOTHING;
GRANT SELECT ON public.trade_quality_visit TO catalog_read;
"""


def normalized(s):
    return ' '.join(unicodedata.normalize('NFKC',s).split()).casefold() if isinstance(s,str) else ''


def dump(value):
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))


def hash_value(value):
    return hashlib.sha256(dump(value).encode()).hexdigest()


def rows(cur):
    columns=[d[0] for d in cur.description]
    return [r if isinstance(r,dict) else dict(zip(columns,r)) for r in cur.fetchall()]


def iso(time):
    return time.isoformat() if time else None


class QualityEvidenceError(ValueError):
    def __init__(self,message,source=None):
        super().__init__(message)
        self.source=source


FAILURE_REASONS={
    'timeout':'读取官方原页超时。','connection':'未能连接到官方栏目。','incomplete_html':'官方网页返回不完整。',
    'certificate':'未能验证官方站点证书。','redirect':'官网链接发生跳转，原件地址需核对。',
    'source_type':'官方链接未返回预期正文。','source_response':'官方站点未返回可核对的响应。','too_large':'公告超过本轮可核查大小。',
    'layout_changed':'正文或原表列结构发生变化，未能逐行核对。','title_mismatch':'正文标题与栏目索引不一致。',
    'invalid_index':'官网索引未列出可核对的公告。','deadline':'本轮剩余时间不足，需再试。'
}


def public_failure(snapshot,exc,active):
    snapshot=snapshot if isinstance(snapshot,dict) else {}
    cov=snapshot.get('coverage')
    failed=cov.get('failedDocuments') if isinstance(cov,dict) else []
    failed=list(failed) if isinstance(failed,list) else []
    internal_doc=None
    if isinstance(exc,QualityEvidenceError) and isinstance(exc.source,dict):
        internal_doc={**exc.source,'reasonCode':'record_validation'}
        failed.append(internal_doc)
    docs=[]
    for item in failed[:12]:
        if not isinstance(item,dict):
            continue
        url=item.get('url')
        if not isinstance(url,str) or url!=INDEX and not ARTICLE.fullmatch(url):
            continue
        code=item.get('reasonCode')
        code=code if isinstance(code,str) else ''
        if item is internal_doc:
            reason=str(exc)
        elif re.fullmatch(r'http_[1-5][0-9]{2}',code):
            reason='官方网页返回 HTTP '+code[5:]+'。'
        elif code in FAILURE_REASONS:
            reason=FAILURE_REASONS[code]
        else:
            code='invalid_index' if url==INDEX else 'unverified_document'
            reason=FAILURE_REASONS['invalid_index'] if url==INDEX else '官方原页未能完整读取，或正文与原表未通过核对。'
        title=' '.join(str(item.get('title') or '').split())[:150]
        if not title or re.search(r'://|@|password|passwd|token|secret|(?:dbname|user|host|port)\s*=|[/\\]',title,re.I):
            title='海南省市场监管局质量抽查栏目' if url==INDEX else '海南省市场监管局质量抽查公告'
        out={'url':url,'title':title,'reason':reason,'reasonCode':code}
        if type(item.get('attempts')) is int:
            out['attempts']=max(0,min(12,item['attempts']))
        docs.append(out)
    message=str(exc) if isinstance(exc,QualityEvidenceError) else '质量抽查原件读取或批次写入未完成。'
    if docs:
        message='「'+docs[0]['title']+'」'+docs[0]['reason']
    return {'error':message,'failedDocuments':docs,'activeDigestAtFailure':active,
            'initialWindow':not active,'publishedRows':0}


def validate(snapshot):
    """For this finite, verified index window, check documents, cells and locator identity."""
    from quality_registry import derive_record,producer_name
    index=snapshot['index']
    cov=snapshot['coverage']
    if (index.get('url')!=INDEX or not re.fullmatch('[0-9a-f]{64}',index.get('sha256',''))
            or not index.get('articleCount') or not cov.get('windowComplete') or not cov.get('usable')
            or cov.get('failedDocuments') or not snapshot['sources']):
        raise QualityEvidenceError('本轮抽查索引、原件或有效表行未核齐，本轮未发布。')
    docs={}
    for source in snapshot['sources']:
        url=source.get('url','')
        if (not ARTICLE.fullmatch(url) or url in docs or not source.get('title') or
                not re.fullmatch('[0-9a-f]{64}',source.get('sha256',''))):
            raise QualityEvidenceError('抽查公告来源、标题或摘要无法核对。',source)
        date.fromisoformat(source['publishedAt'])
        if datetime.fromisoformat(source['checkedAt']).tzinfo is None:
            raise QualityEvidenceError('抽查原件取证时间缺失时区。',source)
        docs[url]={'source':source,'records':{},'review':[]}
    for sample in snapshot['records']:
        src=sample['source']
        doc=docs.get(src.get('url'))
        headers,cells=sample['header'],sample['cells']
        if (not doc or doc['source']!=src or not isinstance(headers,list) or not isinstance(cells,list)
                or not headers or len(headers)!=len(cells) or not isinstance(sample.get('tableCaption'),str) or
                sample.get('result') not in ('conforming','nonconforming','not_stated') or
                type(sample.get('rowNumber')) is not int or sample['rowNumber']<1):
            raise QualityEvidenceError('抽查记录与本轮公告、表格标题或原表行不符。',src)
        restored=derive_record(headers,cells,sample['tableCaption'],src)
        if not restored or any((producer_name(sample.get(k)) if k=='producer' else sample.get(k))!=v for k,v in restored.items()):
            raise QualityEvidenceError('生产者、产品或结论不能由该公告原表对应列证明。',src)
        locator=hash_value([sample.get('tableIndex',sample['tableCaption']),sample['rowNumber']])
        if locator in doc['records']:
            raise QualityEvidenceError('原表位置重复，需重查抽查公告。',src)
        doc['records'][locator]={**sample,'producer':restored['producer']}
    for note in snapshot['review']:
        src=note['source']
        doc=docs.get(src.get('url'))
        if not doc or doc['source']!=src or not str(note.get('reason','')).strip():
            raise QualityEvidenceError('待复核提醒缺少对应的官方原件。',src)
        doc['review'].append(note)
    return docs


def version(doc):
    source={k:v for k,v in doc['source'].items() if k!='checkedAt'}
    facts={k:{f:v for f,v in row.items() if f!='source'} for k,row in doc['records'].items()}
    notes=sorted(({k:v for k,v in note.items() if k!='source'} for note in doc['review']),key=dump)
    return hash_value([source,facts,notes])


def archived_annotated_producers(cur,active,incoming):
    """Rebuild the derived name in older active documents from their saved cells. No new HTTP visit."""
    from quality_registry import derive_record
    cur.execute("""SELECT DISTINCT d.url,d.revision,d.source,d.review FROM public.trade_quality_branch b
                   JOIN public.trade_quality_document d USING(url,revision) JOIN public.trade_quality_sample s USING(url,revision)
                   WHERE b.digest=%s AND s.producer ~ %s""",(active,PRODUCER_NOTE))
    archives={}
    for url,revision,source,review in cur.fetchall():
        if url in incoming:
            continue
        cur.execute("SELECT evidence FROM public.trade_quality_sample WHERE url=%s AND revision=%s",(url,revision))
        records={}
        for (row,) in cur.fetchall():
            restored=derive_record(row['header'],row['cells'],row['tableCaption'],source)
            if not restored:
                raise QualityEvidenceError('历史抽查原表无法还原生产者，请核对原公告。',source)
            locator=hash_value([row.get('tableIndex',row['tableCaption']),row['rowNumber']])
            records[locator]={**row,'producer':restored['producer']}
        archives[url]={'source':source,'review':review,'records':records}
    return archives


def publish(cur,snapshot):
    docs=validate(snapshot)
    cur.execute("SELECT active FROM public.trade_quality_state WHERE singleton")
    prior=cur.fetchone()[0]
    checked_sources=len(docs)
    docs.update(archived_annotated_producers(cur,prior,docs))
    result=save_documents(cur,prior,docs)
    change={k:result[k] for k in ('addedSources','revisedSources','reparsedSources','netRows')}
    change.update(checkedSources=checked_sources,checkedRows=len(snapshot['records']))
    cur.execute("""UPDATE public.trade_quality_state SET active=%s,status='ok',coverage=%s::jsonb,
                   last_attempt=clock_timestamp(),last_success=clock_timestamp(),error=NULL WHERE singleton""",
                (result['activeDigest'],dump({**snapshot['coverage'],'lastRun':change})))
    return {**result,**change}


def save_documents(cur,prior,docs):
    cur.execute("SELECT url,revision FROM public.trade_quality_branch WHERE digest=%s",(prior,))
    branches=dict(cur.fetchall())
    new_sources=changed_sources=reparsed_sources=net_rows=0
    for url,doc in docs.items():
        revision=version(doc)
        old=branches.get(url)
        if old==revision:
            continue
        old_count=0
        if old:
            cur.execute("""SELECT d.source->>'sha256',(SELECT count(*) FROM public.trade_quality_sample s
                           WHERE s.url=d.url AND s.revision=d.revision) FROM public.trade_quality_document d
                           WHERE d.url=%s AND d.revision=%s""",(url,old))
            old_hash,old_count=cur.fetchone()
            formal_revision=any(re.search('更正|修订|撤回',note['reason']) for note in doc['review'])
            if len(doc['records'])<old_count and not formal_revision:
                raise QualityEvidenceError('原公告的可核抽查表行变少，需复核原件；完整旧版仍可查。',doc['source'])
            if old_hash==doc['source']['sha256']:
                reparsed_sources+=1
            else:
                changed_sources+=1
        else:
            new_sources+=1
        net_rows+=len(doc['records'])-old_count
        cur.execute("""INSERT INTO public.trade_quality_document(url,revision,source,review)
                       VALUES (%s,%s,%s::jsonb,%s::jsonb) ON CONFLICT DO NOTHING RETURNING revision""",
                    (url,revision,dump(doc['source']),dump(doc['review'])))
        if cur.fetchone() and doc['records']:
            values=[(url,revision,key,normalized(row['producer']),normalized(row['product']),dump(row))
                    for key,row in doc['records'].items()]
            trade_store.execute_values(cur,"INSERT INTO public.trade_quality_sample(url,revision,locator,producer,product,evidence) VALUES %s",values)
        branches[url]=revision
    active=hash_value(branches)
    if active!=prior:
        cur.execute("INSERT INTO public.trade_quality_batch(digest) VALUES (%s) ON CONFLICT DO NOTHING RETURNING digest",(active,))
        if cur.fetchone():
            trade_store.execute_values(cur,"INSERT INTO public.trade_quality_branch(digest,url,revision) VALUES %s",
                                       [(active,url,r) for url,r in branches.items()])
    return {'ok':True,'action':'unchanged' if active==prior else 'published','activeDigest':active,
            'sourceCount':len(branches),'addedSources':new_sources,'revisedSources':changed_sources,
            'reparsedSources':reparsed_sources,'netRows':net_rows}


def reparse_saved(expected_digest=None):
    """Operator-only, transactional reindex of the active original cells. Never fetch or advance the collection cursor."""
    with trade_store.database('write') as conn,conn.cursor() as cur:
        cur.execute('SELECT pg_try_advisory_xact_lock(%s)',(LOCK,))
        if not cur.fetchone()[0]:
            return {'ok':False,'action':'already-running'}
        prior=state(cur).get('active')
        if not prior:
            return {'ok':False,'action':'no-active-version'}
        if expected_digest is not None and expected_digest!=prior:
            return {'ok':False,'action':'version-changed','activeDigest':prior}
        docs=archived_annotated_producers(cur,prior,{})
        result=save_documents(cur,prior,docs)
        if result['activeDigest']!=prior:
            cur.execute("UPDATE public.trade_quality_state SET active=%s WHERE singleton",(result['activeDigest'],))
            result['action']='reparsed'
        return {**result,'previousDigest':prior,'checkedSources':0,'checkedRows':0}


def record_visits(cur,snapshot,committed):
    # Visits govern retry order only. A failed attempt cannot count as an official source or produce a sample.
    def official_urls(items):
        if not isinstance(items,list):
            return set()
        return {r['url'] for r in items if isinstance(r,dict) and r.get('attempts')!=0
                and isinstance(r.get('url'),str) and ARTICLE.fullmatch(r['url'])}
    docs=official_urls(snapshot.get('sources'))
    coverage=snapshot.get('coverage')
    failures=official_urls(coverage.get('failedDocuments')) if isinstance(coverage,dict) else set()
    for url in sorted(docs | failures):
        success=committed and url in docs and url not in failures
        cur.execute("""INSERT INTO public.trade_quality_visit(url,last_attempt,last_confirmed)
                       VALUES (%s,clock_timestamp(),CASE WHEN %s THEN clock_timestamp() END)
                       ON CONFLICT(url) DO UPDATE SET last_attempt=EXCLUDED.last_attempt,
                       last_confirmed=COALESCE(EXCLUDED.last_confirmed,trade_quality_visit.last_confirmed)""",(url,success))


def run(collector=None):
    with trade_store.database('write') as conn,conn.cursor() as cur:
        cur.execute('SELECT pg_try_advisory_xact_lock(%s)',(LOCK,))
        if not cur.fetchone()[0]:
            return {'ok':True,'action':'already-running'}
        cur.execute("SELECT to_regclass('public.trade_quality_state') IS NULL")
        if cur.fetchone()[0]:
            cur.execute(DDL)
        else:
            cur.execute("""SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                           AND table_name='trade_quality_state' AND column_name='failure_details')""")
            if not cur.fetchone()[0]:
                cur.execute("ALTER TABLE public.trade_quality_state ADD COLUMN IF NOT EXISTS failure_details jsonb")
        cur.execute("SELECT to_regclass('public.trade_quality_visit') IS NULL")
        if cur.fetchone()[0]:
            cur.execute(VISITS)
        cur.execute('SAVEPOINT quality_publish')
        snapshot={}
        cur.execute("SELECT active FROM public.trade_quality_state WHERE singleton")
        active=cur.fetchone()[0]
        try:
            if collector is None:
                from quality_registry import collect
                visited=()
                if active:
                    # Ignore the failed cold-start visits of legacy releases that never published those documents.
                    cur.execute("""SELECT url FROM public.trade_quality_visit WHERE last_confirmed IS NOT NULL OR
                                   last_attempt >= (SELECT min(inserted_at) FROM public.trade_quality_batch)
                                   ORDER BY last_attempt,url""")
                    visited=tuple(row[0] for row in cur.fetchall())
                snapshot=collect(checked_urls=visited)
            else:
                snapshot=collector()
            result=publish(cur,snapshot)
            record_visits(cur,snapshot,True)
            return result
        except Exception as exc:
            cur.execute('ROLLBACK TO SAVEPOINT quality_publish')
            failure=public_failure(snapshot,exc,active)
            cur.execute("""UPDATE public.trade_quality_state SET status='failed',error=%s,failure_details=%s::jsonb,
                          last_attempt=clock_timestamp(),last_failure=clock_timestamp() WHERE singleton""",
                        (failure['error'],dump(failure)))
            if active and isinstance(snapshot,dict):
                record_visits(cur,snapshot,False)
            return {'ok':False,'action':'failed',**failure}


def state(cur):
    cur.execute("SELECT to_regclass('public.trade_quality_state') IS NOT NULL AS ready")
    if not rows(cur)[0]['ready']:
        return {}
    cur.execute("""SELECT active,status,last_attempt,last_success,last_failure,error,coverage,
                   to_jsonb(s)->'failure_details' AS failure_details FROM public.trade_quality_state s WHERE singleton""")
    return next(iter(rows(cur)),{})


def recent_changes(cur):
    """Compare saved evidence snapshots. Their insertion times do not identify the operator."""
    cur.execute("""WITH recent AS (SELECT digest,inserted_at FROM public.trade_quality_batch
                                  ORDER BY inserted_at DESC,digest DESC LIMIT 5)
                SELECT r.digest,r.inserted_at,b.url,d.source,d.revision,
                    (SELECT count(*) FROM public.trade_quality_sample s WHERE s.url=b.url AND s.revision=b.revision) AS sample_count
                FROM recent r JOIN public.trade_quality_branch b USING(digest)
                JOIN public.trade_quality_document d USING(url,revision)
                ORDER BY r.inserted_at,r.digest,b.url""")
    snapshots={}
    for row in rows(cur):
        snapshot=snapshots.setdefault(row['digest'],{'at':iso(row['inserted_at']),'docs':{}})
        snapshot['docs'][row['url']]=row
    past={}
    previous=None
    events=[]
    for digest,snapshot in snapshots.items():
        docs=snapshot['docs']
        changed=[]
        for url,row in docs.items():
            old=past.get(url)
            if old and old['revision']==row['revision']:
                continue
            source=row['source']
            reason='added' if not old else 'revised' if old['source']['sha256']!=source['sha256'] else 'reparsed'
            changed.append({**source,'change':reason,'rowCount':row['sample_count'],
                            'netRows':row['sample_count']-(old['sample_count'] if old else 0)})
        total=sum(r['sample_count'] for r in docs.values())
        events.append({'recordedAt':snapshot['at'],'digest':digest,'comparedWithDigest':previous,
                       'sourceCount':len(docs),'recordCount':total,
                       'addedSources':sum(s['change']=='added' for s in changed),
                       'revisedSources':sum(s['change']=='revised' for s in changed),
                       'reparsedSources':sum(s['change']=='reparsed' for s in changed),
                       'netRows':total-sum(r['sample_count'] for r in past.values()),'sources':changed})
        past,previous=docs,digest
    return list(reversed(events[-4:]))


def status(cur):
    current=state(cur)
    active=current.get('active')
    result=dict(sourceId=SOURCE,scope=SCOPE,status=current.get('status','never'),activeDigest=active,
                lastAttempt=iso(current.get('last_attempt')),lastSuccessfulAt=iso(current.get('last_success')),
                lastFailedAt=iso(current.get('last_failure')),lastError=(
                    (current.get('failure_details') or {}).get('error','上次公开资料核对未完成，旧版未记录具体原件。')
                    if current.get('error') else None),
                lastFailure=current.get('failure_details'),coverage=current.get('coverage') or {},
                batches=0,sourceCount=0,recordCount=0,sources=[],example=None,recentChanges=[])
    if not active:
        return result
    cur.execute("""SELECT (SELECT count(*) FROM public.trade_quality_batch) AS batches,
                (SELECT count(*) FROM public.trade_quality_branch WHERE digest=%s) AS "sourceCount",
                (SELECT count(*) FROM public.trade_quality_sample s JOIN public.trade_quality_branch b USING(url,revision)
                 WHERE b.digest=%s) AS "recordCount" """,(active,active))
    result.update(rows(cur)[0])
    cur.execute("""SELECT d.source FROM public.trade_quality_document d JOIN public.trade_quality_branch b USING(url,revision)
                WHERE b.digest=%s ORDER BY d.source->>'publishedAt' DESC,d.url LIMIT 8""",(active,))
    result['sources']=[r['source'] for r in rows(cur)]
    cur.execute("""SELECT s.evidence FROM public.trade_quality_sample s JOIN public.trade_quality_branch b USING(url,revision)
                WHERE b.digest=%s ORDER BY s.evidence->'source'->>'publishedAt' DESC,s.url,s.evidence->'rowNumber',s.locator LIMIT 1""",(active,))
    example=next(iter(rows(cur)),{}).get('evidence')
    if example:
        from quality_registry import producer_name
        result['example']={k:example.get(k) for k in ('producer','product','model','result','source')}
        result['example']['producer']=producer_name(result['example']['producer'])
    result['recentChanges']=recent_changes(cur)
    return result


def lookup(company,product):
    from quality_registry import producer_name
    result=dict(status='no_exact_record',records=[],reviewSources=[],scope=SCOPE,activeDigest=None,
                lastAttempt=None,lastSuccessfulAt=None,latestSyncStatus='never')
    company,product=normalized(producer_name(company)) if isinstance(company,str) else '',normalized(product)
    if not company or not product or len(company)>180 or len(product)>180:
        return result
    try:
        with trade_store.database() as conn,conn.cursor() as cur:
            current=state(cur)
            active=current.get('active')
            result.update(activeDigest=active,lastAttempt=iso(current.get('last_attempt')),lastSuccessfulAt=iso(current.get('last_success')),
                          latestSyncStatus=current.get('status','never'))
            if not active:
                return {**result,'status':'unavailable'}
            cur.execute("""SELECT s.evidence FROM public.trade_quality_sample s JOIN public.trade_quality_branch b USING(url,revision)
                        WHERE b.digest=%s AND s.product=%s AND (s.producer=%s OR
                            (right(s.producer,1)=')' AND regexp_replace(s.producer,%s,'')=%s))
                        ORDER BY s.evidence->'source'->>'publishedAt' DESC,s.url,s.evidence->'rowNumber',s.locator""",
                        (active,product,company,PRODUCER_NOTE,company))
            hits=[dict(r['evidence'],producer=producer_name(r['evidence']['producer'])) for r in rows(cur)]
            cur.execute("""SELECT DISTINCT d.source FROM public.trade_quality_sample prev
                       JOIN public.trade_quality_branch b ON b.url=prev.url AND b.digest=%s
                       JOIN public.trade_quality_document d ON d.url=b.url AND d.revision=b.revision
                       WHERE prev.product=%s AND regexp_replace(prev.producer,%s,'')=%s AND prev.revision<>b.revision AND NOT EXISTS
                       (SELECT 1 FROM public.trade_quality_sample curr WHERE curr.url=b.url AND curr.revision=b.revision
                        AND regexp_replace(curr.producer,%s,'')=%s AND curr.product=prev.product
                        AND curr.evidence->'rowNumber'=prev.evidence->'rowNumber'
                        AND (curr.evidence->'tableIndex'=prev.evidence->'tableIndex'
                             OR curr.evidence->'tableCaption'=prev.evidence->'tableCaption')
                        AND curr.evidence->'model'=prev.evidence->'model' AND curr.evidence->'batch'=prev.evidence->'batch'
                        AND curr.evidence->'result'=prev.evidence->'result' AND curr.evidence->'failedItems'=prev.evidence->'failedItems')""",
                        (active,product,PRODUCER_NOTE,company,PRODUCER_NOTE,company))
            alerts=[{'source':r['source'],'reason':'同一公告的当前原表已变更，旧版匹配行需重查。'} for r in rows(cur)]
            if not hits and not alerts:
                return result
            # An explicitly referenced correction applies only to its named notice.
            urls={e['source']['url'] for e in hits}
            titles={normalized(e['source']['title']) for e in hits}
            cur.execute("""SELECT d.review FROM public.trade_quality_document d JOIN public.trade_quality_branch b USING(url,revision)
                       WHERE b.digest=%s AND jsonb_array_length(d.review)>0 ORDER BY d.source->>'publishedAt' DESC,d.url""",(active,))
            for row in rows(cur):
                for note in row['review']:
                    if not re.search('更正|修订|撤回',note['reason']):
                        continue
                    targets=note.get('affectedUrls') or []
                    names=note.get('affectedTitles') or []
                    if (urls.intersection(targets) or titles.intersection(normalized(t) for t in names) or
                            hits and not targets and not names):
                        alerts.append(note)
            return {**result,'status':'review_original' if alerts else 'matched','records':hits,'reviewSources':alerts}
    except trade_store.CatalogUnavailable:
        return {**result,'status':'unavailable','latestSyncStatus':'unavailable'}
