from contextlib import closing
import hashlib
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import policy_rag_assistant as rag
from policy_rag_index import Source, build


class LocalEvidence(unittest.TestCase):
    def test_competition_training_cannot_be_binding(self):
        row = {"kind":"training", "title":"模拟案例", "article":"第一条", "page":2,
               "pageEnd":2, "detail":"这是培训材料。", "digest":"a"*64}
        self.assertNotEqual(rag.source(row, 1)["strength"], "binding")

    def test_citation_opens_matching_page(self):
        row = {"kind":"document", "title":"测试办法.pdf", "article":"第七条", "page":3,
               "pageEnd":4, "detail":"原文", "digest":"a"*64}
        hit = rag.source(row, 1)
        self.assertIn("第七条", hit["title"])
        self.assertIn("3", hit["title"])
        self.assertTrue(hit["url"].endswith(".pdf#page=3"))
        self.assertEqual(hit["detail"], "原文")

    def test_archive_conversation_can_switch_to_another_document(self):
        old = "归档法规·只换包装卖到内地"
        self.assertEqual(rag.lookup_question(old,"第几页？"), "只换包装卖到内地")
        query = "海南专用车试点在哪份文件里？"
        self.assertEqual(rag.lookup_question(old,query), query)
        self.assertEqual(rag.lookup_question(old,"那它的例外是什么？"), "")
        self.assertEqual(rag.lookup_question("之前的货物","那这一条呢？"), "")

    def test_specific_document_miss_after_archive_turn(self):
        import hainan_agent
        packet = {"question":"海南跨境运输专用车试点是哪份文件？", "topic":"归档法规·换个包装"}
        with patch.object(rag, "active", return_value=True), patch.object(rag, "search", return_value=[]), \
             patch.object(hainan_agent, "_scope", side_effect=AssertionError("unrelated fallback")):
            result = hainan_agent._resolve("", packet, None, {})
        self.assertEqual(result["evidenceMode"], "local-no-match")
        self.assertEqual(result["links"], [])

    def test_disabled_without_local_opt_in(self):
        with patch.dict("os.environ", {"HAINAN_POLICY_RAG":"", "TRUST_PROXY":"", "HOST":"127.0.0.1"}):
            self.assertFalse(rag.enabled())
        with patch.dict("os.environ", {"HAINAN_POLICY_RAG":"1", "TRUST_PROXY":"1"}):
            self.assertFalse(rag.enabled())


class ExactPublicProvision(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "law.sqlite3"
        fixtures = [
            ("商务部公告2024年第37号","document","https://www.mofcom.gov.cn/","第三条 申请人须提交下列资料。\n（一）申请表。\n（二）核对清单。"),
            ("财政部公告2024年第37号","document","https://www.mof.gov.cn/","第三条 本条用于核对票据。"),
            ("财政部公告2024年第38号","reprint","https://www.mof.gov.cn/","第三条 转载。"),
            ("财政部公告2024年第39号","document","https://example.org/","第三条 来源未核实。"),
        ]
        docs, pages = [], {}
        for name, kind, url, article in fixtures:
            digest = hashlib.sha256(name.encode()).hexdigest()
            docs.append(Source(digest,name+".pdf",kind,2))
            pages[digest] = [(1,"第二条 相邻条的内容。"),(2,article+"\n第三条之一 这是独立的增补条。")]
        build(path,"fixture",docs,lambda doc:pages[doc.digest])
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("CREATE TABLE public_originals (digest,filename,origin)")
            db.executemany("INSERT INTO public_originals VALUES (?,?,?)",[(doc.digest,doc.filename,f[2]) for doc,f in zip(docs,fixtures)])
            db.execute("INSERT INTO metadata VALUES ('audience','published')")
        env = patch.dict(os.environ,{"HAINAN_POLICY_RAG_INDEX":str(path),"HAINAN_RAG_PUBLISHED":"1"})
        env.start()
        self.addCleanup(env.stop)
        self.enterContext(rag.local_request(True))

    def respond(self, question):
        from hainan_agent import _resolve
        native = {"ids":["E1"],"runId":"native1","callId":"native1","usedTools":["read_local_policy_passages"],"modelCalls":0}
        receipt={}
        with patch("hainan_agent._model", side_effect=AssertionError("unneeded provider call")), \
             patch.object(rag.harness_runtime,"native_tool",return_value=native):
            result = _resolve("unused",{"question":question,"topic":"刚才的企业问题"},None,receipt)
        self.assertEqual(bool(result["links"]), "localPolicy" in receipt)
        return result

    def test_exact_article_same_number_and_genuine_page(self):
        result = self.respond("请按商务部公告2024年第37号第3条，找出规定并给我原文出处，我公司能享惠吗？")
        self.assertIn("申请表。",result["answer"])
        self.assertNotIn("票据",result["answer"])
        self.assertNotIn("相邻条",result["answer"])
        self.assertIn("实际情况",result["answer"])
        self.assertIn("PDF 第 2 页",result["answer"])
        self.assertTrue(result["links"][0]["url"].endswith(".pdf#page=2"))
        other=self.respond("财政部公告2024年第37号第三条的原文")
        self.assertIn("核对票据",other["answer"])
        self.assertNotIn("增补条",other["answer"])

    def test_matching_item_and_inserted_article(self):
        result=self.respond("请查商务部公告2024年第37号第三条第二项原文")
        self.assertIn("（二）核对清单。",result["answer"])
        self.assertNotIn("申请表。",result["answer"])
        self.assertIn("独立的增补条",self.respond("商务部公告2024年第37号第三条之一原文")["answer"])

    def test_referencing_a_rule_while_asking_to_fill(self):
        self.assertFalse(rag.article_request("根据商务部公告2024年第37号第三条，帮我填表。"))
        self.assertTrue(rag.article_request("我在填表，给我商务部公告2024年第37号第三条的原文。"))

    def test_wrong_issuer_missing_article_or_unverified_original(self):
        for citation in ("教育部公告2024年第37号第三条","商务部公告2025年第37号第三条",
                         "商务部公告2024年第37号第四条","商务部公告2024年第37号第三条之二",
                         "商务部公告2024年第37号第三条第三项","商务部公告2024年第37号第三条第二款",
                         "财政部公告2024年第38号第三条","财政部公告2024年第39号第三条",
                         "2024年第37号第三条","商务部公告2024年第37号第二条至第三条"):
            with self.subTest(citation=citation):
                result=self.respond(citation+"的原文出处")
                self.assertEqual(result["links"],[])
                self.assertEqual(result["evidenceMode"],"local-no-match")


if __name__ == "__main__":
    unittest.main()
