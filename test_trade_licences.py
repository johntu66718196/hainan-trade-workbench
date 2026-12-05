from collections import Counter
from hashlib import sha256
from pathlib import Path
import re
import unittest

try:
    import pymupdf
except ImportError:
    raise unittest.SkipTest("需要 PyMuPDF 才能解析许可证目录 PDF")

from trade_licences import LICENCES, parse_licence, read_licence


class CatalogueTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = Path(__file__).resolve().parent / "trade_sources"
        cls.pdf = {d: (folder / edition["filename"]).read_bytes() for d, edition in LICENCES.items()}
        cls.rows = {d: parse_licence(data, d) for d, data in cls.pdf.items()}
        cls.by_code = {d: {row["code"]: row for row in rows} for d, rows in cls.rows.items()}

    def test_every_printed_code_on_its_original_page(self):
        for d, count in (("import", 118), ("export", 1195)):
            with self.subTest(direction=d), pymupdf.open(stream=self.pdf[d]) as doc:
                expected = Counter((code, i) for i, page in enumerate(doc, 1)
                                   for code in re.findall(r"(?<!\d)[0-9]{10}(?!\d)", page.get_text()))
                actual = Counter((row["code"], row["page"]) for row in self.rows[d])
                self.assertEqual(expected, actual)
                self.assertEqual(len(actual), count)
                self.assertEqual(len({row["key"] for row in self.rows[d]}), count)
                self.assertEqual(LICENCES[d]["sha256"], sha256(self.pdf[d]).hexdigest())
        self.assertIn("0102290000", self.by_code["export"])

    def test_import_specific_scope_and_ozone_exception(self):
        ozone = self.by_code["import"]["3827110010"]
        self.assertEqual(len(ozone["title"].split("；")), 3)
        for text in ("不包括制成品", "加工贸易", "内销或核销时免于", "货样"):
            self.assertIn(text, ozone["detail"])
        self.assertNotIn("旧机电", ozone["detail"])
        machine = self.by_code["import"]["8419409090"]
        self.assertIn("旧机电产品", machine["detail"])
        self.assertIn("商品编号供通关申报参考", machine["detail"])
        self.assertNotIn("消耗臭氧层", machine["detail"])

    def test_export_qualifiers_and_merged_categories(self):
        rows = self.by_code["export"]
        for code in ("8106101091", "8106901019"):
            self.assertEqual(rows[code]["title"], "其他未锻轧铋")
        for code in ("8701210000", "8701220000", "8701230000", "8701240000", "8701290000"):
            self.assertEqual(rows[code]["title"], "半挂车用的公路牵引车")
        self.assertEqual(rows["2825800010"]["title"], rows["2825800090"]["title"])
        self.assertEqual(rows["3827110010"]["title"], self.by_code["import"]["3827110010"]["title"])
        self.assertIn("不包括制成品", rows["3827110010"]["detail"])
        self.assertNotIn("内销或核销时免于", rows["3827110010"]["detail"])
        self.assertIn("加工贸易方式", rows["7110110000"]["title"])
        self.assertNotIn("旧机电", rows["7110110000"]["detail"])

    def test_cross_page_goods_names_subcategories_and_codes(self):
        rows = self.by_code["export"]
        self.assertIn("片状、研碎金属燃料", rows["8101100010"]["title"])
        self.assertIn("钨粉及其制品", rows["8101100010"]["detail"])
        self.assertIn("其宽度至少是厚度的十倍", rows["7225110010"]["title"])
        self.assertIn("尺寸≥120mm×120mm×50mm", rows["7106919001"]["title"])
        self.assertIn("可通过接插外部电源进行充电的除外", rows["8703507210"]["title"])
        for last, continued, page in (("8703605100", "8703605300", 55), ("8703705100", "8703705900", 56)):
            self.assertEqual(rows[last]["title"], rows[continued]["title"])
            self.assertEqual(rows[continued]["page"], page)
            self.assertEqual(rows[last]["page"], page - 1)

    def test_wrong_direction_incomplete_and_damaged_pdf_are_rejected(self):
        with self.assertRaises(ValueError):
            parse_licence(self.pdf["import"], "export")
        with pymupdf.open(stream=self.pdf["import"]) as doc:
            doc.delete_page(3)
            with self.assertRaisesRegex(ValueError, "页码"):
                parse_licence(doc.tobytes(), "import")
        with self.assertRaises(ValueError):
            parse_licence(self.pdf["export"][:8000], "export")
        with self.assertRaises(ValueError):
            parse_licence(b"not PDF", "import")

    def test_download_re_resolves_attachment_and_preserves_encoded_query(self):
        publication = LICENCES["import"]["publication_url"]
        calls = []
        for value in ("first", "replacement"):
            path = f"/files/content?url={value}%2Fdata&amp;ending=%26"
            html = f'<a href="/different.pdf">其他附件</a><a href="{path}">进口许可证<span>管理货物目录（2026 年）.pdf</span></a>'
            expected = "https://xkzj.mofcom.gov.cn" + path.replace("&amp;", "&")
            def fetch(url):
                calls.append(url)
                return {publication: html.encode(), expected: self.pdf["import"]}[url]
            received = read_licence("import", fetch)
            self.assertEqual(calls[-2:], [publication, expected])
            self.assertEqual(received["attachment_url"], expected)
            self.assertEqual(received["sha256"], LICENCES["import"]["sha256"])

    def test_ambiguous_and_out_of_scope_attachments_are_rejected_before_fetch(self):
        label = LICENCES["export"]["title"] + ".pdf"
        url = LICENCES["export"]["publication_url"]
        for html in ("", f'<a href="/a">{label}</a><a href="/b">{label}</a>',
                     f'<a href="https://example.org/download">{label}</a>',
                     f'<a href="http://xkzj.mofcom.gov.cn/doc.pdf">{label}</a>'):
            with self.subTest(html=html), self.assertRaises(ValueError):
                read_licence("export", lambda requested: {url: html.encode()}[requested])


if __name__ == "__main__":
    unittest.main()
