from html import escape
import json
import unittest
from urllib.parse import parse_qs, urlsplit

from trade_notices import LICENCE_NOTICES_URL, MOF_NOTICES_URL, read_licence_notices, read_notices


def item(href, title, day, full=""):
    return f'<li><a href="{href}" title="{escape(full)}">{escape(title)}</a><span>{day}</span></li>'


def mof_html(rows):
    return ('<ul><li><a href="/nav">站点菜单</a></li></ul><ul class="liBox">' + rows + '</ul>').encode()


class NoticeTests(unittest.TestCase):
    def test_mof_canonical_deduplicated_stable_and_full_title(self):
        link = "./202611/t20261109_4004260.htm"
        full = "调整部分商品加征关税措施的公告"
        first = item(link + "#head", "调整部分...", "2026-11-09", full)
        second = item("./202611/t20261109_4004261.htm", full, "2026-11-09")
        third = item("./202604/t20260428_3988616.htm", "其他税收政策", "2026-04-28")
        a = read_notices(lambda url: {MOF_NOTICES_URL: mof_html(first + third + second + first)}[url])
        b = read_notices(lambda url: {MOF_NOTICES_URL: mof_html(second + third + first)}[url])
        self.assertEqual(a, b)
        self.assertEqual([x["title"] for x in a], [full, "其他税收政策"])
        self.assertTrue(a[0]["url"].endswith("t20261109_4004260.htm"))
        self.assertEqual(a[0]["code"], "")
        self.assertIsNone(a[0]["page"])
        self.assertIn("列表发布日期 2026-11-09", a[0]["detail"])

    def test_invalid_or_partial_rows_reject_entire_source(self):
        good = item("./202604/t20260428_3988616.htm", "官方公告", "2026-04-28")
        for bad in (
            item("https://example.org/gzdt/zhengcefabu/202611/t20261109_4004260.htm", "其他网站", "2026-11-09"),
            item("//gss.mof.gov.cn.evil.example/test", "错误来源", "2026-11-09"),
            item("./202611/t20261109_4004260.htm", "错误日期", "2026-11-32"),
            item("./202611/t20261109_4004260.htm", "缺日期", ""),
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                read_notices(lambda _: mof_html(good + bad))
        for html in (b"<html>maintenance</html>", b'<ul class="liBox"></ul>', mof_html(good)[:-5]):
            with self.subTest(html=html), self.assertRaises(ValueError):
                read_notices(lambda _: html)

    @staticmethod
    def licence_fetch(mutate=None, series=2, truncated=False):
        root = '<script url="/api-gateway/jpaas-publish-server/front/page/build/unit" querydata="'
        widget = {"webId": "a" * 32, "tplSetId": "b" * 32, "pageId": "c" * 32,
                  "parseType": "bulidstatic", "pageType": "column", "tagId": "信息列表"}
        history = []

        def fetch(url):
            history.append(url)
            if url == LICENCE_NOTICES_URL:
                return (root + str(widget) + '"></script>').encode()
            parts = urlsplit(url)
            if parts.path.startswith("/tzgg/art/"):
                return '<meta name="ArticleTitle" content="第 1 号公告原文全称">'.encode()
            assert parts.netloc == "xkzj.mofcom.gov.cn"
            assert parts.path == "/api-gateway/jpaas-publish-server/front/page/build/unit"
            query = parse_qs(parts.query)
            assert query["pageId"] == [widget["pageId"]]
            n = json.loads(query.get("paramJson", ['{"pageNo":1}'])[0])["pageNo"]
            if n > 1:
                assert json.loads(query["paramJson"][0])["pageSize"] == "1"
            title = f"第 {n} 号公告"
            if n == 1 and truncated:
                title += "..."
            row = item(f"/tzgg/art/2026/art_{n:032x}.html", title, f"[2026-01-{n:02d}]")
            html = (f'<ul class="txtList_01">{row}</ul>'
                    f'<div class="pagination" pageNo="{n}" rows="1" count="{series}"></div>')
            packet = {"code": "200", "success": True, "data": {"html": html}}
            return json.dumps(mutate(n, packet) if mutate else packet).encode()
        return fetch, history

    def test_licence_paginates_and_checks_date_and_full_article_title(self):
        fetch, history = self.licence_fetch(truncated=True)
        rows = read_licence_notices(fetch)
        self.assertEqual(4, len(history))  # list, two response pages, one article
        self.assertEqual([x["title"] for x in rows], ["第 2 号公告", "第 1 号公告原文全称"])
        self.assertIn("列表发布日期 2026-01-01", rows[1]["detail"])

    def test_licence_never_returns_partial_results_or_mismatched_pages(self):
        def wrong_page(n, p):
            if n == 2:
                p["data"]["html"] = p["data"]["html"].replace('pageNo="2"', 'pageNo="1"')
            return p
        def changed_count(n, p):
            if n == 2:
                p["data"]["html"] = p["data"]["html"].replace('count="2"', 'count="3"')
            return p
        for fail in (wrong_page, changed_count, lambda n, p: {"success": False} if n == 2 else p):
            with self.subTest(case=fail), self.assertRaises(ValueError):
                read_licence_notices(self.licence_fetch(fail)[0])
        with self.assertRaises(ValueError):
            read_licence_notices(lambda _: b"<html>maintenance</html>")

    def test_licence_window_is_bounded(self):
        fetch, history = self.licence_fetch(series=8)
        self.assertEqual(len(read_licence_notices(fetch)), 6)
        self.assertEqual(len(history), 7)


if __name__ == "__main__":
    unittest.main()
