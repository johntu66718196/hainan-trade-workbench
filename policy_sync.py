"""Durable checks of official sources. A document snapshot is independent of an order decision."""
import hashlib
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone, timedelta
from html.parser import HTMLParser
from urllib import parse, request

from policy_store import official, stamp

MOF = "https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/"
QUOTA_SOURCE = MOF + "P020251229510521470214.pdf"
QUOTA_HASH = "b2bdf053f4c01c8e7ad744dee634e8653d60c06fe95b273891d87e9bba9ab586"
# Both pages of Annex 2 (2026). Do not use this index if the bytes or edition change.
QUOTA_CODES = frozenset("""
10011100 10011900 10019100 10019900 11010000 11031100 11032010 10051000 10059000 11022000 11031300 11042300
10061021 10061029 10061081 10061089 10062020 10062080 10063020 10063080 10064020 10064080 11029021 11029029
11031931 11031939 17011200 17011300 17011400 17019100 17019910 17019920 17019990 51011100 51011900 51012100
51012900 51013000 51031010 51051000 51052100 51052900 52010000 52030000 31021000 31052000 31053000""".split())
GROUPS = {"hainan":"海南加工增值、备案与自产","tariff":"税则、暂定税率与配额","origin":"协定税率与原产地","measures":"贸易措施与公告"}
BY_ID = {**dict.fromkeys(("S01","S02","S04","S05","S06","S07","S19","S47","S54","S55","S57","S58"),"hainan"),
         **dict.fromkeys(("S13","S14","S15","S48","S49","S51","S56"),"tariff"),
         **dict.fromkeys(("S16","S17","S50"),"origin"),"S20":"measures","S52":"measures","S53":"measures"}
PORTALS = {"S16","S20"}
QUERIES = {"hainan":"海南自由贸易港 加工增值 二线 备案 修订 公告 site:gov.cn",
           "tariff":"关税调整 暂定税率 关税配额 调整 公告 site:mof.gov.cn",
           "origin":"协定税率 原产地规则 生效 最新 公告 site:gov.cn",
           "measures":"反倾销 反补贴 保障措施 加征关税 排除 中止关税减让 公告 site:gov.cn"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS monitor_layout(slot INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_runs(id INTEGER PRIMARY KEY, started TEXT NOT NULL, finished TEXT, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_events(id INTEGER PRIMARY KEY, run INTEGER NOT NULL, category TEXT NOT NULL, url TEXT NOT NULL,
    at TEXT NOT NULL, outcome TEXT NOT NULL, message TEXT NOT NULL, digest TEXT);
CREATE INDEX IF NOT EXISTS sync_url ON sync_events(url,id);
CREATE INDEX IF NOT EXISTS sync_run ON sync_events(run);
CREATE TABLE IF NOT EXISTS policy_signals(url TEXT PRIMARY KEY, digest TEXT NOT NULL, title TEXT NOT NULL, reason TEXT NOT NULL, observed TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reviewed_signals(url TEXT NOT NULL,digest TEXT NOT NULL,rule_version TEXT NOT NULL,reviewed TEXT NOT NULL,note TEXT NOT NULL,PRIMARY KEY(url,digest,rule_version));
CREATE TABLE IF NOT EXISTS sync_targets(url TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL);
"""


def age(value):
    if not value:
        return float("inf")
    return (datetime.now(timezone.utc) - datetime.fromisoformat(value)).total_seconds()


class SafeRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, hdrs, newurl):
        if not official(newurl):
            raise ValueError("跳转至非官方来源")
        return super().redirect_request(req, fp, code, msg, hdrs, newurl)


class TextBody(HTMLParser):
    def __init__(self, url):
        super().__init__(convert_charrefs=True)
        self.url, self.hidden, self.parts, self.links = url, 0, [], []
        self.anchor=None
        self.notices={}

    def handle_starttag(self, tag, attrs):
        if tag in ("script","style","noscript"): self.hidden += 1
        if tag == "a" and not self.hidden:
            target = parse.urljoin(self.url, dict(attrs).get("href") or "")
            if self.url=="https://gss.mof.gov.cn/gzdt/zhengcefabu/" and re.fullmatch(
                r"https://gss\.mof\.gov\.cn/gzdt/zhengcefabu/\d{6}/t\d+_\d+\.htm",target):
                self.anchor=target
            if official(target) and re.search(r"\.(?:pdf|xlsx?|docx?)(?:$|\?)", target, re.I):
                self.links.append(target)

    def handle_endtag(self, tag):
        if tag=="a": self.anchor=None
        if self.hidden and tag in ("script","style","noscript"): self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden and data.strip():
            self.parts.append(" ".join(data.split()))
            if self.anchor: self.notices[self.anchor]=self.notices.get(self.anchor,"")+data.strip()


def fetch_document(url, portal=False):
    if not official(url): raise ValueError("需官方来源")
    target = parse.urldefrag(url).url
    req = request.Request(target, headers={"User-Agent":"Mozilla/5.0 (compatible; HainanTradePolicyMonitor/1.5)"})
    with request.build_opener(SafeRedirect()).open(req, timeout=10) as res:
        if not official(res.url): raise ValueError("跳转待查")
        limit = 24_000_000 if target.lower().endswith(".pdf") else 3_000_000
        raw, encoding = res.read(min(131072,limit+1)), res.headers.get_content_charset()
        if raw.startswith(b"%PDF-") and (int(res.headers.get("Content-Length") or 0)>limit or target==MOF+"P020251231607833453633.pdf"):
            # Large annual books are read in full without retaining tens of MB per concurrent request.
            fingerprint=hashlib.sha256(raw); length=len(raw); tail=raw[-4096:]
            while True:
                chunk=res.read(262144)
                if not chunk: break
                length+=len(chunk)
                if length>160_000_000: raise ValueError("附件超过巡检范围")
                fingerprint.update(chunk); tail=(tail+chunk)[-4096:]
            if b"%%EOF" not in tail: raise ValueError("年度附件未读完")
            return json.dumps({"url":target,"format":"remote-pdf-digest","size":length,"sha256":fingerprint.hexdigest()},
                              ensure_ascii=False,sort_keys=True).encode()
        raw+=res.read(limit+1-len(raw))
    if len(raw) > limit: raise ValueError("附件超出单次读取范围")
    if raw.startswith(b"%PDF-") and b"%%EOF" in raw[-4096:]: return raw
    if target.lower().endswith(".pdf"): raise ValueError("未读到完整 PDF")
    m = re.search(rb"charset\s*=\s*['\"]?([\w-]+)",raw[:5000],re.I)
    charset = encoding or (m.group(1).decode() if m else "utf-8")
    try: html = raw.decode(charset)
    except (LookupError, UnicodeError): html = raw.decode("gb18030",errors="replace")
    parser=TextBody(target); parser.feed(html)
    body="\n".join(parser.parts)
    block = re.search(r"访问验证|安全验证|验证码|access denied|checking your browser|访问异常|页面不存在|404 not found|页面已删除",body[:320],re.I)
    if block or len(body)<(25 if portal else 170) or (not portal and len(re.findall(r"[\u3400-\u9fff]",body))<65):
        raise ValueError("未读到可识别的官方正文")
    document={"url":target,"text":body,"attachments":sorted(set(parser.links))}
    if parser.notices: document["notices"]=list(parser.notices.items())[:10]
    return json.dumps(document,ensure_ascii=False,sort_keys=True).encode()


def run_record(db,row):
    if not row: return None
    counts = db.execute("SELECT COUNT(*),COUNT(CASE WHEN outcome!='failed' THEN 1 END) FROM sync_events WHERE run=?",(row["id"],)).fetchone()
    return {"id":row["id"],"startedAt":row["started"],"finishedAt":row["finished"],"status":row["status"],
            "attempted":counts[0],"succeeded":counts[1],"failed":counts[0]-counts[1]}


def layout_fingerprint():
    from policy_store import SEED
    urls=sorted((s["id"],s["url"],BY_ID[s["id"]]) for s in SEED["sources"] if s["id"] in BY_ID)
    return hashlib.sha256(json.dumps([urls,QUERIES],sort_keys=True).encode()).hexdigest()


def next_delay(store, hours):
    with store.db() as db:
        r=db.execute("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1").fetchone()
        layout=db.execute("SELECT fingerprint FROM monitor_layout WHERE slot=1").fetchone()
    if not r: return 0
    if r["status"]=="running": return max(0,min(60,1800-age(r["started"])))
    if not layout or layout[0]!=layout_fingerprint():return 0
    duration=hours*3600 if r["status"]=="ok" else min(hours*3600,4*3600)
    return max(0,duration-age(r["started"]))


REVISION=re.compile("调整|修订|修改|补充|废止|替代|取代|失效|取消|停止(?:执行|实施)|暂停(?:执行|实施)|延长(?:实施|有效期)|扩大.*?范围|变更.*?范围|重新发布")
TOPIC=re.compile("加工增值|加工增値|加工.{0,6}免[征进出口]*关税")
NOTICE=re.compile("公告|通知|办法|决定|规定|实施细则|执行口径|适用范围|施行")
COMMENTARY=re.compile("政策解读|媒体报道|新闻发布会|答记者问|一图读懂|征求意见|草案")
DOCUMENT_ID=re.compile(r"海关总署(?:公告)?[〔\[【（( ]*2025[〕\]】）)年 ]*(?:第)?158号")
UPSERT_TARGET="""INSERT INTO sync_targets VALUES(?,?,?) ON CONFLICT(url) DO UPDATE SET title=excluded.title,
    category=CASE WHEN excluded.category='hainan' THEN excluded.category ELSE sync_targets.category END"""


def possible_amendment(title, paragraphs=()):
    # A signal requests applicability review. It is not a rule activation.
    if COMMENTARY.search(title): return None
    if (TOPIC.search(title) or DOCUMENT_ID.search(title)) and NOTICE.search(title) and (REVISION.search(title) or re.search("施行|实施细则|适用范围",title)):
        return "公告标题涉及加工增值规则或适用范围变化"
    topic_distance=4
    for paragraph in paragraphs:
        for sentence in re.split(r"[。！？]",paragraph):
            if not sentence.strip(): continue
            direct=bool(TOPIC.search(sentence) or DOCUMENT_ID.search(sentence))
            topic_distance=0 if direct else topic_distance+1
            refers_back=topic_distance<=2 and re.search("原办法|本办法|上述(?:政策|办法|规定)|该项政策|前述规定|其适用范围",sentence)
            if (direct or refers_back) and REVISION.search(sentence) and len(sentence)<650:
                return "正文提及加工增值规定的调整，需要核对实施日期"
    return None


def observe_signal(store,url,title,body,digest):
    if body.startswith(b"%PDF-"): paragraphs=[]
    else:
        try: paragraphs=json.loads(body).get("text","").splitlines()
        except (ValueError,AttributeError): paragraphs=[]
    reason=possible_amendment(title,paragraphs)
    if reason:
        with store.db() as db:
            db.execute("INSERT OR REPLACE INTO policy_signals VALUES(?,?,?,?,?)",(url,digest,title,reason,stamp()))


def review_signal(store,url,version,expected,note):
    if not note.strip(): raise ValueError("请记录核查条文、日期、适用范围及结论")
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        row=db.execute("SELECT digest FROM policy_signals WHERE url=?",(url,)).fetchone()
        if not row: raise ValueError("没有可复核的正文变动记录")
        if row[0]!=expected: raise ValueError("公告摘要已变化，请重新核对当前版本")
        db.execute("INSERT OR REPLACE INTO reviewed_signals VALUES(?,?,?,?,?)",(url,row[0],version,stamp(),note.strip()[:1200]))


def clean_headline(text):
    title=" ".join(str(text or "").split())
    # Some search indexes return the finance ministry's title template with its rendered title.
    prefix=re.match(r"""^var\s+doct\s*=\s*['"]([^'"]{4,300})['"]""",title)
    return (prefix.group(1) if prefix else title)[:350]


def run(store, seed, search, fetcher=fetch_document):
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        current=db.execute("SELECT * FROM sync_runs WHERE status='running' ORDER BY id DESC LIMIT 1").fetchone()
        if current and age(current["started"])<1800: return False
        db.execute("UPDATE sync_runs SET status='interrupted',finished=? WHERE status='running'",(stamp(),))
        db.execute("INSERT OR REPLACE INTO monitor_layout VALUES(1,?)",(layout_fingerprint(),))
        rid=db.execute("INSERT INTO sync_runs(started,status) VALUES(?,'running')",(stamp(),)).lastrowid
    def event(group,url,outcome,message,digest=None):
        with store.db() as db:
            db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message,digest) VALUES(?,?,?,?,?,?,?)",
                       (rid,group,url,stamp(),outcome,message,digest))
    targets = {s["url"]:(BY_ID[s["id"]],s["title"],s["id"] in PORTALS) for s in seed if s["id"] in BY_ID}
    def discover(kv):
        group,query=kv
        name="discovery:"+group
        try:
            if not search: raise ValueError("未配置检索服务")
            hits=search(query,5)
            # Only accept government-domain article/PDF URLs. Empty search can be a provider outage.
            clean={parse.urldefrag(h["url"]).url:clean_headline(h.get("title","")) for h in hits if
                   isinstance(h,dict) and official(h.get("url","")) and h.get("title") and
                   len(parse.urlsplit(h["url"]).path.strip("/"))>5}
            if not clean: raise ValueError("未取得可跟进的官方链接")
            event(group,name,"ok","已检索官方公告；候选正文单独核验")
            return [(url,(group,title,False)) for url,title in clean.items()]
        except Exception:
            event(group,name,"failed","本轮新公告发现未完成")
            return []
    def check(item):
        url,(group,title,portal)=item
        try:
            body=fetcher(url,portal)
            if portal:
                event(group,url,"portal","入口可访问；具体税号、国家和实施日期须逐单核对")
                return
            digest=hashlib.sha256(body).hexdigest()
            if body.startswith(b"%PDF-"):
                level="已读取官方附件"
            elif b'"remote-pdf-digest"' in body[:160]:
                level="已核对大附件全文摘要 · 原件见官网"
            else:
                level="已读取官网页面 · 适用范围待查"
            store.observe(url,title,body,level)
            if url not in {s["url"] for s in seed if s["id"] in ("S01","S02","S06","S47")}:
                observe_signal(store,url,title,body,digest)
            if url=="https://gss.mof.gov.cn/gzdt/zhengcefabu/":
                notices=json.loads(body).get("notices") or []
                if not notices: raise ValueError("目录未提供可跟进的公告")
                with store.db() as db:
                    for link,headline in notices:
                        if link in targets: continue
                        cat="hainan" if "海南" in headline else "origin" if "协定" in headline else "measures" if any(w in headline for w in ("加征","减让","排除")) else "tariff"
                        db.execute(UPSERT_TARGET,(link,headline[:350],cat))
            event(group,url,"ok","已读取内容；原文收录与本票适用性分开记录",digest)
        except Exception:
            store.failure(url,"本次未取得有效正文，保留历史记录")
            event(group,url,"failed","本次无法核实，历史记录保留")
    final="failed"
    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            feed="https://gss.mof.gov.cn/gzdt/zhengcefabu/"
            if feed in targets: check((feed,targets[feed]))
            for found in pool.map(discover, QUERIES.items()):
                with store.db() as db:
                    for url,(group,title,_) in found:
                        if url in targets: continue
                        db.execute(UPSERT_TARGET,(url,title,group))
            with store.db() as db:
                for row in db.execute("SELECT * FROM sync_targets ORDER BY url"):
                    targets.setdefault(row["url"],(row["category"],row["title"],False))
            list(pool.map(check,((url,info) for url,info in targets.items() if url!=feed)))
        with store.db() as db:
            tally=db.execute("SELECT COUNT(*),SUM(outcome='failed') FROM sync_events WHERE run=?",(rid,)).fetchone()
        final="ok" if tally[0] and not tally[1] else ("partial" if tally[0]>tally[1] else "failed")
    finally:
        with store.db() as db:
            db.execute("UPDATE sync_runs SET finished=?,status=? WHERE id=? AND status='running'",(stamp(),final,rid))
    return True


def describe(store,sources):
    with store.db() as db:
        runs=[run_record(db,r) for r in db.execute("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 12")]
        recent=db.execute("SELECT finished FROM sync_runs WHERE finished IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()
        complete=db.execute("SELECT finished FROM sync_runs WHERE status='ok' ORDER BY id DESC LIMIT 1").fetchone()
        events={r["url"]:r for r in db.execute("SELECT * FROM sync_events WHERE id IN (SELECT max(id) FROM sync_events GROUP BY url)")}
        verified={r["url"]:r for r in db.execute("SELECT * FROM sync_events WHERE id IN (SELECT max(id) FROM sync_events WHERE outcome IN ('ok','portal') GROUP BY url)")}
        changed={r[0] for r in db.execute("SELECT url FROM sync_events WHERE digest IS NOT NULL GROUP BY url HAVING COUNT(DISTINCT digest)>1")}
        target_rows=db.execute("SELECT url,category,title FROM sync_targets").fetchall()
        from policy_store import SEED
        signals={r["url"]:r for r in db.execute("SELECT * FROM policy_signals")}
        reviewed={(r["url"],r["digest"]) for r in db.execute("SELECT url,digest FROM reviewed_signals WHERE rule_version=?",(SEED["version"],))}
        tracked={r["url"]:r["category"] for r in target_rows}
        titles={r["url"]:r["title"] for r in target_rows}
        pinned={r[0] for r in db.execute("SELECT url FROM pinned")}
    byurl={s["url"] for s in sources}
    for url,group in tracked.items():
        if url not in byurl:
            sources.append({"id":"W"+hashlib.sha256(url.encode()).hexdigest()[:12],"title":titles[url],"url":url,"region":"中国","detail":"已发现链接，正文待核。","level":"线索","checkedAt":None})
    groups={k:dict(id=k,label=v,total=0,verified=0,stale=0,failed=0,pending=0,portals=0) for k,v in GROUPS.items()}
    for s in sources:
        s["title"]=clean_headline(s.get("title"))
        url=s["url"]; last=events.get(url); success=verified.get(url)
        group=BY_ID.get(s["id"],tracked.get(url))
        time=success["at"] if success else None
        isportal=s["id"] in PORTALS
        if last and last["outcome"]=="failed": status="failed"
        elif success and age(time)>24*3600: status="stale"
        elif isportal: status="portal"
        elif success: status="updated" if url in changed or url in pinned else "current"
        else: status="pending"
        detail=(last["message"] if last else ("查询入口，尚未检查可用性" if isportal else "尚无本版自动巡检记录"))
        if url in pinned: detail+="；展示版本已固定，请对照最新原文"
        if url in changed: detail+="；曾检测到内容变化，请复核适用日期和条款"
        s["monitor"]={"group":group,"status":status,"lastAttemptAt":last["at"] if last else None,"lastSuccessAt":time,"detail":detail}
        if group:
            counts=groups[group];counts["total"]+=1
            counts[{"current":"verified","updated":"verified","portal":"portals"}.get(status,status)]+=1
    core=[s for s in sources if s["id"] in {"S01","S02","S06"}]
    core_ok=all(s["monitor"]["status"] in ("current","updated") for s in core) and len(core)==3
    changes=[s["title"] for s in core if verified.get(s["url"]) and verified[s["url"]]["digest"]!=s.get("digest")]
    # An amended notice may be a new URL even when the original PDFs have the same hash.
    notices=[r["title"] for url,r in signals.items() if (url,r["digest"]) not in reviewed]
    for url,title in titles.items():
        record=signals.get(url)
        if possible_amendment(title) and (not record or title!=record["title"] or (url,record["digest"]) not in reviewed) and title not in notices:
            notices.append(title)
    discovery_ok=events.get("discovery:hainan")
    discovery_ok=bool(discovery_ok and discovery_ok["outcome"]=="ok" and age(discovery_ok["at"])<=86400)
    verified_rules=core_ok and discovery_ok
    timestamps=[s["monitor"]["lastSuccessAt"] for s in core if s["monitor"]["lastSuccessAt"]]
    if verified.get("discovery:hainan"): timestamps.append(verified["discovery:hainan"]["at"])
    rule_time=min(timestamps,default=None)
    valid_until=(datetime.fromisoformat(rule_time)+timedelta(days=1)).isoformat(timespec="seconds") if rule_time else None
    state="changed" if changes or notices else "verified" if verified_rules else "unverified"
    details={"changed":"发现规则原件变化或相关修订线索，请按业务日复核后再用正式结论。",
             "unverified":"本轮核心原件或新公告检索待核；当前公式仅供有条件试算。",
             "verified":"本轮已对照三份基础附件并检索相关公告；本票仍须按业务日期核对具体条款。"}
    candidates=[{"title":r["title"],"url":url,"digest":r["digest"],"reason":r["reason"]} for url,r in signals.items() if (url,r["digest"]) not in reviewed]
    candidates.extend({"title":t,"url":u,"digest":None,"reason":"已发现修订标题，正文待核"} for u,t in titles.items() if t in notices and u not in {c["url"] for c in candidates})
    rule={"candidates":candidates[:30],"status":state,"detail":details[state],"checkedAt":rule_time,"validUntil":valid_until,"changes":(changes+notices)[:12]}
    return {"intervalHours":float(os.getenv("POLICY_REFRESH_HOURS","24")),"ruleEvidence":rule,"latestRun":runs[0] if runs else None,"runs":runs,
            "lastCompleteAt":complete[0] if complete else None,"lastFinishedAt":recent[0] if recent else None,
            "groups":list(groups.values()),"rateCoverage":"已索引2026年关税配额表47个八位号列；协定优惠、暂定税率与其他措施按来源和本票条件另核。","discovery":[{"group":k,"status":events["discovery:"+k]["outcome"] if "discovery:"+k in events else "pending"} for k in GROUPS]}


def quota_lookup(store, hs, when):
    answer={"source":QUOTA_SOURCE,"validFrom":"2026-01-01","validTo":"2026-12-31","checkedAt":None,"status":"invalid","answer":"请输入8位或10位数字税号及有效的业务日期。"}
    try: day=date.fromisoformat(when)
    except (ValueError,TypeError): return answer
    if not re.fullmatch(r"[0-9]{8}(?:[0-9]{2})?",hs): return answer
    if day.year!=2026:
        return dict(answer,status="out_of_period",answer="当前只收录2026年度附件，请查对应年度及业务日公告。")
    with store.db() as db:
        row=db.execute("SELECT * FROM sync_events WHERE url=? ORDER BY id DESC LIMIT 1",(QUOTA_SOURCE,)).fetchone()
        good=db.execute("SELECT at FROM sync_events WHERE url=? AND outcome='ok' ORDER BY id DESC LIMIT 1",(QUOTA_SOURCE,)).fetchone()
    answer["checkedAt"]=good[0] if good else None
    if not row or row["outcome"]!="ok" or row["digest"]!=QUOTA_HASH or age(row["at"])>86400:
        return dict(answer,status="unverified",answer="配额表尚待重新核验，或官方附件已变动。请打开原文对照。")
    code=hs[:8]
    label="列入这份配额表，请复核料件、制成品及本票适用范围。" if code in QUOTA_CODES else "未在这份配额表中列出。仍须核对业务日的后续公告及其他贸易措施。"
    return dict(answer,status="listed" if code in QUOTA_CODES else "unlisted",answer=code+" "+label)

