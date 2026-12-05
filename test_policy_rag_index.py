import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from policy_rag_index import Chunk, Source, build, split_pages, Glyph, corrected_layout


class StructureTest(unittest.TestCase):
    def test_font_fallback_uses_original_character_positions(self):
        glyphs = [Glyph(x,35,c,font,12,rise,x+12) for x,c,font,rise in
                  [(0,"内","regular",.9),(24,"保","regular",.9),(36,"税","regular",.9),
                   (12,"销","fallback",1.8),(48,"货","fallback",1.8)]]
        self.assertEqual(corrected_layout(1, "内 保税 销 货", glyphs, [])[0], "内销保税货")
        # Missing / uncertain glyphs leave a page trace, never an invented quote.
        _, chunks = corrected_layout(1, "内 保税 销 货？", glyphs, [])
        self.assertEqual(chunks[0].article, "原件核对")
        self.assertNotIn("内销保税货", chunks[0].body)

    def test_exception_across_pages_remains_with_article(self):
        chunks = list(split_pages([(1, "第十条 其他规定。\n第十一条 有下列情形，不免征进口关税：\n（一）有关贸易措施；"),
                                   (2, "（二）仅经过更换包装或者粘贴标签的。\n第十二条 下一条正文。")]))
        article = next(c for c in chunks if c.article == "第十一条")
        self.assertEqual((article.page_start, article.page_end), (1, 2))
        self.assertIn("不免征", article.body)
        self.assertIn("更换包装", article.body)
        self.assertNotIn("下一条正文", article.body)

    def test_tariff_rows_preserve_header_and_do_not_borrow_neighbour_rate(self):
        chunks = list(split_pages([(4, "序号 EX 税则号列 商品名称 最惠国税率 暂定税率\n"
                                     "9   03034400 冻大眼金枪鱼   10   6\n"
                                     "10 ex 03035990 冻毛鳞鱼，但食用杂碎除外   7   5\n"
                                     "（按净重计）")]))
        row = next(c for c in chunks if "03035990" in c.article)
        self.assertIn("最惠国税率", row.context)
        self.assertIn("食用杂碎除外", row.body)
        self.assertIn("按净重计", row.body)
        self.assertNotIn("大眼金枪鱼", row.body)

    def test_numbered_headings_keep_actual_title(self):
        chunks = list(split_pages([(1, "一、申报条件及车型范围\n（一）企业准入条件。\n二、监管措施\n核对备案记录。")]))
        self.assertIn("申报条件", chunks[0].article)
        self.assertNotIn("监管", chunks[0].body)

    def test_merged_customs_subcodes_do_not_become_new_tariff_rows(self):
        page = ("序号 ex 税则号列 商品名称 海关商品编号 暂税范围\n"
                "3 ex 05069090 已脱胶骨、角柱 0506909011 仅出口暂税\n"
                "            0506909021\n            0506909031\n"
                "4 ex 05119190 丰年虫卵 0511919020 仅进口暂税")
        chunks = list(split_pages([(1, page)]))
        row = next(c for c in chunks if "05069090" in c.article)
        self.assertIn("0506909031", row.body)
        self.assertIn("仅出口暂税", row.body)
        self.assertNotIn("丰年虫卵", row.body)

    def test_table_continuation_uses_last_physical_header(self):
        first = Chunk(1,1,"税则号列 28439000","19 | ex | 28439000 | 药品甲",
                      "序号 | EX | 税则号列 | 药品名称 | 海关商品编号")
        chunks = list(split_pages([(1, "", [first]), (2,"20 ex 29349990 药品乙 2934999099")]))
        self.assertEqual(chunks[-1].context, first.context)
        self.assertNotIn("药品甲", chunks[-1].body)


class IncrementalTest(unittest.TestCase):
    def test_unchanged_inputs_skip_loading_and_failed_update_preserves_old_index(self):
        first = Source("a"*64, "测试公告.pdf", "document", 1)
        other = Source("b"*64, "新资料.pdf", "document", 1)
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp)/"idx.sqlite"
            load = lambda doc: [(1, "第一条 测试政策正文。")]
            one = build(dest, "old", [first], load)
            self.assertEqual(one["files"], 1)
            def no_load(doc):
                raise AssertionError("unchanged PDF was read")
            self.assertEqual(build(dest, "old", [first], no_load)["indexed"], 0)
            with self.assertRaises(ValueError):
                build(dest, "new", [other], lambda d: [])
            with closing(sqlite3.connect(dest)) as db:
                self.assertEqual(db.execute("select value from metadata where key='receipt'").fetchone()[0], "old")
                self.assertEqual(db.execute("select digest from chunks").fetchone()[0], first.digest)


if __name__ == "__main__":
    unittest.main()
