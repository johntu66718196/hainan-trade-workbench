import unittest
from unittest.mock import patch
from uuid import uuid4

import hainan_agent as agent


class ProcurementToolsTest(unittest.TestCase):
    def test_packet_contains_only_public_search_or_one_project_id(self):
        for bad in ({"operation":"unregistered"}, {"operation":"summary","leadId":"项目 1"},
                    {"operation":"summary","leadId":"test","cost":5},
                    {"operation":"search","query":"成本70000元"}, {"operation":"search","leadId":"wrong"},
                    {"operation":"compare","question":"我准备报10万"}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                agent.turn_input({"scene":"journey","kind":"procurement",**bad})
        for scene in ("journey","desk","tariff","classroom"):
            self.assertEqual(agent.turn_input({"scene":scene,"kind":"procurement","operation":"compare","leadId":""})["leadId"],"")

    def test_server_selects_record_and_validates_tool_target(self):
        book={"leads":[{"id":"selected","title":"选中项目"},{"id":"other","title":"另一个项目"}]}
        run_id=str(uuid4())
        def native(command, bound, name, limit):
            self.assertEqual([r["id"] for r in bound["rows"]],["selected"])
            self.assertEqual(name,"read_procurement_evidence")
            return {"operation":"summary","leadId":"other","answer":"错误项目","source":"公告","links":[],
                    "runId":run_id,"callId":run_id}
        with patch.object(agent.lead_service,"published_snapshot",return_value=book), patch.object(agent.harness_runtime,"native_tool",side_effect=native), self.assertRaises(agent.harness_runtime.HarnessUnavailable):
            agent.turn("",agent.turn_input({"scene":"classroom","kind":"procurement","operation":"summary","leadId":"selected"}),None)
