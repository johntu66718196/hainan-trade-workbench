"""Hainan AMR's published sampling tables. A row describes only that named, historical sample."""
import hashlib
import re
import ssl
import time
import unicodedata
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from http.client import HTTPException, IncompleteRead, RemoteDisconnected
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin
from urllib.request import HTTPRedirectHandler, Request, build_opener

INDEX = 'https://amr.hainan.gov.cn/zjfwcs/zlcc/'
ARTICLE = re.compile(re.escape(INDEX) + r'\d{6}/t\d{8}_\d+\.html')
# These historical articles are listed on official index_8 and index_1 respectively.
# Retain the official documents as they move through the paginated index.
HISTORIC = {
    INDEX+'202503/t20250317_3833631.html':'2024年海南省生产领域人造板产品质量监督抽查结果',
    INDEX+'202603/t20260326_4049766.html':'2025年海南省生产领域生活用纸产品质量监督抽查结果',
}
SOURCE_LIMIT = 6
WINDOW_TIMEOUT = 90
REQUEST_TIMEOUT = 12
RETRY_DELAYS = (0.4, 1.0)
MAX_BYTES = 3_000_000
SCOPE = '本轮复查指定历史原件及海南省市场监管局质量抽查栏目首页选取的近期公告。明细只说明公告所列样品和所检项目；企业当前资质、其他型号、本票海关备案和免税条件须分别核实。'
REVISION = re.compile('更正|撤回|撤销|作废|勘误|纠正|废止')
OUTCOME_TITLE = re.compile(r'(?:质量(?:专项)?监督抽查|质量专项抽查|专项质量监督抽查)结果$')


def clean(value):
    return re.sub(r'\s+', ' ', str(value or '')).strip()


def normalized(value):
    return re.sub(r'\s+','',unicodedata.normalize('NFKC',value or ''))


def producer_name(value):
    """Remove only the regulator's explicit attribution suffix from the lookup name."""
    return re.sub(r'\s*[（(]\s*(?:标称(?:生产企业)?|标签标注)\s*[）)]\s*$', '', clean(value)).strip()


def _producer_key(value):
    return clean(unicodedata.normalize('NFKC',producer_name(value))).casefold()


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


class SourceFailure(ValueError):
    def __init__(self, code, reason, *, transient=False):
        super().__init__(reason)
        self.code = code
        self.reason = reason
        self.transient = transient
        self.attempts = 0
        self.retry_after = 0

    def document(self, url, title):
        return {'url': url, 'title': title, 'reason': self.reason,
                'reasonCode': self.code, 'attempts': self.attempts}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        fp.close()
        raise SourceFailure('redirect', '官网将请求转到其他地址，须重新核对原件。')


def fetch(url, timeout=REQUEST_TIMEOUT):
    if url!=INDEX and not ARTICLE.fullmatch(url):
        raise SourceFailure('redirect', '地址超出海南省市场监管局质量抽查栏目。')
    stop=time.monotonic()+timeout
    req=Request(url,headers={'User-Agent':'HainanTrade public quality notices/1.15.3','Accept':'text/html'})
    with build_opener(NoRedirect()).open(req,timeout=timeout) as r:
        if r.status!=200:
            raise _http_failure(r.status)
        if r.geturl()!=url:
            raise SourceFailure('redirect', '原件网址与栏目所列地址不一致。')
        if r.headers.get_content_type()!='text/html':
            raise SourceFailure('source_type', '原件未返回 HTML 网页，须核对资料格式。')
        length=r.headers.get('Content-Length','')
        expected=int(length) if length.isdigit() else None
        if expected is not None and expected>MAX_BYTES:
            raise SourceFailure('too_large', '单份原件超出读取上限。')
        data=bytearray()
        sock=getattr(getattr(getattr(r,'fp',None),'raw',None),'_sock',None)
        while (remaining:=stop-time.monotonic())>0:
            if sock is not None:
                sock.settimeout(remaining)
            chunk=r.read1(65536)
            if not chunk:
                if not data or (expected is not None and len(data)!=expected):
                    raise _incomplete()
                return bytes(data)
            data.extend(chunk)
            if len(data)>MAX_BYTES:
                raise SourceFailure('too_large', '单份原件超出读取上限。')
    raise TimeoutError()


def _incomplete():
    return SourceFailure('incomplete_html', '官网原页传输不完整，尚未取得可核对的完整内容。', transient=True)


def _http_failure(status):
    return SourceFailure(f'http_{status}', f'官网返回 HTTP {status}，本次未取得完整原件。',
                         transient=status in (408, 429, 500, 502, 503, 504))


def _failure(exc):
    if isinstance(exc, SourceFailure):
        return exc
    if isinstance(exc, HTTPError):
        failure=_http_failure(exc.code)
        wait=exc.headers.get('Retry-After','').strip() if exc.headers else ''
        if exc.fp is not None:
            exc.fp.close()
        if wait:
            try:
                failure.retry_after=float(int(wait)) if wait.isascii() and wait.isdigit() else (
                    parsedate_to_datetime(wait)-datetime.now(timezone.utc)).total_seconds()
            except (TypeError,ValueError,OverflowError):
                pass
        return failure
    if isinstance(exc, URLError):
        exc = exc.reason
    if isinstance(exc, ssl.SSLError):
        return SourceFailure('certificate', '官网安全连接未通过校验。')
    if isinstance(exc, TimeoutError):
        return SourceFailure('timeout', '官网响应超时，本次未取得完整原件。', transient=True)
    if isinstance(exc, IncompleteRead):
        return _incomplete()
    if isinstance(exc, (OSError, RemoteDisconnected)):
        return SourceFailure('connection', '官网连接中断或暂时无法建立。', transient=True)
    return SourceFailure('source_response', '官网响应无法核实，须复查原件。')


def _read(url, fetcher, deadline):
    attempts=0
    delays=iter(RETRY_DELAYS)
    while (remaining:=deadline-time.monotonic())>0:
        attempts+=1
        try:
            data=fetch(url,min(REQUEST_TIMEOUT,remaining)) if fetcher is None else fetcher(url)
            if time.monotonic()>=deadline:
                break
            if not data or (re.search(rb'<html\b',data[:4000],re.I) and
                            not re.search(rb'</html\s*>',data[-8192:],re.I)):
                raise _incomplete()
            return data,attempts
        except (ValueError,OSError,HTTPException) as exc:
            failure=_failure(exc)
            failure.attempts=attempts
            pause=next(delays,None)
            if not failure.transient or pause is None:
                raise failure from None
            pause=max(pause,failure.retry_after)
            if time.monotonic()+pause>=deadline:
                raise failure from None
            time.sleep(pause)
    failure=SourceFailure('deadline', '本轮官网核查时间已用完，留待下轮核查。')
    failure.attempts=attempts
    raise failure


class Page(HTMLParser):
    """Keep official article paragraphs, table boundaries and original cell order."""
    def __init__(self,data):
        super().__init__(convert_charrefs=True)
        self.title='';self.date='';self.paragraphs=[];self.tables=[];self.links={}
        self.article_links=[];self.article_seen=False;self.in_article=0
        self.last='';self.par=None;self.heading=None;self.date_span=None
        self.table=None;self.tr=None;self.cell=None
        self.feed(data.decode('utf-8-sig'));self.close()
        if self.table is not None or self.in_article:
            raise ValueError('正文或表格不完整。')

    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='a':
            u=urljoin(INDEX,a.get('href') or '')
            if ARTICLE.fullmatch(u):
                if a.get('title'): self.links[u]=clean(a['title'])
            if self.in_article and a.get('href'):self.article_links.append(a['href'])
        if tag=='h2':self.heading=[]
        if tag=='span' and 'e1' in (a.get('class') or '').split():self.date_span=[]
        if tag=='div':
            if self.in_article:self.in_article+=1
            elif 'TRS_UEDITOR' in (a.get('class') or '').split():
                self.in_article=1;self.article_seen=True
        if not self.in_article:return
        if tag=='p' and self.table is None:self.par=[]
        if tag=='table':
            if self.table is not None:raise ValueError('嵌套表格无法逐行核验。')
            self.table={'caption':self.last,'rows':[],'spans':False}
            self.last=''
        elif self.table is not None:
            if tag=='tr':self.tr=[]
            elif tag in ('th','td') and self.tr is not None:
                self.cell=[]
                if any(str(a.get(k,'1')).strip()!='1' for k in ('rowspan','colspan')):
                    self.table['spans']=True
            elif tag=='br' and self.cell is not None:self.cell.append(' ')

    def handle_data(self,data):
        for part in (self.heading,self.date_span,self.cell):
            if part is not None:part.append(data)
        if self.table is None and self.par is not None:self.par.append(data)

    def handle_endtag(self,tag):
        if tag=='h2' and self.heading is not None:
            self.title=clean(''.join(self.heading));self.heading=None
        if tag=='span' and self.date_span is not None:
            m=re.fullmatch(r'发布日期[:：]\s*(\d{4}-\d{2}-\d{2})(?:\s+\d{2}:\d{2})?',clean(''.join(self.date_span)))
            if m:self.date=m[1]
            self.date_span=None
        if not self.in_article:return
        if tag=='p' and self.table is None and self.par is not None:
            para=clean(''.join(self.par))
            if para:self.paragraphs.append(para);self.last=para
            self.par=None
        if self.table is not None:
            if tag in ('th','td') and self.cell is not None:
                self.tr.append(clean(''.join(self.cell)));self.cell=None
            elif tag=='tr' and self.tr is not None:
                if self.tr:self.table['rows'].append(self.tr)
                self.tr=None
            elif tag=='table':
                self.tables.append(self.table);self.table=None;self.last=''
        if tag=='div':self.in_article-=1


def _col(label):
    label=normalized(label)
    if label.endswith('(标称)'): label=label[:-4]
    return {'序号':'number','产品名称':'product','商品名称':'product','生产企业':'producer',
            '标称生产企业':'producer','标称生产企业名称':'producer','生产企业名称':'producer',
            '被检主体':'sampled','被抽检单位':'sampled','被抽查单位':'sampled','被抽样单位':'sampled',
            '被抽检企业':'sampled','规格型号':'model','生产日期/批号':'batch','不合格项目':'failed','未检项目':'untested',
            '抽查结果':'verdict','检验结果':'verdict','检验结论':'verdict'}.get(label)


def _result(caption,verdict,failed):
    caption=normalized(caption); verdict=normalized(verdict)
    if (REVISION.search(caption) or re.search('未检|未作检验|未经检验|未进行检验|未作判定|未予判定|待检|拟抽查|未判定|不予判定',caption+verdict)):
        return 'not_stated'
    pos=bool(re.search(r'(?:监督抽查|专项抽查)所检项目(?:符合相关标准|符合标准要求|符合相关标准要求)的产品(?:名单|汇总表)?$',caption))
    neg=bool(re.search(r'(?:监督抽查|专项抽查)(?:结果)?不合格产品(?:名单|汇总表)?$',caption))
    if verdict:
        if verdict in ('不合格','所检项目不符合标准要求'):return 'not_stated' if pos else 'nonconforming'
        if verdict in ('合格','所检项目符合标准要求'):return 'not_stated' if neg or failed else 'conforming'
        return 'not_stated'
    if neg:return 'nonconforming'
    if pos and not failed:return 'conforming'
    return 'not_stated'


def derive_record(header,cells,table_caption,source):
    if len(header)!=len(cells) or not 2<=len(cells)<=24:return None
    names=[_col(v) for v in header]
    recognized=[n for n in names if n]
    if len(set(recognized))!=len(recognized) or not {'number','product','producer'}<=set(recognized):
        return None
    row={k:clean(v) for k,v in zip(names,cells) if k}
    row['producer']=producer_name(row['producer'])
    if not re.fullmatch(r'[1-9]\d{0,4}',row['number']):return None
    if any(normalized(row[k]) in ('','/','-','—','无','不详','未知','未标注') for k in ('product','producer')):
        return None
    failed=row.get('failed','')
    failed='' if normalized(failed) in ('/','-','—','无') else failed
    result=_result(table_caption,row.get('verdict',''),failed)
    if normalized(row.get('untested','')) not in ('','/','-','—','无'):result='not_stated'
    return {'producer':row['producer'],'sampledEntity':row.get('sampled',''),'product':row['product'],
            'model':row.get('model',''),'batch':row.get('batch',''),'rowNumber':int(row['number']),
            'tableCaption':table_caption,'header':list(header),'cells':list(cells),
            'result':result,'failedItems':failed,'source':source}


def _review(src,reason,*,titles=(),urls=()):
    return dict(source=src,reason=reason,affectedTitles=list(titles),affectedUrls=list(urls))


def parse_article(data,url,*,checked_at=None):
    if not ARTICLE.fullmatch(url):raise ValueError('正文链接超出允许范围。')
    page=Page(data)
    if not page.article_seen or not page.title or not page.date:
        raise ValueError('官方标题、发布日期或正文缺失。')
    date.fromisoformat(page.date)
    src={'url':url,'title':page.title,'publishedAt':page.date,'checkedAt':checked_at or stamp(),
         'sha256':hashlib.sha256(data).hexdigest()}
    out={'source':src,'records':[],'review':[]}
    body=' '.join(page.paragraphs)
    correction=REVISION.search(page.title) or re.search(
        r'(?:本公告|原公告|上述公告|该公告)(?:予以|已|现予|现)?(?:撤回|撤销|作废|废止)|(?:撤回|撤销|废止)原公告',body)
    if correction:
        mentioned=[t for t in re.findall('《([^》]{4,100})》',body) if '抽查' in t and '结果' in t]
        if not mentioned:
            m=re.search(r'(20\d{2}年[^《》]{2,70}?抽查结果)',normalized(page.title))
            if m:mentioned.append(m[1])
        targets=[urljoin(url,h) for h in page.article_links if ARTICLE.fullmatch(urljoin(url,h))]
        out['review'].append(_review(src,'更正、撤回或修订公告，须连同原公告核对。',titles=mentioned,urls=targets))
        return out
    if not OUTCOME_TITLE.search(normalized(page.title)):
        out['review'].append(_review(src,'公告类型不属于逐批产品抽查结果。'))
        return out
    for idx,t in enumerate(page.tables,1):
        rows=t['rows']
        if not rows:continue
        header,*items=rows
        if t['spans'] or not {'number','product','producer'}<={_col(h) for h in header}:
            out['review'].append(_review(src,f'第{idx}表合并单元格或缺少明确的生产企业列。'))
            continue
        records=[derive_record(header,row,t['caption'],src) for row in items]
        if (any(r is None for r in records) or len({r['rowNumber'] for r in records if r})!=len(items)):
            out['review'].append(_review(src,f'第{idx}表无法逐行对应生产企业、品名和序号。'))
            continue
        out['records'].extend({**r,'tableIndex':idx} for r in records)
    if not page.tables:
        out['review'].append(_review(src,'正文未提供可逐行对应的公开表格。'))
    return out


def collect(fetcher=None, *, checked_urls=()):
    deadline=time.monotonic()+WINDOW_TIMEOUT
    index={'url':INDEX,'sha256':None,'checkedAt':stamp(),'articleCount':0}
    coverage={'state':'partial','windowComplete':False,'usable':False,'failedDocuments':[],
              'unreadCount':0,'sourceLimit':SOURCE_LIMIT,'indexPages':1}
    result={'scope':SCOPE,'index':index,'sources':[],'records':[],'review':[],'coverage':coverage}
    try:
        raw,attempts=_read(INDEX,fetcher,deadline)
    except SourceFailure as exc:
        coverage['failedDocuments'].append(exc.document(INDEX,'质量抽查栏目'))
        return result
    try:
        links=Page(raw).links
        if not links:raise ValueError()
    except ValueError:
        failure=SourceFailure('invalid_index','官网栏目未列出可辨认的抽查公告，须核对索引格式。')
        failure.attempts=attempts
        coverage['failedDocuments'].append(failure.document(INDEX,'质量抽查栏目'))
        return result
    index.update(sha256=hashlib.sha256(raw).hexdigest(),articleCount=len(links))
    selected=HISTORIC.copy()
    normal=[(u,t) for u,t in links.items() if OUTCOME_TITLE.search(normalized(t)) and not REVISION.search(t)]
    revisions=[(u,t) for u,t in links.items() if REVISION.search(t) and '抽查' in t]
    notices=[(u,t) for u,t in links.items() if '抽查结果' in normalized(t) and
             not OUTCOME_TITLE.search(normalized(t)) and not REVISION.search(t)]
    # One index and at most five distinct original articles. The freshest
    # correction always has a slot. Other corrections share the rotating slot.
    previous={url:i for i,url in enumerate(checked_urls) if isinstance(url,str) and ARTICLE.fullmatch(url)}
    selected.update(revisions[:1])
    selected.update(normal[:1])
    rotating=[]
    def reserve(candidates):
        queue=[item for item in candidates if item[0] not in selected]
        if queue and len(selected)<SOURCE_LIMIT-1:
            url,title=min(queue,key=lambda item:previous.get(item[0],-1))
            selected[url]=title
            rotating.append(url)
    reserve(revisions[1:]+normal+notices)
    eligible={url for url,_ in [*normal,*notices,*revisions]}
    coverage['rotation']={'selected':rotating,'previouslyUnattempted':[u for u in rotating if u not in previous],
                          'remainingUnattempted':len(eligible-set(previous)-set(selected)),'eligibleOnIndex':len(eligible)}
    coverage['unreadCount']=len(set(links)-set(selected))
    for url,title in selected.items():
        try:
            raw,attempts=_read(url,fetcher,deadline)
        except SourceFailure as exc:
            coverage['failedDocuments'].append(exc.document(url,title))
            continue
        try:
            article=parse_article(raw,url)
            doc=article['source']
            if normalized(doc['title'])!=normalized(title) and not REVISION.search(doc['title']):
                raise SourceFailure('title_mismatch','原页标题与栏目所列公告不一致，须核对原件。')
            if url in HISTORIC and not article['records'] and not any('更正' in x['reason'] for x in article['review']):
                raise SourceFailure('layout_changed','原页未能复现以往可核对的生产者与样品表，须核对表格或公告内容。')
            result['sources'].append(doc)
            result['records'].extend(article['records']);result['review'].extend(article['review'])
        except ValueError as exc:
            failure=exc if isinstance(exc,SourceFailure) else SourceFailure(
                'layout_changed','原页的标题、发布日期、正文或表格格式未通过核对。')
            failure.attempts=attempts
            coverage['failedDocuments'].append(failure.document(url,title))
    coverage.update(windowComplete=not coverage['failedDocuments'],usable=bool(result['records']))
    return result


def match(snapshot,company,product):
    firm,goods=_producer_key(company),normalized(product)
    records=[r for r in snapshot.get('records',[]) if firm and goods and
             _producer_key(r['producer'])==firm and normalized(r['product'])==goods]
    affected=[]
    for note in snapshot.get('review',[]):
        if not any(k in note.get('reason','') for k in ('更正','修订','撤回')):continue
        urls=set(note.get('affectedUrls') or [])
        titles={normalized(t) for t in note.get('affectedTitles') or []}
        if any(r['source']['url']==note['source']['url'] or r['source']['url'] in urls or normalized(r['source']['title']) in titles or
               (not urls and not titles) for r in records):
            affected.append(note)
    return {'status':'review_original' if affected else 'matched' if records else 'no_exact_record',
            'records':records,'review':affected,'scope':snapshot.get('scope') or SCOPE}
