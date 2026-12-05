import unittest
from unittest.mock import patch

import policy_rag_assistant as rag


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


if __name__ == "__main__":
    unittest.main()
