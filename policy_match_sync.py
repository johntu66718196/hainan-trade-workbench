"""Daily public-policy checks. Never use the order database or mutate bundled files."""
from __future__ import annotations

import copy
from datetime import datetime, timezone
import errno
from functools import lru_cache
import gzip
from hashlib import sha256
from html.parser import HTMLParser
import http.client
from io import BytesIO
import json
import logging
import os
from pathlib import Path
import re
import socket
import ssl
import sys
import threading
import time
from urllib.parse import urljoin, urlsplit
from uuid import uuid4
import zlib

HERE = Path(__file__).resolve().parent
DAY = 24 * 3600
MAX_BYTES = 20 * 1024 * 1024
MAX_REQUEST = 18
RETRY_GAP = 0.8
COMMERCE = "dofcom.hainan.gov.cn"
NOTICE_LIST = "https://dofcom.hainan.gov.cn/dofcom/0400/"
HOSTS = frozenset((COMMERCE, "www.ndrc.gov.cn", "zfxxgk.ndrc.gov.cn", "www.mof.gov.cn",
                   "www.mofcom.gov.cn", "gss.mof.gov.cn", "www.sanya.gov.cn",
                   "hq.mof.gov.cn", "mof.hainan.gov.cn"))
NATIONAL = {
    "id":"national", "title":"产业结构调整指导目录（2024年本）发布令",
    "url":"https://www.ndrc.gov.cn/xxgk/zcfb/fzggwl/202312/t20231229_1362999.html",
    "marker":"2023年第7号令",
    "sha256":"eccb839a50517ac89e82df3ebfcd2da3d6ac538de0dd022ce86f0c4a1b30a088",
}
_SYNC = threading.Lock()
_LOG = logging.getLogger(__name__)


class _Stopped(Exception):
    """Shutdown cancels the entire candidate snapshot, including partial changes."""


def _check(stop):
    if stop is not None and stop.is_set():
        raise _Stopped


def _official(url, host=None):
    if not isinstance(url, str) or len(url) > 2048 or re.search(r"[\x00-\x20\\\x7f]", url):
        raise ValueError("无效的官方来源")
    u = urlsplit(url)
    if (u.scheme != "https" or u.hostname not in HOSTS or u.netloc not in (u.hostname, u.hostname+":443")
            or host and u.hostname != host or u.fragment):
        raise ValueError("未登记的政府来源")
    return u


def _download(url, stop=None):
    deadline = time.monotonic() + MAX_REQUEST
    try:
        return _download_once(url,stop,deadline)
    except (OSError,http.client.IncompleteRead) as error:
        retryable = isinstance(error,(TimeoutError,ConnectionError,FileNotFoundError,
                                      http.client.IncompleteRead,BlockingIOError,InterruptedError))
        transient = (errno.ENETDOWN,errno.ENETUNREACH,errno.EHOSTUNREACH,socket.EAI_AGAIN)
        if isinstance(error,ssl.SSLError) or not (retryable or error.errno in transient):
            raise
        _check(stop)
        if time.monotonic()+RETRY_GAP >= deadline:
            raise
        if stop is None:
            time.sleep(RETRY_GAP)
        elif stop.wait(RETRY_GAP):
            raise _Stopped
    # The retry, all redirects and the gap share one per-source budget.
    return _download_once(url,stop,deadline)


def _download_once(url,stop,deadline):
    host = _official(url).hostname

    def left():
        _check(stop)
        remaining = deadline-time.monotonic()
        if remaining <= 0:
            raise TimeoutError
        return min(remaining, 9)

    for _ in range(4):
        parts = _official(url,host)
        conn = http.client.HTTPSConnection(host, timeout=left())
        try:
            path = (parts.path or "/") + ("?"+parts.query if parts.query else "")
            conn.request("GET",path,headers={"Accept-Encoding":"gzip","User-Agent":"HainanTradeDesk policy monitor"})
            response = conn.getresponse()
            if response.status in (301,302,303,307,308):
                location = response.getheader("Location")
                if not location:
                    raise ValueError("无效的官方重定向")
                url = urljoin(url,location)
                continue
            if response.status in (408,429,500,502,503,504):
                raise ConnectionError("官方资料暂不可读")
            if response.status != 200:
                raise ValueError("官方资料请求未成功")
            size = response.getheader("Content-Length")
            if size is not None and (not re.fullmatch(r"\d{1,9}",size) or not 0 < int(size) <= MAX_BYTES):
                raise ValueError("官方资料长度异常")
            raw = bytearray()
            while True:
                timeout = left()
                if conn.sock is not None:
                    conn.sock.settimeout(timeout)
                part = response.read1(65536)
                if not part:
                    break
                raw.extend(part)
                if len(raw) > MAX_BYTES:
                    raise ValueError("官方资料超过限制")
            if not raw or size is not None and int(size) != len(raw):
                raise ValueError("官方资料不完整")
            coding = response.getheader("Content-Encoding","").strip().lower()
            if coding == "gzip" or raw.startswith(b"\x1f\x8b"):
                try:
                    with gzip.GzipFile(fileobj=BytesIO(raw)) as stream:
                        raw = stream.read(MAX_BYTES+1)
                except (gzip.BadGzipFile,EOFError,zlib.error) as error:
                    raise ValueError("官方资料压缩格式异常") from error
            elif coding and coding != "identity":
                raise ValueError("不支持的官方资料编码")
            left()
            if not 0 < len(raw) <= MAX_BYTES:
                raise ValueError("解压后资料长度异常")
            return bytes(raw)
        finally:
            conn.close()
    raise ValueError("官方重定向次数超过限制")


@lru_cache(maxsize=1)
def _bundle():
    def load(name):
        return json.loads((HERE/name).read_bytes())
    index = load("policy-index.json")
    industry = load("policy-industry.json")
    levy = load("policy-levy.json")
    companies = load("public-company-notices.json")
    specs = {
        "industry":(industry["title"],industry["url"],industry["sha256"],"national"),
        "levy":(levy["title"]+"（附件）",levy["sourceUrl"],levy["sha256"],"duty"),
        "projects":("海南自由贸易港鼓励类产业目录（2024年本）",index["industry"]["url"],index["industry"]["sha256"],None),
        "foreign":("鼓励外商投资产业目录（2025年版）",index["foreign"]["url"],index["foreign"]["sha256"],None),
    }
    rules = [NATIONAL,*index["rules"]]
    base = _digest([specs,rules,companies])
    return base,specs,rules,companies,index


def _digest(obj):
    return sha256(json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()).hexdigest()


def _parser_path():
    # Production keeps PDF support out of the base Python environment. Load it
    # only when bytes changed, so the feed remains readable without PyMuPDF.
    if os.name == "nt" and os.getenv("LOCALAPPDATA"):
        from local_runtime import windows_state
        extra = windows_state("trade-parser-lib-1.26.5")
    else:
        extra = Path("/opt/hainan-trade/trade-libs")
    if extra.is_dir() and str(extra) not in sys.path:
        sys.path.insert(0,str(extra))


def _project_rows(pdf, foreign):
    """Same row layout as ops/build-catalog.py. Foreign numbering restarts in Hainan."""
    rows = []
    scope = ""
    for page, sheet in enumerate(pdf,1):
        for raw in sheet.get_text().splitlines():
            line = re.sub(r"\s+","",raw)
            if not line or "国家发展和改革委员会" in line or re.fullmatch(r"-\d+-",line):
                continue
            if foreign:
                if line in ("全国鼓励外商投资产业目录","中西部等地区外商投资优势产业目录","海南省"):
                    scope = {"全国鼓励外商投资产业目录":"全国","海南省":"海南省"}.get(line,"")
                    continue
                if scope == "海南省" and re.fullmatch(r"[\u3400-\u9fff]{2,8}(市|省|自治区)",line):
                    return rows
                if re.match(r"^(?:（[一二三四五六七八九十]+）|[一二三四五六七八九十]+、)",line):
                    continue
            else:
                if line == "二、海南自由贸易港新增鼓励类产业":
                    scope = "-"
                    continue
                if scope:
                    header = re.fullmatch(r"（[一二三四五六七八九十]+）(.+)",line)
                    if header:
                        scope = header[1]
                        continue
            if not scope:
                continue
            m = re.match(r"^(\d+)[．.、](.+)$",line)
            expected = rows[-1][0]+1 if rows and (not foreign or rows[-1][1]==scope) else 1
            if m and (not foreign or int(m[1])==expected):
                rows.append([int(m[1]),scope,m[2],page])
            elif rows and rows[-1][1]==scope:
                rows[-1][2] += line
    return rows


def _parse_attachment(key, raw, index):
    _parser_path()
    import fitz
    if key == "industry":
        from policy_industry_build import parse_pdf
        return parse_pdf(raw)
    if key == "levy":
        from policy_levy_build import parse_pdf
        return parse_pdf(raw)
    foreign = key == "foreign"
    title, number, pages, count = (
        ("鼓励外商投资产业目录（2025年版）","国家发展改革委令第37号",145,721) if foreign else
        ("海南自由贸易港鼓励类产业目录（2024年本）","发改区域规〔2024〕227号",14,176))
    if not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError("目录附件不完整")
    with fitz.open(stream=raw,filetype="pdf") as pdf:
        if not pdf.is_pdf or pdf.needs_pass or pdf.is_repaired or len(pdf)!=pages:
            raise ValueError("目录版式或页数有变化")
        cover = re.sub(r"\s+","",pdf[0].get_text())
        if title not in cover or number not in cover:
            raise ValueError("目录版本有变化")
        rows = _project_rows(pdf,foreign)
    expected = index["foreignProjects" if foreign else "projects"]
    if (len(rows)!=count or len(expected)!=count or
            any(r[:2]!=old[:2] or not r[2] or "\ufffd" in r[2] for r,old in zip(rows,expected))):
        raise ValueError("目录行业、项号或总条目有变化")
    return rows


class _Article(HTMLParser):
    def __init__(self):
        super().__init__()
        self.text, self.links, self.skip = [], [], 0

    def handle_starttag(self,tag,attrs):
        if tag in ("script","style","head","template"):
            self.skip += 1
        if tag == "a" and not self.skip:
            self.links.append(dict(attrs).get("href") or "")

    def handle_endtag(self,tag):
        if tag in ("script","style","head","template"):
            self.skip = max(0,self.skip-1)

    def handle_data(self,data):
        if not self.skip:
            self.text.append(data)


def _article(raw,rule,target=None):
    if len(raw) > 4*1024*1024 or sha256(raw).hexdigest()!=rule["sha256"]:
        return False
    html = _Article()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("gb18030")
    html.feed(text)
    html.close()
    if not rule["marker"] or re.sub(r"\s+","",rule["marker"]) not in re.sub(r"\s+","","".join(html.text)):
        return False
    return not target or any(urljoin(rule["url"],s)==target for s in html.links)


def _official_list(records):
    """A match feed may only contain the same public corporate fields as the shipped list."""
    if not isinstance(records,dict) or set(records)!={"supplier","filing"}:
        raise ValueError("名录类别异常")
    for kind,groups in records.items():
        if not isinstance(groups,list) or not groups:
            raise ValueError("缺少已收录名录")
        for group in groups:
            if (set(group)!={"sourceUrl","published","sha256","records"} or
                    not re.fullmatch(r"\d{4}-\d{2}-\d{2}",group["published"]) or
                    not re.fullmatch(r"[a-f0-9]{64}",group["sha256"]) or
                    not isinstance(group["records"],list) or not group["records"]):
                raise ValueError("名录来源不完整")
            _official(group["sourceUrl"],COMMERCE)
            for row in group["records"]:
                if (not isinstance(row,dict) or not isinstance(row.get("company"),str)
                        or not 0 < len(row["company"].strip()) <= 200):
                    raise ValueError("企业名称异常")
                if kind == "filing":
                    if set(row)!={"company","page"} or type(row["page"]) is not int or row["page"]<1:
                        raise ValueError("备案名录字段不符")
                elif (set(row)!={"company","goods","effective","creditCode"} or
                      not re.fullmatch("[0-9A-Z]{18}",row["creditCode"]) or
                      not isinstance(row["goods"],str) or not 0 < len(row["goods"]) <= 1000 or
                      row["effective"] is not None and not re.fullmatch(r"\d{4}-\d{2}-\d{2}",row["effective"])):
                    raise ValueError("自产货物名录字段不符")


def _empty():
    return {"schema":1,"checkedAt":"","sources":[],"updates":{},"news":[]}


def _time(value):
    date = datetime.fromisoformat(value)
    if date.tzinfo is None:
        raise ValueError("核对时间缺少时区")
    return date


def _link(row,source=False,host=None):
    _official(row["url"],host)
    if not isinstance(row["title"],str) or not 0 < len(row["title"]) <= 300:
        raise ValueError("资料标题异常")
    result = {"title":row["title"],"url":row["url"]}
    if source:
        _time(row["checkedAt"])
        if row["status"] not in {"verified","updated","review","error"}:
            raise ValueError("状态异常")
        result.update(status=row["status"],checkedAt=row["checkedAt"])
    return result


def _validate_update(key,value):
    counts = {"industry":1005,"levy":2323,"projects":176,"foreign":721}
    if key=="companies":
        _official_list(value)
        return
    rows = value["rows"] if key in ("industry","levy") else value
    if key not in counts or not isinstance(rows,list) or len(rows)!=counts[key]:
        raise ValueError("索引条目不完整")


def _validate(feed):
    if set(feed)!=set(_empty()) or feed["schema"]!=1:
        raise ValueError("快照版本异常")
    _time(feed["checkedAt"])
    for name in ("news","sources"):
        entries = feed[name]
        if not isinstance(entries,list) or any(_link(r,name=="sources")!=r for r in entries):
            raise ValueError("索引来源异常")
    for key,value in feed["updates"].items():
        _validate_update(key,value)


def _directory(folder):
    root = Path(folder).absolute()
    resolved = root.resolve()
    directory = root/"policy-match"
    # The development server keeps non-public state in .data. No other
    # directory under the application tree may be a snapshot root.
    if (root.is_symlink() or directory.is_symlink() or
            directory.resolve()!=resolved/"policy-match" or
            root==HERE/".data" and resolved!=root or
            resolved.is_relative_to(HERE) and resolved!=HERE/".data"):
        raise ValueError("同步目录须位于指定数据目录")
    return directory


def _load(folder):
    try:
        directory = _directory(folder)
    except (OSError,ValueError,RuntimeError):
        return _empty(),{}
    for name in ("current.json","last-good.json"):
        file = directory/name
        try:
            if file.is_symlink() or not 0 < file.stat().st_size <= MAX_BYTES:
                continue
            record = json.loads(file.read_bytes())
            data = record["data"]
            if record["sha256"]!=_digest(data) or data["base"]!=_bundle()[0]:
                continue
            _validate(data["feed"])
            if not isinstance(data["digests"],dict):
                continue
            return data["feed"],data["digests"]
        except (OSError,ValueError,KeyError,TypeError,AttributeError,RecursionError):
            continue
    return _empty(),{}


def read(folder):
    """Local snapshot only. No network, database writes, or PDF import on this path."""
    return _load(folder)[0]


def _persist(folder,feed,digests,base):
    _validate(feed)
    data = {"feed":feed,"digests":digests,"base":base}
    raw = json.dumps({"sha256":_digest(data),"data":data},ensure_ascii=False,separators=(",",":")).encode()
    if len(raw)>MAX_BYTES:
        raise ValueError("快照超出限制")
    directory = _directory(folder)
    names = ("current.json","last-good.json")
    if any((directory/name).is_symlink() for name in names):
        raise ValueError("快照文件不可重定向")
    directory.mkdir(parents=True,exist_ok=True)
    for name in names:
        tmp = directory/("pending-"+uuid4().hex)
        with tmp.open("xb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp,directory/name)


def _notices(feed,companies,fetch,checked):
    old = feed["updates"].get("companies",companies)
    try:
        _parser_path()
        import policy_match_notices
        notices,news,sources = policy_match_notices.refresh(copy.deepcopy(old),fetch,checked)
        _official_list(notices)
        if any(not all(item in notices[k] for item in old[k]) for k in old):
            raise ValueError("名录缺少历史公告")
        checked_news = [_link(item,host=COMMERCE) for item in news]
        checked_sources = [_link(item,True,COMMERCE) for item in sources]
        if not checked_sources:
            raise ValueError("缺少名录核对状态")
    except _Stopped:
        raise
    except Exception:
        # Never replace a validated list with partial or unrecognised company data.
        feed["sources"].append({"title":"海南省商务厅企业公告","url":NOTICE_LIST,
                                "status":"error","checkedAt":checked})
        return
    if notices!=companies:
        feed["updates"]["companies"]=notices
    feed["sources"].extend(checked_sources)
    feed["news"].extend(checked_news)


def refresh(folder, stop=None, *, fetch=None, now=None):
    """Run one complete sweep. Do not publish a half-built snapshot on shutdown."""
    _check(stop)
    base,specs,rules,companies,index = _bundle()
    previous,digests = _load(folder)
    checked = (now or datetime.now(timezone.utc)).astimezone(timezone.utc).isoformat(timespec="seconds")
    feed = _empty()
    feed.update(checkedAt=checked,updates=previous["updates"])
    rules_ok = set()

    def get(url):
        _official(url)
        _check(stop)
        raw = fetch(url) if fetch is not None else _download(url,stop)
        _check(stop)
        if not isinstance(raw,bytes) or not 0 < len(raw) <= MAX_BYTES:
            raise ValueError("资料为空或过大")
        return raw

    def record(title,url,status):
        feed["sources"].append({"title":title,"url":url,"status":status,"checkedAt":checked})
        if status == "review":
            feed["news"].append({"title":title,"url":url})

    for rule in rules:
        status = "error"
        try:
            raw = get(rule["url"])
            target = next((source[1] for source in specs.values() if source[3]==rule["id"]),None)
            status = "review"
            if _article(raw,rule,target):
                rules_ok.add(rule["id"])
                status = "verified"
        except _Stopped:
            raise
        except Exception:
            _LOG.warning("法规页面未能完成核对，保留上次资料")
        record(rule["title"],rule["url"],status)

    for key,(title,url,known,notice) in specs.items():
        status = "error"
        try:
            raw = get(url)
            digest = sha256(raw).hexdigest()
            status = "review"
            # A changed page must not revoke a known attachment. But a new
            # attachment must still be tied to the reviewed issuing notice.
            if digest == known:
                feed["updates"].pop(key,None)
                digests.pop(key,None)
                status = "verified"
            elif digests.get(key)==digest and key in feed["updates"]:
                status = "verified"
            elif not notice or notice in rules_ok:
                value = _parse_attachment(key,raw,index)
                _validate_update(key,value)
                if key in ("industry","levy") and value["sha256"]!=digest:
                    raise ValueError("附件校验失败")
                if key=="industry" and value["url"]!=url or key=="levy" and value["sourceUrl"]!=url:
                    raise ValueError("附件来源错位")
                if key=="levy":
                    value["checkedAt"]=checked[:10]
                feed["updates"][key]=value
                digests[key]=digest
                status = "updated"
        except _Stopped:
            raise
        except Exception:
            _LOG.warning("目录附件未能完成核对，保留已验证版本")
        record(title,url,status)

    remaining = 40
    end = time.monotonic()+240

    def commerce(url):
        nonlocal remaining
        _official(url,COMMERCE)
        if remaining<=0 or time.monotonic()>=end:
            raise TimeoutError
        remaining -= 1
        return get(url)

    _notices(feed,companies,commerce,checked)
    _check(stop)
    verified = {s["url"] for s in feed["sources"] if s["status"] in ("verified","updated")}
    pending = {item["url"]:item for item in previous["news"] if item["url"] not in verified}
    pending.update((item["url"],item) for item in feed["news"])
    feed["news"] = list(pending.values())[-80:]
    _persist(folder,feed,digests,base)
    return feed


def next_delay(folder,now=None):
    checked = read(folder)["checkedAt"]
    if not checked:
        return 0
    age = ((now or datetime.now(timezone.utc))-_time(checked)).total_seconds()
    return max(0,DAY-age) if age>=0 else 0


def _loop(folder,stop):
    while not stop.is_set():
        try:
            with _SYNC:
                delay = next_delay(folder)
                if not delay:
                    refresh(folder,stop)
                    delay = next_delay(folder) or DAY
        except _Stopped:
            return
        except Exception:
            _LOG.warning("政策资料检查未完成，暂用上次快照")
            delay = 3600
        if stop.wait(delay):
            return


def start(folder,stop):
    thread = threading.Thread(target=_loop,args=(folder,stop),name="policy-match-sync",daemon=True)
    thread.start()
    return thread
