import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
import hashlib

from official_catalog import index,search_catalog,project_screens
from policy_store import EvidenceStore
from policy_sync import QUOTA_SOURCE, QUOTA_HASH


class TestEditionIndex(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store=EvidenceStore(self.tmp.name)
        self.data=index()
        now=datetime.now(timezone.utc).isoformat()
        src=self.data["tariff"]
        meta={"url":src["url"],"size":src["size"],"sha256":src["sha256"],"format":"remote-pdf-digest"}
        digest=hashlib.sha256(json.dumps(meta,ensure_ascii=False,sort_keys=True).encode()).hexdigest()
        with self.store.db() as db:
            for url,h in ((src["url"],digest),(QUOTA_SOURCE,QUOTA_HASH),(self.data["industry"]["url"],self.data["industry"]["sha256"])):
                db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message,digest) VALUES(1,'tariff',?,?,'ok','',?)",(url,now,h))

    def find(self,*terms,day="2026-12-04"):
        return search_catalog(terms,self.store.path,day)

    def test_name_query_respects_tariff_family_and_product_form(self):
        r=self.find("椰子","油菜籽","砂糖","8413709900","饮料")
        groups={s["term"]:s["candidates"] for s in r["goods"]}
        self.assertEqual({v["code"] for v in groups["椰子"]},{"08011100","08011200","08011910","08011990"})
        self.assertTrue(all(v["quotaStatus"]=="unlisted" for v in groups["椰子"]))
        self.assertIn("12059090",{v["code"] for v in groups["油菜籽"]})
        self.assertNotIn("23064900",{v["code"] for v in groups["油菜籽"]})
        self.assertEqual(groups["砂糖"][0]["quotaStatus"],"listed")
        self.assertNotIn("飞机发动机",groups["8413709900"][0]["label"])
        item=next(x for x in r["industry"] if x["number"]==47)
        self.assertIn("限制类",item["label"])
        self.assertEqual(r["industryEvidence"]["status"],"verified")

    def test_project_screens_keep_project_scope_separate_from_tariff(self):
        day="2026-12-04"
        rows=project_screens("阀门",self.store.path,day)
        restricted,encouraged=rows
        self.assertEqual((restricted["kind"],restricted["page"],restricted["match"]),("restricted",97,"candidate"))
        self.assertEqual(restricted["text"],"通用类10兆帕及以下中低压碳钢阀门制造项目")
        self.assertEqual(encouraged["kind"],"encouraged")
        self.assertIn("机械",encouraged["section"])
        self.assertNotIn("再循环泵",encouraged["text"])
        self.assertFalse(project_screens("84819010",self.store.path,day))
        self.assertFalse(project_screens("阀门用零件",self.store.path,day))
        self.assertFalse(project_screens("阀门",self.store.path,"2024-01-01"))
        self.assertTrue(project_screens("变压器",self.store.path,day))
        self.assertEqual(restricted["status"],"historical")
        doc=self.data["national"]
        now=datetime.now(timezone.utc).isoformat()
        with self.store.db() as db:
            db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message,digest) VALUES(1,'hainan',?,?,'ok','',?)",(doc["url"],now,doc["sha256"]))
        self.assertEqual(project_screens("阀门",self.store.path,day)[0]["status"],"verified")
        with self.store.db() as db:
            db.execute("UPDATE sync_events SET digest='changed' WHERE url=?",(doc["url"],))
        self.assertFalse(project_screens("阀门",self.store.path,day))

    def test_project_screen_requires_a_named_product_and_preserves_exceptions(self):
        def results(term):
            return {row["kind"]: row for row in project_screens(term,self.store.path,"2026-12-04")}
        self.assertFalse(results("咖啡"))
        caffeine=results("咖啡因")["restricted"]
        self.assertIn("十、医药",caffeine["section"])
        self.assertIn("咖啡因、柯柯豆碱生产装置",caffeine["text"])
        self.assertTrue(caffeine["url"].endswith("#page=94"))
        motors=results("电机")
        self.assertNotIn("restricted",motors)
        self.assertIn("关键电机",motors["encouraged"]["text"])
        self.assertNotIn("煤电机组",motors["encouraged"]["text"])
        power=results("煤电机组")["restricted"]
        self.assertEqual(power["text"],"达不到超低排放要求的煤电机组（采用特殊炉型的机组除外）和燃煤锅炉")
        transformer=results("变压器")["restricted"]
        self.assertIn("220千伏及以下电力变压器",transformer["text"])
        self.assertIn("节能配电变压器除外",transformer["text"])
        self.assertTrue(transformer["url"].endswith("#page=96"))
        self.assertNotIn("restricted",results("节能配电变压器"))
        # This numbered item starts on page 100, but the specific product is on page 101.
        amino=results("谷氨酸")["restricted"]
        self.assertIn("年及以下谷氨酸生产线",amino["text"])
        self.assertTrue(amino["url"].endswith("#page=101"))
        self.assertNotIn("restricted",results("饱和谷氨酸"))

    def test_generic_and_high_spec_models_may_need_different_project_clauses(self):
        for term in ["阀门","通用阀门和高端阀门","通用阀、高端阀"]:
            with self.subTest(term=term):
                restricted,encouraged=project_screens(term)
                self.assertIn("中低压碳钢阀门",restricted["text"])
                self.assertIn("功能组件集成数≥6、泄漏率≤30NmL/h",encouraged["text"])
                self.assertEqual((restricted["page"],encouraged["page"]),(97,38))
                self.assertNotIn("再循环泵",encouraged["text"])
        self.assertFalse(any(r["kind"]=="restricted" for r in project_screens("高端阀门")))
        self.assertFalse(project_screens("阀门用零件"))

    def test_source_age_version_and_outside_year(self):
        self.assertEqual(self.find("椰子",day="2027-01-01")["goods"][0]["candidates"][0]["quotaStatus"],"out_of_period")
        with self.store.db() as db:
            db.execute("UPDATE sync_events SET digest='amendment' WHERE url=?",(self.data["tariff"]["url"],))
        r=self.find("椰子")
        self.assertEqual(r["tariffEvidence"]["status"],"changed")
        self.assertEqual(r["goods"][0]["candidates"][0]["quotaStatus"],"unverified")
        with self.store.db() as db:
            db.execute("UPDATE sync_events SET at=? WHERE url=?",((datetime.now(timezone.utc)-timedelta(days=2)).isoformat(),self.data["industry"]["url"]))
        self.assertEqual(self.find("饮料")["industryEvidence"]["status"],"historical")

    def test_index_references_are_complete_and_reproducible(self):
        self.assertEqual(len(self.data["goods"]),8972)
        self.assertEqual([r[0] for r in self.data["projects"]],list(range(1,177)))
        self.assertTrue(all(len(code)==8 and code.isdigit() and page>=1 and parts for code,(page,parts) in self.data["goods"].items()))
        self.assertIn("2026",str(self.data["edition"]))
        rows=self.find("椰子","饮料")["foreignIndustry"]
        self.assertTrue(any(r["number"]==5 and r["type"]=="海南省" and "椰子" in r["label"] for r in rows))
        self.assertEqual(self.find("椰子",day="2026-01-31")["foreignIndustry"],[])

    def test_provisional_rates_are_attached_to_their_own_rows_and_year(self):
        def rates(code, day="2026-12-04"):
            return self.find(code,day=day)["goods"][0]["candidates"][0]["provisionalRates"]
        self.assertEqual(sum(map(len,self.data["provisionalRows"].values())),935)
        row,=rates("84819010")
        self.assertEqual((row["scope"],row["ex"],row["row"],row["percent"],row["mfn"]),("阀门用零件",False,810,4,8))
        self.assertTrue(row["sourceUrl"].endswith("#page=24"))
        self.assertEqual(row["referenceStatus"],"historical")
        self.assertTrue(all(x["ex"] for x in rates("84818040")))
        self.assertIsNone(rates("40011000")[0]["percent"])
        self.assertIn("元/吨",rates("40011000")[0]["rateText"])
        self.assertEqual(rates("84819010","2027-01-01"),[])
        ref=self.data["provisional"]
        now=datetime.now(timezone.utc).isoformat()
        with self.store.db() as db:
            db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message,digest) VALUES(1,'tariff',?,?,'ok','',?)",(ref["url"],now,ref["sha256"]))
        self.assertEqual(rates("84819010")[0]["referenceStatus"],"verified")
        with self.store.db() as db:
            db.execute("UPDATE sync_events SET digest='changed' WHERE url=?",(ref["url"],))
            db.execute("INSERT INTO sync_events(run,category,url,at,outcome,message) VALUES(1,'tariff',?,?,'failed','')",(ref["url"],now))
        self.assertEqual(rates("84819010"),[])

