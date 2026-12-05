from io import BytesIO
import json
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import company_evidence
import draft_service
import research


class ProviderFallbackTest(unittest.TestCase):
    company = "海滨试验设备有限公司"
    product = "低压成套开关设备"
    url = "https://amr.hainan.gov.cn/test-only"

    def fields(self, company=None, product=None):
        return draft_service.public_input({"company":company or self.company,"product":product or self.product,
                                          "spec":"型号 GCK","scenario":"在海南组装后销往广州。"})

    def test_distinguish_billing_auth_and_limits(self):
        for code,status in [(401,"authentication_failed"),(402,"billing_unavailable"),(429,"rate_limited")]:
            with self.subTest(code=code), patch("research.request.urlopen",
                    side_effect=HTTPError(research.BASE,code,"unknown secret upstream",{},None)):
                result=draft_service.draft("example",self.fields())
                self.assertEqual(result["providerStatus"],status)
                self.assertEqual(result["upstreamStatus"],code)
                self.assertNotIn("unknown secret",json.dumps(result))
                self.assertEqual(result["trace"]["bodiesRead"],0)
                self.assertIn("未",result["evidenceStatus"]["companyMessage"])

    def test_previously_read_primary_excerpt_survives_billing_failure(self):
        fields=self.fields()
        moment=datetime.now(timezone.utc).isoformat(timespec="seconds")
        quote="23\n"+self.product+"\n样品\nGCK\n2024.07\n"+self.company
        prior=draft_service.base_draft(fields,draft_service.retrieval_subject(fields,{}))
        prior.update(mode="live",checkedAt=moment)
        prior["sources"]=[{"id":"W1","url":self.url,"title":"抽查明细","detail":quote,
                           "checkedAt":moment,"level":"本次核对官方正文","excerptType":"quote"}]
        prior["companyCandidates"]=[draft_service.row(self.company,"原文",[ "W1" ])]
        with TemporaryDirectory() as tmp:
            db=Path(tmp)/"evidence.db"
            company_evidence.enrich(prior,db,[{"url":self.url,"body":quote,"transport":"provider-fetch"}])
            with patch("research.request.urlopen",side_effect=HTTPError(research.BASE,402,"quota",{},None)):
                result=draft_service.draft("example",fields,db)
                unrelated=draft_service.draft("example",self.fields("另家试验设备有限公司"),db)
                other_product=draft_service.draft("example",self.fields(product="消防水泵"),db)
                different_model=draft_service.draft("example",{**fields,"spec":"型号 W-GCK"},db)
            finding=next(row for row in result["publicFindings"] if row["kind"]=="cached_company_product")
            self.assertEqual(finding["freshness"],"cached")
            self.assertEqual(finding["checkedAt"],moment)
            self.assertIn("GCK",finding["headline"])
            self.assertIn("未",finding["scope"])
            self.assertEqual(result["evidenceStatus"]["companyLiveItems"],0)
            for other in (unrelated,other_product,different_model):
                self.assertFalse(any(row.get("kind")=="cached_company_product" for row in other["publicFindings"]))

    def test_search_failure_after_planning_has_its_real_status(self):
        with patch("research.ask_json",return_value={}), patch("research.search",side_effect=research.ResearchUnavailable("limit",429)):
            result=draft_service.draft("example",self.fields())
        self.assertEqual(result["upstreamStatus"],429)
        self.assertEqual(result["trace"]["bodiesRead"],0)
        self.assertTrue(result["trace"]["queries"])

    def test_health_redacts_account_amounts_and_no_generation(self):
        class Body(BytesIO):
            def __enter__(self):return self
            def __exit__(self,*args):self.close()
        with patch("research.request.urlopen",return_value=Body(b'{"is_available":false,"balance_infos":[{"total_balance":"1299.55"}]}')) as call:
            out=research.account_health("example")
        self.assertEqual(out["providerStatus"],"billing_unavailable")
        self.assertNotIn("1299",json.dumps(out))
        self.assertIn("/user/balance",call.call_args.args[0].full_url)
        self.assertEqual(call.call_args.args[0].get_method(),"GET")


if __name__=="__main__":unittest.main()
