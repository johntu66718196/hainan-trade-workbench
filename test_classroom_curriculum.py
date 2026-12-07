"""Offline consistency checks for lesson content and its worked examples."""
import json
import re
import unittest
from collections import Counter
from datetime import date
from decimal import Decimal, ROUND_CEILING
from pathlib import Path
from urllib.parse import urlsplit


def correct(item):
    return next(option for option in item["options"] if option["id"] == item["correctOptionId"])


def amounts(pattern, case):
    match = re.search(pattern, case["scenario"])
    if not match:
        raise AssertionError(f"worked inputs missing in {case['id']}")
    return [Decimal(n.replace(",", "")) for n in match.groups()]


class ClassroomCurriculumTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(__file__).with_name("classroom-curriculum.json")
        cls.book = json.loads(path.read_text(encoding="utf-8"))
        cls.by_id = {lesson["id"]: lesson for lesson in cls.book["lessons"]}
        cls.variants = cls.by_id["capstone"]["practice"]

    def test_curriculum_and_optional_cases_have_stable_distinct_ids(self):
        levels = [row["id"] for row in self.book["levels"]]
        self.assertEqual(len(levels), len(set(levels)))
        self.assertTrue(all(row["title"] and row["goal"] for row in self.book["levels"]))
        # 入门级就是网站的主线：增值率怎么算、哪些加工不算、免税额和整批节省的区别、计价口径。
        self.assertEqual([row["id"] for row in self.book["lessons"]], [
            "hainan-value", "hainan-conditions", "comparison", "valuation",
            "hs", "origin", "duty", "declaration",
            "remedies", "eu", "us", "capstone",
        ])
        self.assertIn("30%", self.book["levels"][0]["title"])
        self.assertEqual([row["level"] for row in self.book["lessons"]], [x for level in levels for x in [level]*4])
        self.assertEqual({row["id"] for row in self.variants}, {"capstone-export", "capstone-cost"})
        self.assertTrue(set(self.by_id).isdisjoint(row["id"] for row in self.variants))

    def test_value_practice_uses_shared_home_examples_and_calculated_answers(self):
        from classroom_service import catalogue

        lesson = self.by_id["hainan-value"]
        self.assertEqual(lesson["practice"], [])
        current = catalogue()[0]["hainan-value"]["practice"]
        self.assertEqual([row["id"] for row in current],
                         ["verified-c19", "verified-c20", "verified-c18", "verified-c09"])
        cases = json.loads(Path(__file__).with_name("industry-cases.json").read_text(encoding="utf-8"))
        by_id = {record["id"]: record for record in cases["cases"]}
        for row in current:
            role = by_id[row["id"]]
            if "amounts" in row:
                amounts = {key: Decimal(str(role["quotes"][key]["value"])) for key in ("imported", "domestic", "sale")}
                self.assertEqual(amounts, {k: Decimal(str(v)) for k, v in row["amounts"].items()})
                minimum = (Decimal("1.3") * (amounts["imported"] + amounts["domestic"])).quantize(Decimal(".01"), rounding=ROUND_CEILING)
                delta = amounts["sale"] - minimum
                expected = "above" if delta > 0 else "below" if delta < 0 else "at"
            else:
                net = Decimal(role["check"]["net"])
                expected = "more" if net > 0 else "less" if net < 0 else "same"
            self.assertEqual(row["correctOptionId"], expected)

    def test_no_retired_cases_in_public_assets_or_current_guide(self):
        from server import STATIC
        root = Path(__file__).resolve().parent
        for name in sorted(STATIC | {"README.md"}):
            if Path(name).suffix in {".js", ".html", ".json", ".css", ".md"}:
                with self.subTest(name=name):
                    self.assertNotRegex((root / name).read_text(encoding="utf-8-sig"),
                        r"比赛练习|比赛题卡|赛题|考题真实案例|T001|(?:value|practice)-p[1-4]\b|real-(?:beef|pearl|coconut)\b")

    def test_each_choice_explains_itself_and_uses_a_reviewed_source(self):
        sources = {s["id"]: s for s in self.book["sources"]}
        self.assertEqual(len(sources), len(self.book["sources"]))
        official_hosts = {"www.wcoomd.org", "www.wto.org", "taxation-customs.ec.europa.eu",
                          "trade.ec.europa.eu", "www.usitc.gov", "www.cbp.gov", "www.mofcom.gov.cn",
                          "www.gov.cn", "m.mof.gov.cn", "www.tid.gov.hk", "www.customs.go.jp"}
        reviewed = date.fromisoformat(self.book["reviewedAt"])
        for s in sources.values():
            uri = urlsplit(s["url"])
            self.assertEqual(uri.scheme, "https", s["id"])
            self.assertIn(uri.hostname, official_hosts)
            self.assertTrue(s["issuer"] and s["title"] and s["locator"])
            self.assertLessEqual(date.fromisoformat(s["reviewedAt"]), reviewed)
        for row in self.by_id.values():
            self.assertTrue(row["objective"] and row["explanation"] and row["jurisdiction"])
            self.assertLessEqual(date.fromisoformat(row["asOf"]), reviewed)
        items = [*self.by_id.values(), *self.variants]
        self.assertEqual(len({q["scenario"] for q in items}), len(items))
        self.assertEqual(set(sources), {s for q in items for s in q["sourceIds"]})
        for row in items:
            with self.subTest(id=row["id"]):
                self.assertTrue(all(row[k].strip() for k in ("title", "scenario", "question", "hint", "takeaway")))
                self.assertTrue(row["sourceIds"] and set(row["sourceIds"]) <= set(sources))
                self.assertEqual([o["id"] for o in row["options"]], ["a", "b", "c"])
                self.assertIn(row["correctOptionId"], ("a", "b", "c"))
                for key in ("text", "feedback"):
                    self.assertEqual(len({o[key] for o in row["options"]}), 3)
                    self.assertTrue(all(len(o[key]) >= 8 for o in row["options"]))
                self.assertNotIn(correct(row)["text"], row["hint"])
        self.assertEqual(Counter(q["correctOptionId"] for q in self.by_id.values()), {"a":4, "b":4, "c":4})

    def test_industry_exercises_are_explicit_teaching_scenarios(self):
        mapped = {q["industry"]: q for q in self.by_id.values() if "industry" in q}
        self.assertEqual(set(mapped), {"高端装备制造", "珠宝玉石", "生物医药", "高端食品加工"})
        for industry, q in mapped.items():
            self.assertIn(industry, q["scenario"])
            self.assertIn("教学假设", q["scenario"])

    def test_numeric_feedback_tracks_the_numbers_in_the_questions(self):
        valuation = self.by_id["valuation"]
        price, packaging = amounts(r"货价 ([\d,]+) 元.+费 ([\d,]+) 元", valuation)
        self.assertIn(f"{price+packaging:,.0f} 元", correct(valuation)["text"])
        duty = self.by_id["duty"]
        base, interim = amounts(r"计税价格 ([\d,]+) 元.+暂定税率为 (\d+)%", duty)
        self.assertIn(f"{base*interim/100:,.0f} 元", correct(duty)["text"])
        for key in ["hainan-value", "capstone"]:
            row = self.by_id[key]
            imported, local, sale = amounts(r"进口料件 ([\d.]+) 万元，境内(?:采购)?料件 ([\d.]+) 万元，(?:整批)?内销价(?:格)? ([\d.]+) 万元", row)
            rate = (sale-imported-local)/(imported+local)*100
            self.assertIn(f"{rate:.0f}%", correct(row)["text"])
        comparison = self.by_id["comparison"]
        base, avoided, freight, cheaper = amounts(r"整批成本 ([\d.]+) 万元.+关税 ([\d.]+) 万元.+物流贵 ([\d.]+) 万元，加工便宜 ([\d.]+) 万元", comparison)
        saved = avoided-freight+cheaper
        self.assertIn(f"省 {saved} 万元，降幅 {saved/base*100:.0f}%", correct(comparison)["text"])
        variant = next(x for x in self.variants if x["id"] == "capstone-cost")
        base, avoided, extra = amounts(r"整批成本为 ([\d.]+) 万元.+少缴的 ([\d.]+) 万元.+高 ([\d.]+) 万元", variant)
        self.assertIn(f"多花 {extra-avoided} 万元", correct(variant)["text"])
        self.assertIn(f"{base+extra-avoided} 万元", correct(variant)["text"])


if __name__ == "__main__":
    unittest.main()
