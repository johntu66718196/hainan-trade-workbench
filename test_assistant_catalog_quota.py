"""Exercise the assistant HTTP handler and receipt checks without sockets or a model."""
from io import BytesIO
import json
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import harness_runtime
import model_budget
import server
import trade_store


QUESTION = "0303599010进口的EX范围？"
ROW = {"ref": "1" * 32, "sourceId": "provisional", "code": "03035990", "edition": "2026",
       "title": "模拟目录条目", "url": "https://gss.mof.gov.cn/fixture.pdf", "page": 3,
       "detail": "模拟限定说明", "freshness": "存档待核"}


def worker(tool, **fields):
    run_id = str(uuid4())
    output = {"ok": True, "engine": "deepseek-harness", "runtimeVersion": harness_runtime.VERSION,
              "mode": "tool-only", "modelCalls": 0, "runId": run_id, "callId": run_id,
              "usedTools": [tool], **fields}
    return SimpleNamespace(returncode=0, stdout=json.dumps(output))


class AssistantCatalogQuotaTest(unittest.TestCase):
    def setUp(self):
        self.store = SimpleNamespace(path="unused.db", admit=Mock(return_value=True), catalog=Mock(return_value={}))
        self.app = SimpleNamespace(key="fixture", store=self.store, local=False, model_limits=(1, 1, 1, 1))
        self.route = worker("route_tariff_turn", scene="lookup", action="resolve", capability="resolve-public-subject")
        self.lookup = worker("check_provisional_scope", answer=ROW["detail"], cites=[0])
        self.search = self.enterContext(patch.object(trade_store, "search", return_value={"items": [ROW]}))
        self.quota = self.enterContext(patch.object(model_budget, "admit", return_value=False))
        self.enterContext(patch.dict(os.environ, {"HAINAN_RAG_PUBLISHED": "0", "HAINAN_POLICY_RAG": "0"}))
        self.enterContext(patch.object(harness_runtime, "_runtime", return_value=(Path("."), "fixture-node")))
        self.run = self.enterContext(patch("harness_runtime.subprocess.run", side_effect=[self.route, self.lookup]))
        self.enterContext(patch("research.request.urlopen", side_effect=AssertionError("unexpected network request")))

    def post(self, question=QUESTION):
        body = json.dumps({"kind": "resolve", "scene": "lookup", "question": question}).encode()
        request = (b"POST /api/assistant/turn HTTP/1.0\r\nContent-Type: application/json\r\n"
                   b"Content-Length: %d\r\n\r\n" % len(body)) + body
        wire = Mock()
        wire.makefile.return_value = BytesIO(request)
        reply = bytearray()
        wire.sendall.side_effect = reply.extend
        server.Handler(wire, ("127.0.0.1", 12345), SimpleNamespace(app=self.app))
        headers, payload = reply.split(b"\r\n\r\n", 1)
        return int(headers.split()[1]), json.loads(payload)

    def test_catalogue_works_without_archive_before_and_after_quota(self):
        for allowed in (True, False):
            with self.subTest(task_allowed=allowed):
                self.quota.return_value = allowed
                self.run.side_effect = [self.route, self.lookup]
                self.run.reset_mock()
                status, result = self.post()
                self.assertEqual(status, 200, result)
                self.assertTrue(result["ok"])
                self.assertEqual(result["evidenceMode"], "business-tools")
                self.assertEqual(result["answer"], ROW["detail"])
                self.assertEqual(result["links"][0]["url"], ROW["url"] + "#page=3")
                receipt = result["receipt"]
                self.assertEqual(receipt["modelCalls"], 0)
                tool, = receipt["businessTools"]
                self.assertEqual(tool["usedTools"], ["check_provisional_scope"])
                self.assertEqual(tool["modelCalls"], 0)
                self.assertEqual(tool["callId"], tool["runId"])
                self.assertEqual(self.run.call_count, 2)
                for call in self.run.call_args_list:
                    self.assertNotIn("DEEPSEEK_API_KEY", call.kwargs["env"])

    def test_no_catalogue_match_keeps_quota_failure_and_no_model(self):
        self.search.return_value = {"items": []}
        status, result = self.post()
        self.assertEqual(status, 429)
        self.assertEqual(result, {"ok": False, "error": model_budget.QuotaReached.message})
        self.search.assert_called_once_with("0303599010", "import")
        self.run.assert_called_once()
        self.assertNotIn("DEEPSEEK_API_KEY", self.run.call_args.kwargs["env"])

    def test_mismatched_tool_receipt_cannot_pass_as_a_catalogue_answer(self):
        invalid = worker("check_provisional_scope", answer=ROW["detail"], cites=[0], callId=str(uuid4()))
        self.run.side_effect = [self.route, invalid]
        status, result = self.post()
        self.assertEqual(status, 429)
        self.assertFalse(result["ok"])
        self.assertNotIn("receipt", result)
        self.assertNotIn("answer", result)
        self.assertEqual(self.run.call_count, 2)

    def test_model_question_still_requires_quota(self):
        status, result = self.post("不同交货地点如何比较物流费用？")
        self.assertEqual(status, 429)
        self.assertEqual(result, {"ok": False, "error": model_budget.QuotaReached.message})
        self.search.assert_not_called()
        self.run.assert_called_once()
        self.assertNotIn("DEEPSEEK_API_KEY", self.run.call_args.kwargs["env"])

    def test_request_limit_still_blocks_catalogue_before_dispatch(self):
        self.store.admit.return_value = False
        status, result = self.post()
        self.assertEqual(status, 429)
        self.assertIn("提问较多", result["error"])
        self.quota.assert_not_called()
        self.search.assert_not_called()
        self.run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
