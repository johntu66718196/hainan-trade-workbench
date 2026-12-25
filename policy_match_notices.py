"""Validate Hainan Department of Commerce announcements with an injected official fetcher."""
from copy import deepcopy
from datetime import date, datetime
from hashlib import sha256
from html.parser import HTMLParser
import re
from unicodedata import normalize

HOST = "https://dofcom.hainan.gov.cn"
ROOT = HOST + "/dofcom/0400/"
LISTS = (ROOT + "list.shtml", ROOT + "list_2.shtml")
STEM = re.escape(ROOT) + r"20[0-9]{2}(?:0[1-9]|1[0-2])/[a-f0-9]{32}"
ARTICLE = re.compile(STEM + r"\.shtml")
PDF = re.compile(STEM + r"/files/[a-f0-9]{32}\.pdf")
REGISTRY = "《经认定的海南自产货物企业（货物）名录》"
BATCH = r"第[一二三四五六七八九十百零0-9]{1,5}批"
SUPPLIER = re.compile(
    rf"海南省商务厅关于(?:发布纳入{REGISTRY}的(?:{BATCH})?企业（货物）|将.{{1,96}}纳入{REGISTRY})的通知"
)
FILING = re.compile(
    rf"海南省商务厅(?:海南省工业和信息化厅海口海关)?关于发布加工增值免关税政策(首批|{BATCH})试点转备案企业名单的公告"
)
STOP = re.compile(
    r"撤销|撤回|移出|剔除|删除|失效|无效|过期|到期|终止|取消|暂停|废止|撤下|作废|更正|变更|"
    r"不再|不予|不符合|未通过|未认定|不认定|禁止纳入|不可被|不得纳入|不纳入|收回|撤消|拟纳入|拟将|草案|异议期"
)
HEADER = ["序号", "单位名称", "统一社会信用代码", "货物", "所在市县"]


def _require(ok):
    if not ok:
        raise ValueError("公告来源、状态或结构有变，需复核原文")


def _safe(value, limit=160):
    return bool(value and len(value) <= limit and not re.search(r"[<>&\x00-\x1f\ufffd]", value))


def _compact(value):
    return "".join(value.split())


class _Page(HTMLParser):
    """Capture only the official list, title, published body and explicit table cells."""

    def __init__(self, raw):
        super().__init__()
        _require(isinstance(raw, bytes) and len(raw) <= 2 * 1024 * 1024)
        self.meta, self.text = {}, {}
        self.stack, self.entries, self.links, self.tables = [], [], [], []
        self.source = raw.decode("utf-8-sig")
        self.feed(self.source)
        self.close()
        _require(not self.stack and self.meta.get("SiteName") == "海南省商务厅"
                 and self.meta.get("ColumnName") == "公示公告")

    def handle_starttag(self, tag, pairs):
        attrs = dict(pairs)
        key = attrs.get("name")
        if tag == "meta" and key in ("SiteName", "ColumnName", "ArticleTitle", "PubDate"):
            _require(key not in self.meta and len(attrs) == len(pairs))
            self.meta[key] = _compact(attrs.get("content") or "")
        if self.stack and self.stack[0][0] == "ucapcontent":
            style = _compact(attrs.get("style") or "").lower()
            _require("hidden" not in attrs and attrs.get("aria-hidden") != "true"
                     and "display:none" not in style and "visibility:hidden" not in style)
        if not self.stack:
            if tag not in ("title", "ucaptitle", "ucapcontent") and not (
                    tag == "ul" and attrs.get("class") == "flfg_038-01"):
                return
            _require(tag == "ucaptitle" or tag not in self.text)
        else:
            parent = self.stack[-1][0]
            in_list = self.stack[0][0] == "ul"
            if not in_list:
                _require(tag not in ("script", "iframe", "style", "object", "template"))
            if tag not in (("li", "a", "em") if in_list else ("table", "tr", "td", "th", "a")):
                return
            rule = {"li": "ul", "em": "li", "table": "ucapcontent", "tr": "table",
                    "td": "tr", "th": "tr", "a": "li" if in_list else "ucapcontent"}
            _require(parent == rule[tag] and len(attrs) == len(pairs))
            if tag == "li":
                self.entries.append([])
            elif tag == "table":
                self.tables.append([])
            elif tag == "tr":
                self.tables[-1].append([])
        self.stack.append((tag, attrs, []))

    def handle_data(self, text):
        if self.stack:
            self.stack[-1][2].append(text)

    def handle_endtag(self, tag):
        if not any(frame[0] == tag for frame in self.stack):
            return
        name, attrs, chunks = self.stack.pop()
        _require(name == tag)
        text = _compact("".join(chunks))
        if not self.stack:
            # Desktop and mobile article headings both occur in the official template.
            _require(tag not in self.text or self.text[tag] == text)
            self.text[tag] = text
        elif tag == "a":
            href = attrs.get("href") or ""
            if self.stack[0][0] == "ul":
                self.entries[-1].extend([href, text])
            else:
                self.links.append((href, text))
        elif tag == "em":
            self.entries[-1].append(text)
        elif tag in ("td", "th"):
            span = attrs.get("rowspan", "1")
            _require(attrs.get("colspan", "1") == "1" and re.fullmatch("[1-9][0-9]{0,2}", span or ""))
            self.tables[-1][-1].append((text, int(span)))


def _topic(title):
    if "自产货物" in title:
        return "supplier"
    if "加工增值" in title and ("备案" in title or "试点" in title):
        return "filing"
    return None


def _formal(kind, title):
    if not _safe(title) or STOP.search(title) or re.search("拟|征求|公示|草案", title):
        return False
    return (SUPPLIER if kind == "supplier" else FILING).fullmatch(title)


def _discover(raw, number):
    page = _Page(raw)
    _require(page.text.get("title") == "公示公告--海南省商务厅" and "ul" in page.text)
    marker = re.findall(r"createPageHTML\('page_div',(\d+),\s*(\d+),'list','shtml',(\d+)\)", page.source)
    _require(len(marker) == 1 and int(marker[0][1]) == number and len(page.entries) == 20)
    found = {}
    for item in page.entries:
        _require(len(item) == 3)
        href, title, day = item
        kind = _topic(title)
        if not kind or "拟" in title:
            continue
        url = HOST + href if href.startswith("/") else href
        _require(ARTICLE.fullmatch(url) and _safe(title) and url not in found)
        _require(date.fromisoformat(day).isoformat() == day)
        found[url] = kind, title, day
    return found


def _products(table, published):
    _require(2 <= len(table) <= 1001 and all(span == 1 for _, span in table[0]))
    header = [value for value, _ in table[0]]
    _require(header[:5] == HEADER and header[5:] in (["生效日期"], ["发布日期"]))
    rows, codes, names, keys = [], set(), set(), set()
    remaining = 0
    for cells in table[1:]:
        # All five identity fields must span exactly the same product rows.
        if remaining:
            _require(len(cells) == 1 and cells[0][1] == 1)
            goods = cells[0][0]
            remaining -= 1
        else:
            _require(len(cells) == 6 and cells[3][1] == 1)
            serial, company, code, goods, city, day = [cell[0] for cell in cells]
            _require(len({cells[i][1] for i in (0, 1, 2, 4, 5)}) == 1)
            remaining = cells[0][1] - 1
            _require(serial == str(len(codes) + 1) and _safe(company) and _safe(city, 32)
                     and re.fullmatch("[0-9A-Z]{18}", code) and code not in codes and company not in names)
            codes.add(code)
            names.add(company)
            match = re.fullmatch(r"(?:本次新增[，,])?([0-9]{4})年([0-9]{1,2})月([0-9]{1,2})日", day)
            _require(match)
            stamp = date(*map(int, match.groups())).isoformat()
            _require("2025-12-18" <= stamp <= published)
            effective = stamp if header[5] == "生效日期" else None
            _require(effective is not None or stamp == published)
        for product in goods.split("、"):
            key = (code, normalize("NFKC", product))
            _require(_safe(product) and key not in keys)
            keys.add(key)
            rows.append({"company": company, "creditCode": code, "goods": product, "effective": effective})
    _require(not remaining and rows)
    return rows


def _filing(raw, name):
    import fitz

    _require(raw.startswith(b"%PDF-") and len(raw) <= 20*1024*1024 and raw.rstrip().endswith(b"%%EOF"))
    records, seen = [], set()
    remaining = 0
    try:
        with fitz.open(filetype="pdf", stream=raw) as doc:
            _require(not doc.is_repaired and not doc.needs_pass and 1 <= len(doc) <= 40)
            for number, page in enumerate(doc, 1):
                lines = [_compact(line) for line in page.get_text().splitlines() if line.strip()]
                _require(lines and lines.pop(0) == f"-{number}-")
                if number == 1:
                    _require(lines[:2] == ["附件", name])
                    lines = lines[2:]
                _require(lines[:3] == ["序号", "所在市县", "企业名称"])
                pos = 3
                while pos < len(lines):
                    _require(lines[pos] == str(len(records) + 1))
                    pos += 1
                    if not remaining:
                        group = re.fullmatch(r"[\u3400-\u9fff]{2,20}[（(]([1-9][0-9]{0,3})家[)）]", lines[pos])
                        _require(group)
                        remaining = int(group[1])
                        pos += 1
                    company = lines[pos]
                    key = normalize("NFKC", company)
                    _require(_safe(company) and company.endswith("公司") and key not in seen)
                    seen.add(key)
                    records.append({"company": company, "page": number})
                    remaining -= 1
                    pos += 1
    except (fitz.FileDataError, RuntimeError, OSError, IndexError, TypeError) as exc:
        raise ValueError("转备案附件不完整") from exc
    _require(records and not remaining)
    return records


def _article(raw, kind, title, published, url):
    page = _Page(raw)
    heading = page.meta.get("ArticleTitle", "")
    stamp = page.meta.get("PubDate", "")
    _require(re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:\d{2}:\d{2}:\d{2})?", stamp)
             and stamp[:10] == published and (not title or title == heading)
             and page.text.get("ucaptitle") == heading
             and page.text.get("title") == heading + "_公示公告_海南省商务厅")
    formal = _formal(kind, heading)
    body = page.text.get("ucapcontent", "")
    _require(formal and body and not STOP.search(body))
    if kind == "supplier":
        _require(len(page.tables) == 1 and not page.links and REGISTRY in body
                 and "认定以下企业符合申请条件" in body and "可被纳入增值成分" in body)
        return heading, url, _products(page.tables[0], published)
    batch = "第一批" if formal[1] == "首批" else formal[1]
    name = batch + "加工增值试点转备案企业名单"
    _require(not page.tables and len(page.links) == 1 and "现予发布" in body and name in body)
    path, text = page.links[0]
    _require(text == name)
    stem = url.removesuffix(".shtml")
    if path.startswith("/"):
        path = HOST + path
    elif not path.startswith(HOST + "/"):
        path = url.rsplit("/", 1)[0] + "/" + path
    _require(PDF.fullmatch(path) and path.startswith(stem + "/files/"))
    return heading, path, name


def _consistent(previous, kind, records):
    """Repeated historical rows are evidence, never new or separate eligibility."""
    existing = [r for issue in previous for r in issue["records"]]
    if kind == "filing":
        names = {normalize("NFKC", r["company"]) for r in existing}
        return not any(normalize("NFKC", r["company"]) in names for r in records)
    credit = {r["creditCode"]: normalize("NFKC", r["company"]) for r in existing}
    names = {name: code for code, name in credit.items()}
    def key(r):
        return r["creditCode"], normalize("NFKC", r["goods"])
    dates = {key(r): r["effective"] for r in existing}
    additions = False
    for record in records:
        company = normalize("NFKC", record["company"])
        code = record["creditCode"]
        if credit.get(code, company) != company or names.get(company, code) != code:
            return False
        if key(record) not in dates:
            additions = True
        elif record["effective"] != dates[key(record)]:
            return False
    return additions


class _Unavailable(Exception):
    pass


def refresh(companies, fetch, checked_at):
    """Return a new catalog, review links and source states. No persistence or network of its own."""
    today = datetime.fromisoformat(checked_at).date().isoformat()
    notices = deepcopy(companies)
    news, sources, queue, conflicts = [], [], {}, set()
    labels = {"supplier": "海南自产货物企业名录", "filing": "加工增值试点转备案企业名单"}

    def report(url, title, status):
        sources.append({"title": title, "url": url, "status": status, "checkedAt": checked_at})
        if status in ("review", "error") and not any(item["url"] == url for item in news):
            news.append({"title": title, "url": url})

    def read(url):
        try:
            raw = fetch(url)
        except (ValueError, OSError) as exc:
            raise _Unavailable from exc
        if not isinstance(raw, bytes) or not raw:
            raise _Unavailable
        return raw

    for kind in labels:
        for prior in notices[kind]:
            source = prior["sourceUrl"]
            if not (ARTICLE if kind == "supplier" else PDF).fullmatch(source):
                report(LISTS[0], labels[kind] + "历史来源待核", "review")
                continue
            url = source if kind == "supplier" else source.split("/files/")[0] + ".shtml"
            if url in queue:
                conflicts.add(url)
                report(url, labels[kind] + "重复来源待核", "review")
                continue
            queue[url] = kind, "", prior["published"], prior

    for number, url in enumerate(LISTS, 1):
        label = f"海南省商务厅公示公告（第{number}页）"
        try:
            entries = _discover(read(url), number)
        except _Unavailable:
            report(url, label, "error")
            continue
        except (ValueError, AssertionError):
            report(url, label, "review")
            continue
        report(url, label, "verified")
        for article, (kind, title, published) in entries.items():
            prior = None
            if article in queue:
                old_kind, old_title, old_day, prior = queue[article]
                if old_kind != kind or old_day != published or (old_title and old_title != title):
                    conflicts.add(article)
                    report(article, title, "review")
                    continue
            queue[article] = kind, title, published, prior

    for url, (kind, title, published, prior) in queue.items():
        if url in conflicts:
            continue
        label = title or f"{labels[kind]}（{published}）"
        source = url
        try:
            start = "2025-12-18" if kind == "supplier" else "2025-11-17"
            _require(start <= published <= today and date.fromisoformat(published).isoformat() == published)
            _require(url.startswith(ROOT + published[:7].replace("-", "") + "/"))
            _require(not title or _formal(kind, title))
            raw = read(url)
            label, link, data = _article(raw, kind, title, published, url)
            if kind == "filing":
                _require(not prior or link == prior["sourceUrl"])
                report(url, label, "verified")
                source, label = link, data
                raw = read(source)
                records = _filing(raw, data)
            else:
                records = data
            if prior:
                _require(prior["records"] == records and prior["sha256"] == sha256(raw).hexdigest())
                status = "verified"
            else:
                _require(_consistent(notices[kind], kind, records))
                notices[kind].append({"published": published, "sourceUrl": source,
                                      "sha256": sha256(raw).hexdigest(), "records": records})
                status = "updated"
        except _Unavailable:
            status = "error"
        except (ValueError, AssertionError):
            status = "review"
        report(source, label, status)
        if prior and kind == "filing" and source == url:
            # The known PDF remains historical evidence, but the failed parent
            # page can no longer establish that it is still the announced file.
            report(prior["sourceUrl"], labels[kind] + f"附件（{published}）", "review")
    return notices, news, sources
