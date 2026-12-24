"""Offline owner review of the two approved export hints. No HTTP, live keys or model."""
from concurrent.futures import ThreadPoolExecutor
import json
import unittest
from unittest.mock import patch

import owner_studio as studio
import test_owner_improve as fixtures


SCOPE = "export_scope"
RECEIVED = "export_received"
PUBLIC = {"id","revision","kind","target","title","explanation","fields","version"}
PRIVATE = (PUBLIC-{"id","revision"}) | {"evidenceId","evidenceReason"}


class ExportHints(unittest.TestCase):
    setUp = fixtures.Review.setUp

    def scan(self,rid="export-1",key=""):
        return studio.improve(self.db,key,{"requestId":rid,"catalog":"export"})

    def test_inventory_is_read_only_and_the_two_catalogues_are_independent(self):
        view=studio.state(self.db)["exportReview"]
        self.assertFalse(self.db.exists())
        self.assertEqual((view["total"],view["remaining"],view["next"]["target"]),(2,2,SCOPE))
        self.assertEqual(set(view["next"]),PRIVATE)
        self.assertEqual(view["next"]["fields"],["scopeA","scopeB"])
        self.assertEqual(view["next"]["evidenceId"],"EXP-SCOPE-01")
        self.assertIn("只到港或中转点",view["next"]["explanation"])
        expected=[(3,8),(3,5),(3,2),(2,0),(0,0)]
        for i,(count,left) in enumerate(expected):
            batch=studio.improve(self.db,"",{"requestId":f"legacy-{i}"})
            self.assertEqual((len(batch["items"]),batch["remaining"],batch["total"]),(count,left,11))
            self.assertNotIn("catalog",batch)
        self.assertEqual(studio.state(self.db)["exportReview"],view)
        batch=self.scan()
        self.assertEqual((batch["catalog"],batch["mode"],batch["total"],batch["remaining"]),("export","local",2,0))
        first,second=batch["items"]
        self.assertEqual(first["exercise"],view["next"])
        self.assertTrue(all(item["status"]=="draft" and item["validation"]["ok"] for item in batch["items"]))
        self.assertEqual(second["exercise"]["target"],RECEIVED)
        self.assertEqual(second["exercise"]["fields"],["advance","later"])
        self.assertEqual(second["exercise"]["evidenceId"],"EXP-RECEIVED-01")
        self.assertIn("实收",second["exercise"]["explanation"])
        self.assertEqual(studio.state(self.db)["exportReview"],{"total":2,"remaining":0,"next":None})
        self.assertEqual(len(studio.state(self.db)["items"]),13)
        self.assertEqual(studio.public_list(self.db),{"ok":True,"exercises":[],"checklists":[]})
        self.assertEqual(studio.improve(self.db,"",{"requestId":"legacy-4"})["remaining"],0)

    def test_bound_evidence_no_private_context_and_rank_or_abstain(self):
        marker="银色虚拟测试阀门"
        studio.propose(self.db,"",{"instruction":"在工序判断页增加"+marker+"的工艺资料核对项"})
        with patch.object(studio.harness_runtime,"_run_agent",return_value=fixtures.agent([RECEIVED])) as run:
            first=self.scan("private-request-id","fake")
            _,packet,script,tool=run.call_args.args
            self.assertEqual((script,tool),("improve.mjs","read_site_coverage"))
            self.assertEqual(set(packet),{"catalog","candidates"})
            self.assertEqual(packet["catalog"],"export")
            self.assertEqual([c["id"] for c in packet["candidates"]],[SCOPE,RECEIVED])
            for c in packet["candidates"]:
                self.assertEqual(set(c),{"id","title","fields","content","version","evidenceId","evidenceReason"})
                self.assertTrue(c["evidenceReason"])
            for private in (marker,"private-request-id","fake"):
                self.assertNotIn(private,studio._json(packet))
            self.assertEqual((first["mode"],first["remaining"]),("harness",1))
            picked,=first["items"]
            self.assertEqual(picked["exercise"]["target"],RECEIVED)
            self.assertEqual(picked["exercise"]["evidenceReason"],packet["candidates"][1]["evidenceReason"])
            self.assertEqual(self.scan("private-request-id","fake"),first)
            run.assert_called_once()
            run.return_value=fixtures.agent([])
            self.assertEqual(self.scan("hold","fake")["items"],[])
            self.assertEqual([c["id"] for c in run.call_args.args[1]["candidates"]],[SCOPE])
            self.assertEqual(studio.state(self.db)["exportReview"]["next"]["target"],SCOPE)
            run.return_value=fixtures.agent([RECEIVED])
            with self.assertRaises(ValueError):
                self.scan("already-covered","fake")
        self.assertEqual(len(studio.state(self.db)["items"]),2)

    def test_reject_extra_fields_bad_plan_and_cross_catalogue_replays(self):
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=AssertionError):
            for extra in ({"catalog":None},{"catalog":"all"},{"catalog":[]},{"fields":["scopeA"]},
                          {"order":"private"},{"instruction":"发布"},{"evidenceId":"EXP-SCOPE-01"}):
                with self.subTest(extra=extra),self.assertRaises(ValueError):
                    studio.improve(self.db,"fake",{"requestId":"x","catalog":"export",**extra})
        with patch.object(studio.harness_runtime,"_run_agent") as run:
            plans=[fixtures.agent(["sale"]),fixtures.agent([SCOPE,SCOPE]),fixtures.agent([RECEIVED],"<img>"),
                   fixtures.agent([SCOPE],"长"*97),fixtures.agent([SCOPE,RECEIVED,"other","publish"]),
                   dict(fixtures.agent([]),guidance='{"targets":[],"reason":"ok","publish":true}')]
            for p in plans:
                run.return_value=p
                with self.assertRaises(ValueError):
                    self.scan("rejected","fake")
            run.return_value=fixtures.agent([SCOPE])
            with self.assertRaises(ValueError):
                studio.improve(self.db,"fake",{"requestId":"legacy"})
        self.assertFalse(studio.state(self.db)["items"])
        self.scan("shared")
        with self.assertRaises(studio.Conflict):
            studio.improve(self.db,"",{"requestId":"shared"})
        studio.improve(self.db,"",{"requestId":"other"})
        with self.assertRaises(studio.Conflict):
            self.scan("other")

    def test_public_projection_audit_revision_and_durable_withdrawal(self):
        batch=self.scan()
        for item in batch["items"]:
            doc=item["exercise"]
            action={"id":item["id"],"revision":1,"requestId":item["id"]+".publish"}
            live=studio.publish(self.db,action)["item"]
            self.assertEqual((live["revision"],live["status"]),(2,"published"))
            self.assertTrue(studio.publish(self.db,action)["replayed"])
            with self.assertRaises(studio.Conflict):
                studio.publish(self.db,{"id":item["id"],"revision":1})
            result=studio.public_list(self.db)
            public,=result["exportHints"]
            self.assertEqual(set(public),PUBLIC)
            self.assertEqual(public,{k:v for k,v in dict(doc,id=item["id"],revision=2).items() if k in PUBLIC})
            self.assertFalse(result["exercises"] or result["checklists"] or result.get("fieldNotes"))
            self.assertIsNone(studio.get_published(self.db,item["id"],2))
            self.assertNotIn(doc["evidenceId"],studio._json(result))
            self.assertNotIn(doc["evidenceReason"],studio._json(result))
            with studio._database(self.db) as con:
                audit=json.loads(con.execute("SELECT evidence FROM audit WHERE id=? AND revision=1",(item["id"],)).fetchone()[0])
                self.assertEqual((audit["target"],audit["evidenceId"],audit["digest"]),
                                 (doc["target"],doc["evidenceId"],item["validation"]["digest"]))
            studio.withdraw(self.db,{"id":item["id"],"revision":2})
            self.assertFalse(studio.public_list(self.db).get("exportHints"))
        self.assertEqual([r["status"] for r in self.scan()["items"]],["withdrawn","withdrawn"])
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=AssertionError):
            self.assertEqual(self.scan("fresh","fake")["mode"],"complete")
        self.assertIsNone(studio.state(self.db)["exportReview"]["next"])
        self.assertEqual(len(studio.state(self.db)["history"]),6)

    def test_modified_location_text_evidence_or_version_cannot_be_published_or_leaked(self):
        first,second=self.scan()["items"]
        for change in ({"fields":["scopeB"]},{"fields":["advance","later"]},{"target":RECEIVED},
                       {"version":True},{"version":2},{"evidenceId":"wrong"},{"evidenceReason":"替换"},
                       {"explanation":"改写"},{"html":"<b>"},{"page":6}):
            with self.subTest(change=change),self.assertRaises(ValueError):
                studio._validate(dict(first["exercise"],**change))
        def replace(item):
            bad=dict(item["exercise"],fields=["private"])
            with studio._database(self.db) as con:
                con.execute("UPDATE exercise SET exercise=? WHERE id=?",(studio._json(bad),item["id"]))
        replace(first)
        with self.assertRaises(ValueError):
            studio.publish(self.db,{"id":first["id"],"revision":1})
        studio.publish(self.db,{"id":second["id"],"revision":1})
        replace(second)
        self.assertFalse(studio.public_list(self.db).get("exportHints"))
        self.assertEqual(studio.withdraw(self.db,{"id":second["id"],"revision":2})["item"]["status"],"withdrawn")

    def test_racing_reviews_and_stale_selection_do_not_duplicate(self):
        with ThreadPoolExecutor(max_workers=3) as pool:
            replies=list(pool.map(self.scan,["same"]*3))
        self.assertEqual(replies,[replies[0]]*3)
        self.assertEqual(len(studio.state(self.db)["items"]),2)
        self.db=self.db.with_name("stale.db")
        def other_review(*args):
            self.scan("other")
            return fixtures.agent([SCOPE])
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=other_review):
            self.assertEqual(self.scan("plan","fake")["items"],[])
        self.assertEqual(len(studio.state(self.db)["items"]),2)

    def test_review_and_public_read_stay_bound_to_the_original_template(self):
        def change_after_read(*args):
            studio.EXPORT_HINTS[SCOPE]=(2,*studio.EXPORT_HINTS[SCOPE][1:])
            return fixtures.agent([SCOPE])
        with patch.dict(studio.EXPORT_HINTS),patch.object(studio.harness_runtime,"_run_agent",side_effect=change_after_read):
            with self.assertRaises(ValueError):
                self.scan("changed","fake")
        self.assertEqual(studio.state(self.db)["exportReview"]["remaining"],2)
        first,second=self.scan()["items"]
        studio.publish(self.db,{"id":first["id"],"revision":1})
        with studio._database(self.db) as con:
            # Even a different approved hint does not belong to this publication.
            con.execute("UPDATE exercise SET exercise=? WHERE id=?",(studio._json(second["exercise"]),first["id"]))
        self.assertFalse(studio.public_list(self.db).get("exportHints"))
        self.assertEqual(studio.withdraw(self.db,{"id":first["id"],"revision":2})["item"]["status"],"withdrawn")
        self.assertFalse(self.scan("again")["items"])

    def test_format_errors_stop_unavailable_falls_back_and_failed_batch_rolls_back(self):
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=studio.harness_runtime.ReplyFormatError("bad")):
            with self.assertRaises(ValueError):
                self.scan("format","fake")
        with patch.object(studio,"_validate",side_effect=[{"digest":"ok"},ValueError("bad evidence")]):
            with self.assertRaises(ValueError):
                self.scan()
        self.assertFalse(studio.state(self.db)["items"] or studio.state(self.db)["history"])
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=studio.harness_runtime.HarnessUnavailable("offline")):
            reply=self.scan(key="fake")
        self.assertEqual((reply["mode"],len(reply["items"])),("local",2))
        self.assertEqual(self.scan(),reply)


if __name__=="__main__":
    unittest.main()
