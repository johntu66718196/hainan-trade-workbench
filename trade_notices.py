"""Discover published policy notices. Dates are list publication dates, not dates of effect.

read_notices and read_licence_notices refresh separate source snapshots. Both raise
on a broken or incomplete response so the caller can retain its last good snapshot.
"""
import ast
from datetime import date
from hashlib import sha256
from html.parser import HTMLParser
import json
import re
from urllib.parse import urlencode, urljoin, urlsplit, urlunsplit


MOF_NOTICES_URL = "https://gss.mof.gov.cn/gzdt/zhengcefabu/"
LICENCE_NOTICES_URL = "https://xkzj.mofcom.gov.cn/tzgg/index.html"
_UNIT_PATH = "/api-gateway/jpaas-publish-server/front/page/build/unit"
_MAX_LICENCE_PAGES = 6
_MOF_PATH = re.compile(r"/gzdt/zhengcefabu/[0-9]{6}/t[0-9]{8}_[0-9]+\.htm")
_LICENCE_PATH = re.compile(r"/(?:[a-zA-Z0-9_-]+/)+art/[0-9]{4}/art_[a-f0-9]{32}\.html")


def _article_url(href, listing, pattern):
    value = urlsplit(urljoin(listing, href))
    if (value.scheme != "https" or value.netloc != urlsplit(listing).netloc or value.query
            or not pattern.fullmatch(value.path)):
        raise ValueError("公告列表出现未识别的官方文章地址")
    return urlunsplit((value.scheme, value.netloc, value.path, "", ""))


class _NoticeList(HTMLParser):
    def __init__(self, list_class):
        super().__init__()
        self.list_class = list_class
        self.started = self.closed = False
        self.in_link = self.in_date = False
        self.current = None
        self.rows = []
        self.pagination = None
        self.widget = None

    def handle_starttag(self, tag, pairs):
        attrs = dict(pairs)
        classes = (attrs.get("class") or "").split()
        if tag == "script" and attrs.get("url") == _UNIT_PATH and attrs.get("querydata"):
            if self.widget is not None:
                raise ValueError("公告列表包含多个动态数据入口")
            self.widget = attrs["querydata"]
        if tag == "div" and "pagination" in classes:
            if self.pagination is not None:
                raise ValueError("公告列表包含多个分页控件")
            self.pagination = attrs
        if tag == "ul" and self.list_class in classes:
            if self.started:
                raise ValueError("公告列表重复")
            self.started = True
        if not self.started or self.closed:
            return
        if tag == "li":
            if self.current is not None:
                raise ValueError("公告条目未关闭")
            self.current = {"link": "", "title": "", "text": [], "date": []}
        elif tag == "a" and self.current is not None:
            if self.current["link"] or not attrs.get("href"):
                raise ValueError("公告缺少唯一的文章链接")
            self.current["link"] = attrs["href"]
            self.current["title"] = attrs.get("title") or ""
            self.in_link = True
        elif tag == "span" and self.current is not None and not self.in_link:
            self.in_date = True

    def handle_data(self, text):
        if self.current is not None:
            if self.in_link:
                self.current["text"].append(text)
            elif self.in_date:
                self.current["date"].append(text)

    def handle_endtag(self, tag):
        if not self.started or self.closed:
            return
        if tag == "a":
            self.in_link = False
        elif tag == "span":
            self.in_date = False
        elif tag == "li" and self.current is not None:
            self.rows.append(self.current)
            self.current = None
        elif tag == "ul":
            self.closed = True


def _read_list(html, klass):
    parser = _NoticeList(klass)
    parser.feed(html)
    parser.close()
    if not parser.closed or parser.current is not None or not parser.rows:
        raise ValueError("公告列表为空或不完整")
    return parser


class _ArticleTitle(HTMLParser):
    def __init__(self):
        super().__init__()
        self.title = ""

    def handle_starttag(self, tag, pairs):
        attrs = dict(pairs)
        if tag == "meta" and str(attrs.get("name", "")).lower() == "articletitle":
            self.title = " ".join((attrs.get("content") or "").split())


def _records(rows, fetch, licence=False):
    listing = LICENCE_NOTICES_URL if licence else MOF_NOTICES_URL
    source = "商务部配额许可证事务局" if licence else "财政部关税司"
    path = _LICENCE_PATH if licence else _MOF_PATH
    records = []
    for item in rows:
        url = _article_url(item["link"], listing, path)
        title = " ".join((item["title"] or "".join(item["text"])).split())
        raw_date = "".join(item["date"]).strip().strip("[]")
        if title.endswith(("...", "…")):
            article = _ArticleTitle()
            article.feed(fetch(url).decode("utf-8-sig"))
            article.close()
            if not article.title.startswith(title.rstrip(".…")) or article.title.endswith(("...", "…")):
                raise ValueError("公告正文无法验证列表中截断的标题")
            title = article.title
        if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", raw_date) or not title:
            raise ValueError("缺少公告完整标题或发布日期")
        published = date.fromisoformat(raw_date)
        key = sha256(url.encode("ascii")).hexdigest()
        detail = f"{source}列表发布日期 {published.isoformat()}。请核对公告正文的生效日、货物、贸易方向及适用条件。"
        records.append((published, title, url, {"key": key, "code": "", "title": title, "detail": detail,
                                                "page": None, "url": url}))
    # Date desc, then full title and canonical URL for deterministic ordering.
    records.sort(key=lambda x: (-x[0].toordinal(), x[1], x[2]))
    seen_urls, seen_titles = set(), set()
    result = []
    for published, title, url, record in records:
        if url not in seen_urls and (published, title) not in seen_titles:
            result.append(record)
        seen_urls.add(url)
        seen_titles.add((published, title))
    return result


def read_notices(fetch):
    """财政部关税司政策文件首页。仅发现列表发布事项，不自动变更税率或证明没有其他措施。"""
    listing = _read_list(fetch(MOF_NOTICES_URL).decode("utf-8-sig"), "liBox")
    return _records(listing.rows, fetch)


def _licence_widget(fetch):
    # This is the same public, read-only GET the notices page uses to render
    # its first page and its “下一页” button. Read changing IDs from the page.
    parser = _NoticeList("txtList_01")
    parser.feed(fetch(LICENCE_NOTICES_URL).decode("utf-8-sig"))
    parser.close()
    if not parser.widget or len(parser.widget) > 2048:
        raise ValueError("许可局页面未提供公开公告列表入口")
    query = ast.literal_eval(parser.widget)
    if (not isinstance(query, dict) or query.get("tagId") != "信息列表" or query.get("pageType") != "column"
            or query.get("parseType") != "bulidstatic"
            or any(not re.fullmatch("[a-f0-9]{32}", str(query.get(k))) for k in ("webId", "tplSetId", "pageId"))):
        raise ValueError("许可局公告入口布局已变化")
    return {k: query[k] for k in ("parseType", "webId", "tplSetId", "pageType", "tagId", "pageId")}


def _licence_page(fetch, query, n, size):
    args = {**query}
    if n == 1:
        args["editType"] = "null"
    else:
        args["paramJson"] = json.dumps({"pageNo": n, "pageSize": str(size)}, separators=(",", ":"))
    url = urljoin(LICENCE_NOTICES_URL, _UNIT_PATH) + "?" + urlencode(args)
    packet = json.loads(fetch(url).decode("utf-8-sig"))
    if not isinstance(packet, dict) or packet.get("success") is not True or str(packet.get("code")) != "200":
        raise ValueError("许可局公告列表读取失败")
    data = packet.get("data")
    if not isinstance(data, dict) or not isinstance(data.get("html"), str):
        raise ValueError("许可局未返回公告列表")
    page = _read_list(data["html"], "txtList_01")
    info = page.pagination
    if not info or info.get("pageno") != str(n):
        raise ValueError("许可局页码回执与请求不一致")
    total, size_now = int(info["count"]), int(info["rows"])
    if size_now < 1 or size_now > 100 or total < 1 or len(page.rows) != min(size_now, total - (n - 1) * size_now):
        raise ValueError("许可局分页条数不完整")
    return page.rows, total, size_now


def read_licence_notices(fetch):
    """许可局最新最多六页通知公告，含目录修订线索，独立于年度目录和财政部公告的更新状态。"""
    query = _licence_widget(fetch)
    rows, count, size = _licence_page(fetch, query, 1, None)
    pages = min(_MAX_LICENCE_PAGES, (count + size - 1) // size)
    for n in range(2, pages + 1):
        more, next_count, next_size = _licence_page(fetch, query, n, size)
        if (next_count, next_size) != (count, size):
            raise ValueError("抓取期间许可局分页总量变化")
        rows.extend(more)
    return _records(rows, fetch, licence=True)
