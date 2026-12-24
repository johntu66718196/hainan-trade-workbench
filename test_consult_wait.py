"""Offline handler, queue and provider boundary checks. No live sockets, keys or databases."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import subprocess
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import hainan_agent as agent
import harness_runtime as runtime
import model_budget
import research
import server

QUESTION = "海南加工增值免关税要满足哪些条件？"
DISPATCH = runtime.dispatch_turn
PACKET = {"scene":"journey","kind":"resolve","question":QUESTION}
SESSION, TURN = str(uuid4()), str(uuid4())
OK = {"ok":True, "action":"public", "answer":"模拟公开答复"}
LOCAL = {"action":"public","topic":"归档法规","answer":"模拟摘录","source":"法规原文库 · 原文摘录",
         "links":[],"evidenceMode":"local-extract"}


class PublicWaitTest(unittest.TestCase):
    def setUp(self):
        self.store = SimpleNamespace(path="unused.db", admit=Mock(return_value=True), catalog=Mock(return_value={}))
        self.app = SimpleNamespace(key="fixture-key", store=self.store, local=False, model_limits=(1,1,1,1),
                                   public_turns=server.PublicTurns())
        self.enterContext(patch.dict(os.environ, {"HAINAN_RAG_PUBLISHED":"0", "HAINAN_POLICY_RAG":"0"}))
        self.enterContext(patch.object(runtime,"_runtime",return_value=(Path("."),"fixture-node")))
        self.quota = self.enterContext(patch.object(model_budget,"admit",return_value=True))
        self.proc = self.enterContext(patch.object(runtime.subprocess,"run",side_effect=AssertionError("no subprocess")))
        self.web = self.enterContext(patch.object(research.request,"urlopen",side_effect=AssertionError("no network")))
        self.dispatch = self.enterContext(patch.object(runtime,"dispatch_turn",
                                         side_effect=lambda *_:{"mode":"tool-only","modelCalls":0}))

    def call(self, packet=PACKET, session=SESSION, turn=TURN, ip="127.0.0.1", *, disconnect=None):
        body = json.dumps(packet).encode()
        request = f"POST /api/assistant/turn HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\n"
        if session:
            request += "X-Hainan-Session-Id: " + session + "\r\n"
        if turn:
            request += "X-Hainan-Turn-Id: " + turn + "\r\n"
        wire = Mock()
        wire.makefile.return_value = BytesIO((request + "\r\n").encode() + body)
        reply = bytearray()
        def write(chunk):
            if disconnect and (disconnect[0]=="headers" or not chunk.startswith(b"HTTP/")):
                raise disconnect[1]("fixture")
            reply.extend(chunk)
        wire.sendall.side_effect = write
        server.Handler(wire, (ip,12345), SimpleNamespace(app=self.app))
        if disconnect:
            return
        headers, payload = reply.split(b"\r\n\r\n",1)
        return int(headers.split()[1]), json.loads(payload), headers.decode("latin-1")

    def capture_metrics(self):
        self.enterContext(patch.dict(os.environ,{"HAINAN_TURN_METRICS":"1"}))
        return self.enterContext(patch.object(server.sys,"stderr",StringIO()))

    def test_metrics_are_opt_in_and_allowlisted_not_request_or_error_text(self):
        wire = self.capture_metrics()
        private = "PRIVATE_849017"
        packet = {**PACKET,"question":QUESTION+" "+private, "topic":"测试话题"}
        with patch.object(agent,"turn",return_value={**OK,"answer":private,"private":"125678.00"}) as work:
            with patch.dict(os.environ,{"HAINAN_TURN_METRICS":"0"}):
                _,_,headers = self.call(packet,turn=str(uuid4()))
                self.assertNotIn("X-Hainan-Trace-Id",headers)
                self.assertIn("Server-Timing",headers)
            self.call({"kind":"local","scene":"desk"})
            self.call({**packet,"amount":123})
            self.assertFalse(wire.getvalue())
            def untrusted(*args):
                with research.stage(private):
                    research.note_failure(private)
                return {**OK,"answer":private,"fallbackReason":private,"private":"125678.00"}
            work.side_effect = untrusted
            status,body,headers = self.call(packet)
            self.assertEqual((status,body["answer"]),(200,private))
            work.side_effect = runtime.HarnessUnavailable("fixture-key"+private,402)
            self.assertEqual(self.call(packet)[0],503)
        a,b = map(json.loads,wire.getvalue().splitlines())
        self.assertEqual(set(a),{"event","trace","execution","ms","attempts","cause","open","format_retries",
                                 "http","outcome","delivered","send_ms"})
        self.assertRegex(a["trace"],r"^[0-9a-f]{16}$")
        self.assertIn("X-Hainan-Trace-Id: "+a["trace"],headers)
        self.assertEqual((a["execution"],a["outcome"],b["execution"],b["related"],b["cause"]),
                         ("new","fallback","retry",a["trace"],"provider_billing"))
        data = headers + wire.getvalue() + json.dumps([a,b],ensure_ascii=False)
        for value in (private,"测试话题",QUESTION,SESSION,TURN,"127.0.0.1","fixture-key","125678.00"):
            self.assertNotIn(value,data)

    def test_metrics_distinguish_join_disconnect_and_replay_without_charging_again(self):
        wire = self.capture_metrics()
        entered, joined = threading.Event(),threading.Event()
        original = research.stage
        @contextmanager
        def observe(name):
            with original(name):
                if name=="reuse":
                    joined.set()
                yield
        def slow(*args):
            entered.set()
            self.assertTrue(joined.wait(2))
            return OK
        with patch.object(agent,"turn",side_effect=slow) as work, patch.object(research,"stage",observe), \
             ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(self.call,disconnect=("headers",BrokenPipeError))
            self.assertTrue(entered.wait(1))
            follower = pool.submit(self.call)
            self.assertEqual(follower.result(timeout=3)[:2],(200,OK))
            first.result(timeout=3)
            self.assertEqual(self.call()[:2],(200,OK))
        rows = [json.loads(row) for row in wire.getvalue().splitlines()]
        self.assertEqual(len({r["trace"] for r in rows}),3)
        by_kind = {r["execution"]:r for r in rows}
        self.assertFalse(by_kind["new"]["delivered"])
        for kind in ("join","replay"):
            self.assertEqual(by_kind[kind]["related"],by_kind["new"]["trace"])
            self.assertTrue(by_kind[kind]["delivered"])
            self.assertIn("reuse",by_kind[kind]["ms"])
        self.assertEqual((work.call_count,self.quota.call_count),(1,1))

    def test_metrics_retry_scope_uses_exact_packet_and_expires(self):
        wire = self.capture_metrics()
        with patch.object(agent,"turn",side_effect=research.ResearchUnavailable("fixture",429)) as work:
            for kwargs in ({},{"session":str(uuid4())},{"ip":"127.0.0.2"},{"session":None},
                           {"packet":{**PACKET,"topic":"另一个话题"}}):
                self.assertEqual(self.call(**kwargs)[0],503)
            with patch.object(server,"monotonic",return_value=time.monotonic()+130):
                self.assertEqual(self.call({**PACKET,"topic":"另一个话题"})[0],503)
            self.assertEqual((work.call_count,self.quota.call_count),(6,6))
        rows = [json.loads(s) for s in wire.getvalue().splitlines()]
        self.assertEqual([r["execution"] for r in rows],["new","new","new","direct","new","new"])
        self.assertTrue(all("related" not in r and r["cause"]=="provider_limit" for r in rows))
        self.assertLessEqual(len(self.app.public_turns.failed_traces),1)
        self.assertEqual(self.app.public_turns.entries,{})

    def test_metrics_failure_categories_and_optional_sink_do_not_change_replies(self):
        wire = self.capture_metrics()
        self.store.admit.return_value=False
        self.assertEqual(self.call()[0],429)
        self.store.admit.return_value=True
        with patch.object(server,"_PUBLIC_WORKERS",threading.BoundedSemaphore(0)):
            self.assertEqual(self.call()[0],503)
        self.quota.assert_not_called()
        with patch.object(runtime,"_SLOT",Mock(acquire=Mock(return_value=False))):
            self.assertEqual(self.call()[0],503)
        with patch.object(agent,"turn",return_value=OK) as work:
            with patch.object(server.sys,"stderr",Mock(write=Mock(side_effect=OSError("denied")))):
                self.assertEqual(self.call()[:2],(200,OK))
            self.assertEqual(self.call()[:2],(200,OK))
            self.assertEqual(self.call({**PACKET,"topic":"另一题"})[0],409)
            self.assertEqual(work.call_count,1)
        self.assertEqual([json.loads(s)["cause"] for s in wire.getvalue().splitlines()],
                         ["admission","worker_busy","queue_timeout","none","conflict"])

    def test_metrics_old_timing_aggregates_and_individual_attempts(self):
        wire = self.capture_metrics()
        self.test_first_attempt_queue_and_format_retry_share_90_seconds()
        event = json.loads(wire.getvalue())
        self.assertEqual(event["attempts"],[["queue",10000],["plan",60000],["queue",4000],["plan",16000]])
        self.assertEqual((event["ms"]["plan"],event["ms"]["total"],event["format_retries"],event["cause"]),
                         (76000,90000,1,"deadline"))

    def test_metrics_timeout_reports_in_progress_stage_without_late_overwrite(self):
        wire = self.capture_metrics()
        started, finish, left = threading.Event(),threading.Event(),threading.Event()
        def wait_for_catalog(*args):
            with research.stage("catalog"):
                started.set()
                finish.wait(2)
            left.set()
            return OK
        with patch.object(research,"ONLINE_SECONDS",0.1),patch.object(research,"EXTRACT_SECONDS",0.05), \
             patch.object(agent,"turn",side_effect=wait_for_catalog):
            try:
                self.assertEqual(self.call()[0],504)
                self.assertTrue(started.is_set())
                before = json.loads(wire.getvalue())
                self.assertIn("catalog",before["open"])
                self.assertGreater(before["ms"]["catalog"],0)
            finally:
                finish.set()
                self.assertTrue(left.wait(1))
        self.assertEqual(json.loads(wire.getvalue()),before)

    def test_concurrent_and_late_repeated_sends_only_reserve_once(self):
        entered, release = threading.Event(), threading.Event()
        def slow(*args):
            entered.set()
            self.assertTrue(release.wait(2))
            return OK
        with patch.object(agent,"turn",side_effect=slow) as work, ThreadPoolExecutor(max_workers=4) as pool:
            first = pool.submit(self.call)
            self.assertTrue(entered.wait(1))
            echoes = [pool.submit(self.call) for _ in range(3)]
            self.assertEqual(self.call({**PACKET,"topic":"变更话题"})[0],409)
            release.set()
            status, body, headers = first.result(timeout=2)
            self.assertEqual((status,body), (200,OK))
            self.assertIn("admission;dur=",headers)
            for response in [job.result(timeout=2) for job in echoes] + [self.call(dict(reversed(list(PACKET.items()))))]:
                self.assertEqual(response[:2], (200,OK))
                self.assertIn("reuse;dur=",response[2])
                for value in (SESSION,TURN,"fixture-key",QUESTION,"127.0.0.1"):
                    self.assertNotIn(value,response[2])
        self.assertEqual((work.call_count,self.quota.call_count,self.store.admit.call_count),(1,1,1))

    def test_scope_topic_and_authority_boundaries(self):
        with patch.object(agent,"turn",return_value=OK) as work:
            self.call()
            self.call(session=str(uuid4()))
            self.call(turn=str(uuid4()))
            self.call(ip="127.0.0.2")
            with patch.object(server.policy_library_query,"local_request",return_value=True):
                self.call()
            self.assertEqual(self.call({**PACKET,"orderFlow":"export"})[0],409)
            self.assertEqual(self.call({**PACKET,"question":"另一问题"})[0],409)
            self.assertEqual(work.call_count,5)
            for ids in ((None,TURN),(SESSION,None),(None,None),("x",TURN),(SESSION,"!bad")):
                for _ in range(2):
                    self.assertEqual(self.call(PACKET,*ids)[0],200)
            self.assertEqual(work.call_count,15)
        self.assertEqual(len(self.app.public_turns.entries),5)

    def test_failures_and_partial_answers_allow_explicit_retry(self):
        with patch.object(agent,"turn",side_effect=[runtime.HarnessUnavailable("down"), research.TurnExpired(),
                          {**OK,"fallbackReason":"unavailable","evidenceMode":"partial"}, OK]) as work:
            self.assertEqual([self.call()[0] for _ in range(5)],[503,504,200,200,200])
            self.assertEqual(work.call_count,4)

    def test_disconnect_before_headers_or_body_does_not_break_replay(self):
        with patch.object(agent,"turn",return_value=OK) as work:
            for when in ("headers","body"):
                for error in (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
                    self.call(disconnect=(when,error))
            self.assertEqual(self.call()[:2],(200,OK))
            self.assertEqual(self.app.public_turns.outcomes,{"disconnected":6,"200":1})
            with self.assertRaises(OSError):
                self.call(disconnect=("headers",OSError))
            self.assertEqual(work.call_count,1)
            self.assertEqual(self.quota.call_count,1)

    def test_unaccepted_work_never_consumes_task_quota(self):
        slots = threading.BoundedSemaphore(1)
        with patch.object(server,"_PUBLIC_WORKERS",slots),patch.object(agent,"turn",return_value=OK) as work:
            self.assertTrue(slots.acquire(blocking=False))
            try:
                self.assertEqual(self.call()[0],503)
            finally:
                slots.release()
            with patch.object(threading.Thread,"start",side_effect=RuntimeError("fixture unavailable")):
                self.assertEqual(self.call()[0],503)
            self.quota.assert_not_called()
            work.assert_not_called()
            self.assertEqual(self.call()[:2],(200,OK))
            self.assertEqual(self.store.admit.call_count,3)
            self.assertEqual(self.quota.call_count,1)
            self.assertEqual(self.app.public_turns.outcomes,{"503":2,"200":1})

    def test_failed_reservation_releases_already_started_worker(self):
        slots = threading.BoundedSemaphore(1)
        self.quota.side_effect = [RuntimeError("fixture reservation"), True]
        with patch.object(server,"_PUBLIC_WORKERS",slots),patch.object(agent,"turn",return_value=OK) as work:
            with self.assertRaisesRegex(RuntimeError,"fixture reservation"):
                self.call()
            self.assertTrue(slots.acquire(timeout=1))
            slots.release()
            work.assert_not_called()
            self.assertEqual(self.call()[:2],(200,OK))
            self.assertEqual(work.call_count,1)

    def test_cache_expires_and_bound_does_not_evict_active_turns(self):
        self.app.public_turns.limit = 1
        entered, release = threading.Event(), threading.Event()
        def slow(*args):
            entered.set()
            self.assertTrue(release.wait(2))
            return OK
        with patch.object(agent,"turn",side_effect=slow) as work, ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.call)
            self.assertTrue(entered.wait(1))
            self.assertEqual(self.call(turn=str(uuid4()))[0],503)
            release.set()
            self.assertEqual(first.result(timeout=2)[0],200)
            with patch.object(server,"monotonic",return_value=time.monotonic()+121):
                self.assertEqual(self.call()[0],200)
            self.assertEqual(self.call(turn=str(uuid4()))[0],200)
            self.assertEqual(work.call_count,3)
        self.assertEqual(len(self.app.public_turns.entries),1)

    def test_denied_answers_never_replayed_to_fresh_handler(self):
        self.quota.side_effect = [False,True]
        with patch.object(agent,"turn",return_value=OK) as work:
            self.assertEqual(self.call()[0],429)
            self.assertEqual(self.call()[:2],(200,OK))
            self.assertEqual(work.call_count,2)

    def test_nonpublic_and_invalid_requests_keep_old_contract(self):
        with patch.object(agent,"turn",return_value={"ok":True,"action":"local"}) as work:
            self.assertEqual(self.call({**PACKET,"amount":100})[0],400)
            for _ in range(2):
                status, _, headers = self.call({"scene":"desk","kind":"local"})
                self.assertEqual(status,200)
                self.assertNotIn("Server-Timing",headers)
            self.assertEqual(work.call_count,2)
            self.quota.assert_not_called()
            self.assertEqual(self.app.public_turns.entries,{})

    def test_first_attempt_queue_and_format_retry_share_90_seconds(self):
        self.assertEqual((research.ONLINE_SECONDS,research.EXTRACT_SECONDS),(90,5))
        clock, waits, limits = [0], [], []
        def queue(timeout):
            waits.append(timeout)
            clock[0] += 10 if len(waits)==1 else 4
            return True
        def launch(*args,timeout,**kwargs):
            limits.append(timeout)
            if len(limits)==1:
                clock[0] += 60
                return SimpleNamespace(returncode=46,stdout="")
            clock[0] += timeout
            raise subprocess.TimeoutExpired("fixture",timeout)
        slot = Mock()
        slot.acquire.side_effect = queue
        self.proc.side_effect = launch
        with patch.object(research,"monotonic",side_effect=lambda:clock[0]), patch.object(runtime,"_SLOT",slot):
            status, body, headers = self.call()
        self.assertEqual(status,504)
        self.assertFalse(body["ok"])
        self.assertEqual(waits,[19,19])
        self.assertEqual(limits,[75,16])
        self.assertEqual(slot.release.call_count,2)
        for metric in ("queue;dur=14000.0","plan;dur=76000.0","format_retry;dur=20000.0","total;dur=90000.0"):
            self.assertIn(metric,headers)
        self.assertIsNone(research.remaining())

    def test_real_slot_contention_obeys_short_remaining_time(self):
        held = threading.BoundedSemaphore(1)
        capacity = threading.BoundedSemaphore(1)
        self.assertTrue(held.acquire(blocking=False))
        with patch.object(runtime,"_SLOT",held), patch.object(runtime,"_CAPACITY",capacity), \
             patch.object(research,"ONLINE_SECONDS",0.12):
            start = time.monotonic()
            status, body, headers = self.call()
            spent = time.monotonic()-start
        self.assertEqual(status,504)
        self.assertFalse(body["ok"])
        self.assertIn("queue;dur=",headers)
        self.assertTrue(0.1 <= spent < 1,spent)
        self.assertTrue(capacity.acquire(blocking=False))
        self.assertFalse(held.acquire(blocking=False))
        held.release()
        self.proc.assert_not_called()

    def test_only_original_text_during_grace_and_no_new_model(self):
        clock = [0]
        def exhausted(*args):
            clock[0]=90
            raise research.TurnExpired()
        def archive(key, question, **kwargs):
            self.assertFalse(key)
            self.assertIsNone(kwargs["model"])
            clock[0]+=2
            return LOCAL
        with patch.object(research,"monotonic",side_effect=lambda:clock[0]), \
             patch.object(agent.policy_rag_assistant,"active",return_value=True), \
             patch.object(agent.policy_rag_assistant,"answer",side_effect=archive), \
             patch.object(agent,"_scope",side_effect=exhausted):
            status, result, headers = self.call()
        self.assertEqual((status,result["evidenceMode"],result["fallbackReason"]),(200,"local-extract","deadline"))
        self.assertIn("fallback;dur=2000.0",headers)
        self.assertIn("total;dur=92000.0",headers)
        self.proc.assert_not_called()
        self.web.assert_not_called()

    def test_two_observed_topics_cross_dispatch_search_and_real_excerpt_selector(self):
        # Topic paraphrases, with a virtual clock and fixtures at the external boundaries.
        q1 = "上下游企业能否累计加工增值？需要什么条件和材料，有哪些依据？"
        q2 = "聚丙烯加工到吨袋的案例，累计加工增值需要什么条件和材料？任意两家企业都可以累计吗？"
        row = {"page":1,"pageEnd":1,"digest":"a"*64,"article":"","title":"模拟文件","kind":"document",
               "detail":"模拟资料，不构成政策意见。"}
        self.dispatch.side_effect = DISPATCH
        def post(key, path, body, timeout):
            operation = path.split("/")[-1]
            events.append((operation,research.remaining(timeout)))
            clock[0] += 5
            if operation == "search":
                return {"results":[{"title":"模拟资料","url":agent.PROCESSING_RULE["url"]}]}
            self.assertEqual(operation,"fetch")
            return {"content":""}
        def launch(command, *, timeout, env, **kwargs):
            op = command[-1] if not command[-1].endswith("local-policy.mjs") else "excerpt"
            events.append((op,timeout))
            uid = str(uuid4())
            if op == "dispatch":
                clock[0] += 1
                fields = dict(scene="journey",action="resolve",capability="resolve-public-subject",
                              usedTools=["route_tariff_turn"])
            elif op == "excerpt":
                self.assertNotIn("DEEPSEEK_API_KEY",env)
                clock[0] += 2
                fields = dict(ids=["E1"],excerpt="模拟摘录",usedTools=["read_local_policy_passages"])
            else:
                self.assertIn(op,("plan","answer"))
                if op=="answer" and fail:
                    clock[0] += timeout
                    raise subprocess.TimeoutExpired("fixture",timeout)
                clock[0] += 20 if op=="plan" else 40
                tool = "resolve_tariff_subject" if op=="plan" else "read_consult_evidence"
                guide = ({"action":"public","topic":"模拟政策问题","queries":["模拟检索"]} if op=="plan" else
                         {"answer":"模拟答复，仅测试控制流。","cites":["P158"]})
                fields = dict(toolNames=[tool],usedTools=[tool],guidance=json.dumps(guide,ensure_ascii=False),
                              reasoningEffort="max",model=env["DEEPSEEK_MODEL"])
            fields.update(ok=True, engine="deepseek-harness", runtimeVersion=runtime.VERSION, mode="tool-only",
                          modelCalls=0, runId=uid, callId=uid)
            return SimpleNamespace(returncode=0,stdout=json.dumps(fields,ensure_ascii=False))
        self.proc.side_effect = launch
        for question, fail in ((q1,True),(q2,False)):
            clock, events = [0],[]
            with self.subTest(fail=fail),patch.object(research,"monotonic",side_effect=lambda:clock[0]), \
                 patch.object(agent.policy_rag_assistant,"active",return_value=True), \
                 patch.object(agent.policy_rag_assistant,"search",return_value=[row]), \
                 patch.object(research,"post",side_effect=post):
                status, body, headers = self.call({**PACKET,"question":question,"topic":"" if fail else "模拟政策问题"},
                                                  turn=str(uuid4()))
                self.assertEqual(status,200)
                expected = [("dispatch",7),("plan",75),("search",13),("fetch",12),("answer",59)]
                self.assertEqual(events,expected+([("excerpt",5)] if fail else []))
                self.assertEqual(body["evidenceMode"],"local-extract" if fail else "retrieved")
                self.assertEqual(body.get("fallbackReason"),"deadline" if fail else None)
                self.assertIn("total;dur=92000.0" if fail else "total;dur=71000.0",headers)

    def test_expired_slow_local_result_is_ignored(self):
        entered, release, finished = threading.Event(), threading.Event(), threading.Event()
        def stuck(*args):
            entered.set()
            try:
                release.wait(2)
                return OK
            finally:
                finished.set()
        with patch.object(research,"ONLINE_SECONDS",0.05),patch.object(research,"EXTRACT_SECONDS",0.05), \
             patch.object(agent,"turn",side_effect=stuck):
            start = time.monotonic()
            try:
                status, result, headers = self.call()
                self.assertTrue(entered.is_set())
                self.assertEqual(status,504)
                self.assertFalse(result["ok"])
                self.assertFalse(finished.is_set())
                self.assertLess(time.monotonic()-start,1)
            finally:
                release.set()
                self.assertTrue(finished.wait(1))
        with patch.object(agent,"turn",return_value=OK):
            self.assertEqual(self.call()[:2],(200,OK))

    def test_graph_search_sees_shared_clock_and_abandons_slow_body(self):
        entered, release, finished = threading.Event(), threading.Event(), threading.Event()
        observed = []
        def stuck(*args):
            observed.append(research.remaining(13))
            entered.set()
            try:
                release.wait(2)
                return []
            finally:
                finished.set()
        with patch.object(research,"ONLINE_SECONDS",0.08), patch.object(research,"search",side_effect=stuck), \
             research.public_turn() as clock:
            try:
                with self.assertRaises(research.TurnExpired):
                    research.collect_turn_evidence("fixture",question=QUESTION,queries=["模拟"])
                self.assertTrue(entered.is_set())
                self.assertFalse(finished.is_set())
                self.assertTrue(0 < observed[0] <= clock.online - clock.start)
                self.assertIn("search",clock.stages)
            finally:
                release.set()
                self.assertTrue(finished.wait(1))

    def test_queued_reads_are_cancelled_after_deadline(self):
        release = threading.Event()
        with ThreadPoolExecutor(max_workers=1) as reads, patch.object(research,"_public_reads",reads), \
             patch.object(research,"ONLINE_SECONDS",0.08), patch.object(research,"search") as search, \
             research.public_turn():
            blocker = reads.submit(release.wait,2)
            try:
                with self.assertRaises(research.TurnExpired):
                    research.collect_turn_evidence("fixture",question=QUESTION,queries=["模拟甲","模拟乙"])
            finally:
                release.set()
                self.assertTrue(blocker.result(timeout=1))
        search.assert_not_called()

    def test_multiple_questions_retain_section_and_evidence_status(self):
        packet={**PACKET,"question":"蓝宝石出口怎么核对单证？另外，在海南采购金托怎么记成本？"}
        with patch.object(agent,"_resolve",side_effect=[
                {**OK,"source":"模拟核对","evidenceMode":"retrieved","links":[]},research.TurnExpired()]):
            status, result, headers = self.call(packet)
        self.assertEqual((status,result["evidenceMode"],result["fallbackReason"]),(200,"partial","deadline"))
        self.assertEqual(result["sections"][0]["source"],"模拟核对")
        self.assertEqual(result["sections"][1]["fallbackReason"],"deadline")
        self.assertTrue(result["choices"])
        self.assertIn("模拟公开答复",result["answer"])
        self.assertNotIn("蓝宝石",headers)


if __name__=="__main__":
    unittest.main()
