"""Provider availability and an investigation with no results are distinct outcomes."""
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

import research


class ProviderStatusTest(unittest.TestCase):
    def setUp(self):
        self.fields=research.public_input({"product":"椰子汁","question":"需要核对哪些工序？"})
        self.catalog={"sources":research.SEED["sources"]}

    def test_paid_provider_errors_have_distinct_public_messages(self):
        for status,message in [(401,"凭据"),(402,"余额"),(429,"频率")]:
            with self.subTest(status=status),patch("research.request.urlopen",
                    side_effect=HTTPError(research.BASE,status,"upstream",{},None)):
                with self.assertRaisesRegex(research.ResearchUnavailable,message):
                    research.investigate("test",self.fields,self.catalog)

    def test_all_failed_searches_are_reported_as_unavailable(self):
        with patch("research.ask_json",return_value={"queries":["工序","海关"]}), \
             patch("research.search",side_effect=RuntimeError("network")):
            with self.assertRaisesRegex(research.ResearchUnavailable,"检索暂时不可用"):
                research.investigate("test",self.fields,self.catalog)

    def test_successful_search_without_hits_remains_an_evidence_gap(self):
        with patch("research.ask_json",return_value={"queries":["工序"]}), \
             patch("research.search",return_value=[]):
            result=research.investigate("test",self.fields,self.catalog)
        self.assertEqual(result["mode"],"partial")
        self.assertEqual(result["trace"]["bodiesRead"],0)
