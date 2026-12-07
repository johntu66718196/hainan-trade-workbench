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
            ("财政部公告2025年第58号", "document", "第五条", "核对材料的提交时间。"),
            ("商务部公告2025年第58号", "document", "第五条", "提交年度情况说明。"),
            ("国家发展改革委、商务部公告2026年第4号", "document", "第三条", "联合发布的配额申报办法。"),
            ("商务部公告2026年第4号", "document", "第三条", "商务部单独发布的备案要求。"),
            ("商务部、财政部公告2026年第4号", "document", "第三条", "另两部门联合发布的规则。"),
            ("加工增值比赛练习表", "training", "", "加工增值比赛练习表中的冷冻果泥案例。"),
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

    def test_retired_training_is_never_assistant_evidence(self):
        for question in ("请找加工增值比赛练习表中的冷冻果泥案例", "请找冷冻果泥加工增值案例"):
            with self.subTest(question=question):
                self.assertFalse(any(hit["kind"] == "training" for hit in self.ask(question)))

    def test_document_year_and_article_are_mandatory(self):
        hits = self.ask("请看海关总署公告2025年第158号第11条")
        self.assertEqual([(r["article"], r["page"]) for r in hits], [("第十一条", 1)])
        self.assertFalse(self.ask("海关总署公告2025年第158号第二十七条"))
        self.assertFalse(self.ask("商务部公告2025年第158号第11条"))
        self.assertFalse(self.ask("教育部公告2025年第158号在哪里"))
        self.assertFalse(self.ask("请找琼府办〔2025〕158号第十一条"))
        self.assertFalse(self.ask("第十一条是什么意思？"))

    def test_reference_in_a_sentence_keeps_the_issuing_authority(self):
        for question, title in (
            ("请按海关总署公告2025年第158号第十一条，找出微小加工的规定，并给我原文出处。", "海关总署公告2025年第158号"),
            ("请依据财政部公告2025年第58号第五条说明提交时间", "财政部公告2025年第58号"),
            ("根据商务部公告2025年第58号第五条，怎么申报？", "商务部公告2025年第58号"),
            ("麻烦查阅商务部公告2025年第58号第五条", "商务部公告2025年第58号"),
            ("请参阅《财政部公告2025年第58号》第五条", "财政部公告2025年第58号"),
        ):
            with self.subTest(question=question):
                self.assertEqual([hit["title"] for hit in self.ask(question)], [title])
        self.assertFalse(self.ask("请依照教育部公告2025年第58号第五条核对"))

    def test_joint_issuers_disambiguate_notices_with_the_same_number(self):
        for joint in ("国家发展改革委、商务部", "商务部与国家发展改革委", "商务部 国家发展和改革委员会", "商务部，国家发展改革委", "商务部会同国家发展改革委"):
            with self.subTest(joint=joint):
                results = self.ask(f"请查阅{joint}联合公告2026年第4号第三条")
                self.assertEqual([hit["title"] for hit in results], ["国家发展改革委、商务部公告2026年第4号"])
        self.assertEqual([hit["title"] for hit in self.ask("商务部公告2026年第4号第三条")], ["商务部公告2026年第4号"])
        self.assertFalse(self.ask("请按海关总署、商务部公告2026年第4号第三条"))
        self.assertFalse(self.ask("请按教育部与商务部联合发布的2026年第4号公告第三条"))
        self.assertEqual(
            [hit["title"] for hit in self.ask("请查阅商务部和国家发展改革委共同印发的2026年第4号公告第三条")],
            ["国家发展改革委、商务部公告2026年第4号"],
        )
        self.assertFalse(self.ask("请按国家发展改革委、商务部公告2025年第4号第三条"))
        self.assertFalse(self.ask("请按国家发展改革委、商务部公告2026年第4号第四条"))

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
