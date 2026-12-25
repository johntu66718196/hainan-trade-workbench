"""Offline Hainan public-notice tests. No HTTP, database, browser or production data."""
from copy import deepcopy
from hashlib import sha256
import unittest

from policy_match_notices import LISTS, ROOT, refresh


CHECKED = "2026-12-25T08:00:00+08:00"
DAY = "2026-11-12"
STEM = ROOT + "202611/"
A = STEM + "a"*32 + ".shtml"
B = STEM + "b"*32 + ".shtml"
FILE = B[:-6] + "/files/" + "c"*32 + ".pdf"
TITLE = "海南省商务厅关于发布纳入《经认定的海南自产货物企业（货物）名录》的企业（货物）的通知"
FILING = "海南省商务厅海南省工业和信息化厅海口海关关于发布加工增值免关税政策第二批试点转备案企业名单的公告"
BATCH = "第二批加工增值试点转备案企业名单"
META = '<meta name="SiteName" content="海南省商务厅"><meta name="ColumnName" content="公示公告">'
EMPTY = {"supplier": [], "filing": []}


def listing(number, entries):
    pairs = list(entries) + [(ROOT+"202611/"+f"{i:032x}.shtml", "无关事项") for i in range(20-len(entries))]
    links = "".join(f'<li><a href="{url}">{title}</a><em>{DAY}</em></li>' for url,title in pairs)
    return (META + '<title>公示公告 -- 海南省商务厅</title><ul class="flfg_038-01">' + links +
            f"</ul><script>createPageHTML('page_div',43, {number},'list','shtml',859)</script>").encode()


def article(title, body):
    return (META + f'<meta name="ArticleTitle" content="{title}"><meta name="PubDate" content="{DAY} 10:00:00">'
            f'<title>{title}_公示公告_海南省商务厅</title><UCAPTITLE>{title}</UCAPTITLE>'
            f'<UCAPTITLE>{title}</UCAPTITLE><UCAPCONTENT>{body}</UCAPCONTENT>').encode()


def table():
    return """认定以下企业符合申请条件，纳入《经认定的海南自产货物企业（货物）名录》，可被纳入增值成分：
    <table><tr><td>序号</td><td>单位名称</td><td>统一社会信用代码</td><td>货物</td><td>所在市县</td><td>生效日期</td></tr>
    <tr><td rowspan="2">1</td><td rowspan="2">虚构甲有限公司</td><td rowspan="2">1234567890ABCDEF11</td>
    <td>咖啡豆</td><td rowspan="2">虚构市</td><td rowspan="2">2026年11月12日</td></tr>
    <tr><td>鲜辣椒、干辣椒</td></tr>
    <tr><td>2</td><td>虚构乙有限公司</td><td>1234567890ABCDEF22</td><td>食盐</td>
    <td>虚构县</td><td>2026年11月12日</td></tr></table>"""


def attachment(link=FILE):
    return article(FILING, f"形成{BATCH}，现予发布。附件：<a href='{link}'>{BATCH}</a>")


def pdf(count=2, number=2, name=BATCH):
    import fitz
    with fitz.open() as doc:
        page = doc.new_page()
        page.insert_text((44, 50), f"- 1 -\n附件\n{name}\n序号\n所在市县\n企业名称\n"
                         f"1\n虚构市（{count} 家）\n虚构甲有限公司\n{number}\n虚构乙有限公司", fontname="china-s")
        return doc.tobytes()


class NoticeRefresh(unittest.TestCase):
    def replay(self, urls, old=EMPTY, first=(), second=()):
        data = {LISTS[0]: listing(1, first), LISTS[1]: listing(2, second), **urls}
        original = deepcopy(old)
        self.calls = []

        def fetch(url):
            self.calls.append(url)
            item = data[url]
            if isinstance(item, Exception):
                raise item
            return item

        current, news, states = refresh(old, fetch, CHECKED)
        self.assertEqual(old, original)
        self.assertTrue(all(s["checkedAt"] == CHECKED for s in states))
        self.assertEqual(len(self.calls), len(set(self.calls)))
        return current, news, {r["url"]:r["status"] for r in states}

    def test_add_recheck_and_date_semantics(self):
        raw = article(TITLE, table())
        current, news, states = self.replay({A:raw}, second=[(A,TITLE)])
        self.assertEqual(states[A], "updated")
        self.assertFalse(news)
        item = current["supplier"][0]
        self.assertEqual(item["sha256"], sha256(raw).hexdigest())
        self.assertEqual(item["published"], DAY)
        rows = item["records"]
        self.assertEqual([(r["company"],r["goods"]) for r in rows], [
            ("虚构甲有限公司","咖啡豆"), ("虚构甲有限公司","鲜辣椒"),
            ("虚构甲有限公司","干辣椒"), ("虚构乙有限公司","食盐")])
        self.assertEqual({r["effective"] for r in rows}, {DAY})
        same, news, states = self.replay({A:raw}, current)
        self.assertEqual((same, news, states[A]), (current, [], "verified"))
        raw = article(TITLE, table().replace("生效日期","发布日期"))
        different, _, _ = self.replay({A:raw}, first=[(A,TITLE)])
        self.assertEqual({r["effective"] for r in different["supplier"][0]["records"]}, {None})

    def test_no_draft_or_withdrawal_import(self):
        draft = "海南省商务厅关于拟纳入《经认定的海南自产货物企业（货物）名录》的公示"
        repeal = "海南省商务厅关于撤销部分海南自产货物认定的通知"
        data, news, states = self.replay({}, first=[(A,draft), (B,repeal)])
        self.assertEqual(self.calls, list(LISTS))
        self.assertEqual((data, news, states[B]), (EMPTY, [{"title":repeal,"url":B}], "review"))
        self.assertNotIn(A, states)

    def test_reject_ambiguous_cells_or_goods(self):
        for before, after in [('rowspan="2">1<', 'rowspan="1">1<'), ("<td>食盐", '<td colspan="2">食盐'),
                              ("<td>2</td>", "<td>3</td>"), ("2026年11月12日", "2026年11月31日"),
                              ("2026年11月12日", "2027年1月1日"), ("ABCDEF22", "ABCDEF11"),
                              ("鲜辣椒、干辣椒", "咖啡豆"), ("虚构乙", "虚构甲"), ("<tr>", "<tr hidden>"),
                              ("纳入《", "不予纳入《"), ("认定以下", "名录已过期。认定以下")]:
            with self.subTest(after=after):
                data, _, states = self.replay({A:article(TITLE, table().replace(before,after))}, first=[(A,TITLE)])
                self.assertEqual((data, states[A]), (EMPTY, "review"))

    def test_duplicate_announcement_and_credit_conflict(self):
        raw = article(TITLE, table())
        current, _, _ = self.replay({A:raw}, first=[(A,TITLE)])
        for new in (table(), table().replace("虚构甲","虚构丙").replace("咖啡豆","辣椒")):
            data, _, states = self.replay({A:raw, B:article(TITLE,new)}, current, [(B,TITLE)])
            self.assertEqual((data,states[B]), (current,"review"))
        extra = table().replace("鲜辣椒、干辣椒", "鲜辣椒、干辣椒、红毛丹")
        data, _, states = self.replay({A:raw, B:article(TITLE,extra)}, current, [(B,TITLE)])
        self.assertEqual((len(data["supplier"]), states[B]), (2,"updated"))
        self.assertEqual(data["supplier"][0],current["supplier"][0])

    def test_old_material_survives_failure_or_drift(self):
        raw = article(TITLE, table())
        current, _, _ = self.replay({A:raw}, first=[(A,TITLE)])
        for fresh, expected in [(OSError("never expose detail"),"error"),(b"\xff","review"),
                                (raw+b" ","review"), (article(TITLE,table().replace("食盐","椰子")),"review"),
                                (raw.replace(b'UCAPTITLE>',b'OTHERTITLE>'),"review")]:
            data, news, states = self.replay({A:fresh, LISTS[1]:TimeoutError()},current)
            self.assertEqual((data, states[A], states[LISTS[1]]), (current,expected,"error"))
            self.assertNotIn("never expose",str(news))

    def test_no_unsafe_navigation(self):
        for url in ("https://invalid.test/"+A, "//invalid.test/page", A+"?id=1", A+"#x",
                    A.replace("https:", "http:"), A.replace("/0400/", "/0400/../")):
            data, _, states = self.replay({}, first=[(url,TITLE)])
            self.assertEqual(self.calls, list(LISTS))
            self.assertEqual((data, states[LISTS[0]]), (EMPTY,"review"))
        for link in (FILE+"?download", FILE.replace(".pdf",".doc"), FILE.replace("b"*32,"d"*32),
                     "//invalid.test/public.pdf", "https://invalid.test/file.pdf"):
            data, _, states = self.replay({B:attachment(link)}, first=[(B,FILING)])
            self.assertEqual(self.calls, [*LISTS,B])
            self.assertEqual((data, states[B]), (EMPTY,"review"))

    def test_new_filing_and_duplicate_link(self):
        raw = pdf()
        sources = {B:attachment(FILE.removeprefix(STEM)), FILE:raw}
        data, news, states = self.replay(sources, first=[(B,FILING)], second=[(B,FILING)])
        self.assertEqual((states[B],states[FILE],news), ("verified","updated",[]))
        self.assertEqual(data["filing"][0]["records"], [{"company":"虚构甲有限公司","page":1},
                                                       {"company":"虚构乙有限公司","page":1}])
        prior, _, states = self.replay(sources, data)
        self.assertEqual((prior,states[FILE]),(data,"verified"))
        prior, _, states = self.replay({B:attachment(),FILE:TimeoutError()},data)
        self.assertEqual((prior,states[FILE]),(data,"error"))

    def test_filing_unrecognized_is_review(self):
        for raw in [pdf(count=3),pdf(number=3),pdf(name="其他企业名单"),pdf()[:-40],b"<html>lost</html>"]:
            data, news, states = self.replay({B:attachment(),FILE:raw}, first=[(B,FILING)])
            self.assertEqual((data, states[FILE],news[0]["url"]), (EMPTY,"review",FILE))

    def test_unavailable_parent_does_not_confirm_or_fetch_old_pdf(self):
        old, _, _ = self.replay({B:attachment(), FILE:pdf()}, first=[(B,FILING)])
        data, news, states = self.replay({B:TimeoutError()}, old)
        self.assertEqual(data, old)
        self.assertEqual((states[B],states[FILE]),("error","review"))
        self.assertEqual({s["url"] for s in news},{B,FILE})
        self.assertNotIn(FILE,self.calls)

    def test_future_or_conflicting_title_or_page(self):
        fresh = article(TITLE, table())
        for altered in (fresh.replace(b"2026-11-12",b"2026-12-26"),
                        fresh.replace(b"<UCAPTITLE>", b"<UCAPTITLE>conflict", 1)):
            data, _, states = self.replay({A:altered}, first=[(A,TITLE)])
            self.assertEqual((data,states[A]),(EMPTY,"review"))
        data, _, states = self.replay({LISTS[1]:listing(1,[(A,TITLE)])})
        self.assertEqual((data,states[LISTS[1]]),(EMPTY,"review"))
        self.assertNotIn(A,self.calls)

    def test_independent_old_and_new(self):
        old, _, _ = self.replay({A:article(TITLE, table())},first=[(A,TITLE)])
        data, _, states = self.replay({A:TimeoutError(),B:attachment(),FILE:pdf()},old,[(B,FILING)])
        self.assertEqual((states[A],states[FILE]),("error","updated"))
        self.assertEqual(data["supplier"], old["supplier"])
        self.assertEqual(len(data["filing"]),1)


if __name__ == "__main__":
    unittest.main()
