"""Procurement leads read from official notices. Every fact shown carries a verbatim quote from the page."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from html.parser import HTMLParser
from http.client import HTTPException
import json
import re
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import research
from policy_library_query import local_request

HOST = "www.ccgp.gov.cn"
SOURCE = "中国政府采购网"
PATH = re.compile(r"/cggg/(?:zygg|dfgg)/[a-z]+/\d{6}/t\d{8}_\d+\.htm")
MAX_BYTES = 1_400_000
SNAPSHOT = Path(__file__).with_name("leads-snapshot.json")
BEIJING = timezone(timedelta(hours=8))
GAP = 2  # seconds between outbound reads
TOTAL = 20  # seconds for one notice, headers and body together
WAIT = 5  # seconds a reader waits for another read to finish
KEEP = 600  # seconds a read stays in the cache

BUDGET = re.compile(r"预算金额(?:[（(](万元|元)[）)])?\s*[:：]\s*[￥¥]?\s*(\d[\d,，]{0,24}(?:\.\d{1,10})?)(?![\d.,，])[^\S\n]*(万元|万|元)?(?![^\S\n]*(?:万|亿|美元|美金|欧元|港元|日元|英镑|USD|EUR|HKD))", re.I)
AMOUNT_QUOTE = re.compile(
    r"(?:(?:采购控制价|最高限价|上限价|预算金额)(?:[（(](万元|元|如有)[）)])?\s*[:：]\s*)?"
    r"[￥¥]?\s*(\d[\d,，]*(?:\.\d+)?)\s*(万元|万|元)?")
# The bid deadline. Notices also give a last day for collecting documents, which is not it.
DEADLINE = re.compile(r"(?m)(?:并于|(?:提交|递交)\S{0,8}截止时间[:：]|投标截止时间[:：]|^截止时间[:：])\s*(\d{4})\s*[年-]\s*(\d{1,2})\s*[月-]\s*(\d{1,2})\s*日?\s*(\d{1,2})\s*[:：点时]\s*(\d{1,2})?")
PUBLISHED = re.compile(r"(?m)^公告时间\s*\n\s*(\d{4})年(\d{1,2})月(\d{1,2})日")
CONTACT = re.compile(r"1[3-9]\d{9}|\d{3,4}-\d{7,8}|联系人|联系方式")
REFUSE = "不允许|不接受|不得|禁止|拒绝"

# What a Hainan factory would import and make for each kind of goods a buyer asks for.
PRODUCTS = (
    {"label": "咖啡", "words": ("咖啡",), "besides": "机厅店馆杯桌壶具", "material": "咖啡生豆", "made": "烘焙成咖啡熟豆"},
    {"label": "食用油", "words": ("食用油", "大豆油", "菜籽油", "花生油"), "material": "大豆", "made": "压榨精炼成食用油"},
    {"label": "牛肉", "words": ("牛肉",), "material": "冷冻牛肉", "made": "加工成牛肉制品"},
    {"label": "坚果", "words": ("坚果",), "material": "坚果原料", "made": "烘烤调味成坚果制品"},
)

ADVICE = {
    "ask": ("先问清楚", "公告写明不允许进口。用进口料在海南加工后的产品是否算进口产品，要先向采购人问清楚。"),
    "check": ("先核对资格", "这个项目只面向中小企业，先确认本企业的规模划型。"),
    "try": ("可以先算", "公告正文没有提到进口限制，详细要求以招标文件为准。"),
    "none": ("暂不能测算", "公告里没有找到目前能测算的产品：" + "、".join(p["label"] for p in PRODUCTS) + "。"),
}


def notice_url(url):
    """The canonical https address of one notice page, or ValueError for anything else."""
    p = urlsplit(str(url or ""))
    if (p.scheme not in ("http", "https") or p.netloc != HOST or p.query or p.fragment
            or not PATH.fullmatch(p.path)):
        raise ValueError("只能读取中国政府采购网的公告正文链接")
    return "https://" + HOST + p.path


class _Redirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if notice_url(newurl) != notice_url(req.full_url):
            raise ValueError("公告跳转到了别的页面")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_notice(url):
    request = Request(notice_url(url), headers={"User-Agent": "HainanTradeDesk public notice reader"})
    started, chunks, size = time.monotonic(), [], 0
    with build_opener(_Redirect()).open(request, timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError("官方页面没有返回公告正文")
        # The socket timeout covers one wait; a page that trickles in needs a limit on the whole read.
        while size <= MAX_BYTES:
            if time.monotonic() - started > TOTAL:
                raise TimeoutError("公告页面读取超时")
            chunk = response.read1(65536)
            if not chunk:
                break
            chunks.append(chunk)
            size += len(chunk)
    if not size or size > MAX_BYTES:
        raise ValueError("公告页面为空或过大")
    return b"".join(chunks)


class _Text(HTMLParser):
    BLOCKS = {"p", "div", "br", "tr", "td", "th", "li", "h1", "h2", "h3", "h4", "table"}

    def __init__(self):
        super().__init__()
        self.parts, self.hidden = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript"):
            self.hidden += 1
        elif tag in self.BLOCKS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript"):
            self.hidden = max(0, self.hidden - 1)
        elif tag in self.BLOCKS:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def page_text(raw):
    doc = _Text()
    doc.feed(raw.decode("utf-8", "replace"))
    lines = (re.sub(r"[ \t\r\xa0​-‍　]+", " ", line).strip() for line in "".join(doc.parts).split("\n"))
    return "\n".join(line for line in lines if line)


def squash(text):
    return re.sub(r"\s+", "", str(text or ""))


def _after(text, label):
    found = re.search(rf"(?m)^{label}\s*\n\s*(.+)$", text)
    return found.group(1).strip()[:120] if found else ""


def _lines(text, word):
    return [line.strip() for line in text.split("\n") if word in line]


def _answer(line):
    """是 or 否 for a line phrased as a question; None when the line does not answer it."""
    hit = re.search(r"[:：]\s*(是|否)(?![\u4e00-\u9fff])", line)
    return hit.group(1) if hit else None


def _import(line):
    if "是否" in line:
        return {"是": "允许进口", "否": "不允许进口"}.get(_answer(line))
    if re.search(rf"(?:{REFUSE})(?:采购|提供|使用|投标)?进口", line):
        return "不允许进口"
    return "允许进口" if re.search(r"(?:允许|接受)(?:采购)?进口", line) else None


def _consortium(line):
    if "是否" in line or "是/否" in line:
        return {"是": "接受联合体", "否": "不接受联合体"}.get(_answer(line))
    if re.search(rf"(?:{REFUSE})\s*[）)]?\s*联合体|[（(]\s*否\s*[）)]", line):
        return "不接受联合体"
    # "接受联合体投标的，……" sets a condition; it does not say the project accepts one.
    return "接受联合体" if re.search(r"(?:接受|允许)联合体投标(?!的)", line) else None


def _sme(line):
    if "是否" in line:
        return "只面向中小企业" if _answer(line) == "是" else None
    return None if re.search(r"不属于|不是|非专门|不专门|未专门", line) else "只面向中小企业"


CLAUSES = (("import", "进口", _import), ("consortium", "联合体投标", _consortium),
           ("sme", "专门面向中小企业", _sme), ("nongmo", "非转基因", lambda line: "要求非转基因"))


def _clauses(text):
    """One clause of each kind, from the first line that states it. A line that only mentions the word is passed over."""
    found = []
    for kind, word, label_of in CLAUSES:
        for line in _lines(text, word):
            label = label_of(line)
            if label:
                start = max(0, min(line.find(word) - 40, len(line) - 120))
                found.append({"kind": kind, "label": label, "quote": line[start:start + 120]})
                break
    return found


def extract(text):
    """Standard fields of a procurement notice. Each number keeps the words it was read from."""
    budget = BUDGET.search(text)
    if budget:
        named, digits, unit = budget.groups()
        value = float(digits.replace(",", "").replace("，", "")) * (10000 if (unit or named or "").startswith("万") else 1)
        budget = {"yuan": int(value) if value == int(value) else round(value, 2), "quote": budget.group(0).strip()}
    deadline = DEADLINE.search(text)
    if deadline:
        y, m, d, hh, mm = (int(x or 0) for x in deadline.groups())
        deadline = {"at": f"{y:04d}-{m:02d}-{d:02d}T{hh:02d}:{mm:02d}", "quote": deadline.group(0).strip()}
    day = PUBLISHED.search(text)
    return {"title": _after(text, "采购项目名称"), "buyer": _after(text, "采购单位"), "region": _after(text, "行政区域"),
            "published": "{:04d}-{:02d}-{:02d}".format(*map(int, day.groups())) if day else "",
            "budget": budget or None, "deadline": deadline or None, "clauses": _clauses(text)}


def advise(clauses, routed=True):
    kinds = {c.get("kind"): c.get("label") for c in clauses}
    call = "ask" if kinds.get("import") == "不允许进口" else "check" if "sme" in kinds else "try" if routed else "none"
    return {"call": call, "label": ADVICE[call][0], "why": ADVICE[call][1]}


def _route(title, text, region):
    # Notices name a province, a city or a district; a district alone tells a reader nothing.
    named = re.fullmatch(r"[\u4e00-\u9fff]{1,12}?(?:省|自治区|市)", region)
    place = re.sub(r"(?:维吾尔|壮族|回族)?自治区$|省$|市$", "", region) if named else "内地"
    for where in (title, text):
        for item in PRODUCTS:
            # 咖啡机 is a machine, not coffee.
            besides = f"(?![{item['besides']}])" if item.get("besides") else ""
            if re.search(f"(?:{'|'.join(item['words'])}){besides}", where):
                return item["label"], f"进口{item['material']}，在海南{item['made']}，再卖到{place}"
    return "", ""


def verified_points(points, text):
    """Keep only reading notes whose quote appears in the page, whoever wrote them. Notes that name a contact are dropped."""
    body, kept = squash(text), []
    for item in points if isinstance(points, list) else []:
        if not isinstance(item, dict):
            continue
        point, quote = str(item.get("point") or "").strip()[:80], str(item.get("quote") or "").strip()[:200]
        if point and len(squash(quote)) >= 4 and squash(quote) in body and not CONTACT.search(point + quote):
            kept.append({"point": point, "quote": quote})
    return kept[:6]


def read_page(url, fetcher=None):
    url = notice_url(url)
    raw = (fetcher or fetch_notice)(url)
    text = page_text(raw)
    facts = extract(text)
    if not facts["budget"]:
        raise ValueError("页面里没有找到预算金额，可能不是采购公告")
    product, scenario = _route(facts["title"], text, facts["region"])
    lead = {"id": "ccgp-" + url.rsplit("_", 1)[1].split(".")[0], "url": url, "source": SOURCE,
            "fetchedAt": datetime.now(BEIJING).isoformat(timespec="seconds"), "digest": sha256(raw).hexdigest(),
            **facts, "product": product, "scenario": scenario, "advice": advise(facts["clauses"], bool(scenario)),
            "reading": [], "method": "程序提取"}
    return lead, text


def read(url, fetcher=None):
    return read_page(url, fetcher)[0]


def enrich(key, lead, text):
    """Let the model point at requirements a template cannot name. Anything it did not quote is dropped."""
    instruction = ("你在读一份中国政府采购公告。列出供应商投标前最需要知道的要求，最多 4 条，例如附带服务、资格、产地或品质限制。"
                   "每条给出 point（不超过 30 字）和 quote（从公告原文逐字摘录，不超过 80 字）。原文没有的内容不要写。"
                   '只输出 JSON：{"points":[{"point":"","quote":""}]}')
    answer = research.ask_json(key, instruction, {"notice": text[:6000]})
    return {**lead, "reading": verified_points(answer.get("points"), text), "method": "程序提取，模型阅读后经原文核对"}


def discover(key, word, count=6):
    """Notice links the search service returns for one kind of goods. Other sites are ignored."""
    found = []
    for item in research.search(key, word + " 招标公告 中国政府采购网", count):
        try:
            url = notice_url(item.get("url"))
        except ValueError:
            continue
        if url not in found:
            found.append(url)
    return found


def notice_index():
    try:
        return json.loads(SNAPSHOT.read_text("utf-8"))
    except (OSError, ValueError):
        return {"checkedAt": "", "source": SOURCE, "leads": []}


def snapshot():
    book = notice_index()
    cases = []
    for name in ("opportunity-water.json", "opportunity-cases.json"):
        try:
            cases.extend(json.loads(Path(__file__).with_name(name).read_text("utf-8")))
        except (OSError, ValueError):
            continue
    ids = {item["id"] for item in cases}
    notices = cases + [item for item in book["leads"] if item["id"] not in ids]
    try:
        sourcing = json.loads(Path(__file__).with_name("opportunity-sourcing.json").read_text("utf-8"))
    except (OSError, ValueError):
        sourcing = {}
    try:
        routes = json.loads(Path(__file__).with_name("opportunity-route-examples.json").read_text("utf-8"))
    except (OSError, ValueError):
        routes = {}
    for notice in notices:
        # The buyer's price and tender conditions always come from the notice.
        extra = sourcing.get(notice["id"], {})
        if extra:
            notice.update({k: extra[k] for k in ("quantity", "requirement", "destination", "delivery", "documentsThrough", "freightRequest", "supply") if k in extra})
        if notice["id"] in routes:
            notice["routePreview"] = routes[notice["id"]]
    return {**book, "source": "采购人及公共采购平台", "leads": notices}


def open_priced_notice(lead, now):
    """Publish only open procurement with a buyer and a matching amount from the notice."""
    budget = lead.get("budget") or {}
    value = budget.get("yuan")
    if type(value) not in (int, float) or not 0 < value < float("inf"):
        return False
    quote = str(budget.get("quote") or "").strip()
    # A price copied from a table cell needs its column heading to identify it as a project amount.
    if not quote.startswith(("预算金额", "采购控制价", "最高限价", "上限价")) and budget.get("label") not in ("采购控制价", "最高限价", "上限价", "预算金额"):
        return False
    match = AMOUNT_QUOTE.fullmatch(quote)
    if not match:
        return False
    column, digits, unit = match.groups()
    unit = unit or column
    if unit is None and budget.get("column") == "分包最高限价（人民币万元）" and budget.get("label") == "最高限价":
        unit = "万元"
    if unit not in ("万元", "万", "元"):
        return False
    quoted = Decimal(digits.replace(",", "").replace("，", "")) * (10000 if unit.startswith("万") else 1)
    if quoted != Decimal(str(value)):
        return False
    if not all(lead.get(k) for k in ("id", "title", "buyer", "source", "url", "fetchedAt")):
        return False
    if lead.get("demo") or lead.get("status") in {"cancelled", "terminated", "closed", "awarded"}:
        return False
    address = urlsplit(lead["url"])
    if address.scheme != "https" or address.hostname not in (
            HOST, "cg.sz-water.com.cn", "www.tzpre.com", "czj.huaian.gov.cn", "ec.jsgx.net", "ggzyfw.beijing.gov.cn"):
        return False
    if address.hostname == "ggzyfw.beijing.gov.cn" and not re.fullmatch(r"/jyxxcggg/\d{8}/\d+\.html", address.path):
        return False
    if address.hostname == HOST and not re.fullmatch(r"/cggg/(?:zygg|dfgg)/(?:gkzb|jzxtp|jzxcs|xj|yqzb)/\d{6}/t\d{8}_\d+\.htm", address.path):
        return False
    deadline = lead.get("deadline") or {}
    try:
        due = datetime.strptime(deadline["at"], "%Y-%m-%dT%H:%M").replace(tzinfo=BEIJING)
    except (ValueError, TypeError, KeyError):
        return False
    return due > now and bool(deadline.get("quote"))


CACHE = {}
_gate = threading.Lock()
_last = [0.0]


def _cached(url):
    kept = CACHE.get(url)
    return kept[1] if kept and time.monotonic() - kept[0] < KEEP else None


def published_cached_notice(lead_id):
    """Resolve a user-opened public notice by ID without fetching a URL from chat."""
    if not lead_id.startswith("ccgp-"):
        return None
    now = datetime.now(BEIJING)
    for url in CACHE.copy():
        lead = _cached(url)
        if lead and lead["id"] == lead_id and open_priced_notice(lead, now):
            return lead
    return None


def _read_once(url):
    """One outbound read at a time, spaced out. None when another read holds the line too long."""
    # shortcut: one line for the whole process; per-visitor limits before this leaves local use.
    if not _gate.acquire(timeout=WAIT):
        return None
    try:
        lead = _cached(url)
        if lead is None:
            time.sleep(max(0.0, GAP - (time.monotonic() - _last[0])))
            try:
                lead = read(url)
            finally:
                _last[0] = time.monotonic()
            if len(CACHE) >= 50:
                CACHE.clear()
            CACHE[url] = (time.monotonic(), lead)
        return lead
    finally:
        _gate.release()


def published_snapshot():
    book = snapshot()
    now = datetime.now(BEIJING)
    leads = [lead for lead in book["leads"] if open_priced_notice(lead, now)]
    for lead in leads:
        last_day = lead.get("documentsThrough")
        if last_day and last_day < now.date().isoformat():
            lead["advice"] = {"call": "registered", "label": "已领文件才可跟进",
                              "why": f"采购文件获取期已于 {last_day} 结束。已取得文件的供应商可继续准备报价。"}
    return {**book, "leads": leads}


def serve(handler, route):
    if route == "/api/leads":
        handler.json(200, {"ok": True, **published_snapshot()})
        return
    # Only this machine's own page may ask for a read; another site's page in the same browser may not.
    if not local_request(handler) or handler.headers.get("Sec-Fetch-Site", "none") not in ("same-origin", "none"):
        handler.fail(404, "没有这项资源")
        return
    try:
        params = parse_qs(urlsplit(handler.path).query, max_num_fields=1)
        if set(params) != {"url"} or len(params["url"]) != 1:
            raise ValueError
        url = notice_url(params["url"][0])
    except ValueError:
        handler.fail(400, "只能读取中国政府采购网的公告正文链接。")
        return
    try:
        lead = _cached(url) or _read_once(url)
    except ValueError as error:
        handler.fail(422, str(error))
        return
    except (OSError, HTTPException):
        handler.fail(502, "官方页面暂时读不到，可以直接打开原文。")
        return
    if lead is None:
        handler.fail(503, "正在读取另一条公告，请稍后再试。")
        return
    if not open_priced_notice(lead, datetime.now(BEIJING)):
        handler.fail(422, "这条公告未收录。请核对采购人是否公开了整笔采购金额，以及是否仍可投标。")
        return
    handler.json(200, {"ok": True, "lead": lead})
