"""海南药监局近期医疗器械注册与注销公告，作为具名历史事件保存。"""
import hashlib
import re
import unicodedata
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.parse import urljoin
from urllib.request import HTTPRedirectHandler, Request, build_opener

INDEX="https://amr.hainan.gov.cn/himpa/xxgk/gsgg/ylqxgg/"
ARTICLE=re.compile(re.escape(INDEX)+r"\d{6}/t(\d{8})_\d+\.html")
CERT=r"琼械注准\d{11}"
FIRM=r"[\u3400-\u9fff（）()A-Za-z0-9·-]{2,65}?(?:有限责任公司|股份有限公司|有限公司|合作社)"
ACTION=re.compile("注销|撤销|吊销|变更|延续|更正|补正")
REVIEW_CAP=3
COVERAGE="仅核最近一份批准注册月表和栏目首页最多三份异动公告。现时有效性、海关加工增值备案及本票免税须分别核实。"


def normalized(s):
    return re.sub(r"\s+","",unicodedata.normalize("NFKC",s or ""))


def allowed(url):
    return url==INDEX or bool(ARTICLE.fullmatch(url))


class OfficialRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        raise ValueError("官网地址发生跳转，需重新核实栏目。")


def fetch(url,timeout=4):
    if not allowed(url):
        raise ValueError("仅支持指定官网栏目与文章。")
    req=Request(url,headers={"User-Agent":"HainanTrade-SourceReview/1.0","Accept":"text/html"})
    deadline=time.monotonic()+timeout
    with build_opener(OfficialRedirect()).open(req,timeout=timeout) as response:
        if response.status!=200 or response.geturl()!=url or response.headers.get_content_type()!="text/html":
            raise ValueError("官网文章地址、类型或响应已改变。")
        body=bytearray()
        while time.monotonic()<deadline:
            chunk=response.read1(65536)
            if not chunk:return bytes(body)
            body.extend(chunk)
            if len(body)>2_000_000:raise ValueError("原件超过支持的大小。")
    raise TimeoutError("原件读取超时。")


class PublicPage(HTMLParser):
    def __init__(self,body):
        super().__init__(convert_charrefs=True)
        self.links={}; self.title=""; self.date=""; self.rows=[]; self.paragraphs=[]
        self.body_depth=0; self.in_title=False; self.href=""; self.label=""; self.cell=None
        self.row=None; self.paragraph=None; self.anchor_text=""
        self.feed(body.decode("utf-8-sig"))
        self.close()

    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=="title":self.in_title=True
        if tag=="meta" and a.get("name","").lower()=="pubdate":self.date=a.get("content","")[:10]
        if tag=="a":
            self.href=urljoin(INDEX,a.get("href",""))
            self.label=a.get("title","") or ""
            self.anchor_text=""
        if tag=="div" and (self.body_depth or {"trs_ueditor","trs_editor"}&set(a.get("class","").lower().split())):
            self.body_depth+=1
        if self.body_depth:
            if tag=="tr":self.row=[]
            if tag in ("td","th") and self.row is not None:self.cell=[]
            if tag=="p":self.paragraph=[]

    def handle_data(self,data):
        if self.in_title:self.title+=data
        if self.href:self.anchor_text+=data
        if self.cell is not None:self.cell.append(data)
        if self.paragraph is not None:self.paragraph.append(data)

    def handle_endtag(self,tag):
        if tag=="title":self.in_title=False
        if tag=="a" and self.href:
            if ARTICLE.fullmatch(self.href):
                self.links[self.href]=(self.label or self.anchor_text).strip().lstrip("·").strip()
            self.href=""
        if not self.body_depth:return
        if tag in ("td","th") and self.cell is not None:
            self.row.append("".join(self.cell).strip());self.cell=None
        if tag=="tr" and self.row is not None:
            self.rows.append(self.row);self.row=None
        if tag=="p" and self.paragraph is not None:
            text="".join(self.paragraph).strip()
            if text:self.paragraphs.append(text)
            self.paragraph=None
        if tag=="div":self.body_depth-=1


def source(url,title,body):
    page=PublicPage(body)
    article_title=re.split(r"\s+--\s+",page.title.strip(),maxsplit=1)[0]
    if normalized(title)!=normalized(article_title) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",page.date):
        raise ValueError("索引与正文标题或发布日期不一致。")
    info={"url":url,"title":article_title,"publishedAt":page.date,
          "checkedAt":datetime.now(timezone.utc).isoformat(timespec="seconds"),
          "sha256":hashlib.sha256(body).hexdigest()}
    return page,info


def registrations(page,info):
    columns={"序号","注册人名称","产品名称","注册证编号"}
    header=None; rows=[]
    current_title=normalized(info["title"])
    expected=re.search(r"批准注册(\d+)个境内第二类医疗器械",current_title)
    if not expected or ACTION.search(current_title) or "拟" in current_title:
        raise ValueError("该标题不能证明批准注册。")
    for cells in page.rows:
        if columns==set(cells) and len(cells)==4:
            header=cells
            continue
        if not header:continue
        if len(cells)!=4:raise ValueError("月表行与表头不一致。")
        item=dict(zip(header,cells))
        name,product,code=item["注册人名称"],item["产品名称"],item["注册证编号"]
        if not item["序号"].isdigit() or not name or not product or not re.fullmatch(CERT,code):
            raise ValueError("月表存在无法核验的记录。")
        rows.append({"event":"registered","company":name,"product":product,"certificate":code,
                     "role":"注册人","rowNumber":int(item["序号"]),"header":header,"cells":cells,"source":info})
    if not rows or len(rows)!=int(expected[1]) or [r["rowNumber"] for r in rows]!=list(range(1,len(rows)+1)):
        raise ValueError("月表条数与公告或序号不一致。")
    return rows


def changes(page,info):
    text=[normalized(p) for p in page.paragraphs]
    numbers=set(re.findall(CERT,"。".join(text)))
    if "注销" not in info["title"] or re.search("拟|征求|撤销注销|更正",info["title"]):
        return [],[{"certificates":sorted(numbers),"reason":"异动需查原件","source":info}]
    events=[]
    for raw,line in zip(page.paragraphs,text):
        if "现注销" not in line:continue
        m=re.search(r"现注销("+FIRM+r")(.+)",line)
        if not m:continue
        company,tail=m.groups()
        if re.match(r"以下\d+个产品",tail):
            items=re.fullmatch(r"以下(\d+)个产品的医疗器械注册证[:：](.+)[。.]?",tail)
            if not items:continue
            parts=items[2].rstrip("。").split(";")
            if len(parts)!=int(items[1]):continue
            pairs=[re.fullmatch(r"([^,;。:]{1,85}),注册证编号[:：]("+CERT+r")",p) for p in parts]
        else:
            pairs=[re.fullmatch(r"([^,;。:]{1,85})医疗器械注册证,注册证编号[:：]("+CERT+r")[。.]?",tail)]
        if not pairs or not all(pairs):continue
        for pair in pairs:
            events.append({"event":"cancelled","company":company,"product":pair[1],"certificate":pair[2],
                           "role":"注销公告列名企业","excerpt":raw,"source":info})
    unmatched=numbers-{e["certificate"] for e in events}
    review=[{"certificates":sorted(unmatched),"reason":"无法完整对应注销行","source":info}] if unmatched or not events else []
    return events,review


def merge_snapshots(previous, current):
    """Merge events by source and identity, retaining withdrawal/correction history."""
    if not previous:
        return current
    fresh_sources = {s["url"]: s for s in [current.get("latestApproval"), *current["reviewedChanges"]] if s}
    def event_key(e):
        return (e["source"]["url"], e["event"], e["company"], e["product"], e["certificate"])
    events = {event_key(e): e for e in current["events"]}
    review = list(current["review"])
    for old in previous["events"]:
        ident = event_key(old)
        if ident in events:
            continue
        events[ident] = old
        updated = fresh_sources.get(old["source"]["url"])
        if updated and updated["sha256"] != old["source"]["sha256"]:
            review.append({"certificates": [old["certificate"]], "reason":"同一官网原件改写后未复现历史行", "source":updated})
    resolved_sources=set(fresh_sources)
    if current["index"].get("sha256") and not any(item["url"]==INDEX for item in current["coverage"]["failedDocuments"]):
        resolved_sources.add(INDEX)
    for old in previous["review"]:
        if old["source"]["url"] not in resolved_sources or old["reason"]=="同一官网原件改写后未复现历史行":
            review.append(old)
    unique = {(r["source"]["url"],r["reason"],tuple(sorted(r["certificates"]))):r for r in review}
    merged = {**current, "events": list(events.values()),"review":list(unique.values())}
    merged["coverage"] = {**current["coverage"],"usable":bool(events)}
    return merged


def collect(fetcher=fetch, previous=None):
    """First index page, latest registration table, up to three change notices.

    Callers may persist a snapshot only after checking coverage.windowComplete.
    Previously published records stay accessible when the official window moves.
    """
    coverage = {"state":"partial", "windowComplete":False, "usable":False,
                "failedDocuments":[], "pageLimit":1, "changeLimit":REVIEW_CAP}
    snapshot = {"scope":COVERAGE, "index":{"url":INDEX,"articleCount":0},
                "latestApproval":None, "reviewedChanges":[], "unreadChanges":[],
                "events":[], "review":[], "coverage":coverage}
    deadline = time.monotonic()+18
    def read(url):
        remaining=deadline-time.monotonic()
        if remaining<=0:raise TimeoutError("达到本轮官网核对时限。")
        return fetch(url,min(4,remaining)) if fetcher is fetch else fetcher(url)
    def failed(url,title,reason):
        item = {"url":url,"title":title,"reason":reason}
        coverage["failedDocuments"].append(item)
        snapshot["review"].append({"certificates":[],"reason":reason,"source":{"url":url,"title":title}})

    try:
        listing=read(INDEX)
        head=PublicPage(listing)
        links=sorted(head.links.items(),key=lambda item:ARTICLE.fullmatch(item[0])[1],reverse=True)
        snapshot["index"].update(sha256=hashlib.sha256(listing).hexdigest(),articleCount=len(links))
    except (OSError,ValueError,HTTPException):
        failed(INDEX,"医疗器械公示公告","栏目首页读取失败")
        return merge_snapshots(previous,snapshot)
    approved=next(((u,t) for u,t in links if re.search(r"批准注册\s*\d+\s*个境内第二类医疗器械",t)
                   and not ACTION.search(t) and "拟" not in t),None)
    if approved:
        url,title=approved
        try:
            page,origin=source(url,title,read(url))
            registered=registrations(page,origin)
            snapshot["events"].extend(registered)
            snapshot["latestApproval"]=origin
        except (OSError,ValueError,HTTPException):
            failed(url,title,"批准月报读取失败或表头、行数、证号未通过校验")
    else:
        failed(INDEX,"医疗器械公示公告","栏目首页没有可定位的正式月度批准公告")

    changes_on_page=[(u,t) for u,t in links if ACTION.search(t)]
    snapshot["unreadChanges"]=[{"url":u,"title":t} for u,t in changes_on_page[REVIEW_CAP:]]
    for url,title in changes_on_page[:REVIEW_CAP]:
        try:
            page,article=source(url,title,read(url))
            extra,unclear=changes(page,article)
            snapshot["events"].extend(extra)
            snapshot["review"].extend(unclear)
            snapshot["reviewedChanges"].append(article)
            if any(note["reason"]=="无法完整对应注销行" for note in unclear):
                coverage["failedDocuments"].append({"url":url,"title":title,"reason":"注销原文未完整对应"})
        except (OSError,ValueError,HTTPException):
            failed(url,title,"异动公告读取或原文核验未完成")
    coverage.update(usable=bool(snapshot["events"]),windowComplete=not coverage["failedDocuments"])
    return merge_snapshots(previous,snapshot)


def match(snapshot,company,product):
    company,product=normalized(company),normalized(product)
    if not company or not product:raise ValueError("请输入完整注册人和产品名称。")
    def matches(event):
        return normalized(event["company"])==company and normalized(event["product"])==product
    hits=[e for e in snapshot["events"] if matches(e)]
    numbers={e["certificate"] for e in hits}
    conflicts=[e for e in snapshot["events"] if e["certificate"] in numbers and not matches(e)]
    unresolved=[r for r in snapshot["review"] if not r["certificates"] or set(r["certificates"])&numbers]
    status="no_exact_record"
    if hits:
        status="cancellation_published" if any(e["event"]=="cancelled" for e in hits) else "registration_published"
        # A later re-registration or several certificates for the same product
        # cannot be resolved by merely choosing the first matching event.
        registrations=[e["source"]["publishedAt"] for e in hits if e["event"]=="registered"]
        cancellations=[e["source"]["publishedAt"] for e in hits if e["event"]=="cancelled"]
        if (conflicts or unresolved or (len(numbers)>1 and cancellations) or
                (registrations and cancellations and max(registrations)>=min(cancellations))):
            status="review_original"
    return {"status":status,"records":hits,"conflictingRecords":conflicts,"reviewSources":unresolved,"scope":snapshot["scope"]}

