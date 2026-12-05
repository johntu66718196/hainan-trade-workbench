"""Review public catalogue coverage. Only the offline writer may store review receipts."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import re
from urllib.parse import urlsplit
from uuid import UUID

import harness_runtime
import trade_store
import tariff_annotations
import rate_evidence
import notice_evidence


PLUGINS = {
    'tariff': '税则税率列解析', 'provisional': '暂定税率适用范围',
    'licence-import': '进口许可证目录', 'licence-export': '出口许可证目录',
    'licence-notices': '许可证公告索引', 'tariff-notices': '关税政策公告索引',
    'industry': '海南鼓励类产业目录', 'foreign': '鼓励外商投资产业目录',
    'national': '产业结构调整目录',
}
OFFICIAL_HOSTS = {'gss.mof.gov.cn', 'www.mof.gov.cn', 'www.ndrc.gov.cn',
                  'zfxxgk.ndrc.gov.cn', 'xkzj.mofcom.gov.cn', 'www.mofcom.gov.cn'}
TOOL = 'read_catalog_change'
WRITER_LOCK = 513005014
SYNC_LOCK = 513005013  # trade_sync.LOCK; excludes activation of a different catalogue mid-insert.
TABLE = 'public.trade_evolution_review'
DDL = """
CREATE TABLE IF NOT EXISTS public.trade_evolution_review (
    fingerprint text PRIMARY KEY CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
    source text NOT NULL, digest text NOT NULL, edition text NOT NULL,
    run_id uuid NOT NULL UNIQUE,
    reviewed_at timestamptz NOT NULL DEFAULT now(), review jsonb NOT NULL,
    FOREIGN KEY(source,digest) REFERENCES trade_revision(source,digest)
);
GRANT SELECT ON public.trade_evolution_review TO catalog_read;
"""


def initialize():
    with trade_store.database('write') as conn, conn.cursor() as cur:
        cur.execute(DDL)


def _official(url):
    try:
        p = urlsplit(url or '')
        return url if p.scheme == 'https' and p.netloc.lower() in OFFICIAL_HOSTS else None
    except ValueError:
        return None


def _candidate(source, facts):
    sid, count = source['id'], source['rows']
    if not count or not source['edition'] or not re.fullmatch('[a-f0-9]{64}', source['digest'] or ''):
        return None
    state = source['status']
    if state in ('changed', 'failed', 'snapshot', 'pinned'):
        label, fact, check = {
            'changed': ('核对新原件', '采集器记录了原件变化，当前查询仍使用已发布版本。', '比对官网附件与已发布版本，标出变化的页码和条目。'),
            'failed': ('复查官方来源', '最近一次官方核查失败，当前资料来自先前发布的版本。', '重查发布页和附件，核对摘要及版次。'),
            'snapshot': ('查验归档版本', '当前版本处于归档待核状态。', '对照发布页和原件确认版次。'),
            'pinned': ('复核锁定版本', '管理员选择了历史版本供查询。', '核对锁定版本的适用日期和回退依据。'),
        }[state]
        priority = 0
    elif sid == 'tariff' and facts.get('missing', 0):
        label = '补核税则原页'
        if facts.get('fixed'):
            fact = (f"已发布 {count} 个税目。初始有 {facts['missing']+facts['fixed']} 项须查原页，"
                    f"其中 {facts['fixed']} 项已与第二份官方附表逐列核对，剩余 {facts['missing']} 项。"
                    f"待查样本税号 {facts['example']}。")
        else:
            fact = f"已发布的 {count} 个税目中有 {facts['missing']} 个标为“税率列须查原页”。样本税号 {facts['example']}。"
        check = f"翻到税号 {facts['example']} 所在原页，对照税率列、合并单元格和注释，把核对结果交给解析维护人员。"
        priority = 1
    elif sid == 'provisional' and facts.get('limited', 0):
        label = '核对 EX 限定范围'
        fact = f"已发布的 {count} 条暂定税率资料中有 {facts['limited']} 条带 EX 范围限定。"
        check = '抽取一条 EX 项目，对照附件中的商品描述与适用范围。'
        priority = 2
    elif sid in ('licence-import', 'licence-export'):
        repeats = facts.get('duplicates', {}).get(sid, 0)
        label = '核对许可证的货物限定'
        fact = f"已发布 {count} 条货物描述。" + (f"其中 {repeats} 个商品编码分别对应多条描述。"
            if repeats else "本版索引未发现重复编码；具体管理范围仍取决于目录中的货物描述与附注。")
        check = '对照目录正文核对货物名称、技术限定、进出口方向和附注。'
        priority = 3
    elif sid.endswith('-notices'):
        label = '核对公告生效范围'
        fact = f"索引收录 {count} 条官网公告线索；索引保存文章入口，具体适用范围须核对公告正文。"
        check = '打开近期公告，核对实施日期、涉及品目和例外，并与现有索引逐项比对。'
        priority = 4
    else:
        label = '复核目录覆盖范围'
        fact = f"已发布 {count} 条目录资料。" + {
            'national': '索引覆盖鼓励类和限制类，淘汰类须查官方原件。',
            'foreign': '目录条目还需对应投资地区和实际项目。',
            'industry': '行业与项目条目还需对应实际经营活动。',
            'tariff': '税则表列税率还需结合原产地、协定与措施。',
            'provisional': '匹配结果还需核对业务日期与货物范围。',
        }.get(sid, '')
        check = '选取一个现有条目，复核官方原件中的标题、适用范围和原页位置。'
        priority = 5
    coverage = facts.get('noticeEvidence') if sid == 'tariff-notices' else None
    if coverage and coverage.get('total') == count:
        with_body = coverage['withBody']
        if with_body:
            body_fact = (f"本版索引共 {count} 条，已取得正文 {with_body} 条，"
                         f"仍有 {coverage['indexOnly']} 条只有索引。"
                         f"正文共留存 {coverage['versions']} 个版本。")
            fact = fact + body_fact if priority == 0 else body_fact
            if priority != 0:
                check = '在公告正文核对记录中选取一条，逐字核对摘录、日期原文和适用范围。'
    plugin = PLUGINS[sid]
    return {
        'id': sid + '-' + (state if priority == 0 else 'coverage'), 'sourceId': sid,
        'title': source['title'] + ' · ' + label, 'evidence': fact,
        'edition': source['edition'], 'digest': source['digest'], 'url': source['url'],
        'plugin': plugin, 'priority': priority,
        'actions': [{'id': 'source-check', 'text': check},
                    {'id': 'regression-check', 'text': f'在“{plugin}”中选取这项边界的原件样本，补做回归核验并记录依据。'}],
    }


def _improvements(cur, sources, facts):
    by_id = {s['id']:s for s in sources if s['status']=='verified' and s['edition']=='2026'}
    if not {'tariff','provisional'} <= set(by_id) or not facts.get('missing'):
        return []
    pack = tariff_annotations.active(by_id['tariff']['digest'],by_id['provisional']['digest'])
    if not pack:
        return []
    # Union the previous release's reviewed sample and rows published by the scheduled PDF checker.
    # The report must count a code only once even after the checker has verified the original 12.
    stored = rate_evidence.status(cur)
    confirmed = (set(stored['codes']) if stored['active'] and
                 (stored['annualDigest'],stored['provisionalDigest'])==(pack['annual']['digest'],pack['provisional']['digest'])
                 else set())
    previous = pack['rows']
    cur.execute("""SELECT code,page FROM trade_item WHERE source='tariff' AND digest=%s
        AND code=ANY(%s) AND detail LIKE '税率列须查原页%%'""", (pack['annual']['digest'],sorted(set(previous)|confirmed)))
    original, new=set(),set()
    for row in cur.fetchall():
        code=row['code']
        if code in previous and previous[code]['annualPage']==row['page']:
            original.add(code)
        elif code in confirmed:
            new.add(code)
    codes=sorted(original|new)
    if not codes:
        return []
    cur.execute("""SELECT min(code) AS example FROM trade_item WHERE source='tariff' AND digest=%s
        AND detail LIKE '税率列须查原页%%' AND NOT (code=ANY(%s))""", (pack['annual']['digest'],codes))
    before,missing_sample=facts['missing'],cur.fetchone()['example']
    sample='84819010' if '84819010' in original else codes[0]
    recent=stored['recent'] if new else []
    added_sample = next((r['code'] for r in recent if r['code'] in new),None)
    if '84136021' in new:
        added_sample='84136021'  # Equipment example with two directly checkable official pages.
    elif new and not added_sample:
        added_sample=min(new)
    row=previous.get(sample)
    if row is None:
        row=rate_evidence.for_codes(cur,pack['annual']['digest'],pack['provisional']['digest'],[sample])[sample]
    facts.update(missing=before-len(codes),fixed=len(codes),example=missing_sample)
    return [{'title':'官方原页补核','before':before,'verified':len(codes),'remaining':facts['missing'],
             'publicationDigest':stored.get('publicationDigest') if new else None,'previouslyVerified':len(original),'newlyCovered':len(new),'additionalSampleCode':added_sample,
             'lastPublishedAt':stored.get('lastPublishedAt') if new else None,
             'sampleCode':sample,'edition':pack['edition'],'annualUrl':pack['annual']['url']+'#page='+str(row['annualPage']),
             'provisionalUrl':pack['provisional']['url']+'#page='+str(row['provisionalPage'])}]



def _snapshot(cur):
    meta = trade_store.catalog_meta(cur)
    sources = [s for s in meta['sources'] if s['id'] in PLUGINS]
    cur.execute("""
        SELECT s.key, s.pinned, v.url, last_check.status, last_check.digest AS observed
        FROM trade_source s LEFT JOIN trade_revision v ON (s.key,s.active_digest)=(v.source,v.digest)
        LEFT JOIN LATERAL (SELECT status,digest FROM trade_check WHERE source=s.key
            ORDER BY id DESC LIMIT 1) last_check ON true WHERE s.key=ANY(%s)
    """, (list(PLUGINS),))
    latest = {r['key']:r for r in cur.fetchall()}
    for source in sources:
        latest_row = latest[source['id']]
        if latest_row['pinned']:
            source['status'] = 'pinned'
        source['url'] = _official(latest_row['url'])
        source['lastCheckStatus'] = latest_row['status']
        observed = latest_row['observed'] or ''
        source['observedDigest'] = observed if re.fullmatch('[a-f0-9]{64}', observed) else None
    cur.execute("""SELECT count(*) FILTER (WHERE i.source='tariff' AND i.detail LIKE '税率列须查原页%') AS missing,
        min(i.code) FILTER (WHERE i.source='tariff' AND i.detail LIKE '税率列须查原页%') AS example,
        count(*) FILTER (WHERE i.source='provisional' AND i.detail LIKE 'EX %') AS limited
        FROM trade_item i JOIN trade_source s ON (s.key,s.active_digest)=(i.source,i.digest)
        WHERE i.source IN ('tariff','provisional')""")
    facts = dict(cur.fetchone())
    improvements = _improvements(cur, sources, facts)
    cur.execute("""SELECT source,count(*) AS total FROM (
        SELECT i.source,i.code FROM trade_item i JOIN trade_source s ON (s.key,s.active_digest)=(i.source,i.digest)
        WHERE i.source IN ('licence-import','licence-export') AND i.code<>'' GROUP BY i.source,i.code
        HAVING count(*)>1) codes GROUP BY source""")
    facts['duplicates'] = {r['source']:r['total'] for r in cur.fetchall()}
    facts['noticeEvidence'] = notice_evidence.status(cur)
    candidates = [c for s in sources if (c := _candidate(s, facts))]
    candidates.sort(key=lambda c: (c['priority'], c['id']))
    # Unchanged online checks update timestamps but do not consume a new model call.
    identity = {'schema': 1, 'candidates': candidates, 'sources': [
        [s[k] for k in ('id', 'edition', 'digest', 'rows', 'status', 'observedDigest')] for s in sources]}
    if improvements:
        identity['improvements'] = [{k:v for k,v in row.items() if k!='lastPublishedAt'} for row in improvements]
    fp = hashlib.sha256(json.dumps(identity, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    return {'ok': True, 'backend':'PostgreSQL','checkedAt':meta['checkedAt'],
            'sources':sources,'candidates':candidates,'catalogFingerprint':fp,'improvements':improvements,
            'noticeEvidence':facts['noticeEvidence']}


def _saved(cur, fingerprint, only_current=False):
    cur.execute("SELECT to_regclass('public.trade_evolution_review') AS name")
    if not cur.fetchone()['name']:
        return []
    suffix = 'WHERE fingerprint=%s' if only_current else ''
    cur.execute("SELECT fingerprint,review,reviewed_at FROM public.trade_evolution_review "
                + suffix + " ORDER BY reviewed_at DESC,run_id LIMIT 3", (fingerprint,) if only_current else ())
    return [{**r['review'], 'current':r['fingerprint']==fingerprint, 'stored':True,
             'reviewedAt':r['reviewed_at'].isoformat()} for r in cur.fetchall()]


def status():
    with trade_store.database() as conn, conn.cursor(cursor_factory=trade_store.RealDictCursor) as cur:
        conn.set_session(isolation_level='REPEATABLE READ', readonly=True)
        snapshot = _snapshot(cur)
        receipts = _saved(cur, snapshot['catalogFingerprint'])
        current = []
        if receipts:
            cur.execute("""SELECT DISTINCT ON (r.source) r.review,r.reviewed_at,r.fingerprint
                FROM public.trade_evolution_review r JOIN trade_source s
                ON (r.source,r.digest)=(s.key,s.active_digest)
                ORDER BY r.source,r.reviewed_at DESC,r.run_id""")
            candidates = {c['sourceId']:c for c in snapshot['candidates']}
            observed = {s['id']:s['observedDigest'] for s in snapshot['sources']}
            for row in cur.fetchall():
                review = row['review']
                candidate = candidates.get(review['sourceId'])
                if (candidate and (review['candidateId'],review['evidence']) == (candidate['id'],candidate['evidence'])
                        and review.get('observedDigest',review['digest']) == observed.get(review['sourceId'])):
                    current.append({**review, 'current':True,'stored':True,'reviewedAt':row['reviewed_at'].isoformat(),
                                    'catalogCurrent':row['fingerprint'] == snapshot['catalogFingerprint']})
        return {**snapshot,'recentReviews':receipts,'currentReviews':current,'lastReview':receipts[0] if receipts else None}


def _assess(key, snapshot, source_id):
    candidates = [c for c in snapshot['candidates'] if not source_id or c['sourceId'] == source_id]
    if not candidates:
        raise ValueError('当前没有可绑定已发布版本的复核候选。')
    evidence = [{k:c[k] for k in ('id','title','edition','evidence','priority','actions')} for c in candidates]
    run = harness_runtime.run_catalog_review(key, {'candidates':evidence})
    try:
        selection = json.loads(run['guidance'])
        if set(selection) != {'candidateId','actionId'} or run['runtimeVersion'] != harness_runtime.VERSION:
            raise ValueError
        if run['toolNames'] != [TOOL] or run['usedTools'] != [TOOL]:
            raise ValueError
        run_id = str(UUID(run['runId']))
        candidate = next(c for c in candidates if c['id'] == selection['candidateId'])
        action = next(a for a in candidate['actions'] if a['id'] == selection['actionId'])
    except (KeyError, ValueError, StopIteration, TypeError) as exc:
        raise harness_runtime.HarnessUnavailable('本次复核缺少有效工具回执，请重试。') from exc
    return {**{k:candidate[k] for k in ('sourceId','title','evidence','plugin','edition','digest','url')},
            'candidateId':candidate['id'],'nextStep':action['text'],'actionId':action['id'],
            'observedDigest':next((s['observedDigest'] for s in snapshot.get('sources', [])
                                  if s['id']==candidate['sourceId']), None),
            'catalogFingerprint':snapshot['catalogFingerprint'],'current':True,'stored':False,
            'reviewedAt':datetime.now(timezone.utc).isoformat(),
            'receipt':{'id':run_id,'version':run['runtimeVersion'],'tools':run['usedTools']}}


def preview(key, body):
    if not isinstance(body, dict) or set(body)-{'sourceId'} or (
        'sourceId' in body and (not isinstance(body['sourceId'], str) or body['sourceId'] not in PLUGINS)
    ):
        raise ValueError('请选择列表中的公开资料来源。')
    current = status()
    review = _assess(key, current, body.get('sourceId'))
    review['current'] = status()['catalogFingerprint'] == review['catalogFingerprint']
    return {'ok': True, 'review': review}


def write_review(key):
    with trade_store.database('write') as conn, conn.cursor(cursor_factory=trade_store.RealDictCursor) as cur:
        cur.execute('SELECT pg_try_advisory_lock(%s) AS acquired', (WRITER_LOCK,))
        if not cur.fetchone()['acquired']:
            return {'ok':True, 'action':'already-running'}
        # The session lock is released when this short-lived connection closes, including on errors.
        conn.commit()
        conn.set_session(isolation_level='REPEATABLE READ')
        snapshot = _snapshot(cur)
        fp = snapshot['catalogFingerprint']
        cur.execute("SELECT to_regclass('public.trade_evolution_review') AS name")
        if not cur.fetchone()['name']:
            raise ValueError('须先初始化复核记录表。')
        prior = _saved(cur, fp, True)
        if prior:
            return {'ok':True,'action':'unchanged','review':prior[0]}
        conn.commit()
        review = _assess(key, snapshot, None)
        conn.set_session(isolation_level='READ COMMITTED')
        cur.execute('SELECT pg_advisory_xact_lock(%s)', (SYNC_LOCK,))
        cur.execute('SELECT pg_advisory_xact_lock(%s)', (notice_evidence.WRITER_LOCK,))
        if _snapshot(cur)['catalogFingerprint'] != fp:
            raise ValueError('资料版本已更新，请基于新快照重试。')
        cur.execute("""INSERT INTO public.trade_evolution_review
            (fingerprint,source,digest,edition,run_id,review) VALUES(%s,%s,%s,%s,%s,%s::jsonb)""",
            (fp,review['sourceId'],review['digest'],review['edition'],review['receipt']['id'],
             json.dumps(review, ensure_ascii=False)))
        return {'ok': True, 'action':'stored','review':_saved(cur, fp, True)[0]}
