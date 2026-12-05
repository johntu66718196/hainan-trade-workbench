"""The registry plugin is bound to server-selected public rows and never requires a model key."""
import hashlib
import subprocess
import unittest
from unittest.mock import patch

import harness_runtime
import medical_registry
import registry_tool

EDITION=hashlib.sha256(b"controlled-test-edition").hexdigest()
SOURCE={"url":medical_registry.INDEX+"202611/t20261111_4176725.html",
        "title":"批准注册产品的公告","publishedAt":"2026-11-11",
        "checkedAt":"2026-12-05T03:00:00+08:00","sha256":"1"*64}
COMPANY="海南示例医疗器械有限公司"
PRODUCT="示例矫形器"
CERT="琼械注准20262190089"


def event():
    return {"event":"registered","role":"注册人","company":COMPANY,"product":PRODUCT,"certificate":CERT,
            "source":dict(SOURCE),"rowNumber":2,"header":["序号","产品名称","注册证编号","注册人名称"],
            "cells":["2",PRODUCT,CERT,COMPANY]}


def match(row):
    return {"status":"registration_published","records":[row],"scope":medical_registry.COVERAGE,"activeDigest":EDITION}


class ToolOnlyRegistryTest(unittest.TestCase):
    def test_cancellation_references_same_product_and_number_within_multi_product_notice(self):
        other="琼械注准20262190099"
        excerpt=f"现注销{COMPANY}以下2个产品的医疗器械注册证：{PRODUCT}，注册证编号：{CERT}；其他产品，注册证编号：{other}。"
        row={**event(), "event":"cancelled", "role":"注销公告列名企业", "excerpt":excerpt,
             "source":{**SOURCE,"title":"关于注销两个产品注册证书的公告"}}
        result={**match(row),"status":"cancellation_published"}
        with patch("registry_tool.subprocess.run") as spawn, self.assertRaises(ValueError):
            registry_tool.run_registry_tool({**result,"records":[{**row,"certificate":other}]},EDITION)
        spawn.assert_not_called()
        try:harness_runtime._runtime()
        except harness_runtime.HarnessUnavailable:self.skipTest("官方 DSH 运行目录未安装")
        run=registry_tool.run_registry_tool(result,EDITION)
        self.assertEqual(run["records"][0]["quote"],excerpt)
        self.assertEqual(run["status"],"cancellation_published")

    def test_explicit_conflict_is_never_promoted_by_tool(self):
        result={**match(event()),"conflictingRecords":[{"scope":"other legal entity"}]}
        with self.assertRaises(ValueError):registry_tool.run_registry_tool(result,EDITION)
        no_edition=match(event());del no_edition["activeDigest"]
        with self.assertRaises(ValueError):registry_tool.run_registry_tool(no_edition,EDITION)

    def test_rejects_input_before_spawning_node(self):
        for mutate in (lambda r:r.update(certificate="not-cert"),lambda r:r["source"].update(url="https://outside.invalid"),
                       lambda r:r["cells"].__setitem__(1,"无关产品"),lambda r:r.update(rowNumber=5),
                       lambda r:r["source"].update(checkedAt="today")):
            record=event();mutate(record)
            with patch("registry_tool.subprocess.run") as spawn,self.assertRaises(ValueError):
                registry_tool.run_registry_tool(match(record),EDITION)
            spawn.assert_not_called()
        with self.assertRaises(ValueError):registry_tool.run_registry_tool(match(event()),"2"*64)

    def test_response_must_match_edition_and_rows(self):
        forged=subprocess.CompletedProcess([],0,'{"ok":true,"mode":"tool-only"}','')
        with patch("registry_tool.harness_runtime._runtime",return_value=(harness_runtime._home(),"node")), \
             patch("registry_tool.subprocess.run",return_value=forged) as spawn, self.assertRaises(harness_runtime.HarnessUnavailable):
            registry_tool.run_registry_tool(match(event()),EDITION)
        passed=spawn.call_args.kwargs
        self.assertNotIn("DEEPSEEK_API_KEY",passed["env"])
        self.assertTrue(all("PROXY" not in k for k in passed["env"]))
        self.assertLessEqual(passed["timeout"],8)

    def test_actual_cordis_native_execution_when_installed(self):
        try:harness_runtime._runtime()
        except harness_runtime.HarnessUnavailable:self.skipTest("官方 DSH 运行目录未安装")
        out=registry_tool.run_registry_tool(match(event()),EDITION)
        self.assertEqual(out["records"][0]["certificate"],CERT)
        self.assertIn(COMPANY,out["records"][0]["quote"])
        self.assertEqual(out["usedTools"],["read_registry_notice"])
        self.assertEqual(out["modelCalls"],0)
        self.assertEqual(out["mode"],"tool-only")
        self.assertEqual(out["runId"],out["callId"])
        self.assertEqual(out["edition"],EDITION)
        self.assertNotIn("guidance",out);self.assertNotIn("receipt",out)
        self.assertEqual(out["records"][0]["source"],SOURCE)


if __name__=="__main__":unittest.main()
