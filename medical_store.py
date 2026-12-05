"""Versioned public Hainan device notices; only the daily collector writes."""
import hashlib
import json
import re
from datetime import date, datetime

import medical_registry as registry
import trade_store

SOURCE = 'hainan-device-registry'
SCOPE = registry.COVERAGE
LOCK = 81640516
DDL = """
CREATE TABLE IF NOT EXISTS public.trade_medical_batch(
  digest text PRIMARY KEY, snapshot jsonb NOT NULL, manifest jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE IF NOT EXISTS public.trade_medical_fact(
  id text PRIMARY KEY, company text NOT NULL, product text NOT NULL,
  certificate text NOT NULL, evidence jsonb NOT NULL);
CREATE INDEX IF NOT EXISTS trade_medical_identity ON public.trade_medical_fact(company,product,certificate);
CREATE INDEX IF NOT EXISTS trade_medical_certificate ON public.trade_medical_fact(certificate);
CREATE TABLE IF NOT EXISTS public.trade_medical_batch_fact(
  digest text NOT NULL REFERENCES public.trade_medical_batch(digest),
  id text NOT NULL REFERENCES public.trade_medical_fact(id), PRIMARY KEY(digest,id));
CREATE TABLE IF NOT EXISTS public.trade_medical_state(
  singleton bool PRIMARY KEY CHECK(singleton), active text REFERENCES public.trade_medical_batch(digest),
  status text NOT NULL DEFAULT 'never', last_attempt timestamptz, last_success timestamptz,
  last_failure timestamptz, error text);
INSERT INTO public.trade_medical_state(singleton) VALUES(true) ON CONFLICT DO NOTHING;
GRANT SELECT ON public.trade_medical_batch,public.trade_medical_fact,public.trade_medical_batch_fact,
  public.trade_medical_state TO catalog_read;
"""


def dump(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def digest(value):
    def identity(node):
        if isinstance(node, dict):
            return {k: identity(v) for k,v in node.items() if k != 'checkedAt'}
        if isinstance(node, list):
            return [identity(v) for v in node]
        return node
    return hashlib.sha256(dump(identity(value)).encode('utf-8')).hexdigest()


def objects(cur):
    cols = [desc[0] for desc in cur.description]
    return [row if isinstance(row, dict) else dict(zip(cols, row)) for row in cur.fetchall()]


def validate(snapshot):
    coverage = snapshot['coverage']
    if not coverage['windowComplete'] or not coverage['usable'] or coverage['failedDocuments']:
        reasons = [str(row['reason'])[:100] for row in coverage['failedDocuments'][:4]]
        raise ValueError('本次药监公告窗口未核齐。' + '；'.join(reasons))
    index = snapshot['index']
    if (coverage['state'] != 'partial' or index['url'] != registry.INDEX
        or not re.fullmatch('[0-9a-f]{64}', index['sha256']) or not index['articleCount']):
        raise ValueError('索引范围或摘要缺失。')
    approval = snapshot['latestApproval']
    docs = [approval, *snapshot['reviewedChanges']]
    if len(docs) > 1 + registry.REVIEW_CAP:
        raise ValueError('来源数超过本次采集窗口。')
    official = {}
    for doc in docs:
        if (not registry.ARTICLE.fullmatch(doc['url']) or not doc['title'] or
            not re.fullmatch('[0-9a-f]{64}', doc['sha256']) or doc['url'] in official):
            raise ValueError('正文来源、标题或摘要错误。')
        date.fromisoformat(doc['publishedAt'])
        if datetime.fromisoformat(doc['checkedAt']).tzinfo is None:
            raise ValueError('取证时间缺失时区。')
        official[doc['url']] = doc
    registered = []
    for event in snapshot['events']:
        src = event['source']
        if (official.get(src['url']) != src or not event['company'] or not event['product']
            or not event['role'] or not re.fullmatch(registry.CERT, event['certificate'])):
            raise ValueError('公开事件与本轮原件不一致。')
        if event['event'] == 'registered' and src == approval:
            row = dict(zip(event['header'], event['cells']))
            if (len(event['header']) != len(event['cells']) or row.get('注册人名称') != event['company']
                or row.get('产品名称') != event['product'] or row.get('注册证编号') != event['certificate']
                or row.get('序号') != str(event['rowNumber']) or event['role'] != '注册人'):
                raise ValueError('批准表行与证据字段不符。')
            registered.append(event)
        elif event['event'] == 'cancelled' and src != approval and event.get('excerpt'):
            if any(registry.normalized(text) not in registry.normalized(event['excerpt'])
                   for text in (event['company'], event['product'], event['certificate'])):
                raise ValueError('注销原文与公开事件不符。')
        else:
            raise ValueError('公开事件缺少对应正文。')
    if not registered or len(set(digest(e) for e in snapshot['events'])) != len(snapshot['events']):
        raise ValueError('批准表缺失或出现重复事件。')
    if any(official.get(note['source']['url']) != note['source'] for note in snapshot['review']):
        raise ValueError('异动核查缺少原件出处。')
    return docs, registered


def publish(cur, incoming):
    docs, registered = validate(incoming)
    cur.execute("""SELECT s.active,b.snapshot FROM public.trade_medical_state s
                   LEFT JOIN public.trade_medical_batch b ON b.digest=s.active WHERE singleton""")
    prior, previous = cur.fetchone()
    merged = registry.merge_snapshots(previous, incoming)
    version = digest(merged)
    if prior != version:
        example = {k:registered[0][k] for k in ('company','product','certificate')}
        manifest = {'scope':SCOPE,'coverage':incoming['coverage'], 'index':incoming['index'],
                    'sources':docs, 'sourceCount':len(docs), 'approvalCount':len(registered),
                    'cancellationCount':sum(e['event']=='cancelled' for e in incoming['events']),
                    'historicalCancellations':sum(e['event']=='cancelled' for e in merged['events']),
                    'example':example,'unreadChanges':len(incoming['unreadChanges'])}
        cur.execute("""INSERT INTO public.trade_medical_batch(digest,snapshot,manifest)
                       VALUES(%s,%s::jsonb,%s::jsonb) ON CONFLICT DO NOTHING RETURNING digest""",
                    (version,dump(merged),dump(manifest)))
        if cur.fetchone():
            facts = [(digest(e), registry.normalized(e['company']), registry.normalized(e['product']),
                      e['certificate'],dump(e)) for e in merged['events']]
            trade_store.execute_values(cur,"""INSERT INTO public.trade_medical_fact(id,company,product,certificate,evidence)
                                     VALUES %s ON CONFLICT DO NOTHING""", facts)
            trade_store.execute_values(cur,"INSERT INTO public.trade_medical_batch_fact(digest,id) VALUES %s",
                                      [(version,e[0]) for e in facts])
    cur.execute("""UPDATE public.trade_medical_state SET active=%s,status='ok',last_attempt=clock_timestamp(),
                   last_success=clock_timestamp(),error=NULL WHERE singleton""",(version,))
    return {'ok':True, 'action':'unchanged' if prior==version else 'published','activeDigest':version,
            'sourceCount':len(docs),'approvalCount':len(registered),'cancellationCount':
            sum(e['event']=='cancelled' for e in incoming['events'])}


def run(collector=None):
    """Run one bounded, atomic refresh independently of customs catalogue writes."""
    with trade_store.database('write') as conn, conn.cursor() as cur:
        cur.execute('SELECT pg_try_advisory_xact_lock(%s)',(LOCK,))
        if not cur.fetchone()[0]:
            return {'ok':True,'action':'already-running'}
        cur.execute("SELECT to_regclass('public.trade_medical_state') IS NULL")
        if cur.fetchone()[0]:
            cur.execute(DDL)
        cur.execute('SAVEPOINT medical_publish')
        try:
            return publish(cur,(collector or registry.collect)())
        except Exception as exc:
            cur.execute('ROLLBACK TO SAVEPOINT medical_publish')
            error = str(exc)[:360] if type(exc) is ValueError else '官网取证或药监批次写入未完成。'
            cur.execute("""UPDATE public.trade_medical_state SET status='failed',error=%s,
                           last_attempt=clock_timestamp(),last_failure=clock_timestamp() WHERE singleton""",(error,))
            return {'ok':False,'action':'failed','error':error}


def empty_status():
    return {'sourceId':SOURCE,'status':'never','activeDigest':None,'lastAttempt':None,'lastSuccessfulAt':None,
            'lastFailedAt':None,'lastError':None,'batches':0,'coverage':{'state':'partial','windowComplete':False},
            'sourceCount':0,'approvalCount':0,'cancellationCount':0,'historicalCancellations':0,
            'scope':SCOPE,'sources':[],'example':None}


def state(cur):
    cur.execute("SELECT to_regclass('public.trade_medical_state') IS NOT NULL AS ready")
    if not objects(cur)[0]['ready']:
        return None
    cur.execute("""SELECT active,status,last_attempt,last_success,last_failure,error
                   FROM public.trade_medical_state WHERE singleton""")
    return next(iter(objects(cur)), None)


def iso(value):
    return value.isoformat() if value else None


def status(cur):
    result = empty_status()
    current = state(cur)
    if current is None:
        return result
    result.update(status=current['status'],activeDigest=current['active'],lastAttempt=iso(current['last_attempt']),
                  lastSuccessfulAt=iso(current['last_success']),lastFailedAt=iso(current['last_failure']),
                  lastError=current['error'])
    if current['active']:
        cur.execute("""SELECT manifest,(SELECT count(*) FROM public.trade_medical_batch) AS batches
                       FROM public.trade_medical_batch WHERE digest=%s""",(current['active'],))
        row = objects(cur)[0]
        result.update(row['manifest'], batches=row['batches'])
    return result


def lookup(company, product):
    result = {'status':'no_exact_record','records':[],'conflictingRecords':[],'reviewSources':[],
              'scope':SCOPE,'activeDigest':None,'lastAttempt':None,'lastSuccessfulAt':None,'latestSyncStatus':'never'}
    if not isinstance(company,str) or not isinstance(product,str):
        return result
    company, product = registry.normalized(company), registry.normalized(product)
    if not re.fullmatch(registry.FIRM,company) or not 1 <= len(product) <= 180:
        return result
    try:
        with trade_store.database() as conn, conn.cursor() as cur:
            current = state(cur)
            if not current:
                return {**result,'status':'unavailable'}
            result.update(activeDigest=current['active'],lastAttempt=iso(current['last_attempt']),lastSuccessfulAt=iso(current['last_success']),
                          latestSyncStatus=current['status'])
            version = current['active']
            if not version:
                return {**result,'status':'unavailable'}
            cur.execute("""SELECT DISTINCT f.certificate FROM public.trade_medical_fact f
                           JOIN public.trade_medical_batch_fact b ON b.id=f.id
                           WHERE b.digest=%s AND f.company=%s AND f.product=%s""",(version,company,product))
            certificates = [r[0] for r in cur.fetchall()]
            if not certificates:
                return result
            cur.execute("""SELECT f.evidence FROM public.trade_medical_fact f
                           JOIN public.trade_medical_batch_fact b ON b.id=f.id
                           WHERE b.digest=%s AND f.certificate=ANY(%s) ORDER BY f.evidence->'source'->>'publishedAt',f.id""",
                        (version,certificates))
            events = [r[0] for r in cur.fetchall()]
            cur.execute("SELECT snapshot->'review' FROM public.trade_medical_batch WHERE digest=%s",(version,))
            snapshot = {'events':events,'review':cur.fetchone()[0],'scope':SCOPE}
            return {**result, **registry.match(snapshot,company,product)}
    except trade_store.CatalogUnavailable:
        return {**result,'status':'unavailable','latestSyncStatus':'unavailable'}
