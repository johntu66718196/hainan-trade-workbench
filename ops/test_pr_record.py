import runpy
import unittest
from pathlib import Path

check = runpy.run_path(str(Path(__file__).with_name("check-pr-record.py")))["missing_sections"]
valid = "## 改了什么\n修改回填\n## 怎么验证\n运行后端测试，全部通过。\n## 风险与交接\n无特殊风险"


class RecordTests(unittest.TestCase):
    def test_filled(self):
        self.assertEqual(check(valid.replace("\n", "\r\n")), [])

    def test_template_and_empty(self):
        template = Path(__file__).resolve().parents[1] / ".github/pull_request_template.md"
        self.assertEqual(len(check(template.read_text(encoding="utf-8-sig"))), 3)
        self.assertEqual(len(check(None)), 3)

    def test_placeholder_and_missing(self):
        self.assertEqual(check(valid.replace("无特殊风险", "TODO").replace("## 怎么验证", "## 其他")), ["怎么验证", "风险与交接"])

    def test_headings_in_examples(self):
        self.assertEqual(len(check("```md\n" + valid + "\n```")), 3)
