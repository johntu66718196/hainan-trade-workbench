"""Publish independently reproduced tariff columns atomically for one verified pair of official PDFs."""
import hashlib
import json
import re
from collections import Counter

import tariff_annotations


PARSER_VERSION = '2026-double-source/1'
LOCK = 513005016
DDL = """
CREATE TABLE IF NOT EXISTS trade_rate_publication (
 annual_digest text NOT NULL, provisional_digest text NOT NULL, parser_version text NOT NULL,
 annual_source text NOT NULL DEFAULT 'tariff' CHECK(annual_source='tariff'),
 provisional_source text NOT NULL DEFAULT 'provisional' CHECK(provisional_source='provisional'),
 rows_verified integer NOT NULL CHECK(rows_verified>0), result_digest text NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(annual_digest,provisional_digest,parser_version),
 FOREIGN KEY(annual_source,annual_digest) REFERENCES trade_revision(source,digest),
 FOREIGN KEY(provisional_source,provisional_digest) REFERENCES trade_revision(source,digest)
);
CREATE TABLE IF NOT EXISTS trade_rate_evidence (
 annual_digest text NOT NULL, provisional_digest text NOT NULL, parser_version text NOT NULL,
 code text NOT NULL CHECK(code ~ '^[0-9]{8}$'), annual_page integer NOT NULL CHECK(annual_page>0),
 provisional_page integer NOT NULL CHECK(provisional_page>0), entry integer NOT NULL CHECK(entry>0),
 name text NOT NULL, mfn text NOT NULL, temporary text NOT NULL, general text NOT NULL,
 PRIMARY KEY(annual_digest,provisional_digest,parser_version,code),
 FOREIGN KEY(annual_digest,provisional_digest,parser_version)
   REFERENCES trade_rate_publication(annual_digest,provisional_digest,parser_version)
);
GRANT SELECT ON trade_rate_publication,trade_rate_evidence TO catalog_read;
"""
ROW_SELECT = """WITH requested(annual_digest,provisional_digest,parser_version) AS (VALUES (%s::text,%s::text,%s::text)),
    allowed AS MATERIALIZED (SELECT q.* FROM requested q WHERE (SELECT count(*) FROM trade_source s
        JOIN LATERAL (SELECT c.digest,c.status FROM trade_check c WHERE c.source=s.key ORDER BY c.id DESC LIMIT 1) last ON true
        WHERE (s.key,s.active_digest) IN (('tariff',q.annual_digest),('provisional',q.provisional_digest))
          AND s.state='verified' AND NOT s.pinned AND last.status='verified' AND last.digest=s.active_digest)=2)
    SELECT e.code,e.annual_page,e.provisional_page,e.entry,e.name,e.mfn,e.temporary,e.general,p.published_at,p.result_digest
    FROM allowed JOIN trade_rate_evidence e USING(annual_digest,provisional_digest,parser_version)
    JOIN trade_rate_publication p USING(annual_digest,provisional_digest,parser_version) WHERE true """


def _rows(cur):
    names = [col[0] for col in cur.description]
    return [row if isinstance(row,dict) else dict(zip(names,row)) for row in cur.fetchall()]


def _ready(cur):
    cur.execute("""SELECT to_regclass('trade_rate_publication') IS NOT NULL AND
                  to_regclass('trade_rate_evidence') IS NOT NULL AS ready""")
    return _rows(cur)[0]['ready']


def _active(cur, *, lock=False):
    pack=tariff_annotations.load()
    cur.execute("""SELECT s.key,v.digest,v.edition,v.url,last.status,last.digest AS observed
        FROM trade_source s JOIN trade_revision v ON (s.key,s.active_digest)=(v.source,v.digest)
        JOIN LATERAL (SELECT c.status,c.digest FROM trade_check c WHERE c.source=s.key ORDER BY c.id DESC LIMIT 1) last ON true
        WHERE s.key IN ('tariff','provisional') AND s.state='verified' AND NOT s.pinned ORDER BY s.key"""
        + (' FOR SHARE OF s' if lock else ''))
    actual={r['key']:r for r in _rows(cur)}
    for key,part in [('tariff','annual'),('provisional','provisional')]:
        r=actual.get(key)
        expected=pack[part]
        if (not r or r['edition']!='2026' or r['status']!='verified' or r['url']!=expected['url']
                or r['digest']!=expected['digest'] or r['observed']!=r['digest']):
            return None
    return pack['annual']['digest'],pack['provisional']['digest']


def _item(row):
    return dict(annualPage=row['annual_page'],provisionalPage=row['provisional_page'],entry=row['entry'],
                name=row['name'],mfn=row['mfn'],temporary=row['temporary'],general=row['general'],
                publishedAt=row['published_at'].isoformat())


def for_codes(cur,annual_digest,provisional_digest,codes):
    requested=sorted({c for c in codes if isinstance(c,str) and re.fullmatch(r'[0-9]{8}',c)})
    pair=(annual_digest,provisional_digest)
    if not requested or not all(pair) or not _ready(cur) or _active(cur)!=pair:
        return {}
    cur.execute(ROW_SELECT+' AND e.code=ANY(%s)',(*pair,PARSER_VERSION,requested))
    return {row['code']:_item(row) for row in _rows(cur)}


def status(cur):
    pair=_active(cur)
    state=dict(active=bool(pair),annualDigest=pair[0] if pair else None,provisionalDigest=pair[1] if pair else None,
               edition='2026' if pair else None,publicationDigest=None,count=0,codes=[],sampleCode=None,lastPublishedAt=None,recent=[])
    if not pair or not _ready(cur):
        return state
    cur.execute(ROW_SELECT+' ORDER BY e.code',(*pair,PARSER_VERSION))
    rows=_rows(cur)
    if not rows:
        return state
    codes=[r['code'] for r in rows]
    # The publication is a single transaction; all rows share its timestamp.
    # Prefer new material in the examples and keep the established sample link stable.
    seeds=tariff_annotations.load()['rows']
    recent=sorted(rows,key=lambda r:(r['code'] in seeds,r['code']))[:4]
    return {**state,'count':len(rows),'codes':codes,'sampleCode':'84819010' if '84819010' in codes else codes[0],
            'publicationDigest':rows[0]['result_digest'],'lastPublishedAt':rows[0]['published_at'].isoformat(),'recent':[dict(code=r['code'],**_item(r)) for r in recent]}


def _candidates(cur,digest):
    cur.execute("""SELECT code,page FROM trade_item WHERE source='tariff' AND digest=%s
        AND detail LIKE '税率列须查原页%%' AND code ~ '^[0-9]{8}$' AND page>0""",(digest,))
    rows=_rows(cur)
    counts=Counter(r['code'] for r in rows)
    return {r['code']:r['page'] for r in rows if counts[r['code']]==1}


def _validate(cur,pair,candidates,records):
    seeds=tariff_annotations.load()['rows']
    if any(records.get(code)!=row for code,row in seeds.items()):
        raise ValueError('两份官方 PDF 未能重现既有逐页样本，保留已发布记录。')
    cur.execute("""SELECT code,page,line_key,title,detail FROM trade_item WHERE source='provisional'
        AND digest=%s AND code=ANY(%s)""",(pair[1],list(records)))
    indexed=_rows(cur)
    counts=Counter(r['code'] for r in indexed)
    entries={r['code']:r for r in indexed}
    for code,r in records.items():
        stored=entries.get(code)
        if (not re.fullmatch(r'[0-9]{8}',code) or not stored or counts[code]!=1 or not candidates.get(code)
                or r['annualPage']!=candidates[code] or r['provisionalPage']!=stored['page']
                or str(r['entry'])!=stored['line_key'] or r['name']!=stored['title']
                or not all(isinstance(r[k],str) and re.fullmatch(tariff_annotations.NUMBER,r[k]) for k in ('mfn','general','temporary'))):
            raise ValueError('税号、税率、页码、项号或品名与已核目录不相符，整轮未发布。')
        prefix=f"附表第 {r['entry']} 项，表列最惠国税率 {r['mfn']}%，进口暂定税率 {r['temporary']}%。"
        if not stored['detail'].startswith(prefix):
            raise ValueError('暂定表税率或适用范围不能与当前目录相互核对，整轮未发布。')


def run(annual_bytes,provisional_bytes):
    """Called by the daily writer with already downloaded originals. No network or visitor-triggered writes."""
    from trade_store import database
    import rate_crosscheck
    if not all(isinstance(x,bytes) and x for x in (annual_bytes,provisional_bytes)):
        raise ValueError('未取得本轮两份完整官方 PDF。')
    observed=tuple(hashlib.sha256(x).hexdigest() for x in (annual_bytes,provisional_bytes))
    with database('write') as conn, conn.cursor() as cur:
        cur.execute('SELECT pg_try_advisory_xact_lock(%s) AS locked',(LOCK,))
        if not _rows(cur)[0]['locked']:
            return dict(ok=True,action='already-running',verified=0,added=0)
        pair=_active(cur,lock=True)
        if not pair:
            return dict(ok=False,action='inactive-sources',verified=0,added=0)
        if pair!=observed:
            raise ValueError('本轮取得的 PDF 摘要与两份正在生效的官方目录版本不符。')
        if not _ready(cur):
            cur.execute(DDL)
        cur.execute("""SELECT rows_verified FROM trade_rate_publication
            WHERE (annual_digest,provisional_digest,parser_version)=(%s,%s,%s)""",(*pair,PARSER_VERSION))
        existing=_rows(cur)
        if existing:
            return dict(ok=True,action='unchanged',verified=existing[0]['rows_verified'],added=0)
        candidates=_candidates(cur,pair[0])
        records=rate_crosscheck.calculate(annual_bytes,provisional_bytes,candidates)
        _validate(cur,pair,candidates,records)
        manifest=hashlib.sha256(json.dumps(records,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
        cur.execute("""INSERT INTO trade_rate_publication(annual_digest,provisional_digest,parser_version,rows_verified,result_digest)
            VALUES(%s,%s,%s,%s,%s)""",(*pair,PARSER_VERSION,len(records),manifest))
        from psycopg2.extras import execute_values
        values=[(*pair,PARSER_VERSION,code,r['annualPage'],r['provisionalPage'],r['entry'],r['name'],r['mfn'],r['temporary'],r['general'])
                for code,r in sorted(records.items())]
        execute_values(cur,"""INSERT INTO trade_rate_evidence(
            annual_digest,provisional_digest,parser_version,code,annual_page,provisional_page,entry,name,mfn,temporary,general)
            VALUES %s""",values,page_size=500)
        return dict(ok=True,action='published',verified=len(records),added=len(records))
