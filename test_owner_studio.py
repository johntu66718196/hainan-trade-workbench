from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import harness_runtime
import owner_studio as studio


class OwnerStudioTests(unittest.TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db=Path(temp.name)/"site-a"/"owner-studio.sqlite3"

    def make(self,instruction,**kwargs):
        return studio.propose(self.db,"",{"instruction":instruction,**kwargs})["item"]

    def target(self,item,**kwargs):
        return dict(id=item["id"],revision=item["revision"],**kwargs)

    def test_field_note_lifecycle_on_existing_exercise_database(self):
        previous=self.make("给课堂加一道估价练习")
        self.assertEqual(previous["kind"],"exercise")
        for term,step,field in [("金托","境内采购","domestic"),("配石","境内采购","domestic"),("完税价格","进口料件","imported")]:
            instruction=f"在{step}页为{term}添加填写说明"
            draft=self.make(instruction,requestId="initial-"+field+str(len(studio.state(self.db)["items"])))
            self.assertEqual(draft["kind"],"field_note")
            self.assertEqual(draft["exercise"]["field"],field)
            self.assertNotIn(draft["id"],[x["id"] for x in studio.public_list(self.db).get("fieldNotes",[])])
            live=studio.publish(self.db,self.target(draft))["item"]
            published=studio.public_list(self.db)
            self.assertEqual([live["id"]],[v["id"] for v in published["fieldNotes"]])
            self.assertFalse(published["exercises"] or published["checklists"])
            duplicate=self.make(instruction)
            with self.assertRaises(studio.Conflict):studio.publish(self.db,self.target(duplicate))
            studio.withdraw(self.db,self.target(live))
            self.assertFalse(studio.public_list(self.db).get("fieldNotes"))
        for instruction in ["在内销价页为金托添加填写说明","在境内采购页为未知字段添加填写说明","给金托和配石添加填写说明"]:
            with self.assertRaises(ValueError):self.make(instruction)

    def test_lifecycle_anonymous_output_audit_and_site_isolation(self):
        self.assertEqual(studio.public_list(self.db),{"ok":True,"exercises":[],"checklists":[]})
        self.assertFalse(self.db.exists())
        test=self.make("用「激光测距仪」为例给新人出一道商品归类题",requestId="abc")
        self.assertEqual(test["revision"],1);self.assertTrue(test["validation"]["ok"])
        self.assertEqual(test["mode"],"local");self.assertIn("激光测距仪",test["exercise"]["title"])
        self.assertTrue(studio.validate(self.db,self.target(test))["ok"])
        self.assertEqual(studio.public_list(self.db)["exercises"],[])
        visible=studio.publish(self.db,self.target(test,requestId="publish"))["item"]
        public=studio.public_list(self.db)["exercises"][0]
        self.assertEqual(public["id"],test["id"]);self.assertEqual(public["revision"],2)
        self.assertNotIn("instruction",public);self.assertNotIn("receipt",public)
        self.assertTrue(all(s["url"].startswith("https://") for s in public["sources"]))
        self.assertEqual(len({o["text"] for o in public["options"]}),3)
        self.assertIn(public["correctOptionId"],{o["id"] for o in public["options"]})
        self.assertEqual(studio.get_published(self.db,public["id"],2),public)
        self.assertIsNone(studio.get_published(self.db,public["id"],1))
        other=self.db.parent.parent/"site-b"/self.db.name
        self.assertEqual(studio.public_list(other)["exercises"],[])
        with self.assertRaises(studio.Conflict):studio.publish(self.db,self.target(test))
        self.assertTrue(studio.publish(self.db,self.target(test,requestId="publish"))["replayed"])
        with self.assertRaises(studio.Conflict):studio.withdraw(self.db,self.target(visible,requestId="publish"))
        hidden=studio.withdraw(self.db,self.target(visible))["item"]
        self.assertEqual(hidden["revision"],3);self.assertEqual(hidden["status"],"withdrawn")
        self.assertIsNone(studio.get_published(self.db,public["id"],2))
        replay=studio.publish(self.db,self.target(test,requestId="publish"))
        self.assertEqual(replay["item"]["status"],"withdrawn")
        self.assertEqual([x["action"] for x in reversed(studio.state(self.db)["history"])],["propose","publish","withdraw"])

    def test_concurrent_commands_and_idempotent_retry(self):
        requirement="请生成关于进口光学镜头原产地的练习"
        with ThreadPoolExecutor(max_workers=5) as workers:
            all_items=list(workers.map(lambda _:self.make(requirement,requestId="same"),range(8)))
        self.assertEqual(len({x["id"] for x in all_items}),1)
        with self.assertRaises(studio.Conflict):self.make("请生成关税估价练习",requestId="same")
        item=all_items[0]
        def publish():
            try:return studio.publish(self.db,self.target(item))["item"]["status"]
            except studio.Conflict:return "conflict"
        with ThreadPoolExecutor(max_workers=2) as pool:results=[job.result() for job in [pool.submit(publish),pool.submit(publish)]]
        self.assertCountEqual(results,["published","conflict"])
        self.assertEqual(len(studio.state(self.db)["history"]),2)

    def test_workflow_writes_data_not_policy(self):
        item=self.make("在工序判断页增加组装阀门的工艺资料核对项")
        checks=item["checklist"];self.assertEqual(checks["kind"],"workflow_checklist")
        self.assertEqual(checks["page"],6,"六项条件合在第 7 页（序号 6）");self.assertEqual(len(checks["checks"]),4)
        self.assertIn("阀门装配",checks["checks"][-1]["text"])
        self.assertTrue(all(c.get("evidence") for c in checks["checks"]))
        self.assertTrue(set(checks)<=set(("kind","page","lessonId","title","checks","scope","sourceIds","sources","asOf")))
        self.assertEqual(studio.public_list(self.db)["checklists"],[])
        live=studio.publish(self.db,self.target(item))["item"]
        public=studio.public_list(self.db);self.assertFalse(public["exercises"]);self.assertEqual(len(public["checklists"]),1)
        studio.withdraw(self.db,self.target(live));self.assertFalse(studio.public_list(self.db)["checklists"])
        # 十五页时发布的清单按旧页码存着：读出来时并到九页的对应页上。
        self.assertEqual(studio.journey_page(10),6);self.assertEqual(studio.journey_page(13),7);self.assertEqual(studio.journey_page(3),3)
        self.assertEqual(studio.journey_page(6),6);self.assertEqual(studio.journey_page(7),7)
        food=self.make("在境内采购页添加「可可脂」的资料核对项")["checklist"]
        self.assertIn("可可脂",food["title"]);self.assertEqual(food["page"],3)
        with self.assertRaises(ValueError):self.make("请把法定门槛改成百分之二十")
        with self.assertRaises(ValueError):self.make("随便给网站做一个资料核对项")

    def test_authored_money_uses_given_facts_and_unrounded_boundary(self):
        item=self.make("以「光学镜头」为例练习加工增值率：进口料件100万元，境内料件0元，内销价1299999.99元。")["exercise"]
        self.assertIn("约 30.00%",next(o["text"] for o in item["options"] if o["id"]==item["correctOptionId"]))
        self.assertIn("低于价格门槛",item["explanation"])
        item=self.make("请做一题成本比较：可减关税8万元，新增成本9万元。")["exercise"]
        self.assertIn("整批多花 10,000 元",item["explanation"])

    def test_tool_authored_materials_and_rejected_unreviewed_claim(self):
        prompt="请设计一题关于「磁悬浮轴承」的商品归类"
        plan={"concept":"classification","product":"磁悬浮轴承","approach":"change","detail":"供应商把两款不同用途的轴承放进同一个料箱。"}
        def run(key,packet,script,tool):
            self.assertEqual((script,tool),("author.mjs","read_authoring_basis"))
            self.assertEqual(packet["instruction"],prompt)
            self.assertTrue(all(c["sources"] for c in packet["concepts"]))
            return dict(guidance=json.dumps(plan,ensure_ascii=False),runId="test",usedTools=[tool],runtimeVersion="fixture")
        with patch.object(harness_runtime,"_run_agent",side_effect=run):
            item=studio.propose(self.db,"test-key",{"instruction":prompt})["item"]
            self.assertEqual(item["mode"],"harness");self.assertIn(plan["detail"],item["exercise"]["scenario"])
            plan["detail"]="该产品已通过海关，符合政策。"
            rejected=studio.propose(self.db,"test-key",{"instruction":prompt})["item"]
            self.assertEqual(rejected["mode"],"local");self.assertNotIn(plan["detail"],rejected["exercise"]["scenario"])
        with patch.object(harness_runtime,"_run_agent",side_effect=harness_runtime.HarnessUnavailable("unavailable")):
            fallback=studio.propose(self.db,"test-key",{"instruction":prompt})["item"]
            self.assertEqual(fallback["mode"],"local");self.assertIn("在线创作本次未取得",fallback["modeLabel"])

    def test_titles_recover_requested_products_when_the_author_omits_one(self):
        prompt="给课堂加一道关于进口主石与境内金托的练习"
        for subject in ("本批货物","主石","无关商品"):
            plan={"concept":"materials","product":subject,"approach":"evidence","detail":"车间收到两份不同的领用单。"}
            plan["concept"]=studio._topic(prompt)
            run={"guidance":json.dumps(plan),"runId":"fixture","usedTools":[],"runtimeVersion":"fixture"}
            with patch.object(harness_runtime,"_run_agent",return_value=run):
                item=studio.propose(self.db,"test-key",{"instruction":prompt})["item"]
                self.assertEqual(item["mode"],"harness")
                self.assertIn("进口主石与境内金托",item["exercise"]["title"])
        self.assertIn("组装阀门",self.make("在工序判断页增加组装阀门的工艺资料核对项")["checklist"]["title"])
        generic=self.make("出一道商品归类练习")["exercise"]["title"]
        self.assertNotIn("出一道",generic)
        self.assertNotIn("本批货物",generic)

    def test_private_authoring_request_is_declined_before_natural_language_processing(self):
        with patch.object(harness_runtime,"_run_agent") as provider:
            for detail in ("联系方式 sample@example.invalid","订单编号 SAMPLE-001","客户底价是假设金额"):
                with self.assertRaisesRegex(ValueError,"移除"):
                    studio.propose(self.db,"test-key",{"instruction":"请生成估价练习，"+detail})
            provider.assert_not_called()
            self.assertFalse(self.db.exists())

    def test_validation_refuses_changed_content_and_new_claims(self):
        item=self.make("用「精密轴承」设计一个归类练习")
        with closing(sqlite3.connect(self.db)) as con, con:
            altered=item["exercise"];altered["sources"][0]["url"]="https://example.invalid/"
            con.execute("UPDATE exercise SET exercise=? WHERE id=?",(json.dumps(altered),item["id"]))
        with self.assertRaises(ValueError):studio.publish(self.db,self.target(item))
        self.assertFalse(studio.public_list(self.db)["exercises"])
        self.assertEqual(len(studio.state(self.db)["history"]),1)
        for payload in ({"instruction":"<script>alert(1)</script>"},{"instruction":"归类教学","python":"exec"},
                        {"instruction":"这是纯粹的生日祝福"}):
            with self.assertRaises(ValueError):studio.propose(self.db,"",payload)
        with self.assertRaises(ValueError):studio.publish(self.db,dict(id=item["id"],revision=True))

if __name__=="__main__":
    unittest.main()
