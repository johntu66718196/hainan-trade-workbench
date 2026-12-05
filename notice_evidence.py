"""Verbatim evidence from articles already listed by the Ministry of Finance tariff department."""
from datetime import date, datetime
from hashlib import sha256
from html.parser import HTMLParser
import json
import re
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


SOURCE = 'tariff-notices'
TEXT_VERSION = 'mof-article/1'
WRITER_LOCK = 513005015
MAX_BYTES = 1400000
PATH = re.compile(r'/gzdt/zhengcefabu/\d{6}/t\d{8}_\d+\.htm')
DOC = re.compile(r'(?:税委会公告\d{4}年第\d+号|(?:财关税|税委会)[〔［\[]\d{4}[〕］\]]\d+号)')
DAY = r'(\d{4})年(\d{1,2})月(\d{1,2})日'
CLOCK = r'(?:\d{1,2}时(?:\d{1,2}分)?)?'
EFFECT = re.compile(r'(?:自|本(?:通知|公告|办法)有效期为)' + DAY + CLOCK +
                    r'(?:起|至\d{4}年\d{1,2}月\d{1,2}日)' +
                    r'(?=[，,、。；;]|实施|施行|执行|生效|适用)')


def article_url(url):
    p = urlsplit(url)
    if (p.scheme != 'https' or p.netloc != 'gss.mof.gov.cn' or p.query or p.fragment
            or not PATH.fullmatch(p.path)):
        raise ValueError('链接不属于财政部关税司的公告正文路径')
    return url


class _Redirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if article_url(newurl) != article_url(req.full_url):
            raise ValueError('公告跳转至其他文章，待核对')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_article(url):
    request = Request(article_url(url), headers={'User-Agent':'HainanTradeDesk public source checker/1.18.6'})
    with build_opener(_Redirect()).open(request, timeout=12) as response:
        if response.status != 200 or article_url(response.geturl()) != url or response.headers.get_content_type() != 'text/html':
            raise ValueError('官方页面未返回预期的 HTML 正文')
        data = response.read(MAX_BYTES + 1)
        expected = response.headers.get('Content-Length')
        if expected and (not expected.isdigit() or int(expected)!=len(data)):
            raise ValueError('公告响应长度与官方标记不符')
        if not data or len(data) > MAX_BYTES:
            raise ValueError('公告响应为空或内容过大')
        return data


class _Article(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta, self.heading, self.lines, self.chunks = {}, [], [], []
        self.depth = 0
        self.parent = self.editor = None
        self.closed = self.in_heading = False
        self.ignore = None

    def flush(self):
        s = ' '.join(''.join(self.chunks).split())
        if s:
            self.lines.append(s)
        self.chunks.clear()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = (attrs.get('class') or '').split()
        if tag == 'meta':
            name = (attrs.get('name') or '').lower()
            if name in ('articletitle','pubdate','sitename'):
                val = attrs.get('content') or ''
                if name in self.meta and self.meta[name] != val:
                    raise ValueError('官方页面文章元数据不一致')
                self.meta[name] = val
        if tag == 'h2' and 'title_con' in classes:
            self.in_heading = True
        if tag == 'div':
            self.depth += 1
            if 'my_doccontent' in classes:
                self.parent = self.depth
            if self.parent and 'TRS_Editor' in classes and not self.editor:
                if self.closed:
                    raise ValueError('官方页面呈现多个正文区域')
                self.editor = self.depth
        if self.editor:
            if tag in ('script','style','noscript'):
                self.ignore = tag
            elif not self.ignore and tag in ('p','div','br','li','tr'):
                self.flush()

    def handle_endtag(self, tag):
        if tag == 'h2':
            self.in_heading = False
        if self.editor and not self.ignore and tag in ('p','div','li','tr'):
            self.flush()
        if tag == self.ignore:
            self.ignore = None
        if tag == 'div':
            if self.depth == self.editor:
                self.editor = None
                self.closed = True
            if self.depth == self.parent:
                self.parent = None
            self.depth = max(0,self.depth-1)

    def handle_data(self, text):
        if self.in_heading:
            self.heading.append(text)
        if self.editor and not self.ignore:
            self.chunks.append(text)


def _spaceless(text):
    return ''.join(text.split())


def _effect(lines):
    hits = {}
    for line in lines:
        s = _spaceless(line)
        for m in EFFECT.finditer(s):
            before = re.split(r'[。；]',s[:m.start()])[-1]
            # Dates of earlier measures, references in titles and conditional
            # subgroups are not a general commencement date for this document.
            if ('《' in before and before.rfind('《') > before.rfind('》')) or any(
                    x in before for x in ('其中','原公告','原规定','此前','曾于','符合以下','企业自')):
                continue
            period = m[0]
            if not (period.startswith('本') or (not before or before.endswith(('，',','))) and
                    (line.lstrip().startswith(('自','为','根据','经','本公告','本通知','本办法')))):
                continue
            try:
                day = date(*(int(x) for x in m.groups())).isoformat()
            except ValueError:
                continue
            offsets = [offset for offset,char in enumerate(line) if not char.isspace()]
            quote = line[offsets[m.start()]:offsets[m.end()-1]+1]
            hits[period] = (day,quote)
    return next(iter(hits.values())) if len(hits)==1 else (None,None)


_UNKNOWN_SECTION = re.compile(r'<!\[(?!\s*(?:cdata|temp|ignore|include|rcdata|if|else|endif)\b)', re.I)


def parse_article(raw, title):
    if len(raw) > MAX_BYTES:
        raise ValueError('公告正文超出大小限制')
    html = raw.decode('utf-8-sig',errors='strict')
    if '\x00' in html or not re.search(r'</html\s*>\s*$',html,re.I):
        raise ValueError('官方页面未完整结束')
    # Newer Python versions read an unknown <![...]> section as a comment instead of failing; reject it here.
    if _UNKNOWN_SECTION.search(html):
        raise ValueError('官方页面的 HTML 声明不完整')
    doc = _Article()
    try:
        doc.feed(html)
        doc.close()
    except AssertionError as exc:
        # HTMLParser raises this for malformed marked-section declarations.
        raise ValueError('官方页面的 HTML 声明不完整') from exc
    official = ' '.join(doc.meta.get('articletitle','').split())
    same = _spaceless(official)
    if (doc.meta.get('sitename') != '中华人民共和国财政部' or not same or
            same != _spaceless(title) or same != _spaceless(''.join(doc.heading)) or not doc.closed):
        raise ValueError('来源、公告标题或正文未能与目录匹配')
    pub = doc.meta.get('pubdate','')
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2})?',pub):
        raise ValueError('公告未标出可识别的发布日期')
    published = datetime.fromisoformat(pub).date().isoformat()
    body = '\n'.join(doc.lines)
    if not 35 <= len(body) <= 120000:
        raise ValueError('公告正文为空或长度不合理')
    document = next((_spaceless(s) for s in doc.lines[:2] if DOC.fullmatch(_spaceless(s))),None)
    paragraphs = [s for s in doc.lines if len(s)>=22 and not s.endswith(('：',':')) and
                  not s.startswith(('附件','抄送','主送','相关链接'))]
    if not paragraphs:
        raise ValueError('公告未取得足够的正文段落')
    excerpt = next((s for s in paragraphs if s.startswith(('为','根据','经','自','一、','本公告','本通知'))),paragraphs[0])
    if len(excerpt) > 200:
        stop = excerpt.rfind('。',0,200)
        excerpt = excerpt[:stop+1] if stop>=25 else excerpt[:199]+'…'
    start, clause = _effect(doc.lines)
    body_hash = sha256(body.encode()).hexdigest()
    version = sha256(json.dumps([TEXT_VERSION,official,published,body_hash],ensure_ascii=False).encode()).hexdigest()
    return dict(title=official, publishedOn=published, effectiveOn=start, effectiveQuote=clause,
                documentNo=document, excerpt=excerpt, bodySha256=body_hash, versionId=version,
                textVersion=TEXT_VERSION, body=body)


DDL = """
CREATE TABLE IF NOT EXISTS trade_notice_text_version (
 url text NOT NULL, version_id text NOT NULL, title text NOT NULL, published_on date NOT NULL,
 effective_on date, effective_quote text, document_no text, excerpt text NOT NULL,
 body_sha text NOT NULL, text_version text NOT NULL, body_text text NOT NULL,
 first_seen timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(url,version_id)
);
CREATE TABLE IF NOT EXISTS trade_notice_text_read (
 ref text PRIMARY KEY REFERENCES trade_item(ref), url text NOT NULL, version_id text,
 last_ok timestamptz, last_attempt timestamptz NOT NULL DEFAULT clock_timestamp(),
 outcome text NOT NULL CHECK(outcome IN ('failed','verified')), error text,
 FOREIGN KEY(url,version_id) REFERENCES trade_notice_text_version(url,version_id)
);
CREATE INDEX IF NOT EXISTS trade_notice_read_url ON trade_notice_text_read(url,last_attempt DESC);
CREATE TABLE IF NOT EXISTS trade_notice_text_change (
 id bigserial PRIMARY KEY, ref text NOT NULL REFERENCES trade_item(ref), url text NOT NULL,
 version_id text NOT NULL, observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(url,version_id) REFERENCES trade_notice_text_version(url,version_id)
);
CREATE INDEX IF NOT EXISTS trade_notice_change_url ON trade_notice_text_change(url,id DESC);
GRANT SELECT ON trade_notice_text_version,trade_notice_text_read,trade_notice_text_change TO catalog_read;
"""
ACTIVE = """ FROM trade_item i JOIN trade_source s ON (s.key,s.active_digest)=(i.source,i.digest) """
BIND = """ JOIN trade_notice_text_read r ON (i.ref,i.url)=(r.ref,r.url)
 LEFT JOIN trade_notice_text_version v ON (r.url,r.version_id)=(v.url,v.version_id) """
DETAIL = """SELECT i.ref,i.digest,coalesce(v.title,i.title) AS title,i.url,v.published_on,v.effective_on,v.effective_quote,
  v.document_no,v.excerpt,v.body_sha,v.version_id,v.text_version,
  r.last_ok,r.last_attempt,r.outcome,r.error,
  (SELECT count(*) FROM trade_notice_text_version o WHERE o.url=i.url) AS revision_count """


def _rows(cur):
    names = [column[0] for column in cur.description]
    return [row if isinstance(row,dict) else dict(zip(names,row)) for row in cur.fetchall()]


def _ready(cur):
    cur.execute("SELECT to_regclass('trade_notice_text_read') IS NOT NULL AS ready")
    return _rows(cur)[0]['ready']


def _iso(value):
    return value.isoformat() if value else None


def _evidence(r):
    return dict(ref=r['ref'], title=r['title'], url=r['url'], publishedOn=_iso(r['published_on']),
                effectiveOn=_iso(r['effective_on']), effectiveQuote=r['effective_quote'], documentNo=r['document_no'],
                excerpt=r['excerpt'], bodySha256=r['body_sha'], versionId=r['version_id'], textVersion=r['text_version'],
                fetchedAt=_iso(r['last_ok']), lastAttempt=_iso(r['last_attempt']), status=r['outcome'],
                lastError=r['error'], revisionCount=r['revision_count'])


def for_items(cur, items):
    eligible = {i['ref']:i for i in items if i.get('sourceId')==SOURCE and
                all(isinstance(i.get(k),str) and i[k] for k in ('ref','url','sourceDigest'))}
    if not eligible or not _ready(cur):
        return {}
    cur.execute(DETAIL+ACTIVE+BIND+" WHERE i.source=%s AND i.ref=ANY(%s)",(SOURCE,list(eligible)))
    return {r['ref']:_evidence(r) for r in _rows(cur) if
            (r['url'],r['digest'])==(eligible[r['ref']]['url'],eligible[r['ref']]['sourceDigest'])}


def for_item(cur,item):
    return for_items(cur,[item]).get(item.get('ref'))


def status(cur):
    cur.execute("SELECT count(*) AS total"+ACTIVE+" WHERE i.source=%s",(SOURCE,))
    total = _rows(cur)[0]['total']
    info = dict(sourceId=SOURCE,total=total,verified=0,withBody=0,pending=total,indexOnly=total,
                neverAttempted=total,failed=0,versions=0,lastAttempt=None,lastVerified=None,recent=[])
    if not _ready(cur):
        return info
    cur.execute("""SELECT count(r.version_id) AS good,count(r.ref) AS attempted,
        count(*) FILTER (WHERE r.outcome='failed') AS failed,max(r.last_attempt) AS attempted_at,
        max(r.last_ok) AS verified_at""" + ACTIVE +
        " LEFT JOIN trade_notice_text_read r ON (r.ref,r.url)=(i.ref,i.url) WHERE i.source=%s",(SOURCE,))
    row = _rows(cur)[0]
    cur.execute("SELECT count(*) AS count FROM trade_notice_text_version")
    count = _rows(cur)[0]['count']
    cur.execute(DETAIL+ACTIVE+BIND+" WHERE i.source=%s AND v.version_id IS NOT NULL ORDER BY r.last_ok DESC,i.ref LIMIT 4",(SOURCE,))
    return {**info,'verified':row['good'],'withBody':row['good'],'pending':total-row['good'],
            'indexOnly':total-row['good'],'neverAttempted':total-row['attempted'],'failed':row['failed'],
            'versions':count,'lastAttempt':_iso(row['attempted_at']),'lastVerified':_iso(row['verified_at']),
            'recent':[_evidence(r) for r in _rows(cur)]}


def _queue(cur,limit):
    cur.execute("""SELECT i.ref,i.digest,i.url,i.title""" + ACTIVE + """
        LEFT JOIN trade_notice_text_read r ON i.ref=r.ref
        LEFT JOIN LATERAL (SELECT max(o.last_attempt) AS touched FROM trade_notice_text_read o
            WHERE o.url=i.url) per_url ON true
        WHERE i.source=%s AND NOT s.pinned AND (
            r.ref IS NULL OR (r.outcome='failed' AND r.last_attempt < now()-interval '1 day') OR
            (r.outcome='verified' AND (r.last_attempt < now()-interval '7 days' OR NOT EXISTS
              (SELECT 1 FROM trade_notice_text_version v WHERE (v.url,v.version_id)=(r.url,r.version_id)
               AND v.text_version=%s))))
        ORDER BY per_url.touched ASC NULLS FIRST,i.url DESC,i.ref LIMIT %s""",(SOURCE,TEXT_VERSION,limit))
    return _rows(cur)


def _current(cur,item):
    cur.execute("SELECT i.ref"+ACTIVE+""" WHERE i.source=%s AND i.ref=%s AND i.digest=%s AND
        i.url=%s AND NOT s.pinned FOR SHARE OF s""",(SOURCE,item['ref'],item['digest'],item['url']))
    return bool(cur.fetchone())


def _record(cur,item,data,error=None):
    """Publish only while this indexed item remains current. Prior good text survives errors."""
    if not _current(cur,item):
        return 'skipped',False
    ref,url = item['ref'],item['url']
    if data is None:
        cur.execute("""INSERT INTO trade_notice_text_read(ref,url,outcome,error) VALUES(%s,%s,'failed',%s)
           ON CONFLICT(ref) DO UPDATE SET last_attempt=clock_timestamp(),outcome='failed',error=EXCLUDED.error""",
            (ref,url,error))
        return 'failed',False
    vid = data['versionId']
    cur.execute("""INSERT INTO trade_notice_text_version(url,version_id,title,published_on,effective_on,effective_quote,
        document_no,excerpt,body_sha,text_version,body_text) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT(url,version_id) DO NOTHING""",(url,vid,data['title'],data['publishedOn'],data['effectiveOn'],
        data['effectiveQuote'],data['documentNo'],data['excerpt'],data['bodySha256'],data['textVersion'],data['body']))
    added = cur.rowcount==1
    cur.execute("""INSERT INTO trade_notice_text_change(ref,url,version_id)
        SELECT %s,%s,%s WHERE %s IS DISTINCT FROM
          (SELECT version_id FROM trade_notice_text_change WHERE url=%s ORDER BY id DESC LIMIT 1)""",
        (ref,url,vid,vid,url))
    cur.execute("""INSERT INTO trade_notice_text_read(ref,url,version_id,last_ok,outcome)
        VALUES(%s,%s,%s,clock_timestamp(),'verified') ON CONFLICT(ref) DO UPDATE SET
        version_id=EXCLUDED.version_id,last_ok=EXCLUDED.last_ok,last_attempt=EXCLUDED.last_attempt,
        outcome='verified',error=NULL""",(ref,url,vid))
    return 'verified',added


def run(limit=3, *, fetcher=None):
    """One bounded writer round. The read APIs neither create tables nor access the network."""
    from http.client import HTTPException
    from urllib.error import URLError
    from trade_store import database
    if isinstance(limit,bool) or not isinstance(limit,int) or not 1<=limit<=8:
        raise ValueError('每轮抓取量应在 1 到 8 之间')
    summary = dict(ok=True,action='completed',attempted=0,verified=0,failed=0,newVersions=0,skipped=0,items=[])
    with database('write') as conn, conn.cursor() as cur:
        cur.execute("SELECT pg_try_advisory_lock(%s) AS locked",(WRITER_LOCK,))
        if not _rows(cur)[0]['locked']:
            return {**summary,'action':'busy'}
        cur.execute(DDL)
        jobs = _queue(cur,limit)
        conn.commit()
        for item in jobs:
            error = None
            try:
                raw = (fetcher or fetch_article)(article_url(item['url']))
                data = parse_article(raw,item['title'])
            except (URLError, HTTPException, OSError, ValueError) as exc:
                data = None
                error = str(exc)[:95] if type(exc) is ValueError else '官方原文读取失败（'+type(exc).__name__+'）'
            with conn:
                outcome,added = _record(cur,item,data,error)
            summary['attempted']+=1
            summary[outcome]+=1
            summary['newVersions']+=int(added)
            summary['items'].append({'ref':item['ref'],'status':outcome,'error':error})
    summary['ok'] = summary['failed']==0
    return summary
