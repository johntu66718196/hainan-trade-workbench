"""Offline contracts for the assistant's site review. All model replies here are doubles."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import owner_studio as studio


def agent(targets, reason="先核对同批归属，再看报价。"):
    return {"guidance":json.dumps({"targets":targets,"reason":reason}), "usedTools":["read_site_coverage"],
            "runId":"review-test","runtimeVersion":"offline"}


class Review(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db=Path(folder.name)/"studio.db"

    def run_review(self, rid="first", key=""):
        return studio.improve(self.db,key,{"requestId":rid})

    def test_loop_stops_and_respects_withdrawal(self):
        first=self.run_review()
        self.assertEqual(len(first["items"]),3)
        self.assertTrue(all(r["status"]=="draft" and r["validation"]["ok"] for r in first["items"]))
        self.assertFalse(studio.public_list(self.db)["checklists"])
        item=first["items"][0]
        studio.publish(self.db,{"id":item["id"],"revision":1})
        self.assertEqual(len(studio.public_list(self.db)["checklists"]),1)
        studio.withdraw(self.db,{"id":item["id"],"revision":2})
        self.assertEqual(self.run_review()["items"][0]["status"],"withdrawn")
        for n in range(3):
            self.run_review(str(n))
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=AssertionError):
            last=self.run_review("end","fake")
        self.assertEqual((last["remaining"],last["items"]),(0,[]))
        records=studio.state(self.db)["items"]
        self.assertEqual(len(records),len(studio.CHECKLISTS)+len(studio.FIELD_NOTES))
        self.assertEqual(sum(r["status"]=="withdrawn" for r in records),1)

    def test_only_public_candidates_and_no_manual_duplicates(self):
        marker="银色虚拟测试阀门"
        studio.propose(self.db,"",{"instruction":"在工序判断页增加"+marker+"的工艺资料核对项"})
        with patch.object(studio.harness_runtime,"_run_agent",return_value=agent(["filing","exceptions","金托"])) as model:
            reply=self.run_review(key="fake")
            self.assertEqual(reply["mode"],"harness")
            self.assertEqual([r["exercise"]["page"] for r in reply["items"]],[6,6,3])
            packet=model.call_args.args[1]
            self.assertNotIn(marker,json.dumps(packet,ensure_ascii=False))
            self.assertNotIn("process",[c["id"] for c in packet["candidates"]])
            self.assertEqual(self.run_review(key="fake")["items"],reply["items"])
            model.assert_called_once()

    def test_reject_untrusted_data_and_invalid_or_empty_plans(self):
        for body in ({},{"requestId":"x","order":"private"}):
            with self.assertRaises(ValueError):
                studio.improve(self.db,"fake",body)
        for i,bad in enumerate([agent(["publish"]),agent(["sale","sale"]),agent(["sale"],"<img>"),
                                agent(["金托","domestic","sale","comparison"])]):
            with patch.object(studio.harness_runtime,"_run_agent",return_value=bad):
                with self.assertRaises(ValueError):
                    self.run_review("bad"+str(i),"fake")
        with patch.object(studio.harness_runtime,"_run_agent",return_value=agent([],"暂不建议增加内容。")):
            self.assertEqual(self.run_review("hold","fake")["items"],[])
        self.assertFalse(studio.state(self.db)["items"])

    def test_concurrent_scans_and_stale_plan(self):
        with ThreadPoolExecutor(max_workers=3) as pool:
            batches=list(pool.map(self.run_review,["same"]*3))
        self.assertEqual(batches[0]["items"],batches[-1]["items"])
        self.assertEqual(len(studio.state(self.db)["items"]),3)
        def other_owner(*args):
            self.run_review("other")
            return agent(["filing","comparison"])
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=other_owner):
            result=self.run_review("later","fake")
        self.assertEqual([r["exercise"]["page"] for r in result["items"]],[7])
        self.assertEqual(len(studio.state(self.db)["items"]),7)

    def test_offline_fallback_and_atomic_validation(self):
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=studio.harness_runtime.ReplyFormatError("bad output")):
            with self.assertRaisesRegex(ValueError,"计划"):
                self.run_review("malformed","fake")
        self.assertFalse(studio.state(self.db)["items"])
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=studio.harness_runtime.HarnessUnavailable("offline")):
            self.assertEqual(self.run_review("offline","fake")["mode"],"local")
        with patch.object(studio,"_validate",side_effect=[{"digest":"ok"},ValueError("bad source")]):
            with self.assertRaises(ValueError):
                self.run_review("fail")
        self.assertEqual(len(studio.state(self.db)["items"]),3)
        self.assertEqual(len(self.run_review("fail")["items"]),3)


class AmountBasis(unittest.TestCase):
    setUp=Review.setUp
    sentence="请给课堂出一道加工增值率练习。假设进口料件30万元、境内采购料件11.3万元含13%增值税，运保费已含，内销价52万元。"

    def draft(self, text):
        return studio.propose(self.db,"",{"instruction":text})["item"]

    def test_invoice_matches_net_and_preserves_proof(self):
        for gross in ("11.3万元含13%增值税","113,000元，含税13%","113000元（含增值税13%）"):
            item=self.draft(self.sentence.replace("11.3万元含13%增值税",gross))
            self.assertIn("113,000",item["exercise"]["scenario"])
            self.assertIn("13%",item["exercise"]["scenario"])
            self.assertIn("100,000",item["exercise"]["scenario"])
            self.assertIn("30.00%",item["exercise"]["explanation"])
            studio.publish(self.db,{"id":item["id"],"revision":1})
        net=self.draft(self.sentence.replace("11.3万元含13%增值税","10万元不含增值税"))
        self.assertIn("30.00%",net["exercise"]["explanation"])

    def test_incomplete_or_misassigned_basis_never_creates_a_numeric_draft(self):
        for phrase in ("含税","含120%增值税","含13%增值税，另付运费100元","含税13%，不含税","未税，内销价含税13%"):
            with self.subTest(phrase=phrase),self.assertRaisesRegex(ValueError,"税"):
                self.draft(self.sentence.replace("含13%增值税",phrase))
        with self.assertRaisesRegex(ValueError,"税"):
            self.draft(self.sentence.replace("，运保费已含",""))
        self.assertFalse(studio.state(self.db)["items"])

    def test_old_incorrect_numeric_draft_cannot_be_published(self):
        item=self.draft(self.sentence.replace("含13%增值税",""))
        with studio._database(self.db) as con:
            con.execute("UPDATE exercise SET instruction=? WHERE id=?",(self.sentence,item["id"]))
        with self.assertRaises(studio.Conflict):
            studio.publish(self.db,{"id":item["id"],"revision":1})

    def test_generate_the_requested_domestic_help_and_preserve_named_goods(self):
        sheet=self.draft("请在境内采购页加核对清单，提醒检查含税总价、增值税率和运保费是否另付。")["exercise"]
        note=self.draft("请在境内采购页给含税采购加一条填写说明。")["exercise"]
        for doc in (sheet,note):
            self.assertEqual(doc["page"],3)
            for term in ("含税总价","增值税率","运保费","另付"):
                self.assertIn(term,json.dumps(doc,ensure_ascii=False))
        for instruction,product in (("请给课堂出一道丁香油和丁香酚的商品归类练习。","丁香油和丁香酚"),
                                    ("请为椰壳炭出一道整批成本比较练习。假设可减关税0元，新增成本1000元。","椰壳炭")):
            doc=self.draft(instruction)["exercise"]
            self.assertIn(product,doc["title"])
            self.assertIn(product,doc["scenario"])
