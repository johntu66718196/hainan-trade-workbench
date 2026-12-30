"""运价填报外发材料测试：只改“填写说明”的三个单元格，邀请函按模板行数和输入生成。"""
import contextlib
import datetime as dt
import io
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("kit", Path(__file__).with_name("make-freight-kit.py"))
kit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kit)

DAY = dt.date(2026, 12, 30)


class FreightKitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def make(self, **kw):
        args = {"unit": "测试单位", "contact": "测试联系人，test@example.com", "deadline": "每周五18:00前", "out_dir": self.out, "day": DAY}
        args.update(kw)
        return kit.make_kit(**args)

    def test_fills_three_cells_and_keeps_other_parts(self):
        book, _ = self.make(unit="甲&乙<公司>")
        with zipfile.ZipFile(kit.TEMPLATE) as a, zipfile.ZipFile(book) as b:
            self.assertEqual(a.namelist(), b.namelist())
            changed = [n for n in a.namelist() if a.read(n) != b.read(n)]
            sheet = b.read(kit.SHEET).decode("utf-8")
        self.assertEqual(changed, [kit.SHEET])
        self.assertIn("<t>甲&amp;乙&lt;公司&gt;</t>", sheet)
        self.assertIn(kit.SITE, sheet)
        self.assertIn("测试联系人，test@example.com；每周五18:00前", sheet)
        self.assertNotIn("由接收单位填写", sheet)

    def test_letter_uses_inputs_and_template_row_counts(self):
        _, note = self.make()
        text = note.read_bytes().decode("utf-8-sig")
        self.assertIn("预填44行重点航线，另留30行供补充", text)
        self.assertIn("请于每周五18:00前将Excel原文件发至测试联系人，test@example.com", text)
        self.assertIn("测试单位正在海南税贸（https://indusmind.ai/hainan-trade/）", text)
        self.assertTrue(text.rstrip().endswith("测试单位\r\n2026年12月30日"))
        self.assertNotIn("虚构", text)

    def test_rejects_empty_or_long_input(self):
        with self.assertRaises(kit.KitError):
            self.make(unit="  ")
        with self.assertRaises(kit.KitError):
            self.make(contact="长" * (kit.MAX_LEN + 1))
        self.assertEqual(list(self.out.iterdir()), [])

    def test_template_cell_mismatch_is_reported(self):
        with self.assertRaises(kit.KitError):
            kit.fill_sheet("<worksheet/>", {"B3": "x"})

    def test_cli_returns_error_code(self):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            code = kit.main(["--unit", "", "--contact", "x", "--deadline", "y", "--out", str(self.out)])
        self.assertEqual(code, 1)
        self.assertIn("接收单位不能为空", err.getvalue())


if __name__ == "__main__":
    unittest.main()
