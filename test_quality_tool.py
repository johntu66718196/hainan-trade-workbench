import hashlib
import json
import os
import subprocess
import unittest
from unittest.mock import patch

import harness_runtime
import quality_registry
import quality_tool


EDITION = hashlib.sha256(b"quality tool fixture").hexdigest()
SOURCE = dict(title="示例产品质量监督抽查结果", url=quality_registry.INDEX+"202603/t20260326_4000000.html",
              sha256="a"*64, publishedAt="2026-03-26", checkedAt="2026-12-05T03:25:00+08:00")
PRODUCER = "海南例证制造有限公司"
SAMPLED = "海南例证经销有限公司"
PRODUCT = "示例金属支架"
NAMES = ["序号", "产品名称(标称)", "被检主体", "生产企业(标称)", "规格型号", "生产日期/批号(标称)"]


def example(outcome="nonconforming"):
    labels = list(NAMES)
    cells = ["3", PRODUCT, SAMPLED, PRODUCER, "T6", "2026.02.01"]
    caption = {"nonconforming":"示例产品质量监督抽查不合格产品", "conforming":"示例产品质量监督抽查所检项目符合相关标准的产品",
               "not_stated":"示例产品名单"}[outcome]
    if outcome == "nonconforming":
        labels.append("不合格项目")
        cells.append("示例尺寸偏差")
    return quality_registry.derive_record(labels, cells, caption, SOURCE)


def selected(*items):
    return dict(status="matched", scope=quality_registry.SCOPE, records=list(items), activeDigest=EDITION)


class QualityNativeToolTest(unittest.TestCase):
    def test_producer_annotation_keeps_the_legal_names_parentheses_and_original_quote(self):
        template=example("conforming")
        try:harness_runtime._runtime()
        except harness_runtime.HarnessUnavailable:self.skipTest("未安装正式运行组件")
        for legal, suffix, role in (
            ("示例车辆制造（海南）有限公司", "（ 标称生产企业 ）", "标称生产企业"),
            ("示例新材（海南）有限公司(海口生产)", "（ 标签标注 ）", "产品标签标注的生产企业"),
            ("示例工业厂(普通合伙)", "", "标称生产企业"),
        ):
            with self.subTest(company=legal):
                cells=list(template["cells"])
                cells[2]=SAMPLED+"(标签标注)"
                cells[3]=legal+suffix
                row=quality_registry.derive_record(template["header"],cells,template["tableCaption"],SOURCE)
                record=quality_tool.run_quality_tool(selected(row),EDITION)["records"][0]
                self.assertEqual((record["producer"],record["producerAttribution"],record["producerSourceText"]),
                                 (legal,role,cells[3]))
                self.assertEqual(record["sampledEntity"],cells[2])
                self.assertIn(cells[3],record["quote"])

    def test_native_executor_rederives_result_even_if_invoked_without_python_validation(self):
        try:home,node=harness_runtime._runtime()
        except harness_runtime.HarnessUnavailable:self.skipTest("未安装正式运行组件")
        def native(row, claimed):
            packet=selected(dict(row,result=claimed));packet["edition"]=packet.pop("activeDigest")
            env={k:os.environ[k] for k in ("SYSTEMROOT","WINDIR","TEMP","TMP","SYSTEMDRIVE","LANG") if k in os.environ}
            env["HAINAN_HARNESS_HOME"]=str(home)
            script=harness_runtime.SCRIPTS/"quality-tool.mjs"
            result=subprocess.run([node,str(script)],cwd=script.parent,env=env,input=json.dumps(packet),
                                  encoding="utf8",capture_output=True,timeout=5,
                                  creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            return json.loads(result.stdout)["records"][0]["result"] if result.returncode==0 else None
        for original in quality_tool.RESULTS:
            for claim in quality_tool.RESULTS:
                with self.subTest(original=original,claim=claim):
                    self.assertEqual(native(example(original),claim),claim if original==claim else None)
        uncertain=[example("conforming") for _ in range(5)]
        uncertain[0]["tableCaption"]="未作检验；"+uncertain[0]["tableCaption"]
        uncertain[1]["tableCaption"]="未经检验；"+uncertain[1]["tableCaption"]
        for row,label,value in [(uncertain[2],"未检项目","尺寸"),(uncertain[3],"检验结论","不合格"),(uncertain[4],"不合格项目","尺寸")]:
            row["header"].append(label);row["cells"].append(value)
        uncertain[4]["failedItems"]="尺寸"
        for row in uncertain:
            self.assertIsNone(native(row,"conforming"))
            self.assertEqual(native(row,"not_stated"),"not_stated")

    def test_same_row_actual_tool_runs_for_three_distinct_conclusions(self):
        try:harness_runtime._runtime()
        except harness_runtime.HarnessUnavailable:self.skipTest("未安装正式运行组件")
        for state in quality_tool.RESULTS:
            out = quality_tool.run_quality_tool(selected(example(state)), EDITION)
            self.assertEqual((out["mode"], out["modelCalls"], out["usedTools"]), ("tool-only",0,["read_quality_inspection"]))
            record = out["records"][0]
            self.assertEqual((record["producer"],record["sampledEntity"],record["result"]),(PRODUCER,SAMPLED,state))
            self.assertEqual(record["quote"]," ｜ ".join(example(state)["cells"]))

    def test_reject_forged_attribution_outcome_certificate_and_stale_revision_before_spawn(self):
        for key,value in (("producer",SAMPLED),("sampledEntity",PRODUCER),("result","conforming"),("rowNumber",4),
                          ("product","其他产品"),("failedItems","其他指标")):
            row = example()
            row[key] = value
            with self.subTest(key=key), patch("registry_tool.subprocess.run") as run, self.assertRaises(ValueError):
                quality_tool.run_quality_tool(selected(row), EDITION)
            run.assert_not_called()
        queries = [dict(selected(example()),status="review_original"), dict(selected(example()),activeDigest="f"*64)]
        foreign = example(); foreign["source"]=dict(SOURCE,url="https://outside.invalid/")
        for query in [*queries,selected(foreign)]:
            with self.assertRaises(ValueError):quality_tool.run_quality_tool(query, EDITION)


if __name__=="__main__":unittest.main()
