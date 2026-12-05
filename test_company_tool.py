import json
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import company_tool
import harness_runtime
import research


class CompanyToolTest(unittest.TestCase):
    def test_native_tool_receipt_and_public_input(self):
        run_id = str(uuid4())
        packet = {"engine": "deepseek-harness", "runtimeVersion": harness_runtime.VERSION,
                  "runId": run_id, "callId": run_id, "usedTools": ["lookup_public_company"],
                  "profile": {"subject": "company", "trace": {}, "sources": []}}
        proc = SimpleNamespace(returncode=0, stdout=json.dumps(packet))
        with patch.object(harness_runtime, "_runtime", return_value=(Path("."), "node")), \
                patch("company_tool.subprocess.run", return_value=proc) as launch:
            answer = company_tool.lookup("test", "公开样本公司")
            self.assertEqual(answer["trace"]["runId"], run_id)
            self.assertEqual(json.loads(launch.call_args.kwargs["input"]), {"company": "公开样本公司"})
            packet["callId"] = str(uuid4())
            proc.stdout = json.dumps(packet)
            with self.assertRaises(research.ResearchUnavailable):
                company_tool.lookup("test", "公开样本公司")

    def test_concurrent_search_can_read_sources_while_native_slot_is_in_use(self):
        with patch.object(harness_runtime, "_runtime", return_value=(Path("."), "node")), \
                patch.object(harness_runtime._SLOT, "acquire", return_value=False), \
                patch("company_profile.lookup", return_value={"trace": {}, "sources": []}) as search:
            result = company_tool.lookup("test", "其他企业")
            search.assert_called_once_with("test", "其他企业")
            self.assertEqual(result["trace"]["engine"], "direct-public-search")
