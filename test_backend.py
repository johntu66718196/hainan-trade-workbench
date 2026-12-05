import json
import os
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
import unittest
from urllib import error, request
from unittest.mock import patch

import research
import server
from policy_store import EvidenceStore


class WorkbenchBackendTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store=EvidenceStore(self.temp.name)

    def test_policy_history_rollback_and_deduplication(self):
        url="https://cws.mofcom.gov.cn/policy-test"
        old=self.store.observe(url,"公开测试公告",b"one","模拟")
        version=self.store.catalog()["version"]
        self.assertEqual(old,self.store.observe(url,"公开测试公告",b"one","模拟"))
        new=self.store.observe(url,"公开测试公告",b"two","模拟")
        self.assertNotEqual(version,self.store.catalog()["version"])
        self.store.restore(old)
        self.store.observe(url,"公开测试公告",b"two","模拟")
        self.assertEqual(version,self.store.catalog()["version"])
        self.assertEqual(self.store.archived(old)["body"],b"one")
        self.store.resume(new)
        self.assertNotEqual(version,self.store.catalog()["version"])
        self.assertEqual(len(self.store.catalog()["updates"]),2)

    def test_admin_login_limits_are_atomic_and_persistent(self):
        result=[]
        def run():result.append(EvidenceStore(self.temp.name).admit("login","127.0.0.1",3600,3,30))
        threads=[threading.Thread(target=run) for _ in range(8)]
        for thread in threads:thread.start()
        for thread in threads:thread.join()
        self.assertEqual(sum(result),3)
        self.assertFalse(self.store.admit("login","127.0.0.1",3600,3,30))

    def test_inquiry_only_uses_supplied_evidence(self):
        fields=research.public_input({"product":"机械密封件","bom":"PRIVATE_DATA"})
        self.assertNotIn("bom",fields)
        hits=[{"url":"https://credit.customs.gov.cn/example","title":"例","content":"单证应列明具体品名、规格和用途。" * 14},
              {"url":"https://unofficial.example/page","title":"例","content":"报价3元" * 24}]
        outputs=[{"queries":["密封件"],"questions":["主要用途？"]},{"findings":[
            {"source":1,"claim":"请核对成品规格和用途","quote":"具体品名、规格和用途"},
            {"source":1,"claim":"已核实单价3元","quote":"每件3元"}]}]
        with patch.object(research,"ask_json",side_effect=outputs),patch.object(research,"search",return_value=hits),patch.object(research,"fetch",return_value=hits[0]["content"]):
            result=research.investigate("fixture",fields,self.store.catalog())
        self.assertEqual(result["mode"],"live")
        self.assertEqual([s["url"] for s in result["sources"] if s["level"]=="本次读取官方正文"],
                         ["https://credit.customs.gov.cn/example"])
        self.assertNotIn("单价3元",result["answer"])
        self.assertNotIn("PRIVATE_DATA",json.dumps(result))

    def test_company_scope_missing_bodies_and_named_evidence(self):
        name="海南样本测试有限公司"
        fields=research.public_input({"subject":"company","company":name,"question":"产业项目有哪些？","product":"私有产品","materials":["私有报价"]})
        self.assertEqual(set(fields),{"subject","company","question"})
        offline=research.investigate("",fields,self.store.catalog())
        self.assertEqual((offline["mode"],offline["sources"],offline["checkedAt"]),("offline",[],None))
        hit={"title":"公开项目","url":"https://www.hainan.gov.cn/example","content":""}
        with patch.object(research,"ask_json",return_value={"queries":["查项目"]}),patch.object(research,"search",return_value=[hit]),patch.object(research,"fetch",return_value=""):
            partial=research.investigate("test",fields,self.store.catalog())
        self.assertEqual(partial["mode"],"partial");self.assertEqual(partial["trace"]["citations"],0)
        self.assertTrue(all(name in q for q in partial["trace"]["queries"]))
        self.assertEqual(partial["sources"][0]["level"],"仅检索线索")
        quote=name+"参与本轮产业项目公示。"
        other="海南另一家有限公司已取得备案。"
        hit["content"]=(quote+other)*5
        rows=[{"source":1,"claim":"该企业享受全部免税","quote":quote},{"source":1,"claim":"已备案","quote":other}]
        with patch.object(research,"ask_json",side_effect=[{},{"findings":rows}]),patch.object(research,"search",return_value=[hit]),patch.object(research,"fetch",return_value=hit["content"]):
            live=research.investigate("test",fields,self.store.catalog())
        self.assertEqual(live["trace"]["citations"],1);self.assertIn(quote,live["answer"])
        self.assertNotIn("享受全部免税",live["answer"]);self.assertNotIn(other,live["answer"])

    def test_source_failure_and_agency_scope(self):
        from policy_store import official
        for good in ("https://www.customs.gov.sg/path","https://tax.gov.ae/en","https://dofcom.hainan.gov.cn/"):
            self.assertTrue(official(good))
        self.assertFalse(official("https://www.gov.cn.example.com/"))
        url="https://cws.mofcom.gov.cn/policy-test"
        ident=self.store.observe(url,"课件用例",b"one","模拟")
        self.store.failure(url,"本次失败")
        catalog=self.store.catalog()
        self.assertTrue(any(x["url"]==url and x["outcome"]=="本次失败" for x in catalog["checks"]))
        self.assertEqual(self.store.archived(ident)["body"],b"one")
        found=research.matched_sources("齿轮泵",catalog["sources"])
        self.assertTrue(any("工业泵" in s["title"] for s in found))

    def http(self, **settings):
        env={"APP_DATA_DIR": self.temp.name,"DEEPSEEK_API_KEY":"fixture","ACCESS_CODE":"team-test",
             "HOST":"127.0.0.1","TRUST_PROXY":"0","PUBLIC_AI_TRIAL":"0","POLICY_REFRESH_HOURS":"0","COOKIE_SECURE":"0",**settings}
        env_patch=patch.dict(os.environ,env)
        env_patch.start()
        self.addCleanup(env_patch.stop)
        service=server.Service()
        httpd=server.ThreadingHTTPServer(("127.0.0.1",0),server.Handler)
        self.http_address=httpd.server_address
        httpd.app=service
        thread=threading.Thread(target=httpd.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        base="http://127.0.0.1:%d/"%httpd.server_port
        def call(path,payload=None,headers=None):
            req=request.Request(base+path,data=json.dumps(payload).encode() if payload is not None else None,
                                headers={"Content-Type":"application/json",**(headers or {})})
            try:
                with request.urlopen(req,timeout=10) as resp:
                    return resp.status,dict(resp.headers),resp.read()
            except error.HTTPError as exc:return exc.code,dict(exc.headers),exc.read()
        return service,call

    def test_model_tasks_share_one_limit_but_receipts_and_local_reports_are_free(self):
        service,call=self.http(AI_TASKS_PER_5MIN="1",AI_TASKS_PER_DAY="5")
        with patch.object(server.evolution_service,"preview",return_value={"ok":True}), \
             patch.object(server.coach_service,"public_event",return_value={}), \
             patch.object(server.coach_service,"guide") as coaching, \
             patch.object(server.hainan_agent,"turn",return_value={"ok": True}):
            self.assertEqual(call("api/evolution/review",{})[0],200)
            status,_,body=call("api/coach",{})
            self.assertEqual(status,429)
            self.assertIn("额度",json.loads(body)["error"])
            coaching.assert_not_called()
            self.assertEqual(call("api/assistant/turn",{"kind":"local","scene":"journey"})[0],200)
            self.assertEqual(call("api/status")[0],200)
        service.code=""
        for header in ({"Host":"demo.example"}, {"X-Forwarded-For":"127.0.0.1"}):
            self.assertFalse(json.loads(call("api/status",headers=header)[2])["authorized"])

    def test_local_policy_answer_survives_exhausted_model_budget(self):
        _, call = self.http(AI_TASKS_PER_5MIN="0")
        packet = {"kind":"resolve", "scene":"journey", "question":"请查政策原文"}
        with patch.object(server.policy_rag_assistant, "active", return_value=True), \
             patch.object(server.hainan_agent, "turn") as turn:
            for mode in ("local-extract", "business-tools", "model"):
                turn.return_value = {"ok":True, "answer":"示例", "evidenceMode":mode}
                status, _, body = call("api/assistant/turn", packet)
                self.assertEqual(turn.call_args.args[0], "")
                self.assertEqual(status, 429 if mode == "model" else 200)
                self.assertIn("本站" if status == 429 else "示例", str(json.loads(body)))

    def test_provider_calls_share_one_meter_through_threads_and_workers(self):
        import subprocess,sys
        import model_budget
        key=model_budget.for_request("unit",self.store.path,"example",(20,100,20,2))
        with ThreadPoolExecutor(max_workers=5) as pool:
            def count(_):
                try:
                    model_budget.charge(key)
                    return 1
                except model_budget.QuotaReached:
                    return 0
            self.assertEqual(sum(pool.map(count,range(10))),2)
        other=model_budget.for_request("unit",self.store.path,"another",(20,100,20,2))
        result=subprocess.run([sys.executable,"-B",model_budget.__file__],
            env={**os.environ,**other.child_environment()},capture_output=True,timeout=5)
        self.assertEqual(result.returncode,47)

    def test_classic_bookmark_redirects_once_to_current_home(self):
        self.http()
        from http.client import HTTPConnection
        from urllib.parse import urljoin
        conn=HTTPConnection(*self.http_address,timeout=5)
        self.addCleanup(conn.close)
        conn.request("GET","/legacy.html?old=1")
        result=conn.getresponse()
        self.assertEqual(result.status,302)
        target=result.getheader("Location")
        self.assertEqual(urljoin("https://example.org/hainan-trade/legacy.html",target),"https://example.org/hainan-trade/#home")
        result.read()
        conn.request("GET","/")
        home=conn.getresponse()
        self.assertEqual(home.status,200)
        html=home.read().decode()
        self.assertIn(f'data-release="{server.VERSION}"',html)
        self.assertNotIn('href="legacy.html"',html)

    def test_static_files_revalidate_and_a_missing_page_reads_as_a_page(self):
        self.http()
        from http.client import HTTPConnection
        conn=HTTPConnection(*self.http_address,timeout=5)
        self.addCleanup(conn.close)
        def get(path,headers=None):
            conn.request("GET",path,headers=headers or {})
            result=conn.getresponse()
            return result,result.read()
        page,body=get("/routes.html")
        self.assertEqual((page.status,page.getheader("Content-Type"),body),(200,"text/html; charset=utf-8",(server.HERE/"routes.html").read_bytes()))
        self.assertEqual(get("/route-calc.js")[0].status,200)
        first,body=get(f"/voyage-insight.js?v={server.VERSION}")
        tag=first.getheader("ETag")
        self.assertEqual((first.status,body),(200,(server.HERE/"voyage-insight.js").read_bytes()))
        self.assertRegex(tag,r'^"[0-9a-f]{32}"$')
        self.assertEqual(first.getheader("Cache-Control"),"no-cache")
        again,body=get(f"/voyage-insight.js?v={server.VERSION}",{"If-None-Match":'"stale", '+tag})
        self.assertEqual((again.status,body,again.getheader("ETag")),(304,b"",tag))
        self.assertEqual(get("/voyage-insight.js",{"If-None-Match":'"stale"'})[0].status,200)
        # A proxy that compresses the file marks the tag as weak; it is still the same file.
        for sent in ('W/'+tag,'*'):
            with self.subTest(sent=sent):self.assertEqual(get("/voyage-insight.js",{"If-None-Match":sent})[0].status,304)
        icon,_=get("/favicon.svg")
        self.assertEqual((icon.status,icon.getheader("Content-Type")),(200,"image/svg+xml"))
        page,html=get("/reports/old-page",{"Accept":"text/html,application/xhtml+xml"})
        self.assertEqual((page.status,page.getheader("Content-Type")),(404,"text/html; charset=utf-8"))
        self.assertIn('<a href="../">回到海南税贸首页</a>',html.decode())
        self.assertIn('<title>没有找到这个页面 · 海南税贸</title>',html.decode())
        for path,headers in (("/api/none",{"Accept":"text/html"}),("/none.js",{}),("/server.py",{"Accept":"*/*"})):
            with self.subTest(path=path):
                result,raw=get(path,headers)
                self.assertEqual((result.status,json.loads(raw)),(404,{"ok":False,"error":"没有这项资源"}))

    def test_http_permissions_status_and_degraded_mode(self):
        svc,call=self.http()
        missing,headers,_=call("server.py")
        self.assertEqual(missing,404)
        self.assertEqual(headers["X-Hainan-Workbench-Version"],server.VERSION)
        archived=self.store.observe("https://cws.mofcom.gov.cn/json-test","历史资料",b'{"test":true}',"测试")
        code,headers,body=call("api/policies/evidence/"+str(archived))
        self.assertEqual((code,headers["X-Hainan-Workbench-Version"],json.loads(body)),(200,server.VERSION,{"test":True}))
        for resource in ("desk.html", "company.js", "voyage.js", "voyage-data.js", "film.js", "scene-motion.js", "film.css",
                         "spatial.css", "port.webp", "shore.webp", "city.webp", "arcade.webp",
                         "ascent.webp", "earth.webp", "cargo.webp", "launch.webp", "cargo-motion.js", "launch-motion.js", "voyage-report.js", "voyage-routes.js"):
            with self.subTest(resource=resource):
                status, headers, body = call(resource)
                self.assertEqual(status, 200)
                self.assertEqual(body, (server.HERE/resource).read_bytes())
                if resource.endswith(".webp"):
                    self.assertEqual(headers["Content-Type"], "image/webp")
        self.assertEqual(call("api/policies/refresh",{})[0],401)
        self.assertEqual(call("api/inquire",{"product":"测试产品"},{"Origin":"https://other.example"})[0],403)
        expected={"version":server.VERSION,"authRequired":False,"authorized":False,"hasKey":True,"aiAccess":"public_metered",
                  "publicTrial":False,"trialLimit":None,"trialDaily":None}
        status=json.loads(call("api/status")[2])
        self.assertEqual({key:status[key] for key in expected},expected)
        with patch.object(research,"investigate",side_effect=research.ResearchUnavailable("DeepSeek 联网检索暂时不可用，请稍后重试。")):
            code,_,raw=call("api/inquire",{"product":"样本产品"})
            self.assertEqual(code,503)
            self.assertEqual(json.loads(raw),{"ok":False,"error":"DeepSeek 联网检索暂时不可用，请稍后重试。"})
        svc.key=""
        self.assertFalse(json.loads(call("api/status")[2])["hasKey"])
        self.assertEqual(json.loads(call("api/inquire",{"product":"样本产品"})[2])["mode"],"offline")
        self.assertEqual(json.loads(call("api/inquire",{"subject":"company","company":"测试有限公司"})[2])["mode"],"offline")
        code,_,raw=call("api/lookup",{"type":"product","q":"样本产品"})
        self.assertEqual(code,503);self.assertFalse(json.loads(raw)["started"])

    def test_order_guidance_summary_for_an_already_open_old_page(self):
        _,call=self.http()
        rows=[{"path":"checks.enterprise","label":"企业项目","value":"unknown","guidance":{"headline":"椰子汁可优先比对制造业第47项"}},
              {"path":"measures.quota","label":"关税配额","value":"unknown","guidance":{"headline":"已查的候选号列未列入年度配额表"}},
              {"path":"measures.remedy","label":"贸易救济","scopeEvidence":{"scopeMatch":False},
               "guidance":{"kind":"public_hit","headline":"查到相关公告，先核原产地"}}]
        result={"ok":True,"summary":"请对照本票原始资料。","mode":"live","assessments":rows}
        with patch.object(server.draft_service,"draft",return_value=result):
            payload={"product":"椰子汁"}
            legacy=json.loads(call("api/draft",payload)[2])
            _,headers,raw=call("api/draft",payload,{"X-Hainan-Draft-View":"guidance-v1"})
            current=json.loads(raw)
            self.assertEqual(headers["X-Hainan-Workbench-Version"],server.VERSION)
        self.assertEqual(current,result)
        self.assertEqual(legacy["assessments"],rows)
        summary=legacy["summary"]
        self.assertIn("V1.4",summary.split("。")[0])
        for phrase in ("V1.4 或 V1.5","原标签页刷新","打开同一笔测算","自动回查","更新这笔分析","第47项","候选号列","先核原产地",result["summary"]):
            self.assertIn(phrase,summary)
        self.assertNotIn("暂停按零关税报价",summary)

    def test_legacy_draft_summary_prioritizes_exact_measure_hits_and_offline_limits(self):
        _,call=self.http()
        row={"path":"measures.remedy","label":"贸易救济","value":"unknown","suggestedValue":"clear",
             "scopeEvidence":{"scopeMatch":True,"goods":"油菜籽"},
             "guidance":{"kind":"public_hit","headline":"公告适用范围与本批自述冲突"}}
        result={"ok":True,"summary":"原整单说明。","assessments":[row]}
        offline={"ok":True,"summary":"没有本次取证。","notice":"官网查询未完成。","mode":"offline"}
        with patch.object(server.draft_service,"draft",side_effect=[result,offline]):
            hit=json.loads(call("api/draft",{"product":"菜籽油"})[2])
            gap=json.loads(call("api/draft",{"product":"未知产品"})[2])
        self.assertEqual(hit["assessments"],[row])
        self.assertIn("油菜籽",hit["summary"])
        self.assertIn("暂停按零关税报价",hit["summary"])
        self.assertLess(hit["summary"].index("暂停按零关税报价"),hit["summary"].index("原整单说明"))
        self.assertIn("官网查询未完成",gap["summary"])
        self.assertIn("没有本次取证",gap["summary"])

    def test_no_code_admin_only_on_private_loopback(self):
        from types import SimpleNamespace
        for settings,permitted in (({},True),({"TRUST_PROXY":"1"},False),({"PUBLIC_AI_TRIAL":"1"},False),({"HOST":"0.0.0.0"},False)):
            with self.subTest(settings=settings):
                svc,call=self.http(**settings)
                svc.code=""
                self.assertEqual(json.loads(call("api/status")[2])["authorized"],permitted)
                with patch.object(svc,"sync",return_value=True) as refresh:
                    self.assertEqual(call("api/policies/refresh",{})[0],202 if permitted else 401)
                    self.assertEqual(refresh.call_count,1 if permitted else 0)
                with patch.object(research,"investigate",return_value={"ok":True}):
                    self.assertEqual(call("api/inquire",{"product":"测试产品"})[0],200)
                remote=SimpleNamespace(app=svc,client_address=("203.0.113.9",3000))
                self.assertFalse(server.Handler.authorized(remote))

    def test_saturated_old_counters_do_not_limit_any_queries(self):
        svc,call=self.http()
        for scope in ("team","trial","local-report","refresh"):
            svc.store.admit(scope,"all" if scope=="refresh" else "127.0.0.1",3600 if scope in ("trial","refresh") else 60,1,1)
        with svc.store.db() as db:db.execute("UPDATE quota SET n=999999")
        self.assertFalse(svc.store.admit("trial","127.0.0.1",3600,3,30))
        code,response,_=call("api/session",{"code":"team-test"})
        self.assertEqual(code,200)
        self.assertIn("HttpOnly",response["Set-Cookie"])
        admin={"Cookie":response["Set-Cookie"].split(";")[0]}
        self.assertTrue(json.loads(call("api/status",headers=admin)[2])["authorized"])
        with patch.object(research,"investigate",return_value={"ok":True}), \
             patch("company_tool.lookup",return_value={"ok":True}) as company_inquiry, \
             patch.object(server.legacy,"lookup_company",return_value={}) as company, \
             patch.object(server.legacy,"lookup_product",return_value={}) as product, \
             patch.object(svc.store,"admit",side_effect=AssertionError("public and admin queries must not touch counters")):
            paths=[("api/inquire",{"product":"样本产品"}),("api/inquire",{"subject":"company","company":"样本有限公司"}),
                   ("api/lookup",{"type":"company","q":"样本有限公司","private":"secret"}),("api/lookup",{"type":"product","q":"齿轮泵"})]
            for i in range(10):
                for endpoint,payload in paths:self.assertEqual(call(endpoint,payload,admin if i%2 else {})[0],200)
            company_inquiry.assert_called_with("fixture","样本有限公司")
            company.assert_called_with("fixture","样本有限公司")
            product.assert_called_with("fixture","齿轮泵")
            with patch.object(server.legacy,"lookup_report",side_effect=AssertionError("private order must stay local")):
                body={"type":"report","sales":"130","materials":[{"name":"私有报价","amount":100}]}
                for i in range(12):
                    code,_,raw=call("api/lookup",body)
                    self.assertEqual(code,200)
                report=json.loads(raw)["data"]
                self.assertEqual(report["mode"],"local");self.assertIn("30.00%",report["report"]);self.assertNotIn("私有报价",report["report"])
                body["materials"].append({"name":"缺金额"})
                self.assertIn("暂不能核算比例",json.loads(call("api/lookup",body)[2])["data"]["report"])

    def test_six_queries_run_concurrently(self):
        _,call=self.http()
        barrier=threading.Barrier(6)
        def active(*args):
            barrier.wait(timeout=6)
            return {"ok":True}
        paths=[("api/inquire",{"product":"样本产品"}),("api/inquire",{"subject":"company","company":"测试有限公司"}),
               ("api/lookup",{"type":"product","q":"样本产品"})]*2
        with patch.object(research,"investigate",side_effect=active), patch("company_tool.lookup",side_effect=active), patch.object(server.legacy,"lookup_product",side_effect=active):
            with ThreadPoolExecutor(max_workers=6) as pool:
                responses=list(pool.map(lambda pair:call(*pair)[0],paths))
        self.assertEqual(responses,[200]*6)

    def test_admin_refresh_has_only_a_single_flight_guard(self):
        svc,call=self.http()
        code,headers,_=call("api/session",{"code":"team-test"})
        self.assertEqual(code,200)
        admin={"Cookie":headers["Set-Cookie"].split(";")[0]}
        started=threading.Event();finish=threading.Event()
        def refresh(search):
            self.assertTrue(callable(search))
            started.set()
            finish.wait(timeout=5)
        with patch.object(svc.store,"refresh",side_effect=refresh) as worker,patch.object(svc.store,"admit",side_effect=AssertionError("refresh has no quota")):
            try:
                self.assertEqual(call("api/policies/refresh",{})[0],401)
                self.assertTrue(json.loads(call("api/policies/refresh",{},admin)[2])["started"])
                self.assertTrue(started.wait(2))
                self.assertFalse(json.loads(call("api/policies/refresh",{},admin)[2])["started"])
                self.assertEqual(worker.call_count,1)
            finally:finish.set()
            def wait_for_completion():
                acquired=svc.refresh_lock.acquire(timeout=3)
                self.assertTrue(acquired)
                svc.refresh_lock.release()
            wait_for_completion()
            for i in range(5):
                self.assertTrue(json.loads(call("api/policies/refresh",{},admin)[2])["started"])
                wait_for_completion()
            self.assertEqual(worker.call_count,6)
        # The administrator login still resists repeated guessing.
        for i in range(11):self.assertEqual(call("api/session",{"code":"wrong"})[0],401)
        self.assertEqual(call("api/session",{"code":"wrong"})[0],429)


if __name__=="__main__":
    unittest.main()
