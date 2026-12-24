"""Offline contracts for single, reviewed field guidance. Never call the real planner."""
from concurrent.futures import ThreadPoolExecutor
import json
import unittest
from unittest.mock import patch

import owner_studio as studio
import test_owner_improve as fixtures


CASH="funding_cash"
FX="exchange_fixed"
CASES={
    CASH:("funds","CASH-01","手头的钱已经含首款，怎么填？",
          "手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。",
          "虚构双屏核对中，首款是否另计会让周转结论从有余转为不足。不能据此推断真实用户频次。"),
    FX:("fixed","FX-01","这笔已到账的外币算确定了吗？",
        "只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。",
        "虚构分批折算复核中，已收未换与已换会得到不同的目标毛利结论。不能当作实际收款记录。")
}


def approved(target):
    field,proof,title,body,reason=CASES[target]
    return dict(kind="trade_guide",target=target,title=title,explanation=body,fields=[field],
                version=1,evidenceId=proof,evidenceReason=reason)


class Guidance(unittest.TestCase):
    setUp=fixtures.Review.setUp

    def scan(self,rid="first",key="fake"):
        return studio.improve(self.db,key,{"requestId":rid,"catalog":"guidance"})

    def choose(self,target,rid="first"):
        with patch.object(studio.harness_runtime,"_run_agent",return_value=fixtures.agent([target])):
            return self.scan(rid)["items"][0]

    def check_empty(self,reply,mode,remaining=2):
        self.assertEqual((reply["catalog"],reply["mode"],reply["total"],reply["remaining"],reply["items"]),
                         ("guidance",mode,2,remaining,[]))
        self.assertTrue(reply["reason"].strip())

    def test_hold_is_replayable_without_default_draft_or_inventory_recommendation(self):
        self.assertEqual(studio.state(self.db)["guidanceReview"],{"total":2,"remaining":2})
        self.assertFalse(self.db.exists())
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=AssertionError):
            no_key=self.scan(key="")
            self.check_empty(no_key,"hold")
            self.assertEqual(self.scan(),no_key)
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=studio.harness_runtime.HarnessUnavailable("offline")):
            self.check_empty(self.scan("unavailable"),"hold")
        with patch.object(studio.harness_runtime,"_run_agent",return_value=fixtures.agent([],"还缺足够依据。")) as run:
            hold=self.scan("explicit")
            self.check_empty(hold,"hold")
            self.assertEqual(hold["reason"],"还缺足够依据。")
            self.assertEqual(self.scan("explicit"),hold)
            run.assert_called_once()
        state=studio.state(self.db)
        self.assertEqual((state["items"],state["history"]),([],[]))
        self.assertEqual(state["guidanceReview"],{"total":2,"remaining":2})

    def test_only_fixed_evidence_and_only_selected_target(self):
        marker="银色虚拟测试阀门"
        studio.propose(self.db,"",{"instruction":"在工序判断页增加"+marker+"的工艺资料核对项"})
        with patch.object(studio.harness_runtime,"_run_agent",return_value=fixtures.agent([FX],"先厘清已收与已换。")) as run:
            batch=self.scan("owner-private-token")
            _,packet,script,tool=run.call_args.args
            self.assertEqual((script,tool),("improve.mjs","read_site_coverage"))
            self.assertEqual(packet,{"catalog":"guidance","candidates":[
                dict(id=t,title=title,content=body,fields=[field],version=1,evidenceId=proof,evidenceReason=reason)
                for t,(field,proof,title,body,reason) in CASES.items()]})
            self.assertEqual((batch["catalog"],batch["mode"],batch["reason"],batch["remaining"]),
                             ("guidance","harness","先厘清已收与已换。",1))
            draft,=batch["items"]
            self.assertEqual((draft["exercise"],draft["kind"],draft["status"]),(approved(FX),"trade_guide","draft"))
            self.assertEqual(self.scan("owner-private-token"),batch)
            run.assert_called_once()
            run.return_value=fixtures.agent([])
            self.check_empty(self.scan("hold"),"hold",1)
            self.assertEqual(run.call_args.args[1]["candidates"],packet["candidates"][:1])
        self.assertEqual(studio.state(self.db)["guidanceReview"],{"total":2,"remaining":1})
        self.assertFalse(studio.public_list(self.db).get("tradeGuides"))

    def test_incomplete_evidence_holds_before_calling_the_agent(self):
        for i,missing in enumerate(("",None)):
            altered=(*studio.TRADE_GUIDES[CASH][:-1],missing)
            with patch.dict(studio.TRADE_GUIDES,{CASH:altered}),patch.object(
                    studio.harness_runtime,"_run_agent",side_effect=AssertionError):
                self.check_empty(self.scan(f"incomplete-{i}"),"hold")
        self.assertFalse(studio.state(self.db)["items"])

    def test_request_and_planner_reject_injection_and_multiple_selections(self):
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=AssertionError):
            for extra in ({"order":"private"},{"url":"local"},{"fields":["funds"]},{"selector":"#eq-funds"},
                          {"evidenceId":"CASH-01"},{"instruction":"发布"},{"action":"focus"},{"catalog":[]},
                          {"requestId":None}):
                with self.subTest(extra=extra),self.assertRaises(ValueError):
                    studio.improve(self.db,"fake",{"catalog":"guidance","requestId":"x",**extra})
        with patch.object(studio.harness_runtime,"_run_agent") as run:
            for bad in (fixtures.agent([CASH,FX]),fixtures.agent([FX,FX]),fixtures.agent(["export_scope"]),
                        fixtures.agent(["sale"]),fixtures.agent(["publish"]),fixtures.agent([CASH],"长"*97),
                        fixtures.agent([CASH],"<script>"),fixtures.agent([FX],"https://example.invalid"),
                        dict(fixtures.agent([]),guidance='{"targets":[],"reason":"a","action":"publish"}'),
                        dict(fixtures.agent([]),guidance="bad-json")):
                run.return_value=bad
                with self.assertRaises(ValueError):
                    self.scan("invalid")
            run.side_effect=studio.harness_runtime.ReplyFormatError("bad plan")
            with self.assertRaises(ValueError):
                self.scan("invalid")
        self.assertFalse(studio.state(self.db)["items"])
        self.assertEqual(self.choose(CASH,"invalid")["exercise"],approved(CASH))

    def test_only_owner_publish_and_withdraw_never_classroom_or_evidence(self):
        for index,target in enumerate((CASH,FX)):
            draft=self.choose(target,target)
            self.assertEqual(draft["exercise"],approved(target))
            self.assertFalse(studio.public_list(self.db).get("tradeGuides"))
            command={"id":draft["id"],"revision":1,"requestId":"publish-"+target}
            live=studio.publish(self.db,command)["item"]
            self.assertTrue(studio.publish(self.db,command)["replayed"])
            self.assertEqual(self.scan(target)["items"],[live])
            with self.assertRaises(studio.Conflict):
                studio.withdraw(self.db,{"id":live["id"],"revision":1})
            public=studio.public_list(self.db)
            wanted=approved(target)
            del wanted["evidenceId"],wanted["evidenceReason"]
            self.assertEqual(public,{"ok":True,"exercises":[],"checklists":[],
                "tradeGuides":[dict(wanted,id=live["id"],revision=2)]})
            self.assertIsNone(studio.get_published(self.db,live["id"],2))
            with studio._database(self.db) as con:
                audit=json.loads(con.execute("SELECT evidence FROM audit WHERE id=? AND revision=1",(draft["id"],)).fetchone()[0])
            self.assertEqual((audit["catalog"],audit["target"],audit["evidenceId"],audit["version"]),
                             ("guidance",target,CASES[target][1],1))
            studio.withdraw(self.db,{"id":draft["id"],"revision":2})
            self.assertFalse(studio.public_list(self.db).get("tradeGuides"))
            self.assertEqual(self.scan(target)["items"][0]["status"],"withdrawn")
            self.assertEqual(studio.state(self.db)["guidanceReview"],{"total":2,"remaining":1-index})
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=AssertionError):
            self.check_empty(self.scan("complete"),"complete",0)
        self.assertEqual(len(studio.state(self.db)["history"]),6)

    def test_legacy_export_and_guidance_replay_keys_are_separate(self):
        for catalog,rid in (({},"legacy"),({"catalog":"export"},"export")):
            batch=studio.improve(self.db,"",dict(catalog,requestId=rid))
            self.assertEqual(batch["total"],2 if catalog else 11)
            with self.assertRaises(studio.Conflict):
                self.scan(rid)
        self.assertEqual(studio.state(self.db)["guidanceReview"],{"total":2,"remaining":2})
        self.check_empty(self.scan("shared",key=""),"hold")
        for catalog in ({},{"catalog":"export"}):
            with self.assertRaises(studio.Conflict):
                studio.improve(self.db,"",dict(catalog,requestId="shared"))
        self.choose(FX)
        stock=studio.state(self.db)
        self.assertEqual((stock["exportReview"]["remaining"],stock["guidanceReview"]["remaining"]),(0,1))

    def test_stale_plans_do_not_fill_another_slot_or_undo_withdrawal(self):
        def other(*args):
            draft=self.choose(CASH,"other")
            studio.publish(self.db,{"id":draft["id"],"revision":1})
            studio.withdraw(self.db,{"id":draft["id"],"revision":2})
            return fixtures.agent([CASH])
        with patch.object(studio.harness_runtime,"_run_agent",side_effect=other):
            self.check_empty(self.scan("slow"),"hold",1)
        with patch.object(studio.harness_runtime,"_run_agent",return_value=fixtures.agent([FX])):
            with ThreadPoolExecutor(max_workers=3) as pool:
                batches=list(pool.map(self.scan,["same"]*3))
        self.assertEqual(batches,[batches[0]]*3)
        self.assertEqual([d["exercise"] for d in batches[0]["items"]],[approved(FX)])
        self.assertEqual(len(studio.state(self.db)["items"]),2)

    def test_template_version_fields_and_published_digest_are_bound(self):
        for change in ({"kind":"export_hint"},{"version":True},{"version":2},{"fields":["fixed"]},
                       {"evidenceId":"FX-01"},{"evidenceReason":"改写"},{"explanation":"替换"},
                       {"title":"替换"},{"selector":"#eq-funds"},{"target":FX}):
            with self.assertRaises(ValueError):
                studio._validate(dict(approved(CASH),**change))
        with patch.dict(studio.TRADE_GUIDES):
            def revise(*args):
                studio.TRADE_GUIDES[CASH]=(2,*studio.TRADE_GUIDES[CASH][1:])
                return fixtures.agent([CASH])
            with patch.object(studio.harness_runtime,"_run_agent",side_effect=revise),self.assertRaises(ValueError):
                self.scan("retry")
        self.assertFalse(studio.state(self.db)["items"])
        draft=self.choose(CASH,"retry")
        with patch.dict(studio.TRADE_GUIDES,{CASH:(2,*studio.TRADE_GUIDES[CASH][1:])}),self.assertRaises(ValueError):
            studio.publish(self.db,{"id":draft["id"],"revision":1})
        studio.publish(self.db,{"id":draft["id"],"revision":1})
        for wrong in (approved(FX),dict(approved(CASH),action="publish"),dict(approved(CASH),version=0)):
            with studio._database(self.db) as con:
                con.execute("UPDATE exercise SET exercise=? WHERE id=?",(studio._json(wrong),draft["id"]))
            self.assertEqual(studio.public_list(self.db),{"ok":True,"exercises":[],"checklists":[]})
            self.assertIsNone(studio.get_published(self.db,draft["id"],2))
        studio.withdraw(self.db,{"id":draft["id"],"revision":2})
        self.assertEqual(studio.state(self.db)["guidanceReview"]["remaining"],1)

    def test_damaged_row_cannot_leak_into_classroom_or_hide_another_guide(self):
        cash=self.choose(CASH,"cash")
        fixed=self.choose(FX,"fixed")
        for item in (cash,fixed):
            studio.publish(self.db,{"id":item["id"],"revision":1})
        good=studio._json(cash["exercise"])
        validation=studio._json(cash["validation"])
        for body,check in (("broken",validation),(good,"broken"),(good,"null"),
                           (good,studio._json(dict(cash["validation"],ok=False))),
                           (studio._json(dict(approved(CASH),kind=["trade_guide"])),validation)):
            with self.subTest(body=body,check=check):
                with studio._database(self.db) as con:
                    con.execute("UPDATE exercise SET exercise=?,validation=? WHERE id=?",(body,check,cash["id"]))
                public=studio.public_list(self.db)
                self.assertEqual([item["target"] for item in public["tradeGuides"]],[FX])
                self.assertFalse(public["exercises"])
                self.assertIsNone(studio.get_published(self.db,cash["id"],2))


if __name__=="__main__":
    unittest.main()
