"""Local retrieval must preserve exact identifiers and reject unsupported matches."""

import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from policy_rag_search import search
from policy_rag_terms import tokens


class RetrievalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "rag.sqlite"
        rows = [
            (
                "海关总署公告2025年第158号",
                "document",
                "第十一条",
                "仅经过粘贴标签、更换包装等微小加工的，不免征进口关税。",
            ),
            (
                "海关总署公告2025年第158号",
                "document",
                "第二条",
                "规定海南自由贸易港备案企业的范围。",
            ),
            ("海关总署公告2026年第158号", "document", "第十一条", "按季度提交资料。"),
            (
                "关于开展海南自由贸易港专用车生产制造适用加工增值免关税政策试点的公告",
                "document",
                "",
                "开展专用车生产制造政策试点。",
            ),
            ("关于专用车试点的政策解读", "commentary", "", "解读专用车试点情况。"),
            (
                "海南自由贸易港非全税目暂定税率商品表附件",
                "attachment",
                "",
                "商品编号 8481100090 EX 非全税目 范围详见备注。",
            ),
            (
                "海南自由贸易港非全税目暂定税率商品表附件",
                "attachment",
                "",
                "商品编号 8481100099 其他范围。",
            ),
            (
                "海关总署公告2025年第158号，商务部转载",
                "reprint",
                "第十一条",
                "转述更换包装等处理。",
            ),
        ]
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute(
                "create table chunks(id integer primary key,digest,filename,kind,article,page_start,page_end,body,context)"
            )
            c.execute("create virtual table chunk_fts using fts5(title,heading,terms)")
            for n, (name, kind, art, body) in enumerate(rows, 1):
                digest = format(n if n != 2 else 1, "064x")
                c.execute(
                    "insert into chunks values(?,?,?,?,?,?,?,?,?)",
                    (n, digest, name + ".pdf", kind, art, n, n, body, ""),
                )
                fields = [" ".join(tokens(t)) for t in (name, art, body)]
                c.execute(
                    "insert into chunk_fts(rowid,title,heading,terms) values(?,?,?,?)",
                    (n, *fields),
                )

    def ask(self, q, **kwargs):
        return search(q, path=self.path, **kwargs)

    def test_document_year_and_article_are_mandatory(self):
        hits = self.ask("请看海关总署公告2025年第158号第11条")
        self.assertEqual([(r["article"], r["page"]) for r in hits], [("第十一条", 1)])
        self.assertFalse(self.ask("海关总署公告2025年第158号第二十七条"))
        self.assertFalse(self.ask("商务部公告2025年第158号第11条"))
        self.assertFalse(self.ask("教育部公告2025年第158号在哪里"))
        self.assertFalse(self.ask("请找琼府办〔2025〕158号第十一条"))
        self.assertFalse(self.ask("第十一条是什么意思？"))

    def test_spoken_processing_exception(self):
        hits = self.ask("我只换个包装再卖到内地呢？")
        self.assertIn("更换包装", hits[0]["detail"])
        self.assertIn("#page=1", hits[0]["url"])

    def test_formal_notice_wins_over_commentary(self):
        self.assertEqual(
            self.ask("海南专用车生产制造试点，是哪份公告？")[0]["kind"], "document"
        )

    def test_tariff_code_never_expands_to_a_neighbour(self):
        hits = self.ask("8481100090 的 EX 范围？")
        self.assertEqual([r["page"] for r in hits], [6])
        self.assertFalse(self.ask("8481100098的暂定税率", queries=["非全税目暂定税率"]))

    def test_no_hits_from_just_generic_words(self):
        self.assertFalse(
            self.ask("海南哪里买电影票便宜？", queries=["海南自由贸易港政策"])
        )
        self.assertFalse(self.ask("宇宙射线如何探测？"))
        self.assertFalse(
            self.ask("进口假发要不要许可证？", queries=["海关进口商品监管"])
        )

    def test_effective_window_prioritizes_the_applicable_season(self):
        # Isolate ranking on dates rather than hardcoding any real tax treatment.
        with closing(sqlite3.connect(self.path)) as c, c:
            for n, body in (
                (20, "自2024年6月1日至2024年10月1日，光学元件按旧规定。"),
                (21, "自2026年6月1日至2026年10月1日，光学元件按新规定。"),
            ):
                name = f"关于原产于芬兰的光学元件措施公告{n}"
                c.execute(
                    "insert into chunks values(?,?,?,?,?,?,?,?,?)",
                    (n, format(n, "064x"), name, "document", "", 1, 1, body, ""),
                )
                c.execute(
                    "insert into chunk_fts(rowid,title,heading,terms) values(?,?,?,?)",
                    (n, " ".join(tokens(name)), "", " ".join(tokens(body))),
                )
        hits = self.ask("2026年八月进口芬兰的光学元件有什么措施？")
        self.assertIn("2026年6月", hits[0]["detail"])

    def test_missing_index_remains_missing(self):
        missing = self.path.with_name("absent.sqlite")
        self.assertEqual(search("专用车试点", path=missing), [])
        self.assertFalse(missing.exists())


if __name__ == "__main__":
    unittest.main()
