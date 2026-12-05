import unittest
from contextlib import contextmanager
from importlib.util import find_spec
from datetime import date
from unittest.mock import MagicMock, patch

from ops.refresh_public_lists import supplier_rows
from supplier_registry import lookup


class SupplierRegistryTests(unittest.TestCase):
    def query(self, rows, enterprise="海岛有限公司", goods="咖啡生豆"):
        cursor=MagicMock()
        cursor.fetchone.return_value=(True,)
        cursor.__iter__.return_value=iter([(date(2026,11,12),)])
        cursor.fetchall.return_value=rows
        connection=MagicMock()
        connection.cursor.return_value.__enter__.return_value=cursor

        @contextmanager
        def session():
            yield connection

        with patch("supplier_registry.database",session):
            return lookup(enterprise,goods,as_of="2026-12-05")

    def test_exact_goods_and_company_in_same_evidence_row(self):
        row=("海岛有限公司","code","咖啡生豆","咖啡生豆",date(2026,11,12),None,"https://example.invalid/notice",None,None)
        self.assertEqual(self.query([row])["status"],"matched")
        result=self.query([row],goods="咖啡粉")
        self.assertEqual(result["status"],"goods_mismatch")
        self.assertEqual([r["goods"] for r in result["records"]],["咖啡生豆"])
        self.assertEqual(self.query([])["status"],"unknown")

    def test_same_name_multiple_credit_codes_needs_clarification(self):
        rows=[("海岛有限公司",code,"红毛丹","红毛丹",date(2026,11,12),None,"https://example.invalid",None,None)
              for code in ("one","two")]
        self.assertEqual(self.query(rows,goods="红毛丹")["status"],"need_input")

    def test_no_supplier_or_product(self):
        self.assertEqual(lookup("","咖啡豆")["status"],"need_input")
        self.assertEqual(lookup("企业","")["status"],"need_input")

    @unittest.skipUnless(find_spec("bs4"),"需要 beautifulsoup4 解析公示网页")
    def test_spanned_company_keeps_additional_goods_and_effective_date(self):
        page="""<html><head><title>正式通知</title><meta name="PubDate" content="2025-12-24"></head><body><table>
        <tr><td>序号</td><td>单位名称</td><td>统一社会信用代码</td><td>货物</td><td>所在市县</td><td>生效日期</td></tr>
        <tr><td rowspan="2">1</td><td rowspan="2">海岛甲</td><td rowspan="2">91469033201661630P</td>
        <td>日晒腌制盐</td><td rowspan="2">某地</td><td rowspan="2">2025年12月18日</td></tr>
        <tr><td>精制盐</td></tr>
        <tr><td>2</td><td>海岛乙</td><td>91469007201243244E</td><td>小包装食盐</td><td>某地</td>
        <td>本次新增，2025年12月24日</td></tr></table></body></html>"""
        rows=supplier_rows(page.encode(),"2025-12-24",2)
        self.assertEqual([(r[0],r[3],r[5]) for r in rows],[
            ("海岛甲","日晒腌制盐","2025-12-18"),("海岛甲","精制盐","2025-12-18"),("海岛乙","小包装食盐","2025-12-24")])
        with self.assertRaises(ValueError):
            supplier_rows(page.replace("正式通知","拟纳入公示").encode(),"2025-12-24",2)


if __name__=="__main__":
    unittest.main()
