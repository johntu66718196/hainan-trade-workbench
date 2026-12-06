from types import SimpleNamespace
import json
import unittest
from unittest.mock import patch

import harness_runtime
import trade_assistant as assistant


ROW = dict(ref="0"*32, sourceId="provisional", kind="进口暂定税率", title="喷灌设备用减压阀",
           code="84811000", edition="2026", freshness="存档版本，须核对业务日期",
           url="https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/P020251229510521217364.pdf#page=24",
           detail="EX，喷灌设备用减压阀",page=24)
RUN = dict(guidance="产品资料能证明这只阀用于喷灌设备吗？",runId="cce97285-6dd3-44ad-af97-dfe9e9ff7083",
           runtimeVersion=harness_runtime.VERSION,usedTools=["get_trade_record"])


class TradeAssistantTests(unittest.TestCase):
    def test_only_bound_public_columns_and_completed_tool(self):
        with patch.object(assistant,"run_trade_record",return_value=RUN) as run:
            result=assistant.explain("test",{**ROW,"order":"私人备注","contractPrice":691234})
        data=run.call_args.args[1]
        self.assertEqual(set(data),set(assistant.PUBLIC_TEXT)|{"scope"})
        self.assertIn("EX 只覆盖",result["guidance"])
        self.assertEqual(result["source"]["page"],24)
        self.assertEqual(result["receipt"]["tools"],["get_trade_record"])
        with patch.object(assistant,"run_trade_record",return_value=RUN):
            provisional=assistant.explain("x",{**ROW,"detail":"EX 仅限所列产品。附表第 801 项，表列最惠国税率 5%，进口暂定税率 2%。"})
            self.assertIn("最惠国税率为 5%，进口暂定税率为 2%",provisional["guidance"])

    def test_public_followup_separates_question_from_evidence(self):
        with patch.object(assistant,"run_trade_record",return_value=RUN) as run:
            result=assistant.explain("key",{**ROW,"order":"私人合同"},"为什么要看用途？","scope")
            record=run.call_args.args[1]
            self.assertEqual(record["visitorQuestion"],"为什么要看用途？")
            self.assertEqual(record["previousTopic"],"商品范围")
            self.assertNotIn("私人合同",str(record))
            self.assertEqual(result["guidance"],RUN["guidance"])
            for question,topic in [("请查看合同编号 4003",""),("其他","含私人订单的上文"),(["坏输入"],"")]:
                with self.assertRaises(ValueError):assistant.explain("key",ROW,question,topic)

    def test_candidate_context_must_match_the_official_row(self):
        row={**ROW,"sourceId":"tariff","code":"02102000","title":"干、熏或盐腌的肉 › 牛肉"}
        with patch.object(assistant,"run_trade_record",return_value=RUN) as run:
            for name in ("牛肉干","客户公司采购牛肉干","生牛肉"):
                selected=assistant.bind_candidate(row,name)
                assistant.explain("key",selected,"这条依据怎样用于我的商品？")
                record=run.call_args.args[1]
                if name=="牛肉干":
                    self.assertEqual(record["searchedProduct"],name)
                    self.assertIn("干制",record["conditionToCheck"])
                else:
                    self.assertNotIn("searchedProduct",record)

    def test_different_sources_have_different_scope(self):
        with patch.object(assistant,"run_trade_record",return_value=RUN):
            for id,direction in (("licence-import","进口方向"),("licence-export","出口方向"),("tariff-notices","公告标题"),("licence-notices","许可证局"),
                                 ("tariff","候选商品编码"),("industry","生产业务"),("foreign","投资性质"),("national","淘汰")):
                with self.subTest(id=id):
                    self.assertIn(direction,assistant.explain("x",{**ROW,"sourceId":id})["guidance"])
            listed=assistant.explain("x",{**ROW,"sourceId":"tariff","detail":"税则表列最惠国税率 5%，普通税率 20%。"})
            self.assertIn("最惠国税率 5%、普通税率 20%",listed["guidance"])

    def test_unknown_or_unbound_input_fails_before_model(self):
        with patch.object(assistant,"run_trade_record") as run:
            for info in (None,{**ROW,"ref":"customer input"},{**ROW,"sourceId":"other"},{**ROW,"url":"https://example.com/t"}):
                with self.assertRaises(ValueError):assistant.explain("x",info)
            run.assert_not_called()

    def test_notices_send_only_short_selected_evidence(self):
        note={**ROW,'sourceId':'tariff-notices','title':'公开标题'+'甲'*2900,'detail':'列表'+'乙'*3000}
        public={'ref':note['ref'],'url':note['url'],'status':'verified','versionId':'published',
                'excerpt':'公开正文'+'甲'*400,'documentNo':'税委会公告2026年第5号',
                'effectiveOn':'2026-05-01','effectiveQuote':'自2026年5月1日至2028年4月30日',
                'raw':'其余正文不得外发','lastError':'内部失败原因','order':'某买家进货价'}
        with patch.object(assistant,'run_trade_record',return_value=RUN) as run:
            result=assistant.explain('test',{**note,'noticeEvidence':public})
            record=run.call_args.args[1]
            self.assertLess(len(json.dumps(record,ensure_ascii=False)),1300)
            self.assertIn('正文已核对',record['freshness'])
            self.assertIn('2028年4月30日',record['detail'])
            self.assertIn(public['documentNo'],record['detail'])
            self.assertIn('本票逐项核对',result['guidance'])
            for private in ('其余正文不得外发','内部失败原因','某买家进货价'):
                self.assertNotIn(private,str(record))
            assistant.explain('test',{**note,'noticeEvidence':{**public,'status':'failed','effectiveQuote':None,'documentNo':None}})
            record=run.call_args.args[1]
            self.assertIn('此前',record['scope'])
            self.assertNotIn('正文已核对',record['freshness'])
            self.assertNotIn('2026-05-01',record['detail'])
            self.assertNotIn('文号',record['detail'])
            for overrides in ({'ref':'2'*32},{'url':'https://gss.mof.gov.cn/another.htm'}):
                assistant.explain('test',{**note,'noticeEvidence':{**public,**overrides}})
                self.assertEqual(run.call_args.args[1]['scope'],assistant.SCOPE['tariff-notices'])
                self.assertNotIn('公开正文',run.call_args.args[1]['detail'])
            run.return_value={**RUN,'guidance':'实际申报时间是否落在公告起始时点之后？'}
            corrected=assistant.explain('test',{**note,'noticeEvidence':public})
            self.assertIn('起始时点或其后',corrected['guidance'])

    def test_unavailable_key_or_incorrect_tool_is_not_a_success(self):
        with self.assertRaises(harness_runtime.HarnessUnavailable):assistant.explain("",ROW)
        incorrect={**RUN,"toolNames":["get_trade_record"],"usedTools":[]}
        with patch("harness_runtime.subprocess.run",return_value=SimpleNamespace(returncode=0,stdout=json.dumps(incorrect))), \
             patch("pathlib.Path.is_file",return_value=True),self.assertRaises(harness_runtime.HarnessUnavailable):
            assistant.explain("test",ROW)
