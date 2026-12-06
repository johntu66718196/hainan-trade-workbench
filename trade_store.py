"""Versioned public trade catalogue. The public website uses a read-only PostgreSQL login."""
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
import re
import unicodedata
from local_runtime import windows_state
from goods_names import heading_clues, match_basis
import tariff_annotations
import rate_evidence
import notice_evidence

try:
    import psycopg2
    from psycopg2.extras import RealDictCursor, execute_values
except ImportError:
    # The read-only site and tests run without the driver; database() reports it when needed.
    psycopg2 = RealDictCursor = execute_values = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS trade_source (
 key text PRIMARY KEY, label text NOT NULL, direction text NOT NULL,
 active_digest text, last_attempt timestamptz, last_ok timestamptz, state text NOT NULL DEFAULT 'snapshot',
 message text NOT NULL DEFAULT '', pinned boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS trade_revision (
 source text NOT NULL REFERENCES trade_source(key), digest text NOT NULL, edition text NOT NULL,
 url text NOT NULL, loaded_at timestamptz NOT NULL DEFAULT now(), row_count int NOT NULL,
 PRIMARY KEY(source,digest)
);
CREATE TABLE IF NOT EXISTS trade_item (
 source text NOT NULL, digest text NOT NULL, ref text PRIMARY KEY, line_key text NOT NULL,
 code text NOT NULL, title text NOT NULL, detail text NOT NULL, url text NOT NULL, page int,
 UNIQUE(source,digest,line_key), FOREIGN KEY(source,digest) REFERENCES trade_revision(source,digest)
);
CREATE INDEX IF NOT EXISTS trade_item_version_code ON trade_item(source,digest,code text_pattern_ops);
CREATE TABLE IF NOT EXISTS trade_check (
 id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), source text NOT NULL,
 status text NOT NULL, digest text, message text NOT NULL
);
"""


class CatalogUnavailable(RuntimeError):
    pass


def dsn(role):
    key = 'HAINAN_TRADE_PG_' + role.upper()
    value = os.getenv(key, '')
    if value:
        return value
    if os.name == 'nt' and os.getenv('LOCALAPPDATA'):
        path = windows_state(Path('trade-db-v1')/(role+'.env'))
        if path.is_file():
            line = path.read_text('utf-8').strip()
            if line.startswith(key+'='):
                return line.partition('=')[2]
    raise CatalogUnavailable('公开资料库尚未连接')


@contextmanager
def database(role='read'):
    if psycopg2 is None:
        raise CatalogUnavailable('缺少 PostgreSQL 驱动')
    try:
        conn = psycopg2.connect(dsn(role), connect_timeout=4, application_name='hainan-trade-'+role,
                                options='-c statement_timeout=20000' if role=='read' else '-c statement_timeout=120000')
    except psycopg2.Error:
        raise CatalogUnavailable('公开资料库暂时不可用') from None
    try:
        if role == 'read':
            conn.set_session(isolation_level="REPEATABLE READ",readonly=True)
        yield conn
        conn.commit()
    except psycopg2.Error:
        if role == 'read':
            raise CatalogUnavailable('公开资料查询暂未完成') from None
        raise
    finally:
        conn.close()


def record_check(cur, source, status, digest, message):
    cur.execute("INSERT INTO trade_check(source,status,digest,message) VALUES(%s,%s,%s,%s)",
                (source,status,digest,message))
    cur.execute("""UPDATE trade_source SET state=%s,last_attempt=now(),message=%s,
        last_ok=CASE WHEN %s='verified' THEN now() ELSE last_ok END WHERE key=%s""",
                (status, message, status, source))


def install_revision(cur, key, label, direction, digest, edition, url, rows, *, verified):
    if not re.fullmatch('[a-f0-9]{64}', digest) or not rows or len({r['key'] for r in rows}) != len(rows):
        raise ValueError('资料版本摘要、主键或行数无效')
    cur.execute("""INSERT INTO trade_source(key,label,direction) VALUES(%s,%s,%s)
                   ON CONFLICT(key) DO NOTHING""", (key,label,direction))
    cur.execute("SELECT active_digest,pinned FROM trade_source WHERE key=%s FOR UPDATE", (key,))
    active, pinned = cur.fetchone()
    cur.execute("""INSERT INTO trade_revision(source,digest,edition,url,row_count) VALUES(%s,%s,%s,%s,%s)
            ON CONFLICT DO NOTHING RETURNING digest""", (key,digest,edition,url,len(rows)))
    if cur.fetchone():
        values=[]
        for row in rows:
            ref = hashlib.sha256((key+'|'+digest+'|'+row['key']).encode()).hexdigest()[:32]
            values.append((key,digest,ref,row['key'],row.get('code',''), row['title'],row.get('detail',''),
                           row.get('url') or url,row.get('page')))
        execute_values(cur,"INSERT INTO trade_item(source,digest,ref,line_key,code,title,detail,url,page) VALUES %s",values,page_size=500)
    if active is None or (verified and not pinned):
        cur.execute("UPDATE trade_source SET active_digest=%s WHERE key=%s",(digest,key))
    if verified:
        record_check(cur,key,'pinned' if pinned else 'verified',digest,'已核对官方文件')
    elif active is None:
        record_check(cur,key,'snapshot',digest,'已导入归档版本，等待在线复核')


META = """SELECT s.key,s.label,s.direction,s.state,s.pinned,s.last_attempt,s.last_ok,s.message,
                 v.digest,v.edition,coalesce(v.row_count,0) AS row_count FROM trade_source s LEFT JOIN trade_revision v
                 ON (v.source,v.digest)=(s.key,s.active_digest) ORDER BY s.key"""


def freshness(row):
    if row.get('pinned'):
        return '已回退至指定历史版本'
    if not row.get('edition'):
        return '尚未取得可用快照'
    if row['state'] == 'changed':
        return '官方文件变化，展示上一已解析版本'
    if row['state'] == 'failed':
        return '最近一次官网核对失败，展示存档'
    if row['key'] in ('tariff','provisional','licence-import','licence-export') and row['edition'].isdigit() and datetime.now(timezone.utc).year > int(row['edition']):
        return '历史年度版本，须按业务日期核查'
    checked = row['last_ok']
    if row['state']=='verified' and checked and (datetime.now(timezone.utc)-checked).total_seconds()<36*3600:
        return '近期已核对官方原件'
    return '存档版本，须核对业务日期'


def catalog_meta(cur):
    cur.execute(META)
    sources = cur.fetchall()
    checks = [r['last_ok'] for r in sources if r['last_ok']]
    return {'backend':'PostgreSQL','rows':sum(r['row_count'] for r in sources),
            'checkedAt':max(checks).isoformat() if checks else None,
            'sources':[{'id':r['key'],'title':r['label'],'rows':r['row_count'],'edition':r['edition'],
                        'digest':r['digest'],'freshness':freshness(r),
                        'status':r['state'],'lastAttempt':r['last_attempt'].isoformat() if r['last_attempt'] else None,
                        'checkedAt':r['last_ok'].isoformat() if r['last_ok'] else None} for r in sources]}


ACTIVE = """ FROM trade_item i JOIN trade_source s ON (i.source,i.digest)=(s.key,s.active_digest)
              JOIN trade_revision v ON (v.source,v.digest)=(i.source,i.digest) """
COLUMNS = """i.ref,i.code,i.title,i.detail,i.url,i.page,i.digest,s.key,s.label,s.state,s.pinned,s.last_ok,v.edition,
    (SELECT active_digest FROM trade_source WHERE key='provisional' AND state='verified' AND NOT pinned
     AND last_ok >= now()-interval '36 hours') AS provisional_digest"""


def item(row, rates=None):
    result = {**{k:row[k] for k in ('ref','code','title','detail','url','page','edition')},
              'kind':row['label'],'sourceId':row['key'],'sourceDigest':row['digest'],'freshness':freshness(row)}
    if (row['state']=='verified' and not row['pinned'] and row.get('last_ok')
            and (datetime.now(timezone.utc)-row['last_ok']).total_seconds() <= 36*3600):
        return tariff_annotations.enrich(result,row.get('provisional_digest'),(rates or {}).get(row['code']))
    return result


def items_with_rates(cur, rows, direction='all'):
    if direction == 'export':
        result = []
        for row in rows:
            if row['key'] == 'tariff':
                record = item({**row, 'detail':'此页可核对商品编码和品名。出口应另查出口税率及相应监管要求。'})
            else:
                record = item(row)
            result.append(record)
        return result
    candidates = [r for r in rows if r['key']=='tariff' and r['state']=='verified' and not r['pinned']
                  and r['detail'].startswith(tariff_annotations.MISSING) and r.get('provisional_digest')]
    rates = {}
    if candidates:
        first = candidates[0]
        rates = rate_evidence.for_codes(cur,first['digest'],first['provisional_digest'],[r['code'] for r in candidates])
    return [item(r,rates) for r in rows]


def name_candidates(cur, query):
    clues = heading_clues(query)
    if not clues:
        return {}
    prefixes = sorted({clue.heading+'%' for clue in clues})
    cur.execute("SELECT i.code,i.title "+ACTIVE+"WHERE s.key='tariff' AND i.code LIKE ANY(%s)", (prefixes,))
    return {row['code']:basis for row in cur.fetchall()
            if (basis:=match_basis(clues,row['code'],row['title'],query))}


def search(query, direction='all'):
    q = unicodedata.normalize('NFKC', query).strip()
    if len(q)>80 or (q and len(q)<2) or direction not in ('all','import','export'):
        raise ValueError('请输入至少两个字的公开品名或商品编码，并选择查询方向。')
    if q.isascii() and q.isdigit() and len(q) not in (4,6,8,10):
        raise ValueError('商品编码可输入 4、6、8 或 10 位。')
    with database() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        meta = catalog_meta(cur)
        rows=[]
        if q:
            params={'q':q, 'prefix':q+'%', 'dir':direction}
            reasons={}
            if q.isascii() and q.isdigit():
                match="""(i.code LIKE %(prefix)s OR (length(%(q)s)=10 AND i.code=left(%(q)s,8)))"""
                rank="CASE WHEN i.code=%(q)s THEN 0 ELSE 1 END"
            else:
                # Official headings can contain full-width parentheses, even when pasted verbatim.
                title="lower(normalize(i.title,NFKC))"
                detail="lower(normalize(i.detail,NFKC))"
                needle="lower(%(q)s)"
                match=f"(strpos({title},{needle})>0 OR strpos({detail},{needle})>0)"
                rank=f"CASE WHEN {title}={needle} THEN 0 WHEN strpos({title},{needle})>0 THEN 1 ELSE 2 END"
                reasons=name_candidates(cur,q)
                if reasons:
                    # Expand only annual tariff headings, never a licence, rate supplement
                    # or policy notice merely because it refers to a similar product.
                    params['candidates']=list(reasons)
                    licence_scope=f"(s.key NOT IN ('licence-import','licence-export') OR strpos({title},{needle})>0 OR left(i.code,8)=ANY(%(candidates)s))"
                    match=f"((s.key='tariff' AND i.code=ANY(%(candidates)s)) OR (s.key<>'tariff' AND {match} AND {licence_scope}))"
            cur.execute("WITH hits AS (SELECT "+COLUMNS+", "+rank+" AS score, row_number() OVER (PARTITION BY s.key ORDER BY "+rank+
                        ",length(i.title),i.code,i.line_key) AS n "+ACTIVE+"WHERE "+match+
                        " AND (%(dir)s='all' OR s.direction IN ('both',%(dir)s))) SELECT * FROM hits WHERE n<=8 ORDER BY n,score,key LIMIT 40",
                        params)
            rows=items_with_rates(cur,cur.fetchall(),direction)
            for row in rows:
                if row['sourceId']=='tariff' and row['code'] in reasons:
                    row.update(matchType='candidate',matchBasis=reasons[row['code']])
                    if row['page'] and row['url'].split('#',1)[0].lower().endswith('.pdf'):
                        row['pageUrl']=row['url'].split('#',1)[0]+'#page='+str(row['page'])
            notices=[r for r in rows if r['sourceId']=='tariff-notices']
            if notices:
                by_ref=notice_evidence.for_items(cur,notices)
                for notice in notices:
                    if notice['ref'] in by_ref:
                        notice['noticeEvidence']=by_ref[notice['ref']]
    return {'ok':True,'items':rows,'catalog':meta,
            'notice':'编码前缀或品名匹配仅供筛选。请按规格、用途、申报方向、原产地和业务日期查原文；未命中不等于免证或零税率。'}


def find_ref(ref, direction='all'):
    if not isinstance(ref,str) or not re.fullmatch('[a-f0-9]{32}',ref):
        raise ValueError('资料引用无效。')
    if direction not in ('all','export','import'):
        raise ValueError('请选择有效的查询方向。')
    with database() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT "+COLUMNS+ACTIVE+"WHERE i.ref=%s AND (%s='all' OR s.direction IN ('both',%s))",(ref,direction,direction))
        row=cur.fetchone()
        if not row:
            return None
        selected=items_with_rates(cur,[row],direction)[0]
        if selected['sourceId']=='tariff-notices':
            evidence=notice_evidence.for_item(cur,selected)
            if evidence:
                selected['noticeEvidence']=evidence
        return selected
