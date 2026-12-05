import json
import sqlite3
from contextlib import closing
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import company_evidence as evidence
import draft_service as draft
import assistant_service as assist
import research


class CompanyEvidenceTest(unittest.TestCase):
    entity="青岭样本泵业有限公司"
    alias="青岭样本泵业"
    product="海水测试泵"
    url="https://www.hainan.gov.cn/company-test"

    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/"evidence.sqlite3"

    def fixture(self,entity=None,product=None,quote=None,date="2001-04-02T00:00:00+00:00"):
        f=draft.public_input({"company":entity or self.alias,"product":product or self.product,"scenario":"不应持久化的商业咨询文本"})
        r=draft.base_draft(f,draft.retrieval_subject(f,{}))
        if quote:
            entity=entity or self.entity
            r.update(checkedAt=date,mode="live")
            r["sources"]=[{"id":"W1","url":self.url,"title":"公示文书","detail":quote,"checkedAt":date,"level":"本次核对官方正文","excerptType":"quote"}]
            r["companyCandidates"]=[draft.row(entity,"仅供复核",["W1"])]
        return f,r

    def test_private_inquiry_not_stored_failed_refresh_never_advances_date(self):
        quote=self.entity+"公开展示"+self.product+"生产项目。"
        f,r=self.fixture(quote=quote);pages=[{"url":self.url,"body":quote,"transport":"provider-fetch"}]
        evidence.enrich(r,self.path,pages)
        self.assertEqual(r["evidenceStatus"]["companyLiveItems"],1)
        with patch.object(research,"ask_json",side_effect=research.ResearchUnavailable("failed")) as plan:
            cached=draft.draft("configured",f,self.path)
        plan.assert_called_once()
        self.assertEqual(cached["mode"],"offline");self.assertEqual(cached["evidenceStatus"]["state"],"stale")
        self.assertEqual(cached["evidenceStatus"]["companyLiveItems"],0)
        old=next(s for s in cached["sources"] if s["id"].startswith("C-"))
        self.assertEqual(old["checkedAt"],"2001-04-02T00:00:00+00:00")
        self.assertIn("不能证明",old["scope"].replace("不证明","不能证明"))
        with closing(sqlite3.connect(self.path)) as db:
            dump="\n".join(db.iterdump())
            self.assertNotIn("商业咨询",dump);self.assertNotIn("scenario",dump)
        for other,product in (("其他公司有限公司",self.product),(self.entity,"另一种泵")):
            other_f,other_r=self.fixture(other,product);evidence.enrich(other_r,self.path,[])
            self.assertFalse(other_r["companyCandidates"])
        for bad in (" 本单报价9000元。"," 合同编号ABCD123。"," 联系电话15912345678。"):
            f,private=self.fixture(quote=self.entity+self.product+bad)
            evidence.enrich(private,self.path,[{"url":self.url,"body":private["sources"][0]["detail"],"transport":"provider-fetch"}])
        with closing(sqlite3.connect(self.path)) as db:self.assertEqual(db.execute("SELECT count(*) FROM company_public_facts").fetchone()[0],1)

    def test_new_excerpt_keeps_old_dates_and_shows_conflict(self):
        old=self.entity+"展出"+self.product+"样机；记录版本一。"
        new=self.entity+"更正"+self.product+"生产公告；记录版本二。"
        for stamp,quote in (("2001-01-01T00:00:00+00:00",old),("2026-12-04T00:00:00+00:00",new)):
            _,result=self.fixture(quote=quote,date=stamp)
            evidence.enrich(result,self.path,[{"url":self.url,"body":quote,"transport":"provider-fetch"}])
        self.assertEqual(result["evidenceStatus"]["state"],"conflict")
        archived=next(s for s in result["sources"] if s.get("freshness")=="conflict")
        self.assertEqual(archived["detail"],old);self.assertTrue(archived["checkedAt"].startswith("2001"))
        self.assertNotIn(archived["id"],result["companyCandidates"][0]["sourceIds"])
        with closing(sqlite3.connect(self.path)) as db:self.assertEqual(db.execute("SELECT count(*) FROM company_public_facts").fetchone()[0],2)

    def test_source_reread_without_replacement_candidate(self):
        old=self.entity+"展出"+self.product+"样机；历史记录。"
        _,first=self.fixture(quote=old,date="2026-12-03T00:00:00+00:00")
        evidence.enrich(first,self.path,[{"url":self.url,"body":old,"transport":"provider-fetch"}])
        for pages in ([],[{"url":self.url,"body":"索引只提到其他企业","transport":"search-index"}],
                      [{"url":self.url+"/other","body":"同机构其他公告","transport":"provider-fetch"}]):
            _,r=self.fixture();evidence.enrich(r,self.path,pages)
            self.assertNotEqual(r["evidenceStatus"]["state"],"conflict")
        _,r=self.fixture()
        evidence.enrich(r,self.path,[{"url":self.url,"body":"先前网页现展示其他公示，本次未提及相关企业。","transport":"provider-fetch"}])
        self.assertEqual(r["evidenceStatus"]["state"],"conflict")
        self.assertIn("未复现原摘录",r["evidenceStatus"]["message"]);self.assertFalse(r["companyCandidates"])
        self.assertIn("2026-12-03",r["sources"][0]["checkedAt"])
        _,later=self.fixture();evidence.enrich(later,self.path,[])
        self.assertEqual(later["evidenceStatus"]["state"],"conflict")
        _,again=self.fixture();evidence.enrich(again,self.path,[{"url":self.url,"body":old,"transport":"provider-fetch"}])
        self.assertNotEqual(again["evidenceStatus"]["state"],"conflict")

    def test_verified_name_not_a_license_or_receipt_and_four_measures_independent(self):
        f=draft.public_input({"company":self.alias,"product":self.product,"scenario":"只有换包装，全部进口料件已完税，再内销到内地"})
        res=draft.draft("",f,self.path);rows={r["path"]:r for r in res["assessments"]}
        self.assertEqual(len(rows),10)
        self.assertEqual(rows["checks.process"]["suggestedValue"],"no")
        self.assertEqual(rows["checks.importRegime"]["suggestedValue"],"paid")
        self.assertEqual(rows["checks.filing"]["value"],"unknown");self.assertEqual(rows["receipt"]["value"],"none")
        for path in ("quota","remedy","suspension","additional"):
            r=rows["measures."+path];self.assertEqual(r["value"],"unknown");self.assertTrue(r["needed"])
        self.assertIn("excluded",[o["value"] for o in rows["measures.additional"]["options"]])
        self.assertTrue(all(v is None for v in res["scenarioFields"].values()))
        self.assertEqual(res["scenarioOptions"][0]["scope"],"normalized")
        f["scenario"]="不仅仅是换包装，还要焊接。不是已完税，而是保税进口。"
        other={r["path"]:r for r in draft.draft("",f,self.path)["assessments"]}
        self.assertNotEqual(other["checks.process"]["suggestedValue"],"no")
        self.assertEqual(other["checks.importRegime"]["suggestedValue"],"bonded")

    def test_order_claims_keep_negation_and_scope(self):
        def rows(text):
            fields=draft.public_input({"product":self.product,"scenario":text})
            return {r["path"]:r for r in draft.draft("",fields,self.path)["assessments"]}
        for text in ("本批不做保税进口","本批尚不确定按零关税进口","本批未按零关税进口","假如保税进口，再按零关税进口"):
            with self.subTest(text=text):self.assertIsNone(rows(text)["checks.importRegime"]["suggestedValue"])
        r=rows("本批已完税原料与保税料件混用")
        self.assertEqual(r["checks.importRegime"]["suggestedValue"],"mixedUnknown")
        for name,term in (("quota","关税配额"),("remedy","反倾销措施"),("suspension","中止关税减让义务"),("additional","加征关税")):
            path="measures."+name
            for phrase,expected in (("本票明确适用","applies"),("本票没有涉及","clear"),("本批尚不能排除涉及",None),("想了解本批是否适用",None),("假如本票适用",None)):
                row=rows(phrase+term)[path]
                with self.subTest(path=path,phrase=phrase):
                    self.assertEqual(row["suggestedValue"],expected);self.assertEqual(row["value"],"unknown")
                    if expected:self.assertEqual(row["provenance"],"user");self.assertIn(row["quote"],phrase+term)
        facts=rows("我司在海南注册，具备独立法人资格，本项目属于鼓励类产业。本批尚未办理备案")
        self.assertEqual(facts["checks.enterprise"]["suggestedValue"],"yes")
        self.assertEqual(facts["checks.filing"]["suggestedValue"],"no")
        self.assertIsNone(rows("本批并非不具备独立法人资格")["checks.enterprise"]["suggestedValue"])
        self.assertIsNone(rows("本批已办理登记")["checks.enterprise"]["suggestedValue"])
        self.assertEqual(rows("企业、料件、成品及工艺备案均已办妥")["checks.filing"]["suggestedValue"],"yes")

    def test_model_hypotheses_require_matching_sources_or_whole_user_statement(self):
        fields=draft.public_input({"product":self.product,"scenario":"本批实际采用扩散连接工艺。"})
        def web(value):
            return {"page":1,"quote":quote,"path":"measures.remedy","suggestedValue":value,"reason":"核对原产地和调查产品范围。"}
        quote="对原产于甲国的"+self.product+"征收反倾销税。"
        body={"url":self.url,"title":"测试公告","body":quote,"official":True}
        def build(items,pages):
            result=draft.base_draft(fields,draft.retrieval_subject(fields,{}))
            draft.check_leads(result,{"assessments":items},pages,fields)
            return {r["path"]:r for r in draft.draft_evidence.with_assessments(result,fields)["assessments"]}
        rows=build([web("applies"),{"path":"checks.process","suggestedValue":"yes","reason":"核对连接参数和工艺卡。","userQuote":"本批实际采用扩散连接工艺"}],[body])
        self.assertEqual(rows["measures.remedy"]["suggestedValue"],"applies")
        self.assertIn("W1",rows["measures.remedy"]["sourceIds"])
        self.assertEqual(rows["checks.process"]["provenance"],"user")
        for item,page in [(web("clear"),body),(web("applies"),{**body,"official":False}),({**web("applies"),"quote":"未经查实的文字"},body),(web("applies"),{**body,"title":"征求意见草案"})]:
            self.assertIsNone(build([item],[page])["measures.remedy"]["suggestedValue"])
        fields["scenario"]="本批没有采用扩散连接工艺。"
        self.assertIsNone(build([{"path":"checks.process","suggestedValue":"yes","userQuote":"采用扩散连接工艺","reason":"请复核工序。"}],[])["checks.process"]["suggestedValue"])
        self.assertEqual(build([{"path":"receipt","suggestedValue":"confirmed","quote":quote,"page":1}], [body])["receipt"]["value"],"none")

    def test_assist_transmits_reason_codes_but_never_private_values(self):
        raw={"field":"sale","question":"需要核对什么？","context":{"known":["sale",{"contract":"secret"}],"gaps":["measures.quota","secret"],
             "failures":["missing_import_cost","8500"],"conflicts":["receipt_conflict","私有回执号"],"evidence":["stale_source","secret"],"sale":8500,"notes":"保密文本"}}
        fields=assist.context(raw)
        with patch.object(research,"ask_json",return_value={"answer":"核对实际工序。"}) as model:
            result=assist.assist("fixture",fields,{"sources":[]})
        sent=json.dumps(model.call_args.args[2],ensure_ascii=False)
        for private in ("8500","secret","私有回执号","保密文本"):self.assertNotIn(private,sent)
        self.assertIn("receipt_conflict",sent)
        self.assertIn("回执状态",result["steps"][0]);self.assertIn("本批进口料件",str(result["steps"]))
        self.assertEqual(result["contextUsed"]["known"],["sale"])
        self.assertEqual(assist.assist("",fields,{"sources":[]})["steps"][0],result["steps"][0])
